export const workoutFocusLabels = {
  endurance: 'Endurance',
  tempo: 'Tempo',
  sweetSpot: 'Sweet spot',
  threshold: 'Threshold',
  vo2max: 'VO₂ max',
  anaerobic: 'Anaerobic',
  sprint: 'Sprint',
  mixed: 'Mixed',
  recovery: 'Recovery',
  assessment: 'Assessment',
} as const

export type WorkoutFocus = keyof typeof workoutFocusLabels

export function workoutFocusLabel(focus: string) {
  return Object.hasOwn(workoutFocusLabels, focus)
    ? workoutFocusLabels[focus as WorkoutFocus]
    : focus.charAt(0).toUpperCase() + focus.slice(1)
}
