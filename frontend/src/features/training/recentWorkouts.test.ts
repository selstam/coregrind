import { expect, it, vi } from 'vitest'
import type { WorkoutDocument } from '@coregrind/workout-core'
import type { LibraryItem, RecentWorkout } from '../../api/library'
import { recentWorkouts } from './recentWorkouts'

const time = (minute: number) =>
  new Date(Date.UTC(2026, 11, 3, 10, minute)).toISOString()
const document: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  sport: 'cycling',
  name: 'Test plan',
  blockDefinitions: [],
  sequence: [],
}
const synced = (id: string, minute: number): RecentWorkout => ({
  id,
  name: id,
  document,
  durationSeconds: 30,
  lastUsedAtUtc: time(minute),
})
const local = (workoutId: string | null, minute: number) => ({
  workoutId,
  endedAtUtc: time(minute),
  status: 'endedEarly' as const,
  activeSeconds: 20,
})

it('ranks distinct synced and pending rides by use and skips unavailable plans', async () => {
  const loadItem = vi.fn(async (id: string): Promise<LibraryItem | null> =>
    id === 'pending'
      ? {
          ...synced(id, 0),
          kind: 'workout',
          createdAtUtc: time(0),
          updatedAtUtc: time(0),
          deletedAtUtc: null,
          revision: 1,
        }
      : null,
  )

  const result = await recentWorkouts(
    [synced('repeated', 3), synced('next', 2), synced('older', 1)],
    [
      local(null, 10),
      { ...local('never-started', 9), activeSeconds: 0 },
      { ...local('in-progress', 8), status: 'paused' },
      local('unavailable', 7),
      local('pending', 6),
      local('pending', 4),
      local('repeated', 5),
    ],
    loadItem,
  )

  expect(result.map(({ id, lastUsedAtUtc }) => [id, lastUsedAtUtc])).toEqual([
    ['pending', time(6)],
    ['repeated', time(5)],
    ['next', time(2)],
  ])
  expect(loadItem.mock.calls).toEqual([['unavailable'], ['pending']])
})
