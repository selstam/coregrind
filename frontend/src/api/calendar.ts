import type { WorkoutDocument } from '@coregrind/workout-core'
import { AccountError, accountRequest } from './account'

export type WorkoutChoice = {
  kind: 'personal' | 'hub'
  id: string
  version: number
}
export type WorkoutOption = WorkoutChoice & {
  name: string
  durationSeconds: number
  focus: string | null
  estimatedTss: number | null
}
export interface CalendarWorkout {
  kind: 'personal' | 'hub' | 'outdoor'
  id: string | null
  version: number | null
  name: string
  durationSeconds: number | null
  focus: string | null
  estimatedTss: number | null
  intensityFactor?: number | null
}
export interface CalendarEntry {
  id: string
  revision: number
  planId: string | null
  planSessionId: string | null
  originalDate: string
  date: string
  status: 'scheduled' | 'skipped' | 'cancelled' | 'completed'
  originalWorkout: CalendarWorkout
  workout: CalendarWorkout
  isReplacement: boolean
  profileKey: number | null
  activityId: string | null
  /** Still scheduled, no ride linked, and the date has passed. */
  missed?: boolean
}
/** A saved ride without a calendar entry: a free ride, an unscheduled workout or an imported FIT file. */
export interface CalendarRide {
  id: string
  date: string
  startedAtUtc: string
  name: string
  origin: 'recorded' | 'fitImport'
  durationSeconds: number
  tss: number | null
}
export interface NextPlannedRide {
  id: string
  date: string
  workout: CalendarWorkout
  definition: WorkoutDocument | null
  plan?: { name: string; week: number; weeks: number } | null
}
export interface ActivatedPlan {
  id: string
  hubPlanId: string
  hubPlanVersion: number
  name: string
  startDate: string
  weekFocuses: (string | null)[]
}
export interface CalendarWeek {
  weekStart: string
  plans: ActivatedPlan[]
  entries: CalendarEntry[]
  rides: CalendarRide[]
  profiles: WorkoutDocument[]
  summary: CalendarWeekSummary
  originalPlanWeeks: OriginalPlanWeekSummary[]
}
export interface CalendarSubscription { enabled: boolean; url: string | null }
export interface WeekTotals {
  scheduledDurationSeconds: number
  scheduledTss: number
  scheduledTssCoveredSessions: number
  scheduledSessionCount: number
  completedDurationSeconds: number
  completedTss: number
  completedTssCoveredActivities: number
  completedSessionCount: number
  remainingDurationSeconds: number
  skippedSessionCount: number
}
export interface CalendarWeekSummary { all: WeekTotals; plan: WeekTotals; own: WeekTotals }
export interface OriginalPlanWeekSummary { planId: string; planName: string; totals: WeekTotals }
export interface HubSyncResult {
  ready: number
  pending: number
  blocked: number
}
export type BreakRange = { from: string; through: string; action: 'skip' | 'shift' }
export interface BreakPreview {
  days: number
  previewToken: string
  changes: { id: string; workout: string; from: string; to: string | null }[]
  overlaps: {
    date: string
    entries: { id: string; workout: string; moving: boolean }[]
  }[]
}

const calendarPath = 'training-calendar'
export const calendarKey = (owner: string) => ['training-calendar', owner] as const
export const calendarWeekKey = (owner: string, week: string) =>
  [...calendarKey(owner), 'week', week] as const

async function request<T>(
  path: string,
  options?: { owner?: string; data?: unknown },
  signal?: AbortSignal,
): Promise<T> {
  const csrf = options
    ? ((await (await accountRequest('csrf')).json()) as { token: string }).token
    : undefined
  let response: Response
  try {
    response = await fetch('/api/v1/' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      ...(options && {
        method: 'POST',
        headers: {
          ...(options.data !== undefined && { 'Content-Type': 'application/json' }),
          'X-CSRF-TOKEN': csrf!,
          ...(options.owner !== undefined && { 'X-CoreGrind-Owner': options.owner }),
        },
        body: JSON.stringify(options.data),
      }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new AccountError(0, 'Cannot reach the server. Try again when connected.')
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { title?: string } | null
    throw new AccountError(response.status, problem?.title ?? 'The training request failed. Try again.')
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

export function fetchCalendarWeek(week: string, signal?: AbortSignal) {
  return request<CalendarWeek>(`${calendarPath}?weekStart=${encodeURIComponent(week)}`, undefined, signal)
}
export function fetchCalendarSubscription(signal?: AbortSignal) {
  return request<CalendarSubscription>(`${calendarPath}/subscriptions`, undefined, signal)
}
export function changeCalendarSubscription(owner: string, action: 'enable' | 'regenerate' | 'disable') {
  return request<CalendarSubscription>(`${calendarPath}/subscriptions/${action}`, { owner, data: {} })
}
export function fetchCalendarEntryDate(id: string, signal?: AbortSignal) {
  return request<{ id: string; date: string }>(`${calendarPath}/entries/${encodeURIComponent(id)}`, undefined, signal)
}
export async function fetchNextPlannedRide(from: string, signal?: AbortSignal) {
  const { ride } = await request<{ ride: NextPlannedRide | null }>(
    `${calendarPath}/next-planned-ride?from=${encodeURIComponent(from)}`, undefined, signal,
  )
  return ride
}
export function fetchCalendarWorkouts(q: string, signal?: AbortSignal) {
  return request<WorkoutOption[]>(`${calendarPath}/workouts?q=${encodeURIComponent(q)}`, undefined, signal)
}
export function fetchReplacementWorkouts(entry: CalendarEntry, signal: AbortSignal) {
  return request<WorkoutOption[]>(
    `${calendarPath}/entries/${entry.id}/replacements?revision=${entry.revision}`, undefined, signal,
  )
}
export function syncHubPlans() {
  return request<HubSyncResult>('training-plans/sync', {})
}
export function fetchHubSyncStatus(signal: AbortSignal) {
  return request<{ lastSuccessfulSyncAtUtc: string | null }>('training-plans/sync-status', undefined, signal)
}
export function addCalendarWorkout(owner: string, entryId: string, date: string, workout: WorkoutChoice) {
  return request<{ id: string }>(`${calendarPath}/entries`, { owner, data: { entryId, date, workout } })
}

type EntryChange =
  | { action: 'move'; date: string }
  | { action: 'swap'; otherId: string; otherRevision: number }
  | { action: 'replace'; workout: WorkoutChoice | { kind: 'outdoor' } | null }
  | { action: 'remove' }
export function editCalendarEntry(owner: string, entry: CalendarEntry, change: EntryChange) {
  const { action, ...details } = change
  return request<void>(`${calendarPath}/entries/${entry.id}/${action}`, {
    owner, data: { revision: entry.revision, ...details },
  })
}
export function previewCalendarBreak(owner: string, planId: string, range: BreakRange) {
  return request<BreakPreview>(`${calendarPath}/plans/${planId}/break/preview`, { owner, data: range })
}
export function confirmCalendarBreak(owner: string, planId: string, range: BreakRange, previewToken: string) {
  return request<{ changed: number }>(`${calendarPath}/plans/${planId}/break/confirm`, {
    owner, data: { ...range, previewToken },
  })
}

export interface PlanSummary {
  weekCount: number
  sessionCount: number
  minSessionsPerWeek: number
  maxSessionsPerWeek: number
  averageSessionsPerWeek: number
  minWeeklyDurationSeconds: number
  maxWeeklyDurationSeconds: number
  averageWeeklyDurationSeconds: number
  averageWeeklyTss: number | null
  tssComplete: boolean
  /** Average riding time per weekday across all plan weeks, Monday first. */
  averageDayDurationSeconds: number[]
  /** Time-weighted intensity factor per weekday, Monday first; null where no session reports one. */
  averageDayIntensityFactor?: (number | null)[]
}
export interface PlanCatalogItem {
  id: string
  version: number
  name: string
  description: string | null
  author: string
  license: string
  publishedAt: string | null
  summary: PlanSummary
}
export interface PlanDetailWorkout {
  id: string
  version: number
  name: string
  durationSeconds: number
  estimatedTss: number | null
  intensityFactor: number | null
  focus: string | null
  difficulty: string | null
}
export interface PlanDetailSession {
  sessionId: string
  dayOfWeek: number
  note: string | null
  workout: PlanDetailWorkout
  profileKey: number | null
}
export interface PlanDetailWeek {
  number: number
  note: string | null
  focus: string | null
  totals: { sessionCount: number; durationSeconds: number; tss: number | null; tssComplete: boolean }
  sessions: PlanDetailSession[]
}
export interface PlanDetail extends PlanCatalogItem {
  isCurrent: boolean
  canActivate: boolean
  issue: string | null
  blocks: { name: string | null; phase: string; weeks: PlanDetailWeek[] }[]
  profiles: WorkoutDocument[]
}
export interface ActivePlan {
  id: string
  hubPlanId: string
  hubPlanVersion: number
  name: string
  startDate: string
  endDate: string
  weekCount: number
  /** 0 before the plan starts. */
  currentWeek: number
  weekFocus: string | null
  weekNote: string | null
  sessionCount: number
  completedSessionCount: number
  remainingSessionCount: number
  weekDayDurationSeconds: number[]
  next: { id: string; date: string; name: string; durationSeconds: number | null } | null
}

export const planCatalogKey = ['training-plans', 'catalog'] as const
export const planDetailKey = (id: string, version: number) => ['training-plans', id, version] as const
export const activePlanKey = (owner: string, today: string) => [...calendarKey(owner), 'active-plan', today] as const

export function fetchPlanCatalog(signal?: AbortSignal) {
  return request<PlanCatalogItem[]>('training-plans/catalog', undefined, signal)
}
export function fetchPlanDetail(id: string, version: number, signal?: AbortSignal) {
  return request<PlanDetail>(`training-plans/${encodeURIComponent(id)}/versions/${version}`, undefined, signal)
}
export async function fetchActivePlan(today: string, signal?: AbortSignal) {
  const { plan } = await request<{ plan: ActivePlan | null }>(
    `${calendarPath}/active-plan?today=${encodeURIComponent(today)}`, undefined, signal,
  )
  return plan
}
export function startPlan(owner: string, plan: { id: string; version: number }, activationId: string, startDate: string) {
  return request<ActivatedPlan>(`training-plans/${plan.id}/versions/${plan.version}/activate`, {
    owner, data: { activationId, startDate },
  })
}
export function abandonPlan(owner: string, planId: string) {
  return request<{ removedSessions: number }>(`${calendarPath}/plans/${planId}/abandon`, { owner, data: {} })
}
