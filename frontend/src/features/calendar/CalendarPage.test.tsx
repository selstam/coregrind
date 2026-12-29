import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import type { WorkoutDocument } from '@coregrind/workout-core'
import { calendarWeekKey, type CalendarEntry } from '../../api/calendar'
import { CalendarPage } from './CalendarPage'

vi.mock('../account/SessionProvider', () => ({ useSession: () => ({ session: { id: 'rider' } }) }))
vi.mock('../profile/ProfileProvider', () => ({
  useProfile: () => ({ profile: { values: { timeZone: 'Europe/Stockholm', ftpWatts: 200 } } }),
}))
vi.mock('../training/prepareWorkout', () => ({ prepareWorkout: vi.fn() }))
vi.mock('../training/runtime', () => ({ sessionRuntime: {} }))

it('shows plan context, compact metrics, accessible actions and the right start options', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-01-04T23:10:00Z'))
  try {
    const workout: WorkoutDocument = {
      schemaVersion: 2, documentType: 'workout', name: 'Endurance', sport: 'cycling',
      blockDefinitions: [],
      sequence: [{
        id: '00000000-0000-4000-8000-000000000001', type: 'steady', durationSeconds: 30,
        power: { unit: 'ftp', target: 0.7 },
      }],
    }
    const selected = {
      kind: 'hub' as const, id: 'hub-workout', version: 1, name: 'Today endurance',
      durationSeconds: 1800, focus: 'endurance', estimatedTss: 32, intensityFactor: 0.8,
    }
    const today: CalendarEntry = {
      id: 'today', revision: 1, planId: 'plan-id', planSessionId: null,
      date: '2027-01-05', originalDate: '2027-01-05',
      status: 'scheduled', workout: selected, originalWorkout: selected,
      isReplacement: false, profileKey: 0, activityId: null,
    }
    const client = new QueryClient()
    client.setQueryData(calendarWeekKey('rider', '2027-01-04'), {
      profiles: [workout], plans: [{ id: 'plan-id', hubPlanId: 'hub-plan', hubPlanVersion: 1,
        name: 'Base plan', startDate: '2027-01-04', weekFocuses: ['endurance'] }],
      summary: { all: totals(2), plan: totals(1), own: totals(1) },
      originalPlanWeeks: [{ planId: 'plan-id', planName: 'Base plan', totals: totals(1) }],
      rides: [
        { id: 'free-ride', date: '2027-01-08', startedAtUtc: '2027-01-08T17:00:00Z', name: 'Evening spin',
          origin: 'recorded', durationSeconds: 2700, tss: 41 },
        { id: 'outdoor-fit', date: '2027-01-09', startedAtUtc: '2027-01-09T09:00:00Z', name: 'Lake loop',
          origin: 'fitImport', durationSeconds: 5400, tss: null },
      ],
      entries: [
        today,
        { ...today, id: 'completed', status: 'completed', activityId: 'finished-ride' },
        { ...today, id: 'past', date: '2027-01-04', workout: { ...selected, name: 'Missed endurance' } },
        { ...today, id: 'tomorrow', date: '2027-01-06', workout: { ...selected, name: 'Tomorrow endurance' } },
        { ...today, id: 'outdoor', planId: null, profileKey: null, workout: { ...selected, kind: 'outdoor', name: 'Outdoor' } },
        { ...today, id: 'replacement', isReplacement: true,
          workout: { ...selected, name: 'Replacement endurance' },
          originalWorkout: { ...selected, name: 'Original endurance' } },
      ],
    })
    const dateLabel = new Intl.DateTimeFormat(undefined, {
      weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
    })
    const addWorkoutDate = dateLabel.format(new Date('2027-01-07T00:00:00Z'))
    const originalWorkoutDate = dateLabel.format(new Date('2027-01-05T00:00:00Z'))
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/calendar']}>
          <CalendarPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(html.match(/aria-label="Start (Today|Missed) endurance"/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Start Today endurance"')
    expect(html).toContain('aria-label="Actions for Today endurance"')
    expect(html).toContain('data-movable="true"')
    expect(html).not.toContain('Training plans')
    expect(html).toMatch(/<svg[^>]*lucide-plus[^>]*aria-hidden="true"[^>]*>.*?<\/svg>Add workout<\/button><div class="action-menu">/)
    const menu = html.slice(html.indexOf('class="action-menu"'), html.indexOf('class="calendar-week-nav"'))
    expect(menu).toContain('aria-label="Calendar actions"')
    expect(menu).toMatch(/<button[^>]*role="menuitem"[^>]*><svg[^>]*lucide-calendar-off[^>]*aria-hidden="true"[^>]*>(?:(?!<svg).)*<\/svg>Plan a break<\/button>/)
    expect(menu).toMatch(/<button[^>]*role="menuitem"[^>]*><svg[^>]*lucide-calendar-plus[^>]*aria-hidden="true"[^>]*>(?:(?!<svg).)*<\/svg>Subscribe to calendar<\/button>/)
    expect(html).toContain('>Start</button>')
    expect(html).toContain(`aria-label="Add workout on ${addWorkoutDate}"`)
    expect(html).toContain('Rest day')
    expect(html).toContain('No workout scheduled')
    expect(html).toContain('aria-label="Start Tomorrow endurance early"')
    const entryMenu = (name: string) =>
      html.split(`role="menu" aria-label="Actions for ${name}"`)[1].split('</div>')[0]
    // Skipping a plan workout is neutral; removing your own is destructive and comes last, after a divider.
    expect(entryMenu('Today endurance')).toContain('>Skip</button>')
    expect(entryMenu('Today endurance')).not.toMatch(/action-menu__item--danger|>Remove</)
    expect(entryMenu('Outdoor')).not.toContain('>Skip<')
    expect(entryMenu('Outdoor')).toMatch(/<hr class="action-menu__divider"\/><button[^>]*action-menu__item--danger[^>]*>Remove<\/button>$/)
    expect(html).toContain('Following training plan')
    expect(html).toContain('Base plan')
    expect(html).toContain('This week focuses on Endurance')
    expect(html).toContain('30 min')
    expect(html).toContain('32 TSS')
    expect(html).toContain('IF 0.80')
    expect(html).toContain('Restore original')
    expect(html).toContain(`aria-label="Moved. Originally ${originalWorkoutDate}"`)
    expect(html).toContain('aria-label="Completed"')
    expect(html).toContain('href="/rides/finished-ride"')
    expect(html).toContain('<a class="calendar-entry__title-link" href="/library/community/hub-workout?version=1"')
    expect(html).toContain('data-linked="true"')
    expect(html).not.toMatch(/calendar-entry__title-link[^>]*>Outdoor</)
    expect(html).toContain('aria-label="View ride:')
    expect(html).not.toContain('>View ride</a>')
    expect(html).toContain('href="/rides/free-ride"')
    expect(html).toContain('aria-label="View ride: Evening spin"')
    expect(html).toContain('45 min')
    expect(html).toContain('41 TSS')
    expect(html).toContain('Unplanned ride')
    expect(html).toContain('href="/rides/outdoor-fit"')
    expect(html).toContain('Imported ride')
    expect(html).toContain('Week overview')
    expect(html).toContain('Original plan progress')
    expect(html).toContain('All calendar workouts')
  } finally {
    vi.useRealTimers()
  }
})

function totals(sessions: number) {
  return {
    scheduledDurationSeconds: sessions * 1800, scheduledTss: sessions * 32,
    scheduledTssCoveredSessions: sessions, scheduledSessionCount: sessions,
    completedDurationSeconds: 1800, completedTss: 32, completedTssCoveredActivities: 1,
    completedSessionCount: 1, remainingDurationSeconds: 0, skippedSessionCount: 0,
  }
}
