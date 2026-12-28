import { memo, useMemo } from 'react'
import { formatDuration } from '@coregrind/workout-core'
import { TrainingChart } from '../training/TrainingChart'
import { TrainingTargets } from '../training/TrainingTargets'
import {
  trainingChartAxis,
  trainingChartX,
  trainingChartY,
} from '../training/presentation'
import type { LivePowerPoint, TargetSegment } from './contracts'

export const LivePowerChart = memo(function LivePowerChart({
  trace,
  segments,
  elapsedSeconds,
}: {
  trace: LivePowerPoint[]
  segments: TargetSegment[] | null
  elapsedSeconds: number
}) {
  const durationSeconds =
    segments?.at(-1)?.endSeconds ??
    Math.max(60, Math.ceil(elapsedSeconds / 60) * 60)
  const profile = useMemo(
    () =>
      segments && {
        durationSeconds,
        segments: segments.map(
          ({ endSeconds, startWatts, endWatts, zone }, index) => ({
            key: String(endSeconds),
            start: segments[index - 1]?.endSeconds ?? 0,
            end: endSeconds,
            a: startWatts,
            b: endWatts,
            minimum: null,
            zone: zone ?? null,
          }),
        ),
      },
    [segments, durationSeconds],
  )
  const targetPeak =
    profile?.segments.reduce<number | null>(
      (peak, { a, b }) =>
        a === null || b === null ? peak : Math.max(peak ?? 0, a, b),
      null,
    ) ?? null
  const observedPeak = trace.reduce<number | null>(
    (peak, { powerWatts }) =>
      powerWatts === null ? peak : Math.max(peak ?? 0, powerWatts),
    null,
  )
  const axis = trainingChartAxis(
    Math.max(100, targetPeak ?? 0, observedPeak ?? 0) * 1.1,
  )
  const strokes: string[] = []
  const starts: string[] = []
  let connected = false
  for (const point of trace) {
    if (point.powerWatts === null) {
      connected = false
      continue
    }
    const position = `${trainingChartX(point.elapsedSeconds, durationSeconds)} ${trainingChartY(point.powerWatts, axis.maximum)}`
    if (!connected || point.breakBefore) {
      strokes.push(`M${position}`)
      starts.push(`M${position} h.01`)
    } else strokes.push(`L${position}`)
    connected = true
  }
  const label = profile
    ? 'Workout target wattage by interval with live power'
    : 'Live power over elapsed time'

  return (
    <div className="social-chart">
      <TrainingChart
        axis={{ ...axis, unit: 'W' }}
        durationSeconds={durationSeconds}
        elapsed={elapsedSeconds}
        label={label}
        legend={
          <>
            <span className="training-trace-power">Power</span>
            {targetPeak !== null && (
              <span className="social-chart__target">Target power</span>
            )}
          </>
        }
      >
        {profile && (
          <TrainingTargets profile={profile} maximum={axis.maximum} />
        )}
        {observedPeak !== null && (
          <g className="social-chart__power" aria-hidden="true">
            <path d={strokes.join(' ')} vectorEffect="non-scaling-stroke" />
            <path
              d={starts.join(' ')}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )}
      </TrainingChart>
      <div className="social-chart__time" aria-hidden="true">
        <span>0:00</span>
        <span>{formatDuration(durationSeconds)}</span>
      </div>
      {profile && targetPeak === null && (
        <p className="social-chart__note">Target watts unavailable</p>
      )}
    </div>
  )
})
