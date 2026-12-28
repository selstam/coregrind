import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const owner = 'test-owner'

function bluetooth(id = 'opaque-browser-sensor-id') {
  const characteristic = Object.assign(new EventTarget(), {
    properties: { notify: true },
    startNotifications: async () => characteristic,
    readValue: async () => new DataView(Uint8Array.of(83).buffer),
  })
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true
      return gatt
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false
    }),
    getPrimaryService: async () => ({
      getCharacteristic: async () => characteristic,
    }),
  }
  const device = Object.assign(new EventTarget(), {
    id,
    name: 'Test strap',
    gatt,
  })
  return {
    device,
    gatt,
    requestDevice: vi.fn(async () => device),
    getDevices: vi.fn(async () => [device]),
    loseConnection() {
      gatt.connected = false
      device.dispatchEvent(new Event('gattserverdisconnected'))
    },
  }
}

async function setup(sensorAvailable: (name: string) => boolean = () => true) {
  const radio = bluetooth()
  vi.stubGlobal('navigator', {
    bluetooth: radio,
    locks: {
      request: async (
        name: string,
        _options: unknown,
        callback: (lock: object | null) => Promise<void>,
      ) => callback(sensorAvailable(name) ? {} : null),
    },
  })
  const { deviceManager } = await import('./deviceManager')
  deviceManager.setAuthenticatedOwner(owner)
  await deviceManager.discoverBluetoothDevice()
  const device = deviceManager
    .getSnapshot()
    .devices.find(({ source }) => source.kind === 'physical')!
  return { radio, deviceManager, id: device.source.id }
}

describe('saved devices', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    const saved = new Map<string, string>()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('looks for cycling services independently without matching names', async () => {
    const { radio } = await setup()
    expect(radio.requestDevice).toHaveBeenCalledWith({
      filters: [
        { services: ['heart_rate'] },
        { services: ['cycling_power'] },
        { services: ['cycling_speed_and_cadence'] },
        { services: [0x1826] },
        { services: ['d273f680-d548-419d-b9d1-fa0472345229'] },
      ],
      optionalServices: ['battery_service'],
    })
  })

  it('associates queued faults with the workout at occurrence time', async () => {
    const { radio, deviceManager } = await setup()
    Object.assign(navigator, { onLine: false })
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
      url === '/api/v1/account/csrf'
        ? Response.json({ token: 'test-token' })
        : new Response(null, { status: 204 }),
    )
    vi.stubGlobal('fetch', fetch)

    const sessionId = crypto.randomUUID()
    deviceManager.beginWorkout(owner, sessionId)
    radio.loseConnection()
    deviceManager.endWorkout(sessionId)
    radio.requestDevice.mockRejectedValueOnce(
      new DOMException('Bluetooth unavailable', 'NotAllowedError'),
    )
    await deviceManager.discoverBluetoothDevice()
    deviceManager.beginWorkout(owner, crypto.randomUUID())
    expect(fetch).not.toHaveBeenCalled()

    Object.assign(navigator, { onLine: true })
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)

    const [url, request] = fetch.mock.calls[1]
    expect(url).toBe('/api/v1/account/connection-diagnostics')
    const { events } = JSON.parse(request?.body as string)
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ kind: 'linkLost', sessionId })
    expect(events[1].kind).toBe('discoveryFailed')
    expect(events[1]).not.toHaveProperty('sessionId')
  })

  it('reports a discovered trainer without saving it or assigning a source', async () => {
    const { radio, deviceManager } = await setup()
    const trainer = bluetooth('trainer-id')
    trainer.device.name = 'Test trainer'
    trainer.gatt.getPrimaryService = async () => {
      throw new DOMException('Service unavailable', 'NotFoundError')
    }
    radio.requestDevice.mockResolvedValueOnce(trainer.device)
    const before = deviceManager.getSnapshot()

    await deviceManager.discoverBluetoothDevice({ browseAll: true })

    expect(radio.requestDevice).toHaveBeenLastCalledWith({
      acceptAllDevices: true,
      optionalServices: [
        'heart_rate',
        'battery_service',
        0x1826,
        'cycling_power',
        'cycling_speed_and_cadence',
      ],
    })
    expect(trainer.gatt.disconnect).toHaveBeenCalledOnce()
    expect(deviceManager.getSnapshot()).toMatchObject({
      devices: before.devices,
      selections: before.selections,
      discoveryNotice: expect.stringContaining('Found Test trainer'),
      error: '',
    })

    radio.requestDevice.mockRejectedValueOnce(
      new DOMException('Chooser cancelled', 'NotFoundError'),
    )
    await deviceManager.discoverBluetoothDevice()
    expect(deviceManager.getSnapshot()).toMatchObject({
      discovering: false,
      discoveryNotice: '',
      error: '',
    })
  })

  it('selects a newly paired sensor for its measurement and preserves other sources', async () => {
    const { radio, deviceManager, id } = await setup()
    expect(deviceManager.getSnapshot().selections.heartRateBpm).toBe(id)
    const powerWatts = 'coregrind-virtual-power-v1'
    await deviceManager.select({
      ...deviceManager.getSnapshot().selections,
      powerWatts,
    })

    const incompatible = bluetooth('incompatible-device')
    incompatible.gatt.connect.mockRejectedValueOnce(
      new Error('Unsupported device'),
    )
    radio.requestDevice.mockResolvedValueOnce(incompatible.device)
    await deviceManager.discoverBluetoothDevice()
    expect(deviceManager.getSnapshot().selections.heartRateBpm).toBe(id)

    const newSensor = bluetooth('second-heart-rate-sensor')
    radio.requestDevice.mockResolvedValueOnce(newSensor.device)
    await deviceManager.discoverBluetoothDevice()
    const state = deviceManager.getSnapshot()
    expect(state.selections.heartRateBpm).not.toBe(id)
    expect(state.selections.powerWatts).toBe(powerWatts)
    expect(
      state.devices.find(
        ({ source }) => source.id === state.selections.heartRateBpm,
      ),
    ).toMatchObject({ state: 'connected', selectedMetrics: ['heartRateBpm'] })

    await deviceManager.discoverBluetoothDevice()
    expect(deviceManager.getSnapshot().selections).toEqual(state.selections)
  })

  it('keeps Disconnect in force after reload until the rider reconnects', async () => {
    const { radio, deviceManager, id } = await setup()
    expect(radio.gatt.connect).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(
      deviceManager
        .getSnapshot()
        .devices.find(({ source }) => source.id === id),
    ).toMatchObject({ state: 'connected', batteryPercent: 83 })
    await deviceManager.disconnectAll()
    await deviceManager.selectVirtualSpeed(true)
    deviceManager.beginWorkout(owner, 'same-tab')
    await deviceManager.restoreWorkoutConnections('same-tab')
    expect(radio.gatt.connect).toHaveBeenCalledTimes(1)
    expect(deviceManager.getSnapshot().selections.heartRateBpm).toBe(id)

    vi.resetModules()
    const { deviceManager: reloaded } = await import('./deviceManager')
    reloaded.setAuthenticatedOwner(owner)
    reloaded.beginWorkout(owner, 'after-reload')
    await reloaded.restoreWorkoutConnections('after-reload')
    await vi.advanceTimersByTimeAsync(24000)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(1)
    await reloaded.connect(id)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(2)
    expect(radio.requestDevice).toHaveBeenCalledTimes(1)
    expect(reloaded.getSnapshot().selections.heartRateBpm).toBe(id)
    expect(reloaded.getSnapshot().virtualSpeedSelected).toBe(true)
    reloaded.setAuthenticatedOwner('other-owner')
    expect(reloaded.getSnapshot().virtualSpeedSelected).toBe(false)
  })

  it('connects a saved unassigned sensor on sign-in without opening a device view or picker', async () => {
    const { radio, deviceManager, id } = await setup()
    await deviceManager.select({
      ...deviceManager.getSnapshot().selections,
      heartRateBpm: null,
    })
    expect(radio.gatt.disconnect).toHaveBeenCalledOnce()

    vi.resetModules()
    const { deviceManager: reloaded } = await import('./deviceManager')
    reloaded.setAuthenticatedOwner(owner)
    await vi.advanceTimersByTimeAsync(0)
    await vi.waitFor(() =>
      expect(
        reloaded
          .getSnapshot()
          .devices.find((device) => device.source.id === id),
      ).toMatchObject({ state: 'connected', selectedMetrics: [] }),
    )
    expect(radio.gatt.connect).toHaveBeenCalledTimes(2)
    expect(radio.requestDevice).toHaveBeenCalledOnce()
  })

  it('tries a saved sensor again when its browser authorization becomes available', async () => {
    const { radio, deviceManager, id } = await setup()
    deviceManager.setAuthenticatedOwner(null)
    await vi.advanceTimersByTimeAsync(0)
    radio.getDevices.mockResolvedValue([])

    vi.resetModules()
    const { deviceManager: reloaded } = await import('./deviceManager')
    reloaded.setAuthenticatedOwner(owner)
    await vi.advanceTimersByTimeAsync(0)
    expect(reloaded.getSnapshot().unavailableDeviceIds.has(id)).toBe(true)
    radio.getDevices.mockResolvedValue([radio.device])
    await vi.advanceTimersByTimeAsync(8000)
    await vi.waitFor(() =>
      expect(
        reloaded
          .getSnapshot()
          .devices.find((device) => device.source.id === id),
      ).toMatchObject({ state: 'connected' }),
    )
    expect(radio.requestDevice).toHaveBeenCalledOnce()
  })

  it('honors a manual Disconnect saved by another tab', async () => {
    const { radio, deviceManager, id } = await setup()
    window.dispatchEvent(
      Object.assign(new Event('storage'), {
        key: `coregrind:devices:${owner}`,
        newValue: JSON.stringify({ version: 1, suspendedDevices: [id] }),
      }),
    )
    await vi.advanceTimersByTimeAsync(16000)
    expect(radio.gatt.connect).toHaveBeenCalledOnce()
    expect(radio.gatt.disconnect).toHaveBeenCalledOnce()
    expect(deviceManager.getSnapshot().selections.heartRateBpm).toBe(id)
  })

  it('defaults to hidden virtual devices and remembers visibility without changing assignments', async () => {
    const { deviceManager } = await setup()
    expect(deviceManager.getSnapshot().showVirtualDevices).toBe(false)
    await deviceManager.setVirtualDevicesVisible(true)
    await deviceManager.selectVirtualSpeed(true)
    deviceManager.setAuthenticatedOwner('other-owner')
    expect(deviceManager.getSnapshot().showVirtualDevices).toBe(false)
    deviceManager.setAuthenticatedOwner(owner)
    expect(deviceManager.getSnapshot().showVirtualDevices).toBe(true)
    await deviceManager.setVirtualDevicesVisible(false)
    expect(deviceManager.getSnapshot()).toMatchObject({
      showVirtualDevices: false,
      virtualSpeedSelected: true,
    })
  })

  it('keeps an unavailable source assigned until removal and isolates owners', async () => {
    const { radio, deviceManager, id } = await setup()
    radio.getDevices.mockResolvedValue([])
    deviceManager.setAuthenticatedOwner('other-owner')
    expect(
      deviceManager
        .getSnapshot()
        .devices.some(({ source }) => source.id === id),
    ).toBe(false)

    vi.resetModules()
    const { deviceManager: reloaded } = await import('./deviceManager')
    reloaded.setAuthenticatedOwner(owner)
    reloaded.beginWorkout(owner, 'next')
    await reloaded.restoreWorkoutConnections('next')
    expect(reloaded.getSnapshot().unavailableDeviceIds.has(id)).toBe(true)
    expect(reloaded.getSnapshot().selections.heartRateBpm).toBe(id)
    expect(radio.requestDevice).toHaveBeenCalledTimes(1)

    await reloaded.remove(id)
    expect(reloaded.getSnapshot().selections.heartRateBpm).toBeNull()
    expect(
      reloaded.getSnapshot().devices.some(({ source }) => source.id === id),
    ).toBe(false)
  })

  it('reuses the selected browser device for its owner without a persistent permission API', async () => {
    const { radio, deviceManager, id } = await setup()
    Object.defineProperty(radio, 'getDevices', { value: undefined })

    deviceManager.setAuthenticatedOwner('other-owner')
    expect(
      deviceManager
        .getSnapshot()
        .devices.some(({ source }) => source.id === id),
    ).toBe(false)
    deviceManager.setAuthenticatedOwner(owner)
    const stop = deviceManager.watchConnections()
    await vi.advanceTimersByTimeAsync(0)
    expect(
      deviceManager.getSnapshot().devices.find(({ source }) => source.id === id)
        ?.state,
    ).toBe('connected')
    expect(radio.requestDevice).toHaveBeenCalledOnce()
    expect(radio.gatt.connect).toHaveBeenCalledTimes(2)

    stop()
    radio.loseConnection()
    const stopAgain = deviceManager.watchConnections()
    await vi.advanceTimersByTimeAsync(0)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(3)
    expect(radio.requestDevice).toHaveBeenCalledOnce()
    stopAgain()
  })

  it('relinks a saved row to a newly selected browser identity and keeps its assignment', async () => {
    const { radio, deviceManager, id } = await setup()
    radio.getDevices.mockResolvedValue([])
    deviceManager.setAuthenticatedOwner('other-owner')
    deviceManager.setAuthenticatedOwner(owner)
    const replacement = bluetooth('changed-browser-id')
    radio.requestDevice.mockResolvedValueOnce(replacement.device)
    await deviceManager.discoverBluetoothDevice({ expectedId: id })
    const saved = deviceManager.getSnapshot()
    expect(saved.selections.heartRateBpm).not.toBe(id)
    expect(
      saved.devices.filter((device) => device.source.kind === 'physical'),
    ).toEqual([
      expect.objectContaining({
        source: expect.objectContaining({ id: saved.selections.heartRateBpm }),
        state: 'connected',
        selectedMetrics: ['heartRateBpm'],
      }),
    ])
    expect(replacement.gatt.connect).toHaveBeenCalledOnce()
  })

  it('continues retrying beyond the initial backoff while a view is open', async () => {
    const { radio, deviceManager, id } = await setup()
    const stop = deviceManager.watchConnections()
    await vi.advanceTimersByTimeAsync(0)
    for (let attempt = 0; attempt < 5; attempt++)
      radio.gatt.connect.mockRejectedValueOnce(
        new DOMException('Signal lost', 'NetworkError'),
      )
    radio.loseConnection()
    await vi.advanceTimersByTimeAsync(23000)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(6)
    expect(
      deviceManager.getSnapshot().devices.find((d) => d.source.id === id)
        ?.reconnecting,
    ).toBe(true)
    await vi.advanceTimersByTimeAsync(8000)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(7)
    expect(
      deviceManager.getSnapshot().devices.find((d) => d.source.id === id)
        ?.state,
    ).toBe('connected')

    radio.loseConnection()
    stop()
    await vi.advanceTimersByTimeAsync(8000)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(8)
  })

  it('retries a Bluetooth sensor while another tab holds it', async () => {
    let available = true
    const { deviceManager, id } = await setup(() => available)
    const device = () =>
      deviceManager.getSnapshot().devices.find((d) => d.source.id === id)
    await deviceManager.disconnect(id)
    available = false
    const stop = deviceManager.watchConnections()
    await deviceManager.connect(id)
    expect(device()?.state).not.toBe('connected')
    expect(device()?.reconnecting).toBe(true)
    available = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(device()?.state).toBe('connected')
    stop()
  })

  it('starts a selected virtual sensor even while another tab uses it', async () => {
    const id = 'coregrind-virtual-power-v1'
    const { deviceManager } = await setup((name) => !name.endsWith(id))
    const stop = deviceManager.watchConnections()
    await deviceManager.select({
      ...deviceManager.getSnapshot().selections,
      powerWatts: id,
    })
    const device = () =>
      deviceManager.getSnapshot().devices.find((d) => d.source.id === id)
    expect(device()?.state).toBe('connected')
    await deviceManager.disconnect(id)
    await vi.advanceTimersByTimeAsync(10000)
    expect(device()?.state).toBe('disconnected')
    expect(deviceManager.getSnapshot().selections.powerWatts).toBe(id)
    stop()
  })

  it('starts an assigned virtual sensor on sign-in without opening a device view', async () => {
    const id = 'coregrind-virtual-power-v1'
    const { deviceManager } = await setup()
    await deviceManager.select({
      ...deviceManager.getSnapshot().selections,
      powerWatts: id,
    })

    vi.resetModules()
    const { deviceManager: reloaded } = await import('./deviceManager')
    reloaded.setAuthenticatedOwner(owner)
    await vi.advanceTimersByTimeAsync(0)
    await vi.waitFor(() =>
      expect(
        reloaded.getSnapshot().devices.find((d) => d.source.id === id)?.state,
      ).toBe('connected'),
    )
  })
})
