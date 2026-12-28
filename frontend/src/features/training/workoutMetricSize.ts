/** Size of the live numbers in the training dock. Small is the original size. */
export const workoutMetricSizes = ['small', 'medium', 'large'] as const
export type WorkoutMetricSize = (typeof workoutMetricSizes)[number]
export const defaultWorkoutMetricSize: WorkoutMetricSize = 'small'
export const workoutMetricSizeLabels: Record<WorkoutMetricSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
}

export function isWorkoutMetricSize(value: unknown): value is WorkoutMetricSize {
  return workoutMetricSizes.includes(value as WorkoutMetricSize)
}
