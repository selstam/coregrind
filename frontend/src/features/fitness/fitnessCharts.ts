/** A round axis limit at or above the value: 1, 2, 2.5 or 5 times a power of ten. */
export function niceMaximum(value: number) {
  if (!(value > 0)) return 10
  const magnitude = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 2.5, 5])
    if (value <= step * magnitude) return step * magnitude
  return 10 * magnitude
}

export function durationLabel(seconds: number) {
  if (seconds < 60) return `${seconds} s`
  if (seconds < 3600)
    return seconds % 60 === 0
      ? `${seconds / 60} min`
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} min`
  const minutes = seconds / 60
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`
}

/** The local calendar date <paramref name="days"/> days before <paramref name="now"/>, as yyyy-mm-dd. */
export function isoDaysAgo(days: number, now = new Date()) {
  return new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - days),
  )
    .toISOString()
    .slice(0, 10)
}
