import type { WorkoutDocument } from '@coregrind/workout-core'
import type { Profile } from '../../api/profile'
import { sessionRuntime } from './runtime'
import { isErgOffsetSeconds } from './ergOffset'

export async function prepareWorkout(
  ownerId: string,
  workout: WorkoutDocument,
  workoutId: string | null,
  workoutRevision: number | null,
  profile: Profile['values'],
  options?: {
    calendarEntryId?: string
    hubWorkoutId?: string
    intensityPercent?: number
  },
) {
  await sessionRuntime.prepare(
    {
      ownerId,
      workout,
      workoutId: workoutId ?? undefined,
      workoutRevision: workoutRevision ?? undefined,
      timeZone: profile.timeZone,
      ...options,
      ftpWatts: profile.ftpWatts,
      weightKg: profile.weightKg,
    },
    {
      unitSystem: profile.unitSystem,
      ergForTargets: profile.ergForTargets ?? undefined,
      autoPause: profile.autoPause ?? undefined,
      showCheerAnimation: profile.showCheerAnimation ?? undefined,
      intervalChangeSounds: profile.intervalChangeSounds ?? undefined,
      messageSize: profile.workoutMessageSize ?? undefined,
      metricSize: profile.workoutMetricSize ?? undefined,
      ergOffsetSeconds: isErgOffsetSeconds(profile.ergOffsetSeconds)
        ? profile.ergOffsetSeconds
        : undefined,
      theme: {
        family: profile.themeFamily,
        appearance: profile.themeAppearance,
      },
    },
  )
}
