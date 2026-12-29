import { PageHeader } from '../../components/PageHeader'
import { useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Navigate, useParams } from 'react-router-dom'
import { isFinalSession } from '@coregrind/workout-core'
import { activityKey, fetchActivities } from '../../api/activities'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { ActivitySummary, ridesParent } from './ActivitySummary'
import { ActivityCalendarLink } from './ActivityCalendarLink'
import { ActivityBluetoothDebug } from './ActivityBluetoothDebug'
import { ActivityListRow, stravaUploading } from './ActivityList'
import { useFitImport } from './FitImport'
import {
  groupActivitiesByDay,
  type ListedActivity,
} from './activityListPresentation'
import {
  loadActivity,
  saveActivityMetadata,
  useActivityUpdates,
} from './activityQueries'
import { activitySync } from './activitySync'
import { listLocalSessions, type LocalSessionRecord } from './storage'
import { sensorStatistics, telemetryKind } from './telemetry'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { RotateCw } from 'lucide-react'
import { Icon } from '../../components/Icon'

export function SavedActivityPanel({
  record,
  storageError = '',
  saving = false,
  onRetry,
  notice,
  closeAction,
  closeError,
}: {
  record: LocalSessionRecord
  /** Shown below the title, before the calendar card. */
  notice?: ReactNode
  closeAction?: ReactNode
  closeError?: string
  storageError?: string
  saving?: boolean
  onRetry?: () => Promise<boolean>
}) {
  const { session } = useSession(),
    client = useQueryClient()
  useActivityUpdates()
  const query = useQuery({
    queryKey: [...activityKey, record.ownerId, record.id],
    queryFn: ({ signal }) => loadActivity(record.ownerId, record.id, signal),
    enabled: !saving && !storageError && session?.id === record.ownerId,
    retry: false,
  })
  const saved = query.data?.record
  const displayed =
    saved &&
    !query.data?.synced &&
    (record.cheerCount ?? 0) > (saved.cheerCount ?? 0)
      ? { ...saved, cheerCount: record.cheerCount }
      : (saved ?? record)
  return (
    <>
      <ActivitySummary
        record={displayed}
        notice={
          <>
            {notice}
            {query.error && (
              <StateMessage
                kind="error"
                error={query.error}
                onRetry={() => void query.refetch()}
              />
            )}
            {query.data?.synced && (
              <ActivityCalendarLink owner={record.ownerId} id={record.id} />
            )}
          </>
        }
        storageError={storageError}
        saving={saving}
        onRetry={onRetry}
        closeAction={closeAction}
        closeError={closeError}
        synced={query.data?.synced}
        unavailable={!query.data}
        onSave={async (updated) => {
          if (!query.data)
            throw new Error(
              'Reconnect with the original account before editing this activity.',
            )
          await saveActivityMetadata(updated, query.data.revision)
          await client.invalidateQueries({ queryKey: activityKey })
        }}
      />
    </>
  )
}

export function ActivitiesPage() {
  const { session } = useSession(),
    [offset, setOffset] = useState(0)
  const { profile } = useProfile()
  const { unitSystem, locale, timeZone } = profile.values
  const fitImport = useFitImport(session!.id)
  const local = useQuery({
    queryKey: [...activityKey, session!.id, 'local'],
    queryFn: () => listLocalSessions(session!.id),
    staleTime: 0,
  })
  const server = useQuery({
    queryKey: [...activityKey, session!.id, 'list', offset],
    queryFn: ({ signal }) => fetchActivities(session!.id, offset, signal),
    retry: false,
    staleTime: 0,
    // Keep Strava icons current while an upload on this page is still running.
    refetchInterval: ({ state }) =>
      state.data?.items.some(({ stravaState }) => stravaUploading(stravaState))
        ? 5000
        : false,
  })
  const pending = useMemo(
    (): ListedActivity[] =>
      (local.data ?? [])
        .filter((record) => isFinalSession(record.snapshot.status))
        .map((record) => {
          const { snapshot, telemetry } = record
          const samples = telemetry?.samples ?? []
          const points = samples.flatMap(({ activeSeconds, powerWatts }) =>
            powerWatts === null ? [] : [{ activeSeconds, powerWatts }],
          )
          const stride = Math.max(1, Math.ceil((points.length - 1) / 119))
          return {
            id: record.id,
            name: record.name,
            revision: 0,
            status: snapshot.status,
            startedAtUtc: snapshot.startedAtUtc!,
            endedAtUtc: snapshot.endedAtUtc!,
            activeSeconds: snapshot.activeSeconds,
            sensorData: telemetryKind(telemetry),
            savedAtUtc: '',
            synced: false,
            averagePowerWatts: sensorStatistics(samples, 'powerWatts').average,
            distanceMeters: record.virtualDistance?.distanceMeters ?? null,
            powerTrace: points.filter(
              (_, index) => index % stride === 0 || index === points.length - 1,
            ),
            profileSnapshot: snapshot.workout
              ? { ...snapshot, workout: snapshot.workout }
              : null,
          }
        }),
    [local.data],
  )
  const failed = [server, local].filter((query) => query.error)
  const ids = new Set(pending.map((record) => record.id))
  const activities = [
    ...pending,
    ...(server.data?.items
      .filter((record) => !ids.has(record.id))
      .map((record) => ({ ...record, synced: true })) ?? []),
  ].sort(
    (a, b) =>
      Date.parse(b.endedAtUtc) - Date.parse(a.endedAtUtc) ||
      a.id.localeCompare(b.id),
  )
  const groups = groupActivitiesByDay(activities, timeZone, locale)
  return (
    <section className="workout-studio activity-list">
      <PageHeader
        title="Rides"
        actions={
          <>
          {fitImport.button}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              activitySync.retry()
              void server.refetch()
              void local.refetch()
            }}
          >
            <Icon icon={RotateCw} />
            Refresh and sync
          </Button>
          </>
        }
      />
      {fitImport.feedback}
      {(local.isPending || server.isPending) && !failed.length && (
        <StateMessage kind="loading" message="Loading rides…" />
      )}
      {failed.length > 0 && (
        <StateMessage
          kind="error"
          error={failed[0].error!}
          note={
            server.error && pending.length > 0
              ? 'Rides that are not synced yet are shown below.'
              : undefined
          }
          onRetry={() => failed.forEach((query) => void query.refetch())}
        />
      )}
      {activitySync.error && (
        <p className="studio-error" role="alert">
          {activitySync.error}
        </p>
      )}
      {!local.isPending &&
        !server.isPending &&
        !local.error &&
        !server.error &&
        !activities.length && (
          <StateMessage
            kind="empty"
            title="No rides yet"
            message="Completed workouts and saved unfinished sessions will appear here."
            action={
              <ButtonLink variant="primary" to="/library">
                Choose a workout
              </ButtonLink>
            }
          />
        )}
      {groups.map((group) => (
        <section
          className="activity-list__group"
          key={group.key}
          aria-label={group.label}
        >
          <h2>{group.label}</h2>
          <div className="activity-list__panel">
            <div className="activity-list__columns" aria-hidden="true">
              <span />
              <span>Active time</span>
              <span>Avg power</span>
              <span>Distance</span>
            </div>
            <ul>
              {group.items.map((activity) => (
                <ActivityListRow
                  key={activity.id}
                  activity={activity}
                  ownerId={session!.id}
                  unitSystem={unitSystem}
                  locale={locale}
                />
              ))}
            </ul>
          </div>
        </section>
      ))}
      {!!server.data && server.data.total > 20 && (
        <nav className="studio-actions" aria-label="Activity pages">
          <Button
            variant="secondary"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 20))}
          >
            Previous
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 20, server.data.total)} of{' '}
            {server.data.total} synced rides
          </span>
          <Button
            variant="secondary"
            disabled={offset + 20 >= server.data.total}
            onClick={() => setOffset(offset + 20)}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  )
}
export function ActivityPage() {
  const { session } = useSession(),
    { id } = useParams(),
    client = useQueryClient()
  const { profile } = useProfile()
  const query = useQuery({
    queryKey: [...activityKey, session!.id, id],
    queryFn: ({ signal }) => loadActivity(session!.id, id!, signal),
    retry: false,
    staleTime: 0,
  })
  if (!query.data || query.error)
    return (
      <>
        <PageHeader title="Ride" parent={ridesParent} />
        {query.error ? (
          <StateMessage
            kind="error"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <StateMessage kind="loading" message="Loading ride…" />
        )}
      </>
    )
  if (!isFinalSession(query.data.record.snapshot.status))
    return <Navigate to="/recovery" replace />
  return (
    <>
      <ActivitySummary
        key={query.data.record.id}
        notice={
          query.data.synced && (
            <ActivityCalendarLink owner={session!.id} id={query.data.record.id} />
          )
        }
        record={query.data.record}
        synced={query.data.synced}
        history={profile.values}
        onSave={async (record) => {
          await saveActivityMetadata(record, query.data.revision)
          await client.invalidateQueries({ queryKey: activityKey })
        }}
      />
      {query.data.synced &&
        (query.data.hasBluetoothDebug ||
          profile.values.bluetoothDebugEnabled) && (
          <ActivityBluetoothDebug
            key={query.data.record.id}
            id={query.data.record.id}
            ownerId={session!.id}
          />
        )}
    </>
  )
}
