import { accountRequest, postAccount } from './account'
import type { ThemeAppearance, ThemeFamilyId } from '../app/theme/themes'
import type { WorkoutMessageSize } from '../features/training/workoutMessageSize'
import type { WorkoutMetricSize } from '../features/training/workoutMetricSize'
import type { ErgOffsetSeconds } from '../features/training/ergOffset'

export const profileKey = ['profile'] as const

export interface ProfileValues {
  firstName: string
  lastName: string
  displayName: string
  locale: string
  countryCode: string | null
  timeZone: string
  unitSystem: 'metric' | 'imperial'
  weightKg: number | null
  heightMeters: number | null
  /** Optional; null when the rider has not said. */
  sex?: 'male' | 'female' | null
  /** Optional; used only to determine age. */
  birthYear?: number | null
  ftpWatts: number | null
  ftpStatus: 'unknown' | 'estimated' | 'known'
  equipmentIntent: 'later' | 'none' | 'sensors' | 'trainer'
  themeFamily: ThemeFamilyId
  themeAppearance: ThemeAppearance
  ergForTargets?: boolean | null
  autoPause?: boolean | null
  showCheerAnimation?: boolean | null
  intervalChangeSounds?: boolean | null
  workoutMessageSize?: WorkoutMessageSize | null
  workoutMetricSize?: WorkoutMetricSize | null
  ergOffsetSeconds?: ErgOffsetSeconds | null
  bluetoothDebugEnabled?: boolean | null
  accountVisibility?: 'public' | 'friends' | 'private'
}

export interface Profile {
  values: ProfileValues
  revision: number
  onboardingVersion: number
  completedAtUtc: string | null
  updatedAtUtc: string | null
}

export async function fetchProfile(): Promise<Profile> {
  return (await accountRequest('profile')).json() as Promise<Profile>
}

export interface CountryOption {
  code: string
  name: string
}

export async function fetchCountries(): Promise<CountryOption[]> {
  return (await accountRequest('countries')).json() as Promise<CountryOption[]>
}

export async function saveProfile(
  ownerId: string,
  profile: Profile,
  values: ProfileValues,
  complete: boolean,
): Promise<Profile> {
  return (
    await postAccount('profile', {
      expectedRevision: profile.revision,
      values,
      complete,
    }, { owner: ownerId })
  ).json() as Promise<Profile>
}
