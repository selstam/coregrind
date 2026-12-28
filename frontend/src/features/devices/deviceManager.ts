import {
  SensorHub,
  SensorInUseError,
  VirtualSensorDevice,
  virtualSensorSources,
  noSensorSelections,
  type SelectedSensorReading,
  type SensorDeviceState,
  type SensorMetric,
  type SensorSelections,
  type SensorSource,
} from '@coregrind/trainer-core'
import {
  authorizedBluetoothSensors,
  type BluetoothSensor,
  type BluetoothSensorProfile,
  BluetoothDeviceDiscoveryOnlyError,
  requestBluetoothSensor,
  getBluetooth,
  usingWheelRevolutions,
} from './bluetoothSensors'
import { validWheelCircumference } from './bluetoothCycling'
import { bluetoothErrorType } from './bluetoothGatt'
import { bluetoothDebug } from './bluetoothDebug'
import {
  ConnectionDiagnostics,
  type ConnectionIssue,
} from './connectionDiagnostics'

const clock = {
  nowMilliseconds: () => performance.now(),
  utcNow: () => new Date().toISOString(),
}
export interface DeviceManagerState {
  ownerId: string | null
  devices: SensorDeviceState[]
  selections: SensorSelections
  busy: boolean
  discovering: boolean
  discoveryNotice: string
  error: string
  notice: string
  unavailableDeviceIds: ReadonlySet<string>
  virtualSpeedSelected: boolean
  showVirtualDevices: boolean
}
const metrics = Object.keys(noSensorSelections()) as SensorMetric[]
interface SavedBluetoothSensor extends SensorSource {
  profile: BluetoothSensorProfile
  wheelCircumferenceMeters?: number | null
}
const bluetoothProfiles: readonly string[] = [
  'heartRate',
  'fitnessMachine',
  'cyclingPower',
  'speedCadence',
]
async function reserveSensor(source: SensorSource) {
  // Virtual sensors are generated in each tab, so there is no device to contend for.
  if (source.kind === 'virtual') return () => {}
  if (!navigator.locks)
    throw new Error('This browser cannot reserve exclusive sensor access.')
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks
      .request(
        `coregrind-sensor:${source.id}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock)
            throw new SensorInUseError(
              'This sensor is connected in another CoreGrind tab. Disconnect it there before connecting here.',
            )
          await new Promise<void>((release) => resolve(release))
        },
      )
      .catch(reject)
  })
}
/** Local device ownership and remembered roles; no UI or backend in the reading path. */
class DeviceManager {
  private readonly diagnostics = new ConnectionDiagnostics()
  private hub: SensorHub | null = null
  private listeners = new Set<() => void>()
  private readings = new Set<
    (packet: SelectedSensorReading, ownerId: string) => void
  >()
  private generation = 0
  private authenticatedOwner: string | null = null
  private workout: { ownerId: string; id: string } | null = null
  private reset = Promise.resolve()
  private operations = Promise.resolve()
  private pendingOperations = 0
  private connectionWatchers = 0
  private savedDevices = new Map<string, SavedBluetoothSensor>()
  private browserDevicesByOwner = new Map<
    string,
    Map<string, BluetoothSensor>
  >()
  private selections = noSensorSelections()
  private suspended = new Set<string>()
  private restoringSaved = false
  private state: DeviceManagerState = {
    ownerId: null,
    devices: [],
    selections: noSensorSelections(),
    busy: false,
    discovering: false,
    discoveryNotice: '',
    error: '',
    notice: '',
    unavailableDeviceIds: new Set(),
    virtualSpeedSelected: false,
    showVirtualDevices: false,
  }
  constructor() {
    window.addEventListener('online', this.diagnostics.flush)
    window.addEventListener('online', bluetoothDebug.retry)
    window.addEventListener('pagehide', bluetoothDebug.flush)
    window.addEventListener('focus', this.restoreSavedConnections)
    window.addEventListener('storage', this.restoreDisconnectChoices)
    window.addEventListener('coregrind:account-ended', () => {
      bluetoothDebug.setAuthenticatedOwner(null)
      this.authenticatedOwner = null
      this.workout = null
      this.setOwner(null)
    })
    setInterval(() => {
      if (this.state.devices.some((device) => device.state === 'connected'))
        this.emit()
    }, 1000)
    setInterval(bluetoothDebug.retry, 30_000)
    setInterval(this.restoreSavedConnections, 8000)
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  subscribeReadings(
    listener: (packet: SelectedSensorReading, ownerId: string) => void,
  ) {
    this.readings.add(listener)
    return () => {
      this.readings.delete(listener)
    }
  }
  getSnapshot = () => this.state
  private emit() {
    const devices =
      this.hub
        ?.snapshot()
        .filter(
          ({ source }) =>
            source.kind === 'virtual' || this.savedDevices.has(source.id),
        ) ?? []
    const unavailableDeviceIds = new Set<string>()
    for (const [
      id,
      { name, kind, metrics: deviceMetrics, wheelCircumferenceMeters },
    ] of this.savedDevices) {
      if (devices.some((device) => device.source.id === id)) continue
      unavailableDeviceIds.add(id)
      devices.push({
        source: { id, name, kind, metrics: deviceMetrics },
        state: 'disconnected',
        reconnecting: false,
        error: '',
        reading: null,
        lastObservedAtUtc: null,
        wheelCircumferenceMeters,
        selectedMetrics: metrics.filter(
          (metric) => this.selections[metric] === id,
        ),
      })
    }
    this.state = {
      ...this.state,
      devices,
      selections: { ...this.selections },
      unavailableDeviceIds,
    }
    this.listeners.forEach((listener) => listener())
  }
  setAuthenticatedOwner(ownerId: string | null) {
    bluetoothDebug.setAuthenticatedOwner(ownerId)
    this.authenticatedOwner = ownerId
    // Ordinary session expiry does not interrupt an already prepared offline workout.
    if (!ownerId && this.workout?.ownerId === this.state.ownerId) return
    this.setOwner(ownerId)
    if (ownerId) void this.diagnostics.flush()
  }
  private setOwner(ownerId: string | null) {
    if (ownerId === this.state.ownerId) return
    this.diagnostics.setOwner(ownerId)
    bluetoothDebug.setOwner(ownerId)
    const previous = this.hub,
      generation = ++this.generation
    this.hub = null
    this.pendingOperations = 0
    this.savedDevices.clear()
    this.selections = noSensorSelections()
    this.suspended.clear()
    this.state = {
      ownerId,
      devices: [],
      selections: noSensorSelections(),
      busy: false,
      discovering: false,
      discoveryNotice: '',
      error: '',
      notice: '',
      unavailableDeviceIds: new Set(),
      virtualSpeedSelected: false,
      showVirtualDevices: false,
    }
    this.emit()
    const oldReset = this.reset
    const closePrevious = previous?.disconnectAll() ?? Promise.resolve()
    this.reset = Promise.allSettled([oldReset, closePrevious]).then(
      (results) => {
        const failed = results.find((result) => result.status === 'rejected')
        if (failed?.status === 'rejected' && generation === this.generation) {
          this.state = {
            ...this.state,
            error: `A previous sensor could not disconnect: ${(failed.reason as Error).message}`,
          }
          this.emit()
        }
      },
    )
    if (!ownerId) return
    const hub: SensorHub = new SensorHub(
      clock,
      () => {
        if (this.hub === hub) this.emit()
      },
      (packet) => {
        if (
          generation !== this.generation ||
          this.state.ownerId !== ownerId ||
          this.hub !== hub
        )
          return
        const { source, reading, connectionId } = packet
        if (this.selections.powerWatts === source.id) {
          bluetoothDebug.record(
            ownerId,
            'selectedPower.reading',
            {
              sourceKind: source.kind,
              connectionId,
              powerWatts: reading.powerWatts,
            },
            source.id,
          )
        }
        this.readings.forEach((listener) => listener(packet, ownerId))
      },
      reserveSensor,
      () => this.connectionWatchers > 0 && this.hub === hub,
    )
    for (const source of virtualSensorSources)
      hub.register(new VirtualSensorDevice(clock, source))
    this.hub = hub
    try {
      const stored: unknown = JSON.parse(
        localStorage.getItem(`coregrind:devices:${ownerId}`) ?? 'null',
      )
      if (stored && typeof stored === 'object') {
        const config = stored as Record<string, unknown>
        if (config.version === 1 && config.virtualSpeedSelected === true)
          this.state = { ...this.state, virtualSpeedSelected: true }
        if (config.version === 1 && config.showVirtualDevices === true)
          this.state = { ...this.state, showVirtualDevices: true }
        if (config.version === 1 && Array.isArray(config.devices)) {
          for (const source of config.devices) {
            if (
              source &&
              typeof source.id === 'string' &&
              /^ble-heart-rate-[a-f0-9]{64}$/.test(source.id) &&
              typeof source.name === 'string' &&
              source.name.length > 0 &&
              source.name.length <= 160
            ) {
              const savedMetrics = Array.isArray(source.metrics)
                ? metrics.filter((metric) => source.metrics.includes(metric))
                : []
              const profile = bluetoothProfiles.includes(source.profile)
                ? (source.profile as BluetoothSensorProfile)
                : savedMetrics.includes('speedMetersPerSecond')
                  ? 'fitnessMachine'
                  : 'heartRate'
              const supported = savedMetrics.length
                ? savedMetrics
                : (['heartRateBpm'] as SensorMetric[])
              this.savedDevices.set(source.id, {
                id: source.id,
                name: source.name,
                kind: 'physical',
                profile,
                metrics: supported,
                wheelCircumferenceMeters: usingWheelRevolutions(
                  profile,
                  supported,
                )
                  ? validWheelCircumference(source.wheelCircumferenceMeters)
                    ? source.wheelCircumferenceMeters
                    : null
                  : undefined,
              })
            }
          }
        }
        if (config.version === 1)
          this.readDisconnectChoices(config.suspendedDevices)
        const choices =
          config.version === 1 &&
          config.selections &&
          typeof config.selections === 'object'
            ? (config.selections as Record<string, unknown>)
            : config
        for (const metric of metrics) {
          const value = choices[metric]
          if (
            typeof value === 'string' &&
            [...virtualSensorSources, ...this.savedDevices.values()].some(
              (source) =>
                source.id === value && source.metrics.includes(metric),
            )
          )
            this.selections[metric] = value
        }
      }
    } catch {
      this.state = {
        ...this.state,
        notice:
          'Saved sensor selections could not be loaded. Select sensors again.',
      }
    }
    this.reset = this.reset
      .then(async () => {
        if (generation !== this.generation) return
        await this.applySelections(hub)
        if (generation === this.generation)
          await this.registerAuthorized(hub, [...this.savedDevices.keys()])
        // Assigned virtual sensors start in the background like saved Bluetooth sensors,
        // so they are ready on any page rather than only once Devices or a workout opens.
        if (generation === this.generation)
          await this.connectSources(
            hub,
            this.selectedIds().filter((id) => !this.savedDevices.has(id)),
          ).catch(() => {})
      })
      .catch((error) => {
        if (generation === this.generation) {
          this.state = { ...this.state, error: (error as Error).message }
          this.emit()
        }
      })
    this.emit()
    this.restoreWatchedConnections()
  }
  private restoreSavedConnections = () => {
    const { ownerId, devices, unavailableDeviceIds } = this.state
    if (!ownerId || !this.hub || this.restoringSaved || this.pendingOperations)
      return
    const bluetooth = getBluetooth()
    const remembered = this.browserDevicesByOwner.get(ownerId)
    const needsConnection = devices.some(
      ({ source, state, reconnecting }) =>
        this.savedDevices.has(source.id) &&
        !this.suspended.has(source.id) &&
        !reconnecting &&
        (state === 'disconnected' || state === 'error') &&
        (!unavailableDeviceIds.has(source.id) ||
          remembered?.has(source.id) ||
          bluetooth?.getDevices),
    )
    if (!needsConnection) return
    this.restoringSaved = true
    void this.perform(
      async (hub) => {
        const ids = [...this.savedDevices.keys()].filter(
          (id) => !this.suspended.has(id),
        )
        await this.registerAuthorized(hub, ids)
        await this.connectSources(hub, ids)
      },
      { background: true },
    )
      .catch(() => {})
      .finally(() => {
        this.restoringSaved = false
      })
  }
  private readDisconnectChoices(ids: unknown) {
    const paused = new Set(Array.isArray(ids) ? ids : [])
    const newlySuspended: string[] = []
    for (const id of this.savedDevices.keys()) {
      if (paused.has(id)) {
        if (!this.suspended.has(id)) newlySuspended.push(id)
        this.suspended.add(id)
      } else {
        this.suspended.delete(id)
      }
    }
    return newlySuspended
  }
  private restoreDisconnectChoices = (event: StorageEvent) => {
    const ownerId = this.state.ownerId
    if (
      !ownerId ||
      event.key !== `coregrind:devices:${ownerId}` ||
      !event.newValue
    )
      return
    try {
      const config = JSON.parse(event.newValue) as {
        version?: number
        suspendedDevices?: unknown
      } | null
      if (config?.version !== 1) return
      const newlySuspended = this.readDisconnectChoices(config.suspendedDevices)
      if (newlySuspended.length) {
        void this.perform(
          async (hub) => {
            for (const id of newlySuspended)
              if (this.suspended.has(id)) await hub.disconnect(id)
          },
          { background: true },
        ).catch(() => {})
      }
    } catch {
      // Ignore malformed device configuration from browser storage.
    }
  }
  watchConnections() {
    if (++this.connectionWatchers === 1) this.restoreWatchedConnections()
    return () => {
      if (--this.connectionWatchers === 0) this.hub?.stopAutomaticReconnect()
    }
  }
  private restoreWatchedConnections() {
    this.restoreSavedConnections()
    if (!this.hub || !this.connectionWatchers) return
    void this.perform(
      async (hub) => {
        const virtual = this.selectedIds().filter(
          (id) => !this.savedDevices.has(id) && !this.suspended.has(id),
        )
        await this.connectSources(
          hub,
          virtual,
          () => this.connectionWatchers > 0,
        )
      },
      { background: true },
    ).catch(() => {})
  }
  beginWorkout(ownerId: string, id: string) {
    if (this.state.ownerId !== ownerId) this.setOwner(ownerId)
    this.workout = { ownerId, id }
    bluetoothDebug.beginWorkout(ownerId, id)
    bluetoothDebug.record(ownerId, 'workout.opened')
  }
  restoreWorkoutConnections(id: string) {
    if (this.workout?.id !== id) return Promise.resolve()
    return this.perform(async (hub) => {
      if (this.workout?.id !== id) return
      await this.restoreConnections(hub, () => this.workout?.id === id)
    })
  }
  private async restoreConnections(
    hub: SensorHub,
    stillRelevant: () => boolean,
  ) {
    const ids = [
      ...new Set([...this.savedDevices.keys(), ...this.selectedIds()]),
    ].filter((id) => !this.suspended.has(id))
    await this.registerAuthorized(hub, ids)
    await this.connectSources(hub, ids, stillRelevant)
  }
  endWorkout(id: string) {
    if (this.workout?.id !== id) return
    bluetoothDebug.record(this.workout.ownerId, 'workout.closed')
    bluetoothDebug.endWorkout(id)
    this.workout = null
    if (this.authenticatedOwner !== this.state.ownerId)
      this.setOwner(this.authenticatedOwner)
  }
  private async perform(
    action: (hub: SensorHub) => Promise<void>,
    { background = false } = {},
  ) {
    const generation = this.generation,
      hub = this.hub
    if (!hub || !this.state.ownerId)
      throw new Error('Sign in before managing sensors.')
    if (!background) {
      this.pendingOperations++
      this.state = { ...this.state, busy: true, error: '' }
      this.emit()
    }
    const operation = this.operations
      .catch(() => {})
      .then(async () => {
        await this.reset
        if (generation !== this.generation || this.hub !== hub)
          throw new Error('The account changed while managing sensors.')
        await action(hub)
        if (generation !== this.generation)
          throw new Error('The account changed while managing sensors.')
      })
    this.operations = operation
    try {
      await operation
    } catch (error) {
      if (!background && generation === this.generation)
        this.state = { ...this.state, error: (error as Error).message }
      throw error
    } finally {
      if (!background && generation === this.generation) {
        this.pendingOperations--
        this.state = { ...this.state, busy: this.pendingOperations > 0 }
        this.emit()
      }
    }
  }
  private selectedIds() {
    return [...new Set(Object.values(this.selections))].filter(
      (id): id is string => id !== null,
    )
  }
  private applySelections(hub: SensorHub) {
    const available = hub.snapshot()
    const selections = noSensorSelections()
    for (const metric of metrics) {
      const id = this.selections[metric]
      if (
        available.some(
          ({ source }) => source.id === id && source.metrics.includes(metric),
        )
      )
        selections[metric] = id
    }
    return hub.select(selections)
  }
  private save() {
    try {
      localStorage.setItem(
        `coregrind:devices:${this.state.ownerId}`,
        JSON.stringify({
          version: 1,
          devices: [...this.savedDevices.values()],
          selections: this.selections,
          virtualSpeedSelected: this.state.virtualSpeedSelected,
          showVirtualDevices: this.state.showVirtualDevices,
          suspendedDevices: [...this.suspended].filter((id) =>
            this.savedDevices.has(id),
          ),
        }),
      )
    } catch {
      this.state = {
        ...this.state,
        notice: 'Device changes apply in this tab, but could not be saved.',
      }
    }
  }
  select(selections: SensorSelections) {
    return this.perform(async (hub) => {
      const previous = this.selectedIds()
      for (const metric of metrics) {
        const id = selections[metric]
        if (
          id !== null &&
          !this.state.devices.some(
            ({ source }) => source.id === id && source.metrics.includes(metric),
          )
        )
          throw new Error('That device cannot supply this measurement.')
      }
      this.selections = { ...selections }
      if (selections.speedMetersPerSecond)
        this.state = { ...this.state, virtualSpeedSelected: false }
      this.save()
      await this.applySelections(hub)
      if (this.connectionWatchers > 0) {
        const selected = this.selectedIds().filter(
          (id) => !previous.includes(id) && !this.suspended.has(id),
        )
        await this.registerAuthorized(hub, selected)
        await this.connectSources(
          hub,
          selected,
          () => this.connectionWatchers > 0,
        )
      }
    })
  }
  selectVirtualSpeed(selected: boolean) {
    return this.perform(async (hub) => {
      this.selections.speedMetersPerSecond = null
      this.state = { ...this.state, virtualSpeedSelected: selected }
      this.save()
      await this.applySelections(hub)
    })
  }
  setVirtualDevicesVisible(showVirtualDevices: boolean) {
    return this.perform(async () => {
      this.state = { ...this.state, showVirtualDevices }
      this.save()
    })
  }
  setWheelCircumference(id: string, meters: number | null) {
    return this.perform(async (hub) => {
      const saved = this.savedDevices.get(id)
      if (!saved || saved.wheelCircumferenceMeters === undefined)
        throw new Error('This sensor does not support wheel-based speed.')
      if (meters !== null && !validWheelCircumference(meters))
        throw new Error('Enter a wheel circumference between 500 and 4000 mm.')
      if (meters === saved.wheelCircumferenceMeters) return
      const ownerId = this.state.ownerId!
      const device = this.browserDevicesByOwner.get(ownerId)?.get(id)
      const current = hub.snapshot().find(({ source }) => source.id === id)
      const reconnect =
        current?.reconnecting ||
        current?.state === 'connected' ||
        current?.state === 'connecting'
      if (current) await hub.disconnect(id)
      if (this.hub !== hub) return
      saved.wheelCircumferenceMeters = meters
      device?.configureProfile(saved.profile, saved.metrics, meters)
      this.save()
      if (reconnect) await hub.connect(id, { allowUnassigned: true })
    })
  }
  private async registerAuthorized(hub: SensorHub, ids: string[]) {
    const ownerId = this.state.ownerId
    const missing = ids.filter((id) => this.state.unavailableDeviceIds.has(id))
    if (!ownerId || !missing.length) return

    const bluetooth = getBluetooth()
    const remembered = this.browserDevicesByOwner.get(ownerId)
    const generation = this.generation
    const needsBrowserLookup = missing.some((id) => !remembered?.has(id))
    const devices =
      bluetooth?.getDevices && needsBrowserLookup
        ? await authorizedBluetoothSensors(bluetooth, clock).catch(() => [])
        : []
    if (this.generation !== generation) return
    for (const id of missing) {
      const device =
        remembered?.get(id) ?? devices.find(({ source }) => source.id === id)
      if (!device) continue
      const saved = this.savedDevices.get(id)!
      device.configureProfile(
        saved.profile,
        saved.metrics,
        saved.wheelCircumferenceMeters ?? null,
      )
      this.rememberBrowserDevice(ownerId, device)
      hub.register(device)
    }
    await this.applySelections(hub)
  }
  private reportIssue(
    ownerId: string,
    issue: ConnectionIssue,
    deviceId?: string,
  ) {
    const workout = this.workout
    bluetoothDebug.record(ownerId, 'bluetooth.fault', issue, deviceId)
    this.diagnostics.record(
      ownerId,
      issue,
      workout?.ownerId === ownerId ? workout.id : undefined,
    )
  }
  private attachBluetoothTrace(ownerId: string, device: BluetoothSensor) {
    device.reportIssue = (issue) =>
      this.reportIssue(ownerId, issue, device.source.id)
    device.trace = (kind, fields, packet) =>
      bluetoothDebug.record(ownerId, kind, fields, device.source.id, packet)
  }
  private rememberBrowserDevice(ownerId: string, device: BluetoothSensor) {
    this.attachBluetoothTrace(ownerId, device)
    let devices = this.browserDevicesByOwner.get(ownerId)
    if (!devices) {
      devices = new Map()
      this.browserDevicesByOwner.set(ownerId, devices)
    }
    devices.set(device.source.id, device)
  }
  trainerControl(id: string) {
    const ownerId = this.state.ownerId
    if (
      !ownerId ||
      !this.state.devices.some(
        ({ source, state }) => source.id === id && state === 'connected',
      )
    )
      return undefined
    return this.browserDevicesByOwner.get(ownerId)?.get(id)?.trainerControl
  }
  reportStaleTrainer(id: string) {
    const ownerId = this.state.ownerId
    if (ownerId)
      this.browserDevicesByOwner
        .get(ownerId)
        ?.get(id)
        ?.reportConnectionIssue({ kind: 'trainerReadingsStale' })
  }
  async discoverBluetoothDevice({
    expectedId,
    browseAll = false,
  }: { expectedId?: string; browseAll?: boolean } = {}) {
    const bluetooth = getBluetooth()
    const ownerId = this.state.ownerId
    if (
      !bluetooth ||
      !ownerId ||
      !this.hub ||
      this.state.discovering ||
      this.state.busy
    )
      return
    const generation = this.generation
    this.state = {
      ...this.state,
      discovering: true,
      discoveryNotice: '',
      error: '',
    }
    this.emit()
    let pickerCompleted = false
    try {
      // Start the chooser during the click, before a queued hub operation.
      const replaced = expectedId
        ? this.savedDevices.get(expectedId)
        : undefined
      const mode =
        browseAll || (replaced && replaced.profile !== 'heartRate')
          ? 'all'
          : expectedId
            ? 'heartRate'
            : 'cycling'
      bluetoothDebug.record(ownerId, 'bluetooth.chooserOpened', { mode })
      const device = await requestBluetoothSensor(bluetooth, clock, mode)
      if (generation !== this.generation) return
      pickerCompleted = true
      this.attachBluetoothTrace(ownerId, device)
      device.trace('bluetooth.deviceSelected')
      await this.perform(async (hub) => {
        const id = device.source.id
        const registered = hub.snapshot().find(({ source }) => source.id === id)
        if (registered && registered.state !== 'connected') await hub.remove(id)
        const paired =
          registered?.state === 'connected'
            ? (this.browserDevicesByOwner.get(ownerId)?.get(id) ?? device)
            : device
        if (registered?.state !== 'connected') {
          const restored = this.savedDevices.get(id) ?? replaced
          if (restored)
            device.configureProfile(
              restored.profile,
              restored.metrics,
              restored.id === id
                ? (restored.wheelCircumferenceMeters ?? null)
                : null,
            )
          hub.register(device)
          try {
            await hub.connect(id, { allowUnassigned: true })
          } catch (error) {
            await hub.remove(id)
            if (
              !expectedId &&
              error instanceof BluetoothDeviceDiscoveryOnlyError
            ) {
              if (generation === this.generation)
                this.state = {
                  ...this.state,
                  discoveryNotice: error.discoveryNotice,
                }
              return
            }
            throw error
          }
        }
        if (generation !== this.generation) return
        if (replaced && paired.profile !== replaced.profile)
          throw new Error(
            'Select a device with the saved sensor’s Bluetooth service.',
          )
        if (registered?.state !== 'connected')
          this.rememberBrowserDevice(ownerId, device)
        const newlyPaired = !expectedId && !this.savedDevices.has(id)
        this.suspended.delete(id)
        this.savedDevices.set(id, {
          ...paired.source,
          profile: paired.profile,
          wheelCircumferenceMeters: paired.wheelCircumferenceMeters,
        })
        if (newlyPaired) {
          for (const metric of paired.source.metrics) {
            if (paired.profile !== 'heartRate') {
              if (
                !this.selections[metric] &&
                (metric !== 'speedMetersPerSecond' ||
                  !this.state.virtualSpeedSelected)
              )
                this.selections[metric] = id
            } else {
              this.selections[metric] = id
            }
          }
        } else if (expectedId && expectedId !== id) {
          this.savedDevices.delete(expectedId)
          this.browserDevicesByOwner.get(ownerId)?.delete(expectedId)
          this.suspended.delete(expectedId)
          for (const metric of metrics)
            if (this.selections[metric] === expectedId)
              this.selections[metric] = paired.source.metrics.includes(metric)
                ? id
                : null
        }
        this.save()
        await this.applySelections(hub)
        if (expectedId && expectedId !== id) await hub.remove(expectedId)
      })
    } catch (error) {
      if (generation !== this.generation) return
      if (!pickerCompleted && bluetoothErrorType(error) !== 'NotFoundError')
        this.reportIssue(ownerId, {
          kind: 'discoveryFailed',
          errorType:
            error instanceof BluetoothDeviceDiscoveryOnlyError
              ? 'UnsupportedService'
              : bluetoothErrorType(error),
        })
      if (!expectedId && error instanceof BluetoothDeviceDiscoveryOnlyError) {
        this.state = { ...this.state, discoveryNotice: error.discoveryNotice }
        return
      }
      const message =
        (error as Error).name === 'NotFoundError'
          ? ''
          : `Bluetooth discovery failed: ${(error as Error).message}`
      this.state = { ...this.state, error: message }
    } finally {
      if (generation === this.generation) {
        this.state = { ...this.state, discovering: false }
        this.emit()
      }
    }
  }
  connect(id: string) {
    return this.perform(async (hub) => {
      if (this.suspended.delete(id) && this.savedDevices.has(id)) this.save()
      await this.registerAuthorized(hub, [id])
      if (this.hub !== hub) return
      if (this.state.unavailableDeviceIds.has(id)) return
      await hub.connect(id, { allowUnassigned: true })
    })
  }
  disconnect(id: string) {
    return this.perform(async (hub) => {
      this.suspended.add(id)
      if (this.savedDevices.has(id)) this.save()
      if (!this.state.unavailableDeviceIds.has(id)) await hub.disconnect(id)
    })
  }
  remove(id: string) {
    return this.perform(async (hub) => {
      if (!this.savedDevices.delete(id)) return
      const ownerId = this.state.ownerId
      if (ownerId) this.browserDevicesByOwner.get(ownerId)?.delete(id)
      this.suspended.delete(id)
      for (const metric of metrics)
        if (this.selections[metric] === id) this.selections[metric] = null
      this.save()
      await hub.remove(id)
    })
  }
  private async connectSources(
    hub: SensorHub,
    ids: string[],
    stillRelevant = () => true,
  ) {
    const errors: string[] = []
    for (const id of ids) {
      if (this.hub !== hub || !stillRelevant()) return
      if (this.suspended.has(id)) continue
      const device = hub.snapshot().find((device) => device.source.id === id)
      if (!device || device.state === 'connected' || device.reconnecting)
        continue
      try {
        await hub.connect(id, {
          allowUnassigned: device.source.kind === 'physical',
        })
      } catch (error) {
        errors.push((error as Error).message)
      }
    }
    if (errors.length) throw new Error(errors.join(' '))
  }
  connectSelected() {
    return this.perform(async (hub) => {
      const ids = this.selectedIds()
      for (const id of ids) this.suspended.delete(id)
      this.save()
      await this.registerAuthorized(hub, ids)
      await this.connectSources(hub, ids)
    })
  }
  disconnectAll() {
    return this.perform(async (hub) => {
      for (const id of this.savedDevices.keys()) this.suspended.add(id)
      for (const device of hub.snapshot())
        if (device.state !== 'disconnected' || device.reconnecting)
          this.suspended.add(device.source.id)
      this.save()
      await hub.disconnectAll()
    })
  }
}
export const deviceManager: DeviceManager =
  import.meta.hot?.data.deviceManager ?? new DeviceManager()
if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.deviceManager = deviceManager
  })
