import type { PlanCatalogItem, PlanSummary } from '../../api/calendar'

export type DurationFilter = 'all' | 'short' | 'medium' | 'long'
export type SessionsFilter = 'all' | 'few' | 'four' | 'many'
export type PlanSort = 'name' | 'newest' | 'shortest' | 'longest' | 'leastTime' | 'mostTime'
export interface PlanFilters {
  search: string
  duration: DurationFilter
  sessions: SessionsFilter
  sort: PlanSort
}

export const defaultFilters: PlanFilters = { search: '', duration: 'all', sessions: 'all', sort: 'name' }
export const planLicenseUrl = 'https://creativecommons.org/licenses/by-sa/4.0/'

export const durationOptions: { value: DurationFilter; label: string }[] = [
  { value: 'all', label: 'Any length' },
  { value: 'short', label: 'Up to 6 weeks' },
  { value: 'medium', label: '7–12 weeks' },
  { value: 'long', label: '13 weeks or more' },
]
export const sessionsOptions: { value: SessionsFilter; label: string }[] = [
  { value: 'all', label: 'Any sessions per week' },
  { value: 'few', label: 'Up to 3 per week' },
  { value: 'four', label: '4 per week' },
  { value: 'many', label: '5 or more per week' },
]
export const sortOptions: { value: PlanSort; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'newest', label: 'Newest' },
  { value: 'shortest', label: 'Shortest first' },
  { value: 'longest', label: 'Longest first' },
  { value: 'leastTime', label: 'Least time per week' },
  { value: 'mostTime', label: 'Most time per week' },
]

/** Filters and sorts are deliberately client-side: a local catalog holds tens of plans, not thousands. */
export function filterPlans(plans: PlanCatalogItem[], filters: PlanFilters): PlanCatalogItem[] {
  const terms = filters.search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const sessions = (plan: PlanCatalogItem) => Math.round(plan.summary.averageSessionsPerWeek)
  const weeks = (plan: PlanCatalogItem) => plan.summary.weekCount
  const weekly = (plan: PlanCatalogItem) => plan.summary.averageWeeklyDurationSeconds
  const byName = (a: PlanCatalogItem, b: PlanCatalogItem) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)
  const compare: Record<PlanSort, (a: PlanCatalogItem, b: PlanCatalogItem) => number> = {
    name: byName,
    newest: (a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') || byName(a, b),
    shortest: (a, b) => weeks(a) - weeks(b) || byName(a, b),
    longest: (a, b) => weeks(b) - weeks(a) || byName(a, b),
    leastTime: (a, b) => weekly(a) - weekly(b) || byName(a, b),
    mostTime: (a, b) => weekly(b) - weekly(a) || byName(a, b),
  }
  return plans
    .filter((plan) => {
      const text = `${plan.name} ${plan.description ?? ''}`.toLocaleLowerCase()
      return terms.every((term) => text.includes(term))
    })
    .filter((plan) => filters.duration === 'all' ||
      (filters.duration === 'short' && weeks(plan) <= 6) ||
      (filters.duration === 'medium' && weeks(plan) >= 7 && weeks(plan) <= 12) ||
      (filters.duration === 'long' && weeks(plan) >= 13))
    .filter((plan) => filters.sessions === 'all' ||
      (filters.sessions === 'few' && sessions(plan) <= 3) ||
      (filters.sessions === 'four' && sessions(plan) === 4) ||
      (filters.sessions === 'many' && sessions(plan) >= 5))
    .sort(compare[filters.sort])
}

/** Below this size every plan is already visible in the grid, so a spotlight would only repeat a card. */
export const spotlightMinimum = 4

/** A random plan that stays the same for a rider through the day, so it does not change on every visit. */
export function spotlightPlan(
  plans: PlanCatalogItem[],
  seed: string,
  minimum = spotlightMinimum,
): PlanCatalogItem | null {
  if (plans.length < Math.max(minimum, 1)) return null
  const ordered = [...plans].sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version)
  let hash = 0x811c9dc5
  for (const char of seed) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return ordered[hash % ordered.length]
}

const minutes = (seconds: number) => Math.round(seconds / 60)

export function formatMinutes(seconds: number): string {
  const total = minutes(seconds)
  const hours = Math.floor(total / 60)
  const rest = total % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** Weekly time as a range in half hours, e.g. "3–4.5 h per week". */
export function weeklyHours(summary: PlanSummary): string {
  const half = (seconds: number) => Math.round(seconds / 1800) / 2
  const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 })
  const low = half(summary.minWeeklyDurationSeconds)
  const high = half(summary.maxWeeklyDurationSeconds)
  return low === high ? `${format(high)} h per week` : `${format(low)}–${format(high)} h per week`
}

export function weeklySessions(summary: PlanSummary): string {
  const { minSessionsPerWeek: low, maxSessionsPerWeek: high } = summary
  const unit = high === 1 ? 'session' : 'sessions'
  return low === high ? `${high} ${unit} per week` : `${low}–${high} sessions per week`
}

export function planWeeks(count: number): string {
  return `${count} ${count === 1 ? 'week' : 'weeks'}`
}

export const weekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const weekdayShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * How hard a day is, from its time-weighted intensity factor. The steps use the theme's power-zone colours, so easy
 * days read blue and green and the hardest red.
 */
export const dayIntensities = [
  { below: 0.65, zone: 2, label: 'Easy' },
  { below: 0.75, zone: 3, label: 'Endurance' },
  { below: 0.82, zone: 4, label: 'Moderate' },
  { below: 0.88, zone: 5, label: 'Hard' },
  { below: Infinity, zone: 6, label: 'Very hard' },
] as const

export type DayIntensity = (typeof dayIntensities)[number]

export function dayIntensity(intensityFactor: number | null | undefined): DayIntensity | null {
  if (intensityFactor == null || !Number.isFinite(intensityFactor)) return null
  return dayIntensities.find(({ below }) => intensityFactor < below)!
}

/** Accessible description of a day chart, which is drawn without numbers. */
export function dayChartDescription(days: number[], intensities?: readonly (number | null)[]): string {
  const parts = days.map((seconds, index) => {
    if (seconds <= 0) return `${weekdayShort[index]} rest`
    const intensity = dayIntensity(intensities?.[index])
    return `${weekdayShort[index]} ${minutes(seconds)} min${intensity ? ` ${intensity.label.toLowerCase()}` : ''}`
  })
  return parts.join(', ')
}

export const phaseLabels: Record<string, string> = {
  base: 'Base',
  build: 'Build',
  specialty: 'Specialty',
  taper: 'Taper',
  transition: 'Transition',
}
export function phaseLabel(phase: string) {
  return phaseLabels[phase] ?? phase.charAt(0).toUpperCase() + phase.slice(1)
}

export const difficultyLabels: Record<string, string> = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard' }

/** The Monday a new plan should start on by default: today if it is a Monday, otherwise the next one. */
export function nextPlanMonday(today: string): string {
  const date = new Date(today + 'T00:00:00Z')
  const offset = (8 - date.getUTCDay()) % 7
  return new Date(date.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
}
