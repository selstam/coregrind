import { useId, type CSSProperties } from 'react'
import {
  defaultThemeSelection,
  themeFamilies,
  themeFamilyIds,
} from '../../app/theme/themes'
import { useTheme } from '../../hooks/useTheme'
import {
  earliestBirthYear,
  measurementInputLimits,
  switchUnits,
  timeZones,
  type ProfileDraft,
} from './profileDraft'
import type { ProfileValues, CountryOption } from '../../api/profile'
import { isActivityVisibility } from '../training/activityVisibility'
import {
  defaultWorkoutMessageSize,
  isWorkoutMessageSize,
  workoutMessageSizeLabels,
  workoutMessageSizes,
} from '../training/workoutMessageSize'
import {
  defaultWorkoutMetricSize,
  isWorkoutMetricSize,
  workoutMetricSizeLabels,
  workoutMetricSizes,
} from '../training/workoutMetricSize'
import {
  defaultErgOffsetSeconds,
  ergOffsetLabels,
  ergOffsetSeconds,
  isErgOffsetSeconds,
} from '../training/ergOffset'
import { InfoTip } from '../../components/InfoTip'
import { Button } from '../../components/Button'

const zones = timeZones()
export const stepDescriptions = [
  'Tell us your name and which country you come from.',
  'Every field here is optional. You can add or change them later.',
  'Enter your FTP in watts. An estimate is fine.',
  'This is a preference, not a connection. No device or Bluetooth permission is needed.',
  'Choose your colors. System appearance follows your device’s light or dark setting.',
] as const

export function ProfileFields({
  step,
  draft,
  change,
  countries,
  inSettings = false,
}: {
  step:
    | number
    | 'personal'
    | 'localization'
    | 'workout'
    | 'visibility'
    | 'bluetoothDebug'
  draft: ProfileDraft
  change: (draft: ProfileDraft) => void
  countries: CountryOption[]
  inSettings?: boolean
}) {
  const id = useId()
  const theme = useTheme()
  const values = draft.values
  const value = <K extends keyof ProfileValues>(
    key: K,
    next: ProfileValues[K],
  ) => change({ ...draft, values: { ...values, [key]: next } })
  const imperial = values.unitSystem === 'imperial'
  const limits = measurementInputLimits(values.unitSystem)
  const visibility = (
    <div>
      <span className="visibility-label">
        <label htmlFor={`${id}-visibility`}>Account visibility</label>
        <InfoTip label="account visibility">
          Public — Anyone signed in can see you and your information.
          <br />
          Friends only — Only your friends can see.
          <br />
          Private — Only you can see.
        </InfoTip>
      </span>
      <select
        id={`${id}-visibility`}
        value={values.accountVisibility ?? 'public'}
        onChange={(event) => {
          const next = event.target.value
          if (isActivityVisibility(next)) value('accountVisibility', next)
        }}
      >
        <option value="public">Public</option>
        <option value="friends">Friends only</option>
        <option value="private">Private</option>
      </select>
    </div>
  )
  if (step === 'visibility')
    return <div className="profile-fields">{visibility}</div>
  if (step === 'bluetoothDebug')
    return (
      <>
        <label className="training-setting">
          <input
            type="checkbox"
            checked={values.bluetoothDebugEnabled === true}
            aria-describedby={`${id}-bluetooth-debug`}
            onChange={(event) =>
              value('bluetoothDebugEnabled', event.target.checked)
            }
          />
          Enable Bluetooth debugging
        </label>
        <p id={`${id}-bluetooth-debug`} className="field-description">
          Automatically save Bluetooth commands and trainer readings with your
          workouts. Raw trainer packets may include heart rate. Data collected
          offline uploads when you reconnect.
        </p>
      </>
    )
  if (step === 'workout')
    return (
      <>
        {(
          [
            ['ergForTargets', 'Enable ERG by default for targeted workouts'],
            ['autoPause', 'Auto-pause when I stop pedaling'],
            ['showCheerAnimation', 'Show cheer animation'],
            ['intervalChangeSounds', 'Play sounds at interval changes'],
          ] as const
        ).map(([field, label]) => (
          <label key={field} className="training-setting">
            <input
              type="checkbox"
              checked={values[field] ?? false}
              onChange={(event) => value(field, event.target.checked)}
            />
            {label}
          </label>
        ))}
        <div className="profile-fields">
          <div>
            <label htmlFor={`${id}-message-size`}>Workout message size</label>
            <select
              id={`${id}-message-size`}
              aria-describedby={`${id}-message-size-help`}
              value={values.workoutMessageSize ?? defaultWorkoutMessageSize}
              onChange={(event) => {
                const next = event.target.value
                if (isWorkoutMessageSize(next))
                  value('workoutMessageSize', next)
              }}
            >
              {workoutMessageSizes.map((size) => (
                <option key={size} value={size}>
                  {workoutMessageSizeLabels[size]}
                </option>
              ))}
            </select>
            <p id={`${id}-message-size-help`} className="field-description">
              Text size for messages shown during workouts. Long messages wrap
              to fit the screen.
            </p>
          </div>
          <div>
            <label htmlFor={`${id}-metric-size`}>Workout number size</label>
            <select
              id={`${id}-metric-size`}
              aria-describedby={`${id}-metric-size-help`}
              value={values.workoutMetricSize ?? defaultWorkoutMetricSize}
              onChange={(event) => {
                const next = event.target.value
                if (isWorkoutMetricSize(next)) value('workoutMetricSize', next)
              }}
            >
              {workoutMetricSizes.map((size) => (
                <option key={size} value={size}>
                  {workoutMetricSizeLabels[size]}
                </option>
              ))}
            </select>
            <p id={`${id}-metric-size-help`} className="field-description">
              Size of the live numbers, such as power and heart rate, while you
              ride. You can also change it in the ride settings during a session.
            </p>
          </div>
          <div>
            <label htmlFor={`${id}-erg-offset`}>ERG timing offset</label>
            <select
              id={`${id}-erg-offset`}
              aria-describedby={`${id}-erg-offset-help`}
              value={values.ergOffsetSeconds ?? defaultErgOffsetSeconds}
              onChange={(event) => {
                const next = Number(event.target.value)
                if (isErgOffsetSeconds(next)) value('ergOffsetSeconds', next)
              }}
            >
              {ergOffsetSeconds.map((offset) => (
                <option key={offset} value={offset}>
                  {ergOffsetLabels[offset]}
                </option>
              ))}
            </select>
            <p id={`${id}-erg-offset-help`} className="field-description">
              Sends ERG changes in a workout earlier, for trainers that are slow
              to reach a new target. Applies from the next workout you start.
            </p>
          </div>
        </div>
      </>
    )
  if (step === 0 || step === 'personal' || step === 'localization')
    return (
      <div className="profile-fields">
        {step !== 'localization' && (
          <>
            <div className="profile-field-pair">
              <div>
                <label htmlFor={`${id}-first-name`}>First name</label>
                <input
                  id={`${id}-first-name`}
                  required
                  autoComplete="given-name"
                  maxLength={80}
                  value={values.firstName}
                  onChange={(event) => value('firstName', event.target.value)}
                />
              </div>
              <div>
                <label htmlFor={`${id}-last-name`}>Last name</label>
                <input
                  id={`${id}-last-name`}
                  required
                  autoComplete="family-name"
                  maxLength={80}
                  value={values.lastName}
                  onChange={(event) => value('lastName', event.target.value)}
                />
              </div>
            </div>
            <div className="profile-field-pair profile-field-pair--identity">
              <div>
                <label htmlFor={`${id}-name`}>
                  Display name <span>(optional)</span>
                </label>
                <input
                  id={`${id}-name`}
                  autoComplete="nickname"
                  maxLength={80}
                  value={values.displayName}
                  onChange={(event) => value('displayName', event.target.value)}
                  aria-describedby={`${id}-name-help`}
                />
                <p className="field-description" id={`${id}-name-help`}>
                  Leave blank to use your first and last name.
                </p>
              </div>
              <div>
                <label htmlFor={`${id}-country`}>Country</label>
                <select
                  id={`${id}-country`}
                  required
                  value={values.countryCode ?? ''}
                  onChange={(event) =>
                    value('countryCode', event.target.value || null)
                  }
                >
                  <option value="" disabled>
                    Select your country
                  </option>
                  {countries.map((country) => (
                    <option key={country.code} value={country.code}>
                      {country.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </>
        )}
        {step !== 'personal' && (
          <>
            <label htmlFor={`${id}-zone`}>Time zone</label>
            <select
              id={`${id}-zone`}
              required
              aria-describedby={`${id}-zone-help`}
              value={values.timeZone}
              onChange={(event) => value('timeZone', event.target.value)}
            >
              {!zones.includes(values.timeZone) && (
                <option value={values.timeZone}>
                  {values.timeZone.replaceAll('_', ' ')}
                </option>
              )}
              {zones.map((zone) => (
                <option value={zone} key={zone}>
                  {zone.replaceAll('_', ' ').replaceAll('/', ' / ')}
                </option>
              ))}
            </select>
            <p className="field-description" id={`${id}-zone-help`}>
              Suggested from your device. Choose a different zone if needed.
            </p>
            <label htmlFor={`${id}-units`}>Units</label>
            <select
              id={`${id}-units`}
              value={values.unitSystem}
              onChange={(event) =>
                change(
                  switchUnits(
                    draft,
                    event.target.value as ProfileValues['unitSystem'],
                  ),
                )
              }
            >
              <option value="metric">Metric · kg, cm, km</option>
              <option value="imperial">Imperial · lb, in, mi</option>
            </select>
            {step === 0 && visibility}
          </>
        )}
      </div>
    )
  if (step === 1)
    return (
      <div className="profile-fields">
        <div className="profile-field-pair profile-field-pair--metrics">
          <div>
            <label htmlFor={`${id}-weight`}>
              Weight ({imperial ? 'lb' : 'kg'}) <span>(optional)</span>
            </label>
            <input
              id={`${id}-weight`}
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              max={limits.weight}
              value={draft.weight}
              onChange={(event) =>
                change({ ...draft, weight: event.target.value })
              }
            />
          </div>
          <div>
            <label htmlFor={`${id}-height`}>
              Height ({imperial ? 'in' : 'cm'}) <span>(optional)</span>
            </label>
            <input
              id={`${id}-height`}
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              max={limits.height}
              value={draft.height}
              onChange={(event) =>
                change({ ...draft, height: event.target.value })
              }
            />
          </div>
        </div>
        <div className="profile-field-pair profile-field-pair--metrics">
          <div>
            <label htmlFor={`${id}-sex`}>
              Sex <span>(optional)</span>
            </label>
            <select
              id={`${id}-sex`}
              value={values.sex ?? ''}
              onChange={(event) =>
                value(
                  'sex',
                  event.target.value === 'male' ||
                    event.target.value === 'female'
                    ? event.target.value
                    : null,
                )
              }
            >
              <option value="">Not set</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-birth-year`}>
              Birth year <span>(optional)</span>
            </label>
            <input
              id={`${id}-birth-year`}
              type="number"
              inputMode="numeric"
              step="1"
              min={earliestBirthYear}
              max={new Date().getFullYear()}
              value={draft.birthYear}
              onChange={(event) =>
                change({ ...draft, birthYear: event.target.value })
              }
            />
          </div>
        </div>
      </div>
    )
  if (step === 2)
    return (
      <div className="profile-fields">
        <div className="profile-field-pair profile-field-pair--metrics">
          <div>
            <label htmlFor={`${id}-ftp-status`}>
              {inSettings ? 'FTP status' : 'Functional threshold power (FTP)'}
            </label>
            <select
              id={`${id}-ftp-status`}
              value={values.ftpStatus}
              onChange={(event) =>
                change({
                  ...draft,
                  values: {
                    ...values,
                    ftpStatus: event.target.value as ProfileValues['ftpStatus'],
                  },
                })
              }
            >
              <option value="estimated">Estimated</option>
              <option value="known">Known / tested</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-ftp`}>FTP (W)</label>
            <input
              id={`${id}-ftp`}
              type="number"
              inputMode="decimal"
              required
              max="3000"
              step="any"
              value={draft.ftp}
              onChange={(event) =>
                change({ ...draft, ftp: event.target.value })
              }
            />
          </div>
        </div>
        <p className="field-description">
          CoreGrind uses your FTP to calculate workout targets in watts.
        </p>
      </div>
    )
  if (step === 3)
    return (
      <div className="profile-fields">
        <label htmlFor={`${id}-equipment`}>How do you plan to train?</label>
        <select
          id={`${id}-equipment`}
          value={values.equipmentIntent}
          onChange={(event) =>
            value(
              'equipmentIntent',
              event.target.value as ProfileValues['equipmentIntent'],
            )
          }
        >
          <option value="later">Decide later</option>
          <option value="none">Without connected equipment</option>
          <option value="sensors">Passive sensors / manual training</option>
          <option value="trainer">Smart trainer</option>
        </select>
        <p className="field-description">
          This does not connect a device or claim hardware support. Every option
          lets you complete setup.
        </p>
      </div>
    )
  return (
    <div>
      <fieldset className="theme-fieldset">
        <legend>Color family</legend>
        <div className="theme-choices">
          {themeFamilyIds.map((familyId) => {
            const family = themeFamilies[familyId]
            const tokens = family.variants[theme.mode]
            return (
              <label
                className="theme-choice"
                key={familyId}
                style={
                  {
                    '--preview-background': tokens['surface-background'],
                    '--preview-panel': tokens['surface-panel'],
                    '--preview-primary': tokens['color-primary'],
                    '--preview-text': tokens['text-primary'],
                  } as CSSProperties
                }
              >
                <input
                  type="radio"
                  name={`${id}-family`}
                  value={familyId}
                  checked={values.themeFamily === familyId}
                  onChange={() => value('themeFamily', familyId)}
                />
                <span className="theme-choice__preview" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="theme-choice__name">{family.name}</span>
                <span className="theme-choice__description">
                  {family.description}
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
      <fieldset className="theme-fieldset">
        <legend>Appearance</legend>
        <div className="mode-choices">
          {(['system', 'light', 'dark'] as const).map((appearance) => (
            <label className="mode-choice" key={appearance}>
              <input
                type="radio"
                name={`${id}-appearance`}
                checked={values.themeAppearance === appearance}
                onChange={() => value('themeAppearance', appearance)}
              />
              <span>
                {appearance === 'system'
                  ? 'Use system'
                  : appearance === 'light'
                    ? 'Light'
                    : 'Dark'}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Button
        variant="secondary"
        type="button"
        onClick={() =>
          change({
            ...draft,
            values: {
              ...values,
              themeFamily: defaultThemeSelection.family,
              themeAppearance: defaultThemeSelection.appearance,
            },
          })
        }
      >
        Restore appearance defaults
      </Button>
    </div>
  )
}
