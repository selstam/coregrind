import { hasContent, type WorkoutDocument } from '@coregrind/workout-core'
import type { WorkoutFocus } from './workoutFocus'

export interface WorkoutDraft {
  ownerId: string
  key: string
  document: WorkoutDocument
  importFileHash?: string
  trainingFocus?: WorkoutFocus | null
  baseRevision: number
  updatedAtUtc: string
}
let database: Promise<IDBDatabase> | undefined
function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('coregrind-workout-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('drafts')
    request.onerror = () => {
      database = undefined
      reject(
        new Error(
          'Draft storage is unavailable. Keep this page open or export your work.',
        ),
      )
    }
    request.onblocked = () => {
      database = undefined
      reject(
        new Error(
          'Another tab is blocking draft storage. Close that tab and retry.',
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
  owner: string,
  key: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, storageKey: string) => IDBRequest<T>,
): Promise<T> {
  const db = await open().catch((error) => {
    database = undefined
    throw error
  })
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('drafts', mode),
      request = action(
        transaction.objectStore('drafts'),
        JSON.stringify([owner, key]),
      )
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () =>
      reject(
        new Error(
          'Could not store your draft. Browser storage may be full or unavailable. Keep this page open.',
        ),
      )
  })
}
export async function loadDraft(owner: string, key: string) {
  const draft = await operation<WorkoutDraft | undefined>(
    owner,
    key,
    'readonly',
    (s, k) => s.get(k),
  )
  return draft?.ownerId === owner && draft.key === key ? draft : undefined
}
export async function removeDraft(owner: string, key: string) {
  await operation(owner, key, 'readwrite', (s, k) => s.delete(k))
}
export async function storeDraft(
  owner: string,
  key: string,
  document: WorkoutDocument,
  baseRevision: number,
  importFileHash?: string,
  trainingFocus?: WorkoutFocus | null,
) {
  if (!trainingFocus && !hasContent(document) && (key === 'new-workout' || key === 'new-block'))
    return removeDraft(owner, key)
  if (JSON.stringify(document).length > 1048576)
    throw new Error(
      'This draft is too large for automatic recovery. Reduce its size before leaving.',
    )
  await operation(owner, key, 'readwrite', (s, k) =>
    s.put(
      {
        ownerId: owner,
        key,
        document,
        importFileHash,
        trainingFocus,
        baseRevision,
        updatedAtUtc: new Date().toISOString(),
      } satisfies WorkoutDraft,
      k,
    ),
  )
}
