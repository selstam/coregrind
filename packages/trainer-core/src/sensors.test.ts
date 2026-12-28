import { describe, expect, it, vi } from 'vitest'
import {
  SensorConnection,
  sensorFreshnessMilliseconds,
  type SensorDevice,
  type SensorReading,
} from './sensors.js'

const observedAtUtc = '2026-01-01T00:00:00.000Z'

function sample(
  monotonicMilliseconds: number,
  values: Partial<SensorReading> = {},
): SensorReading {
  return {
    sourceId: 'sensor',
    observedAtUtc,
    monotonicMilliseconds,
    powerWatts: 200,
    heartRateBpm: 140,
    cadenceRpm: 90,
    ...values,
  }
}

function setup(overrides: Partial<SensorDevice> = {}) {
  const clock = { now: 10_000 }
  let emit: (reading: SensorReading) => void = () => {}
  const device: SensorDevice = {
    source: {
      id: 'sensor',
      name: 'Test sensor',
      kind: 'physical',
      metrics: ['powerWatts', 'heartRateBpm'],
    },
    async connect(receive) {
      emit = receive
    },
    async disconnect() {},
    ...overrides,
  }
  const receive = vi.fn<(reading: SensorReading) => void>()
  const connection = new SensorConnection(
    { nowMilliseconds: () => clock.now, utcNow: () => observedAtUtc },
    () => {},
    receive,
  )
  return {
    clock,
    connection,
    device,
    receive,
    emit: (reading: SensorReading) => emit(reading),
  }
}

describe('sensor connection', () => {
  it('discards samples that are foreign, stale, future, repeated or undated', async () => {
    const { clock, connection, device, receive, emit } = setup()
    await connection.connect(device)

    emit(sample(clock.now, { sourceId: 'other' }))
    emit(sample(clock.now - sensorFreshnessMilliseconds - 1))
    emit(sample(clock.now + 1))
    emit(sample(Number.NaN))
    emit(sample(clock.now, { observedAtUtc: 'not a timestamp' }))
    expect(receive).not.toHaveBeenCalled()
    expect(connection.latest()).toBeNull()

    emit(sample(clock.now - 100))
    emit(sample(clock.now - 100, { powerWatts: 300 }))
    emit(sample(clock.now - 200, { powerWatts: 300 }))
    expect(receive).toHaveBeenCalledTimes(1)
    expect(connection.latest()?.powerWatts).toBe(200)
  })

  it('reports impossible or unadvertised measurements as unavailable', async () => {
    const { clock, connection, device, emit } = setup()
    await connection.connect(device)

    emit(sample(clock.now - 2, { powerWatts: 0, heartRateBpm: 255 }))
    expect(connection.latest()).toMatchObject({
      powerWatts: 0,
      heartRateBpm: 255,
      cadenceRpm: null,
    })

    emit(sample(clock.now - 1, { powerWatts: 5001, heartRateBpm: 0 }))
    expect(connection.latest()).toMatchObject({
      powerWatts: null,
      heartRateBpm: null,
    })

    emit(sample(clock.now, { powerWatts: -1, heartRateBpm: Number.NaN }))
    expect(connection.latest()).toMatchObject({
      powerWatts: null,
      heartRateBpm: null,
    })
  })

  it('expires a reading only after the freshness window has passed', async () => {
    const { clock, connection, device, emit } = setup()
    await connection.connect(device)
    emit(sample(clock.now))

    clock.now += sensorFreshnessMilliseconds
    expect(connection.latest()?.powerWatts).toBe(200)

    clock.now += 1
    expect(connection.latest()).toBeNull()
    expect(connection.lastObservedAtUtc).toBe(observedAtUtc)
    expect(connection.state).toBe('connected')
  })

  it('keeps the original error when cleanup after a failed connect also fails', async () => {
    const disconnect = vi.fn(async () => {
      throw new Error('Cleanup failed.')
    })
    const { connection, device } = setup({
      async connect() {
        throw new Error('Pairing failed.')
      },
      disconnect,
    })

    await expect(connection.connect(device)).rejects.toThrow('Pairing failed.')

    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(connection.state).toBe('error')
    expect(connection.error).toBe('Pairing failed.')
    expect(connection.source).toBeNull()
  })
})
