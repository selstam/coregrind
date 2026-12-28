import { accountRequest, AccountError } from './account'
import type { BluetoothDebugEvent } from '../features/devices/bluetoothDebug'
import {
  portableTelemetry,
  type LocalSessionRecord,
} from '../features/training/storage'
import type { TrainingProfileSnapshot } from '../features/training/presentation'
import type { ActivityDelivery } from './integrations'
import {
  isActivityVisibility,
  type ActivityVisibility,
} from '../features/training/activityVisibility'

export interface ActivityPowerPoint {
  activeSeconds: number
  powerWatts: number
}

export interface ServerActivitySummary {
  id: string
  name: string
  revision: number
  status: string
  startedAtUtc: string
  endedAtUtc: string
  activeSeconds: number
  sensorData: string
  savedAtUtc: string
  averagePowerWatts: number | null
  distanceMeters: number | null
  powerTrace: ActivityPowerPoint[]
  trainingStressScore?: number | null
  profileSnapshot?: TrainingProfileSnapshot | null
  /** The ride's Strava delivery state; absent or null when it was never sent to Strava. */
  stravaState?: ActivityDelivery['state'] | null
}
export interface ServerActivity {
  revision: number
  savedAtUtc: string
  record: LocalSessionRecord
  hasBluetoothDebug?: boolean
}
export interface ActivityFtpEffort {
  startSeconds: number
  endSeconds: number
  averageWatts: number
  sourceKind?: 'physical' | 'virtual' | null
}
export interface ActivityFtpProfilePoint {
  durationSeconds: number
  effort: ActivityFtpEffort | null
  reason: string | null
}
export interface ActivityFtpAssessment {
  assessment: {
    method:
      | 'ftp-ramp'
      | 'ftp-20-minute'
      | 'baseline'
      | 'power-profile'
      | 'hour'
      | 'twentyMinuteEffort'
    proposedWatts: number | null
    effort: ActivityFtpEffort | null
    state:
      'invalid' | 'result' | 'confirm' | 'offered' | 'dismissed' | 'accepted'
    reason: string | null
    trainerMode: 'erg' | 'manual' | 'mixed' | null
    /** Power Profile Test: best power per duration, or why an effort did not count. */
    profile?: ActivityFtpProfilePoint[] | null
    /** Baseline Test: heart-rate results of the heart-rate-limited effort. */
    heartRate?: {
      peakBpm: number | null
      thresholdBpm: number | null
      averageWatts: number | null
      ftpWatts: number | null
      startSeconds: number
      endSeconds: number
      reason: string | null
    } | null
  } | null
  currentFtpWatts: number | null
  canUpdate: boolean
}

export const activityKey = ['activities'] as const

export interface ActivityCalendarEntry {
  id: string
  revision: number
  name: string
  date: string
  planName: string | null
}

export interface ActivityCalendarStatus {
  state: 'pending' | 'confirm' | 'choice' | 'linked' | 'unplanned'
  localStartDate: string | null
  entry: ActivityCalendarEntry | null
  candidates: ActivityCalendarEntry[]
}

async function request(
  path: string,
  data?: unknown,
  ownerId?: string,
  signal?: AbortSignal,
) {
  let token: string | undefined
  if (data !== undefined) {
    if (!ownerId)
      throw new AccountError(
        409,
        'Sign in with the original account before saving this activity.',
      )
    token = (
      (await (await accountRequest('csrf', { signal })).json()) as {
        token: string
      }
    ).token
  }
  let response: Response
  try {
    response = await fetch(`/api/v1/activities/${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      headers: ownerId ? { 'X-CoreGrind-Owner': ownerId } : undefined,
      ...(data === undefined
        ? {}
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-TOKEN': token!,
              'X-CoreGrind-Owner': ownerId!,
            },
            body: JSON.stringify(data),
          }),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new AccountError(
      0,
      'Cannot reach the server. Your unsynced activity remains on this browser.',
    )
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      title?: string
    } | null
    throw new AccountError(
      response.status,
      response.status === 401
        ? 'Sign in again with the original account to synchronize this activity.'
        : (problem?.title ??
            'The activity request failed. Your local recording is retained.'),
    )
  }
  return response
}
export async function fetchActivities(
  ownerId: string,
  offset = 0,
  signal?: AbortSignal,
): Promise<{
  items: ServerActivitySummary[]
  total: number
  pageSize: number
}> {
  return (await request(`?offset=${offset}`, undefined, ownerId, signal)).json()
}
export async function fetchActivity(
  ownerId: string,
  id: string,
  signal?: AbortSignal,
): Promise<ServerActivity> {
  return (await request(id, undefined, ownerId, signal)).json()
}

export async function fetchActivityCalendarLink(
  ownerId: string,
  id: string,
  signal: AbortSignal,
): Promise<ActivityCalendarStatus> {
  return (await request(`${id}/calendar-link`, undefined, ownerId, signal)).json()
}

export async function chooseActivityCalendarLink(
  ownerId: string,
  id: string,
  entry: ActivityCalendarEntry | null,
): Promise<void> {
  await request(`${id}/calendar-link`, {
    entryId: entry?.id ?? null,
    revision: entry?.revision ?? null,
  }, ownerId)
}

export async function uploadActivityBluetoothDebug(
  ownerId: string,
  activityId: string,
  id: string,
  events: BluetoothDebugEvent[],
  signal: AbortSignal,
  frontendBuildId?: string,
) {
  await request(
    `${activityId}/bluetooth-debug`,
    { version: 1, id, events, frontendBuildId },
    ownerId,
    signal,
  )
}

export async function fetchActivityBluetoothDebug(
  ownerId: string,
  activityId: string,
  offset: number,
  signal: AbortSignal,
): Promise<{
  events: BluetoothDebugEvent[]
  nextOffset: number | null
  builds?: { frontendBuildId: string | null; backendBuildId: string | null }[]
}> {
  return (
    await request(
      `${activityId}/bluetooth-debug?offset=${offset}`,
      undefined,
      ownerId,
      signal,
    )
  ).json()
}

export async function fetchActivityFtp(
  ownerId: string,
  id: string,
  signal?: AbortSignal,
): Promise<ActivityFtpAssessment> {
  return (await request(`${id}/ftp`, undefined, ownerId, signal)).json()
}

export async function decideActivityFtp(
  ownerId: string,
  id: string,
  action: 'confirm' | 'dismiss' | 'accept',
  currentFtpWatts: number,
): Promise<ActivityFtpAssessment> {
  return (
    await request(`${id}/ftp`, { action, currentFtpWatts }, ownerId)
  ).json()
}

export async function resolveActivityVisibility(
  ownerId: string,
): Promise<ActivityVisibility> {
  if (!navigator.onLine) return 'private'
  try {
    const response = await request(
      'default-visibility',
      undefined,
      ownerId,
      AbortSignal.timeout(1000),
    )
    const { visibility } = (await response.json()) as { visibility?: unknown }
    return isActivityVisibility(visibility) ? visibility : 'private'
  } catch {
    return 'private'
  }
}

export async function uploadActivity(
  record: LocalSessionRecord,
  signal: AbortSignal,
) {
  const {
    metadataRevision: _localRevision,
    telemetryCutoffSeconds: _cutoff,
    visibility,
    ...local
  } = record
  void _localRevision
  void _cutoff
  const telemetry = portableTelemetry(record)
  const document = { ...local, ...(telemetry && { telemetry }) }
  const ack = (await (
    await request(
      `${record.id}/sync`,
      {
        ...document,
        ...(visibility && visibility !== 'private' && { visibility }),
      },
      record.ownerId,
      signal,
    )
  ).json()) as {
    id: string
    revision: number
    fitReady: boolean
    uploadHash: string
  }
  if (
    ack.id !== record.id ||
    ack.fitReady !== true ||
    !Number.isSafeInteger(ack.revision) ||
    ack.revision < 1 ||
    !/^[A-F0-9]{64}$/.test(ack.uploadHash)
  )
    throw new Error(
      'The server did not confirm both the activity and FIT file. The local recording is retained.',
    )
}
export async function updateActivity(
  record: LocalSessionRecord,
  revision: number,
) {
  await request(
    `${record.id}/metadata`,
    {
      name: record.name,
      notes: record.notes,
      rpe: record.rpe,
      visibility: record.visibility,
      expectedRevision: revision,
    },
    record.ownerId,
  )
}
export const activityFitUrl = (id: string) =>
  `/api/v1/activities/${encodeURIComponent(id)}/fit`
export const activityBluetoothDebugDownloadUrl = (id: string) =>
  `/api/v1/activities/${encodeURIComponent(id)}/bluetooth-debug/download`

export interface ImportedActivity {
  id: string
  revision: number
  name: string
  startedAtUtc: string
  endedAtUtc: string
  activeSeconds: number
  trainingStressScore: number | null
  duplicate: boolean
}
export interface ImportOverlap {
  id: string
  name: string
  startedAtUtc: string
  endedAtUtc: string
}
/** The ride overlaps saved rides; importing again with confirmation saves it anyway. */
export class ActivityImportOverlapError extends AccountError {
  constructor(
    message: string,
    public readonly overlaps: ImportOverlap[],
  ) {
    super(409, message)
  }
}

export async function importActivityFit(
  ownerId: string,
  file: Blob,
  confirmOverlap = false,
): Promise<ImportedActivity> {
  const { token } = (await (await accountRequest('csrf')).json()) as {
    token: string
  }
  let response: Response
  try {
    response = await fetch(
      `/api/v1/activities/import${confirmOverlap ? '?confirmOverlap=true' : ''}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/vnd.ant.fit',
          'X-CSRF-TOKEN': token,
          'X-CoreGrind-Owner': ownerId,
        },
        body: file,
      },
    )
  } catch {
    throw new AccountError(0, 'Cannot reach the server. Try the import again.')
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      title?: string
      overlaps?: ImportOverlap[]
    } | null
    const message = problem?.title ?? 'The FIT file could not be imported.'
    if (response.status === 409 && problem?.overlaps?.length)
      throw new ActivityImportOverlapError(message, problem.overlaps)
    throw new AccountError(response.status, message)
  }
  return (await response.json()) as ImportedActivity
}
