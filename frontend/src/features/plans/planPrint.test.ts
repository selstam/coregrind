import { describe, expect, it } from 'vitest'
import type { PlanDetail } from '../../api/calendar'
import type { WorkoutDocument } from '@coregrind/workout-core'
import {
  distinctPlanWorkouts,
  intervalRows,
  printDateRange,
  printWeekStart,
  restDayNames,
  usedWeekdays,
  weekNotes,
} from './planPrint'

const workout: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Intervals',
  sport: 'cycling',
  blockDefinitions: [
    {
      id: 'set',
      name: 'Efforts',
      intervals: [
        {
          id: 'on',
          type: 'ramp',
          name: 'Ramp',
          durationSeconds: 30,
          power: { unit: 'ftp', start: 0.7, end: 1.1 },
          cadenceRpm: { target: 90 },
        },
        {
          id: 'off',
          type: 'freeRide',
          name: 'Spin',
          durationSeconds: 60,
          ergMode: 'off',
        },
      ],
    },
  ],
  sequence: [
    {
      id: 'block',
      type: 'block',
      blockRef: 'set',
      repeatCount: 3,
      recoveryBetweenRepetitions: {
        id: 'recovery',
        type: 'steady',
        name: 'Recovery',
        durationSeconds: 45,
        power: { unit: 'ftp', target: 0.5 },
      },
    },
  ],
}
const detail = (weeks: PlanDetail['blocks'][number]['weeks']): PlanDetail => ({
  id: 'plan',
  version: 1,
  name: 'Plan',
  description: null,
  author: 'Author',
  license: 'CC-BY-SA-4.0',
  publishedAt: null,
  summary: {
    weekCount: weeks.length,
    sessionCount: 3,
    minSessionsPerWeek: 0,
    maxSessionsPerWeek: 3,
    averageSessionsPerWeek: 1,
    minWeeklyDurationSeconds: 0,
    maxWeeklyDurationSeconds: 0,
    averageWeeklyDurationSeconds: 0,
    averageWeeklyTss: null,
    tssComplete: true,
    averageDayDurationSeconds: [],
  },
  isCurrent: true,
  canActivate: true,
  issue: null,
  profiles: [workout],
  blocks: [{ name: 'Base', phase: 'base', weeks }],
})
const week = (
  number: number,
  sessions: PlanDetail['blocks'][number]['weeks'][number]['sessions'],
  note: string | null = null,
) => ({
  number,
  note,
  focus: null,
  totals: {
    sessionCount: sessions.length,
    durationSeconds: 0,
    tss: null,
    tssComplete: true,
  },
  sessions,
})
const session = (
  sessionId: string,
  dayOfWeek: number,
  note: string | null,
  id = 'w',
  version = 1,
  profileKey: number | null = 0,
) => ({
  sessionId,
  dayOfWeek,
  note,
  profileKey,
  workout: {
    id,
    version,
    name: `Workout ${id}`,
    durationSeconds: 600,
    estimatedTss: null,
    intensityFactor: null,
    focus: null,
    difficulty: null,
  },
})

describe('plan print helpers', () => {
  it('uses only weekdays with sessions and lists the remaining days as rest days', () => {
    const plan = detail([
      week(1, [session('a', 2, null), session('b', 6, null)]),
    ])
    const days = usedWeekdays(plan)
    expect(days).toEqual([2, 6])
    expect(restDayNames(days)).toEqual(['Mon', 'Wed', 'Thu', 'Fri', 'Sun'])
  })

  it('keeps session order on a day and supports an empty rest week', () => {
    const plan = detail([
      week(1, [
        session('first', 2, null, 'a'),
        session('second', 2, null, 'b'),
      ]),
      week(2, []),
    ])
    expect(
      plan.blocks[0].weeks[0].sessions.map((item) => item.workout.id),
    ).toEqual(['a', 'b'])
    expect(plan.blocks[0].weeks[1].sessions).toEqual([])
  })

  it('groups matching session notes, keeps different notes apart and omits empty notes', () => {
    expect(
      weekNotes(
        week(
          2,
          [
            session('a', 6, 'Swap outdoors'),
            session('b', 7, 'Swap outdoors'),
            session('c', 2, 'Easy spin'),
          ],
          'Recovery week',
        ),
      ),
    ).toEqual([
      'Week 2: Recovery week',
      'Tue: Easy spin',
      'Sat, Sun: Swap outdoors',
    ])
    expect(weekNotes(week(1, [session('a', 1, null)]))).toEqual([])
  })

  it('lists each workout version once with unique used weeks', () => {
    const plan = detail([
      week(1, [session('a', 1, null), session('b', 3, null)]),
      week(2, [session('c', 2, null)]),
      week(3, [session('d', 1, null, 'w', 2)]),
    ])
    expect(
      distinctPlanWorkouts(plan).map((item) => [
        item.id,
        item.version,
        item.weeks,
      ]),
    ).toEqual([
      ['w', 1, [1, 2]],
      ['w', 2, [3]],
    ])
  })

  it('preserves repeated blocks, recovery, ramps, free rides, ERG off and cadence', () => {
    const rows = intervalRows(workout)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'block',
      repeatCount: 3,
      recovery: { name: 'Recovery' },
      steps: [
        { type: 'ramp', cadenceRpm: { target: 90 } },
        { type: 'freeRide', ergMode: 'off' },
      ],
    })
  })

  it('uses UTC calendar arithmetic across year and daylight saving boundaries', () => {
    expect(printWeekStart('2026-12-28', 2)).toBe('2027-01-04')
    expect(printDateRange('2027-03-22', 2)).toEqual({
      start: '2027-03-22',
      end: '2027-04-04',
    })
    expect(printWeekStart('2027-03-22', 2)).toBe('2027-03-29')
    expect(printDateRange('2027-03-23', 2)).toBeNull()
  })
})
