import type {
  Compilation,
  FtpTestProtocol,
  GradeProfile,
  Step,
  Target,
  WorkoutDocument,
} from './types.js'
import { validateDocument } from './validate.js'

export function compileWorkout(document: WorkoutDocument): Compilation {
  if (validateDocument(document).some((i) => i.severity === 'error'))
    throw new Error('Validate the document before compilation.')
  const definitions = new Map(
    document.blockDefinitions.map((b) => [b.id.toLowerCase(), b]),
  )
  const result: Compilation = { durationSeconds: 0, occurrences: [] }
  const add = (
    interval: Step,
    definitionId?: string,
    instanceId?: string,
    repetitionIndex = 0,
    isRecovery = false,
  ) => {
    const key = instanceId
      ? `${instanceId}/${repetitionIndex}/${isRecovery ? 'recovery' : 'interval'}/${interval.id}`
      : interval.id
    result.occurrences.push({
      key,
      intervalId: interval.id,
      definitionId,
      instanceId,
      repetitionIndex,
      isRecovery,
      offsetSeconds: result.durationSeconds,
      interval: structuredClone(interval),
    })
    result.durationSeconds += interval.durationSeconds!
  }
  for (const s of document.sequence) {
    if (s.type !== 'block') {
      add(s)
      continue
    }
    const b = definitions.get(s.blockRef!.toLowerCase())!
    for (let r = 0; r < s.repeatCount!; r++) {
      b.intervals.forEach((i) => add(i, b.id, s.id, r))
      if (r + 1 < s.repeatCount! && s.recoveryBetweenRepetitions)
        add(s.recoveryBetweenRepetitions, b.id, s.id, r, true)
    }
  }
  return result
}

/** Tests whose ramp ends early and then continues with the rest of the workout. */
export const continuesAfterRamp = (test: FtpTestProtocol | undefined) =>
  test?.protocolId === 'baseline'

/** End of the last scored ramp step, for tests that end the ramp when the rider stops pedalling. */
export function rampFinishSeconds(
  plan: Compilation,
  test: FtpTestProtocol | undefined,
): number | undefined {
  if (!test?.endRampOnPedalStop) return undefined
  const scored = plan.occurrences.filter((o) =>
    test.scoredIntervalIds.includes(o.intervalId),
  )
  const final = scored[scored.length - 1]
  return final && final.offsetSeconds + final.interval.durationSeconds!
}

/**
 * The plan as ridden when a continuing test's ramp ended early: the ramp step in progress is cut at the
 * ramp end, later ramp steps are dropped and everything after the ramp moves earlier. Offsets of the
 * steps before the cut are unchanged, so recorded active seconds keep matching occurrence offsets.
 */
export function performedPlan(
  plan: Compilation,
  test: FtpTestProtocol | undefined,
  rampEndSeconds: number | undefined,
): Compilation {
  const finish = rampFinishSeconds(plan, test)
  if (
    !continuesAfterRamp(test) ||
    finish === undefined ||
    rampEndSeconds === undefined ||
    rampEndSeconds >= finish
  )
    return plan
  const skip = finish - rampEndSeconds
  const occurrences: Compilation['occurrences'] = []
  for (const o of plan.occurrences) {
    const end = o.offsetSeconds + o.interval.durationSeconds!
    if (o.offsetSeconds >= finish)
      occurrences.push({ ...o, offsetSeconds: o.offsetSeconds - skip })
    else if (end <= rampEndSeconds) occurrences.push(o)
    else if (o.offsetSeconds < rampEndSeconds) {
      const durationSeconds = rampEndSeconds - o.offsetSeconds
      const interval = { ...o.interval, durationSeconds }
      const prompts = o.interval.prompts?.filter(
        (p) => p.anchor !== 'end' && p.offsetSeconds < durationSeconds,
      )
      if (prompts?.length) interval.prompts = prompts
      else delete interval.prompts
      occurrences.push({ ...o, interval })
    }
  }
  return { durationSeconds: plan.durationSeconds - skip, occurrences }
}

export function targetAt(
  t: Target | undefined,
  fraction: number,
): number | null {
  if (!t) return null
  if (t.target !== undefined) return t.target
  if (t.minimum !== undefined && t.maximum !== undefined)
    return (t.minimum + t.maximum) / 2
  return t.start !== undefined && t.end !== undefined
    ? t.start + (t.end - t.start) * fraction
    : null
}
export function convertTarget(
  value: number | null,
  original: Target['unit'],
  display: Target['unit'],
  ftp: number | null,
): number | null {
  if (value === null || original === display) return value
  if (ftp === null || !Number.isFinite(ftp) || ftp <= 0) return null
  return original === 'ftp' ? value * ftp : value / ftp
}
/** Resolve a scheduled grade point for display; this does not control a trainer. */
export function gradeAt(
  profile: GradeProfile | undefined,
  offsetSeconds: number,
): number | null {
  if (
    !profile ||
    !Number.isFinite(offsetSeconds) ||
    profile.points.length === 0
  )
    return null
  let previous = profile.points[0]
  for (let index = 1; index < profile.points.length; index++) {
    const next = profile.points[index]
    if (offsetSeconds < next.offsetSeconds) {
      if (profile.interpolation === 'step') return previous.percent
      const duration = next.offsetSeconds - previous.offsetSeconds
      if (duration <= 0) return previous.percent
      const fraction = (offsetSeconds - previous.offsetSeconds) / duration
      return previous.percent + (next.percent - previous.percent) * fraction
    }
    previous = next
  }
  return previous.percent
}
export function promptEvents(plan: Compilation) {
  return plan.occurrences
    .flatMap((o) =>
      (o.interval.prompts ?? []).map((p, order) => ({
        key: `${o.key}/prompt/${p.id}`,
        occurrenceKey: o.key,
        prompt: p,
        order,
        offsetSeconds:
          o.offsetSeconds +
          (p.anchor === 'end'
            ? o.interval.durationSeconds! - p.offsetSeconds
            : p.offsetSeconds),
      })),
    )
    .sort((a, b) => a.offsetSeconds - b.offsetSeconds || a.order - b.order)
}

// Planned, not measured: one-second interval averages, full 30-second rolling windows.
export function estimatePlan(plan: Compilation | null, ftp: number | null) {
  const unavailable = {
    workJoules: null,
    intensityFactor: null,
    trainingStressScore: null,
  } as {
    workJoules: number | null
    intensityFactor: number | null
    trainingStressScore: number | null
  }
  if (
    !plan ||
    plan.occurrences.some(
      (o) =>
        o.interval.type === 'freeRide' ||
        !o.interval.power ||
        (o.interval.power.unit === 'ftp' && !(ftp && ftp > 0)),
    )
  )
    return unavailable
  let work = 0,
    rolling = 0,
    fourth = 0,
    windows = 0,
    index = 0
  const ring = new Float64Array(30)
  for (const { interval: s } of plan.occurrences) {
    const duration = s.durationSeconds!,
      t = s.power!
    for (let second = 0; second < duration; second++) {
      const watts = convertTarget(
        targetAt(t, (second + 0.5) / duration),
        t.unit,
        'watts',
        ftp,
      )!
      work += watts
      const slot = index % 30
      rolling += watts - ring[slot]
      ring[slot] = watts
      index++
      if (index >= 30) {
        fourth += (rolling / 30) ** 4
        windows++
      }
    }
  }
  const factor =
    windows && ftp && ftp > 0 ? (fourth / windows) ** 0.25 / ftp : null
  return {
    workJoules: work,
    intensityFactor: factor,
    trainingStressScore:
      factor === null
        ? null
        : (plan.durationSeconds / 3600) * factor ** 2 * 100,
  }
}
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds))
    return '–'
  const hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60),
    remainder = Math.floor(seconds % 60)
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`
}

/** Display rounding only; authored targets and resolved execution values stay precise. */
export function formatTargetValue(
  n: number | undefined,
  unit?: Target['unit'],
): string {
  if (n === undefined || !Number.isFinite(n)) return '–'
  return unit === 'watts'
    ? String(Math.round(n))
    : String(Number((n * (unit === 'ftp' ? 100 : 1)).toFixed(4)))
}

export function formatTarget(target: Target | undefined): string {
  if (!target) return ''
  const value = (n: number | undefined) => formatTargetValue(n, target.unit)
  const text =
    target.target !== undefined
      ? value(target.target)
      : target.minimum !== undefined
        ? `${value(target.minimum)}–${value(target.maximum)}`
        : `${value(target.start)} → ${value(target.end)}`
  return (
    text +
    (target.unit === 'ftp' ? '% FTP' : target.unit === 'watts' ? ' W' : ' RPM')
  )
}
