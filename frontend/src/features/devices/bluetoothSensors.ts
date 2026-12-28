import type {
  SensorClock,
  SensorDevice,
  SensorReading,
  SensorMetric,
  SensorSource,
} from '@coregrind/trainer-core'
import {
  bluetoothErrorType,
  optionalGatt,
  type GattCharacteristic,
  type GattServer,
  type GattService,
} from './bluetoothGatt'
import {
  fitnessMachineFeatures,
  fitnessMachineMinimumResistanceLevel,
  fitnessMachinePowerRange,
  fitnessMachineService,
  parseIndoorBikeData,
  type BikeData,
} from './fitnessMachineData'
import {
  FitnessMachineControl,
  TrainerReleaseUnconfirmedError,
  trainerRelease,
} from './fitnessMachineControl'
import { parseHeartRateMeasurement } from './heartRateMeasurement'
import type { ConnectionIssue } from './connectionDiagnostics'
import type { BluetoothTrace } from './bluetoothDebug'
import {
  cyclingPowerService,
  cyclingReader,
  probeCyclingSensor,
  speedCadenceService,
  type CyclingProfile,
} from './bluetoothCycling'

const heartRateService = 'heart_rate'
const heartRateMeasurement = 'heart_rate_measurement'
const cyclingServices = [
  heartRateService,
  cyclingPowerService,
  speedCadenceService,
  fitnessMachineService,
  'd273f680-d548-419d-b9d1-fa0472345229', // OpenBikeControl
]

export type BluetoothDiscoveryMode = 'cycling' | 'all' | 'heartRate'
export type BluetoothSensorProfile =
  CyclingProfile | 'fitnessMachine' | 'heartRate'

export function usingWheelRevolutions(
  profile: BluetoothSensorProfile,
  metrics: SensorMetric[],
) {
  return (
    (profile === 'cyclingPower' || profile === 'speedCadence') &&
    metrics.includes('speedMetersPerSecond')
  )
}

export class BluetoothDeviceDiscoveryOnlyError extends Error {
  readonly discoveryNotice: string

  constructor(name: string, message: string) {
    super(message)
    this.discoveryNotice = `Found ${name}. CoreGrind could not verify a supported Bluetooth measurement service.`
  }
}

class BluetoothDisconnectedError extends Error {
  constructor() {
    super('The sensor disconnected while connecting.')
  }
}

interface BluetoothDevice extends EventTarget {
  readonly id: string
  readonly name?: string
  readonly gatt?: GattServer
}

interface BrowserBluetooth {
  requestDevice(
    options: (
      | { filters: { services: (string | number)[] }[] }
      | { acceptAllDevices: true }
    ) & { optionalServices: (string | number)[] },
  ): Promise<BluetoothDevice>
  getDevices?(): Promise<BluetoothDevice[]>
}

export function getBluetooth() {
  return (navigator as Navigator & { bluetooth?: BrowserBluetooth }).bluetooth
}

export async function requestBluetoothSensor(
  bluetooth: BrowserBluetooth,
  clock: SensorClock,
  mode: BluetoothDiscoveryMode,
) {
  const options =
    mode === 'all'
      ? {
          acceptAllDevices: true as const,
          optionalServices: [
            heartRateService,
            'battery_service',
            fitnessMachineService,
            cyclingPowerService,
            speedCadenceService,
          ],
        }
      : {
          filters: (mode === 'heartRate'
            ? [heartRateService]
            : cyclingServices
          ).map((service) => ({ services: [service] })),
          optionalServices: ['battery_service'],
        }
  const device = await bluetooth.requestDevice(options)
  if (!device.gatt)
    throw new BluetoothDeviceDiscoveryOnlyError(
      bluetoothDeviceName(device) || 'an unnamed Bluetooth device',
      'This sensor does not expose Bluetooth GATT.',
    )
  return createBluetoothSensor(device, clock, mode !== 'heartRate')
}

export async function authorizedBluetoothSensors(
  bluetooth: BrowserBluetooth,
  clock: SensorClock,
) {
  const devices = (await bluetooth.getDevices?.()) ?? []
  return Promise.all(
    devices
      .filter((device) => device.gatt)
      .map((device) => createBluetoothSensor(device, clock, true)),
  )
}

async function createBluetoothSensor(
  device: BluetoothDevice,
  clock: SensorClock,
  detectProfile: boolean,
) {
  if (!device.gatt)
    throw new Error('This sensor does not expose Bluetooth GATT.')
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(device.id),
  )
  const id = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return new BluetoothSensor(
    device,
    device.gatt,
    id,
    clock,
    detectProfile ? undefined : 'heartRate',
  )
}

function bluetoothDeviceName(device: BluetoothDevice) {
  return device.name
    ?.replace(/[\p{Cc}\p{Cs}]/gu, '')
    .trim()
    .slice(0, 160)
    .replace(/\p{Cs}$/u, '')
}

export class BluetoothSensor implements SensorDevice {
  readonly source: SensorSource
  reportIssue: (issue: ConnectionIssue) => void = () => {}
  trace: BluetoothTrace = () => {}
  batteryPercent: number | null = null
  profile: BluetoothSensorProfile = 'heartRate'
  private circumferenceMeters: number | null = null
  get wheelCircumferenceMeters() {
    return usingWheelRevolutions(this.profile, this.source.metrics)
      ? this.circumferenceMeters
      : undefined
  }
  trainerCapabilities?: SensorDevice['trainerCapabilities']
  trainerDistanceMeters: number | null = null
  trainerControl?: FitnessMachineControl
  readonly reconnect = {
    delaysMilliseconds: [1000, 2000, 4000, 8000],
    shouldRetry: (error: unknown) =>
      error instanceof BluetoothDisconnectedError ||
      (error instanceof DOMException && error.name === 'NetworkError'),
  }
  private cleanup?: () => void

  constructor(
    private device: BluetoothDevice,
    private gatt: GattServer,
    id: string,
    private clock: SensorClock,
    private preferredProfile?: BluetoothSensorProfile,
  ) {
    this.source = {
      // Keep the original ID namespace so previously authorized sensors still restore.
      id: `ble-heart-rate-${id}`,
      name: bluetoothDeviceName(device) || 'Bluetooth sensor',
      kind: 'physical',
      metrics: ['heartRateBpm'],
    }
  }

  configureProfile(
    profile: BluetoothSensorProfile,
    metrics: SensorMetric[],
    circumferenceMeters: number | null,
  ) {
    this.profile = profile
    this.preferredProfile = profile
    this.source.metrics = [...metrics]
    this.circumferenceMeters = circumferenceMeters
  }

  private get model() {
    const name = this.source.name
    return /\bstages(?:bike|\s+bike|\s+sb20)\b/i.test(name)
      ? 'stagesSb20'
      : /\bkickr\s+bike\b/i.test(name)
        ? 'kickrBike'
        : undefined
  }

  reportConnectionIssue(issue: ConnectionIssue) {
    this.reportIssue({
      profile: this.preferredProfile,
      model: this.model,
      ...issue,
    })
  }

  private async probeFitnessMachine(server: GattServer) {
    const service = await optionalGatt(
      server.getPrimaryService(fitnessMachineService),
    )
    if (!service) return null
    const feature = await optionalGatt(service.getCharacteristic(0x2acc))
    if (!feature?.properties.read || !feature.readValue) return null
    const rawFeatures = (await optionalGatt(feature.readValue())) ?? undefined
    this.trace('ftms.features.read', undefined, rawFeatures)
    const features = fitnessMachineFeatures(rawFeatures)
    if (!features) return null
    const bikeData = await optionalGatt(service.getCharacteristic(0x2ad2))
    if (!bikeData?.properties.notify) return null
    return { service, features, bikeData }
  }

  private async probeControl(
    service: GattService,
    features: NonNullable<ReturnType<typeof fitnessMachineFeatures>>,
  ) {
    const powerRange = await optionalGatt(service.getCharacteristic(0x2ad8))
    const rawRange = powerRange?.readValue
      ? ((await optionalGatt(powerRange.readValue())) ?? undefined)
      : undefined
    this.trace('ftms.powerRange.read', undefined, rawRange)
    const range = fitnessMachinePowerRange(rawRange)
    if (!range) {
      this.reportConnectionIssue({
        kind: 'ftmsSetupFailed',
        profile: 'fitnessMachine',
        errorType: 'MissingPowerRange',
      })
      return undefined
    }
    const point = await optionalGatt(service.getCharacteristic(0x2ad9))
    const status = await optionalGatt(service.getCharacteristic(0x2ada))
    if (
      !point?.properties.write ||
      !point.properties.indicate ||
      !point.writeValueWithResponse ||
      !status?.properties.notify
    ) {
      this.reportConnectionIssue({
        kind: 'ftmsSetupFailed',
        profile: 'fitnessMachine',
        errorType: 'MissingControlCharacteristic',
      })
      return undefined
    }
    try {
      await status.startNotifications()
      await point.startNotifications()
    } catch (error) {
      if (!this.gatt.connected) throw error
      this.reportConnectionIssue({
        kind: 'ftmsSetupFailed',
        profile: 'fitnessMachine',
        errorType: bluetoothErrorType(error),
      })
      return undefined
    }
    let minimumResistanceLevel = 0
    if (features.setsResistanceLevel && !features.simulatesIndoorBike) {
      const resistanceRange = await optionalGatt(
        service.getCharacteristic(0x2ad6),
      )
      minimumResistanceLevel = fitnessMachineMinimumResistanceLevel(
        resistanceRange?.properties.read && resistanceRange.readValue
          ? ((await optionalGatt(resistanceRange.readValue())) ?? undefined)
          : undefined,
      )
    }
    return new FitnessMachineControl(
      range,
      point,
      status,
      () => {
        if (this.gatt.connected) this.gatt.disconnect()
      },
      (issue) =>
        this.reportConnectionIssue({ ...issue, profile: 'fitnessMachine' }),
      (kind, fields, packet) => this.trace(kind, fields, packet),
      trainerRelease(features, minimumResistanceLevel),
    )
  }

  private async readBattery() {
    try {
      const service = await this.gatt.getPrimaryService('battery_service')
      const characteristic = await service.getCharacteristic('battery_level')
      const value = await characteristic.readValue?.()
      const percentage = value?.byteLength === 1 ? value.getUint8(0) : null
      return percentage !== null && percentage <= 100 ? percentage : null
    } catch {
      return null
    }
  }

  async connect(
    receive: (reading: SensorReading) => void,
    connectionLost?: () => void,
  ) {
    let characteristic: GattCharacteristic | undefined
    let isTrainer = false
    let readCycling: ReturnType<typeof cyclingReader> | undefined
    let parts: BikeData = {}
    let previousPartAt = -Infinity
    let active = true
    let subscribed = false
    const readingChanged = () => {
      const value = characteristic?.value
      if (!active || !subscribed || !this.gatt.connected || !value) return
      const now = this.clock.nowMilliseconds()
      let data: Partial<
        Pick<
          SensorReading,
          'heartRateBpm' | 'powerWatts' | 'cadenceRpm' | 'speedMetersPerSecond'
        >
      >
      if (isTrainer) {
        this.trace('ftms.indoorBikeData.notification', undefined, value)
        const packet = parseIndoorBikeData(value)
        if (!packet) {
          this.trace('ftms.indoorBikeData.invalid')
          parts = {}
          return
        }
        if (
          now - previousPartAt > 500 ||
          Object.keys(packet.data).some((key) => key in parts)
        )
          parts = {}
        const assembled = { ...parts, ...packet.data }
        if (packet.moreData) {
          parts = assembled
          previousPartAt = now
          return
        }
        parts = {}
        data = assembled
        this.trace('ftms.indoorBikeData.decoded', {
          powerWatts: assembled.powerWatts,
          cadenceRpm: assembled.cadenceRpm,
          speedMetersPerSecond: assembled.speedMetersPerSecond,
        })
        this.trainerDistanceMeters = this.trainerCapabilities?.reportsDistance
          ? (assembled.distanceMeters ?? null)
          : null
      } else if (readCycling) {
        data = readCycling(value, now)
      } else {
        const heartRateBpm = parseHeartRateMeasurement(value)
        data = heartRateBpm === null ? {} : { heartRateBpm }
      }
      receive({
        sourceId: this.source.id,
        observedAtUtc: this.clock.utcNow(),
        monotonicMilliseconds: now,
        heartRateBpm: data.heartRateBpm ?? null,
        powerWatts: data.powerWatts ?? null,
        cadenceRpm: data.cadenceRpm ?? null,
        ...(this.source.metrics.includes('speedMetersPerSecond') && {
          speedMetersPerSecond: data.speedMetersPerSecond ?? null,
        }),
      })
    }
    const disconnected = () => {
      if (!active || this.gatt.connected) return
      this.trace('gatt.disconnected', { profile: this.profile })
      this.batteryPercent = null
      const trainerFault = this.trainerControl?.error
      cleanup()
      if (subscribed) {
        connectionLost?.()
        if (!trainerFault) this.reportConnectionIssue({ kind: 'linkLost' })
      }
    }
    const cleanup = () => {
      active = false
      this.cleanup = undefined
      this.trainerControl?.detach()
      this.trainerControl = undefined
      this.trainerCapabilities = undefined
      this.trainerDistanceMeters = null
      this.device.removeEventListener('gattserverdisconnected', disconnected)
      characteristic?.removeEventListener(
        'characteristicvaluechanged',
        readingChanged,
      )
    }
    this.cleanup = cleanup
    this.device.addEventListener('gattserverdisconnected', disconnected)
    let gattConnected = false
    try {
      this.trace('gatt.connect', {
        profile: this.preferredProfile,
        model: this.model,
      })
      const server = await this.gatt.connect()
      gattConnected = true
      this.trace('gatt.connected')
      const preferred = this.preferredProfile
      const trainer =
        !preferred || preferred === 'fitnessMachine'
          ? await this.probeFitnessMachine(server)
          : null
      const cycling =
        !trainer &&
        (!preferred ||
          preferred === 'cyclingPower' ||
          preferred === 'speedCadence')
          ? await probeCyclingSensor(server, preferred)
          : null
      if (trainer) {
        isTrainer = true
        this.profile = 'fitnessMachine'
        characteristic = trainer.bikeData
        if (trainer.features.setsTargetPower)
          this.trainerControl = await this.probeControl(
            trainer.service,
            trainer.features,
          )
        this.source.metrics = trainer.features.metrics
        this.trainerCapabilities = {
          reportsDistance: trainer.features.reportsDistance,
          targetPower: this.trainerControl?.range ?? null,
        }
      } else if (cycling) {
        this.profile = cycling.profile
        this.source.metrics = cycling.metrics
        characteristic = cycling.characteristic
        readCycling = cyclingReader(
          this.profile,
          this.source.metrics,
          this.circumferenceMeters,
        )
      } else {
        if (preferred && preferred !== 'heartRate')
          throw new BluetoothDeviceDiscoveryOnlyError(
            this.source.name,
            'Select a device with the saved sensor’s Bluetooth service.',
          )
        try {
          const service = await server.getPrimaryService(heartRateService)
          characteristic = await service.getCharacteristic(heartRateMeasurement)
        } catch (error) {
          if (error instanceof DOMException && error.name === 'NotFoundError')
            throw new BluetoothDeviceDiscoveryOnlyError(
              this.source.name,
              error.message,
            )
          throw error
        }
        this.source.metrics = ['heartRateBpm']
        this.profile = 'heartRate'
      }
      if (!characteristic.properties.notify)
        throw new BluetoothDeviceDiscoveryOnlyError(
          this.source.name,
          'This sensor cannot send heart-rate notifications.',
        )
      if (!active) throw new BluetoothDisconnectedError()
      characteristic.addEventListener(
        'characteristicvaluechanged',
        readingChanged,
      )
      await characteristic.startNotifications()
      if (!active || !server.connected) throw new BluetoothDisconnectedError()
      subscribed = true
      this.preferredProfile = this.profile
      this.trace('gatt.subscribed', {
        profile: this.profile,
        targetPowerSupported: this.trainerControl !== undefined,
      })
      if (!isTrainer)
        void this.readBattery().then((percentage) => {
          if (active && this.gatt.connected) this.batteryPercent = percentage
        })
    } catch (error) {
      this.reportConnectionIssue({
        kind: gattConnected ? 'sensorSetupFailed' : 'gattConnectFailed',
        profile: characteristic ? this.profile : this.preferredProfile,
        errorType:
          error instanceof BluetoothDisconnectedError
            ? 'Disconnected'
            : error instanceof BluetoothDeviceDiscoveryOnlyError
              ? 'UnsupportedService'
              : bluetoothErrorType(error),
      })
      await this.disconnect()
      throw error
    }
  }

  async disconnect() {
    if (this.gatt.connected)
      this.trace('gatt.disconnectRequested', { profile: this.profile })
    this.batteryPercent = null
    try {
      // Stop was acknowledged, so the disconnect goes ahead. The control keeps
      // the warning and turns it into `error` on detach for the workout.
      if (this.gatt.connected)
        await this.trainerControl?.stop().catch((error: unknown) => {
          if (!(error instanceof TrainerReleaseUnconfirmedError)) throw error
        })
    } finally {
      this.cleanup?.()
      this.trainerControl?.detach()
      this.trainerControl = undefined
      if (this.gatt.connected) this.gatt.disconnect()
    }
  }
}
