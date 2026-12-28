import {
  trainingChartX,
  trainingChartY,
  type trainingProfile,
} from './presentation'

export function TrainingTargets({
  profile,
  maximum,
  opacity = 0.7,
}: {
  profile: Pick<
    ReturnType<typeof trainingProfile>,
    'segments' | 'durationSeconds'
  >
  maximum: number
  opacity?: number
}) {
  return (
    <g aria-hidden="true">
      {profile.segments.map((segment) => {
        const color =
          segment.zone === null
            ? 'var(--cg-telemetry-target-power)'
            : `var(--cg-zone-${segment.zone})`
        const left = trainingChartX(segment.start, profile.durationSeconds)
        const right = trainingChartX(segment.end, profile.durationSeconds)
        if (segment.a === null || segment.b === null)
          return (
            <rect
              key={segment.key}
              x={left}
              y="115"
              width={Math.max(0.1, right - left - 0.6)}
              height="15"
              fill="var(--cg-text-muted)"
              opacity=".3"
            />
          )
        const lower =
          segment.minimum === null
            ? 130
            : trainingChartY(segment.minimum, maximum)
        const from = trainingChartY(segment.a, maximum)
        const to = trainingChartY(segment.b, maximum)
        return (
          <path
            key={segment.key}
            d={`M${left} ${lower} V${from} L${right} ${to} V${lower}Z`}
            fill={color}
            opacity={opacity}
          />
        )
      })}
    </g>
  )
}
