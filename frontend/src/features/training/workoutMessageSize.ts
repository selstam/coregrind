export const workoutMessageSizes = ['small', 'medium', 'large'] as const
export type WorkoutMessageSize = (typeof workoutMessageSizes)[number]
export const defaultWorkoutMessageSize: WorkoutMessageSize = 'medium'
export const workoutMessageSizeLabels: Record<WorkoutMessageSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
}

export function isWorkoutMessageSize(
  value: unknown,
): value is WorkoutMessageSize {
  return workoutMessageSizes.includes(value as WorkoutMessageSize)
}
