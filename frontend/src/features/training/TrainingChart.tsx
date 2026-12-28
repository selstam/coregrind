import { memo, type ReactNode } from 'react'
import { formatDuration } from '@coregrind/workout-core'
import {
  trainingChartX,
  trainingChartY,
  type trainingChartAxis,
} from './presentation'

type Axis = Omit<ReturnType<typeof trainingChartAxis>, 'minimum'> & {
  minimum?: number
  unit: string
}

function Scale({ axis }: { axis: Axis }) {
  return (
    <div className="training-profile__scale" aria-hidden="true">
      <span className="training-profile__unit">{axis.unit}</span>
      {axis.ticks.map((tick) => (
        <span
          key={tick.label}
          style={{
            top: `${(trainingChartY(tick.value, axis.maximum, axis.minimum) / 145) * 100}%`,
          }}
        >
          {tick.label}
        </span>
      ))}
    </div>
  )
}

export function TrainingChart({
  axis,
  rightAxis,
  reserveRightAxis = false,
  durationSeconds,
  elapsed,
  label,
  legend,
  review,
  children,
}: {
  axis: Axis
  rightAxis?: Axis
  reserveRightAxis?: boolean
  durationSeconds: number
  elapsed: number
  label: string
  legend?: ReactNode
  review?: { title?: string; showTimeAxis: boolean }
  children: ReactNode
}) {
  const timeTicks = []
  if (review) {
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
    const minimumStep = durationSeconds / 12
    const step =
      steps.find((value) => value >= minimumStep) ??
      Math.ceil(minimumStep / 3600) * 3600
    for (let second = 0; second <= durationSeconds - step * 0.8; second += step)
      timeTicks.push(second)
    timeTicks.push(durationSeconds)
  }
  const legendContent = legend && (
    <div className="training-profile__legend">{legend}</div>
  )
  return (
    <figure className="training-profile" aria-label={label}>
      {review && (review.title || legend) && (
        <figcaption className="activity-chart__caption">
          {review.title && <strong>{review.title}</strong>}
          {legendContent}
        </figcaption>
      )}
      <div
        className={`training-profile__chart${rightAxis || reserveRightAxis ? ' training-profile__chart--dual' : ''}`}
      >
        <Scale axis={axis} />
        <div className="training-profile__plot">
          {!review && legendContent}
          <svg
            viewBox="0 0 1000 145"
            role="img"
            aria-label={`${label} Left scale: ${axis.ticks[0].label} to ${axis.ticks.at(-1)!.label} ${axis.unit}.${rightAxis ? ` Right scale: ${rightAxis.ticks[0].label} to ${rightAxis.ticks.at(-1)!.label} ${rightAxis.unit}.` : ''}${review ? ` Active time: 0:00 to ${formatDuration(durationSeconds)}.` : ''}`}
            preserveAspectRatio="none"
          >
            {children}
            <g className="training-profile__grid" aria-hidden="true">
              {axis.ticks.map((tick) => (
                <line
                  key={tick.label}
                  x1="0"
                  x2="1000"
                  y1={trainingChartY(tick.value, axis.maximum, axis.minimum)}
                  y2={trainingChartY(tick.value, axis.maximum, axis.minimum)}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {(review ? timeTicks : [0]).map((second) => (
                <line
                  key={second}
                  x1={trainingChartX(second, durationSeconds)}
                  x2={trainingChartX(second, durationSeconds)}
                  y1="22"
                  y2="130"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </g>
            {(!review || elapsed < durationSeconds) && (
              <line
                x1={trainingChartX(elapsed, durationSeconds)}
                x2={trainingChartX(elapsed, durationSeconds)}
                y1="22"
                y2="130"
                stroke="var(--cg-text-primary)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {review?.showTimeAxis && (
            <div className="activity-chart__time-axis" aria-hidden="true">
              <div>
                {timeTicks.map((second) => (
                  <span
                    key={second}
                    style={{ left: `${(second / durationSeconds) * 100}%` }}
                  >
                    {formatDuration(second)}
                  </span>
                ))}
              </div>
              Time
            </div>
          )}
        </div>
        {rightAxis ? (
          <Scale axis={rightAxis} />
        ) : reserveRightAxis ? (
          <div aria-hidden="true" />
        ) : null}
      </div>
    </figure>
  )
}

export const RecordedTrace = memo(function RecordedTrace({
  points,
  axisMinimum = 0,
  maximum,
  durationSeconds,
  color,
  showLatest = false,
}: {
  points: readonly { seconds: number; value: number }[]
  axisMinimum?: number
  maximum: number
  durationSeconds: number
  color: string
  showLatest?: boolean
}) {
  const latest = points.at(-1)
  const stride = Math.max(1, Math.ceil(points.length / 600))
  let path = ''
  for (let i = 0; i < points.length; i++) {
    if (i % stride !== 0 && i !== points.length - 1) continue
    const point = points[i]
    // Readings outside the axis (such as a brief sensor dropout) are drawn at its edge.
    const value = Math.min(maximum, Math.max(axisMinimum, point.value))
    path += `${i === 0 ? 'M' : 'L'}${trainingChartX(point.seconds, durationSeconds)},${trainingChartY(value, maximum, axisMinimum)} `
  }
  return (
    <g aria-hidden="true">
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
      {latest && showLatest && (
        <circle
          cx={trainingChartX(latest.seconds, durationSeconds)}
          cy={trainingChartY(
            Math.min(maximum, Math.max(axisMinimum, latest.value)),
            maximum,
            axisMinimum,
          )}
          r="3"
          fill={color}
        />
      )}
    </g>
  )
})
