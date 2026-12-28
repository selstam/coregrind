import type { Compilation, Occurrence } from '@coregrind/workout-core'

/**
 * Seconds that ERG changes are sent before the workout reaches them. Some trainers take one
 * to three seconds to reach a new target, so sending early lines the resistance up with the
 * interval change. 0 sends on time.
 */
export const ergOffsetSeconds = [0, -1, -2] as const
export type ErgOffsetSeconds = (typeof ergOffsetSeconds)[number]
export const defaultErgOffsetSeconds: ErgOffsetSeconds = 0
export const ergOffsetLabels: Record<ErgOffsetSeconds, string> = {
  0: '0 s (on time)',
  [-1]: '−1 s',
  [-2]: '−2 s',
}

export function isErgOffsetSeconds(value: unknown): value is ErgOffsetSeconds {
  return ergOffsetSeconds.includes(value as ErgOffsetSeconds)
}

/**
 * The workout position ERG follows: `offsetSeconds` ahead of the workout clock, but never
 * past the workout's end, so the last interval's target is held until the workout ends.
 * Returns the position and the occurrence planned there.
 */
export function ergLookAhead(
  plan: Pick<Compilation, 'durationSeconds' | 'occurrences'>,
  activeSeconds: number,
  offsetSeconds: number,
): { seconds: number; occurrence: Occurrence | undefined } {
  const lead = Math.max(0, -offsetSeconds)
  const end = plan.durationSeconds
  // Stay inside the final interval rather than reaching its exact end.
  const seconds = Math.max(
    activeSeconds,
    Math.min(activeSeconds + lead, Math.max(activeSeconds, end - 1e-6)),
  )
  let occurrence: Occurrence | undefined
  for (const candidate of plan.occurrences) {
    if (candidate.offsetSeconds > seconds) break
    occurrence = candidate
  }
  return { seconds, occurrence }
}
