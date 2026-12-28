import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AccountError,
  authenticate,
  changePassword,
  endSession,
  fetchAccountOptions,
  fetchSession,
} from './account'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
const session = {
  id: 'server-owned-id',
  email: 'test@example.invalid',
  isAdmin: false,
}
const credentials = {
  email: session.email,
  password: 'Test passphrase only',
  rememberMe: true,
  confirmPassword: 'Test passphrase only',
}

describe('account API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('restores a server-validated session without storing a bearer token', async () => {
    const fetch = vi.fn().mockResolvedValue(json(session))
    vi.stubGlobal('fetch', fetch)
    await expect(fetchSession()).resolves.toEqual(session)
    expect(fetch).toHaveBeenCalledWith('/api/v1/account/session', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
  })

  it('treats only 401 as anonymous', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
    )
    await expect(fetchSession()).resolves.toBeNull()
  })

  it.each([403, 429, 500, 503])(
    'retains status %i as a failure instead of logging out',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(json({ title: 'Try again later.' }, status)),
      )
      await expect(fetchSession()).rejects.toMatchObject({
        status,
        message: 'Try again later.',
      })
    },
  )

  it('reports network loss instead of inventing an authenticated or anonymous session', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
    await expect(fetchSession()).rejects.toMatchObject({ status: 0 })
  })

  it.each(['login', 'register'] as const)(
    'gets CSRF before %s and keeps credentials in the POST body',
    async (action) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(json({ token: 'csrf-for-current-identity' }))
        .mockResolvedValueOnce(
          action === 'register' ? new Response(null, { status: 202 }) : json(session),
        )
      vi.stubGlobal('fetch', fetch)
      await expect(authenticate(action, credentials)).resolves.toEqual(
        action === 'register' ? null : session,
      )
      expect(fetch.mock.calls[0]).toEqual([
        '/api/v1/account/csrf',
        { credentials: 'same-origin', cache: 'no-store' },
      ])
      expect(fetch.mock.calls[1]).toEqual([
        `/api/v1/account/${action}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-TOKEN': 'csrf-for-current-identity',
          },
          body: JSON.stringify(
            action === 'register'
              ? {
                  email: credentials.email,
                  password: credentials.password,
                  confirmPassword: credentials.confirmPassword,
                }
              : {
                  email: credentials.email,
                  password: credentials.password,
                  rememberMe: credentials.rememberMe,
                },
          ),
        },
      ])
    },
  )

  it('gets a fresh CSRF token for logout after signing in', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'anonymous-token' }))
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ token: 'authenticated-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await authenticate('login', credentials)
    await endSession()
    expect(fetch.mock.calls[3][0]).toBe('/api/v1/account/logout')
    expect(fetch.mock.calls[3][1].headers['X-CSRF-TOKEN']).toBe(
      'authenticated-token',
    )
  })

  it('uses the separate sign out everywhere endpoint with authentication and CSRF', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'authenticated-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await endSession(true)
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/account/logout-everywhere', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': 'authenticated-token',
      },
      body: '{}',
    })
  })

  it('reports an expired session when sign out everywhere cannot be authorized', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ token: 'token' }))
        .mockResolvedValueOnce(new Response(null, { status: 401 })),
    )
    await expect(endSession(true)).rejects.toMatchObject({ status: 401 })
  })

  it('does not send credentials when the CSRF request fails', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(json({ title: 'Unavailable.' }, 503))
    vi.stubGlobal('fetch', fetch)
    await expect(authenticate('login', credentials)).rejects.toBeInstanceOf(
      AccountError,
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not silently retry a rejected mutation', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'token' }))
      .mockResolvedValueOnce(json({ title: 'Security check failed.' }, 400))
    vi.stubGlobal('fetch', fetch)
    await expect(endSession()).rejects.toMatchObject({
      status: 400,
      message: 'Security check failed.',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('finishes local logout when the server says the session already expired', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(json({ token: 'token' }))
        .mockResolvedValueOnce(json({ title: 'Sign in to continue.' }, 401)),
    )
    await expect(endSession()).resolves.toBeUndefined()
  })

  it('reads the registration policy from the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ invitationRequired: true, registrationAvailable: false })),
    )
    await expect(fetchAccountOptions()).resolves.toEqual({
      invitationRequired: true,
      registrationAvailable: false,
    })
  })

  it.each([undefined, '', 'A different confirmation'])(
    'rejects registration confirmation %s before sending credentials',
    async (confirmPassword) => {
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)
      await expect(
        authenticate('register', { ...credentials, confirmPassword }),
      ).rejects.toMatchObject({ status: 400 })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('sends password changes with fresh CSRF and no owner identifier', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'fresh-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    const change = {
      currentPassword: 'Old test passphrase',
      newPassword: 'New test passphrase',
      confirmPassword: 'New test passphrase',
    }
    await expect(changePassword(change)).resolves.toBeUndefined()
    expect(fetch.mock.calls[1]).toEqual([
      '/api/v1/account/password',
      {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify(change),
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-TOKEN': 'fresh-token',
        },
      },
    ])
  })

  it('does not send an invalid password change', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(
      changePassword({
        currentPassword: 'Old test passphrase',
        newPassword: 'New test passphrase',
        confirmPassword: 'Different passphrase',
      }),
    ).rejects.toMatchObject({ status: 400 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([400, 401, 429, 503])(
    'preserves password-change failure %i without retrying',
    async (status) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(json({ token: 'token' }))
        .mockResolvedValueOnce(json({ title: 'Try again.' }, status))
      vi.stubGlobal('fetch', fetch)
      await expect(
        changePassword({
          currentPassword: 'Old test passphrase',
          newPassword: 'New test passphrase',
          confirmPassword: 'New test passphrase',
        }),
      ).rejects.toMatchObject({ status })
      expect(fetch).toHaveBeenCalledTimes(2)
    },
  )
})
