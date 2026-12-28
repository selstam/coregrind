/** Steady speed where rolling resistance and air drag balance rider power. */
export function virtualSpeedMetersPerSecond(
  powerWatts: number | null,
  riderWeightKg: number | null,
): number | null {
  if (powerWatts === null || !Number.isFinite(powerWatts) || powerWatts < 0)
    return null
  if (powerWatts === 0) return 0

  const totalWeightKg = (riderWeightKg ?? 80) + 10
  const rollingForceNewtons = 0.004 * totalWeightKg * 9.80665
  const airDragFactor = 0.5 * 1.225 * 0.32
  const wheelPowerWatts = 0.97 * powerWatts

  let lower = 0
  let upper = Math.cbrt(wheelPowerWatts / airDragFactor)
  for (let iteration = 0; iteration < 24; iteration++) {
    const speed = (lower + upper) / 2
    const requiredWatts =
      rollingForceNewtons * speed + airDragFactor * speed ** 3
    if (requiredWatts < wheelPowerWatts) lower = speed
    else upper = speed
  }
  return (lower + upper) / 2
}
