import {
  noSensorSelections,
  SensorHub,
  type SelectedSensorReading,
} from '@coregrind/trainer-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestBluetoothSensor } from './bluetoothSensors'
import { parseHeartRateMeasurement } from './heartRateMeasurement'

const packet = (...bytes: number[]) =>
  new DataView(Uint8Array.from(bytes).buffer)

it('decodes supported BPM widths and ignores energy and RR intervals', () => {
  expect(parseHeartRateMeasurement(packet(0, 137))).toBe(137)
  expect(parseHeartRateMeasurement(packet(0, 255))).toBe(255)
  expect(parseHeartRateMeasurement(packet(0x1f, 160, 0, 1, 0, 30, 2))).toBe(160)
  const buffer = Uint8Array.of(0xff, 0x02, 150, 0xff).buffer
  expect(parseHeartRateMeasurement(new DataView(buffer, 1, 2))).toBe(150)
})

it('leaves heart rate unavailable for invalid packets, unsupported values, or lost skin contact', () => {
  for (const value of [
    packet(),
    packet(1, 140),
    packet(4, 140),
    packet(0, 0),
    packet(1, 0, 1),
    packet(8, 140, 0),
    packet(16, 140, 0),
  ])
    expect(parseHeartRateMeasurement(value)).toBeNull()
})

function peripheral() {
  let now = 0
  const clock = {
    nowMilliseconds: () => now,
    utcNow: () => new Date(now).toISOString(),
  }
  const characteristic = Object.assign(new EventTarget(), {
    value: packet(),
    properties: { notify: true },
    startNotifications: vi.fn(async () => characteristic),
  })
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true
      return gatt
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false
      device.dispatchEvent(new Event('gattserverdisconnected'))
    }),
    getPrimaryService: vi.fn(async () => ({ getCharacteristic })),
  }
  const getCharacteristic = vi.fn(async () => characteristic)
  const device = Object.assign(new EventTarget(), {
    id: 'mock-device',
    name: 'Test strap',
    gatt,
  })
  const requestDevice = vi.fn(async () => device)
  return {
    clock,
    characteristic,
    gatt,
    getCharacteristic,
    requestDevice,
    notify(...bytes: number[]) {
      now += 1_000
      characteristic.value = packet(...bytes)
      characteristic.dispatchEvent(new Event('characteristicvaluechanged'))
    },
    advance(milliseconds: number) {
      now += milliseconds
    },
  }
}

it('discovers by Heart Rate Service, routes physical readings, and resets continuity after a dropout', async () => {
  const radio = peripheral()
  const adapter = await requestBluetoothSensor(radio, radio.clock, 'heartRate')
  expect(radio.requestDevice).toHaveBeenCalledWith({
    filters: [{ services: ['heart_rate'] }],
    optionalServices: ['battery_service'],
  })
  expect(radio.gatt.connect).not.toHaveBeenCalled()
  const readings: SelectedSensorReading[] = []
  const release = vi.fn()
  const hub = new SensorHub(
    radio.clock,
    () => {},
    (reading) => readings.push(reading),
    async () => release,
  )
  hub.register(adapter)
  const id = adapter.source.id
  await expect(hub.connect(id)).rejects.toThrow('Assign a measurement role')
  await hub.select({ ...noSensorSelections(), heartRateBpm: id })
  await hub.connect(id)
  expect(radio.gatt.getPrimaryService).toHaveBeenCalledWith('heart_rate')
  expect(radio.getCharacteristic).toHaveBeenCalledWith('heart_rate_measurement')
  radio.notify(0, 131)
  expect(readings[0]).toMatchObject({
    source: {
      id,
      kind: 'physical',
      name: 'Test strap',
      metrics: ['heartRateBpm'],
    },
    reading: {
      sourceId: id,
      heartRateBpm: 131,
      powerWatts: null,
      cadenceRpm: null,
    },
  })
  radio.notify(4, 131)
  expect(readings[1].reading.heartRateBpm).toBeNull()
  radio.advance(2_501)
  expect(hub.snapshot()[0]).toMatchObject({ state: 'connected', reading: null })
  radio.gatt.disconnect()
  expect(hub.snapshot()[0]).toMatchObject({
    state: 'error',
    reading: null,
    error: expect.stringContaining('connection lost'),
  })
  expect(release).toHaveBeenCalledOnce()
  radio.notify(0, 132)
  expect(readings).toHaveLength(2)
  expect(radio.gatt.connect).toHaveBeenCalledOnce()
  await hub.connect(id)
  radio.notify(0, 133)
  expect(readings).toHaveLength(3)
  expect(readings[2].connectionId).not.toBe(readings[0].connectionId)
  await hub.disconnect(id)
  radio.notify(0, 134)
  expect(readings).toHaveLength(3)
  expect(hub.snapshot()[0].state).toBe('disconnected')
  expect(release).toHaveBeenCalledTimes(2)
})

it('cleans up a notification failure and allows a later explicit retry', async () => {
  const radio = peripheral()
  const device = await requestBluetoothSensor(radio, radio.clock, 'heartRate')
  const receive = vi.fn()
  const lost = vi.fn()
  radio.characteristic.startNotifications.mockImplementationOnce(async () => {
    radio.gatt.disconnect()
    return radio.characteristic
  })
  await expect(device.connect(receive, lost)).rejects.toThrow(
    'disconnected while connecting',
  )
  expect(radio.gatt.connected).toBe(false)
  await device.connect(receive, lost)
  radio.notify(0, 149)
  expect(receive).toHaveBeenCalledOnce()
  expect(lost).not.toHaveBeenCalled()
  await device.disconnect()
})

describe('automatic heart-rate reconnect', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  async function selectedSensor() {
    const radio = peripheral()
    const device = await requestBluetoothSensor(radio, radio.clock, 'heartRate')
    const readings: SelectedSensorReading[] = []
    const release = vi.fn()
    const reserve = vi.fn(async () => release)
    const hub = new SensorHub(
      radio.clock,
      () => {},
      (packet) => readings.push(packet),
      reserve,
    )
    const id = device.source.id
    hub.register(device)
    await hub.select({ ...noSensorSelections(), heartRateBpm: id })
    return { radio, hub, id, readings, release, reserve }
  }

  it('retries when the link drops during service discovery', async () => {
    const { radio, hub, id, release, reserve, readings } =
      await selectedSensor()
    radio.gatt.getPrimaryService.mockImplementationOnce(async () => {
      radio.gatt.disconnect()
      throw new DOMException(
        'GATT Server is disconnected. Cannot retrieve services.',
        'NetworkError',
      )
    })
    await hub.connect(id)
    expect(hub.snapshot()[0]).toMatchObject({
      reconnecting: true,
      reading: null,
    })
    expect(release).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(radio.gatt.connect).toHaveBeenCalledTimes(2)
    expect(reserve).toHaveBeenCalledTimes(2)
    expect(hub.snapshot()[0]).toMatchObject({
      state: 'connected',
      reconnecting: false,
    })
    radio.notify(0, 130)
    expect(readings[0].reading.heartRateBpm).toBe(130)
    await hub.disconnectAll()
  })

  it('resumes readings under a fresh connection after a drop, while stale readings leave the link alone', async () => {
    const { radio, hub, id, readings } = await selectedSensor()
    await hub.connect(id)
    radio.notify(0, 140)
    radio.advance(2_501)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(radio.gatt.connect).toHaveBeenCalledOnce()

    radio.gatt.disconnect()
    expect(hub.snapshot()[0]).toMatchObject({
      reconnecting: true,
      reading: null,
    })
    radio.notify(0, 141)
    expect(readings).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    radio.notify(0, 142)
    expect(readings[1].reading.heartRateBpm).toBe(142)
    expect(readings[1].connectionId).not.toBe(readings[0].connectionId)
    await hub.disconnectAll()
  })

  it('backs off and stops after four attempts', async () => {
    const { radio, hub, id } = await selectedSensor()
    await hub.connect(id)
    radio.gatt.connect.mockRejectedValue(
      new DOMException('Out of range.', 'NetworkError'),
    )
    radio.gatt.disconnect()
    for (const [attempt, delay] of [1_000, 2_000, 4_000, 8_000].entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(radio.gatt.connect).toHaveBeenCalledTimes(attempt + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(radio.gatt.connect).toHaveBeenCalledTimes(attempt + 2)
    }
    await vi.advanceTimersByTimeAsync(20_000)
    expect(hub.snapshot()[0]).toMatchObject({
      state: 'error',
      reconnecting: false,
      error: 'Out of range.',
    })
    expect(radio.gatt.connect).toHaveBeenCalledTimes(5)
  })

  it.each(['disconnect', 'unassign', 'disconnect all'] as const)(
    'cancels a pending retry on %s',
    async (action) => {
      const { radio, hub, id } = await selectedSensor()
      await hub.connect(id)
      radio.gatt.disconnect()
      if (action === 'disconnect') await hub.disconnect(id)
      if (action === 'unassign') await hub.select(noSensorSelections())
      if (action === 'disconnect all') await hub.disconnectAll()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(radio.gatt.connect).toHaveBeenCalledOnce()
      expect(hub.snapshot()[0]).toMatchObject({
        reconnecting: false,
        state: 'disconnected',
        error: '',
      })
    },
  )

  it('reports a permanent service error without retrying', async () => {
    const { radio, hub, id } = await selectedSensor()
    radio.gatt.getPrimaryService.mockRejectedValueOnce(
      new DOMException('Heart Rate Service was not found.', 'NotFoundError'),
    )
    await expect(hub.connect(id)).rejects.toThrow(
      'Heart Rate Service was not found.',
    )
    await vi.advanceTimersByTimeAsync(20_000)
    expect(radio.gatt.connect).toHaveBeenCalledOnce()
    expect(hub.snapshot()[0].reconnecting).toBe(false)
  })
})
