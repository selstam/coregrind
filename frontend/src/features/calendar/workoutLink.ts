import type { CalendarWorkout } from '../../api/calendar'

/** Where a calendar workout opens. Hub entries open in Community at the exact revision the calendar uses. */
export function workoutLibraryPath(workout: Pick<CalendarWorkout, 'kind' | 'id' | 'version'>): string | null {
  if (!workout.id || workout.kind === 'outdoor') return null
  return workout.kind === 'hub'
    ? hubWorkoutPath(workout.id, workout.version)
    : `/library/${workout.id}`
}

export function hubWorkoutPath(id: string, version?: number | null) {
  return `/library/community/${id}${version ? `?version=${version}` : ''}`
}
