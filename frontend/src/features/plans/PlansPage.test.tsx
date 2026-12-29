import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkoutDocument } from '@coregrind/workout-core'
import {
  activePlanKey, planCatalogKey, planDetailKey, type ActivePlan, type PlanCatalogItem, type PlanDetail,
  type PlanSummary,
} from '../../api/calendar'
import { PlansPage } from './PlansPage'
import { PlanDetailPage } from './PlanDetailPage'

vi.mock('../account/SessionProvider', () => ({ useSession: () => ({ session: { id: 'rider' } }) }))
vi.mock('../profile/ProfileProvider', () => ({
  useProfile: () => ({ profile: { values: { timeZone: 'Europe/Stockholm', ftpWatts: 200 } } }),
}))

const today = '2027-01-05'
const summary: PlanSummary = {
  weekCount: 6, sessionCount: 18, minSessionsPerWeek: 3, maxSessionsPerWeek: 3, averageSessionsPerWeek: 3,
  minWeeklyDurationSeconds: 3 * 3600, maxWeeklyDurationSeconds: 4 * 3600, averageWeeklyDurationSeconds: 3.5 * 3600,
  averageWeeklyTss: 210, tssComplete: false, averageDayDurationSeconds: [0, 3600, 0, 2700, 0, 5400, 0],
}
const plan = (id: string, name: string): PlanCatalogItem => ({
  id, version: 1, name, description: `${name} description`, author: 'Synthetic author', license: 'CC-BY-SA-4.0',
  publishedAt: null, summary,
})
const catalog = ['Base Builder', 'FTP Builder', 'Century Prep', 'Endurance Foundation', 'Sweet Spot']
  .map((name, index) => plan(`plan-${index}`, name))
const active: ActivePlan = {
  id: 'activation', hubPlanId: 'plan-0', hubPlanVersion: 1, name: 'Base Builder', startDate: '2027-01-04',
  endDate: '2027-02-14', weekCount: 6, currentWeek: 1, weekFocus: 'endurance', weekNote: 'Settle into routine',
  sessionCount: 18, completedSessionCount: 2, remainingSessionCount: 16,
  weekDayDurationSeconds: [0, 3600, 0, 2700, 0, 5400, 0],
  next: { id: 'entry', date: '2027-01-05', name: 'Endurance 45', durationSeconds: 2700 },
}

function render(client: QueryClient, path: string) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/plans" element={<PlansPage />} />
          <Route path="/plans/:id/:version" element={<PlanDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(`${today}T10:00:00Z`))
})
afterEach(() => vi.useRealTimers())

describe('PlansPage', () => {
  it('shows a labelled spotlight, filters and all plans when no plan is followed', () => {
    const client = new QueryClient()
    client.setQueryData(planCatalogKey, catalog)
    client.setQueryData(activePlanKey('rider', today), null)
    const html = render(client, '/plans')

    expect(html).toMatch(/<h1[^>]*>Plans<\/h1>/)
    expect(html).toContain('Plan spotlight')
    expect(html).not.toMatch(/recommended|for you/i)
    expect(html).toContain('Browse plans')
    expect(html).toContain('5 plans')
    expect(html.match(/class="plan-card"/g)).toHaveLength(5)
    expect(html).toContain('6 weeks')
    expect(html).toContain('3 sessions per week')
    expect(html).toContain('3–4 h per week')
    expect(html).toContain('Average riding time per day: Mon rest, Tue 60 min, Wed rest, Thu 45 min')
    expect(html).toContain('href="/plans/plan-1/1"')
    expect(html).toContain('placeholder="Search plans"')
    expect(html).toContain('Sort: Name')
  })

  it('replaces the spotlight with the current plan and leaves it out of the catalog', () => {
    const client = new QueryClient()
    client.setQueryData(planCatalogKey, catalog)
    client.setQueryData(activePlanKey('rider', today), active)
    const html = render(client, '/plans')

    expect(html).toContain('Current plan')
    expect(html).not.toContain('Plan spotlight')
    expect(html).toContain('Week 1 of 6')
    expect(html).toContain('Endurance focus')
    expect(html).toContain('2 of 18 sessions completed')
    expect(html).toContain('Endurance 45')
    expect(html).toContain('Settle into routine')
    expect(html).toContain('href="/calendar?week=2027-01-04"')
    expect(html).toContain('Abandon plan')
    expect(html).toContain('Explore other plans')
    expect(html).toContain('You can follow one plan at a time.')
    expect(html.match(/class="plan-card"/g)).toHaveLength(4)
    expect(html).not.toContain('href="/plans/plan-0/1" class="plan-card__title"')
  })

  it('skips the spotlight when every plan already fits in view and explains an empty library', () => {
    const client = new QueryClient()
    client.setQueryData(planCatalogKey, catalog.slice(0, 3))
    client.setQueryData(activePlanKey('rider', today), null)
    expect(render(client, '/plans')).not.toContain('Plan spotlight')

    client.setQueryData(planCatalogKey, [])
    const empty = render(client, '/plans')
    expect(empty).toContain('No training plans yet')
    expect(empty).not.toContain('placeholder="Search plans"')
  })

  it('shows one error with one retry when both requests fail, below the page header', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } })
    for (const queryKey of [planCatalogKey, activePlanKey('rider', today)])
      client.getQueryCache().build(client, { queryKey }).setState({
        status: 'error', error: new Error('The server could not complete the request.'),
      })
    const html = render(client, '/plans')

    expect(html).toMatch(/<h1[^>]*>Plans<\/h1>/)
    expect(html.match(/role="alert"/g)).toHaveLength(1)
    expect(html.match(/Try again/g)).toHaveLength(1)
    expect(html).not.toContain('Loading training plans')
  })
})

describe('PlanDetailPage', () => {
  it('explains an address that is not a plan instead of loading forever', () => {
    const html = render(new QueryClient(), '/plans/plan-1/latest')

    expect(html).toContain('Plan not found')
    expect(html).toMatch(/href="\/plans"[^>]*>Browse plans/)
    expect(html).not.toContain('Loading')
  })

  const workout: WorkoutDocument = {
    schemaVersion: 2, documentType: 'workout', name: 'Endurance', sport: 'cycling', blockDefinitions: [],
    sequence: [{ id: '00000000-0000-4000-8000-000000000001', type: 'steady', durationSeconds: 1800,
      power: { unit: 'ftp', target: 0.65 } }],
  }
  const detail: PlanDetail = {
    ...plan('plan-1', 'FTP Builder'), isCurrent: true, canActivate: true, issue: null, profiles: [workout],
    blocks: [{
      name: 'Foundation', phase: 'base', weeks: [
        { number: 1, note: 'Aerobic build & benchmark', focus: 'endurance',
          totals: { sessionCount: 2, durationSeconds: 5400, tss: 60, tssComplete: false },
          sessions: [
            { sessionId: 's1', dayOfWeek: 2, note: null, profileKey: 0,
              workout: { id: 'w1', version: 1, name: 'CoreGrind - Hisingen', durationSeconds: 3600, estimatedTss: 60,
                intensityFactor: 0.78, focus: 'endurance', difficulty: 'moderate' } },
            { sessionId: 's2', dayOfWeek: 7, note: 'Outside if you can', profileKey: null,
              workout: { id: 'w2', version: 1, name: 'Grade ride', durationSeconds: 1800, estimatedTss: null,
                intensityFactor: null, focus: 'endurance', difficulty: 'easy' } },
          ] },
        { number: 2, note: null, focus: null, totals: { sessionCount: 0, durationSeconds: 0, tss: null, tssComplete: true },
          sessions: [] },
      ],
    }],
  }

  it('shows attribution, stats, blocks and sessions and offers to follow the plan', () => {
    const client = new QueryClient()
    client.setQueryData(planDetailKey('plan-1', 1), detail)
    client.setQueryData(activePlanKey('rider', today), null)
    const html = render(client, '/plans/plan-1/1')

    expect(html).toContain('FTP Builder')
    expect(html).toContain('By Synthetic author')
    expect(html).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"')
    expect(html).toContain('Follow this plan')
    expect(html).toContain('href="/plans/plan-1/1/print"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('3 h 30 min')
    expect(html).toContain('≈ 210')
    expect(html).toContain('Some workouts have no TSS estimate')
    expect(html).toContain('Foundation')
    expect(html).toContain('Weeks 1–2')
    expect(html).toContain('Aerobic build &amp; benchmark')
    expect(html).toContain('1 h 30 min · ≈ 60 TSS · 2 sessions')
    expect(html).toContain('Rest week')
    expect(html).toContain('<abbr title="Tuesday">Tue</abbr>')
    expect(html).toContain('<a class="plan-session__name" href="/library/community/w1?version=1" data-discover="true">Hisingen</a>')
    expect(html).not.toContain('CoreGrind - Hisingen')
    expect(html).toContain('Moderate')
    expect(html).toContain('0.78')
    expect(html).toContain('Outside if you can')
    expect(html).not.toContain('Show details for')
    expect(html).toMatch(/<dt>TSS<\/dt><dd>–<\/dd>/)
  })

  it('blocks starting a second plan and explains why', () => {
    const client = new QueryClient()
    client.setQueryData(planDetailKey('plan-1', 1), detail)
    client.setQueryData(activePlanKey('rider', today), active)
    const html = render(client, '/plans/plan-1/1')

    expect(html).toMatch(/<button type="button" class="button button--primary button--large" disabled="">Follow this plan<\/button>/)
    expect(html).toContain('You can follow one plan at a time. To start this plan, first abandon Base Builder')
    expect(html).toContain('href="/plans/plan-1/1/print"')
  })

  it('recognises the plan being followed and older revisions', () => {
    const client = new QueryClient()
    client.setQueryData(planDetailKey('plan-0', 1), { ...detail, id: 'plan-0', isCurrent: false })
    client.setQueryData(activePlanKey('rider', today), active)
    const html = render(client, '/plans/plan-0/1')

    expect(html).toContain('You are following this plan.')
    expect(html).toContain('href="/plans/plan-0/1/print"')
    expect(html).toContain('This is an earlier version of the plan.')
  })
})
