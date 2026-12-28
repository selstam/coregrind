import type { PlanDetail, PlanDetailWeek } from '../../api/calendar'
import type { Step, WorkoutDocument } from '@coregrind/workout-core'
import { weekdayShort } from './planCatalog'
import { addCalendarDays, isCalendarMonday } from '../calendar/calendarDates'

export interface PlanPrintWorkout {
  id: string
  version: number
  name: string
  weeks: number[]
  profile?: WorkoutDocument
  durationSeconds: number
  estimatedTss: number | null
  intensityFactor: number | null
  focus: string | null
  difficulty: string | null
}

export type IntervalRow =
  | { kind: 'interval'; step: Step }
  | {
      kind: 'block'
      name: string
      repeatCount: number
      steps: Step[]
      recovery?: Step
    }

export function usedWeekdays(plan: PlanDetail) {
  const days = new Set(
    plan.blocks.flatMap((block) =>
      block.weeks.flatMap((week) =>
        week.sessions.map((session) => session.dayOfWeek),
      ),
    ),
  )
  return Array.from({ length: 7 }, (_, index) => index + 1).filter((day) =>
    days.has(day),
  )
}

export function restDayNames(days: number[]) {
  return weekdayShort.filter((_, index) => !days.includes(index + 1))
}

export function weekNotes(week: PlanDetailWeek) {
  const result: string[] = []
  if (week.note) result.push(`Week ${week.number}: ${week.note}`)
  const grouped = new Map<string, number[]>()
  for (const session of week.sessions) {
    if (!session.note) continue
    const days = grouped.get(session.note) ?? []
    if (!days.includes(session.dayOfWeek)) days.push(session.dayOfWeek)
    grouped.set(session.note, days)
  }
  for (const [note, days] of [...grouped].sort(
    (a, b) => Math.min(...a[1]) - Math.min(...b[1]),
  ))
    result.push(
      `${days
        .sort((a, b) => a - b)
        .map((day) => weekdayShort[day - 1])
        .join(', ')}: ${note}`,
    )
  return result
}

export function distinctPlanWorkouts(plan: PlanDetail): PlanPrintWorkout[] {
  const workouts = new Map<string, PlanPrintWorkout>()
  for (const block of plan.blocks)
    for (const week of block.weeks)
      for (const session of week.sessions) {
        const { workout } = session
        const key = `${workout.id}\u0000${workout.version}`
        const existing = workouts.get(key)
        if (existing) {
          if (!existing.weeks.includes(week.number))
            existing.weeks.push(week.number)
          continue
        }
        workouts.set(key, {
          ...workout,
          weeks: [week.number],
          profile:
            session.profileKey === null
              ? undefined
              : plan.profiles[session.profileKey],
        })
      }
  return [...workouts.values()]
}

export function intervalRows(document: WorkoutDocument): IntervalRow[] {
  const definitions = new Map(
    document.blockDefinitions.map((definition) => [definition.id, definition]),
  )
  const rows: IntervalRow[] = []
  for (const step of document.sequence) {
    if (step.type !== 'block') {
      rows.push({ kind: 'interval', step })
      continue
    }
    const definition = step.blockRef
      ? definitions.get(step.blockRef)
      : undefined
    if (!definition) continue
    rows.push({
      kind: 'block',
      name: definition.name,
      repeatCount: step.repeatCount ?? 1,
      steps: definition.intervals,
      recovery: step.recoveryBetweenRepetitions,
    })
  }
  return rows
}

export function printWeekStart(startDate: string, weekNumber: number) {
  return isCalendarMonday(startDate) &&
    Number.isInteger(weekNumber) &&
    weekNumber > 0
    ? addCalendarDays(startDate, (weekNumber - 1) * 7)
    : null
}

export function printDateRange(startDate: string, weekCount: number) {
  if (
    !isCalendarMonday(startDate) ||
    !Number.isInteger(weekCount) ||
    weekCount < 1
  )
    return null
  return {
    start: startDate,
    end: addCalendarDays(startDate, weekCount * 7 - 1),
  }
}
