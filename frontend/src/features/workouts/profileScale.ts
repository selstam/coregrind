/** Fit a workout power axis just above its highest convertible target. */
export function profileScale(
  targets: readonly (number | null)[],
  unit: 'ftp' | 'watts',
): number {
  const peak = Math.max(
    0,
    ...targets.filter((value): value is number => value !== null),
  )
  if (peak <= 0) return unit === 'ftp' ? 1.5 : 200

  const step = unit === 'ftp' ? 0.1 : 20
  return Math.ceil((peak * 1.05) / step) * step
}
