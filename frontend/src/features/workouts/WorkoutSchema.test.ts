import { describe, expect, it } from 'vitest'
import {
  compileWorkout,
  gradeAt,
  nativeText,
  validateDocument,
  type WorkoutDocument,
} from '@coregrind/workout-core'

const gradeWorkout: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Rolling climbs',
  sport: 'cycling',
  simulationMode: 'on',
  extensions: { 'example.fan': { speedPercent: 60 } },
  blockDefinitions: [],
  sequence: [
    {
      id: '5b0e9a52-4f0f-4b6e-9a51-1f8a6d4c2a02',
      type: 'steady',
      name: 'Climb',
      durationSeconds: 480,
      ergMode: 'on',
      power: { unit: 'ftp', minimum: 0.85, maximum: 0.92 },
      gradeProfile: {
        interpolation: 'linear',
        points: [
          { offsetSeconds: 0, percent: 2 },
          { offsetSeconds: 120, percent: 6 },
          { offsetSeconds: 450, percent: 3 },
        ],
      },
      extensions: { 'example.interval': { note: 'preserve this' } },
    },
  ],
}

describe('Hub workout schema additions', () => {
  it('validates, compiles, and round-trips grade and optional extensions', () => {
    expect(validateDocument(gradeWorkout).filter((x) => x.severity === 'error'))
      .toEqual([])

    const compiled = compileWorkout(gradeWorkout)
    expect(compiled.durationSeconds).toBe(480)
    expect(compiled.occurrences[0].interval.gradeProfile).toEqual(
      gradeWorkout.sequence[0].gradeProfile,
    )

    const saved = JSON.parse(nativeText(gradeWorkout)) as WorkoutDocument
    expect(saved.simulationMode).toBe('on')
    expect(saved.extensions?.['example.fan']).toEqual({ speedPercent: 60 })
    expect(saved.sequence[0].extensions?.['example.interval']).toEqual({
      note: 'preserve this',
    })
    expect(validateDocument(saved).filter((x) => x.severity === 'error')).toEqual(
      [],
    )
  })

  it('resolves grade guidance with step and linear interpolation', () => {
    const profile = gradeWorkout.sequence[0].gradeProfile!
    expect(gradeAt(profile, 60)).toBe(4)
    expect(gradeAt({ ...profile, interpolation: 'step' }, 60)).toBe(2)
    expect(gradeAt(profile, 470)).toBe(3)
  })

  it('rejects unknown required extensions and malformed grade timelines', () => {
    const withRequirement = { ...gradeWorkout, requires: ['example.fan'] }
    expect(
      validateDocument(withRequirement).some(
        (x) => x.path === 'requires[0]' && x.severity === 'error',
      ),
    ).toBe(true)
    expect(
      validateDocument(withRequirement, new Set(['example.fan'])).some(
        (x) => x.severity === 'error',
      ),
    ).toBe(false)

    const invalid = structuredClone(gradeWorkout)
    invalid.sequence[0].gradeProfile!.points[1].offsetSeconds = 0
    expect(
      validateDocument(invalid).some(
        (x) =>
          x.path === 'sequence[0].gradeProfile.points[1].offsetSeconds' &&
          x.severity === 'error',
      ),
    ).toBe(true)
  })
})

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function baselineTest(): WorkoutDocument {
  const ramp = Array.from({ length: 28 }, (_, i) => ({
    id: id(i + 1),
    type: 'steady' as const,
    name: `Ramp ${i + 1}`,
    durationSeconds: 60,
    ergMode: 'on' as const,
    power: { unit: 'watts' as const, target: 100 + 20 * i },
  }))
  return {
    schemaVersion: 2,
    documentType: 'workout',
    name: 'Baseline',
    sport: 'cycling',
    blockDefinitions: [],
    coreGrindFtpTest: {
      protocolId: 'baseline',
      protocolVersion: 1,
      scoredIntervalIds: ramp.map((step) => step.id),
      endRampOnPedalStop: true,
      heartRateIntervalId: id(100),
    },
    sequence: [
      ...ramp,
      {
        id: id(100),
        type: 'steady',
        name: 'Heart-rate limited',
        durationSeconds: 1200,
        ergMode: 'on',
        power: { unit: 'ftp', target: 0.7 },
        heartRateLimit: { unit: 'sessionMaximum', maximum: 0.9 },
      },
    ],
  }
}

const errorPaths = (document: WorkoutDocument) =>
  validateDocument(document)
    .filter((issue) => issue.severity === 'error')
    .map((issue) => issue.path)

describe('assessment test markers and heart-rate limits', () => {
  it('accepts a baseline test with a heart-rate-limited interval', () => {
    expect(errorPaths(baselineTest())).toEqual([])
  })

  it('checks the heart-rate limit range and its interval', () => {
    const tooHigh = baselineTest()
    tooHigh.sequence[28].heartRateLimit = {
      unit: 'sessionMaximum',
      maximum: 1.2,
    }
    expect(errorPaths(tooHigh)).toContain('sequence[28].heartRateLimit.maximum')

    const bpm = baselineTest()
    bpm.sequence[28].heartRateLimit = { unit: 'bpm', maximum: 150 }
    expect(errorPaths(bpm)).toEqual([])

    const ergOff = baselineTest()
    ergOff.sequence[28].ergMode = 'off'
    expect(errorPaths(ergOff)).toContain('sequence[28].heartRateLimit')
  })

  it('requires the baseline heart-rate interval to exist, be limited and not be scored', () => {
    const missing = baselineTest()
    delete missing.coreGrindFtpTest!.heartRateIntervalId
    expect(errorPaths(missing)).toContain('coreGrindFtpTest')

    const unlimited = baselineTest()
    delete unlimited.sequence[28].heartRateLimit
    expect(errorPaths(unlimited)).toContain('coreGrindFtpTest')

    const scored = baselineTest()
    scored.coreGrindFtpTest!.heartRateIntervalId = id(1)
    expect(errorPaths(scored)).toContain('coreGrindFtpTest')
  })

  it('accepts a power profile with 1 to 28 existing efforts and no ramp options', () => {
    const profile = baselineTest()
    profile.coreGrindFtpTest = {
      protocolId: 'power-profile',
      protocolVersion: 1,
      scoredIntervalIds: [id(1), id(2)],
    }
    delete profile.sequence[28].heartRateLimit
    expect(errorPaths(profile)).toEqual([])

    expect(
      errorPaths({
        ...profile,
        coreGrindFtpTest: {
          ...profile.coreGrindFtpTest,
          endRampOnPedalStop: true,
        },
      }),
    ).toContain('coreGrindFtpTest')
    expect(
      errorPaths({
        ...profile,
        coreGrindFtpTest: {
          ...profile.coreGrindFtpTest,
          scoredIntervalIds: [id(99)],
        },
      }),
    ).toContain('coreGrindFtpTest')
  })
})
