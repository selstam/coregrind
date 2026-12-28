export const defaultSettingsPath = '/settings/profile'

export const settingsSections = [
  { slug: 'profile', title: 'Personal profile' },
  { slug: 'units', title: 'Units & localization' },
  { slug: 'devices', title: 'Devices & sensors' },
  { slug: 'appearance', title: 'Appearance' },
  { slug: 'account', title: 'Account' },
  { slug: 'email', title: 'Email preferences' },
  {
    slug: 'sound',
    title: 'Sound',
    status:
      'Sound preferences are planned. Audio prompt and volume controls will appear here when available.',
  },
  {
    slug: 'workout',
    title: 'Workout preferences',
  },
  {
    slug: 'integrations',
    title: 'Integrations',
    status: 'Intervals.icu integration is planned.',
  },
] as const

export type SettingsSectionSlug = (typeof settingsSections)[number]['slug']

export function findSettingsSection(slug: string | undefined) {
  const normalized = slug?.toLowerCase()
  return settingsSections.find((section) => section.slug === normalized)
}

export function isSettingsPath(pathname: string) {
  const match = /^\/settings(?:\/([^/]+))?\/?$/i.exec(pathname)
  return Boolean(match && (!match[1] || findSettingsSection(match[1])))
}
