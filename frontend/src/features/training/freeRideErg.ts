import type { FitnessMachinePowerRange } from '../devices/fitnessMachineData'

/** Free ride ERG targets snap to this grid and the dock buttons move by one step. */
export const freeRideErgStepWatts = 5

function bounds(range: FitnessMachinePowerRange) {
  const low =
    Math.ceil(
      Math.max(range.minimumWatts, freeRideErgStepWatts) / freeRideErgStepWatts,
    ) * freeRideErgStepWatts
  const high =
    Math.floor(range.maximumWatts / freeRideErgStepWatts) * freeRideErgStepWatts
  return low <= high ? { low, high } : null
}

/** Starting target: the rider's current power rounded to the nearest step, kept inside the trainer range. */
export function freeRideErgStartWatts(
  powerWatts: number | null | undefined,
  range: FitnessMachinePowerRange | null | undefined,
) {
  if (powerWatts == null || !Number.isFinite(powerWatts) || !range) return null
  const limits = bounds(range)
  if (!limits) return null
  const rounded =
    Math.round(powerWatts / freeRideErgStepWatts) * freeRideErgStepWatts
  return Math.min(limits.high, Math.max(limits.low, rounded))
}

/** Next target after one +/− step, or null when it would leave the trainer range. */
export function freeRideErgStepTarget(
  currentWatts: number,
  direction: 1 | -1,
  range: FitnessMachinePowerRange | null | undefined,
) {
  const limits = range ? bounds(range) : null
  if (!limits) return null
  const snapped =
    Math.round(currentWatts / freeRideErgStepWatts) * freeRideErgStepWatts
  const next =
    snapped === currentWatts
      ? currentWatts + direction * freeRideErgStepWatts
      : direction > 0
        ? Math.ceil(currentWatts / freeRideErgStepWatts) * freeRideErgStepWatts
        : Math.floor(currentWatts / freeRideErgStepWatts) * freeRideErgStepWatts
  return next >= limits.low && next <= limits.high ? next : null
}
