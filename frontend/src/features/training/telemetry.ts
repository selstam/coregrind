import {
  sensorFreshnessMilliseconds,
  virtualSpeedMetersPerSecond,
  type SensorReading,
  type SensorSource,
  type SensorMetric,
} from '@coregrind/trainer-core'

type RecordedMetric = SensorMetric | 'speedMetersPerSecond'
export type RecordedSensorSource = Omit<SensorSource, 'metrics'> & {
  metrics: RecordedMetric[]
}

export interface RecordedSensorSample extends Omit<
  SensorReading,
  'monotonicMilliseconds'
> {
  activeSeconds: number
  continuityId: string
  speedMetersPerSecond?: number | null
  /**
   * Local recordings only: virtual speed was derived from this sample's power. The speed itself
   * is not stored; `withVirtualSpeedSamples` derives it again when the recording leaves the device.
   */
  virtualSpeed?: true
}
export const virtualSpeedSourceId = 'coregrind-virtual-speed-v1'
export interface ActivityTelemetry {
  schemaVersion: 1
  sources: RecordedSensorSource[]
  events: {
    sourceId: string
    type: 'connected' | 'disconnected'
    activeSeconds: number
    atUtc: string
  }[]
  samples: RecordedSensorSample[]
}
export const emptyTelemetry = (): ActivityTelemetry => ({
  schemaVersion: 1,
  sources: [],
  events: [],
  samples: [],
})
export const telemetryKind = (telemetry?: ActivityTelemetry) => {
  const kinds = new Set(telemetry?.sources.map((source) => source.kind))
  return kinds.size > 1
    ? 'Mixed sensor data'
    : kinds.has('virtual')
      ? 'Virtual sensor data'
      : kinds.has('physical')
        ? 'Sensor data'
        : 'No sensor data'
}
const recordedMetricRanges = [
  ['powerWatts', 0, 5000],
  ['heartRateBpm', 1, 255],
  ['cadenceRpm', 0, 300],
  ['speedMetersPerSecond', 0, 30],
] as const

export function validateTelemetry(
  telemetry: ActivityTelemetry | undefined,
  activeSeconds: number,
) {
  if (!telemetry) return
  const fail = () => {
    throw new Error(
      'The saved sensor recording is invalid. Keep browser storage intact for recovery.',
    )
  }
  if (
    telemetry.schemaVersion !== 1 ||
    !Array.isArray(telemetry.sources) ||
    !Array.isArray(telemetry.samples) ||
    !Array.isArray(telemetry.events) ||
    telemetry.sources.length > 128 ||
    telemetry.events.length > 100000
  )
    return fail()
  const sources = new Map<string, RecordedSensorSource>()
  for (const source of telemetry.sources) {
    if (
      !source ||
      typeof source.id !== 'string' ||
      source.id.length > 128 ||
      !source.id ||
      sources.has(source.id) ||
      typeof source.name !== 'string' ||
      source.name.length > 160 ||
      !['virtual', 'physical'].includes(source.kind) ||
      !Array.isArray(source.metrics) ||
      !source.metrics.length ||
      new Set(source.metrics).size !== source.metrics.length ||
      source.metrics.some(
        (metric) => !recordedMetricRanges.some(([known]) => known === metric),
      )
    )
      return fail()
    sources.set(source.id, source)
  }
  let previous = -1
  for (const sample of telemetry.samples) {
    if (
      !sample ||
      !sources.has(sample.sourceId) ||
      !Number.isFinite(sample.activeSeconds) ||
      sample.activeSeconds < previous ||
      sample.activeSeconds > activeSeconds ||
      sample.activeSeconds < 0 ||
      typeof sample.observedAtUtc !== 'string' ||
      !sample.observedAtUtc.endsWith('Z') ||
      !Number.isFinite(Date.parse(sample.observedAtUtc)) ||
      typeof sample.continuityId !== 'string' ||
      !sample.continuityId ||
      sample.continuityId.length > 64
    )
      return fail()
    if (
      sample.virtualSpeed !== undefined &&
      (sample.virtualSpeed !== true ||
        sample.powerWatts == null ||
        !sources.has(virtualSpeedSourceId))
    )
      return fail()
    for (const [metric, min, max] of recordedMetricRanges) {
      const value = sample[metric]
      if (metric === 'speedMetersPerSecond' && value === undefined) continue
      if (
        value !== null &&
        (typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < min ||
          value > max ||
          !sources.get(sample.sourceId)!.metrics.includes(metric))
      )
        return fail()
    }
    previous = sample.activeSeconds
  }
  for (const event of telemetry.events)
    if (
      !event ||
      !sources.has(event.sourceId) ||
      !['connected', 'disconnected'].includes(event.type) ||
      !Number.isFinite(event.activeSeconds) ||
      event.activeSeconds < 0 ||
      event.activeSeconds > activeSeconds ||
      typeof event.atUtc !== 'string' ||
      !event.atUtc.endsWith('Z') ||
      !Number.isFinite(Date.parse(event.atUtc))
    )
      return fail()
}

/** A virtual speed sample, as stored before R1-2 and as sent to the server. */
function virtualSpeedSample(
  sample: RecordedSensorSample,
  speedMetersPerSecond: number,
  continuityId: string,
): RecordedSensorSample {
  return {
    sourceId: virtualSpeedSourceId,
    observedAtUtc: sample.observedAtUtc,
    activeSeconds: sample.activeSeconds,
    continuityId,
    powerWatts: null,
    heartRateBpm: null,
    cadenceRpm: null,
    speedMetersPerSecond,
  }
}

/** At least the characters one derived speed sample adds to the JSON recording for this sample. */
export function virtualSpeedSampleCharacters(
  sample: RecordedSensorSample,
  weightKg: number | null,
) {
  if (!sample.virtualSpeed) return 0
  const speed = virtualSpeedMetersPerSecond(sample.powerWatts, weightKg)
  return speed === null
    ? 0
    : JSON.stringify(
        virtualSpeedSample(sample, speed, 'virtual-speed-999999999'),
      ).length + 1
}

/** A power reading this much early still counts as the next second's for derived speed. */
const speedJitterToleranceSeconds = 0.25
const speedGapSeconds = sensorFreshnessMilliseconds / 1000

/**
 * Counts, as samples are stored, at most how many derived speed samples
 * `withVirtualSpeedSamples` adds for them, so the recording budget matches the upload. A new
 * speed run counts two (its first reading and the reading that ends it), a reading due a second
 * later counts one, or two when it also needs the reading before a long gap. Marked samples of
 * a source must be counted in recording order.
 */
export class VirtualSpeedCounter {
  private run?: {
    sourceId: string
    continuityId: string
    last: number
    due: number
  }

  count(sample: RecordedSensorSample, weightKg: number | null) {
    const speed = sample.virtualSpeed
      ? virtualSpeedMetersPerSecond(sample.powerWatts, weightKg)
      : null
    const run = this.run
    if (speed === null) {
      if (run?.sourceId === sample.sourceId) this.run = undefined
      return 0
    }
    const t = sample.activeSeconds
    if (
      !run ||
      run.sourceId !== sample.sourceId ||
      run.continuityId !== sample.continuityId
    ) {
      this.run = {
        sourceId: sample.sourceId,
        continuityId: sample.continuityId,
        last: t,
        due: t + 1 - speedJitterToleranceSeconds,
      }
      return 2
    }
    if (t < run.due) return 0
    const count = t - run.last > speedGapSeconds ? 2 : 1
    run.last = t
    run.due = Math.max(run.due + 1, t + 1 - speedJitterToleranceSeconds)
    return count
  }
}

/**
 * The portable form of a local recording, as the server, FIT export and JSON export expect it.
 * Speed is derived from the stored power readings that are marked `virtualSpeed`, as samples of
 * the virtual speed source right after their power reading, at most one per second: the first
 * reading of a run, then the first reading due a second later (or 0.75 s after the last, as
 * thinning does). The last reading of a run and the reading before a gap longer than 2.5 s also
 * get one, so speed and distance coverage do not shrink. A run, and the speed's continuity, ends
 * when the power source or its continuity changes or a power reading has no derived speed, as
 * it did when it was recorded. The result is deterministic, so a retried upload sends the same
 * document.
 */
export function withVirtualSpeedSamples(
  telemetry: ActivityTelemetry,
  weightKg: number | null,
): ActivityTelemetry {
  if (!telemetry.samples.some((sample) => sample.virtualSpeed))
    return telemetry
  // Which marked readings get a speed sample, and its continuity.
  const speeds = new Map<number, { speed: number; continuityId: string }>()
  let run:
    | {
        sourceId: string
        continuityId: string
        speedContinuityId: string
        last: number
        due: number
        pending?: { index: number; speed: number }
      }
    | undefined
  let segment = 0
  const emit = (index: number, speed: number) =>
    speeds.set(index, { speed, continuityId: run!.speedContinuityId })
  const endRun = () => {
    if (run?.pending) emit(run.pending.index, run.pending.speed)
    run = undefined
  }
  telemetry.samples.forEach((sample, index) => {
    const speed = sample.virtualSpeed
      ? virtualSpeedMetersPerSecond(sample.powerWatts, weightKg)
      : null
    if (speed === null) {
      if (run?.sourceId === sample.sourceId) endRun()
      return
    }
    const t = sample.activeSeconds
    if (
      !run ||
      run.sourceId !== sample.sourceId ||
      run.continuityId !== sample.continuityId
    ) {
      endRun()
      run = {
        sourceId: sample.sourceId,
        continuityId: sample.continuityId,
        speedContinuityId: `virtual-speed-${++segment}`,
        last: t,
        due: t + 1 - speedJitterToleranceSeconds,
      }
      emit(index, speed)
    } else if (t >= run.due) {
      if (run.pending && t - run.last > speedGapSeconds)
        emit(run.pending.index, run.pending.speed)
      emit(index, speed)
      run.last = t
      run.due = Math.max(run.due + 1, t + 1 - speedJitterToleranceSeconds)
      run.pending = undefined
    } else {
      run.pending = { index, speed }
    }
  })
  endRun()
  const samples: RecordedSensorSample[] = []
  telemetry.samples.forEach((sample, index) => {
    const { virtualSpeed: _marker, ...stored } = sample
    void _marker
    samples.push(stored)
    const derived = speeds.get(index)
    if (derived)
      samples.push(virtualSpeedSample(sample, derived.speed, derived.continuityId))
  })
  return { ...telemetry, samples }
}

export function contiguous(a: RecordedSensorSample, b: RecordedSensorSample) {
  return (
    a.sourceId === b.sourceId &&
    a.continuityId === b.continuityId &&
    b.activeSeconds > a.activeSeconds &&
    b.activeSeconds - a.activeSeconds <= sensorFreshnessMilliseconds / 1000
  )
}

/** Ignore unrelated devices without filling missing values from this metric's source. */
export function metricSamples(
  samples: readonly RecordedSensorSample[],
  metric: SensorMetric,
) {
  let source: string | undefined
  return samples.filter((sample) => {
    if (sample[metric] != null) {
      source = sample.sourceId
      return true
    }
    return sample.sourceId === source
  })
}

export interface RecordedChartTrace {
  points: readonly { seconds: number; value: number }[]
  minimum: number
  maximum: number
  showLatest: boolean
}

export function recordedChartTrace(
  samples: readonly RecordedSensorSample[],
  metric: 'powerWatts' | 'heartRateBpm' | 'cadenceRpm',
): RecordedChartTrace {
  const stream = metricSamples(samples, metric)
  const points = stream.flatMap((sample) => {
    const value = sample[metric]
    return value == null ? [] : [{ seconds: sample.activeSeconds, value }]
  })
  return {
    points,
    minimum: points.reduce(
      (minimum, point) => Math.min(minimum, point.value),
      points.length ? Infinity : 0,
    ),
    maximum: points.reduce((maximum, point) => Math.max(maximum, point.value), 0),
    showLatest: stream.at(-1)?.[metric] != null,
  }
}

/** Version 2: per-metric trapezoidal integration over observed, contiguous coverage. */
export function sensorStatistics(
  samples: readonly RecordedSensorSample[],
  metric: SensorMetric,
) {
  samples = metricSamples(samples, metric)
  let integral = 0,
    coveredSeconds = 0,
    minimum: number | null = null,
    maximum: number | null = null
  for (let i = 0; i < samples.length; i++) {
    const current = samples[i],
      value = current[metric]
    if (value != null) {
      minimum = minimum === null ? value : Math.min(minimum, value)
      maximum = maximum === null ? value : Math.max(maximum, value)
    }
    const previous = samples[i - 1]
    if (
      !previous ||
      !contiguous(previous, current) ||
      previous[metric] == null ||
      value == null
    )
      continue
    const delta = current.activeSeconds - previous.activeSeconds
    integral += ((previous[metric]! + value) / 2) * delta
    coveredSeconds += delta
  }
  return {
    average: coveredSeconds > 0 ? integral / coveredSeconds : null,
    minimum,
    maximum,
    coveredSeconds,
    integral: coveredSeconds > 0 ? integral : null,
  }
}
