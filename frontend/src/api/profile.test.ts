import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveProfile, type Profile, type ProfileValues } from './profile'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })

const profile: Profile = {
  values: {
    firstName: 'Rider',
    lastName: 'Test',
    displayName: '',
    locale: 'en-US',
    countryCode: 'SE',
    timeZone: 'Europe/Stockholm',
    unitSystem: 'metric',
    weightKg: 70,
    heightMeters: 1.75,
    ftpWatts: 200,
    ftpStatus: 'known',
    equipmentIntent: 'none',
    themeFamily: 'coregrind',
    themeAppearance: 'dark',
  },
  revision: 3,
  onboardingVersion: 1,
  completedAtUtc: null,
  updatedAtUtc: null,
}

describe('profile API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['onboarding', true],
    ['settings', false],
  ] as const)('sends the owner and CSRF headers for %s saves', async (_flow, complete) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'fresh-csrf-token' }))
      .mockResolvedValueOnce(json(profile))
    vi.stubGlobal('fetch', fetch)
    const values: ProfileValues = { ...profile.values, firstName: 'Updated' }

    await expect(saveProfile('opened-owner-id', profile, values, complete)).resolves.toEqual(profile)

    expect(fetch.mock.calls[0][0]).toBe('/api/v1/account/csrf')
    expect(fetch.mock.calls[1]).toEqual([
      '/api/v1/account/profile',
      {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'X-CoreGrind-Owner': 'opened-owner-id',
          'X-CSRF-TOKEN': 'fresh-csrf-token',
        },
        body: JSON.stringify({ expectedRevision: 3, values, complete }),
      },
    ])
  })
})
