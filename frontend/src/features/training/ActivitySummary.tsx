import { endsInFreeSpin } from '@coregrind/workout-core'
import { ReplayWorkout } from './ReplayWorkout'
import { useState, type ReactNode } from 'react'
import { PageHeader } from '../../components/PageHeader'
import { exportLocalSession, type LocalSessionRecord } from './storage'
import { ActivityFtpCard } from './ActivityFtpCard'
import { ActivityAnalysis } from './ActivityAnalysis'
import { ActivityDestinations } from '../integrations/Integrations'
import { ActivitySyncStatus } from './ActivitySyncStatus'
import { activityFitUrl } from '../../api/activities'
import {
  isActivityVisibility,
  type ActivityVisibility,
} from './activityVisibility'
import { Button, ButtonLink } from '../../components/Button'
import './activityDetails.css'
import { Check, PartyPopper } from 'lucide-react'
import { Icon } from '../../components/Icon'

export const ridesParent = { label: 'Rides', to: '/rides' }

export function ActivitySummary({
  record,
  notice: pageNotice,
  storageError = '',
  saving = false,
  onRetry,
  onSave,
  synced = false,
  unavailable = false,
  history,
  closeAction,
  closeError,
}: {
  record: LocalSessionRecord
  /** Shown below the title, such as the calendar card. */
  notice?: ReactNode
  storageError?: string
  saving?: boolean
  onRetry?: () => Promise<boolean>
  onSave: (record: LocalSessionRecord) => Promise<void>
  synced?: boolean
  unavailable?: boolean
  history?: { locale: string; timeZone: string }
  /** After training only: closes the summary. It also works offline. Shown in the header and at the end. */
  closeAction?: ReactNode
  /** Why closing failed. Shown at both buttons, because the page is too long to see them at the same time. */
  closeError?: string
}) {
  const { locale, timeZone } = history ?? {}
  const started = record.snapshot.startedAtUtc
  const savedVisibility = record.visibility ?? 'private'
  const [visibilityEdit, setVisibilityEdit] = useState<{
    value: ActivityVisibility
    baseline: ActivityVisibility
  } | null>(null)
  const [name, setName] = useState(record.name),
    [notes, setNotes] = useState(record.notes),
    [rpe, setRpe] = useState(record.rpe?.toString() ?? ''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [baseline, setBaseline] = useState({
      name: record.name,
      notes: record.notes,
      rpe: record.rpe,
    })
  const changedElsewhere =
    record.name !== baseline.name ||
    record.notes !== baseline.notes ||
    record.rpe !== baseline.rpe ||
    (visibilityEdit !== null && savedVisibility !== visibilityEdit.baseline)
  const save = async () => {
    setError('')
    setNotice('')
    if (changedElsewhere) {
      setError(
        'Saved details changed while you were editing. Keep your draft or reload the saved details before saving.',
      )
      return
    }
    if (
      !name.trim() ||
      name.trim().length > 160 ||
      notes.length > 8000 ||
      (rpe !== '' &&
        (!Number.isInteger(Number(rpe)) || Number(rpe) < 1 || Number(rpe) > 10))
    ) {
      setError(
        'Use a name up to 160 characters, notes up to 8,000 and an optional effort from 1 to 10.',
      )
      return
    }
    setBusy(true)
    try {
      await onSave({
        ...record,
        name: name.trim(),
        notes,
        rpe: rpe === '' ? null : Number(rpe),
        ...(visibilityEdit && { visibility: visibilityEdit.value }),
      })
      setVisibilityEdit(null)
      setBaseline({
        name: name.trim(),
        notes,
        rpe: rpe === '' ? null : Number(rpe),
      })
      setNotice(
        synced
          ? 'Activity details saved.'
          : 'Activity details saved locally and queued for sync.',
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className="workout-studio activity-details">
      <PageHeader
        title={record.name}
        parent={ridesParent}
        overline={
          history
            ? undefined
            : record.snapshot.workout === null
              ? 'Free ride completed'
              : endsInFreeSpin(record.snapshot)
                ? 'Ramp test saved'
                : record.snapshot.status === 'completed'
                  ? 'Workout completed'
                  : 'Workout ended early'
        }
        subtitle={
          <>
            {(record.cheerCount ?? 0) > 0 && (
              <p>
                <Icon icon={PartyPopper} size="small" />{' '}
                {new Intl.NumberFormat(locale).format(record.cheerCount!)}{' '}
                {record.cheerCount === 1 ? 'cheer' : 'cheers'}
              </p>
            )}
            {started && (
              <p>
                <time dateTime={started}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeZone,
                  }).format(new Date(started))}
                  {' · '}
                  {new Intl.DateTimeFormat(locale, {
                    timeStyle: 'medium',
                    timeZone,
                  }).format(new Date(started))}
                </time>
              </p>
            )}
          </>
        }
        actions={
          <>
            {history && <ReplayWorkout snapshot={record.snapshot} />}
            {synced && !storageError && (
              <ButtonLink variant="secondary" href={activityFitUrl(record.id)} download>
                Download FIT
              </ButtonLink>
            )}
            {!history && (
              <ButtonLink variant="secondary" to="/rides">
                Back to rides
              </ButtonLink>
            )}
            {closeAction}
          </>
        }
      />
      {closeError && (
        <p className="studio-error" role="alert">
          {closeError}
        </p>
      )}
      {pageNotice}
      {storageError ? (
        <div className="studio-error" role="alert">
          <p>{storageError}</p>
          <Button
            variant="secondary"
            onClick={() => {
              void onRetry?.()
            }}
          >
            Retry local save
          </Button>
        </div>
      ) : null}
      {!storageError && (
        <div className="activity-details__sync-bar">
          <div className="activity-details__sync-status" role="status">
            <span className={`activity-details__sync-icon${saving || !synced ? ' activity-details__sync-icon--pending' : ''}`} aria-hidden="true">
              {saving || !synced ? null : <Icon icon={Check} />}
            </span>
            <div>
              <strong>{saving ? 'Saving to CoreGrind' : synced ? 'Saved to CoreGrind' : 'Waiting for sync'}</strong>
              {!synced && !saving && <small>Syncing activity to CoreGrind…</small>}
            </div>
          </div>
          {synced && <ActivityDestinations ownerId={record.ownerId} id={record.id} compact />}
          {!synced && <ActivitySyncStatus ownerId={record.ownerId} id={record.id} compact />}
        </div>
      )}
      {synced && (
        <ActivityFtpCard
          ownerId={record.ownerId}
          id={record.id}
          locale={locale}
        />
      )}
      <ActivityAnalysis record={record} />
      <section className="studio-panel">
        <h2>Edit activity</h2>
        <label className="training-setting">
          Activity name
          <input
            maxLength={160}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="training-setting">
          Notes
          <textarea
            maxLength={8000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <label className="training-setting">
          Perceived effort (optional, 1–10)
          <input
            inputMode="numeric"
            value={rpe}
            onChange={(e) => setRpe(e.target.value)}
          />
        </label>
        {!saving && !storageError && !unavailable && (
          <label className="training-setting">
            Ride visibility
            <select
              value={visibilityEdit?.value ?? savedVisibility}
              onChange={(event) => {
                const value = event.target.value
                if (isActivityVisibility(value)) {
                  setVisibilityEdit(
                    value === savedVisibility
                      ? null
                      : {
                          value,
                          baseline: visibilityEdit?.baseline ?? savedVisibility,
                        },
                  )
                }
              }}
            >
              <option value="public">Public</option>
              <option value="friends">Friends only</option>
              <option value="private">Private</option>
            </select>
          </label>
        )}
        <div className="button-row">
          <Button
            variant="secondary"
            onClick={() => exportLocalSession(record)}
          >
            Export recording JSON
          </Button>
          {changedElsewhere && (
            <Button
              variant="secondary"
              onClick={() => {
                setName(record.name)
                setNotes(record.notes)
                setRpe(record.rpe?.toString() ?? '')
                setVisibilityEdit(null)
                setBaseline({
                  name: record.name,
                  notes: record.notes,
                  rpe: record.rpe,
                })
                setError('')
              }}
            >
              Reload saved details
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || saving || !!storageError || unavailable}
            onClick={() => {
              void save()
            }}
          >
            Save details
          </Button>
        </div>
        {error && (
          <p className="studio-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
      {/* The message below the header is the one that is announced. */}
      {closeError && <p className="studio-error">{closeError}</p>}
      {closeAction}
    </article>
  )
}
