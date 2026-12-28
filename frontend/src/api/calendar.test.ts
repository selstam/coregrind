import { afterEach, expect, it, vi } from 'vitest'
import { syncHubPlans } from './calendar'

afterEach(() => vi.unstubAllGlobals())

it('posts a Hub sync with the current session’s CSRF token', async () => {
  const result = { sequence: 3, ready: 1, pending: 0, blocked: 0 }
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ token: 'admin-csrf-token' }))
    .mockResolvedValueOnce(Response.json(result))
  vi.stubGlobal('fetch', fetch)

  await expect(syncHubPlans()).resolves.toEqual(result)
  expect(fetch).toHaveBeenNthCalledWith(1, '/api/v1/account/csrf', expect.anything())
  expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/training-plans/sync',
    expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-TOKEN': 'admin-csrf-token' },
    }),
  )
})

it('reports the Hub sync error returned by the server', async () => {
  const title = 'Hub synchronization did not complete. Try again.'
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ token: 'admin-csrf-token' }))
    .mockResolvedValueOnce(Response.json({ title }, { status: 502 })))

  await expect(syncHubPlans()).rejects.toMatchObject({ status: 502, message: title })
})
