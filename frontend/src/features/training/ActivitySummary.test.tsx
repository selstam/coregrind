import { WorkoutSession } from '@coregrind/workout-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ActivitySummary } from './ActivitySummary'
import { defaultTrainingPreferences, type LocalSessionRecord } from './storage'

vi.mock('../account/SessionProvider', () => ({
  useSession: () => ({ session: { id: 'rider' } }),
}))
vi.mock('./ActivitySyncStatus', () => ({ ActivitySyncStatus: () => null }))
vi.mock('./ReplayWorkout', () => ({ ReplayWorkout: () => null }))

const session = new WorkoutSession(
  { ownerId: 'rider', workout: null, weightKg: null, ftpWatts: null },
  {
    nowMilliseconds: () => 0,
    utcNow: () => '2026-12-03T12:00:00Z',
  },
).snapshot()
const record: LocalSessionRecord = {
  ownerId: 'rider',
  id: session.id,
  snapshot: { ...session, status: 'completed', activeSeconds: 30 },
  name: 'Morning spin',
  notes: '',
  rpe: null,
  preferences: defaultTrainingPreferences,
}

const render = (props: Partial<Parameters<typeof ActivitySummary>[0]>) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ActivitySummary
          record={record}
          onSave={async () => {}}
          notice={<p>Calendar card</p>}
          {...props}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )

it('puts the breadcrumb and title of a saved ride above the calendar card', () => {
  const markup = render({ history: { locale: 'en-GB', timeZone: 'UTC' } })

  const order = ['Breadcrumb', '<h1', 'Calendar card'].map((part) =>
    markup.indexOf(part),
  )
  expect(order).not.toContain(-1)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(markup).toContain('href="/rides"')
  expect(markup).not.toContain('Back to rides')
})

it('keeps both ways out of the summary after training while the ride is not synced', () => {
  const markup = render({ closeAction: <button>Close summary</button> })

  expect(markup).toContain('Free ride completed')
  expect(markup).not.toContain('Breadcrumb')
  expect(markup).toMatch(/href="\/rides"[^>]*>Back to rides/)
  expect(markup).toContain('Close summary')
  expect(markup).toContain('Waiting for sync')
})

it('shows why the summary did not close at both of its buttons', () => {
  const markup = render({
    closeAction: <button>Close summary</button>,
    closeError: 'Storage is full.',
  })

  const message = 'Storage is full.</p>'
  expect(markup.split('Close summary')).toHaveLength(3)
  expect(markup.split(message)).toHaveLength(3)
  expect(markup.match(/role="alert"/g)).toHaveLength(1)
  // One directly below the header, one directly above the button at the end.
  expect(markup).toMatch(/<\/header><p[^>]*role="alert">Storage is full\.<\/p>/)
  expect(markup).toContain(message + '<button>Close summary</button></article>')
})
