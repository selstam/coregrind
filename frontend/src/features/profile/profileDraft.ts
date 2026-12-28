import type { ProfileValues } from '../../api/profile'

export const profileSections = [
  'Basics',
  'Measurements',
  'Fitness',
  'Equipment',
  'Appearance',
] as const
export const setupSteps = [...profileSections.slice(0, 3), 'Profile photo']
export const earliestBirthYear = 1900
const poundsInKg = 0.45359237
const inchesInMeters = 0.0254

export function measurementInputLimits(
  unitSystem: ProfileValues['unitSystem'],
) {
  return {
    weight: 1000 / (unitSystem === 'imperial' ? poundsInKg : 1),
    height: 3 / (unitSystem === 'imperial' ? inchesInMeters : 0.01),
  }
}

export interface ProfileDraft {
  values: ProfileValues
  weight: string
  height: string
  ftp: string
  birthYear: string
  originalWeight: string
  originalHeight: string
}

const displayNumber = (value: number | null, factor: number) =>
  value === null ? '' : String(Number((value / factor).toFixed(3)))

export function createDraft(values: ProfileValues): ProfileDraft {
  const imperial = values.unitSystem === 'imperial'
  const weight = displayNumber(values.weightKg, imperial ? poundsInKg : 1)
  const height = displayNumber(
    values.heightMeters,
    imperial ? inchesInMeters : 0.01,
  )
  return {
    values:
      values.ftpStatus === 'unknown'
        ? { ...values, ftpStatus: 'estimated' }
        : values,
    weight,
    height,
    ftp: values.ftpWatts === null ? '' : String(values.ftpWatts),
    birthYear:
      values.birthYear === null || values.birthYear === undefined
        ? ''
        : String(values.birthYear),
    originalWeight: weight,
    originalHeight: height,
  }
}

// Reusing the unedited canonical value avoids rounding stored measurements for display.
function measurement(
  text: string,
  original: string,
  canonical: number | null,
  factor: number,
): number | null {
  if (text === original) return canonical
  if (text.trim() === '') return null
  return Number(text) * factor
}

export function draftValues(draft: ProfileDraft): ProfileValues {
  const imperial = draft.values.unitSystem === 'imperial'
  return {
    ...draft.values,
    firstName: draft.values.firstName.trim(),
    lastName: draft.values.lastName.trim(),
    displayName: draft.values.displayName.trim(),
    weightKg: measurement(
      draft.weight,
      draft.originalWeight,
      draft.values.weightKg,
      imperial ? poundsInKg : 1,
    ),
    heightMeters: measurement(
      draft.height,
      draft.originalHeight,
      draft.values.heightMeters,
      imperial ? inchesInMeters : 0.01,
    ),
    sex: draft.values.sex ?? null,
    birthYear: draft.birthYear.trim() === '' ? null : Number(draft.birthYear),
    ftpWatts:
      draft.values.ftpStatus === 'unknown' || draft.ftp.trim() === ''
        ? null
        : Number(draft.ftp),
  }
}

export function validateDraft(
  draft: ProfileDraft,
  requireFtp: boolean,
  savedFtpWatts: number | null,
): string | null {
  const values = draftValues(draft)
  if (!values.countryCode) return 'Choose your country.'
  for (const name of [values.firstName, values.lastName]) {
    if (
      !name ||
      name.length > 80 ||
      Array.from(name).some(
        (c) =>
          c.charCodeAt(0) < 32 ||
          (c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159),
      )
    )
      return 'Enter your first and last names, each up to 80 characters without control characters.'
  }
  if (
    values.displayName.length > 80 ||
    Array.from(values.displayName).some(
      (c) =>
        c.charCodeAt(0) < 32 ||
        (c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159),
    )
  )
    return 'Use a display name of at most 80 characters without control characters.'
  try {
    if (
      !values.locale ||
      values.locale.length > 80 ||
      !Intl.getCanonicalLocales(values.locale).length
    )
      return 'Enter a language tag such as en-GB or sv-SE.'
  } catch {
    return 'Enter a language tag such as en-GB or sv-SE.'
  }
  try {
    if (values.timeZone !== 'UTC' && !values.timeZone.includes('/'))
      return 'Choose an IANA time zone or UTC.'
    new Intl.DateTimeFormat('en', { timeZone: values.timeZone }).format()
  } catch {
    return 'Choose an IANA time zone or UTC.'
  }
  if (
    values.ftpWatts !== null &&
    values.ftpWatts < 10 &&
    values.ftpWatts !== savedFtpWatts
  )
    return 'FTP must be at least 10 W.'
  for (const [value, max, label] of [
    [values.weightKg, 1000, 'Weight'],
    [values.heightMeters, 3, 'Height'],
    [values.ftpWatts, 3000, 'FTP'],
  ] as const) {
    if (
      value !== null &&
      (!Number.isFinite(value) || value <= 0 || value > max)
    )
      return `${label} must be a positive number within the supported range.`
  }
  const birthYear = values.birthYear ?? null
  if (
    birthYear !== null &&
    (!Number.isInteger(birthYear) ||
      birthYear < earliestBirthYear ||
      birthYear > new Date().getFullYear())
  )
    return `Enter a birth year from ${earliestBirthYear} to this year, or leave it empty.`
  if (requireFtp && values.ftpWatts === null) return 'Enter your FTP in watts.'
  return null
}

export function switchUnits(
  draft: ProfileDraft,
  unitSystem: ProfileValues['unitSystem'],
): ProfileDraft {
  // Unit changes format the draft; unchanged canonical measurements stay exact.
  return createDraft({ ...draftValues(draft), unitSystem })
}

export function browserDefaults(values: ProfileValues): ProfileValues {
  let locale = 'en'
  let timeZone = 'UTC'
  try {
    locale = Intl.getCanonicalLocales(navigator.language)[0] ?? 'en'
  } catch {
    /* use safe default */
  }
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    /* use safe default */
  }
  return { ...values, locale, timeZone }
}

export function timeZones(): string[] {
  try {
    return ['UTC', ...Intl.supportedValuesOf('timeZone')]
  } catch {
    return ['UTC']
  }
}

export function formatSavedTime(
  timestamp: string,
  values: ProfileValues,
): string {
  try {
    return new Intl.DateTimeFormat(values.locale, {
      timeZone: values.timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(timestamp))
  } catch {
    return timestamp
  }
}

export function riderName(values: ProfileValues): string {
  return (
    values.displayName.trim() ||
    [values.firstName.trim(), values.lastName.trim()].filter(Boolean).join(' ')
  )
}
