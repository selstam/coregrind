import { describe, expect, it } from 'vitest'
import { compileWorkout, type WorkoutDocument } from '@coregrind/workout-core'
import { estimatePlan } from '@coregrind/workout-core'

function plan(
  durationSeconds: number,
  power?: WorkoutDocument['sequence'][number]['power'],
  type: 'steady' | 'freeRide' = 'steady',
) {
  const document: WorkoutDocument = {
    schemaVersion: 2,
    documentType: 'workout',
    name: 'TSS estimate',
    sport: 'cycling',
    blockDefinitions: [],
    sequence: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        type,
        name: 'Steady',
        durationSeconds,
        ...(type === 'steady' ? { ergMode: 'on' as const } : {}),
        ...(power ? { power } : {}),
      },
    ],
  }
  return compileWorkout(document)
}

describe('planned training stress score', () => {
  it.each([
    [3600, 1, 100],
    [1800, 0.8, 32],
    [5400, 0.7, 73.5],
  ])('estimates %i seconds at IF %s as TSS %s', (durationSeconds, intensityFactor, expected) => {
    const result = estimatePlan(plan(durationSeconds, { unit: 'ftp', target: intensityFactor }), 200)
    expect(result.intensityFactor).toBeCloseTo(intensityFactor, 9)
    expect(result.trainingStressScore).toBeCloseTo(expected, 9)
  })

  it('returns unavailable values for a missing plan, free ride, or missing power', () => {
    const unavailable = { workJoules: null, intensityFactor: null, trainingStressScore: null }
    expect(estimatePlan(null, 200)).toEqual(unavailable)
    expect(estimatePlan(plan(3600, undefined, 'freeRide'), 200)).toEqual(unavailable)
    const missingPowerPlan = plan(3600, { unit: 'watts', target: 200 })
    missingPowerPlan.occurrences[0].interval.power = undefined
    expect(estimatePlan(missingPowerPlan, 200)).toEqual(unavailable)
  })

  it('requires FTP for FTP targets but estimates work for watt targets without FTP', () => {
    const ftpTarget = plan(3600, { unit: 'ftp', target: 0.8 })
    const unavailable = { workJoules: null, intensityFactor: null, trainingStressScore: null }
    expect(estimatePlan(ftpTarget, null)).toEqual(unavailable)
    expect(estimatePlan(ftpTarget, 0)).toEqual(unavailable)
    expect(estimatePlan(plan(3600, { unit: 'watts', target: 160 }), null)).toMatchObject({
      workJoules: 160 * 3600,
      intensityFactor: null,
      trainingStressScore: null,
    })
  })

  it('matches the server estimate for constant watts relative to the rider FTP', () => {
    const result = estimatePlan(plan(60, { unit: 'watts', target: 150 }), 200)
    expect(result.intensityFactor).toBeCloseTo(0.75, 10)
    expect(result.trainingStressScore).toBeCloseTo(0.9375, 10)
  })

  it('leaves IF and TSS unavailable before a full 30-second window', () => {
    expect(estimatePlan(plan(29, { unit: 'ftp', target: 0.8 }), 200)).toMatchObject({
      workJoules: 29 * 160,
      intensityFactor: null,
      trainingStressScore: null,
    })
  })
})
