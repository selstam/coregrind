import { describe, expect, it } from 'vitest'
import type { PlanCatalogItem, PlanSummary } from '../../api/calendar'
import {
  dayChartDescription, dayIntensity, defaultFilters, filterPlans, formatMinutes, nextPlanMonday, spotlightPlan, weeklyHours,
  weeklySessions,
} from './planCatalog'

const summary = (overrides: Partial<PlanSummary> = {}): PlanSummary => ({
  weekCount: 6,
  sessionCount: 18,
  minSessionsPerWeek: 3,
  maxSessionsPerWeek: 3,
  averageSessionsPerWeek: 3,
  minWeeklyDurationSeconds: 3 * 3600,
  maxWeeklyDurationSeconds: 4 * 3600,
  averageWeeklyDurationSeconds: 3.5 * 3600,
  averageWeeklyTss: 200,
  tssComplete: true,
  averageDayDurationSeconds: [0, 3600, 0, 3600, 0, 5400, 0],
  ...overrides,
})
const plan = (id: string, name: string, overrides: Partial<PlanSummary> = {}, extra: Partial<PlanCatalogItem> = {}): PlanCatalogItem => ({
  id, version: 1, name, description: null, author: 'Synthetic', license: 'CC-BY-SA-4.0', publishedAt: null,
  summary: summary(overrides), ...extra,
})

const plans = [
  plan('a', 'Base Builder', { weekCount: 6 }, { description: 'Aerobic foundation', publishedAt: '2026-11-01T00:00:00Z' }),
  plan('b', 'FTP Builder', { weekCount: 8, averageSessionsPerWeek: 4, averageWeeklyDurationSeconds: 5 * 3600 },
    { publishedAt: '2026-12-01T00:00:00Z' }),
  plan('c', 'century prep', { weekCount: 13, averageSessionsPerWeek: 4.6, averageWeeklyDurationSeconds: 6 * 3600 }),
]

describe('filterPlans', () => {
  it('sorts by name without regard to case by default', () => {
    expect(filterPlans(plans, defaultFilters).map((item) => item.id)).toEqual(['a', 'c', 'b'])
  })

  it('searches name and description with every term', () => {
    expect(filterPlans(plans, { ...defaultFilters, search: 'builder' }).map((item) => item.id)).toEqual(['a', 'b'])
    expect(filterPlans(plans, { ...defaultFilters, search: 'aerobic base' }).map((item) => item.id)).toEqual(['a'])
    expect(filterPlans(plans, { ...defaultFilters, search: 'nothing' })).toEqual([])
  })

  it('filters by plan length and rounded sessions per week', () => {
    expect(filterPlans(plans, { ...defaultFilters, duration: 'short' }).map((item) => item.id)).toEqual(['a'])
    expect(filterPlans(plans, { ...defaultFilters, duration: 'medium' }).map((item) => item.id)).toEqual(['b'])
    expect(filterPlans(plans, { ...defaultFilters, duration: 'long' }).map((item) => item.id)).toEqual(['c'])
    expect(filterPlans(plans, { ...defaultFilters, sessions: 'few' }).map((item) => item.id)).toEqual(['a'])
    expect(filterPlans(plans, { ...defaultFilters, sessions: 'four' }).map((item) => item.id)).toEqual(['b'])
    expect(filterPlans(plans, { ...defaultFilters, sessions: 'many' }).map((item) => item.id)).toEqual(['c'])
  })

  it('sorts by publication, length and weekly time', () => {
    expect(filterPlans(plans, { ...defaultFilters, sort: 'newest' }).map((item) => item.id)).toEqual(['b', 'a', 'c'])
    expect(filterPlans(plans, { ...defaultFilters, sort: 'longest' }).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    expect(filterPlans(plans, { ...defaultFilters, sort: 'leastTime' }).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('spotlightPlan', () => {
  const many = [...plans, plan('d', 'Endurance Foundation'), plan('e', 'Sweet Spot')]

  it('needs more plans than fit in one row of cards', () => {
    expect(spotlightPlan(plans, '2026-12-13:rider')).toBeNull()
  })

  it('is stable for the same day and rider, independent of list order', () => {
    const first = spotlightPlan(many, '2026-12-13:rider')
    expect(first).not.toBeNull()
    expect(spotlightPlan([...many].reverse(), '2026-12-13:rider')).toBe(first)
  })

  it('varies across days', () => {
    const picks = new Set(Array.from({ length: 30 }, (_, day) => spotlightPlan(many, `2026-12-${day + 1}:rider`)?.id))
    expect(picks.size).toBeGreaterThan(1)
  })
})

describe('formatting', () => {
  it('formats weekly hours as half-hour ranges', () => {
    expect(weeklyHours(summary())).toBe('3–4 h per week')
    expect(weeklyHours(summary({ minWeeklyDurationSeconds: 6.5 * 3600, maxWeeklyDurationSeconds: 6.6 * 3600 })))
      .toBe(`${(6.5).toLocaleString()} h per week`)
  })

  it('formats sessions per week', () => {
    expect(weeklySessions(summary())).toBe('3 sessions per week')
    expect(weeklySessions(summary({ minSessionsPerWeek: 4, maxSessionsPerWeek: 5 }))).toBe('4–5 sessions per week')
    expect(weeklySessions(summary({ minSessionsPerWeek: 1, maxSessionsPerWeek: 1 }))).toBe('1 session per week')
  })

  it('formats minutes and hours', () => {
    expect(formatMinutes(45 * 60)).toBe('45 min')
    expect(formatMinutes(2 * 3600)).toBe('2 h')
    expect(formatMinutes(6.5 * 3600)).toBe('6 h 30 min')
  })

  it('describes the day chart in minutes with rest days', () => {
    expect(dayChartDescription([0, 3600, 0, 2700, 0, 5400, 0]))
      .toBe('Mon rest, Tue 60 min, Wed rest, Thu 45 min, Fri rest, Sat 90 min, Sun rest')
    expect(dayChartDescription([0, 3600, 0, 2700, 0, 5400, 0], [null, 0.6, null, null, null, 0.91, null]))
      .toBe('Mon rest, Tue 60 min easy, Wed rest, Thu 45 min, Fri rest, Sat 90 min very hard, Sun rest')
  })

  it('grades days from easy to very hard by intensity factor', () => {
    expect([0.5, 0.7, 0.8, 0.85, 0.95].map((value) => dayIntensity(value)?.label))
      .toEqual(['Easy', 'Endurance', 'Moderate', 'Hard', 'Very hard'])
    expect(dayIntensity(0.88)?.zone).toBe(6)
    expect(dayIntensity(null)).toBeNull()
    expect(dayIntensity(undefined)).toBeNull()
  })

  it('defaults a plan start to today on Mondays and the next Monday otherwise', () => {
    expect(nextPlanMonday('2026-12-14')).toBe('2026-12-14')
    expect(nextPlanMonday('2026-12-13')).toBe('2026-12-14')
    expect(nextPlanMonday('2026-12-15')).toBe('2026-12-21')
  })
})
