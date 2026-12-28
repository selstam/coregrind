import type { ProfileValues } from '../../api/profile'
import { defaultWorkoutMessageSize } from './workoutMessageSize'
import { defaultWorkoutMetricSize } from './workoutMetricSize'
import { defaultErgOffsetSeconds } from './ergOffset'

const workoutPreferences = {
  ergForTargets: 'erg',
  autoPause: 'auto-pause',
} as const
type WorkoutDefault = keyof typeof workoutPreferences
const key = (ownerId: string, setting: WorkoutDefault) =>
  `coregrind:workout-${workoutPreferences[setting]}:${ownerId}`

export function readWorkoutDefault(ownerId: string, setting: WorkoutDefault) {
  const fallback = setting === 'ergForTargets'
  try {
    const stored = window.localStorage.getItem(key(ownerId, setting))
    return stored === 'on' || (stored !== 'off' && fallback)
  } catch {
    return fallback
  }
}

export function withWorkoutDefaults(values: ProfileValues, ownerId: string) {
  return {
    ...values,
    ergForTargets:
      values.ergForTargets ?? readWorkoutDefault(ownerId, 'ergForTargets'),
    autoPause: values.autoPause ?? readWorkoutDefault(ownerId, 'autoPause'),
    showCheerAnimation: values.showCheerAnimation ?? true,
    intervalChangeSounds: values.intervalChangeSounds ?? true,
    workoutMessageSize: values.workoutMessageSize ?? defaultWorkoutMessageSize,
    workoutMetricSize: values.workoutMetricSize ?? defaultWorkoutMetricSize,
    ergOffsetSeconds: values.ergOffsetSeconds ?? defaultErgOffsetSeconds,
  }
}
