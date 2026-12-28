import { isFinalSession } from '@coregrind/workout-core'
import {
  fetchActivities,
  type ServerActivitySummary,
} from '../../api/activities'
import type { LocalSessionRecord } from './storage'
import { sensorStatistics, telemetryKind } from './telemetry'
import { activityPowerLoad } from './powerLoad'
import { addCalendarDays, calendarToday } from '../calendar/calendarDates'
import type { CalendarEntry } from '../../api/calendar'

export const recentActivityLimit = 3

type ActivityCard = Pick<
  ServerActivitySummary,
  'id' | 'name' | 'endedAtUtc' | 'activeSeconds' | 'status' | 'sensorData' | 'trainingStressScore'
>

type DashboardLocalActivity = Pick<
  LocalSessionRecord,
  'id' | 'name' | 'telemetry'
> & {
  snapshot: Pick<
    LocalSessionRecord['snapshot'],
    'status' | 'endedAtUtc' | 'activeSeconds'
  > & Partial<Pick<LocalSessionRecord['snapshot'], 'ftpWatts'>>
}

export async function fetchDashboardActivities(
  ownerId: string,
  weekStart: string,
  timeZone: string,
  signal: AbortSignal,
) {
  const items: ActivityCard[] = []
  for (let offset = 0; ;) {
    const page = await fetchActivities(ownerId, offset, signal)
    if (!page.items.length) return items
    for (const {
      id,
      name,
      endedAtUtc,
      activeSeconds,
      status,
      sensorData,
      trainingStressScore,
    } of page.items) {
      if (
        items.length >= recentActivityLimit &&
        calendarToday(timeZone, new Date(endedAtUtc)) < weekStart
      )
        return items
      items.push({ id, name, endedAtUtc, activeSeconds, status, sensorData, trainingStressScore })
    }
    offset += page.pageSize
    if (offset >= page.total) return items
  }
}

export function dashboardActivities(
  synced: readonly ActivityCard[],
  local: readonly DashboardLocalActivity[],
  now: number,
  weekStart: string,
  timeZone: string,
) {
  const byId = new Map(synced.map((activity) => [activity.id, activity]))
  for (const { id, name, snapshot, telemetry } of local) {
    if (isFinalSession(snapshot.status) && snapshot.endedAtUtc) {
      const samples = telemetry?.samples ?? []
      const trainingStressScore = byId.get(id)?.trainingStressScore ??
        activityPowerLoad(
          samples,
          { ftpWatts: snapshot.ftpWatts ?? null, activeSeconds: snapshot.activeSeconds },
          sensorStatistics(samples, 'powerWatts').coveredSeconds,
        ).trainingStressScore
      byId.set(id, {
        id,
        name,
        endedAtUtc: snapshot.endedAtUtc,
        activeSeconds: snapshot.activeSeconds,
        status: snapshot.status,
        sensorData: telemetryKind(telemetry),
        trainingStressScore,
      })
    }
  }
  const activities = [...byId.values()].sort(
    (a, b) =>
      Date.parse(b.endedAtUtc) - Date.parse(a.endedAtUtc) ||
      a.id.localeCompare(b.id),
  )
  const days = new Map<string, { rides: number; activeSeconds: number; tss: number; tssRides: number }>(
    Array.from({ length: 7 }, (_, index) => [
      addCalendarDays(weekStart, index),
      { rides: 0, activeSeconds: 0, tss: 0, tssRides: 0 },
    ]),
  )
  for (const activity of activities) {
    const end = new Date(activity.endedAtUtc)
    if (end.getTime() > now) continue
    const day = days.get(calendarToday(timeZone, end))
    if (!day) continue
    day.rides++
    day.activeSeconds += activity.activeSeconds
    if (activity.trainingStressScore != null) {
      day.tss += activity.trainingStressScore
      day.tssRides++
    }
  }
  const week = [...days.values()]
  const totals = week.reduce(
    (sum, day) => ({
      rides: sum.rides + day.rides,
      activeSeconds: sum.activeSeconds + day.activeSeconds,
      tss: sum.tss + day.tss,
      tssRides: sum.tssRides + day.tssRides,
    }),
    { rides: 0, activeSeconds: 0, tss: 0, tssRides: 0 },
  )
  return {
    ...totals,
    days: week.map(({ activeSeconds }) => activeSeconds),
    intensities: week.map(({ rides, tssRides, activeSeconds, tss }) =>
      activeSeconds > 0 && rides === tssRides
        ? Math.sqrt(tss / (100 * (activeSeconds / 3600)))
        : null,
    ),
    recent: activities.slice(0, recentActivityLimit),
  }
}

export function dashboardPlanTarget(entries: readonly CalendarEntry[], planId: string) {
  const workouts = entries
    .filter((entry) => entry.planId === planId && (entry.status === 'scheduled' || entry.status === 'completed'))
    .map((entry) => entry.workout)
  if (!workouts.length) return null
  const total = (key: 'durationSeconds' | 'estimatedTss') => workouts.every((workout) => workout[key] != null)
    ? workouts.reduce((sum, workout) => sum + (workout[key] ?? 0), 0)
    : null
  return { rides: workouts.length, durationSeconds: total('durationSeconds'), tss: total('estimatedTss') }
}
