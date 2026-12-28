import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import type { WorkoutDocument } from '@coregrind/workout-core'
import { activePlanKey, calendarKey, planCatalogKey, type PlanCatalogItem } from '../api/calendar'
import { DashboardPlannedRide } from './DashboardPlannedRide'

vi.mock('../features/calendar/prepareCalendarWorkout', () => ({ prepareCalendarWorkout: vi.fn() }))

it('shows plan context, the short name, planned metrics and the workout profile', () => {
  const definition = {
    schemaVersion: 2, documentType: 'workout', name: 'CoreGrind - Corfu', sport: 'cycling', blockDefinitions: [],
    sequence: [0.6, 0.9, 0.6].map((target, index) => ({
      id: `30000000-0000-4000-8000-00000000000${index + 1}`, type: 'steady', name: `Step ${index + 1}`,
      durationSeconds: 600, power: { unit: 'ftp', target },
    })),
  } as unknown as WorkoutDocument
  const client = new QueryClient()
  client.setQueryData([...calendarKey('rider'), 'next-planned-ride', '2026-12-13'], {
    id: 'entry', date: '2026-12-13', definition,
    workout: { kind: 'hub', id: 'hub-1', version: 2, name: 'CoreGrind - Corfu', durationSeconds: 1800,
      focus: 'sweetSpot', estimatedTss: 36, intensityFactor: 0.85 },
    plan: { name: 'Base Builder', week: 3, weeks: 6 },
  })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}><MemoryRouter>
      <DashboardPlannedRide ownerId="rider" now={Date.parse('2026-12-13T09:00:00Z')} unavailable={false}
        profile={{ timeZone: 'Europe/Stockholm', locale: 'en-GB', ftpWatts: 250 } as never} />
    </MemoryRouter></QueryClientProvider>,
  )
  expect(html).toContain('Base Builder · Week 3 of 6')
  expect(html).toContain('<a href="/library/community/hub-1?version=2" data-discover="true">Corfu</a>')
  expect(html).toContain('<dt>Time</dt><dd>30 min</dd>')
  expect(html).toContain('<dt>TSS</dt><dd>36</dd>')
  expect(html).toContain('<dt>IF</dt><dd>0.85</dd>')
  expect(html).toContain('<dt>Focus</dt><dd>Sweet spot</dd>')
  expect(html).toContain('aria-label="Workout profile of Corfu"')
  expect(html).toContain('class="dashboard-planned-chart"')
  const chart = html.match(/<svg\b[^>]*class="dashboard-planned-chart"[^>]*>[\s\S]*?<\/svg>/)?.[0]
  expect(chart?.match(/<path d=/g)).toHaveLength(3)
  expect(html).toContain('Start planned ride')
})

const today = '2026-12-13'
const render = (client: QueryClient) => renderToStaticMarkup(
  <QueryClientProvider client={client}><MemoryRouter>
    <DashboardPlannedRide ownerId="rider" now={Date.parse(`${today}T09:00:00Z`)} unavailable={false}
      profile={{ timeZone: 'Europe/Stockholm', locale: 'en-GB', ftpWatts: 250 } as never} />
  </MemoryRouter></QueryClientProvider>,
)
const noRide = () => {
  const client = new QueryClient()
  client.setQueryData([...calendarKey('rider'), 'next-planned-ride', today], null)
  return client
}

it('suggests a plan to riders who do not follow one', () => {
  const client = noRide()
  client.setQueryData(activePlanKey('rider', today), null)
  client.setQueryData(planCatalogKey, Array.from({ length: 4 }, () => ({
    id: 'plan-1', version: 2, name: 'Base Builder', description: null, author: 'CoreGrind', license: 'CC-BY-SA-4.0',
    publishedAt: null, summary: {
      weekCount: 6, sessionCount: 18, minSessionsPerWeek: 3, maxSessionsPerWeek: 3, averageSessionsPerWeek: 3,
      minWeeklyDurationSeconds: 3 * 3600, maxWeeklyDurationSeconds: 4 * 3600, averageWeeklyDurationSeconds: 3.5 * 3600,
      averageWeeklyTss: null, tssComplete: false, averageDayDurationSeconds: [0, 3600, 0, 3600, 0, 5400, 0],
    },
  })).map((plan, index) => ({ ...plan, id: `plan-${index + 1}` })) satisfies PlanCatalogItem[])
  const html = render(client)

  expect(html).toContain('dashboard-try-plan-heading">Try a plan')
  expect(html).toContain('Base Builder</a>')
  expect(html).toContain('6 weeks')
  expect(html).toContain('Average riding time per day:')
  expect(html).toContain('>View plan</a>')
  expect(html).toContain('Browse plans')
  expect(html).not.toContain('Try a plan</span>')
  expect(html).not.toContain('No upcoming ride')
})

it('points to the plans page when no plan has synced, and to the followed plan when it has no ride left', () => {
  const client = noRide()
  client.setQueryData(activePlanKey('rider', today), null)
  client.setQueryData(planCatalogKey, [])
  const empty = render(client)
  expect(empty).toContain('No training plans are available yet.')
  expect(empty).toContain('Try a plan')
  expect(empty).toContain('No training plans are available yet.')

  const following = noRide()
  following.setQueryData(activePlanKey('rider', today), {
    id: 'activation', hubPlanId: 'plan-1', hubPlanVersion: 2, name: 'Base Builder', startDate: '2026-11-02',
    endDate: '2026-12-13', weekCount: 6, currentWeek: 6, weekFocus: null, weekNote: null, sessionCount: 18,
    completedSessionCount: 18, remainingSessionCount: 0, weekDayDurationSeconds: [0, 0, 0, 0, 0, 0, 0], next: null,
  })
  const done = render(following)
  expect(done).toContain('No upcoming ride on your training plan.')
  expect(done).toContain('href="/plans/plan-1/2"')
  expect(done).not.toContain('Try a plan')
})
