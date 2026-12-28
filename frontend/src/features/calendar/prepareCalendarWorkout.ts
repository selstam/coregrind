import type { WorkoutDocument } from '@coregrind/workout-core'
import type { CalendarEntry } from '../../api/calendar'
import type { Profile } from '../../api/profile'
import { prepareWorkout } from '../training/prepareWorkout'
import { sessionRuntime } from '../training/runtime'

export async function prepareCalendarWorkout(
  owner: string,
  entry: Pick<CalendarEntry, 'id' | 'workout'>,
  definition: WorkoutDocument,
  profile: Profile['values'],
) {
  await prepareWorkout(owner, definition, entry.workout.id, entry.workout.version, profile, {
    calendarEntryId: entry.id,
    hubWorkoutId: entry.workout.kind === 'hub' ? entry.workout.id ?? undefined : undefined,
  })
  sessionRuntime.setCadenceStartArmed(true)
}
