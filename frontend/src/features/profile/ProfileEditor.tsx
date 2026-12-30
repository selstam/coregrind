import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AccountError } from '../../api/account'
import { saveProfile, type Profile } from '../../api/profile'
import { themeStore } from '../../app/theme/bootstrap'
import { useSaveAccountAvatar } from '../account/useAccountAvatar'
import { useSession } from '../account/SessionProvider'
import { useProfile } from './ProfileProvider'
import {
  browserDefaults,
  createDraft,
  draftValues,
  formatSavedTime,
  profileSections,
  riderName,
  setupSteps,
  validateDraft,
} from './profileDraft'
import { ProfileFields, stepDescriptions } from './ProfileFields'
import { AvatarEditor, AvatarSettings } from './AvatarSettings'
import type { AvatarCrop } from './avatarCrop'
import type { SettingsSectionSlug } from '../settings/sections'
import { withWorkoutDefaults } from '../training/workoutPreferenceDefaults'
import { Button, ButtonLink } from '../../components/Button'
import { Dialog } from '../../components/Dialog'

const fitnessStep = 2
const photoStep = setupSteps.length - 1

const settingsFields: Partial<
  Record<
    SettingsSectionSlug,
    {
      field:
        | number
        | 'personal'
        | 'localization'
        | 'workout'
        | 'visibility'
        | 'bluetoothDebug'
      label: string
      description?: string
    }[]
  >
> = {
  profile: [
    { field: 'personal', label: 'Profile' },
    { field: 1, label: 'Measurements' },
    { field: 2, label: 'Threshold power (FTP)' },
  ],
  units: [{ field: 'localization', label: 'Regional preferences' }],
  devices: [
    { field: 3, label: profileSections[3], description: stepDescriptions[3] },
    { field: 'bluetoothDebug', label: 'Bluetooth diagnostics' },
  ],
  appearance: [{ field: 4, label: 'Theme', description: stepDescriptions[4] }],
  workout: [{ field: 'workout', label: 'Workout defaults' }],
  account: [{ field: 'visibility', label: 'Privacy' }],
}

export function ProfileEditor({
  settingsSection,
  onboarding = false,
}: {
  onboarding?: boolean
  settingsSection?: SettingsSectionSlug
}) {
  const { profile, countries, accept, reload } = useProfile()
  const { session, update } = useSession()
  const ownerId = session!.id
  const [base, setBase] = useState(profile)
  const [draft, setDraft] = useState(() =>
    createDraft(
      withWorkoutDefaults(
        !profile.completedAtUtc
          ? browserDefaults(profile.values)
          : profile.values,
        ownerId,
      ),
    ),
  )
  const firstStep =
    profile.completedAtUtc &&
    profile.values.ftpWatts === null &&
    profile.values.firstName &&
    profile.values.lastName &&
    profile.values.countryCode
      ? fitnessStep
      : 0
  const [step, setStep] = useState(firstStep)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [reloading, setReloading] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [photo, setPhoto] = useState<AvatarCrop>()
  const [completedProfile, setCompletedProfile] = useState<Profile>()
  const avatarSave = useSaveAccountAvatar()
  const heading = useRef<HTMLHeadingElement>(null)
  const errorMessage = useRef<HTMLParagraphElement>(null)
  const photoErrorMessage = useRef<HTMLParagraphElement>(null)
  const previousStep = useRef(step)
  useEffect(() => {
    themeStore.setSelection({
      family: draft.values.themeFamily,
      appearance: draft.values.themeAppearance,
    })
  }, [draft.values.themeFamily, draft.values.themeAppearance])
  useEffect(() => {
    if (onboarding && previousStep.current !== step) heading.current?.focus()
    previousStep.current = step
  }, [step, onboarding])
  useEffect(() => {
    if (!onboarding) return
    const onPageRestore = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      // History restoration can retain a JavaScript heap without reloading.
      setBase(profile)
      setDraft(
        createDraft(
          withWorkoutDefaults(
            !profile.completedAtUtc
              ? browserDefaults(profile.values)
              : profile.values,
            ownerId,
          ),
        ),
      )
      setStep(firstStep)
      setPhoto(undefined)
      setCompletedProfile(undefined)
      setError(null)
      setNotice('')
    }
    window.addEventListener('pageshow', onPageRestore)
    return () => window.removeEventListener('pageshow', onPageRestore)
  }, [onboarding, ownerId, profile, firstStep])
  const reset = (saved: Profile) => {
    setBase(saved)
    setDraft(createDraft(withWorkoutDefaults(saved.values, ownerId)))
    setStep(0)
    setError(null)
    themeStore.setSelection({
      family: saved.values.themeFamily,
      appearance: saved.values.themeAppearance,
    })
  }
  const finish = (saved: Profile) => {
    reset(saved)
    accept(saved)
    setNotice('Your profile and preferences are saved.')
  }
  const uploadSetupPhoto = async (saved: Profile, crop: AvatarCrop) => {
    try {
      await avatarSave.mutateAsync(crop.pixels)
    } catch {
      // The completed profile remains available while the rider retries or skips.
      return
    }
    finish(saved)
  }
  const save = useMutation({
    retry: false,
    mutationFn: () => saveProfile(ownerId, base, draftValues(draft), onboarding),
    onSuccess: async (saved) => {
      if (onboarding && photo) {
        setCompletedProfile(saved)
        await uploadSetupPhoto(saved, photo)
      } else {
        finish(saved)
      }
    },
    onError: async (failure) => {
      if (failure instanceof AccountError && failure.status === 401)
        await update(null)
    },
  })
  useEffect(() => {
    if (!onboarding && (error || save.error)) errorMessage.current?.focus()
  }, [error, onboarding, save.error])
  useEffect(() => {
    if (avatarSave.error) photoErrorMessage.current?.focus()
  }, [avatarSave.error])
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (completedProfile) return
    const validation = validateDraft(
      draft,
      !onboarding || step >= fitnessStep,
      base.values.ftpWatts,
    )
    setError(validation)
    setNotice('')
    if (validation) return
    if (onboarding && step < photoStep) setStep(step + 1)
    else save.mutate()
  }
  const loadSaved = async () => {
    setConfirmReload(false)
    setReloading(true)
    setError(null)
    try {
      reset(await reload())
      save.reset()
      setNotice('Saved profile reloaded.')
    } catch (failure) {
      if (failure instanceof AccountError && failure.status === 401)
        await update(null)
      else
        setError(
          failure instanceof Error
            ? failure.message
            : 'Could not reload your profile.',
        )
    } finally {
      setReloading(false)
    }
  }
  const busy = save.isPending || avatarSave.isPending || reloading
  const sections = onboarding
    ? [
        {
          field: step === photoStep ? ('photo' as const) : step,
          label: setupSteps[step],
          description:
            step === photoStep
              ? 'Optional. Save your crop here, then select Finish setup to upload it.'
              : stepDescriptions[step],
        },
      ]
    : settingsSection
      ? (settingsFields[settingsSection] ?? [])
      : []

  if (!sections.length) return null

  const personal = settingsSection === 'profile'
  const values = draftValues(draft)
  const savedValues = withWorkoutDefaults(base.values, ownerId)
  const dirty =
    !onboarding &&
    (Object.keys(values) as (keyof typeof values)[]).some(
      (key) => values[key] !== savedValues[key],
    )
  const lastSaved = profile.updatedAtUtc && (
    <p className="field-description">
      Last saved:{' '}
      <time dateTime={profile.updatedAtUtc}>
        {formatSavedTime(profile.updatedAtUtc, profile.values)}
      </time>
    </p>
  )

  return (
    <section
      className={personal ? 'settings-profile' : 'profile-card'}
      aria-labelledby={onboarding ? 'profile-heading' : 'settings-page-heading'}
    >
      {onboarding && (
        <div className="profile-card__heading">
          <div>
            <p className="eyebrow">WELCOME TO COREGRIND</p>
            <h2 id="profile-heading">Make yourself at home.</h2>
            <p>
              A short setup. Add your name and choose a few preferences;
              measurements are optional.
            </p>
          </div>
          <span className="appearance-card__badge">
            Step {step + 1} of {setupSteps.length}
          </span>
        </div>
      )}
      {onboarding && (
        <ol className="setup-progress" aria-label="Setup progress">
          {setupSteps.map((label, index) => (
            <li key={label} aria-current={index === step ? 'step' : undefined}>
              <span aria-hidden="true">{index + 1}</span>
              {label}
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={submit} aria-busy={busy}>
        <fieldset
          className="profile-form-body"
          disabled={busy || Boolean(completedProfile)}
        >
          {sections.map(({ field, label, description }) => {
            const Heading = onboarding ? 'h3' : 'h2'
            const headingId = onboarding
              ? `setup-step-${field}`
              : `profile-section-${field}`
            return (
              <section
                className={personal ? 'profile-card' : 'profile-section'}
                key={field}
                aria-labelledby={headingId}
              >
                <Heading
                  id={headingId}
                  ref={onboarding ? heading : undefined}
                  tabIndex={onboarding ? -1 : undefined}
                >
                  {label}
                </Heading>
                {field === 'personal' && <AvatarSettings />}
                {description && !completedProfile && (
                  <p className="profile-section__description">{description}</p>
                )}
                {field === 'photo' ? (
                  <AvatarEditor
                    name={riderName(values)}
                    imagePath={photo?.preview}
                    onSave={(crop) => {
                      setPhoto(crop)
                      return 'Photo ready to upload.'
                    }}
                    onRemove={() => {
                      setPhoto(undefined)
                      return 'Photo removed from setup.'
                    }}
                  />
                ) : (
                  <ProfileFields
                    step={field}
                    draft={draft}
                    countries={countries}
                    inSettings={!onboarding}
                    change={(next) => {
                      setDraft(next)
                      setNotice('')
                      setError(null)
                    }}
                  />
                )}
                {personal && field === 1 && (
                  <Link className="settings-units-link" to="/settings/units">
                    Change units
                  </Link>
                )}
                {field === 3 && (
                  <ButtonLink
                    variant="secondary"
                    className="settings-devices-link"
                    to="/devices"
                  >
                    Manage devices
                  </ButtonLink>
                )}
              </section>
            )
          })}
        </fieldset>
        {(error || save.error) && (
          <p
            className="profile-error"
            role="alert"
            ref={errorMessage}
            tabIndex={-1}
          >
            {error ?? save.error?.message}
          </p>
        )}
        {notice && (
          <p className="profile-notice" role="status">
            {notice}
          </p>
        )}
        {completedProfile && photo ? (
          <>
            {avatarSave.error && (
              <p
                className="profile-error"
                role="alert"
                ref={photoErrorMessage}
                tabIndex={-1}
              >
                Your profile was saved. The photo could not be uploaded.{' '}
                {avatarSave.error.message}
              </p>
            )}
            <div className="button-row profile-save">
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => finish(completedProfile)}
              >
                Continue without photo
              </Button>
              <Button
                variant="primary"
                type="button"
                disabled={busy}
                onClick={() => void uploadSetupPhoto(completedProfile, photo)}
              >
                {busy ? 'Uploading…' : 'Retry photo upload'}
              </Button>
            </div>
          </>
        ) : onboarding ? (
          <div className="button-row profile-save">
            {step > 0 && (
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setStep(step - 1)
                  setError(null)
                }}
              >
                Back
              </Button>
            )}
            <Button
              variant="primary"
              type="submit"
              disabled={busy}
            >
              {save.isPending
                ? 'Saving…'
                : step === photoStep
                  ? 'Finish setup'
                  : 'Continue'}
            </Button>
          </div>
        ) : (
          <div className="settings-save" data-dirty={dirty}>
            {(dirty || lastSaved) && (
              <div className="settings-save__status">
                {dirty && <strong>Unsaved changes</strong>}
                {lastSaved}
              </div>
            )}
            <div className="button-row settings-save__actions">
              {settingsSection !== 'account' && (
                <Button
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    reset(profile)
                    save.reset()
                    setNotice('Unsaved edits discarded.')
                  }}
                >
                  Discard edits
                </Button>
              )}
              <Button variant="primary" type="submit" disabled={busy}>
                {save.isPending ? 'Saving…' : 'Save preferences'}
              </Button>
            </div>
          </div>
        )}
        {save.error && (
          <Button
            variant="secondary"
            type="button"
            disabled={busy}
            onClick={() => setConfirmReload(true)}
          >
            Reload saved profile
          </Button>
        )}
        {onboarding && !completedProfile && (
          <p className="field-description">
            Only Finish setup saves your details. Leave optional fields blank to
            skip them. Leaving or reloading before finishing starts setup over.
          </p>
        )}
      </form>
      {confirmReload && (
        <Dialog
          title="Reload saved profile?"
          size="small"
          onClose={() => setConfirmReload(false)}
        >
          <p>Unsaved edits in this form will be discarded.</p>
          <div className="button-row">
            <Button variant="secondary" onClick={() => setConfirmReload(false)}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => void loadSaved()}>
              Reload saved profile
            </Button>
          </div>
        </Dialog>
      )}
      {onboarding && lastSaved}
    </section>
  )
}
