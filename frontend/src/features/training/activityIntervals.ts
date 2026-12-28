import {
  convertTarget,
  endsInFreeSpin,
  isFixedRampStep,
  targetAt,
  type Compilation,
  type SessionSnapshot,
  type Target,
} from '@coregrind/workout-core'
import type { SensorMetric } from '@coregrind/trainer-core'
import { PowerLoad } from './powerLoad'
import {
  contiguous,
  metricSamples,
  sensorStatistics,
  type RecordedSensorSample,
} from './telemetry'

/** Split valid measurement spans at interval boundaries without bridging gaps. */
function intervalStream(
  samples: readonly RecordedSensorSample[],
  metric: SensorMetric,
) {
  const stream = metricSamples(samples, metric)
  let index = 0
  const boundarySample = (seconds: number) => {
    const previous = stream[index - 1]
    const next = stream[index]
    if (!previous || !next || !contiguous(previous, next)) return []
    const a = previous[metric]
    const b = next[metric]
    if (a == null || b == null) return []
    const fraction =
      (seconds - previous.activeSeconds) /
      (next.activeSeconds - previous.activeSeconds)
    return [
      { ...previous, activeSeconds: seconds, [metric]: a + (b - a) * fraction },
    ]
  }
  return (start: number, end: number) => {
    while (index < stream.length && stream[index].activeSeconds < start) index++
    const first = index
    const startBoundary =
      stream[index]?.activeSeconds === start ? [] : boundarySample(start)
    while (index < stream.length && stream[index].activeSeconds < end) index++
    return [
      ...startBoundary,
      ...stream.slice(first, index),
      ...boundarySample(end),
    ]
  }
}

export function activityIntervals(
  plan: Compilation,
  snapshot: SessionSnapshot,
  samples: readonly RecordedSensorSample[],
) {
  const readPower = intervalStream(samples, 'powerWatts')
  const readHeartRate = intervalStream(samples, 'heartRateBpm')
  const readCadence = intervalStream(samples, 'cadenceRpm')
  const changes = snapshot.events.filter(
    (event) =>
      event.type === 'intensity' && event.intensityPercent !== undefined,
  )
  let nextChange = 0
  let intensity = snapshot.initialIntensityPercent

  const performedEnd = endsInFreeSpin(snapshot)
    ? snapshot.rampEnd!.activeSeconds
    : snapshot.activeSeconds
  return plan.occurrences
    .filter(({ offsetSeconds }) => offsetSeconds < performedEnd)
    .map((occurrence) => {
      const { interval, offsetSeconds: start } = occurrence
      const plannedSeconds = interval.durationSeconds!
      const end = Math.min(start + plannedSeconds, performedEnd)
      const powerSamples = readPower(start, end)
      const power = sensorStatistics(powerSamples, 'powerWatts')
      const target = interval.power
      const toWatts = (value: number | null) =>
        convertTarget(value, target?.unit, 'watts', snapshot.ftpWatts)
      const startWatts = toWatts(targetAt(target, 0))
      const endWatts = toWatts(targetAt(target, 1))
      let targetWatts: Target | undefined
      let deltaWatts: number | null = null
      if (target && startWatts !== null && endWatts !== null) {
        targetWatts =
          target.start !== undefined
            ? { unit: 'watts', start: startWatts, end: endWatts }
            : target.minimum !== undefined
              ? {
                  unit: 'watts',
                  minimum: toWatts(target.minimum)!,
                  maximum: toWatts(target.maximum!)!,
                }
              : { unit: 'watts', target: startWatts }

        const fixedRamp = isFixedRampStep(snapshot.workout, interval.id)
        const slope = (endWatts - startWatts) / plannedSeconds
        let targetJoules = 0
        for (let i = 1; i < powerSamples.length; i++) {
          const previous = powerSamples[i - 1]
          const current = powerSamples[i]
          if (
            previous.powerWatts == null ||
            current.powerWatts == null ||
            !contiguous(previous, current)
          )
            continue
          let cursor = previous.activeSeconds
          const integrateTo = (until: number) => {
            const midpoint = (cursor + until) / 2
            targetJoules +=
              (startWatts + slope * (midpoint - start)) *
              (fixedRamp ? 1 : intensity / 100) *
              (until - cursor)
            cursor = until
          }
          while (
            nextChange < changes.length &&
            changes[nextChange].activeSeconds < current.activeSeconds
          ) {
            const change = changes[nextChange++]
            if (change.activeSeconds > cursor) integrateTo(change.activeSeconds)
            intensity = change.intensityPercent!
          }
          integrateTo(current.activeSeconds)
        }
        if (power.integral !== null)
          deltaWatts = (power.integral - targetJoules) / power.coveredSeconds
      }

      return {
        occurrence,
        durationSeconds: end - start,
        targetWatts,
        deltaWatts,
        power,
        normalizedPowerWatts: new PowerLoad(powerSamples).metrics(null)
          .normalizedPowerWatts,
        heartRate: sensorStatistics(readHeartRate(start, end), 'heartRateBpm'),
        cadence: sensorStatistics(readCadence(start, end), 'cadenceRpm'),
      }
    })
}
