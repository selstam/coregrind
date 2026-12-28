import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { formatDuration } from '@coregrind/workout-core'
import { activityFitUrl, type ActivityPowerPoint } from '../../api/activities'
import type { ActivityDelivery } from '../../api/integrations'
import stravaIcon from '../../assets/brand/strava-icon.png'
import { useActivitySyncStatus } from './activityQueries'
import { activitySync } from './activitySync'
import {
  trainingChartAxis,
  trainingPowerAxes,
  trainingProfile,
  type TrainingProfileSnapshot,
} from './presentation'
import { RecordedTrace } from './TrainingChart'
import { TrainingTargets } from './TrainingTargets'
import { displayDistance } from './virtualDistance'
import type { ListedActivity } from './activityListPresentation'
import './activityList.css'

function PowerThumbnail({
  trace,
  activeSeconds,
  snapshot,
}: {
  trace: ActivityPowerPoint[]
  activeSeconds: number
  snapshot?: TrainingProfileSnapshot
}) {
  const profile = useMemo(
    () => snapshot && trainingProfile(snapshot, activeSeconds),
    [snapshot, activeSeconds],
  )
  const hasTargets = profile?.segments.some(
    (segment) => segment.a !== null && segment.b !== null,
  )
  if (!trace.length && !hasTargets)
    return (
      <span
        className="activity-list__thumbnail"
        aria-label="Power preview unavailable"
      >
        —
      </span>
    )
  const observedMaximum = trace.reduce(
    (max, point) => Math.max(max, point.powerWatts * 1.1),
    100,
  )
  const axes = profile
    ? trainingPowerAxes(profile, trace.length ? observedMaximum : null)
    : null
  const durationSeconds = profile?.durationSeconds ?? Math.max(1, activeSeconds)
  return (
    <span className="activity-list__thumbnail">
      <svg
        viewBox="0 0 1000 145"
        preserveAspectRatio="none"
        role="img"
        aria-label={
          hasTargets
            ? trace.length
              ? 'Workout power targets and recorded power'
              : 'Workout power targets'
            : 'Recorded power'
        }
      >
        {profile && axes && (
          <TrainingTargets
            profile={profile}
            maximum={axes.axis.maximum}
            opacity={0.48}
          />
        )}
        {trace.length > 0 && (
          <RecordedTrace
            color="var(--cg-telemetry-power)"
            durationSeconds={durationSeconds}
            maximum={
              axes?.sensorAxis.maximum ??
              trainingChartAxis(observedMaximum).maximum
            }
            points={trace.map((point) => ({
              seconds: point.activeSeconds,
              value: point.powerWatts,
            }))}
            showLatest={trace.length === 1}
          />
        )}
      </svg>
    </span>
  )
}

type StravaState = ActivityDelivery['state']

export const stravaUploading = (state: StravaState | null | undefined) =>
  state === 'queued' || state === 'submitting' || state === 'processing'

/** What the rides list says about a ride's Strava delivery; null when there is nothing to show. */
export function stravaListStatus(
  state: StravaState | null | undefined,
): { label: string; tone: 'sent' | 'busy' | 'problem' } | null {
  if (state === 'sent') return { label: 'Synced to Strava', tone: 'sent' }
  if (stravaUploading(state))
    return { label: 'Uploading to Strava', tone: 'busy' }
  if (state === 'failed') return { label: 'Strava upload failed', tone: 'problem' }
  if (state === 'needsConnection')
    return { label: 'Reconnect Strava to upload', tone: 'problem' }
  if (state === 'unconfirmed')
    return { label: 'Strava upload not confirmed', tone: 'problem' }
  return null
}

function StravaListStatus({ state }: { state?: StravaState | null }) {
  const status = stravaListStatus(state)
  if (!status) return null
  return (
    <span
      className="activity-list__strava"
      data-tone={status.tone}
      role="img"
      aria-label={status.label}
      title={status.label}
    >
      <img src={stravaIcon} alt="" />
    </span>
  )
}

export function ActivityListRow({
  activity,
  ownerId,
  unitSystem,
  locale,
}: {
  activity: ListedActivity
  ownerId: string
  unitSystem: 'imperial' | 'metric'
  locale: string
}) {
  const sync = useActivitySyncStatus(ownerId, activity.id)
  const synced = activity.synced || sync.state === 'synced'
  const distance = displayDistance(
    activity.distanceMeters ?? undefined,
    unitSystem,
  )
  const power =
    activity.averagePowerWatts == null
      ? '—'
      : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(activity.averagePowerWatts)} W`
  const detail = `/rides/${activity.id}`
  const endedEarly = activity.status === 'endedEarly'
  return (
    <li className="activity-list__row">
      <Link to={detail} className="activity-list__identity">
        <PowerThumbnail
          trace={activity.powerTrace ?? []}
          activeSeconds={activity.activeSeconds}
          snapshot={activity.profileSnapshot ?? undefined}
        />
        <span className="activity-list__title">
          <strong>{activity.name}</strong>
          <span
            className={
              endedEarly ? 'activity-list__ended' : 'activity-list__completed'
            }
          >
            {endedEarly ? 'Ended early' : 'Completed'}
            {synced && (
              <span className="activity-list__completed"> · Synced</span>
            )}
            <StravaListStatus state={activity.stravaState} />
          </span>
          {!synced && (
            <span className="activity-list__completed" role="status">
              {sync.state === 'failed'
                ? 'Sync failed'
                : sync.state === 'syncing'
                  ? 'Syncing…'
                  : 'Unsynced'}
            </span>
          )}
        </span>
      </Link>
      <dl className="activity-list__metrics">
        <div>
          <dt>Active time</dt>
          <dd>{formatDuration(activity.activeSeconds)}</dd>
        </div>
        <div>
          <dt>Avg power</dt>
          <dd>{power}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>
            {distance.value === undefined
              ? '—'
              : `${distance.value} ${distance.unit}`}
          </dd>
        </div>
      </dl>
      <div className="activity-list__actions">
        <details
          className="activity-list__menu"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              event.currentTarget.open = false
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.preventDefault()
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}
        >
          <summary aria-label={`Actions for ${activity.name}`}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="10" cy="4" r="1.5" />
              <circle cx="10" cy="10" r="1.5" />
              <circle cx="10" cy="16" r="1.5" />
            </svg>
          </summary>
          <div className="activity-list__menu-items">
            {synced ? (
              <a href={activityFitUrl(activity.id)} download>
                Download FIT
              </a>
            ) : sync.needsSignIn ? (
              <Link to="/login">Sign in to sync</Link>
            ) : (
              <button
                type="button"
                disabled={sync.state === 'syncing'}
                onClick={() => activitySync.retry()}
              >
                Retry sync
              </button>
            )}
          </div>
        </details>
        <Link
          to={detail}
          className="activity-list__open"
          aria-label={`Open ${activity.name}`}
        >
          ›
        </Link>
      </div>
      {!synced && sync.error && (
        <p className="studio-error activity-list__error" role="alert">
          {sync.error}
        </p>
      )}
    </li>
  )
}
