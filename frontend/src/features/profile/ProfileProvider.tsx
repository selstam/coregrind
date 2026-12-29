import { communityReturn } from '../account/communityReturn'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useLocation } from 'react-router-dom'
import { AccountError, endSession } from '../../api/account'
import {
  fetchProfile,
  profileKey,
  fetchCountries,
  type Profile,
  type CountryOption,
} from '../../api/profile'
import { themeStore } from '../../app/theme/bootstrap'
import { useSession } from '../account/SessionProvider'
import { isSettingsPath } from '../settings/sections'
import { bluetoothDebug } from '../devices/bluetoothDebug'
import { Button } from '../../components/Button'

const ProfileContext = createContext<{
  profile: Profile
  countries: CountryOption[]
  accept: (profile: Profile) => void
  reload: () => Promise<Profile>
} | null>(null)

export function ProfileProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const { session, update } = useSession()
  const { pathname } = useLocation()
  // Settings pages share an appearance preview until the rider leaves Settings.
  const appearanceScope = isSettingsPath(pathname) ? '/settings' : pathname
  const query = useQuery({
    queryKey: profileKey,
    queryFn: fetchProfile,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const regions = useQuery({
    queryKey: ['countries'],
    queryFn: fetchCountries,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  const failure = query.error ?? regions.error
  const logout = useMutation({
    mutationFn: endSession,
    retry: false,
    onSuccess: () => update(null),
  })
  useEffect(() => {
    if (failure instanceof AccountError && failure.status === 401)
      void update(null)
  }, [failure, update])
  useEffect(() => {
    if (query.data)
      themeStore.setSelection({
        family: query.data.values.themeFamily,
        appearance: query.data.values.themeAppearance,
      })
  }, [query.data, appearanceScope])
  const ownerId = session?.id
  const debugEnabled = query.data?.values.bluetoothDebugEnabled
  useEffect(() => {
    if (ownerId && query.data)
      bluetoothDebug.setPreference(ownerId, debugEnabled === true)
  }, [ownerId, query.data, debugEnabled])
  if (!query.data || !regions.data || failure)
    return (
      <main className="account-shell">
        <section
          className="account-card"
          aria-labelledby="profile-loading-heading"
        >
          <p className="eyebrow">YOUR TRAINING SPACE</p>
          <h1 id="profile-loading-heading">
            {failure ? 'Cannot load your setup' : 'Loading your preferences…'}
          </h1>
          <p role="status">
            {failure?.message ?? 'Restoring your saved profile and appearance.'}
          </p>
          {failure && (
            <Button
              variant="primary"
              onClick={() => {
                void query.refetch()
                void regions.refetch()
              }}
            >
              Try again
            </Button>
          )}
          {logout.error && <p role="alert">{logout.error.message}</p>}
          <p>
            <Button
              variant="secondary"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              Sign out
            </Button>
          </p>
        </section>
      </main>
    )
  return (
    <ProfileContext.Provider
      value={{
        profile: query.data,
        countries: regions.data,
        accept: (profile) => client.setQueryData(profileKey, profile),
        reload: async () => {
          const profile = await fetchProfile()
          client.setQueryData(profileKey, profile)
          return profile
        },
      }}
    >
      {children}
    </ProfileContext.Provider>
  )
}

export function useProfile() {
  const context = useContext(ProfileContext)
  if (!context) throw new Error('ProfileProvider is missing')
  return context
}

export function RequireOnboarding({ children }: { children: ReactNode }) {
  const { profile } = useProfile()
  const location = useLocation()
  const complete = Boolean(
    profile.completedAtUtc &&
    profile.values.firstName?.trim() &&
    profile.values.lastName?.trim() &&
    profile.values.countryCode &&
    profile.values.ftpWatts !== null,
  )
  if (!complete && location.pathname !== '/onboarding')
    return (
      <Navigate
        to="/onboarding"
        replace
        state={{ communityPath: communityReturn(location.pathname, location.search) }}
      />
    )
  if (complete && location.pathname === '/onboarding')
    return (
      <Navigate
        to={communityReturn(location.state?.communityPath) ?? '/'}
        replace
      />
    )
  return children
}
