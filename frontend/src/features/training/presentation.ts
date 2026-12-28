import {
  effectiveSessionTarget,
  endsInFreeSpin,
  formatTarget,
  isFixedRampStep,
  sessionPlan,
  type SessionSnapshot,
  type Target,
} from '@coregrind/workout-core'

export function formatDockPowerTarget(target: Target | undefined) {
  return target?.unit === 'watts' ? formatTarget(target) : undefined
}

/**
 * Use readable whole-number display ticks while keeping the plot's original units.
 * A missing, non-finite or empty range falls back to a small range above the minimum,
 * so the chart always gets ticks to label.
 */
export function trainingChartAxis(maximum: number, scale = 1, minimum = 0) {
  const low = Number.isFinite(minimum) ? minimum : 0
  const high = Number.isFinite(maximum) && maximum > low ? maximum : low + 10
  const displayMinimum = low * scale
  const displayMaximum = high * scale
  const span = displayMaximum - displayMinimum
  const magnitude = 10 ** Math.floor(Math.log10(span / 4))
  const step =
    [1, 2, 5, 10].find((value) => value * magnitude >= span / 4)! * magnitude
  const first = Math.floor(displayMinimum / step)
  const last = Math.ceil(displayMaximum / step)
  return {
    minimum: (first * step) / scale,
    maximum: (last * step) / scale,
    ticks: Array.from({ length: last - first + 1 }, (_, index) => ({
      value: ((first + index) * step) / scale,
      label: String(Math.round((first + index) * step)),
    })),
  }
}

/**
 * Fit a reviewed ride's heart-rate axis tightly to its recorded range instead of starting at zero:
 * a few beats of padding, then the finest 5/10/20/50 bpm step that keeps the axis to at most six intervals.
 * 99–144 bpm becomes 90–150.
 */
export function trainingHeartRateAxis(minimum: number, maximum: number) {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum))
    return trainingChartAxis(
      Number.isFinite(maximum) ? maximum : Number.NaN,
      1,
      Number.isFinite(minimum) ? minimum : 0,
    )
  const padding = 3
  const low = Math.max(0, Math.min(minimum, maximum) - padding)
  const high = Math.max(minimum, maximum) + padding
  const step =
    [5, 10, 20, 50].find(
      (value) => Math.ceil(high / value) - Math.floor(low / value) <= 6,
    ) ?? 100
  const first = Math.floor(low / step)
  const last = Math.ceil(high / step)
  return {
    minimum: first * step,
    maximum: last * step,
    ticks: Array.from({ length: last - first + 1 }, (_, index) => ({
      value: (first + index) * step,
      label: String((first + index) * step),
    })),
  }
}

export const trainingChartX = (seconds: number, durationSeconds: number) =>
  (seconds / durationSeconds) * 1000
export const trainingChartY = (value: number, maximum: number, minimum = 0) =>
  130 - ((value - minimum) / (maximum - minimum)) * 108

export function trainingPowerZone(ratio: number) {
  const index = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5].findIndex(
    (threshold) => ratio <= threshold,
  )
  return index < 0 ? 7 : index + 1
}

export function trainingPowerAxes(
  profile: ReturnType<typeof trainingProfile>,
  observedMaximum: number | null,
) {
  const axis = trainingChartAxis(
    Math.max(
      profile.maximum,
      profile.unit === 'watts' ? (observedMaximum ?? 0) : 0,
    ),
    profile.unit === 'ftp' ? 100 : 1,
  )
  const sensorAxis =
    profile.unit === 'watts' ? axis : trainingChartAxis(observedMaximum ?? 100)
  return { axis, sensorAxis }
}

export type TrainingProfileSnapshot = Pick<
  SessionSnapshot,
  'ftpWatts' | 'initialIntensityPercent' | 'intensityPercent' | 'rampEnd'
> & {
  workout: NonNullable<SessionSnapshot['workout']>
  events: readonly Pick<
    SessionSnapshot['events'][number],
    'type' | 'activeSeconds' | 'intensityPercent'
  >[]
}

export function trainingProfile(
  snapshot: TrainingProfileSnapshot,
  currentSeconds: number,
  wattsOnly = false,
) {
  const plan = sessionPlan(snapshot)!
  const unit: 'watts' | 'ftp' =
    wattsOnly ||
    snapshot.ftpWatts ||
    plan.occurrences.some((o) => o.interval.power?.unit === 'watts')
      ? 'watts'
      : 'ftp'
  const changes = snapshot.events.filter(
    (e) => e.type === 'intensity' && e.intensityPercent !== undefined,
  )
  if (plan.occurrences.length + changes.length > 2000)
    return {
      durationSeconds: plan.durationSeconds,
      segments: [],
      unit,
      maximum: 1,
      tooLarge: true,
    }
  const intensityAt = (seconds: number) => {
    if (seconds >= currentSeconds) return snapshot.intensityPercent
    let value = snapshot.initialIntensityPercent
    for (const change of changes) {
      if (change.activeSeconds > seconds) break
      value = change.intensityPercent!
    }
    return value
  }
  const segments = plan.occurrences.flatMap((o) => {
    const end = Math.min(
      o.offsetSeconds + o.interval.durationSeconds!,
      endsInFreeSpin(snapshot) ? snapshot.rampEnd!.activeSeconds : Infinity,
    )
    if (end <= o.offsetSeconds) return []
    const fixedRamp = isFixedRampStep(snapshot.workout, o.intervalId)
    const cuts = [
      ...new Set([
        o.offsetSeconds,
        ...changes
          .filter(
            (e) => e.activeSeconds > o.offsetSeconds && e.activeSeconds < end,
          )
          .map((e) => e.activeSeconds),
        ...(currentSeconds > o.offsetSeconds && currentSeconds < end
          ? [currentSeconds]
          : []),
        end,
      ]),
    ].sort((a, b) => a - b)
    return cuts.slice(0, -1).map((start, index) => {
      const finish = cuts[index + 1],
        intensity = fixedRamp ? 100 : intensityAt(start)
      const resolve = (seconds: number) => {
        const target = effectiveSessionTarget(
          o.interval.power,
          (seconds - o.offsetSeconds) / o.interval.durationSeconds!,
          snapshot.ftpWatts,
          intensity,
        )
        return target?.unit === unit ? target : undefined
      }
      const a = resolve(start),
        b = resolve(finish)
      const upperTarget = a?.target ?? a?.maximum ?? null
      return {
        key: `${o.key}/${start}`,
        start,
        end: finish,
        a: upperTarget,
        b: b?.target ?? b?.maximum ?? null,
        minimum: a?.minimum ?? null,
        zone:
          snapshot.ftpWatts && upperTarget !== null
            ? trainingPowerZone(upperTarget / snapshot.ftpWatts)
            : null,
      }
    })
  })
  return {
    durationSeconds: plan.durationSeconds,
    segments,
    unit,
    tooLarge: false,
    maximum:
      segments.reduce(
        (maximum, segment) => Math.max(maximum, segment.a ?? 0, segment.b ?? 0),
        unit === 'ftp' ? 1 : 100,
      ) * 1.1,
  }
}
