import { describe, expect, it } from 'vitest'
import { noSensorSelections, SensorHub } from './sensorHub.js'
import { VirtualSensorDevice, virtualSensorSources } from './sensors.js'

describe('sensor hub', () => {
  it('applies no part of a selection that includes an unsupported measurement', async () => {
    const clock = {
      nowMilliseconds: () => 0,
      utcNow: () => '2026-01-01T00:00:00.000Z',
    }
    const source = virtualSensorSources.find(
      (candidate) => candidate.id === 'coregrind-virtual-power-v1',
    )!
    const hub = new SensorHub(
      clock,
      () => {},
      () => {},
    )
    hub.register(new VirtualSensorDevice(clock, source))

    await expect(
      hub.select({
        ...noSensorSelections(),
        powerWatts: source.id,
        heartRateBpm: source.id,
      }),
    ).rejects.toThrow('does not advertise the selected measurement')

    expect(hub.selections).toEqual(noSensorSelections())
    expect(hub.snapshot()[0].selectedMetrics).toEqual([])
  })
})
