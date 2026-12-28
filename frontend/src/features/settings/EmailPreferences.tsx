import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '../account/SessionProvider'
import {
  emailPreferencesKey,
  fetchEmailPreferences,
  isUnauthorized,
  saveEmailPreference,
} from '../../api/emailPreferences'
import type { EmailPreferenceCategory } from '../../api/emailPreferences'
import {
  emailPreferenceCategories,
  emailPreferenceCopy as copy,
} from './emailPreferenceCopy'

export function EmailPreferences() {
  const { session, update } = useSession()
  const client = useQueryClient()
  const preferences = useQuery({
    queryKey: emailPreferencesKey,
    queryFn: fetchEmailPreferences,
    retry: false,
    staleTime: Infinity,
  })
  const save = useMutation({
    mutationFn: ({ category, enabled }: {
      category: Exclude<EmailPreferenceCategory, 'accountSecurity'>
      enabled: boolean
    }) => saveEmailPreference(session!.id, category, enabled),
    retry: false,
    onSuccess: ({ category, enabled }) => {
      client.setQueryData(emailPreferencesKey, (current: Record<string, boolean> | undefined) =>
        current ? { ...current, [category]: enabled } : current,
      )
    },
    onError: (error) => {
      if (isUnauthorized(error)) void update(null)
    },
  })

  if (preferences.isPending)
    return <EmailPreferencesLoadState loading />
  if (preferences.error || !preferences.data)
    return <EmailPreferencesLoadState onRetry={() => void preferences.refetch()} />

  return (
    <section className="profile-card email-preferences" aria-label="Email preferences">
      <EmailPreferenceSwitches
        preferences={preferences.data}
        saving={save.isPending}
        onChange={(category, enabled) => save.mutate({ category, enabled })}
      />
      {save.error && <p role="alert">{save.error.message || copy.saveError}</p>}
    </section>
  )
}

export function EmailPreferencesLoadState({
  loading = false,
  onRetry,
}: {
  loading?: boolean
  onRetry?: () => void
}) {
  if (loading) return <p className="field-description">{copy.loading}</p>
  return (
    <div className="profile-card" role="group" aria-label="Email preferences">
      <p role="alert">{copy.loadError}</p>
      <button className="secondary-button" type="button" onClick={onRetry}>
        {copy.retry}
      </button>
    </div>
  )
}

export function EmailPreferenceSwitches({
  preferences,
  saving = false,
  onChange,
}: {
  preferences: Record<EmailPreferenceCategory, boolean>
  saving?: boolean
  onChange: (
    category: Exclude<EmailPreferenceCategory, 'accountSecurity'>,
    enabled: boolean,
  ) => void
}) {
  return (
    <>
      {emailPreferenceCategories.map(({ category, name, description, locked }) => {
        const enabled = locked || preferences[category]
        const descriptionId = `email-preference-${category}-description`
        return (
          <div className="email-preference" key={category} aria-busy={saving}>
            <div className="email-preference__copy">
              <label className="email-preference__label" htmlFor={`email-preference-${category}`}>
                {name}
              </label>
              <p id={descriptionId}>{description}</p>
            </div>
            <div className="email-preference__control">
              <input
                id={`email-preference-${category}`}
                className="email-preference__switch"
                type="checkbox"
                role="switch"
                checked={enabled}
                disabled={locked}
                aria-disabled={!locked && saving ? true : undefined}
                aria-describedby={descriptionId}
                onChange={() => {
                  if (locked || saving) return
                  onChange(category as Exclude<EmailPreferenceCategory, 'accountSecurity'>, !enabled)
                }}
              />
              <span className="email-preference__state">{enabled ? copy.on : copy.off}</span>
            </div>
          </div>
        )
      })}
    </>
  )
}
