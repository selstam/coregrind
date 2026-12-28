import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  activityKey,
  fetchActivity,
  updateActivity,
} from '../../api/activities'
import { activitySync } from './activitySync'
import {
  findLocalSession,
  readLocalSession,
  writeLocalSession,
  type LocalSessionRecord,
} from './storage'
import { withInactiveRecording } from './sessionLocks'

export function useActivityUpdates() {
  const client = useQueryClient()
  useEffect(() => {
    const changed = () => {
      void client.invalidateQueries({ queryKey: activityKey })
    }
    window.addEventListener('coregrind:local-activities-changed', changed)
    window.addEventListener('coregrind:activity-sync-changed', changed)
    return () => {
      window.removeEventListener('coregrind:local-activities-changed', changed)
      window.removeEventListener('coregrind:activity-sync-changed', changed)
    }
  }, [client])
}
export function useActivitySyncStatus(ownerId: string, id: string) {
  return useSyncExternalStore(activitySync.subscribe, () =>
    activitySync.status(ownerId, id),
  )
}
export async function loadActivity(
  ownerId: string,
  id: string,
  signal?: AbortSignal,
) {
  const local = await findLocalSession(ownerId, id)
  if (local)
    return {
      record: local,
      revision: null,
      synced: false,
      hasBluetoothDebug: false,
    }
  const server = await fetchActivity(ownerId, id, signal)
  if (
    server.record.ownerId !== ownerId ||
    server.record.snapshot.ownerId !== ownerId
  )
    throw new Error(
      'The account changed. Return to this activity with its original account.',
    )
  return {
    record: server.record,
    revision: server.revision,
    synced: true,
    hasBluetoothDebug: server.hasBluetoothDebug === true,
  }
}
export async function saveActivityMetadata(
  record: LocalSessionRecord,
  revision: number | null,
) {
  if (revision !== null) {
    await updateActivity(record, revision)
    return
  }
  await withInactiveRecording(record.ownerId, record.id, async () => {
    const current = await readLocalSession(record.ownerId, record.id)
    if ((current.metadataRevision ?? 0) !== (record.metadataRevision ?? 0))
      throw new Error(
        'Activity details changed in another window. Keep your edits and reload before saving again.',
      )
    await writeLocalSession({
      ...current,
      name: record.name,
      notes: record.notes,
      rpe: record.rpe,
      visibility: record.visibility,
      metadataRevision: (current.metadataRevision ?? 0) + 1,
    })
  })
  activitySync.retry()
}
