import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkoutDocument } from '@coregrind/workout-core'
import {
  activePlanKey,
  planDetailKey,
  type ActivePlan,
  type PlanDetail,
  type PlanSummary,
} from '../../api/calendar'
import { PlanPrintPage } from './PlanPrintPage'
import { displayDate } from '../calendar/calendarDates'
import { formatIntervalPower } from '../workouts/intervalDisplay'

const profileState = vi.hoisted(() => ({ ftpWatts: 200 as number | null }))
vi.mock('../account/SessionProvider', () => ({
  useSession: () => ({ session: { id: 'rider' } }),
}))
vi.mock('../profile/ProfileProvider', () => ({
  useProfile: () => ({
    profile: {
      values: {
        ftpWatts: profileState.ftpWatts,
        timeZone: 'Europe/Stockholm',
        themeFamily: 'alpine',
      },
    },
  }),
}))

const summary: PlanSummary = {
  weekCount: 2,
  sessionCount: 3,
  minSessionsPerWeek: 1,
  maxSessionsPerWeek: 2,
  averageSessionsPerWeek: 1.5,
  minWeeklyDurationSeconds: 1800,
  maxWeeklyDurationSeconds: 3600,
  averageWeeklyDurationSeconds: 2700,
  averageWeeklyTss: 45,
  tssComplete: false,
  averageDayDurationSeconds: [],
}
const document: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Threshold Set',
  description: 'First paragraph.\n\nSecond paragraph.',
  sport: 'cycling',
  blockDefinitions: [],
  sequence: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      type: 'steady',
      name: 'Threshold',
      durationSeconds: 1800,
      power: { unit: 'ftp', target: 0.8 },
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      type: 'steady',
      name: 'Sprint',
      durationSeconds: 60,
      power: { unit: 'watts', target: 250 },
    },
  ],
}
const detail: PlanDetail = {
  id: 'plan',
  version: 2,
  name: 'Synthetic Plan',
  description: 'Plan intro.\n\nSecond plan paragraph.',
  author: 'Synthetic author',
  license: 'CC-BY-SA-4.0',
  publishedAt: null,
  summary,
  isCurrent: false,
  canActivate: true,
  issue: null,
  profiles: [document],
  blocks: [
    {
      name: 'Base block',
      phase: 'base',
      weeks: [
        {
          number: 1,
          note: 'Build steadily',
          focus: 'endurance',
          totals: {
            sessionCount: 2,
            durationSeconds: 1860,
            tss: 45,
            tssComplete: false,
          },
          sessions: [
            {
              sessionId: 'one',
              dayOfWeek: 2,
              note: 'Swap outdoors',
              profileKey: 0,
              workout: {
                id: 'workout',
                version: 1,
                name: 'CoreGrind - Threshold Set',
                durationSeconds: 1800,
                estimatedTss: null,
                intensityFactor: null,
                focus: 'threshold',
                difficulty: 'hard',
              },
            },
            {
              sessionId: 'two',
              dayOfWeek: 6,
              note: 'Swap outdoors',
              profileKey: null,
              workout: {
                id: 'missing',
                version: 1,
                name: 'Outdoor spin',
                durationSeconds: 60,
                estimatedTss: 5,
                intensityFactor: 0.6,
                focus: null,
                difficulty: null,
              },
            },
          ],
        },
        {
          number: 2,
          note: null,
          focus: null,
          totals: {
            sessionCount: 0,
            durationSeconds: 0,
            tss: null,
            tssComplete: true,
          },
          sessions: [],
        },
      ],
    },
  ],
}
const active: ActivePlan = {
  id: 'activation',
  hubPlanId: 'plan',
  hubPlanVersion: 2,
  name: 'Synthetic Plan',
  startDate: '2027-03-22',
  endDate: '2027-04-04',
  weekCount: 2,
  currentWeek: 1,
  weekFocus: null,
  weekNote: null,
  sessionCount: 3,
  completedSessionCount: 0,
  remainingSessionCount: 3,
  weekDayDurationSeconds: [],
  next: null,
}

function render(client: QueryClient, path = '/plans/plan/2/print') {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/plans/:id/:version/print" element={<PlanPrintPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
function client(
  plan: PlanDetail | null = detail,
  followed: ActivePlan | null = null,
) {
  const queryClient = new QueryClient()
  if (plan) queryClient.setQueryData(planDetailKey(plan.id, plan.version), plan)
  queryClient.setQueryData(activePlanKey('rider', '2027-03-22'), followed)
  return queryClient
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-03-22T10:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('PlanPrintPage', () => {
  it('renders the light document with summary, schedule, grouped notes, workout details and attribution', () => {
    profileState.ftpWatts = 200
    const html = render(client())
    expect(html).toContain('Watts are based on an FTP of 200 W.')
    expect(html).toContain('80% FTP (160 W)')
    expect(html).toContain('250 W')
    expect(html).toContain('≈ Some workouts have no TSS estimate')
    expect(html).toContain('≈ 45 TSS')
    expect(html).toContain('<dd>–</dd>')
    expect(html).toContain('Tue, Sat: Swap outdoors')
    expect(html).toContain('Rest week')
    expect(html).toContain('Workout details are not available.')
    expect(html).toContain('class="plan-print__description"')
    expect(html).toContain('First paragraph.')
    expect(html).toContain('Second paragraph.')
    expect(html).toContain('earlier version of the plan')
    expect(html).toContain('https://creativecommons.org/licenses/by-sa/4.0/')
    expect(html).toContain('--cg-surface-background:')
  })

  it('defaults the date only for the exact followed plan version and calculates dates with UTC days', () => {
    const matching = render(client(detail, active))
    expect(matching).toContain('value="2027-03-22"')
    expect(matching).toContain(
      displayDate('2027-03-22', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    )
    expect(matching).toContain(
      displayDate('2027-04-04', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    )
    expect(matching).toContain(
      displayDate('2027-03-29', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    )
    expect(render(client(detail, { ...active, hubPlanVersion: 1 }))).toContain(
      'value=""',
    )
    expect(render(client(detail, { ...active, hubPlanId: 'other' }))).toContain(
      'value=""',
    )
    expect(render(client(detail, null))).toContain('value=""')
  })

  it('omits the watts option without FTP and keeps authored watts in workout details', () => {
    profileState.ftpWatts = null
    const html = render(client())
    expect(html).not.toContain('Show my watts')
    expect(html).not.toContain('Watts are based on an FTP')
    expect(html).toContain('80% FTP')
    expect(html).toContain('250 W')
  })

  it('shows no print button while loading and returns invalid versions to plans', () => {
    const loading = render(client(null), '/plans/plan/2/print')
    expect(loading).toContain('Loading the plan…')
    expect(loading).not.toContain('Print / Save as PDF')
    const invalid = render(client(null), '/plans/plan/nope/print')
    expect(invalid).toContain('This plan version is not available.')
    expect(invalid).toContain('Back to plans')
  })

  it('hides FTP-derived watts when sharing while preserving authored watt targets', () => {
    expect(formatIntervalPower({ unit: 'ftp', target: 0.8 }, 200)).toBe(
      '80% FTP (160 W)',
    )
    expect(formatIntervalPower({ unit: 'ftp', target: 0.8 }, null)).toBe(
      '80% FTP',
    )
    expect(formatIntervalPower({ unit: 'watts', target: 250 }, null)).toBe(
      '250 W',
    )
  })
})
