import { describe, expect, it } from 'vitest'
import { TelemetrySampler, insertSamples } from './telemetrySampler'
import {
  sensorStatistics,
  validateTelemetry,
  withVirtualSpeedSamples,
  VirtualSpeedCounter,
  type ActivityTelemetry,
  type RecordedSensorSample,
} from './telemetry'
import { virtualSpeedMetersPerSecond } from '@coregrind/trainer-core'
import { activityPowerLoad } from './powerLoad'

/** The best average power over `seconds`, interpolating linearly as the power curve does. */
function best(samples: RecordedSensorSample[], seconds: number) {
  const points = samples.filter((s) => s.powerWatts != null)
  const at = (t: number) => {
    const i = points.findIndex((p) => p.activeSeconds >= t)
    if (i <= 0) return points[Math.max(i, 0)].powerWatts!
    const a = points[i - 1], b = points[i]
    const f = (t - a.activeSeconds) / (b.activeSeconds - a.activeSeconds)
    return a.powerWatts! + (b.powerWatts! - a.powerWatts!) * f
  }
  const step = 0.01
  const last = points.at(-1)!.activeSeconds - seconds
  let result = 0
  for (let start = points[0].activeSeconds; start <= last; start += 0.05) {
    let sum = 0
    for (let t = start; t < start + seconds; t += step) sum += at(t + step / 2) * step
    result = Math.max(result, sum / seconds)
  }
  return result
}

const reading = (
  activeSeconds: number,
  values: Partial<RecordedSensorSample> = {},
): RecordedSensorSample => ({
  sourceId: 'power',
  observedAtUtc: new Date(Date.UTC(2026, 0, 1) + activeSeconds * 1000).toISOString(),
  activeSeconds,
  continuityId: 'run-1',
  powerWatts: 200,
  heartRateBpm: null,
  cadenceRpm: null,
  ...values,
})

/** A reading from a cadence sensor, which is thinned. */
const cadence = (
  activeSeconds: number,
  values: Partial<RecordedSensorSample> = {},
) =>
  reading(activeSeconds, {
    sourceId: 'cadence',
    powerWatts: null,
    cadenceRpm: 90,
    ...values,
  })

function record(sampler: TelemetrySampler, readings: RecordedSensorSample[]) {
  let samples: RecordedSensorSample[] = []
  for (const sample of readings)
    samples = insertSamples(samples, sampler.offer(sample))
  return insertSamples(samples, sampler.flush())
}

describe('telemetry sampler', () => {
  it('keeps one 4 Hz reading per second from a source without power', () => {
    const readings = Array.from({ length: 40 }, (_, i) =>
      cadence(i * 0.25, { cadenceRpm: 80 + i }),
    )
    const samples = record(new TelemetrySampler(), readings)
    expect(samples.map((s) => s.activeSeconds)).toEqual([
      0, 0.75, 1.75, 2.75, 3.75, 4.75, 5.75, 6.75, 7.75, 8.75, 9.75,
    ])
    // Kept readings are unchanged.
    expect(samples[1]).toBe(readings[3])
    expect(sensorStatistics(samples, 'cadenceRpm').coveredSeconds).toBe(9.75)
  })

  it('keeps every 4 Hz power reading exactly as received', () => {
    const readings = Array.from({ length: 40 }, (_, i) =>
      reading(i * 0.25, { powerWatts: 100 + i, cadenceRpm: 90 }),
    )
    const samples = record(new TelemetrySampler(), readings)
    expect(samples).toHaveLength(readings.length)
    samples.forEach((sample, i) => expect(sample).toBe(readings[i]))
  })

  it('leaves 1 s and 5 s power bests and work unchanged with 4 Hz power', () => {
    // 4 Hz pedal-stroke oscillation: three 1200 W readings and one 800 W reading per second
    // during a 10 s effort.
    const readings = Array.from({ length: 160 }, (_, i) => {
      const t = i * 0.25
      const effort = t >= 15 && t < 25
      return reading(t, {
        powerWatts: effort ? (i % 4 === 3 ? 800 : 1200) : 200,
      })
    })
    const samples = record(new TelemetrySampler(), readings)
    expect(best(samples, 1)).toBe(best(readings, 1))
    expect(best(samples, 5)).toBe(best(readings, 5))
    expect(best(samples, 5)).toBeCloseTo(1100, -1)
    expect(sensorStatistics(samples, 'powerWatts')).toEqual(
      sensorStatistics(readings, 'powerWatts'),
    )
  })

  it('records a null gap inside a second of 4 Hz power where it was observed', () => {
    const readings = Array.from({ length: 80 }, (_, i) => {
      const t = i * 0.25
      return reading(t, { powerWatts: t === 10.25 || t === 10.5 ? null : 300 })
    })
    const samples = record(new TelemetrySampler(), readings)
    const around = samples.filter(
      (s) => s.activeSeconds >= 9.75 && s.activeSeconds <= 10.75,
    )
    expect(around.map((s) => [s.activeSeconds, s.powerWatts])).toEqual([
      [9.75, 300],
      [10, 300],
      [10.25, null],
      [10.5, null],
      [10.75, 300],
    ])
    const stored = sensorStatistics(samples, 'powerWatts')
    const measured = sensorStatistics(readings, 'powerWatts')
    expect(stored.coveredSeconds).toBe(measured.coveredSeconds)
    expect(stored.integral).toBe(measured.integral)
    expect(
      activityPowerLoad(samples, { ftpWatts: 250, activeSeconds: 19.75 }, stored.coveredSeconds)
        .partialPowerCoverage,
    ).toBe(false)
    expect(samples.every((s) => s.powerWatts === null || s.powerWatts === 300)).toBe(true)
    // Here every reading is kept: power readings always, and both nulls mark a transition.
    expect(samples).toHaveLength(readings.length)
  })

  it('records when another metric of a multi-metric source becomes unavailable', () => {
    const samples = record(new TelemetrySampler(), [
      reading(0, { cadenceRpm: 90 }),
      reading(0.25, { cadenceRpm: 90, powerWatts: 210 }),
      reading(0.5, { cadenceRpm: null, powerWatts: 220 }),
      reading(0.75, { cadenceRpm: null, powerWatts: 230 }),
    ])
    expect(samples.map((s) => [s.activeSeconds, s.powerWatts, s.cadenceRpm])).toEqual([
      [0, 200, 90],
      [0.25, 210, 90],
      [0.5, 220, null],
      [0.75, 230, null],
    ])
  })

  it('offers pending endpoints for a checkpoint without storing them', () => {
    const sampler = new TelemetrySampler()
    const kept = [cadence(0), cadence(0.25), cadence(0.5)].flatMap((sample) =>
      sampler.offer(sample),
    )
    expect(kept.map((s) => s.activeSeconds)).toEqual([0])
    expect(sampler.endpoints()).toEqual([cadence(0.5)])
    expect(sampler.endpoints()).toEqual(sampler.endpoints())
    // Offering endpoints does not change when the next sample is due.
    expect(sampler.offer(cadence(0.75))).toEqual([cadence(0.75)])
    expect(sampler.endpoints()).toEqual([])
  })

  it('keeps every reading of a 1 Hz sensor that jitters around second boundaries', () => {
    const times = [0.02, 0.97, 2.01, 2.98, 4.03, 4.99, 6.0, 7.04]
    const samples = record(
      new TelemetrySampler(),
      times.map((t) => reading(t, { sourceId: 'hr', heartRateBpm: 120 })),
    )
    expect(samples.map((s) => s.activeSeconds)).toEqual(times)
  })

  it('keeps the reading that bridges a slow stretch so coverage is not lost', () => {
    // 10.0 is kept, 10.5 is skipped, and 13.0 arrives 2.5 s after 10.5.
    const samples = record(new TelemetrySampler(), [
      cadence(10),
      cadence(10.5),
      cadence(13),
    ])
    expect(samples.map((s) => s.activeSeconds)).toEqual([10, 10.5, 13])
    expect(sensorStatistics(samples, 'cadenceRpm').coveredSeconds).toBe(3)
  })

  it('keeps the latest reading before a pause or the end', () => {
    const samples = record(new TelemetrySampler(), [
      cadence(20),
      cadence(20.25),
      cadence(20.5),
    ])
    expect(samples.map((s) => s.activeSeconds)).toEqual([20, 20.5])
  })

  it('stores no more than N + 1 readings in N seconds from a 10 Hz sensor', () => {
    const readings = Array.from({ length: 600 }, (_, i) => cadence(i / 10))
    const sampler = new TelemetrySampler()
    const kept = readings.flatMap((sample) => sampler.offer(sample))
    expect(kept.length).toBeLessThanOrEqual(61)
    expect(kept.length).toBeGreaterThanOrEqual(59)
  })

  it('ends a run with its latest reading when the continuity changes', () => {
    const samples = record(new TelemetrySampler(), [
      cadence(5),
      cadence(5.5),
      cadence(5.75, { continuityId: 'run-2' }),
    ])
    expect(samples.map((s) => [s.activeSeconds, s.continuityId])).toEqual([
      [5, 'run-1'],
      [5.5, 'run-1'],
      [5.75, 'run-2'],
    ])
  })

  it('keeps missing values null and never fills them from other readings', () => {
    const samples = record(new TelemetrySampler(), [
      reading(0, { powerWatts: null, cadenceRpm: 90 }),
      reading(0.5, { powerWatts: 250, cadenceRpm: null }),
      reading(1, { powerWatts: null, cadenceRpm: null }),
    ])
    // Each change in availability is stored where it was observed.
    expect(samples.map((s) => [s.powerWatts, s.cadenceRpm])).toEqual([
      [null, 90],
      [250, null],
      [null, null],
    ])
  })

  it('samples each source on its own and keeps the recording in time order', () => {
    const sampler = new TelemetrySampler()
    let samples: RecordedSensorSample[] = []
    for (let i = 0; i < 12; i++) {
      const t = i * 0.25
      samples = insertSamples(samples, sampler.offer(reading(t)))
      samples = insertSamples(
        samples,
        sampler.offer(reading(t + 0.1, { sourceId: 'cadence', powerWatts: null, cadenceRpm: 85 })),
      )
    }
    samples = insertSamples(samples, sampler.flush())
    expect(samples.filter((s) => s.sourceId === 'power')).toHaveLength(12)
    expect(samples.filter((s) => s.sourceId === 'cadence')).toHaveLength(4)
    expect(
      samples.every(
        (s, i) => i === 0 || samples[i - 1].activeSeconds <= s.activeSeconds,
      ),
    ).toBe(true)
  })
})

describe('derived virtual speed', () => {
  const telemetry = (samples: RecordedSensorSample[]): ActivityTelemetry => ({
    schemaVersion: 1,
    sources: [
      { id: 'power', name: 'Power', kind: 'physical', metrics: ['powerWatts'] },
      {
        id: 'coregrind-virtual-speed-v1',
        name: 'Virtual speed sensor',
        kind: 'virtual',
        metrics: ['speedMetersPerSecond'],
      },
    ],
    events: [],
    samples,
  })

  it('adds the speed derived from each marked power sample, as recorded before', () => {
    const local = telemetry([
      reading(0, { virtualSpeed: true }),
      reading(1, { virtualSpeed: true, powerWatts: 0 }),
      reading(2, { powerWatts: null }),
      reading(3, { virtualSpeed: true }),
      reading(4, { virtualSpeed: true, continuityId: 'run-2' }),
      reading(5),
    ])
    validateTelemetry(local, 5)
    const portable = withVirtualSpeedSamples(local, 70)
    validateTelemetry(portable, 5)
    const speed = portable.samples.filter(
      (s) => s.sourceId === 'coregrind-virtual-speed-v1',
    )
    expect(speed.map((s) => [s.activeSeconds, s.speedMetersPerSecond])).toEqual([
      [0, virtualSpeedMetersPerSecond(200, 70)],
      [1, 0],
      [3, virtualSpeedMetersPerSecond(200, 70)],
      [4, virtualSpeedMetersPerSecond(200, 70)],
    ])
    expect(speed.map((s) => s.continuityId)).toEqual([
      'virtual-speed-1',
      'virtual-speed-1',
      'virtual-speed-2',
      'virtual-speed-3',
    ])
    expect(speed.every((s) => s.powerWatts === null)).toBe(true)
    expect(portable.samples.some((s) => 'virtualSpeed' in s)).toBe(false)
    expect(portable.samples).toHaveLength(10)
  })

  it('derives speed at most once a second from untouched 4 Hz power, keeping its coverage', () => {
    // A run from 0 to 9.5 s, a null at 9.75 s, then a run with a slow stretch from 20 s.
    const local = telemetry([
      ...Array.from({ length: 39 }, (_, i) =>
        reading(i * 0.25, { virtualSpeed: true, powerWatts: 150 + i }),
      ),
      reading(9.75, { powerWatts: null }),
      reading(20, { virtualSpeed: true }),
      reading(20.25, { virtualSpeed: true, powerWatts: 250 }),
      reading(23, { virtualSpeed: true }),
    ])
    validateTelemetry(local, 23)
    const portable = withVirtualSpeedSamples(local, 75)
    validateTelemetry(portable, 23)
    const speed = portable.samples.filter(
      (s) => s.sourceId === 'coregrind-virtual-speed-v1',
    )
    expect(speed.map((s) => s.activeSeconds)).toEqual([
      // The first reading, then one due each second, then the last reading of the run.
      0, 0.75, 1.75, 2.75, 3.75, 4.75, 5.75, 6.75, 7.75, 8.75, 9.5,
      // A new run, the reading before the 2.75 s gap, and the reading after it.
      20, 20.25, 23,
    ])
    // Each speed comes from the power reading it follows, which stays unchanged.
    for (const [i, sample] of portable.samples.entries())
      if (sample.sourceId === 'coregrind-virtual-speed-v1') {
        const power = portable.samples[i - 1]
        expect(power.activeSeconds).toBe(sample.activeSeconds)
        expect(sample.speedMetersPerSecond).toBe(
          virtualSpeedMetersPerSecond(power.powerWatts, 75),
        )
      }
    expect(portable.samples.filter((s) => s.sourceId === 'power')).toEqual(
      local.samples.map((sample) => {
        const copy = { ...sample }
        delete copy.virtualSpeed
        return copy
      }),
    )
    expect(new Set(speed.slice(0, 11).map((s) => s.continuityId)).size).toBe(1)
    expect(speed[11].continuityId).not.toBe(speed[10].continuityId)
    // Speed covers the same time as the power it is derived from.
    expect(sensorStatistics(portable.samples, 'speedMetersPerSecond').coveredSeconds).toBe(
      sensorStatistics(local.samples, 'powerWatts').coveredSeconds,
    )
    // The recording budget counts at least the speed samples the upload adds.
    const counter = new VirtualSpeedCounter()
    const counted = local.samples.reduce((n, s) => n + counter.count(s, 75), 0)
    expect(counted).toBeGreaterThanOrEqual(speed.length)
    expect(counted).toBeLessThanOrEqual(speed.length + 3)
  })

  it('leaves recordings without marked samples unchanged', () => {
    const local = telemetry([reading(0), reading(1)])
    expect(withVirtualSpeedSamples(local, null)).toBe(local)
  })

  it('rejects a marked sample without power or without the virtual speed source', () => {
    expect(() =>
      validateTelemetry(telemetry([reading(0, { virtualSpeed: true, powerWatts: null })]), 1),
    ).toThrow()
    const withoutSource = telemetry([reading(0, { virtualSpeed: true })])
    withoutSource.sources = withoutSource.sources.slice(0, 1)
    expect(() => validateTelemetry(withoutSource, 1)).toThrow()
  })
})
