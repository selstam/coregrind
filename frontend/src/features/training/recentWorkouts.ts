import { isFinalSession, type SessionSnapshot } from '@coregrind/workout-core'
import {
  fetchLibraryItem,
  fetchRecentWorkouts,
  LibraryError,
  type LibraryItem,
  type RecentWorkout,
} from '../../api/library'
import { listLocalSessions } from './storage'

const limit = 3
type WorkoutUse = Pick<
  SessionSnapshot,
  'workoutId' | 'status' | 'activeSeconds' | 'endedAtUtc'
>

export async function recentWorkouts(
  synced: readonly RecentWorkout[],
  local: readonly WorkoutUse[],
  loadItem: (id: string) => Promise<LibraryItem | null>,
) {
  const saved = new Map(synced.map((entry) => [entry.id, entry]))
  const lastUse = new Map(
    synced.map(({ id, lastUsedAtUtc }) => [id, lastUsedAtUtc]),
  )
  for (const { workoutId, status, activeSeconds, endedAtUtc } of local) {
    if (
      !workoutId ||
      !endedAtUtc ||
      !isFinalSession(status) ||
      activeSeconds <= 0
    )
      continue
    const previous = lastUse.get(workoutId)
    if (!previous || Date.parse(endedAtUtc) > Date.parse(previous))
      lastUse.set(workoutId, endedAtUtc)
  }
  const ranked = [...lastUse].sort(
    ([idA, timeA], [idB, timeB]) =>
      Date.parse(timeB) - Date.parse(timeA) || idA.localeCompare(idB),
  )
  const result: RecentWorkout[] = []
  for (const [id, lastUsedAtUtc] of ranked) {
    const existing = saved.get(id)
    if (existing) {
      result.push({ ...existing, lastUsedAtUtc })
    } else {
      const item = await loadItem(id)
      if (item?.kind !== 'workout' || item.deletedAtUtc) continue
      const { name, document, durationSeconds } = item
      result.push({ id, name, document, durationSeconds, lastUsedAtUtc })
    }
    if (result.length === limit) break
  }
  return result
}

export async function loadRecentWorkouts(ownerId: string, signal: AbortSignal) {
  // Read the local outbox before the server so a ride syncing in between
  // appears in at least one source.
  const local = await listLocalSessions(ownerId)
  const synced = await fetchRecentWorkouts(signal)
  return recentWorkouts(
    synced,
    local.map(({ snapshot }) => snapshot),
    async (id) => {
      try {
        return await fetchLibraryItem(id, signal)
      } catch (error) {
        if (error instanceof LibraryError && error.status === 404) return null
        throw error
      }
    },
  )
}
