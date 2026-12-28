import {
  noSensorSelections,
  SensorHub,
  type SelectedSensorReading,
} from '@coregrind/trainer-core'
import { afterEach, expect, it, vi } from 'vitest'
import {
  cyclingReader,
  decodeCyclingPower,
  decodeSpeedCadence,
} from './bluetoothCycling'
import { requestBluetoothSensor } from './bluetoothSensors'

const bytes = (...values: number[]) =>
  new DataView(Uint8Array.from(values).buffer)

function rotationPacket(
  profile: 'cyclingPower' | 'speedCadence',
  wheel: [number, number] | null,
  crank: [number, number] | null,
  watts = 200,
) {
  const power = profile === 'cyclingPower'
  const value = new DataView(
    new ArrayBuffer((power ? 4 : 1) + (wheel ? 6 : 0) + (crank ? 4 : 0)),
  )
  value.setUint8(
    0,
    (wheel ? (power ? 16 : 1) : 0) | (crank ? (power ? 32 : 2) : 0),
  )
  if (power) value.setInt16(2, watts, true)
  let offset = power ? 4 : 1
  if (wheel) {
    value.setUint32(offset, wheel[0], true)
    value.setUint16(offset + 4, wheel[1], true)
    offset += 6
  }
  if (crank) {
    value.setUint16(offset, crank[0], true)
    value.setUint16(offset + 2, crank[1], true)
  }
  return value
}

function peripheral(
  profile: 'cyclingPower' | 'speedCadence',
  featureFlags: number,
) {
  let now = 0
  const power = profile === 'cyclingPower'
  const data = Object.assign(new EventTarget(), {
    value: bytes(),
    properties: { notify: true },
    startNotifications: vi.fn(async () => data),
  })
  const features = Object.assign(new EventTarget(), {
    properties: { notify: false, read: true },
    startNotifications: async () => features,
    readValue: async () =>
      power ? bytes(featureFlags, 0, 0, 0) : bytes(featureFlags, 0),
  })
  const gatt = {
    connected: false,
    async connect() {
      gatt.connected = true
      return gatt
    },
    disconnect() {
      gatt.connected = false
      device.dispatchEvent(new Event('gattserverdisconnected'))
    },
    async getPrimaryService(uuid: string | number) {
      if (uuid !== (power ? 'cycling_power' : 'cycling_speed_and_cadence'))
        throw new DOMException('Service unavailable', 'NotFoundError')
      return {
        async getCharacteristic(id: string | number) {
          if (id === (power ? 0x2a63 : 0x2a5b)) return data
          if (id === (power ? 0x2a65 : 0x2a5c)) return features
          throw new DOMException('Characteristic unavailable', 'NotFoundError')
        },
      }
    },
  }
  const device = Object.assign(new EventTarget(), {
    id: 'cycling-peripheral',
    name: 'Test cycling sensor',
    gatt,
  })
  return {
    device,
    gatt,
    clock: {
      nowMilliseconds: () => now,
      utcNow: () => new Date(now).toISOString(),
    },
    requestDevice: vi.fn(async () => device),
    getDevices: async () => [device],
    notify(value: DataView<ArrayBuffer>, at: number) {
      now = at
      data.value = value
      data.dispatchEvent(new Event('characteristicvaluechanged'))
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('decodes signed power and skips optional balance, torque and trailing CPS fields', () => {
  const packet = bytes(
    0x35,
    0x08,
    0xfe,
    0xff,
    51,
    1,
    0,
    16,
    0,
    0,
    0,
    0,
    8,
    3,
    0,
    0,
    4,
    8,
    0,
  )
  expect(decodeCyclingPower(packet)).toEqual({
    powerWatts: -2,
    wheel: { revolutions: 16, ticks: 2048 },
    crank: { revolutions: 3, ticks: 1024 },
  })
  expect(
    decodeCyclingPower(new DataView(packet.buffer, 0, packet.byteLength - 1)),
  ).toBeNull()
  expect(decodeSpeedCadence(bytes(0))).toBeNull()
  expect(decodeSpeedCadence(bytes(2, 1, 0))).toBeNull()
  expect(
    decodeSpeedCadence(rotationPacket('speedCadence', null, [16, 500])),
  ).toEqual({
    powerWatts: null,
    crank: { revolutions: 16, ticks: 500 },
    wheel: undefined,
  })
})

it('uses profile-specific clocks, handles rollover and requires configured wheel circumference', () => {
  const metrics = ['powerWatts', 'speedMetersPerSecond', 'cadenceRpm'] as const
  const read = cyclingReader('cyclingPower', metrics, 2.1)
  const unconfigured = cyclingReader('cyclingPower', metrics, null)
  const first = rotationPacket('cyclingPower', [1008, 65048], [65535, 64512])
  const second = rotationPacket('cyclingPower', [1016, 1560], [1, 0])
  expect(read(first, 0)).toEqual({
    powerWatts: 200,
    speedMetersPerSecond: null,
    cadenceRpm: null,
  })
  expect(read(second, 1000)).toEqual({
    powerWatts: 200,
    speedMetersPerSecond: 16.8,
    cadenceRpm: 120,
  })
  unconfigured(first, 0)
  expect(unconfigured(second, 1000)).toMatchObject({
    speedMetersPerSecond: null,
    cadenceRpm: 120,
  })

  const csc = cyclingReader('speedCadence', metrics, 2.1)
  csc(rotationPacket('speedCadence', [8, 64512], [20, 64512]), 0)
  expect(
    csc(rotationPacket('speedCadence', [10, 0], [21, 0]), 1000),
  ).toMatchObject({ cadenceRpm: 60, speedMetersPerSecond: 4.2 })
})

it('suppresses rate estimates across missing data, long gaps, reversals and resets', () => {
  const read = cyclingReader(
    'speedCadence',
    ['cadenceRpm', 'speedMetersPerSecond'],
    2.1,
  )
  read(rotationPacket('speedCadence', [10, 0], [20, 0]), 0)
  const rotating = rotationPacket('speedCadence', [12, 1024], [21, 1024])
  expect(read(rotating, 1000)).toMatchObject({
    speedMetersPerSecond: 4.2,
    cadenceRpm: 60,
  })
  expect(read(rotating, 2000)).toMatchObject({
    speedMetersPerSecond: 4.2,
    cadenceRpm: 60,
  })
  read(rotating, 3000)
  expect(read(rotating, 4000)).toMatchObject({
    speedMetersPerSecond: 0,
    cadenceRpm: 0,
  })
  expect(read(rotating, 7000)).toMatchObject({
    speedMetersPerSecond: null,
    cadenceRpm: null,
  })
  expect(
    read(rotationPacket('speedCadence', [11, 8192], [1, 8192]), 8000),
  ).toMatchObject({ speedMetersPerSecond: null, cadenceRpm: null })
  expect(
    read(rotationPacket('speedCadence', [12, 9216], null), 9000),
  ).toMatchObject({ speedMetersPerSecond: 2.1, cadenceRpm: null })
  expect(read(bytes(1), 10000)).toMatchObject({ speedMetersPerSecond: null })
  expect(
    read(rotationPacket('speedCadence', [14, 11264], null), 11000),
  ).toMatchObject({ speedMetersPerSecond: null })
})

it.each([
  ['cyclingPower', 8, 'powerWatts'],
  ['speedCadence', 2, 'cadenceRpm'],
] as const)(
  'discovers and routes %s readings through the physical sensor hub',
  async (profile, flags, selected) => {
    const radio = peripheral(profile, flags)
    const device = await requestBluetoothSensor(radio, radio.clock, 'all')
    const readings: SelectedSensorReading[] = []
    const hub = new SensorHub(
      radio.clock,
      () => {},
      (packet) => readings.push(packet),
    )
    hub.register(device)
    await hub.connect(device.source.id, { allowUnassigned: true })
    expect(device.profile).toBe(profile)
    expect(device.trainerCapabilities).toBeUndefined()
    expect(device.source.metrics).toContain(selected)
    await hub.select({ ...noSensorSelections(), [selected]: device.source.id })
    radio.notify(rotationPacket(profile, null, [1, 0], 150), 1000)
    radio.notify(rotationPacket(profile, null, [2, 1024], 160), 2000)
    expect(readings.at(-1)).toMatchObject({
      source: { kind: 'physical' },
      reading: { [selected]: profile === 'cyclingPower' ? 160 : 60 },
    })
    if (profile === 'cyclingPower') {
      radio.notify(rotationPacket(profile, null, [3, 2048], -5), 3000)
      expect(readings.at(-1)?.reading.powerWatts).toBeNull()
    }
    await hub.disconnectAll()
  },
)

it('persists wheel circumference and selection for a reconnecting standalone speed sensor', async () => {
  vi.resetModules()
  vi.useFakeTimers()
  const radio = peripheral('speedCadence', 1)
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', {
    bluetooth: radio,
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        fn: (lock: object) => Promise<void>,
      ) => fn({}),
    },
  })
  const { deviceManager } = await import('./deviceManager')
  deviceManager.setAuthenticatedOwner('test-owner')
  await deviceManager.discoverBluetoothDevice()
  const id = deviceManager.getSnapshot().selections.speedMetersPerSecond!
  expect(
    deviceManager.getSnapshot().devices.find(({ source }) => source.id === id),
  ).toMatchObject({ wheelCircumferenceMeters: null, state: 'connected' })
  await deviceManager.setWheelCircumference(id, 2.105)
  expect(
    deviceManager.getSnapshot().devices.find(({ source }) => source.id === id),
  ).toMatchObject({ wheelCircumferenceMeters: 2.105, state: 'connected' })
  deviceManager.setAuthenticatedOwner('other-owner')
  expect(deviceManager.getSnapshot().selections.speedMetersPerSecond).toBeNull()
  deviceManager.setAuthenticatedOwner('test-owner')
  deviceManager.beginWorkout('test-owner', 'test-ride')
  await deviceManager.restoreWorkoutConnections('test-ride')
  expect(deviceManager.getSnapshot().selections.speedMetersPerSecond).toBe(id)
  expect(
    deviceManager.getSnapshot().devices.find(({ source }) => source.id === id),
  ).toMatchObject({ wheelCircumferenceMeters: 2.105, state: 'connected' })
  expect(radio.requestDevice).toHaveBeenCalledOnce()
  await deviceManager.disconnectAll()
})
