import {
  WorkoutSession,
  effectiveSessionTarget,
  isFinalSession,
  isFixedRampStep,
  type SessionInput,
  type PauseReason,
} from '@coregrind/workout-core'
import {
  type SelectedSensorReading,
  type SensorReading,
  virtualSpeedMetersPerSecond,
  noSensorSelections,
  sensorFreshnessMilliseconds,
} from '@coregrind/trainer-core'
import {
  emptyTelemetry,
  virtualSpeedSampleCharacters,
  virtualSpeedSourceId,
  VirtualSpeedCounter,
  type RecordedSensorSample,
  type RecordedSensorSource,
} from './telemetry'
import { TelemetrySampler, insertSamples } from './telemetrySampler'
import { plannedJournalCharacters } from './recordingBudget'
import { PowerLoad } from './powerLoad'
import { HeartRateLimiter } from './heartRateControl'
import { ergLookAhead } from './ergOffset'
import {
  accumulateVirtualDistance,
  type VirtualSpeedSample,
} from './virtualDistance'
import { deviceManager } from '../devices/deviceManager'
import { bluetoothDebug } from '../devices/bluetoothDebug'
import { buildInfo } from '../../app/buildInfo'
import {
  LiveRidePublisher,
  liveIntervalTarget,
  liveTargetSegment,
} from '../social/publisher'
import type { CheerBurst } from '../social/riderCheers'
import type { FitnessMachineControl } from '../devices/fitnessMachineControl'
import { selectedSpeed, virtualSpeedSourceName } from '../devices/virtualSpeed'
import { reserveTrainingSession } from './sessionLocks'
import { readWorkoutDefault } from './workoutPreferenceDefaults'
import { freeRideErgStartWatts, freeRideErgStepTarget } from './freeRideErg'
import { resolveActivityVisibility } from '../../api/activities'
import {
  defaultTrainingPreferences,
  writeLocalSession,
  localRecordingLimitCharacters,
  readLocalSession,
  discardLocalSession,
  type LocalSessionRecord,
  type TrainingPreferences,
} from './storage'

const clock = {
  nowMilliseconds: () => performance.now(),
  utcNow: () => new Date().toISOString(),
}
/**
 * Room for journal entries a rider's own actions add after the samples reach the budget (pause,
 * resume, intensity, ERG, recovery: about 5,000 entries), the final status and the provisional
 * endpoint readings of a checkpoint. Entries the plan still adds are reserved separately.
 */
const recordingMarginCharacters = 1024 * 1024
const recordingFullNotice =
  'This recording reached its size limit. The workout continues and saves, but further sensor readings are not stored.'
/** A stored sample's JSON characters in the upload, with the derived speed samples it adds. */
const sampleCharacters = (
  sample: RecordedSensorSample,
  weightKg: number | null,
  speedSamples: number,
) =>
  JSON.stringify(sample).length +
  1 +
  speedSamples * virtualSpeedSampleCharacters(sample, weightKg)
const virtualSpeedSource: RecordedSensorSource = {
  id: virtualSpeedSourceId,
  name: virtualSpeedSourceName,
  kind: 'virtual',
  metrics: ['speedMetersPerSecond'],
}
/** Adds samples in time order and registers the virtual speed source they derive speed for. */
function withSamples(
  record: LocalSessionRecord,
  additions: readonly RecordedSensorSample[],
): LocalSessionRecord {
  const telemetry = record.telemetry ?? emptyTelemetry()
  const sources =
    additions.some((sample) => sample.virtualSpeed) &&
    !telemetry.sources.some(({ id }) => id === virtualSpeedSource.id)
      ? [...telemetry.sources, virtualSpeedSource]
      : telemetry.sources
  return {
    ...record,
    telemetry: {
      ...telemetry,
      sources,
      samples: insertSamples(telemetry.samples, additions),
    },
  }
}
interface RuntimeState {
  record: LocalSessionRecord | null
  progress: {
    status: WorkoutSession['status']
    activeSeconds: number
    intensityPercent: number
    countdownSeconds: number | null
    resuming: boolean
    current: WorkoutSession['currentOccurrence']
    prompt: WorkoutSession['activePrompt']
    durationSeconds: number | null
    pauseReason: PauseReason | null
    inScoredRamp?: boolean
    inRampFreeSpin?: boolean
    intensityLocked?: boolean
    targetIntensityPercent?: number
    nextRampWatts?: number
    /** Heart-rate limit of the current interval, once known. */
    heartRateLimitBpm?: number | null
  } | null
  busy: boolean
  error: string
  savedAtUtc: string | null
  accessAllowed: boolean
  wakeLockNotice: string
  sensorError: string
  waitingForCadence: boolean
  speedMetersPerSecond: number | null
  powerLoad: ReturnType<PowerLoad['metrics']> | null
  watcherCount: number | null
  cheerCount: number | null
  cheerBurst: CheerBurst | null
  ergState: 'off' | 'starting' | 'active' | 'stopping'
  ergError: string
  ergTargetWatts: number | null
  ergAcknowledgedTargetWatts: number | null
  ergTrainerId: string | null
  /** Set when the recording reached its size limit and stopped storing sensor samples. */
  recordingNotice: string
  sensorReading: Pick<
    SensorReading,
    'powerWatts' | 'heartRateBpm' | 'cadenceRpm'
  > | null
}

/** Survives route changes and management authentication loss; React is only a subscriber. */
class SessionRuntime {
  private engine: WorkoutSession | null = null
  private record: LocalSessionRecord | null = null
  private listeners = new Set<() => void>()
  private state: RuntimeState = {
    record: null,
    progress: null,
    busy: false,
    error: '',
    savedAtUtc: null,
    accessAllowed: false,
    wakeLockNotice: '',
    sensorError: '',
    waitingForCadence: false,
    speedMetersPerSecond: null,
    powerLoad: null,
    watcherCount: null,
    cheerCount: null,
    cheerBurst: null,
    ergState: 'off',
    ergError: '',
    ergTargetWatts: null,
    ergAcknowledgedTargetWatts: null,
    ergTrainerId: null,
    recordingNotice: '',
    sensorReading: null,
  }
  private timer: ReturnType<typeof setInterval> | undefined
  private releaseLock: (() => void) | undefined
  private lastSave = 0
  private writes = Promise.resolve()
  private saving = false
  private saveRequested = false
  private accountEpoch = 0
  private actorOwnerId: string | null | undefined = undefined
  private audio: AudioContext | undefined
  private scheduledInterval: string | undefined
  private intervalTones = new Set<OscillatorNode>()
  private lastCue = ''
  private wakeLock: WakeLockSentinel | undefined
  private requestingWakeLock = false
  private wakeAttemptFailed = false
  private spoken = new Set<string>()
  private discarding = false
  private finalized = false
  private readonly livePublisher = new LiveRidePublisher(() => this.emit())
  private cadenceStartArmed = false
  private lastErgMode?: 'on' | 'off'
  private freeSpinArmed = false
  private ftpStop?: {
    sourceId: string
    connectionId: number
    firstAt: number
    lastAt: number
    cutoff: number
    phase: 'ramp' | 'freeSpin'
  }
  private autoResumeArmed = false
  private resumeCadence?: {
    sourceId: string
    connectionId: number
    lastAt: number
  }
  private pedaling?: {
    sourceId: string
    connectionId: number
    lastAt: number
    stoppedSince: number | null
  }
  private continuityId = crypto.randomUUID()
  private sampler = new TelemetrySampler()
  /** JSON characters of the recording without its samples, measured at the last checkpoint. */
  private baseCharacters = 0
  /** JSON characters the stored samples take in the uploaded recording, virtual speed included. */
  private sampleCharacters = 0
  /** Counts the derived speed samples the upload adds for the stored samples. */
  private speedCounter = new VirtualSpeedCounter()
  /** Journal and prompt history the plan can still add, measured at the last checkpoint. */
  private journalCharacters = 0
  private powerLoad = new PowerLoad()
  private heartRateLimiter = new HeartRateLimiter()
  private previousVirtualSpeed?: VirtualSpeedSample & {
    powerSourceId: string
  }
  private previousPhysicalSpeed?: VirtualSpeedSample
  private pendingErg:
    | 'automatic'
    | 'settings'
    | { id: string; control: FitnessMachineControl }
    | null = null
  private freeRidePowerWatts: number | null = null
  private ergToResume?: {
    id: string
    control: FitnessMachineControl
    freeRidePowerWatts: number | null
  }
  private erg?: {
    id: string
    control: FitnessMachineControl
    lastUpdateAt: number
    /** Interval the last target was sent for, so a step to the next one is sent at once. */
    lastKey?: string
  }
  readonly deviceManagementVersion = 2
  private connectedSources = new Set<string>()
  private sourceContinuity = new Map<
    string,
    { connectionId: number; runtimeId: string; id: string }
  >()
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getSnapshot = () => this.state
  get plan() {
    return this.engine?.plan
  }
  constructor() {
    deviceManager.subscribe(() => this.sensorStateChanged())
    deviceManager.subscribeReadings((packet, ownerId) => {
      if (this.record?.ownerId === ownerId && this.state.accessAllowed)
        this.receiveSensor(packet)
    })
    window.addEventListener('coregrind:account-started', (event) => {
      const ownerId = (event as CustomEvent<{ ownerId: string }>).detail.ownerId
      if (this.actorOwnerId !== ownerId && this.record?.ownerId !== ownerId)
        this.accountEpoch++
      if (this.actorOwnerId !== ownerId) this.livePublisher.stop()
      this.actorOwnerId = ownerId
      this.allowOwner(this.actorOwnerId)
    })
    window.addEventListener('online', () => this.livePublisher.reconnect())
    window.addEventListener('coregrind:account-ended', () => {
      this.accountEpoch++
      this.actorOwnerId = null
      this.livePublisher.stop()
      this.revokeAccess()
    })
    window.addEventListener('beforeunload', (event) => {
      if (this.engine && (!this.finalized || this.state.error)) {
        event.preventDefault()
        event.returnValue = ''
      }
    })
    window.addEventListener('pagehide', () => {
      this.cancelIntervalTones()
      this.tickSession()
      this.cancelAutomaticResume()
      if (this.erg) this.logErgEvent('workoutPageLeft')
      void this.stopErg(
        this.erg
          ? 'ERG stopped when you left the workout page. Use the ERG button to regain control.'
          : '',
      )
      if (this.engine) void this.persist()
    })
    document.addEventListener('visibilitychange', () => {
      this.wakeAttemptFailed = false
      this.updateWakeLock()
    })
  }
  private logErgEvent(kind: string) {
    bluetoothDebug.record(this.record?.ownerId ?? null, `erg.${kind}`)
    console.info('[CoreGrind ERG]', {
      kind,
      occurredAtUtc: new Date().toISOString(),
      frontendBuildId: buildInfo.buildId,
    })
  }
  private emit() {
    const engine = this.engine
    if (
      engine?.status !== 'running' ||
      engine.inRampFreeSpin ||
      !this.state.accessAllowed
    )
      this.cancelIntervalTones()
    const record = this.record
    const sensors = deviceManager.getSnapshot()
    this.applyIntervalErgMode()
    this.reconcileErg()
    const useSensors =
      record &&
      record.mode !== 'manual' &&
      sensors.ownerId === record.ownerId &&
      this.state.accessAllowed
    const devices = useSensors
      ? sensors.devices.filter((device) => device.selectedMetrics.length)
      : []
    const connected = devices.filter((device) => device.state === 'connected')
    const selectedReading = (
      metric: 'powerWatts' | 'heartRateBpm' | 'cadenceRpm',
    ) =>
      connected.find(
        (device) => device.source.id === sensors.selections[metric],
      )?.reading
    const reading = (metric: 'powerWatts' | 'heartRateBpm' | 'cadenceRpm') =>
      selectedReading(metric)?.[metric] ?? null
    const now = performance.now()
    const liveReading = (metric: 'powerWatts' | 'cadenceRpm') => {
      const reading = selectedReading(metric)
      return reading &&
        now - reading.monotonicMilliseconds <= sensorFreshnessMilliseconds
        ? reading[metric]
        : null
    }
    this.state = {
      ...this.state,
      record: this.record,
      sensorError:
        this.record?.mode !== 'manual' &&
        sensors.ownerId === this.record?.ownerId
          ? sensors.error
          : '',
      waitingForCadence:
        this.cadenceStartArmed &&
        engine?.status === 'ready' &&
        !engine.needsFtp &&
        !this.state.busy &&
        !this.state.error &&
        connected.some((device) =>
          device.selectedMetrics.includes('cadenceRpm'),
        ),
      speedMetersPerSecond: useSensors
        ? selectedSpeed(sensors, record.snapshot.weightKg)
        : null,
      powerLoad: useSensors
        ? this.powerLoad.metrics(record.snapshot.ftpWatts)
        : null,
      watcherCount:
        record && this.state.accessAllowed
          ? this.livePublisher.watcherCount(record.id)
          : null,
      cheerCount:
        record && this.state.accessAllowed
          ? this.livePublisher.cheerCount(record.id)
          : null,
      cheerBurst:
        record && this.state.accessAllowed
          ? this.livePublisher.cheerBurst(record.id)
          : null,
      ergTargetWatts: this.trainerTargetWatts(),
      ergAcknowledgedTargetWatts:
        this.erg?.control.acknowledgedTargetWatts ?? null,
      ergTrainerId: this.erg?.id ?? null,
      sensorReading: connected.some((device) => device.reading)
        ? {
            powerWatts: reading('powerWatts'),
            heartRateBpm: reading('heartRateBpm'),
            cadenceRpm: reading('cadenceRpm'),
          }
        : null,
      progress: engine
        ? {
            status: engine.status,
            activeSeconds: engine.activeSeconds,
            intensityPercent: engine.intensityPercent,
            countdownSeconds: engine.countdownSeconds,
            resuming: engine.resuming,
            current: engine.currentOccurrence,
            prompt: engine.activePrompt,
            durationSeconds: engine.inRampFreeSpin
              ? null
              : (engine.plan?.durationSeconds ?? null),
            inScoredRamp: engine.inScoredRamp,
            inRampFreeSpin: engine.inRampFreeSpin,
            ...(engine.heartRateLimit && {
              heartRateLimitBpm: this.heartRateLimiter.limitBpm(
                engine.heartRateLimit,
              ),
            }),
            intensityLocked: engine.intensityLocked,
            targetIntensityPercent: engine.targetIntensityPercent,
            nextRampWatts:
              engine.inScoredRamp &&
              engine.plan?.occurrences[engine.currentOccurrenceIndex + 1]
                ?.interval.ergMode === 'on'
                ? engine.plan.occurrences[engine.currentOccurrenceIndex + 1]
                    .interval.power?.target
                : undefined,
            pauseReason: engine.pauseReason,
          }
        : null,
    }
    this.publishLiveRide(liveReading('powerWatts'), liveReading('cadenceRpm'))
    this.listeners.forEach((listener) => listener())
    this.updateWakeLock()
    this.restoreErgAtGo()
    this.startPendingErg()
  }
  private publishLiveRide(
    powerWatts: number | null,
    cadenceRpm: number | null,
    discarded = false,
  ) {
    const engine = this.engine
    const record = this.record
    const startedAtUtc = engine?.startedAtUtc
    if (
      !engine ||
      !record ||
      !startedAtUtc ||
      !this.state.accessAllowed ||
      this.actorOwnerId !== record.ownerId
    )
      return

    const {
      activeSeconds,
      currentOccurrence,
      targetIntensityPercent,
      initialIntensityPercent,
      plan,
    } = engine
    const { ftpWatts, workout } = record.snapshot
    const finished = discarded || isFinalSession(engine.status)
    const intervalSeconds = currentOccurrence?.interval.durationSeconds
    const offsetSeconds = currentOccurrence
      ? activeSeconds - currentOccurrence.offsetSeconds
      : 0
    const fraction = intervalSeconds ? offsetSeconds / intervalSeconds : 0
    const powerTarget = !finished
      ? liveIntervalTarget(
          currentOccurrence?.interval.power,
          fraction,
          ftpWatts,
          targetIntensityPercent,
        )
      : null
    this.livePublisher.observe(
      {
        id: record.id,
        ownerId: record.ownerId,
        startedAtUtc,
        plan: () => ({
          workoutName: workout?.name ?? null,
          segments:
            plan?.occurrences.map(({ interval, offsetSeconds }) =>
              liveTargetSegment(
                offsetSeconds + interval.durationSeconds!,
                interval.power,
                ftpWatts,
                isFixedRampStep(workout, interval.id)
                  ? 100
                  : initialIntensityPercent,
              ),
            ) ?? null,
        }),
      },
      {
        state: finished
          ? 'finished'
          : engine.status === 'running'
            ? 'running'
            : 'paused',
        elapsedSeconds: activeSeconds,
        powerWatts: finished ? null : powerWatts,
        cadenceRpm: finished ? null : cadenceRpm,
        targetWatts:
          powerTarget?.unit === 'watts'
            ? (powerTarget.minimum + powerTarget.maximum) / 2
            : null,
        interval:
          plan && intervalSeconds && !finished
            ? {
                index: engine.currentOccurrenceIndex + 1,
                count: plan.occurrences.length,
                remainingSeconds: Math.max(0, intervalSeconds - offsetSeconds),
                name: currentOccurrence?.interval.name?.trim() || null,
                powerTarget,
                cadenceTarget: liveIntervalTarget(
                  currentOccurrence?.interval.cadenceRpm,
                  fraction,
                ),
              }
            : null,
      },
    )
  }
  async prepare(
    input: SessionInput,
    preferences: Partial<TrainingPreferences> = {},
  ) {
    if (input.ftpWatts === null)
      throw new Error(
        'Set your FTP in Personal profile before preparing a ride.',
      )
    if (this.actorOwnerId !== undefined && this.actorOwnerId !== input.ownerId)
      throw new Error(
        'The account changed. Reopen the workout with the signed-in account.',
      )
    const epoch = this.accountEpoch
    if (this.engine || this.state.busy)
      throw new Error(
        'Close the existing session summary or return to its dock first.',
      )
    this.state = { ...this.state, busy: true }
    this.emit()
    try {
      const sessionPreferences = {
        ...defaultTrainingPreferences,
        ...preferences,
        ergForTargets:
          input.workout !== null &&
          (preferences.ergForTargets ??
            readWorkoutDefault(input.ownerId, 'ergForTargets')),
        autoPause:
          preferences.autoPause ??
          readWorkoutDefault(input.ownerId, 'autoPause'),
        showCheerAnimation:
          preferences.showCheerAnimation ??
          defaultTrainingPreferences.showCheerAnimation,
        intervalChangeSounds:
          preferences.intervalChangeSounds ??
          defaultTrainingPreferences.intervalChangeSounds,
        messageSize:
          preferences.messageSize ?? defaultTrainingPreferences.messageSize,
        metricSize:
          preferences.metricSize ?? defaultTrainingPreferences.metricSize,
        ergOffsetSeconds:
          preferences.ergOffsetSeconds ??
          defaultTrainingPreferences.ergOffsetSeconds,
      }
      this.unlockAudio(sessionPreferences.sound)
      this.finalized = false
      const engine = new WorkoutSession(input, clock)
      this.releaseLock = await reserveTrainingSession(
        input.ownerId,
        engine.snapshot().id,
      )
      if (epoch !== this.accountEpoch)
        throw new Error('The account changed while preparing this workout.')
      this.engine = engine
      this.powerLoad = new PowerLoad()
      this.heartRateLimiter = new HeartRateLimiter()
      this.record = {
        ownerId: input.ownerId,
        id: this.engine.snapshot().id,
        snapshot: this.engine.snapshot(),
        name: input.workout?.name ?? 'Free ride',
        notes: '',
        rpe: null,
        preferences: sessionPreferences,
        mode: 'sensors',
        telemetry: emptyTelemetry(),
      }
      this.spoken.clear()
      this.lastCue = ''
      this.state = { ...this.state, error: '', accessAllowed: true }
      this.connectedSources.clear()
      this.sourceContinuity.clear()
      this.previousVirtualSpeed = undefined
      this.sampler.reset()
      this.measureRecording(this.record, true)
      // A recovered recording that had reached its budget keeps its cutoff and notice.
      this.state = {
        ...this.state,
        recordingNotice:
          this.record.telemetryCutoffSeconds === undefined
            ? ''
            : recordingFullNotice,
      }
      deviceManager.beginWorkout(this.record.ownerId, this.record.id)
      this.sensorStateChanged()
      if (!(await this.persist())) throw new Error(this.state.error)
      if (
        epoch !== this.accountEpoch ||
        !this.engine ||
        !this.state.accessAllowed
      )
        throw new Error('The account changed while preparing this workout.')
      this.startTimer()
      void deviceManager
        .restoreWorkoutConnections(this.record.id)
        .catch(() => {})
    } catch (error) {
      if (this.record) deviceManager.endWorkout(this.record.id)
      this.engine = null
      this.record = null
      this.releaseLock?.()
      this.releaseLock = undefined
      throw error
    } finally {
      this.state = { ...this.state, busy: false }
      this.emit()
    }
  }
  async recover(record: LocalSessionRecord, ownerId: string) {
    if (this.actorOwnerId !== undefined && this.actorOwnerId !== ownerId)
      throw new Error('Sign in with the original account before recovery.')
    const epoch = this.accountEpoch
    if (this.engine || this.state.busy)
      throw new Error('A session is already open in this tab.')
    if (record.ownerId !== ownerId)
      throw new Error('Return to the original account to recover this session.')
    this.state = { ...this.state, busy: true }
    this.emit()
    try {
      this.finalized = false
      this.releaseLock = await reserveTrainingSession(ownerId, record.id)
      // The list may be stale: a different tab could have saved or discarded it.
      record = await readLocalSession(ownerId, record.id)
      if (epoch !== this.accountEpoch)
        throw new Error('The account changed during recovery.')
      this.engine = WorkoutSession.recover(record.snapshot, ownerId, clock)
      if (this.engine.startedAtUtc)
        this.lastErgMode = this.engine.currentOccurrence?.interval.ergMode
      this.record = structuredClone(record)
      this.powerLoad = new PowerLoad(this.record.telemetry?.samples)
      this.heartRateLimiter = HeartRateLimiter.fromSamples(
        this.record.telemetry?.samples ?? [],
        this.scoredRampWindow(),
      )
      this.spoken = new Set(record.snapshot.deliveredPromptKeys)
      this.lastCue = ''
      this.state = { ...this.state, error: '', accessAllowed: true }
      this.connectedSources.clear()
      this.sourceContinuity.clear()
      this.previousVirtualSpeed = undefined
      this.sampler.reset()
      this.measureRecording(this.record, true)
      // A recovered recording that had reached its budget keeps its cutoff and notice.
      this.state = {
        ...this.state,
        recordingNotice:
          this.record.telemetryCutoffSeconds === undefined
            ? ''
            : recordingFullNotice,
      }
      deviceManager.beginWorkout(this.record.ownerId, this.record.id)
      this.sensorStateChanged()
      if (!(await this.persist())) throw new Error(this.state.error)
      if (
        epoch !== this.accountEpoch ||
        !this.engine ||
        !this.state.accessAllowed
      )
        throw new Error('The account changed during recovery.')
      this.startTimer()
      if (this.record.mode !== 'manual')
        void deviceManager
          .restoreWorkoutConnections(this.record.id)
          .catch(() => {})
    } catch (error) {
      if (this.record) deviceManager.endWorkout(this.record.id)
      this.engine = null
      this.record = null
      this.releaseLock?.()
      this.releaseLock = undefined
      throw error
    } finally {
      this.state = { ...this.state, busy: false }
      this.emit()
    }
  }
  private startTimer() {
    this.lastSave = performance.now()
    this.timer = setInterval(() => {
      if (!this.engine) return
      const previous = this.engine.status
      try {
        this.tickSession()
        this.cue()
        this.emit()
        if (
          previous !== this.engine.status ||
          (!this.state.error &&
            performance.now() - this.lastSave >= 5000 &&
            !isFinalSession(this.engine.status))
        ) {
          this.lastSave = performance.now()
          void this.persist()
        }
        if (isFinalSession(this.engine.status) && this.timer) {
          clearInterval(this.timer)
          this.timer = undefined
        }
      } catch (error) {
        this.state = { ...this.state, error: (error as Error).message }
        this.emit()
        if (this.timer) clearInterval(this.timer)
      }
    }, 250)
    this.emit()
  }
  setCadenceStartArmed(armed: boolean) {
    if (this.cadenceStartArmed === armed) return
    this.cadenceStartArmed = armed
    this.emit()
  }
  private cancelAutomaticResume() {
    if (!this.resumeCadence) return
    this.resumeCadence = undefined
    if (this.engine?.resuming) {
      this.engine.cancelCountdown()
      this.autoResumeArmed = true
    }
  }

  private tickSession() {
    const cadence = this.resumeCadence
    if (cadence) {
      const { selections, devices } = deviceManager.getSnapshot()
      if (
        !this.record?.preferences.autoPause ||
        selections.cadenceRpm !== cadence.sourceId ||
        !devices.some(
          ({ source, state }) =>
            source.id === cadence.sourceId && state === 'connected',
        ) ||
        performance.now() - cadence.lastAt > sensorFreshnessMilliseconds
      )
        this.cancelAutomaticResume()
    }
    this.engine?.tick()
    if (!this.engine?.resuming) this.resumeCadence = undefined
  }

  async command(
    action: 'start' | 'cancel' | 'pause' | 'resume' | 'end' | 'endRamp',
    reason: PauseReason = 'manual',
  ) {
    if (!this.engine || !this.state.accessAllowed) return
    if (action === 'resume' && this.engine.status !== 'paused') return
    if (
      this.state.error &&
      action !== 'pause' &&
      action !== 'end' &&
      action !== 'cancel'
    )
      throw new Error('Retry local storage before continuing the workout.')
    bluetoothDebug.record(this.record?.ownerId ?? null, 'workout.command', {
      action,
      reason,
    })
    this.unlockAudio()
    if (action === 'resume' || action === 'start')
      this.wakeAttemptFailed = false
    if (action === 'resume' || action === 'start' || action === 'pause') {
      this.continuityId = crypto.randomUUID()
      this.ftpStop = undefined
      this.freeSpinArmed = false
    }
    this.pedaling = undefined
    if (action === 'start') {
      this.cadenceStartArmed = false
      this.engine.startCountdown()
      if (
        this.engine.status === 'starting' &&
        this.record?.snapshot.workout &&
        this.record.preferences.ergForTargets &&
        this.record.mode !== 'manual'
      )
        this.pendingErg = 'automatic'
    }
    if (action === 'cancel' || action === 'pause' || action === 'end')
      this.pendingErg = null
    if (action === 'cancel') {
      this.autoResumeArmed = false
      this.resumeCadence = undefined
      this.engine.cancelCountdown()
    }
    if (action === 'pause' && this.engine.status === 'running') {
      const previouslyActive =
        this.state.ergState === 'active' ? this.erg : undefined
      const freeRidePowerWatts = this.freeRidePowerWatts
      this.engine.pause(reason)
      this.autoResumeArmed = reason === 'autoPause'
      void this.stopErg()
      if (previouslyActive && !isFinalSession(this.engine.status))
        this.ergToResume = {
          id: previouslyActive.id,
          control: previouslyActive.control,
          freeRidePowerWatts,
        }
    }
    if (action === 'resume') {
      this.autoResumeArmed = false
      this.engine.resume()
    }
    if (action === 'endRamp' && this.engine.inScoredRamp) {
      this.tickSession()
      this.ftpStop = undefined
      this.enterRampFreeSpin('manual', this.engine.activeSeconds)
    }
    if (action === 'end') {
      this.ergToResume = undefined
      this.engine.end()
    }
    this.cue()
    this.emit()
    await this.persist()
  }
  async intensity(delta: number) {
    if (
      !this.engine?.plan ||
      this.engine.intensityLocked ||
      !this.state.accessAllowed ||
      this.state.error
    )
      return
    if (this.engine.status === 'starting' || (delta !== 1 && delta !== -1))
      return
    if (
      this.engine.intensityPercent + delta < 50 ||
      this.engine.intensityPercent + delta > 150
    )
      return
    this.engine.setIntensity(this.engine.intensityPercent + delta)
    // A rider's own change reaches the trainer at once, without the ERG timing offset.
    if (this.erg) this.erg.lastUpdateAt = -Infinity
    this.emit()
    await this.persist()
  }
  /**
   * The interval and position ERG follows. With an ERG timing offset, ERG runs that many
   * seconds ahead of the workout clock (stopping at the workout's end) for targets, ramps,
   * heart-rate limits and per-interval ERG on/off alike. A test ramp that ends when the
   * rider stops cannot be anticipated, so it and what follows use the workout clock.
   */
  private ergPosition() {
    const engine = this.engine
    const current = engine?.currentOccurrence
    const offset = this.record?.preferences.ergOffsetSeconds ?? 0
    if (
      !engine ||
      !current ||
      !engine.plan ||
      offset === 0 ||
      engine.inScoredRamp ||
      engine.rampEnded
    )
      return { occurrence: current, seconds: engine?.activeSeconds ?? 0 }
    const ahead = ergLookAhead(engine.plan, engine.activeSeconds, offset)
    return ahead.occurrence
      ? ahead
      : { occurrence: current, seconds: engine.activeSeconds }
  }

  private trainerTargetWatts(freeRidePowerWatts = this.freeRidePowerWatts) {
    const engine = this.engine
    const { occurrence: current, seconds } = this.ergPosition()
    if (
      !engine ||
      engine.status !== 'running' ||
      !this.record ||
      this.record.mode === 'manual' ||
      !this.state.accessAllowed ||
      this.state.error
    )
      return null
    if (this.record.snapshot.workout === null) return freeRidePowerWatts
    if (
      !current ||
      current.interval.ergMode === 'off' ||
      (current.interval.ergMode !== 'on' &&
        this.record.preferences.ergForTargets === false)
    )
      return null
    const heartRateLimit = current.interval.heartRateLimit
    if (heartRateLimit && current.interval.ergMode === 'on')
      return this.heartRateLimiter.target(
        current.key,
        seconds,
        current.interval.power,
        heartRateLimit,
        this.record.snapshot.ftpWatts,
      )
    const target = effectiveSessionTarget(
      current.interval.power,
      (seconds - current.offsetSeconds) / current.interval.durationSeconds!,
      this.record.snapshot.ftpWatts,
      engine.targetIntensityPercent,
    )
    if (target?.unit !== 'watts') return null
    return (
      target.target ??
      (target.minimum !== undefined && target.maximum !== undefined
        ? (target.minimum + target.maximum) / 2
        : null)
    )
  }

  private get rampStopPending() {
    return (
      this.ftpStop?.phase === 'ramp' &&
      performance.now() - this.ftpStop.lastAt <= sensorFreshnessMilliseconds
    )
  }

  private startPendingErg() {
    if (!this.pendingErg || this.rampStopPending) return
    if (
      !this.state.accessAllowed ||
      this.state.error ||
      !this.engine ||
      isFinalSession(this.engine.status)
    ) {
      this.pendingErg = null
      return
    }
    if (this.engine.status !== 'running') return
    if (typeof this.pendingErg === 'string') {
      const requestedInSettings = this.pendingErg === 'settings'
      const trainers = deviceManager
        .getSnapshot()
        .devices.filter(
          ({ state, trainerCapabilities }) =>
            state === 'connected' && trainerCapabilities?.targetPower,
        )
      const id = trainers.length === 1 ? trainers[0].source.id : null
      const control = id ? deviceManager.trainerControl(id) : undefined
      this.pendingErg = id && control ? { id, control } : null
      if (!this.pendingErg && requestedInSettings) {
        this.logErgEvent(
          trainers.length > 1 ? 'chooseTrainer' : 'trainerControlUnavailable',
        )
        this.state = {
          ...this.state,
          ergError:
            trainers.length > 1
              ? 'Choose a trainer in the workout dock, then press ERG.'
              : 'Connect an ERG-capable trainer in Sensors, then press ERG.',
        }
        this.emit()
        return
      }
    }
    const pending = this.pendingErg
    if (!pending) return
    if (deviceManager.trainerControl(pending.id) !== pending.control) {
      this.pendingErg = null
      return
    }
    const watts = this.trainerTargetWatts()
    if (
      watts === null ||
      pending.control.targetWatts(watts) === null ||
      !this.hasFreshTrainerReading(pending.id) ||
      this.state.ergState !== 'off'
    )
      return
    this.pendingErg = null
    void this.enableErg(pending.id).catch((error: Error) => {
      this.state = { ...this.state, ergError: error.message }
      this.emit()
    })
  }

  private restoreErgAtGo() {
    const previous = this.ergToResume
    if (!previous) return
    if (
      previous.control.error ||
      deviceManager.trainerControl(previous.id) !== previous.control ||
      !this.state.accessAllowed ||
      this.state.error ||
      this.state.ergError
    ) {
      this.ergToResume = undefined
      return
    }
    if (this.engine?.status !== 'running') return
    this.ergToResume = undefined
    const watts = this.trainerTargetWatts(previous.freeRidePowerWatts)
    if (
      this.state.ergState !== 'off' ||
      watts === null ||
      previous.control.targetWatts(watts) === null ||
      !this.hasFreshTrainerReading(previous.id)
    )
      return
    void this.enableErg(previous.id, previous.freeRidePowerWatts).catch(
      (error: Error) => {
        this.state = { ...this.state, ergError: error.message }
        this.emit()
      },
    )
  }

  async enableErg(id: string, freeRidePowerWatts: number | null = null) {
    const watts = this.trainerTargetWatts(freeRidePowerWatts)
    const control = deviceManager.trainerControl(id)
    bluetoothDebug.record(
      this.record?.ownerId ?? null,
      'erg.enableRequested',
      {
        targetWatts: watts,
        ergOffsetSeconds: this.record?.snapshot.workout
          ? this.record.preferences.ergOffsetSeconds
          : undefined,
      },
      id,
    )
    if (
      this.state.ergState !== 'off' ||
      watts === null ||
      !control ||
      control.targetWatts(watts) === null ||
      !this.hasFreshTrainerReading(id)
    )
      throw new Error(
        'ERG requires a connected trainer, a fresh reading and a power target in range.',
      )
    this.pendingErg = null
    if (this.record?.snapshot.workout === null) this.freeRidePowerWatts = watts
    const erg = {
      id,
      control,
      lastUpdateAt: performance.now(),
      lastKey: this.ergPosition().occurrence?.key,
    }
    this.erg = erg
    this.state = { ...this.state, ergState: 'starting', ergError: '' }
    this.emit()
    try {
      if (this.erg !== erg) return
      await control.start(watts)
      if (this.erg !== erg) return
      bluetoothDebug.record(
        this.record?.ownerId ?? null,
        'erg.active',
        { acknowledgedTargetWatts: control.acknowledgedTargetWatts },
        id,
      )
      this.state = { ...this.state, ergState: 'active' }
      this.engine?.recordTrainerMode(true)
      this.emit()
    } catch (error) {
      if (this.erg === erg)
        await this.stopErg(control.error || (error as Error).message)
    }
  }

  setFreeRideErgTarget(watts: number) {
    const erg = this.erg
    if (
      this.record?.snapshot.workout !== null ||
      !erg ||
      this.state.ergState !== 'active' ||
      this.trainerTargetWatts(watts) === null ||
      erg.control.targetWatts(watts) === null
    )
      throw new Error(
        'Enter a power target within the active trainer’s ERG range.',
      )
    this.freeRidePowerWatts = watts
    this.emit()
  }

  /** Free ride ERG starts at the rider's current power, rounded to the nearest 5 W. */
  async enableFreeRideErg(id: string) {
    if (this.record?.snapshot.workout !== null)
      throw new Error('Free ride ERG is only available during a free ride.')
    const trainer = deviceManager
      .getSnapshot()
      .devices.find(({ source }) => source.id === id)
    const watts = freeRideErgStartWatts(
      this.state.sensorReading?.powerWatts ?? trainer?.reading?.powerWatts,
      trainer?.trainerCapabilities?.targetPower,
    )
    if (watts === null)
      throw new Error(
        'ERG needs a current power reading from an ERG-capable trainer.',
      )
    await this.enableErg(id, watts)
  }

  /** Moves the free ride ERG target one 5 W step up or down within the trainer range. */
  stepFreeRideErg(direction: 1 | -1) {
    const current = this.freeRidePowerWatts
    const next =
      current === null || !this.erg
        ? null
        : freeRideErgStepTarget(
            current,
            direction,
            this.trainerPowerRange(this.erg.id),
          )
    if (next === null)
      throw new Error('The ERG target cannot move outside the trainer range.')
    this.setFreeRideErgTarget(next)
  }

  private trainerPowerRange(id: string) {
    return (
      deviceManager
        .getSnapshot()
        .devices.find(({ source }) => source.id === id)?.trainerCapabilities
        ?.targetPower ?? null
    )
  }

  async stopErg(message = '') {
    this.ergToResume = undefined
    this.pendingErg = null
    this.freeRidePowerWatts = null
    const erg = this.erg
    if (!erg) return
    bluetoothDebug.record(
      this.record?.ownerId ?? null,
      'erg.stopRequested',
      { fault: !!message },
      erg.id,
    )
    this.erg = undefined
    if (message) this.engine?.invalidateTrainerControl()
    this.engine?.recordTrainerMode(false)
    this.state = { ...this.state, ergState: 'stopping', ergError: message }
    const record = this.record
    try {
      await erg.control.stop()
    } catch (error) {
      message = erg.control.error || (error as Error).message
    } finally {
      // An unconfirmed stop (including a failed release before an acknowledged
      // Stop) must not be followed by any automatic restart.
      if (erg.control.error || message) {
        this.ergToResume = undefined
        this.pendingErg = null
      }
      this.state = {
        ...this.state,
        ergState: 'off',
        ergError: erg.control.error || message,
      }
      if (erg.control.releaseUnconfirmed) this.turnOffWorkoutErg(record)
      this.emit()
    }
    if (erg.control.releaseUnconfirmed) await this.persist()
  }

  /**
   * After a failed release the rider sees ERG off and must enable it again, so
   * the session's saved "Use ERG for workout targets" choice is turned off too.
   * A checkpoint recovery then cannot start ERG on its own.
   */
  private turnOffWorkoutErg(record: LocalSessionRecord | null) {
    const current = this.record
    if (
      !current ||
      current.id !== record?.id ||
      this.finalized ||
      !current.snapshot.workout ||
      !current.preferences.ergForTargets
    )
      return
    this.record = {
      ...current,
      preferences: { ...current.preferences, ergForTargets: false },
    }
  }

  private hasFreshTrainerReading(id: string) {
    const now = performance.now()
    return deviceManager
      .getSnapshot()
      .devices.some(
        ({ source, reading }) =>
          source.id === id &&
          reading?.speedMetersPerSecond != null &&
          reading.monotonicMilliseconds <= now &&
          now - reading.monotonicMilliseconds <= sensorFreshnessMilliseconds,
      )
  }

  private applyIntervalErgMode() {
    const engine = this.engine
    if (engine?.status !== 'running') return
    const mode = engine.inRampFreeSpin
      ? 'off'
      : this.ergPosition().occurrence?.interval.ergMode
    if (mode === this.lastErgMode) return
    this.lastErgMode = mode
    if (mode === 'off') {
      if (this.erg) this.logErgEvent('intervalErgOff')
      void this.stopErg()
    }
    if (
      mode === 'on' &&
      !this.erg &&
      !this.state.ergError &&
      this.record?.mode !== 'manual' &&
      this.state.accessAllowed
    )
      this.pendingErg = 'automatic'
  }

  private reconcileErg() {
    const erg = this.erg
    if (!erg) return
    if (
      erg.control.error ||
      deviceManager.trainerControl(erg.id) !== erg.control
    ) {
      void this.stopErg(
        erg.control.error ||
          'Trainer connection lost. Enable ERG again after reconnecting.',
      )
      return
    }
    if (!this.hasFreshTrainerReading(erg.id)) {
      deviceManager.reportStaleTrainer(erg.id)
      void this.stopErg(
        'Trainer readings became unavailable. Enable ERG again to resume control.',
      )
      return
    }
    const watts = this.trainerTargetWatts()
    if (watts === null || erg.control.targetWatts(watts) === null) {
      if (this.engine?.status === 'running')
        this.logErgEvent('trainerTargetUnavailable')
      void this.stopErg(
        this.engine?.status === 'running'
          ? 'The current interval has no supported ERG target. Enable ERG again during a supported interval.'
          : '',
      )
      return
    }
    const now = performance.now()
    if (this.rampStopPending) return
    const key = this.ergPosition().occurrence?.key
    if (
      this.state.ergState === 'active' &&
      (now - erg.lastUpdateAt >= 1000 || key !== erg.lastKey)
    ) {
      erg.lastUpdateAt = now
      erg.lastKey = key
      void erg.control.update(watts).catch((error: Error) => {
        if (this.erg === erg)
          void this.stopErg(erg.control.error || error.message)
      })
    }
  }
  async preferences(
    preferences: TrainingPreferences,
    ergRequest?: { trainerId?: string },
  ) {
    if (!this.record || !this.state.accessAllowed) return
    this.wakeAttemptFailed = false
    if (!preferences.wakeLock)
      this.state = { ...this.state, wakeLockNotice: '' }
    const changedErg =
      preferences.ergForTargets !== this.record.preferences.ergForTargets
    if (changedErg && this.state.ergState === 'stopping')
      throw new Error('Wait for the trainer to stop before changing ERG.')
    if (
      preferences.showCheerAnimation !==
      this.record.preferences.showCheerAnimation
    )
      this.livePublisher.clearCheerBurst()
    if (preferences.autoPause !== this.record.preferences.autoPause) {
      this.pedaling = undefined
      if (!preferences.autoPause) {
        this.cancelAutomaticResume()
        this.autoResumeArmed = false
      }
    }
    if (
      !preferences.sound ||
      !preferences.intervalChangeSounds ||
      preferences.volume !== this.record.preferences.volume
    )
      this.cancelIntervalTones()
    this.record = { ...this.record, preferences: { ...preferences } }
    this.unlockAudio()
    if (
      (changedErg || ergRequest) &&
      this.record.snapshot.workout &&
      this.record.mode !== 'manual'
    ) {
      if (!preferences.ergForTargets) await this.stopErg()
      else if (
        this.engine?.status === 'running' ||
        (this.engine?.status === 'starting' && !this.engine.resuming)
      ) {
        const id = ergRequest?.trainerId
        const control = id ? deviceManager.trainerControl(id) : undefined
        this.pendingErg = id && control ? { id, control } : 'settings'
      }
    }
    this.emit()
    if (!(await this.persist())) throw new Error(this.state.error)
  }
  async metadata(name: string, notes: string, rpe: number | null) {
    if (this.finalized)
      throw new Error('Edit saved ride details on the Rides page.')
    if (
      !this.record ||
      !this.engine ||
      !this.state.accessAllowed ||
      !isFinalSession(this.engine.status)
    )
      throw new Error('Open the original activity before editing its details.')
    if (
      !name.trim() ||
      name.length > 160 ||
      notes.length > 8000 ||
      (rpe !== null && (!Number.isInteger(rpe) || rpe < 1 || rpe > 10))
    )
      throw new Error('Activity details are invalid.')
    this.record = { ...this.record, name, notes, rpe }
    this.emit()
    if (!(await this.persist())) throw new Error(this.state.error)
  }
  currentRecord() {
    if (!this.record || !this.engine) return this.record
    const record = this.finalized
      ? this.record
      : { ...this.record, snapshot: this.engine.snapshot() }
    const cheerCount = this.livePublisher.cheerCount(record.id)
    return cheerCount && cheerCount > (record.cheerCount ?? 0)
      ? { ...record, cheerCount }
      : record
  }
  async setVirtualSensors(enabled: boolean) {
    if (
      !this.record ||
      this.record.mode === 'manual' ||
      !this.state.accessAllowed
    )
      return
    if (!enabled) {
      await deviceManager.disconnectAll()
      return
    }
    await deviceManager.select({
      ...noSensorSelections(),
      powerWatts: 'coregrind-virtual-sensors-v1',
      heartRateBpm: 'coregrind-virtual-sensors-v1',
      cadenceRpm: 'coregrind-virtual-sensors-v1',
    })
    await deviceManager.connectSelected()
  }
  private sensorStateChanged() {
    const sensors = deviceManager.getSnapshot()
    if (
      !sensors.virtualSpeedSelected ||
      this.previousVirtualSpeed?.powerSourceId !== sensors.selections.powerWatts
    )
      this.previousVirtualSpeed = undefined
    if (
      this.engine &&
      this.record &&
      this.record.mode !== 'manual' &&
      this.state.accessAllowed &&
      !isFinalSession(this.engine.status) &&
      sensors.ownerId === this.record.ownerId
    ) {
      try {
        const previous = this.engine.status
        this.tickSession()
        const connected = sensors.devices.filter(
          (device) =>
            device.state === 'connected' && device.selectedMetrics.length,
        )
        const ids = new Set(connected.map((device) => device.source.id))
        let changed = false
        for (const device of connected)
          if (!this.connectedSources.has(device.source.id)) {
            this.sensorEvent(device.source, 'connected')
            changed = true
          }
        for (const id of this.connectedSources)
          if (!ids.has(id)) {
            const source = this.record.telemetry?.sources.find(
              (source) => source.id === id,
            )
            if (source) this.sensorEvent(source, 'disconnected')
            changed = true
          }
        this.connectedSources = ids
        if (previous !== this.engine.status) this.cue()
        if (changed || previous !== this.engine.status) void this.persist()
      } catch (error) {
        this.state = { ...this.state, error: (error as Error).message }
      }
    }
    this.emit()
  }
  private sensorEvent(
    source: RecordedSensorSource,
    type: 'connected' | 'disconnected',
  ) {
    if (!this.record || !this.engine || isFinalSession(this.engine.status))
      return
    const telemetry = this.record.telemetry ?? emptyTelemetry()
    this.record = {
      ...this.record,
      telemetry: {
        ...telemetry,
        sources: telemetry.sources.some((s) => s.id === source.id)
          ? telemetry.sources
          : [...telemetry.sources, structuredClone(source)],
        events: [
          ...telemetry.events,
          {
            sourceId: source.id,
            type,
            activeSeconds: this.engine.activeSeconds,
            atUtc: clock.utcNow(),
          },
        ],
      },
    }
  }
  private receiveSensor(packet: SelectedSensorReading) {
    if (!this.record || this.record.mode === 'manual') return
    if (
      this.state.waitingForCadence &&
      this.engine?.status === 'ready' &&
      packet.reading.cadenceRpm !== null &&
      packet.reading.cadenceRpm > 0
    ) {
      void this.command('start').catch((error: Error) => {
        this.state = { ...this.state, error: error.message }
        this.emit()
      })
    }
    try {
      const wasRunning = this.engine?.status === 'running'
      if (!wasRunning) this.observePedaling(packet)
      this.recordSensor(packet)
      if (wasRunning) {
        if (this.engine?.inScoredRamp || this.engine?.inRampFreeSpin)
          this.observeFtpStop(packet)
        else this.observePedaling(packet)
      }
    } catch (error) {
      try {
        if (this.engine?.status === 'running') this.engine.pause('storage')
      } catch {
        /* Preserve original recording failure. */
      }
      this.state = {
        ...this.state,
        error: `Sensor recording failed: ${(error as Error).message}`,
      }
      this.emit()
    }
  }
  private enterRampFreeSpin(reason: 'pedalStop' | 'manual', cutoff: number) {
    this.engine?.endRamp(reason, cutoff)
    this.freeSpinArmed = false
    this.pendingErg = null
    void this.stopErg()
    // A continuing test restarts ERG with its next interval.
    if (this.engine?.continuesAfterRamp) this.lastErgMode = undefined
  }

  private observeFtpStop({
    reading,
    source,
    connectionId,
  }: SelectedSensorReading) {
    const engine = this.engine
    if (engine?.status !== 'running') return
    if (deviceManager.getSnapshot().selections.cadenceRpm !== source.id) return
    const at = reading.monotonicMilliseconds
    const rpm = reading.cadenceRpm
    const now = performance.now()
    if (
      rpm === null ||
      !Number.isFinite(rpm) ||
      rpm < 0 ||
      !Number.isFinite(at) ||
      at > now ||
      now - at > sensorFreshnessMilliseconds
    ) {
      this.ftpStop = undefined
      return
    }
    if (rpm > 0) {
      this.ftpStop = undefined
      if (engine.inRampFreeSpin) this.freeSpinArmed = true
      return
    }
    const previous = this.ftpStop
    const phase =
      engine.inScoredRamp || previous?.phase === 'ramp'
        ? 'ramp'
        : this.freeSpinArmed
          ? 'freeSpin'
          : null
    if (!phase) return
    if (
      !previous ||
      previous.phase !== phase ||
      previous.sourceId !== source.id ||
      previous.connectionId !== connectionId ||
      at <= previous.lastAt ||
      at - previous.lastAt > sensorFreshnessMilliseconds
    ) {
      this.ftpStop = {
        sourceId: source.id,
        connectionId,
        phase,
        firstAt: at,
        lastAt: at,
        cutoff: engine.activeSeconds,
      }
      return
    }
    previous.lastAt = at
    if (at - previous.firstAt < 5000) return
    this.ftpStop = undefined
    if (phase === 'ramp') {
      this.enterRampFreeSpin('pedalStop', previous.cutoff)
      this.emit()
      void this.persist()
    } else {
      this.freeSpinArmed = false
      void this.command('pause', 'ftpFreeSpin').catch((error: Error) => {
        this.state = { ...this.state, error: error.message }
        this.emit()
      })
    }
  }

  private observePedaling({
    reading,
    source,
    connectionId,
  }: SelectedSensorReading) {
    if (
      !this.record?.preferences.autoPause ||
      deviceManager.getSnapshot().selections.cadenceRpm !== source.id
    )
      return
    const now = performance.now()
    const at = reading.monotonicMilliseconds
    const rpm = reading.cadenceRpm
    if (
      source.kind !== 'physical' ||
      rpm === null ||
      !Number.isFinite(rpm) ||
      rpm < 0 ||
      !Number.isFinite(at) ||
      at > now ||
      now - at > sensorFreshnessMilliseconds
    ) {
      this.pedaling = undefined
      this.cancelAutomaticResume()
      return
    }
    if (this.resumeCadence) {
      const previous = this.resumeCadence
      if (
        rpm === 0 ||
        previous.sourceId !== source.id ||
        previous.connectionId !== connectionId ||
        at <= previous.lastAt ||
        at - previous.lastAt > sensorFreshnessMilliseconds
      )
        this.cancelAutomaticResume()
      else previous.lastAt = at
      return
    }
    if (
      this.engine?.status === 'paused' &&
      this.engine.pauseReason === 'autoPause'
    ) {
      if (rpm === 0) this.autoResumeArmed = true
      else if (this.autoResumeArmed && !this.state.error) {
        this.resumeCadence = { sourceId: source.id, connectionId, lastAt: at }
        void this.command('resume').catch((error: Error) => {
          this.cancelAutomaticResume()
          this.state = { ...this.state, error: error.message }
          this.emit()
        })
      }
      return
    }
    if (this.engine?.status !== 'running') return
    if (rpm > 0) {
      this.pedaling = {
        sourceId: source.id,
        connectionId,
        lastAt: at,
        stoppedSince: null,
      }
      return
    }
    const previous = this.pedaling
    if (
      !previous ||
      previous.sourceId !== source.id ||
      previous.connectionId !== connectionId ||
      at <= previous.lastAt ||
      at - previous.lastAt > sensorFreshnessMilliseconds
    ) {
      this.pedaling = undefined
      return
    }
    previous.lastAt = at
    previous.stoppedSince ??= at
    if (at - previous.stoppedSince >= 3000)
      void this.command('pause', 'autoPause').catch((error: Error) => {
        this.state = { ...this.state, error: error.message }
        this.emit()
      })
  }
  private recordSensor(packet: SelectedSensorReading) {
    const { reading, source, connectionId } = packet
    if (!this.engine || !this.record || !this.state.accessAllowed) return
    if (this.engine.status !== 'running') return
    this.tickSession()
    if (isFinalSession(this.engine.status)) {
      this.emit()
      void this.persist()
      return
    }
    if (
      !this.record.telemetry?.sources.some(
        (registered) => registered.id === source.id,
      )
    ) {
      const current = this.record.telemetry ?? emptyTelemetry()
      this.record = {
        ...this.record,
        telemetry: {
          ...current,
          sources: [...current.sources, structuredClone(source)],
        },
      }
    }
    const telemetry = this.record.telemetry ?? emptyTelemetry()
    let continuity = this.sourceContinuity.get(source.id)
    if (
      !continuity ||
      continuity.connectionId !== connectionId ||
      continuity.runtimeId !== this.continuityId
    ) {
      continuity = {
        connectionId,
        runtimeId: this.continuityId,
        id: crypto.randomUUID(),
      }
      this.sourceContinuity.set(source.id, continuity)
    }
    const { monotonicMilliseconds: _timestamp, ...values } = reading
    void _timestamp
    const sample: RecordedSensorSample = {
      ...values,
      activeSeconds: this.engine.activeSeconds,
      continuityId: continuity.id,
    }
    const sensors = deviceManager.getSnapshot()
    let virtualDistance = this.record.virtualDistance
    if (sensors.selections.speedMetersPerSecond === source.id) {
      const current =
        sample.speedMetersPerSecond == null
          ? undefined
          : {
              speedMetersPerSecond: sample.speedMetersPerSecond,
              activeSeconds: sample.activeSeconds,
              monotonicMilliseconds: reading.monotonicMilliseconds,
              continuityId: sample.continuityId,
            }
      if (current)
        virtualDistance = accumulateVirtualDistance(
          virtualDistance,
          this.previousPhysicalSpeed,
          current,
        )
      this.previousPhysicalSpeed = current
    }
    if (
      sensors.virtualSpeedSelected &&
      sensors.selections.powerWatts === source.id
    ) {
      const speed = virtualSpeedMetersPerSecond(
        reading.powerWatts,
        this.record.snapshot.weightKg,
      )
      if (speed === null) {
        this.previousVirtualSpeed = undefined
      } else {
        // Distance integrates every reading; the stored sample only marks that speed is derived.
        const previous = this.previousVirtualSpeed
        const current = {
          speedMetersPerSecond: speed,
          activeSeconds: sample.activeSeconds,
          monotonicMilliseconds: reading.monotonicMilliseconds,
          continuityId: sample.continuityId,
          powerSourceId: source.id,
        }
        virtualDistance = accumulateVirtualDistance(
          virtualDistance,
          previous,
          current,
        )
        this.previousVirtualSpeed = current
        sample.virtualSpeed = true
      }
    }
    this.record = {
      ...this.record,
      ...(virtualDistance && { virtualDistance }),
      telemetry,
    }
    this.storeSamples(this.sampler.offer(sample))
    if (
      sensors.selections.heartRateBpm === source.id &&
      sample.heartRateBpm != null
    )
      this.heartRateLimiter.heartRate(sample.activeSeconds, sample.heartRateBpm)
    if (
      sensors.selections.powerWatts === source.id &&
      sample.powerWatts != null &&
      this.engine.inScoredRamp
    )
      this.heartRateLimiter.rampPower(sample.activeSeconds, sample.powerWatts)
  }
  /**
   * Stores samples the sampler kept, within a budget that keeps the uploaded recording (with
   * derived virtual speed) under the server's and local storage's size limit. Past the budget
   * the ride continues and still saves, ends and synchronizes, without further sensor samples.
   */
  private storeSamples(additions: readonly RecordedSensorSample[]) {
    if (!additions.length || !this.record) return
    const weightKg = this.record.snapshot.weightKg
    const accepted: RecordedSensorSample[] = []
    for (const sample of additions) {
      const characters = sampleCharacters(
        sample,
        weightKg,
        this.speedCounter.count(sample, weightKg),
      )
      if (
        this.state.recordingNotice ||
        this.baseCharacters +
          this.journalCharacters +
          this.sampleCharacters +
          characters >
          localRecordingLimitCharacters - recordingMarginCharacters
      ) {
        this.recordingFull()
        break
      }
      this.sampleCharacters += characters
      accepted.push(sample)
    }
    if (!accepted.length) return
    this.record = withSamples(this.record, accepted)
    for (const sample of accepted) this.powerLoad.add(sample)
  }
  /** Ends sensor storage for this recording; the cutoff is checkpointed so a recovery keeps it. */
  private recordingFull() {
    if (this.state.recordingNotice) return
    this.state = { ...this.state, recordingNotice: recordingFullNotice }
    if (this.record && this.engine)
      this.record = {
        ...this.record,
        telemetryCutoffSeconds: Math.min(
          this.engine.activeSeconds,
          this.engine.snapshot().activeSeconds,
        ),
      }
    this.emit()
    void this.persist()
  }
  /**
   * Measures the recording for the sample budget: at a checkpoint, a start or a recovery. The
   * budget reserves the journal entries and prompt history the rest of the plan can add.
   */
  private measureRecording(record: LocalSessionRecord, samplesToo = false) {
    const telemetry = record.telemetry
    this.baseCharacters = JSON.stringify(
      telemetry ? { ...record, telemetry: { ...telemetry, samples: [] } } : record,
    ).length
    this.journalCharacters = this.engine
      ? plannedJournalCharacters(
          this.engine,
          record.snapshot.deliveredPromptKeys,
        )
      : 0
    if (samplesToo) {
      const weightKg = record.snapshot.weightKg
      this.speedCounter = new VirtualSpeedCounter()
      this.sampleCharacters = (telemetry?.samples ?? []).reduce(
        (total, sample) =>
          total +
          sampleCharacters(
            sample,
            weightKg,
            this.speedCounter.count(sample, weightKg),
          ),
        0,
      )
    }
  }
  /**
   * The recording to write. A running ride adds each source's latest reading not stored yet, so
   * a recovery from this checkpoint keeps coverage up to it; the ride's own samples are unchanged.
   * Once the budget is full no endpoints are added, so a recovery keeps the same telemetry cutoff.
   * Should rider actions grow the journal past the margin, the newest samples make room, so a
   * checkpoint and the final save always fit within the size limit.
   */
  private checkpointRecord(record: LocalSessionRecord) {
    this.measureRecording(record)
    const weightKg = record.snapshot.weightKg
    const endpoints =
      this.engine?.status === 'running' && !this.state.recordingNotice
        ? this.sampler.endpoints()
        : []
    let endpointCharacters = endpoints.reduce(
      (total, sample) => total + sampleCharacters(sample, weightKg, 2),
      0,
    )
    const fits = () =>
      this.baseCharacters + this.sampleCharacters + endpointCharacters <=
      localRecordingLimitCharacters
    if (!fits()) {
      endpoints.length = 0
      endpointCharacters = 0
    }
    if (!fits() && this.record?.id === record.id) {
      const samples = [...(this.record.telemetry?.samples ?? [])]
      // Without their derived speed, so this can drop more samples than needed, never fewer.
      while (samples.length && !fits())
        this.sampleCharacters -= sampleCharacters(samples.pop()!, weightKg, 0)
      this.record = {
        ...this.record,
        telemetry: { ...this.record.telemetry!, samples },
      }
      record = { ...record, telemetry: this.record.telemetry }
      this.measureRecording(record, true)
      this.powerLoad = new PowerLoad(samples)
      this.recordingFull()
      record = {
        ...record,
        telemetryCutoffSeconds: this.record.telemetryCutoffSeconds,
      }
    }
    return endpoints.length ? withSamples(record, endpoints) : record
  }
  /** Active seconds of the scored ramp as ridden, for the heart-rate controller's FTP estimate. */
  private scoredRampWindow() {
    const engine = this.engine
    const scoredIds =
      engine?.plan &&
      this.record?.snapshot.workout?.coreGrindFtpTest?.scoredIntervalIds
    if (!engine?.plan || !scoredIds) return undefined
    const scored = engine.plan.occurrences.filter((o) =>
      scoredIds.includes(o.intervalId),
    )
    const last = scored[scored.length - 1]
    return last
      ? {
          from: scored[0].offsetSeconds,
          to: last.offsetSeconds + last.interval.durationSeconds!,
        }
      : undefined
  }
  async persist(): Promise<boolean> {
    if (this.finalized) return true
    if (this.discarding) return false
    if (!this.engine || !this.record) return false
    this.saveRequested = true
    if (this.saving) {
      await this.writes
      return !this.state.error
    }
    this.saving = true
    const write = async () => {
      do {
        this.saveRequested = false
        // A paused or finished ride keeps each source's latest reading, so coverage reaches the pause.
        if (this.engine && this.engine.status !== 'running')
          this.storeSamples(this.sampler.flush())
        let record = this.currentRecord()
        if (!record) break
        try {
          if (
            isFinalSession(record.snapshot.status) &&
            record.visibility === undefined
          ) {
            const epoch = this.accountEpoch
            const visibility = this.state.accessAllowed
              ? await resolveActivityVisibility(record.ownerId)
              : 'private'
            record = {
              ...record,
              visibility: this.accountEpoch === epoch ? visibility : 'private',
            }
            if (this.record?.id === record.id)
              this.record = { ...this.record, visibility: record.visibility }
          }
          record = this.checkpointRecord(record)
          await writeLocalSession(record)
          if (this.record?.id === record.id) {
            this.record = {
              ...this.record,
              snapshot: record.snapshot,
              cheerCount: record.cheerCount,
            }
            this.state = {
              ...this.state,
              error: '',
              savedAtUtc: record.snapshot.updatedAtUtc,
            }
            if (isFinalSession(record.snapshot.status)) {
              // The summary may stay open, but the durable final recording is
              // immutable to this actor so synchronization can safely own it.
              this.finalized = true
              deviceManager.endWorkout(record.id)
              this.saveRequested = false
              this.releaseLock?.()
              this.releaseLock = undefined
            }
          }
        } catch (error) {
          if (this.record?.id === record.id) {
            this.cadenceStartArmed = false
            if (this.engine?.status === 'starting')
              this.engine.cancelCountdown()
            if (this.engine?.status === 'running') this.engine.pause('storage')
            this.state = { ...this.state, error: (error as Error).message }
          }
          this.saveRequested = false
          break
        }
        this.emit()
      } while (this.saveRequested && !this.discarding)
      this.emit()
    }
    this.writes = write().finally(() => {
      this.saving = false
    })
    await this.writes
    return !this.state.error
  }
  async close() {
    if (!this.engine) return
    if (!isFinalSession(this.engine.status))
      throw new Error('End or discard the current session first.')
    if (!(await this.persist())) throw new Error(this.state.error)
    this.clear()
  }
  async discard({ beforeStart = false } = {}) {
    if (!this.engine || !this.record || !this.state.accessAllowed) return
    if (beforeStart) {
      if (
        this.engine.status !== 'ready' &&
        (this.engine.status !== 'starting' || this.engine.resuming)
      )
        throw new Error('The session has already started.')
      this.cadenceStartArmed = false
      this.engine.cancelCountdown()
    } else if (!['paused', 'ready'].includes(this.engine.status)) {
      throw new Error('Pause before discarding a session.')
    }
    this.discarding = true
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    try {
      await this.writes
      await discardLocalSession(this.record.ownerId, this.record.id)
      this.publishLiveRide(null, null, true)
      this.clear()
    } catch (error) {
      this.startTimer()
      throw error
    } finally {
      this.discarding = false
    }
  }
  private clear() {
    this.cancelIntervalTones()
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    if (this.record) deviceManager.endWorkout(this.record.id)
    this.connectedSources.clear()
    this.sourceContinuity.clear()
    this.sampler.reset()
    this.previousVirtualSpeed = undefined
    this.previousPhysicalSpeed = undefined
    this.powerLoad = new PowerLoad()
    this.heartRateLimiter = new HeartRateLimiter()
    this.pendingErg = null
    this.freeRidePowerWatts = null
    this.engine = null
    this.record = null
    this.finalized = false
    this.lastErgMode = undefined
    this.ftpStop = undefined
    this.freeSpinArmed = false
    this.cadenceStartArmed = false
    this.pedaling = undefined
    this.autoResumeArmed = false
    this.resumeCadence = undefined
    this.ergToResume = undefined
    this.spoken.clear()
    this.lastCue = ''
    window.speechSynthesis?.cancel()
    this.releaseLock?.()
    this.releaseLock = undefined
    this.state = {
      ...this.state,
      error: '',
      savedAtUtc: null,
      accessAllowed: false,
      ergError: '',
      recordingNotice: '',
    }
    this.emit()
  }
  revokeAccess() {
    if (!this.engine) return
    this.cadenceStartArmed = false
    this.autoResumeArmed = false
    this.resumeCadence = undefined
    this.ergToResume = undefined
    if (this.engine.status === 'starting') this.engine.cancelCountdown()
    if (this.engine.status === 'running') this.engine.pause('account')
    this.state = { ...this.state, accessAllowed: false }
    this.emit()
    const id = this.record?.id
    void this.persist().then((saved) => {
      if (saved && !this.state.accessAllowed && this.record?.id === id)
        this.clear()
    })
  }
  allowOwner(ownerId: string) {
    if (this.record?.ownerId === ownerId && !this.state.accessAllowed) {
      this.state = { ...this.state, accessAllowed: true }
      this.emit()
    }
  }
  private unlockAudio(sound = this.record?.preferences.sound) {
    if (!sound) return
    try {
      this.audio ??= new AudioContext()
      void this.audio.resume().catch(() => {})
    } catch {
      /* Visual controls remain available. */
    }
  }
  private cancelIntervalTones() {
    for (const tone of this.intervalTones) tone.stop()
    this.intervalTones.clear()
    this.scheduledInterval = undefined
  }

  private cueInterval() {
    const engine = this.engine
    const preferences = this.record?.preferences
    const audio = this.audio
    if (
      engine?.status !== 'running' ||
      engine.inRampFreeSpin ||
      !preferences?.sound ||
      !preferences.intervalChangeSounds ||
      !preferences.volume ||
      audio?.state !== 'running'
    ) {
      this.cancelIntervalTones()
      return
    }
    const next = engine.nextOccurrence
    const current = engine.currentOccurrence
    if (!next || !current || next.key === this.scheduledInterval) return
    const remaining = next.offsetSeconds - engine.activeSeconds
    if (remaining > 3.25) return
    this.scheduledInterval = next.key
    const spacing = Math.min(1, (next.offsetSeconds - current.offsetSeconds) / 4)
    const now = audio.currentTime
    for (const beatsBefore of [3, 2, 1, 0]) {
      const delay = remaining - beatsBefore * spacing
      if (delay < 0 || (delay === 0 && this.lastCue.startsWith('count-')))
        continue
      const tone = this.playTone(
        audio,
        beatsBefore ? 440 : 880,
        preferences.volume,
        now + delay,
        0.12,
      )
      if (tone) {
        this.intervalTones.add(tone)
        tone.onended = () => this.intervalTones.delete(tone)
      }
    }
  }

  private playTone(
    audio: AudioContext,
    frequency: number,
    volume: number,
    start: number,
    duration: number,
  ) {
    if (!volume) return
    try {
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(volume * 0.15, start)
      gain.gain.exponentialRampToValueAtTime(volume * 0.001, start + duration)
      oscillator.connect(gain)
      gain.connect(audio.destination)
      oscillator.start(start)
      oscillator.stop(start + duration)
      return oscillator
    } catch {
      /* Optional audio cannot interrupt recording. */
    }
  }

  private cue() {
    this.cueInterval()
    const engine = this.engine
    if (!engine) return
    const message = engine.activePrompt
    if (engine.status !== 'running') window.speechSynthesis?.cancel()
    if (
      engine.status === 'running' &&
      message &&
      !this.spoken.has(message.key)
    ) {
      this.spoken.add(message.key)
      if (
        message.visible &&
        message.prompt.speak &&
        this.record?.preferences.sound &&
        'speechSynthesis' in window
      ) {
        try {
          window.speechSynthesis.cancel()
          const speech = new SpeechSynthesisUtterance(message.prompt.text)
          speech.volume = this.record.preferences.volume
          window.speechSynthesis.speak(speech)
        } catch {
          /* Coaching remains visible if browser speech is unavailable. */
        }
      }
    }
    const cue =
      engine.status === 'starting'
        ? `count-${engine.countdownSeconds}`
        : engine.status
    if (cue === this.lastCue) return
    const previous = this.lastCue
    this.lastCue = cue
    if (
      !this.record?.preferences.sound ||
      !this.audio ||
      this.audio.state !== 'running'
    )
      return
    if (!(
      cue.startsWith('count-') ||
      cue === 'completed' ||
      cue === 'paused' ||
      (cue === 'running' &&
        (previous.startsWith('count-') || previous === 'paused'))
    ))
      return
    this.playTone(
      this.audio,
      cue === 'running' || cue === 'completed' ? 880 : 440,
      this.record.preferences.volume,
      this.audio.currentTime,
      0.15,
    )
  }
  private updateWakeLock() {
    const shouldHold =
      this.engine?.status === 'running' &&
      this.state.accessAllowed &&
      this.record?.preferences.wakeLock &&
      document.visibilityState === 'visible'
    if (!shouldHold) {
      void this.wakeLock?.release().catch(() => {})
      this.wakeLock = undefined
      return
    }
    if (
      (this.wakeLock && !this.wakeLock.released) ||
      this.requestingWakeLock ||
      this.wakeAttemptFailed
    )
      return
    if (!navigator.wakeLock) {
      if (!this.state.wakeLockNotice) {
        this.state = {
          ...this.state,
          wakeLockNotice: 'Screen wake lock is unavailable in this browser.',
        }
        this.listeners.forEach((l) => l())
      }
      return
    }
    this.requestingWakeLock = true
    void navigator.wakeLock
      .request('screen')
      .then((lock) => {
        this.wakeLock = lock
        if (
          this.engine?.status !== 'running' ||
          !this.state.accessAllowed ||
          !this.record?.preferences.wakeLock ||
          document.visibilityState !== 'visible'
        ) {
          void lock.release().catch(() => {})
          this.wakeLock = undefined
        }
        this.state = { ...this.state, wakeLockNotice: '' }
      })
      .catch(() => {
        this.wakeAttemptFailed = true
        this.state = {
          ...this.state,
          wakeLockNotice:
            'Screen wake lock could not be acquired; your workout can continue.',
        }
      })
      .finally(() => {
        this.requestingWakeLock = false
        this.listeners.forEach((l) => l())
      })
  }
}

export const sessionRuntime: SessionRuntime =
  import.meta.hot?.data.sessionRuntime ?? new SessionRuntime()
if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.sessionRuntime = sessionRuntime
  })
