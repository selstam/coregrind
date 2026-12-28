import { isFinalSession, type SessionSnapshot } from '@coregrind/workout-core'
import {
  defaultThemeSelection,
  type ThemeSelection,
} from '../../app/theme/themes'
import {
  validateTelemetry,
  withVirtualSpeedSamples,
  type ActivityTelemetry,
} from './telemetry'
import type { VirtualDistance } from './virtualDistance'
import { isActivityVisibility, type ActivityVisibility } from './activityVisibility'
import {
  defaultWorkoutMessageSize,
  isWorkoutMessageSize,
  type WorkoutMessageSize,
} from './workoutMessageSize'
import {
  defaultWorkoutMetricSize,
  isWorkoutMetricSize,
  type WorkoutMetricSize,
} from './workoutMetricSize'
import {
  defaultErgOffsetSeconds,
  isErgOffsetSeconds,
  type ErgOffsetSeconds,
} from './ergOffset'

export interface TrainingPreferences {
  coaching: boolean
  graph: boolean
  secondary: boolean
  showCheerAnimation: boolean
  intervalChangeSounds: boolean
  messageSize: WorkoutMessageSize
  metricSize: WorkoutMetricSize
  sound: boolean
  volume: number
  wakeLock: boolean
  ergForTargets: boolean
  ergOffsetSeconds: ErgOffsetSeconds
  autoPause: boolean
  position: 'top' | 'bottom'
  unitSystem: 'metric' | 'imperial'
  theme: ThemeSelection
}
export const defaultTrainingPreferences: TrainingPreferences = {
  coaching: true,
  graph: true,
  secondary: true,
  showCheerAnimation: true,
  intervalChangeSounds: true,
  messageSize: defaultWorkoutMessageSize,
  metricSize: defaultWorkoutMetricSize,
  sound: true,
  volume: 0.3,
  wakeLock: true,
  ergForTargets: true,
  ergOffsetSeconds: defaultErgOffsetSeconds,
  autoPause: false,
  position: 'bottom',
  unitSystem: 'metric',
  theme: defaultThemeSelection,
}
/** The server's recording upload limit, which local checkpoints share (JSON characters). */
export const localRecordingLimitCharacters = 32 * 1024 * 1024
export interface LocalSessionRecord {
  ownerId: string
  id: string
  snapshot: SessionSnapshot
  name: string
  notes: string
  rpe: number | null
  visibility?: ActivityVisibility
  preferences: TrainingPreferences
  mode?: 'manual' | 'sensors'
  virtualDistance?: VirtualDistance
  cheerCount?: number
  telemetry?: ActivityTelemetry
  metadataRevision?: number
  /**
   * Local only: active seconds at which the recording reached its size budget and stopped
   * storing sensor readings. A recovery keeps the cutoff, so no later readings are stored.
   */
  telemetryCutoffSeconds?: number
}
function normalizedRecord(record: LocalSessionRecord): LocalSessionRecord {
  if (
    !record?.snapshot ||
    record.ownerId !== record.snapshot.ownerId ||
    record.id !== record.snapshot.id ||
    record.snapshot.schemaVersion !== 1 ||
    record.snapshot.workout === undefined ||
    typeof record.name !== 'string' ||
    typeof record.notes !== 'string' ||
    (record.visibility !== undefined &&
      (!isActivityVisibility(record.visibility) || !isFinalSession(record.snapshot.status))) ||
    (record.mode !== undefined &&
      record.mode !== 'manual' &&
      record.mode !== 'sensors') ||
    !Number.isFinite(record.snapshot.activeSeconds) ||
    record.snapshot.activeSeconds < 0 ||
    (record.telemetryCutoffSeconds !== undefined &&
      (!Number.isFinite(record.telemetryCutoffSeconds) ||
        record.telemetryCutoffSeconds < 0 ||
        record.telemetryCutoffSeconds > record.snapshot.activeSeconds + 1e-6)) ||
    typeof record.snapshot.updatedAtUtc !== 'string' ||
    !Number.isFinite(Date.parse(record.snapshot.updatedAtUtc))
  )
    throw new Error(
      'A local recording is damaged or uses an unsupported format. Keep browser storage intact; this recording needs repair before recovery.',
    )
  validateTelemetry(record.telemetry, record.snapshot.activeSeconds)
  const distance = record.virtualDistance
  if (
    distance !== undefined &&
    (!distance ||
      record.mode === 'manual' ||
      distance.calculationVersion !== 1 ||
      !Number.isFinite(distance.coveredSeconds) ||
      distance.coveredSeconds <= 0 ||
      distance.coveredSeconds > record.snapshot.activeSeconds + 1e-6 ||
      !Number.isFinite(distance.distanceMeters) ||
      distance.distanceMeters < 0 ||
      distance.distanceMeters > 30 * distance.coveredSeconds + 1e-6)
  )
    throw new Error('The saved virtual distance is invalid.')
  if (
    record.mode === 'manual' &&
    record.telemetry &&
    (record.telemetry.sources.length ||
      record.telemetry.events.length ||
      record.telemetry.samples.length)
  )
    throw new Error('A Manual workout cannot contain sensor data.')
  // Fill newly introduced presentation fields for preparations made during development.
  const preferences = {
    ...defaultTrainingPreferences,
    ...record.preferences,
    ergForTargets:
      record.preferences?.ergForTargets === undefined
        ? record.snapshot.workout !== null
        : record.preferences.ergForTargets,
  }
  if (
    !['top', 'bottom'].includes(preferences.position) ||
    !['metric', 'imperial'].includes(preferences.unitSystem) ||
    !isWorkoutMessageSize(preferences.messageSize) ||
    !isWorkoutMetricSize(preferences.metricSize) ||
    !isErgOffsetSeconds(preferences.ergOffsetSeconds) ||
    !Number.isFinite(preferences.volume) ||
    preferences.volume < 0 ||
    preferences.volume > 1 ||
    [
      'coaching',
      'graph',
      'secondary',
      'showCheerAnimation',
      'intervalChangeSounds',
      'sound',
      'wakeLock',
      'ergForTargets',
      'autoPause',
    ].some(
      (key) =>
        typeof preferences[key as keyof TrainingPreferences] !== 'boolean',
    )
  )
    throw new Error(
      'Local workout preferences are invalid. Keep this recording for recovery.',
    )
  return { ...record, preferences }
}
let database: Promise<IDBDatabase> | undefined
function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('coregrind-training', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('sessions', {
        keyPath: ['ownerId', 'id'],
      })
      store.createIndex('owner', 'ownerId')
    }
    request.onerror = request.onblocked = () => {
      database = undefined
      reject(
        new Error(
          'Local recording storage is unavailable or blocked by another tab. Close other CoreGrind tabs and retry.',
        ),
      )
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        database = undefined
      }
      resolve(request.result)
    }
  })
  return database
}
async function operation<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('sessions', mode)
    const request = action(transaction.objectStore('sessions'))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () =>
      reject(
        new Error(
          'The recording could not be saved locally. Keep this tab open, retry storage or export the recording.',
        ),
      )
  })
}
export async function listLocalSessions(ownerId: string) {
  const records = await operation<LocalSessionRecord[]>('readonly', (s) =>
    s.index('owner').getAll(IDBKeyRange.only(ownerId)),
  )
  return records
    .filter(
      (r) =>
        r.ownerId === ownerId &&
        r.snapshot?.ownerId === ownerId &&
        r.id === r.snapshot.id,
    )
    .map(normalizedRecord)
    .sort((a, b) =>
      b.snapshot.updatedAtUtc.localeCompare(a.snapshot.updatedAtUtc),
    )
}
export async function readLocalSession(ownerId: string, id: string) {
  const record = await findLocalSession(ownerId, id)
  if (!record)
    throw new Error(
      'This local recording was not found for the signed-in account.',
    )
  return record
}
export async function findLocalSession(ownerId: string, id: string) {
  const record = await operation<LocalSessionRecord | undefined>(
    'readonly',
    (s) => s.get([ownerId, id]),
  )
  if (!record) return undefined
  if (
    record.ownerId !== ownerId ||
    record.snapshot?.ownerId !== ownerId ||
    record.id !== id ||
    record.snapshot.id !== id
  )
    throw new Error(
      'This local recording was not found for the signed-in account.',
    )
  return normalizedRecord(record)
}
export async function writeLocalSession(record: LocalSessionRecord) {
  record = normalizedRecord(record)
  if (
    record.ownerId !== record.snapshot.ownerId ||
    record.id !== record.snapshot.id
  )
    throw new Error('Recording ownership does not match.')
  if (JSON.stringify(record).length > localRecordingLimitCharacters)
    throw new Error(
      'This recording exceeds the local checkpoint limit. Export the recording before closing this tab.',
    )
  await operation('readwrite', (s) => s.put(record))
  if (isFinalSession(record.snapshot.status))
    window.dispatchEvent(new Event('coregrind:local-activities-changed'))
}
/** Called only after a durable server/FIT acknowledgement, under the recording lock. */
export async function removeSyncedLocalSession(record: LocalSessionRecord) {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('sessions', 'readwrite')
    const store = transaction.objectStore('sessions')
    const request = store.get([record.ownerId, record.id])
    let failure: Error | undefined
    request.onsuccess = () => {
      try {
        const current = request.result as LocalSessionRecord | undefined
        if (!current) return
        if (
          !isFinalSession(current.snapshot.status) ||
          JSON.stringify(normalizedRecord(current)) !== JSON.stringify(record)
        )
          throw new Error(
            'The local activity changed during synchronization. Its local copy has been retained.',
          )
        store.delete([record.ownerId, record.id])
      } catch (error) {
        failure = error as Error
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () =>
      reject(
        failure ??
          new Error(
            'Activity is saved on the server, but local cleanup failed. Retry synchronization.',
          ),
      )
  })
  window.dispatchEvent(new Event('coregrind:local-activities-changed'))
}
export async function discardLocalSession(ownerId: string, id: string) {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('sessions', 'readwrite')
    const store = transaction.objectStore('sessions')
    const request = store.get([ownerId, id])
    let failure: Error | undefined
    request.onsuccess = () => {
      try {
        const record = request.result as LocalSessionRecord | undefined
        if (
          !record ||
          record.ownerId !== ownerId ||
          record.id !== id ||
          record.snapshot?.ownerId !== ownerId ||
          record.snapshot.id !== id
        )
          throw new Error(
            'This local recording was not found for the signed-in account.',
          )
        if (isFinalSession(record.snapshot.status))
          throw new Error(
            'Completed activities cannot be discarded from recovery.',
          )
        store.delete([ownerId, id])
      } catch (error) {
        failure = error as Error
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () =>
      reject(
        failure ??
          new Error(
            'The local recording could not be discarded. Retry local storage.',
          ),
      )
  })
}
/** The recording's telemetry as it leaves the device, with virtual speed derived from power. */
export function portableTelemetry(record: LocalSessionRecord) {
  return (
    record.telemetry &&
    withVirtualSpeedSamples(record.telemetry, record.snapshot.weightKg)
  )
}
export function exportLocalSession(record: LocalSessionRecord) {
  // Portable backup omits internal account identity; original workout and event history remain.
  const { ownerId: _owner, ...snapshot } = record.snapshot
  void _owner
  const text = JSON.stringify(
    {
      schemaVersion: 2,
      documentType: 'activity',
      name: record.name,
      notes: record.notes,
      rpe: record.rpe,
      session: snapshot,
      telemetry: portableTelemetry(record) ?? null,
      virtualDistance: record.virtualDistance,
      calculationVersion: 2,
    },
    null,
    2,
  )
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/json' }),
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `coregrind-activity-${record.id}.json`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
