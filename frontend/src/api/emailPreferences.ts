import { mutateAccount, accountRequest, AccountError } from './account'

export const emailPreferencesKey = ['email-preferences'] as const

export type EmailPreferenceCategory =
  | 'accountSecurity'
  | 'trainingMilestones'
  | 'trainingReminders'
  | 'coreGrindNews'
export type EmailPreferences = Record<EmailPreferenceCategory, boolean>

export async function fetchEmailPreferences(): Promise<EmailPreferences> {
  const response = await accountRequest('email-preferences')
  const values = (await response.json()) as Record<
    EmailPreferenceCategory,
    { enabled: boolean }
  >
  return {
    accountSecurity: values.accountSecurity.enabled,
    trainingMilestones: values.trainingMilestones.enabled,
    trainingReminders: values.trainingReminders.enabled,
    coreGrindNews: values.coreGrindNews.enabled,
  }
}

export async function saveEmailPreference(
  owner: string,
  category: Exclude<EmailPreferenceCategory, 'accountSecurity'>,
  enabled: boolean,
): Promise<{ category: EmailPreferenceCategory; enabled: boolean }> {
  const response = await mutateAccount(
    'email-preferences',
    'POST',
    JSON.stringify({ category, enabled }),
    'application/json',
    { owner },
  )
  const saved = (await response.json()) as {
    category: EmailPreferenceCategory
    enabled: boolean
  }
  return saved
}

export function isUnauthorized(error: unknown) {
  return error instanceof AccountError && error.status === 401
}
