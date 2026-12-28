import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEmailPreferences, saveEmailPreference } from './emailPreferences'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })

describe('email preferences API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads the four server-confirmed category values', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        json({
          accountSecurity: { category: 'accountSecurity', enabled: true },
          trainingMilestones: { category: 'trainingMilestones', enabled: false },
          trainingReminders: { category: 'trainingReminders', enabled: true },
          coreGrindNews: { category: 'coreGrindNews', enabled: true },
        }),
      ),
    )
    await expect(fetchEmailPreferences()).resolves.toEqual({
      accountSecurity: true,
      trainingMilestones: false,
      trainingReminders: true,
      coreGrindNews: true,
    })
  })

  it('sends the category/value with fresh CSRF and the current owner header', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'fresh-csrf-token' }))
      .mockResolvedValueOnce(json({ category: 'trainingReminders', enabled: false }))
    vi.stubGlobal('fetch', fetch)
    await expect(
      saveEmailPreference('signed-in-owner', 'trainingReminders', false),
    ).resolves.toEqual({ category: 'trainingReminders', enabled: false })
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/account/csrf')
    expect(fetch.mock.calls[1]).toEqual([
      '/api/v1/account/email-preferences',
      {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-CoreGrind-Owner': 'signed-in-owner',
          'X-CSRF-TOKEN': 'fresh-csrf-token',
        },
        body: JSON.stringify({ category: 'trainingReminders', enabled: false }),
      },
    ])
  })
})
