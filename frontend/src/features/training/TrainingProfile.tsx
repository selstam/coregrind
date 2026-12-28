import { formatDuration } from '@coregrind/workout-core'
import {
  trainingChartAxis,
  trainingPowerAxes,
  type trainingProfile,
} from './presentation'
import { RecordedTrace, TrainingChart } from './TrainingChart'
import { TrainingTargets } from './TrainingTargets'
import type { RecordedChartTrace } from './telemetry'

export function TrainingProfile({
  profile,
  elapsed,
  durationSeconds,
  power,
  reserveRightAxis,
  dataLabel = 'Sensor data',
  review,
}: {
  profile: ReturnType<typeof trainingProfile> | null
  elapsed: number
  durationSeconds: number
  power: RecordedChartTrace
  reserveRightAxis: boolean
  dataLabel?: string
  review?: { showTimeAxis: boolean }
}) {
  const hasPower = power.points.length > 0
  const profileLimit = review
    ? 'The workout target profile is too large to display.'
    : 'The target profile is too large for the Compact view.'
  if (!profile && !hasPower) return null
  if (profile?.tooLarge && !hasPower)
    return (
      <p className="studio-muted">
        {profileLimit}
        {!review && ' Current targets and progress remain available.'}
      </p>
    )
  const observedMaximum = Math.max(100, power.maximum * 1.1)
  const powerAxis = trainingChartAxis(observedMaximum)
  const { axis, sensorAxis } = profile
    ? trainingPowerAxes(profile, observedMaximum)
    : { axis: powerAxis, sensorAxis: powerAxis }
  return (
    <div className="training-profile-group">
      {profile?.tooLarge && (
        <p className="studio-muted">
          {profileLimit} Recorded power is shown below.
        </p>
      )}
      <TrainingChart
        axis={{ ...axis, unit: profile?.unit === 'ftp' ? '% FTP' : 'W' }}
        rightAxis={
          hasPower && profile?.unit === 'ftp'
            ? { ...sensorAxis, unit: 'W' }
            : undefined
        }
        reserveRightAxis={reserveRightAxis}
        durationSeconds={durationSeconds}
        elapsed={elapsed}
        review={review && { title: 'Power', ...review }}
        label={
          profile
            ? `Workout target profile in ${profile.unit === 'ftp' ? 'percent FTP' : 'watts'}, ${formatDuration(durationSeconds)}.${hasPower ? ` The power line connects available readings across gaps. ${dataLabel}.` : ' Sensor power is unavailable.'}`
            : `Recorded power in watts. The power line connects available readings across gaps. ${dataLabel}.`
        }
        legend={
          review ? (
            <>
              {hasPower && (
                <span className="activity-chart__power">Actual power</span>
              )}
              {!!profile?.segments.some((segment) => segment.a !== null) && (
                <span className="activity-chart__target">Workout target</span>
              )}
            </>
          ) : hasPower ? (
            <span className="training-trace-power">Power</span>
          ) : undefined
        }
      >
        {profile && (
          <TrainingTargets profile={profile} maximum={axis.maximum} />
        )}
        {hasPower && (
          <RecordedTrace
            {...power}
            maximum={sensorAxis.maximum}
            durationSeconds={durationSeconds}
            color={
              review
                ? 'var(--cg-telemetry-activity-power)'
                : 'var(--cg-telemetry-power)'
            }
          />
        )}
      </TrainingChart>
    </div>
  )
}
