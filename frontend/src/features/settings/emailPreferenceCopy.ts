import type { EmailPreferenceCategory } from '../../api/emailPreferences'

export const emailPreferenceCategories: {
  category: EmailPreferenceCategory
  name: string
  description: string
  locked: boolean
}[] = [
  {
    category: 'accountSecurity',
    name: 'Account & security',
    description:
      'Email verification, password reset and other account and security information.',
    locked: true,
  },
  {
    category: 'trainingMilestones',
    name: 'Training milestones',
    description:
      'Celebrate achievements, FTP improvements and personal records.',
    locked: false,
  },
  {
    category: 'trainingReminders',
    name: 'Training reminders',
    description: 'Receive friendly reminders to get started or return to training.',
    locked: false,
  },
  {
    category: 'coreGrindNews',
    name: 'CoreGrind news',
    description:
      'Stay informed about new features, improvements and project updates.',
    locked: false,
  },
]

export const emailPreferenceCopy = {
  loading: 'Loading saved email preferences…',
  loadError: 'Email preferences could not be loaded.',
  saveError: 'Your email preference was not saved. Try again.',
  retry: 'Try again',
  on: 'On',
  off: 'Off',
} as const
