import {
  compileWorkout,
  WorkoutSession,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { describe, expect, it } from 'vitest'
import { activityIntervals } from './activityIntervals'
import type { RecordedSensorSample } from './telemetry'

const workout: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Interval analysis',
  sport: 'cycling',
  blockDefinitions: [],
  sequence: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Warm-up',
      type: 'ramp',
      durationSeconds: 40,
      power: { unit: 'ftp', start: 0.4, end: 0.6 },
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Steady',
      type: 'steady',
      durationSeconds: 60,
      power: { unit: 'watts', target: 170 },
    },
    {
      id: '00000000-0000-4000-8000-000000000003',
      name: 'Cool-down',
      type: 'freeRide',
      durationSeconds: 15,
    },
  ],
}
const observedAtUtc = '2026-12-03T12:00:00Z'
const plan = compileWorkout(workout)
const snapshot = new WorkoutSession(
  { workout, ownerId: 'test-rider', ftpWatts: 200, weightKg: null },
  { nowMilliseconds: () => 0, utcNow: () => observedAtUtc },
).snapshot()
const sample = (
  activeSeconds: number,
  powerWatts: number | null,
): RecordedSensorSample => ({
  sourceId: 'power',
  continuityId: 'segment',
  observedAtUtc,
  activeSeconds,
  powerWatts,
  heartRateBpm: null,
  cadenceRpm: null,
})

describe('recorded interval analysis', () => {
  it('uses the covered portion of a ramp and splits the target at an intensity change', () => {
    const [ramp] = activityIntervals(
      plan,
      {
        ...snapshot,
        activeSeconds: 30,
        events: [
          {
            type: 'intensity',
            activeSeconds: 11,
            intensityPercent: 120,
            atUtc: observedAtUtc,
          },
        ],
      },
      [sample(10, 100), sample(12, 100), sample(25, 300)],
    )

    expect(ramp.durationSeconds).toBe(30)
    expect(ramp.targetWatts).toEqual({ unit: 'watts', start: 80, end: 120 })
    expect(ramp.power).toMatchObject({
      minimum: 100,
      maximum: 300,
      average: 100,
      coveredSeconds: 2,
      integral: 200,
    })
    // At 10.5 seconds the target is 90.5 W, and at 11.5 seconds it is 91.5 × 1.2 W.
    expect(ramp.deltaWatts).toBeCloseTo(-0.15)
    expect(ramp.normalizedPowerWatts).toBeNull()
  })

  it('splits covered work at the interval boundary and keeps NP within each interval', () => {
    const samples = Array.from({ length: 33 }, (_, index) =>
      sample(39 + index * 2, index === 0 ? 100 : 200),
    )
    const [ramp, steady] = activityIntervals(
      plan,
      { ...snapshot, activeSeconds: 105 },
      samples,
    )
    expect(ramp.power).toMatchObject({
      minimum: 100,
      maximum: 150,
      coveredSeconds: 1,
      integral: 125,
    })
    expect(steady.power).toMatchObject({
      minimum: 150,
      maximum: 200,
      coveredSeconds: 60,
    })
    expect(steady.normalizedPowerWatts).toBeGreaterThan(199)
    expect(steady.normalizedPowerWatts).toBeLessThan(200)
  })

  it('preserves zero, missing data and independent sensor time across a continuity break', () => {
    const [ramp, steady, freeRide] = activityIntervals(
      plan,
      {
        ...snapshot,
        activeSeconds: 105,
        ftpWatts: null,
      },
      [
        sample(0, 0),
        { ...sample(0, null), sourceId: 'hr', heartRateBpm: 120 },
        sample(1, 0),
        { ...sample(2, null), sourceId: 'hr', heartRateBpm: 140 },
        { ...sample(3, 10), continuityId: 'reconnected' },
        { ...sample(101, null), sourceId: 'cadence', cadenceRpm: 0 },
      ],
    )
    expect(ramp.power).toMatchObject({
      minimum: 0,
      maximum: 10,
      average: 0,
      integral: 0,
      coveredSeconds: 1,
    })
    expect(ramp.heartRate).toMatchObject({
      minimum: 120,
      average: 130,
      maximum: 140,
    })
    expect(ramp.targetWatts).toBeUndefined()
    expect(ramp.deltaWatts).toBeNull()
    expect(steady.targetWatts).toEqual({ unit: 'watts', target: 170 })
    expect(steady.power.average).toBeNull()
    expect(freeRide.cadence).toMatchObject({
      minimum: 0,
      average: null,
      maximum: 0,
    })
    expect(freeRide.targetWatts).toBeUndefined()
    expect(freeRide.deltaWatts).toBeNull()
  })
})
