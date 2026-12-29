import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AdminPage } from './AdminPage'

const session = vi.hoisted(() => ({ isAdmin: false, id: 'test-admin' }))
const user = {
  id: 'test-rider',
  firstName: 'Elsa',
  lastName: 'Andersson',
  displayName: '',
  email: 'rider@example.invalid',
  avatarUrl: '/api/v1/account/users/test-rider/avatar/test-version',
  profileRevision: 1,
  setupComplete: true,
  lastSignedInAtUtc: '2026-12-07T17:00:00Z',
  lastWorkout: { name: 'Interval ride', endedAtUtc: '2026-12-06T09:00:00Z' },
}

const metricsOff = {
  enabled: false,
  intervalHours: 12,
  instanceId: '0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6a7b',
  deletePending: false,
  lastAttempt: null,
  lastSent: null,
}

vi.mock('../features/account/SessionProvider', () => ({
  useSession: () => ({ session }),
}))

function renderAdmin(
  isAdmin: boolean,
  path: string,
  configured = false,
  name: string | null = null,
  lastSuccessfulSyncAtUtc: string | null = null,
  hubMetrics: unknown = metricsOff,
) {
  session.isAdmin = isAdmin
  const client = new QueryClient()
  client.setQueryData(['invitations'], { openRegistration: true, tickets: [] })
  client.setQueryData(['email-status'], { configured })
  client.setQueryData(['instance-name'], name)
  client.setQueryData(['hub-sync-status', session.id], { lastSuccessfulSyncAtUtc })
  client.setQueryData(['hub-metrics'], hubMetrics)
  client.setQueryData(['admin-users', 'list', '', 1], {
    users: [
      user,
      {
        ...user,
        id: 'without-avatar',
        firstName: 'Lina',
        lastName: 'Persson',
        avatarUrl: null,
        lastSignedInAtUtc: null,
        lastWorkout: null,
      },
    ],
    hasNextPage: false,
    totalCount: 2,
    matchingCount: 2,
    totalPages: 1,
  })
  client.setQueryData(['admin-users', user.id], {
    user,
    passwordResetAvailable: configured,
  })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/:section?/:userId?" element={<AdminPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('admin page', () => {
  it('lists the Admin sections on the landing page', () => {
    const html = renderAdmin(true, '/admin')
    expect(html).toContain('href="/admin/users"')
    expect(html).toContain('href="/admin/invitations"')
    expect(html).toContain('href="/admin/email"')
    expect(html).toContain('href="/admin/instance"')
    expect(html).toContain('href="/admin/hub"')
    expect(html).not.toContain('Open registration')
  })

  it('lists searchable users and the latest workout and sign-in', () => {
    const html = renderAdmin(true, '/admin/users')
    expect(html).toContain('Search by name or email')
    expect(html).toContain('href="/admin/users/test-rider"')
    expect(html).toContain('Elsa Andersson')
    expect(html).toContain('rider@example.invalid')
    expect(html).toContain('<time dateTime="2026-12-07T17:00:00Z">')
    expect(html).toContain('Interval ride')
    expect(html).toContain(`<img src="${user.avatarUrl}" alt=""`)
    expect(html).toContain('aria-hidden="true">LP</span>')
    expect(html).toContain('No completed workout recorded')
    expect(html).toContain('2 registered users')
    expect(html).toContain('Showing 2 of 2 users')
    expect(html).toContain('Page 1 of 1')
    expect(html).toContain('aria-label="Name, not sorted"')
    expect(html).toContain('aria-label="Email address, not sorted"')
    expect(html).toContain('aria-label="Last sign-in, not sorted"')
    expect(html).toContain('aria-label="Last workout, not sorted"')
  })

  it('offers separate profile and reset actions on the user details page', () => {
    const html = renderAdmin(true, '/admin/users/test-rider', true)
    expect(html).toContain('value="Elsa"')
    expect(html).toContain('value="rider@example.invalid"')
    expect(html).toContain('disabled="">Save changes')
    expect(html).toContain('class="button button--secondary">Send password reset link')
    const unavailable = renderAdmin(true, '/admin/users/test-rider')
    expect(unavailable).toContain('disabled="">Send password reset link')
  })

  it('shows registration controls to administrators', () => {
    const html = renderAdmin(true, '/admin/invitations')
    expect(html).toContain('Registration and invitations')
    expect(html).toContain('Open registration')
    expect(html).toContain('Generate ticket')
  })

  it('shows a configuration message when SMTP is unavailable', () => {
    const html = renderAdmin(true, '/admin/email')
    expect(html).toContain('SMTP settings are missing or invalid.')
    expect(html).not.toContain('Send test email')
  })

  it('offers the test send when SMTP is configured', () => {
    const html = renderAdmin(true, '/admin/email', true)
    expect(html).toContain('Send test email')
    expect(html).not.toContain('<input')
  })

  it('renders the instance name editor with the saved name or an empty field', () => {
    const empty = renderAdmin(true, '/admin/instance')
    expect(empty).toContain('placeholder="No name set"')
    expect(empty).toContain('value=""')
    const html = renderAdmin(true, '/admin/instance', false, 'Svettogrottan')
    expect(html).toContain('value="Svettogrottan"')
    expect(html).toContain('Save name')
  })

  it('offers manual Hub synchronization to administrators', () => {
    const html = renderAdmin(true, '/admin/hub')
    expect(html).toContain('Sync training plans')
    expect(html).toContain('No successful sync recorded yet.')
  })

  it('displays the latest successful Hub sync as a local time', () => {
    const timestamp = '2026-12-10T13:22:05Z'
    const html = renderAdmin(true, '/admin/hub', false, null, timestamp)
    const localTime = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(timestamp))
    expect(html).toContain(`<time dateTime="${timestamp}">${localTime}</time>`)
  })

  it('explains the Hub identity and offers opt-in metrics', () => {
    const html = renderAdmin(true, '/admin/hub')
    expect(html).toContain('0193b2c4-5d6e-7f80-9a1b-2c3d4e5f6a7b')
    expect(html).toContain('every 12 hours')
    expect(html).toContain('Turn on metrics')
    expect(html).not.toContain('Data sent')
  })

  it('shows the data last sent to the Hub', () => {
    const sentAtUtc = '2026-12-14T10:00:00Z'
    const html = renderAdmin(true, '/admin/hub', false, null, null, {
      ...metricsOff,
      enabled: true,
      lastAttempt: { attemptedAtUtc: sentAtUtc, succeeded: true, error: null },
      lastSent: {
        sentAtUtc,
        report: {
          schemaVersion: 1,
          instanceId: metricsOff.instanceId,
          sentAtUtc,
          metrics: {
            'users.total': 3,
            'rides.last30d': 12,
            devices: [{ model: 'KICKR BIKE', category: 'trainer', count: 1 }],
          },
        },
      },
    })
    expect(html).toContain('Turn off metrics')
    expect(html).toContain('Data sent')
    expect(html).toContain('Rides in the last 30 days')
    expect(html).toContain('<td>KICKR BIKE</td><td>trainer</td><td>1</td>')
    expect(html).toContain('Show the exact JSON')
  })

  it.each([
    '/admin',
    '/admin/invitations',
    '/admin/email',
    '/admin/instance',
    '/admin/hub',
    '/admin/users',
    '/admin/users/test-rider',
  ])(
    'withholds Admin content from other riders at %s even with cached data',
    (path) => {
      expect(renderAdmin(false, path)).toBe('')
    },
  )
})
