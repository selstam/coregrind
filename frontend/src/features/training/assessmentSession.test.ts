import {
  endsInFreeSpin,
  performedPlan,
  sessionPlan,
  WorkoutSession,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { describe, expect, it } from 'vitest'

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function test(protocolId: 'baseline' | 'ftp-ramp'): WorkoutDocument {
  const ramp = Array.from({ length: 28 }, (_, i) => ({
    id: id(i + 1),
    type: 'steady' as const,
    name: `Ramp ${i + 1}`,
    durationSeconds: 60,
    ergMode: 'on' as const,
    power: { unit: 'watts' as const, target: 100 + 20 * i },
    ...(i === 3 && {
      prompts: [
        {
          id: id(200),
          text: 'Late in the step',
          anchor: 'start' as const,
          offsetSeconds: 50,
        },
      ],
    }),
  }))
  const limited = {
    id: id(101),
    type: 'steady' as const,
    name: 'Heart-rate limited',
    durationSeconds: 1200,
    ergMode: 'on' as const,
    power: { unit: 'ftp' as const, target: 0.7 },
    ...(protocolId === 'baseline' && {
      heartRateLimit: { unit: 'sessionMaximum' as const, maximum: 0.9 },
    }),
  }
  return {
    schemaVersion: 2,
    documentType: 'workout',
    name: 'Assessment',
    sport: 'cycling',
    blockDefinitions: [],
    coreGrindFtpTest: {
      protocolId,
      protocolVersion: 1,
      scoredIntervalIds: ramp.map((step) => step.id),
      endRampOnPedalStop: true,
      ...(protocolId === 'baseline' && { heartRateIntervalId: id(101) }),
    },
    sequence: [
      {
        id: id(99),
        type: 'steady',
        name: 'Warm-up',
        durationSeconds: 60,
        ergMode: 'on',
        power: { unit: 'ftp', target: 0.5 },
      },
      ...ramp,
      {
        id: id(100),
        type: 'steady',
        name: 'Recovery',
        durationSeconds: 600,
        ergMode: 'on',
        power: { unit: 'ftp', target: 0.45 },
      },
      limited,
    ],
  }
}

function ride(workout: WorkoutDocument) {
  let now = 0
  const clock = {
    nowMilliseconds: () => now,
    utcNow: () => new Date(Date.UTC(2026, 11, 15) + now).toISOString(),
  }
  const session = new WorkoutSession(
    { ownerId: 'rider', workout, ftpWatts: 250, weightKg: 75 },
    clock,
  )
  session.startCountdown()
  now += 3000
  session.tick()
  const at = (activeSeconds: number) => {
    now = 3000 + activeSeconds * 1000
    session.tick()
  }
  return { session, at, clock }
}

// Warm-up 60 s, ramp 28 × 60 s ending at 1740 s, recovery 600 s, heart-rate interval 1200 s.
const fullDuration = 60 + 28 * 60 + 600 + 1200

describe('Baseline Test session', () => {
  it('continues with recovery and the heart-rate interval after the ramp ends', () => {
    const { session, at } = ride(test('baseline'))
    at(275)
    expect(session.inScoredRamp).toBe(true)
    session.endRamp('pedalStop', 270)

    expect(session.rampEnded).toBe(true)
    expect(session.inRampFreeSpin).toBe(false)
    expect(session.plan!.durationSeconds).toBe(fullDuration - (1740 - 270))
    expect(session.fullPlan!.durationSeconds).toBe(fullDuration)

    at(276)
    expect(session.currentOccurrence?.interval.name).toBe('Recovery')
    expect(session.currentOccurrence?.offsetSeconds).toBe(270)
    expect(session.nextOccurrence?.interval.name).toBe('Heart-rate limited')
    expect(session.inScoredRamp).toBe(false)
    expect(session.heartRateLimit).toBeUndefined()

    session.endRamp('manual', 300)
    expect(session.plan!.durationSeconds).toBe(fullDuration - (1740 - 270))

    at(270 + 600 + 1)
    expect(session.heartRateLimit).toEqual({
      unit: 'sessionMaximum',
      maximum: 0.9,
    })
    at(270 + 600 + 1200)
    expect(session.status).toBe('completed')
  })

  it('drops prompts that fall after the cut and keeps the rider in the ramp until then', () => {
    const { session, at } = ride(test('baseline'))
    at(240 + 20)
    session.endRamp('pedalStop', 240 + 20)
    expect(session.messages.some((m) => m.prompt.id === id(200))).toBe(false)
    expect(
      session.plan!.occurrences.find((o) => o.intervalId === id(4))?.interval
        .durationSeconds,
    ).toBe(20)
  })

  it('treats a completed ramp as the last step and carries on', () => {
    const { session, at } = ride(test('baseline'))
    at(1740)
    expect(session.rampEnded).toBe(true)
    expect(session.plan!.durationSeconds).toBe(fullDuration)
    at(1741)
    expect(session.currentOccurrence?.interval.name).toBe('Recovery')
  })

  it('recovers the performed plan from a checkpoint', () => {
    const { session, at, clock } = ride(test('baseline'))
    at(275)
    session.endRamp('pedalStop', 270)
    at(400)
    const recovered = WorkoutSession.recover(session.snapshot(), 'rider', clock)

    expect(recovered.plan!.durationSeconds).toBe(session.plan!.durationSeconds)
    expect(recovered.currentOccurrence?.interval.name).toBe('Recovery')
    expect(recovered.inRampFreeSpin).toBe(false)
    expect(sessionPlan(session.snapshot())).toEqual(session.plan)
    expect(endsInFreeSpin(session.snapshot())).toBe(false)
  })

  it('locks intensity like the ramp test', () => {
    expect(ride(test('baseline')).session.intensityLocked).toBe(true)
  })
})

describe('Ramp FTP test session', () => {
  it('still ends in free spin', () => {
    const { session, at } = ride(test('ftp-ramp'))
    at(275)
    session.endRamp('pedalStop', 270)
    expect(session.inRampFreeSpin).toBe(true)
    expect(session.plan!.durationSeconds).toBe(fullDuration)
    expect(endsInFreeSpin(session.snapshot())).toBe(true)
    expect(
      performedPlan(session.fullPlan!, test('ftp-ramp').coreGrindFtpTest, 270),
    ).toBe(session.fullPlan)
  })
})
