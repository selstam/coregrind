import type { SensorMetric } from '@coregrind/trainer-core'
import type { trainingProfile } from './presentation'
import { contiguous, type RecordedSensorSample } from './telemetry'

export function recordedValueAt(
  stream: readonly RecordedSensorSample[],
  metric: SensorMetric,
  seconds: number,
) {
  let low = 0
  let high = stream.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (stream[middle].activeSeconds < seconds) low = middle + 1
    else high = middle
  }
  const next = stream[low]
  if (next?.activeSeconds === seconds) return next[metric] ?? null
  const previous = stream[low - 1]
  if (
    !previous ||
    !next ||
    !contiguous(previous, next) ||
    previous[metric] == null ||
    next[metric] == null
  )
    return null
  const nearest =
    seconds - previous.activeSeconds <= next.activeSeconds - seconds
      ? previous
      : next
  return nearest[metric] ?? null
}

export function chartTargetAt(
  profile: ReturnType<typeof trainingProfile> | null,
  seconds: number,
) {
  if (!profile) return null
  const segment =
    profile.segments.find(
      ({ start, end }) => start <= seconds && seconds < end,
    ) ??
    (seconds === profile.durationSeconds &&
    profile.segments.at(-1)?.end === seconds
      ? profile.segments.at(-1)
      : undefined)
  if (!segment || segment.a === null || segment.b === null) return null
  const maximum =
    segment.a +
    ((segment.b - segment.a) * (seconds - segment.start)) /
      (segment.end - segment.start)
  return { minimum: segment.minimum, maximum, unit: profile.unit }
}
