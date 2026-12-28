import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AccountPage } from '../../pages/AccountPage'
import { PasswordRecoveryPage } from '../../pages/PasswordRecoveryPage'
import { PasswordChangeForm } from './PasswordChangeForm'
import { invitationFromHash, invitationLink } from './invitationLink'

vi.mock('./SessionProvider', () => ({
  useSession: () => ({ session: null, loading: false, update: vi.fn() }),
}))
vi.mock('../../hooks/useTheme', () => ({
  useTheme: () => ({ family: 'coregrind', mode: 'light' }),
}))

function render(
  element: ReactNode,
  state?: { passwordChanged: boolean },
  invitationRequired = false,
  entry = '/login',
  linkedCodeChecked = false,
) {
  const client = new QueryClient()
  client.setQueryData(['account-options'], { invitationRequired, registrationAvailable: true })
  const { pathname, hash } = new URL(entry, 'https://coregrind.example')
  if (linkedCodeChecked) {
    const linkedCode = invitationFromHash(hash)
    client.setQueryData(['invitation-check', linkedCode], linkedCode)
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname, hash, state }]}>
        {element}
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('password form contracts', () => {
  it.each(['login', 'register'] as const)(
    'shows the alpha preview and contact link on %s',
    (action) => {
      const html = render(<AccountPage action={action} />)
      expect(html).toContain('Alpha preview · CoreGrind is still in development.')
      expect(html).toContain(
        'Want to test CoreGrind, suggest a feature, or help build it?',
      )
      expect(html).toContain(
        '<a href="mailto:coregrind@selstam.nu?subject=Coregrind%20Alpha">Get in touch.</a>',
      )
    },
  )

  it('requires two password entries for registration, both with new-password autocomplete', () => {
    const html = render(<AccountPage action="register" />)
    expect(html.match(/type="password"/g)).toHaveLength(2)
    expect(html.match(/autoComplete="new-password"/g)).toHaveLength(2)
    expect(html.match(/aria-describedby="password-help"/g)).toHaveLength(2)
    expect(html).toMatch(/id="account-confirm-password"[^>]+required=""/)
    expect(html).toContain('Confirm password</label>')
    expect(html).toContain('id="password-help">at least 12 characters</p>')
  })
  it('displays the invitation code form before credentials when a code is required', () => {
    const html = render(<AccountPage action="register" />, undefined, true)
    expect(html).toContain('Invitation code</label>')
    expect(html).toContain('>Continue</button>')
    expect(html).not.toContain('type="password"')
  })
  it.each([false, true])(
    'withholds credentials while a link is being checked (invitation required: %s)',
    (invitationRequired) => {
      const link = invitationLink('https://coregrind.example', 'unknown')
      const html = render(
        <AccountPage action="register" />,
        undefined,
        invitationRequired,
        link,
      )
      expect(html).toContain('Checking invitation…')
      expect(html).not.toContain('id="account-email"')
    },
  )
  it('opens the credentials form once the copied link has been checked', () => {
    const code = 'a'.repeat(64)
    const link = invitationLink('https://coregrind.example', code)
    expect(link).toBe(`https://coregrind.example/register#invitation=${code}`)

    const html = render(
      <AccountPage action="register" />,
      undefined,
      true,
      link,
      true,
    )
    expect(html).toContain('id="account-email"')
    expect(html).toContain('>Create account</button>')
    expect(html).not.toContain('id="invitation-code"')
    expect(html).not.toContain(code)
  })
  it('keeps login to a single current-password field', () => {
    const html = render(<AccountPage action="login" />)
    expect(html.match(/type="password"/g)).toHaveLength(1)
    expect(html).toContain('autoComplete="current-password"')
    expect(html).toContain('Keep me signed in</label>')
    expect(html).not.toContain('password-help')
    expect(html).not.toContain('at least 12 characters')
    expect(html).not.toContain('account-confirm-password')
  })
  it('places recovery beside the password label and account links below sign-in', () => {
    const html = render(<AccountPage action="login" />)
    expect(html).toMatch(
      /<div class="account-password-row"><label for="account-password">Password<\/label><a [^>]*href="\/forgot-password"[^>]*>Forgot password\?<\/a><\/div><input/,
    )
    expect(html).toContain('>Sign in</button></form><div class="account-sign-in-links">')
    expect(html).toMatch(/New here\? <a href="\/register"[^>]*>Create an account<\/a>/)
    expect(html).toMatch(
      /Missing your confirmation email\? <a [^>]*href="\/resend-confirmation"[^>]*>Resend it<\/a>/,
    )
    const registration = render(<AccountPage action="register" />)
    expect(registration).not.toContain('account-password-row')
    expect(registration).not.toContain('account-sign-in-links')
  })
  it('only shows reset password fields when the link includes recovery proof', () => {
    const empty = render(<PasswordRecoveryPage reset />, undefined, false, '/reset-password')
    expect(empty).not.toContain('type="password"')
    const link = '/reset-password#account=synthetic-account&token=synthetic-token'
    const html = render(<PasswordRecoveryPage reset />, undefined, false, link)
    expect(html.match(/autoComplete="new-password"/g)).toHaveLength(2)
    expect(html).toContain('name="referrer" content="no-referrer"')
    expect(html).not.toContain('synthetic-token')
  })
  it('requires current, new and confirmation fields when changing passwords', () => {
    const html = render(<PasswordChangeForm />)
    expect(html.match(/type="password"/g)).toHaveLength(3)
    expect(html.match(/required=""/g)).toHaveLength(3)
    expect(html).toContain('Current password</label>')
    expect(html).toContain('Confirm new password</label>')
    expect(html).toContain('including this one.')
  })
  it('explains successful password-change sign-out on the login screen', () => {
    expect(
      render(<AccountPage action="login" />, { passwordChanged: true }),
    ).toContain(
      'Password changed. All browser sessions have ended. Sign in with your new password.',
    )
  })
})
