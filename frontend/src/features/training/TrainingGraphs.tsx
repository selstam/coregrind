import { lazy, Suspense, useMemo } from 'react'
import type { SessionSnapshot } from '@coregrind/workout-core'
import {
  recordedChartTrace,
  telemetryKind,
  type ActivityTelemetry,
  type RecordedChartTrace,
  type RecordedSensorSample,
} from './telemetry'
import {
  trainingChartAxis,
  trainingHeartRateAxis,
  trainingProfile,
} from './presentation'
import { RecordedTrace, TrainingChart } from './TrainingChart'
import { TrainingProfile } from './TrainingProfile'
import './activityDetails.css'

const emptySamples: readonly RecordedSensorSample[] = []
// Loaded only on a ride page, so live workout charts never load ECharts (ADR 0045).
const RideCharts = lazy(() =>
  import('./RideCharts').then(({ RideCharts }) => ({ default: RideCharts })),
)

export interface WorkoutChartData {
  profile: ReturnType<typeof trainingProfile> | null
  power: RecordedChartTrace
  heartRate: RecordedChartTrace
  cadence: RecordedChartTrace
}

export function TrainingGraphs({
  snapshot,
  elapsed,
  durationSeconds: plannedDurationSeconds,
  telemetry,
  review = false,
  exportActivity,
}: {
  snapshot: SessionSnapshot
  elapsed: number
  durationSeconds: number | null
  telemetry?: ActivityTelemetry
  review?: boolean
  exportActivity?: { id: string; name: string }
}) {
  const samples = telemetry?.samples ?? emptySamples
  const durationSeconds = plannedDurationSeconds ?? Math.max(1, elapsed)
  const profile = useMemo(
    () =>
      snapshot.workout &&
      trainingProfile(
        { ...snapshot, workout: snapshot.workout },
        snapshot.activeSeconds,
        !review,
      ),
    [snapshot, review],
  )
  const traces = useMemo(
    () => ({
      power: recordedChartTrace(samples, 'powerWatts'),
      heartRate: recordedChartTrace(samples, 'heartRateBpm'),
      cadence: recordedChartTrace(samples, 'cadenceRpm'),
    }),
    [samples],
  )
  const chartData = useMemo(() => ({ profile, ...traces }), [profile, traces])
  if (
    !profile &&
    !traces.heartRate.points.length &&
    !traces.cadence.points.length &&
    !traces.power.points.length
  )
    return null
  // A finished ride uses the ECharts graphs; a live workout keeps the light native SVG chart (ADR 0045).
  if (review)
    return (
      <div className="training-graphs activity-charts">
        <Suspense fallback={<p role="status">Loading chart…</p>}>
          <RideCharts
            data={chartData}
            durationSeconds={durationSeconds}
            samples={samples}
            exportActivity={exportActivity}
          />
        </Suspense>
      </div>
    )
  return (
    <div className="training-graphs">
      <WorkoutChartPlots
        data={chartData}
        elapsed={elapsed}
        durationSeconds={durationSeconds}
        dataLabel={telemetryKind(telemetry)}
        reserveRightAxis={samples.length > 0}
      />
    </div>
  )
}

export function WorkoutChartPlots({
  data,
  elapsed,
  durationSeconds,
  dataLabel = 'Recorded sensor readings',
  review = false,
  reserveRightAxis = review,
}: {
  data: WorkoutChartData
  elapsed: number
  durationSeconds: number
  dataLabel?: string
  review?: boolean
  reserveRightAxis?: boolean
}) {
  const { profile, power, heartRate, cadence } = data
  const hasHeartRate = heartRate.points.length > 0
  const hasCadence = cadence.points.length > 0
  const showSecondary = hasHeartRate || hasCadence
  const cadenceOnly = review && !hasHeartRate
  // Shared rides get their traces from the server, which may not send a minimum.
  const heartRateMinimum = Number.isFinite(heartRate.minimum)
    ? heartRate.minimum
    : heartRate.points.reduce(
        (minimum, point) => Math.min(minimum, point.value),
        heartRate.maximum,
      )
  const hrAxis =
    review && hasHeartRate
      ? trainingHeartRateAxis(heartRateMinimum, heartRate.maximum)
      : trainingChartAxis(Math.max(160, heartRate.maximum * 1.1))
  const cadenceAxis = trainingChartAxis(Math.max(100, cadence.maximum * 1.1))
  return (
    <>
      <TrainingProfile
        profile={profile}
        elapsed={elapsed}
        durationSeconds={durationSeconds}
        power={power}
        dataLabel={dataLabel}
        reserveRightAxis={reserveRightAxis}
        review={review ? { showTimeAxis: !showSecondary } : undefined}
      />
      {showSecondary && (
        <TrainingChart
          axis={
            cadenceOnly
              ? { ...cadenceAxis, unit: 'rpm' }
              : { ...hrAxis, unit: 'bpm' }
          }
          rightAxis={
            !review || (hasHeartRate && hasCadence)
              ? { ...cadenceAxis, unit: 'rpm' }
              : undefined
          }
          reserveRightAxis={review}
          durationSeconds={durationSeconds}
          elapsed={elapsed}
          review={review ? { showTimeAxis: true } : undefined}
          label={`Recorded ${!review || (hasHeartRate && hasCadence) ? 'heart rate and cadence, on independent BPM and RPM scales' : hasHeartRate ? 'heart rate' : 'cadence'}. Lines connect available readings across gaps.${review ? '' : ` ${dataLabel}.`}`}
          legend={
            <>
              {(!review || hasHeartRate) && (
                <span className="training-trace-hr">
                  {review ? 'Heart rate' : 'HR'}
                </span>
              )}
              {(!review || hasCadence) && (
                <span className="training-trace-cadence">Cadence</span>
              )}
            </>
          }
        >
          <RecordedTrace
            {...heartRate}
            axisMinimum={hrAxis.minimum}
            maximum={hrAxis.maximum}
            durationSeconds={durationSeconds}
            color="var(--cg-telemetry-heart-rate)"
          />
          <RecordedTrace
            {...cadence}
            axisMinimum={cadenceAxis.minimum}
            maximum={cadenceAxis.maximum}
            durationSeconds={durationSeconds}
            color="var(--cg-telemetry-cadence)"
          />
        </TrainingChart>
      )}
    </>
  )
}
