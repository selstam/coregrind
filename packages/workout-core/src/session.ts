import {
  compileWorkout,
  continuesAfterRamp,
  performedPlan,
  promptEvents,
  rampFinishSeconds,
  targetAt,
} from './compiler.js'
import { newId } from './editing.js'
import type { Target, WorkoutDocument } from './types.js'

export type SessionStatus =
  'ready' | 'starting' | 'running' | 'paused' | 'completed' | 'endedEarly'
export type PauseReason =
  | 'manual'
  | 'settings'
  | 'recovered'
  | 'storage'
  | 'account'
  | 'autoPause'
  | 'ftpFreeSpin'
export interface SessionClock {
  nowMilliseconds(): number
  utcNow(): string
}
export interface SessionEvent {
  type:
    | 'start'
    | 'pause'
    | 'resume'
    | 'intensity'
    | 'interval'
    | 'prompt'
    | 'complete'
    | 'endEarly'
    | 'recover'
    | 'ergOn'
    | 'ergOff'
  activeSeconds: number
  atUtc: string
  occurrenceKey?: string
  promptKey?: string
  intensityPercent?: number
  pauseReason?: PauseReason
}
export interface SessionSnapshot {
  schemaVersion: 1
  id: string
  ownerId: string
  workoutId: string | null
  workoutRevision: number | null
  hubWorkoutId?: string
  calendarEntryId?: string
  timeZone?: string
  workout: WorkoutDocument | null
  rampEnd?: {
    activeSeconds: number
    reason: 'pedalStop' | 'manual' | 'lastStep'
  }
  ftpControlFailed?: true
  ftpWatts: number | null
  weightKg: number | null
  status: SessionStatus
  pauseReason: PauseReason | null
  activeSeconds: number
  intensityPercent: number
  initialIntensityPercent: number
  preparedAtUtc: string
  startedAtUtc: string | null
  endedAtUtc: string | null
  updatedAtUtc: string
  events: SessionEvent[]
  deliveredPromptKeys: string[]
  telemetrySamples: []
  controlMode: 'manual'
  syncState: 'pending'
}
export interface SessionInput {
  ownerId: string
  workout: WorkoutDocument | null
  workoutId?: string
  workoutRevision?: number
  hubWorkoutId?: string
  calendarEntryId?: string
  timeZone?: string
  ftpWatts: number | null
  weightKg: number | null
  intensityPercent?: number
}

export const isFinalSession = (status: SessionStatus) =>
  status === 'completed' || status === 'endedEarly'
const validIntensity = (value: number) =>
  Number.isInteger(value) && value >= 50 && value <= 150

export function isWorkoutIntensityLocked(
  workout: WorkoutDocument | null,
) {
  const protocolId = workout?.coreGrindFtpTest?.protocolId
  return (
    workout?.disableIntensityChange === true ||
    protocolId === 'ftp-ramp' ||
    protocolId === 'baseline'
  )
}

/** Local, equipment-free execution. Clock injection keeps all timing independent of UI/network. */
export class WorkoutSession {
  /** The authored plan. `plan` is the plan as ridden, which differs once a continuing test's ramp ends. */
  readonly fullPlan: ReturnType<typeof compileWorkout> | null
  private performed: ReturnType<typeof compileWorkout> | null
  private performedMessages: ReturnType<typeof promptEvents>
  readonly intensityLocked: boolean
  /** Baseline Test: the workout continues after the ramp instead of ending in free spin. */
  readonly continuesAfterRamp: boolean
  private data: SessionSnapshot
  private lastMilliseconds: number
  private runningFromMilliseconds = 0
  private runningFromSeconds = 0
  private countdownDeadline: number | null = null
  private promptCursor = 0
  private intervalCursor = 0
  private delivered: Set<string>
  private readonly rampFinish: number | undefined
  private readonly ergTestStart: number | undefined

  constructor(
    input: SessionInput,
    private readonly clock: SessionClock,
    recovered?: SessionSnapshot,
  ) {
    if (!input.ownerId) throw new Error('A session owner is required.')
    if (input.workout !== null && input.workout?.documentType !== 'workout')
      throw new Error('Choose a workout, rather than a saved block.')
    if (
      input.workout === null &&
      (input.workoutId !== undefined ||
        input.workoutRevision !== undefined ||
        (input.intensityPercent ?? 100) !== 100)
    )
      throw new Error(
        'Free rides cannot have a workout reference or intensity adjustment.',
      )
    for (const [label, value] of [
      ['FTP', input.ftpWatts],
      ['Weight', input.weightKg],
    ] as const)
      if (value !== null && (!Number.isFinite(value) || value <= 0))
        throw new Error(`${label} must be positive or unknown.`)
    const workout = structuredClone(input.workout)
    const test = workout?.coreGrindFtpTest
    this.intensityLocked = isWorkoutIntensityLocked(workout)
    this.continuesAfterRamp = continuesAfterRamp(test)
    const intensity = this.intensityLocked
      ? 100
      : (input.intensityPercent ?? 100)
    if (!validIntensity(intensity))
      throw new Error('Intensity must be a whole percentage from 50 to 150.')
    this.fullPlan = workout === null ? null : compileWorkout(workout)
    this.performed = this.fullPlan
    this.performedMessages = this.fullPlan ? promptEvents(this.fullPlan) : []
    const scored = this.fullPlan?.occurrences.filter((o) =>
      test?.scoredIntervalIds.includes(o.intervalId),
    )
    this.rampFinish = this.fullPlan
      ? rampFinishSeconds(this.fullPlan, test)
      : undefined
    if (
      test?.protocolId === 'ftp-20-minute' &&
      scored?.[0]?.interval.ergMode === 'on'
    )
      this.ergTestStart = scored[0].offsetSeconds
    this.lastMilliseconds = clock.nowMilliseconds()
    const now = clock.utcNow()
    if (recovered) {
      if (
        recovered.schemaVersion !== 1 ||
        recovered.ownerId !== input.ownerId ||
        !recovered.id ||
        !Number.isFinite(recovered.activeSeconds) ||
        recovered.activeSeconds < 0 ||
        (this.fullPlan !== null &&
          recovered.activeSeconds > this.fullPlan.durationSeconds &&
          !recovered.rampEnd) ||
        !validIntensity(recovered.intensityPercent) ||
        !validIntensity(recovered.initialIntensityPercent) ||
        !Array.isArray(recovered.events) ||
        recovered.events.length > 100000 ||
        !Array.isArray(recovered.deliveredPromptKeys) ||
        recovered.deliveredPromptKeys.length > 50000 ||
        !['ready', 'starting', 'running', 'paused'].includes(recovered.status)
      )
        throw new Error(
          'The saved session checkpoint is invalid or already finalized.',
        )
      this.data = {
        ...structuredClone(recovered),
        workout,
        status: recovered.startedAtUtc ? 'paused' : 'ready',
        pauseReason: recovered.startedAtUtc ? 'recovered' : null,
        updatedAtUtc: now,
      }
    } else {
      this.data = {
        schemaVersion: 1,
        id: newId(),
        ownerId: input.ownerId,
        workoutId: input.workoutId ?? null,
        workoutRevision: input.workoutRevision ?? null,
        ...(input.hubWorkoutId && { hubWorkoutId: input.hubWorkoutId }),
        ...(input.calendarEntryId && { calendarEntryId: input.calendarEntryId }),
        ...(input.timeZone && { timeZone: input.timeZone }),
        workout,
        ftpWatts: input.ftpWatts,
        weightKg: input.weightKg,
        status: 'ready',
        pauseReason: null,
        activeSeconds: 0,
        intensityPercent: intensity,
        initialIntensityPercent: intensity,
        preparedAtUtc: now,
        startedAtUtc: null,
        endedAtUtc: null,
        updatedAtUtc: now,
        events: [],
        deliveredPromptKeys: [],
        telemetrySamples: [],
        controlMode: 'manual',
        syncState: 'pending',
      }
    }
    this.delivered = new Set(this.data.deliveredPromptKeys)
    if (this.data.rampEnd)
      this.usePerformedPlan(this.data.rampEnd.activeSeconds)
    if (recovered) {
      if (this.data.startedAtUtc) {
        const occurrences = this.plan?.occurrences ?? []
        while (
          this.intervalCursor < occurrences.length &&
          occurrences[this.intervalCursor].offsetSeconds <=
            this.data.activeSeconds
        )
          this.intervalCursor++
        while (
          this.promptCursor < this.messages.length &&
          this.messages[this.promptCursor].offsetSeconds <=
            this.data.activeSeconds
        )
          this.promptCursor++
      }
      this.event('recover')
      if (this.intensityLocked && this.intensityPercent !== 100) {
        this.data.intensityPercent = 100
        if (this.data.startedAtUtc)
          this.event('intensity', { intensityPercent: 100 })
        else this.data.initialIntensityPercent = 100
      }
    }
  }

  /** The plan as ridden. */
  get plan() {
    return this.performed
  }
  get messages() {
    return this.performedMessages
  }
  private usePerformedPlan(rampEndSeconds: number) {
    if (!this.continuesAfterRamp || !this.fullPlan) return
    this.performed = performedPlan(
      this.fullPlan,
      this.data.workout?.coreGrindFtpTest,
      rampEndSeconds,
    )
    this.performedMessages = promptEvents(this.performed)
  }
  /** The interval whose ERG target follows heart rate, when the current one has a limit. */
  get heartRateLimit() {
    return this.currentOccurrence?.interval.heartRateLimit
  }

  static recover(
    snapshot: SessionSnapshot,
    ownerId: string,
    clock: SessionClock,
  ) {
    return new WorkoutSession(
      {
        ownerId,
        workout: snapshot.workout,
        workoutId: snapshot.workoutId ?? undefined,
        workoutRevision: snapshot.workoutRevision ?? undefined,
        ftpWatts: snapshot.ftpWatts,
        weightKg: snapshot.weightKg,
      },
      clock,
      snapshot,
    )
  }
  snapshot(): SessionSnapshot {
    return structuredClone({
      ...this.data,
      updatedAtUtc: this.clock.utcNow(),
      deliveredPromptKeys: [...this.delivered],
    })
  }
  get startedAtUtc() {
    return this.data.startedAtUtc
  }
  get needsFtp() {
    return this.data.ftpWatts === null
  }
  get status() {
    return this.data.status
  }
  get pauseReason() {
    return this.data.pauseReason
  }
  get activeSeconds() {
    return this.data.activeSeconds
  }
  get initialIntensityPercent() {
    return this.data.initialIntensityPercent
  }
  get intensityPercent() {
    return this.data.intensityPercent
  }
  get countdownSeconds() {
    return this.countdownDeadline === null
      ? null
      : Math.max(
          1,
          Math.ceil((this.countdownDeadline - this.lastMilliseconds) / 1000),
        )
  }
  get resuming() {
    return this.status === 'starting' && this.data.startedAtUtc !== null
  }
  get currentOccurrenceIndex() {
    return Math.max(0, this.intervalCursor - 1)
  }
  get currentOccurrence() {
    if (isFinalSession(this.status) || this.inRampFreeSpin) return undefined
    return this.plan?.occurrences[this.currentOccurrenceIndex]
  }
  get nextOccurrence() {
    if (!this.currentOccurrence) return undefined
    const next = this.plan?.occurrences[this.intervalCursor]
    return next &&
      (this.continuesAfterRamp ||
        next.offsetSeconds < (this.rampFinish ?? Infinity))
      ? next
      : undefined
  }
  get inRampFreeSpin() {
    return this.data.rampEnd !== undefined && !this.continuesAfterRamp
  }
  get rampEnded() {
    return this.data.rampEnd !== undefined
  }
  get inScoredRamp() {
    const current = this.currentOccurrence
    return (
      this.rampFinish !== undefined &&
      current !== undefined &&
      this.data.workout?.coreGrindFtpTest?.scoredIntervalIds.includes(
        current.intervalId,
      )
    )
  }
  get targetIntensityPercent() {
    return this.inScoredRamp ? 100 : this.intensityPercent
  }
  endRamp(
    reason: 'pedalStop' | 'manual' | 'lastStep',
    activeSeconds = this.activeSeconds,
  ) {
    if (this.rampFinish === undefined || this.status !== 'running') return
    // A continuing test ends its ramp once; the rest of the workout follows.
    if (this.continuesAfterRamp && this.data.rampEnd) return
    if (
      !this.inScoredRamp &&
      reason !== 'lastStep' &&
      !(reason === 'pedalStop' && this.data.rampEnd?.reason === 'lastStep')
    )
      return
    this.data.rampEnd = {
      activeSeconds: Math.min(activeSeconds, this.rampFinish),
      reason,
    }
    if (!this.continuesAfterRamp) return
    const cutoff = this.data.rampEnd.activeSeconds
    this.usePerformedPlan(cutoff)
    const plan = this.plan!
    this.intervalCursor = plan.occurrences.filter(
      (o) => o.offsetSeconds < cutoff,
    ).length
    this.promptCursor = this.messages.filter(
      (m) => m.offsetSeconds < cutoff,
    ).length
  }
  recordTrainerMode(active: boolean) {
    if (this.data.workout?.coreGrindFtpTest && this.status === 'running')
      this.event(active ? 'ergOn' : 'ergOff')
  }
  invalidateTrainerControl() {
    if (this.inScoredRamp) this.data.ftpControlFailed = true
  }
  get activePrompt() {
    if (this.inRampFreeSpin) return undefined
    if (!this.data.startedAtUtc || isFinalSession(this.status)) return undefined
    for (let i = this.promptCursor - 1; i >= 0; i--) {
      const event = this.messages[i]
      // An expired newer message never causes an older superseded message to reappear.
      if (event.offsetSeconds <= this.activeSeconds) {
        const remaining =
          event.offsetSeconds +
          (event.prompt.displayDurationSeconds ?? 10) -
          this.activeSeconds
        const countdown =
          event.prompt.countdownDurationSeconds === undefined
            ? null
            : Math.max(
                0,
                event.offsetSeconds +
                  event.prompt.countdownDurationSeconds -
                  this.activeSeconds,
              )
        return remaining > 0 || (countdown !== null && countdown > 0)
          ? { ...event, visible: remaining > 0, countdownSeconds: countdown }
          : undefined
      }
    }
    return undefined
  }

  startCountdown() {
    this.tick()
    if (this.status !== 'ready') return
    if (this.needsFtp)
      throw new Error(
        'Set your FTP in Personal profile before starting a ride.',
      )
    this.data.status = 'starting'
    this.countdownDeadline = this.lastMilliseconds + 3000
  }
  cancelCountdown() {
    // Cancel remains authoritative even if a throttled timer has not observed GO yet.
    if (this.status !== 'starting') return
    this.data.status = this.resuming ? 'paused' : 'ready'
    this.countdownDeadline = null
    this.lastMilliseconds = this.clock.nowMilliseconds()
  }
  tick() {
    const now = this.clock.nowMilliseconds()
    if (!Number.isFinite(now) || now < this.lastMilliseconds)
      throw new Error('The monotonic session clock moved backwards.')
    this.lastMilliseconds = now
    if (this.status === 'starting' && now >= this.countdownDeadline!) {
      const resuming = this.resuming
      this.countdownDeadline = null
      this.runningFromMilliseconds = now
      this.runningFromSeconds = this.activeSeconds
      this.data.status = 'running'
      this.data.pauseReason = null
      if (!resuming) this.data.startedAtUtc = this.clock.utcNow()
      this.event(resuming ? 'resume' : 'start')
      // Start at the observed GO; countdown/closed-tab time is never active time.
    } else if (this.status === 'running') {
      this.data.activeSeconds = Math.min(
        this.inRampFreeSpin
          ? Infinity
          : this.continuesAfterRamp
            ? (this.plan?.durationSeconds ?? Infinity)
            : (this.rampFinish ?? this.plan?.durationSeconds ?? Infinity),
        this.runningFromSeconds + (now - this.runningFromMilliseconds) / 1000,
      )
    }
    if (this.status !== 'running' || !this.plan || this.inRampFreeSpin) return
    if (
      this.rampFinish !== undefined &&
      !this.data.rampEnd &&
      this.activeSeconds >= this.rampFinish
    ) {
      this.endRamp('lastStep', this.rampFinish)
      if (this.inRampFreeSpin) return
    }
    while (
      this.intervalCursor < this.plan.occurrences.length &&
      this.plan.occurrences[this.intervalCursor].offsetSeconds <=
        this.activeSeconds
    ) {
      const occurrence = this.plan.occurrences[this.intervalCursor++]
      if (
        occurrence.offsetSeconds === this.ergTestStart &&
        this.intensityPercent !== 100
      ) {
        this.data.intensityPercent = 100
        this.event('intensity', {
          activeSeconds: occurrence.offsetSeconds,
          intensityPercent: 100,
        })
      }
      this.event('interval', {
        activeSeconds: occurrence.offsetSeconds,
        occurrenceKey: occurrence.key,
      })
    }
    while (
      this.promptCursor < this.messages.length &&
      this.messages[this.promptCursor].offsetSeconds <= this.activeSeconds
    ) {
      const prompt = this.messages[this.promptCursor++]
      if (this.delivered.has(prompt.key)) continue
      this.delivered.add(prompt.key)
      this.event('prompt', {
        activeSeconds: prompt.offsetSeconds,
        promptKey: prompt.key,
        occurrenceKey: prompt.occurrenceKey,
      })
    }
    if (this.activeSeconds >= this.plan.durationSeconds)
      this.finish('completed')
  }
  pause(reason: PauseReason = 'manual') {
    this.tick()
    if (this.status !== 'running') return
    this.data.status = 'paused'
    this.data.pauseReason = reason
    this.event('pause', { pauseReason: reason })
  }
  resume() {
    this.tick()
    if (this.status !== 'paused') return
    this.data.status = 'starting'
    this.countdownDeadline = this.lastMilliseconds + 3000
  }
  setIntensity(value: number) {
    this.tick()
    if (!validIntensity(value))
      throw new Error('Intensity must be a whole percentage from 50 to 150.')
    if (
      !this.plan ||
      this.intensityLocked ||
      isFinalSession(this.status) ||
      value === this.intensityPercent
    )
      return
    this.data.intensityPercent = value
    if (!this.data.startedAtUtc) this.data.initialIntensityPercent = value
    this.event('intensity', { intensityPercent: value })
  }
  end() {
    this.tick()
    if (
      this.status !== 'paused' &&
      ((this.plan && !this.inRampFreeSpin) || this.status !== 'running')
    )
      throw new Error('Pause before ending a workout.')
    this.finish(this.plan ? 'endedEarly' : 'completed')
  }
  private finish(status: 'completed' | 'endedEarly') {
    this.data.status = status
    this.data.pauseReason = null
    this.data.endedAtUtc = this.clock.utcNow()
    this.event(status === 'completed' ? 'complete' : 'endEarly')
  }
  private event(
    type: SessionEvent['type'],
    fields: Partial<SessionEvent> = {},
  ) {
    if (this.data.events.length >= 100000)
      throw new Error(
        'Session event storage limit reached. End and export the recording.',
      )
    this.data.updatedAtUtc = this.clock.utcNow()
    this.data.events.push({
      type,
      activeSeconds: this.activeSeconds,
      atUtc: this.data.updatedAtUtc,
      ...fields,
    })
  }
}

/** True when a saved session's ramp ended in free spin (Ramp FTP test), so nothing after the ramp was ridden. */
export const endsInFreeSpin = (
  snapshot: Pick<SessionSnapshot, 'workout' | 'rampEnd'>,
) =>
  snapshot.rampEnd !== undefined &&
  !continuesAfterRamp(snapshot.workout?.coreGrindFtpTest)

/** The plan as ridden for a saved or live session; see performedPlan. */
export function sessionPlan(
  snapshot: Pick<SessionSnapshot, 'workout' | 'rampEnd'>,
) {
  if (!snapshot.workout) return null
  return performedPlan(
    compileWorkout(snapshot.workout),
    snapshot.workout.coreGrindFtpTest,
    snapshot.rampEnd?.activeSeconds,
  )
}

/** Scored ramp steps always ride at 100% intensity. */
export const isFixedRampStep = (
  workout: WorkoutDocument | null | undefined,
  intervalId: string,
) =>
  (workout?.coreGrindFtpTest?.protocolId === 'ftp-ramp' ||
    workout?.coreGrindFtpTest?.protocolId === 'baseline') &&
  workout.coreGrindFtpTest.scoredIntervalIds.includes(intervalId)

/** Guidance only: no measured samples or device commands are produced. */
export function effectiveSessionTarget(
  target: Target | undefined,
  fraction: number,
  ftpWatts: number | null,
  intensityPercent = 100,
): Target | undefined {
  if (
    !Number.isFinite(fraction) ||
    !validIntensity(intensityPercent) ||
    (ftpWatts !== null && (!Number.isFinite(ftpWatts) || ftpWatts <= 0))
  )
    throw new Error(
      'Target resolution requires a finite position, valid intensity and positive or unknown FTP.',
    )
  if (!target) return undefined
  const scale = target.unit
    ? (intensityPercent / 100) *
      (target.unit === 'ftp' && ftpWatts ? ftpWatts : 1)
    : 1
  const unit = target.unit === 'ftp' && ftpWatts ? 'watts' : target.unit
  if (target.minimum !== undefined && target.maximum !== undefined)
    return {
      ...(unit ? { unit } : {}),
      minimum: target.minimum * scale,
      maximum: target.maximum * scale,
    }
  const value = targetAt(target, Math.max(0, Math.min(1, fraction)))
  return value === null
    ? undefined
    : { ...(unit ? { unit } : {}), target: value * scale }
}
