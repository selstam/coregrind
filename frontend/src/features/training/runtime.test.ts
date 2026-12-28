import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  virtualSpeedMetersPerSecond,
  type SelectedSensorReading,
  type SensorDeviceState,
} from '@coregrind/trainer-core'
import { formatDuration, WorkoutSession, type WorkoutDocument } from '@coregrind/workout-core'
import {
  emptyTelemetry,
  sensorStatistics,
  validateTelemetry,
  withVirtualSpeedSamples,
} from './telemetry'
import { activityPowerLoad } from './powerLoad'
import { plannedJournalCharacters } from './recordingBudget'
import { compileWorkout, promptEvents } from '@coregrind/workout-core'
import type { LocalSessionRecord } from './storage'

const defaultRecordingLimit = 32 * 1024 * 1024
const localRecordingLimitCharacters = defaultRecordingLimit

const mocks = vi.hoisted(() => ({
  subscribeReadings:
    vi.fn<
      (
        receive: (packet: SelectedSensorReading, ownerId: string) => void,
      ) => void
    >(),
  getSnapshot: vi.fn(),
  subscribe: vi.fn<(changed: () => void) => void>(),
  restoreWorkoutConnections: vi.fn(async () => {}),
  trainerControl: vi.fn(),
  readLocalSession: vi.fn(),
  discardLocalSession: vi.fn(async () => {}),
  writeLocalSession: vi.fn<(record: unknown) => Promise<void>>(async () => {}),
  limit: 32 * 1024 * 1024,
}))

vi.mock('../devices/deviceManager', () => ({
  deviceManager: {
    reportStaleTrainer: vi.fn(),
    subscribe: mocks.subscribe,
    subscribeReadings: mocks.subscribeReadings,
    getSnapshot: mocks.getSnapshot,
    beginWorkout: vi.fn(),
    restoreWorkoutConnections: mocks.restoreWorkoutConnections,
    trainerControl: mocks.trainerControl,
    endWorkout: vi.fn(),
  },
}))
vi.mock('./sessionLocks', () => ({
  reserveTrainingSession: async () => () => {},
}))
vi.mock('./storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./storage')>()),
  readLocalSession: mocks.readLocalSession,
  discardLocalSession: mocks.discardLocalSession,
  writeLocalSession: mocks.writeLocalSession,
  get localRecordingLimitCharacters() {
    return mocks.limit
  },
}))

const ownerId = 'test-rider'
const cadenceDevice: SensorDeviceState = {
  source: {
    id: 'cadence',
    name: 'Test cadence',
    kind: 'virtual',
    metrics: ['cadenceRpm'],
  },
  state: 'connected',
  reconnecting: false,
  error: '',
  reading: null,
  lastObservedAtUtc: null,
  selectedMetrics: ['cadenceRpm'],
}
const workout: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Cadence start test',
  sport: 'cycling',
  blockDefinitions: [],
  sequence: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Steady',
      type: 'steady',
      durationSeconds: 60,
      power: { unit: 'ftp', target: 0.7 },
    },
  ],
}

function timedErgTrainer() {
  const trainer: SensorDeviceState = {
    ...cadenceDevice,
    source: { ...cadenceDevice.source, id: 'trainer', kind: 'physical' },
    trainerCapabilities: {
      reportsDistance: false,
      targetPower: { minimumWatts: 30, maximumWatts: 300, incrementWatts: 1 },
    },
    reading: {
      sourceId: 'trainer',
      observedAtUtc: new Date().toISOString(),
      get monotonicMilliseconds() {
        return performance.now()
      },
      cadenceRpm: 75,
      heartRateBpm: null,
      powerWatts: 110,
      speedMetersPerSecond: 5,
    },
  }
  const control = {
    error: '',
    targetWatts: (watts: number) =>
      watts >= 30 && watts <= 300 ? watts : null,
    start: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
  }
  mocks.trainerControl.mockReturnValue(control)
  return { trainer, control }
}

function absoluteWorkout() {
  const absolute = structuredClone(workout)
  const interval = absolute.sequence[0]
  if (interval.type !== 'steady') throw new Error('Expected steady interval.')
  interval.power = { unit: 'watts', target: 150 }
  return absolute
}

async function prepare(
  devices: SensorDeviceState[] = [],
  document: WorkoutDocument | null = workout,
  defaults: {
    ergForTargets?: boolean
    autoPause?: boolean
    sound?: boolean
    intervalChangeSounds?: boolean
    messageSize?: 'small' | 'medium' | 'large'
    metricSize?: 'small' | 'medium' | 'large'
    ergOffsetSeconds?: 0 | -1 | -2
  } = {},
) {
  mocks.getSnapshot.mockReturnValue({
    ownerId,
    devices,
    selections: { cadenceRpm: devices[0]?.source.id ?? null },
  })
  const { sessionRuntime } = await import('./runtime')
  await sessionRuntime.prepare(
    { ownerId, workout: document, ftpWatts: 200, weightKg: null },
    { sound: false, wakeLock: false, ...defaults },
  )
  return sessionRuntime
}

function receiveCadence(
  cadenceRpm: number | null,
  source = cadenceDevice.source,
  connectionId = 1,
  ageMilliseconds = 0,
) {
  mocks.subscribeReadings.mock.lastCall![0](
    {
      source,
      connectionId,
      reading: {
        sourceId: source.id,
        observedAtUtc: new Date().toISOString(),
        monotonicMilliseconds: performance.now() - ageMilliseconds,
        cadenceRpm,
        powerWatts: null,
        heartRateBpm: null,
      },
    },
    ownerId,
  )
}

function setWorkoutTabHidden(hidden: boolean) {
  Object.defineProperties(document, {
    hidden: { configurable: true, value: hidden },
    visibilityState: {
      configurable: true,
      value: hidden ? 'hidden' : 'visible',
    },
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('training sessions', () => {
  it.each([workout, absoluteWorkout(), null])(
    'requires FTP before preparing a new ride',
    async (plan) => {
      const { sessionRuntime } = await import('./runtime')
      await expect(
        sessionRuntime.prepare({
          ownerId,
          workout: plan,
          ftpWatts: null,
          weightKg: null,
        }),
      ).rejects.toThrow('Set your FTP')
      expect(sessionRuntime.getSnapshot().record).toBeNull()
    },
  )
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mocks.limit = defaultRecordingLimit
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'performance'],
    })
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', new EventTarget())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([
    [undefined, false, 100],
    [90, false, 90],
    [110, false, 110],
    [110, true, 100],
  ])('prepares sensor-free workouts with intensity %s and lock %s', async (
    intensityPercent,
    disableIntensityChange,
    expected,
  ) => {
    mocks.getSnapshot.mockReturnValue({ ownerId, devices: [], selections: {} })
    const { prepareWorkout } = await import('./prepareWorkout')
    const { sessionRuntime } = await import('./runtime')
    await prepareWorkout(
      ownerId,
      { ...workout, disableIntensityChange },
      'workout-id',
      3,
      {
        firstName: 'Test',
        lastName: 'Rider',
        displayName: '',
        locale: 'en',
        countryCode: 'SE',
        timeZone: 'Europe/Stockholm',
        unitSystem: 'metric',
        weightKg: null,
        heightMeters: null,
        ftpWatts: 200,
        ftpStatus: 'known',
        equipmentIntent: 'none',
        themeFamily: 'coregrind',
        themeAppearance: 'dark',
      },
      { intensityPercent },
    )
    expect(sessionRuntime.getSnapshot().record?.snapshot).toMatchObject({
      workoutId: 'workout-id',
      workoutRevision: 3,
      status: 'ready',
      intensityPercent: expected,
      initialIntensityPercent: expected,
    })
  })

  it('records all 90 minutes at the exact monotonic finish boundary', () => {
    let milliseconds = 0
    const plan = structuredClone(workout)
    if (plan.sequence[0].type !== 'steady') throw new Error('Expected steady interval')
    plan.sequence[0].durationSeconds = 5400
    const engine = new WorkoutSession(
      { ownerId, workout: plan, ftpWatts: 200, weightKg: null },
      {
        nowMilliseconds: () => milliseconds,
        utcNow: () => new Date(Date.UTC(2026, 11, 7) + milliseconds).toISOString(),
      },
    )
    engine.startCountdown()
    milliseconds = 3000
    engine.tick()
    for (milliseconds += 173; milliseconds < 5403000; milliseconds += 173)
      engine.tick()
    expect(engine.status).toBe('running')
    milliseconds = 5403000
    engine.tick()
    const snapshot = engine.snapshot()
    expect(snapshot.status).toBe('completed')
    expect(snapshot.events.at(-1)).toMatchObject({ type: 'complete', activeSeconds: 5400 })
    expect(formatDuration(snapshot.activeSeconds)).toBe('1:30:00')
  })

  it.each([true, false])('schedules interval sounds only when enabled in the profile (%s)', async (intervalChangeSounds) => {
    const tones: { frequency: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = []
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      get currentTime() { return performance.now() / 1000 }
      resume = async () => {}
      createOscillator() {
        const tone = { frequency: { value: 0 }, start: vi.fn(), stop: vi.fn(), connect: vi.fn() }
        tones.push(tone)
        return tone
      }
      createGain() {
        return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }
      }
    })
    const plan = structuredClone(workout)
    const interval = plan.sequence[0]
    if (interval.type !== 'steady') throw new Error('Expected steady interval')
    interval.durationSeconds = 10
    plan.sequence.push({ ...interval, id: '00000000-0000-4000-8000-000000000002' })
    const runtime = await prepare([], plan, { sound: true, intervalChangeSounds })
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(9000)
    tones.length = 0
    await vi.advanceTimersByTimeAsync(1000)
    expect(tones.map(({ frequency, start }) => [frequency.value, start.mock.calls[0][0]])).toEqual(
      intervalChangeSounds ? [[440, 10], [440, 11], [440, 12], [880, 13]] : [],
    )
    const intervalTones = [...tones]
    await runtime.command('pause')
    for (const tone of intervalTones) expect(tone.stop).toHaveBeenLastCalledWith()
    await vi.advanceTimersByTimeAsync(1000)
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(2750)
    tones.length = 0
    await vi.advanceTimersByTimeAsync(250)
    expect(tones.filter(({ frequency }) => frequency.value === 880).map(({ start }) => start.mock.calls[0][0])).toEqual(
      intervalChangeSounds ? [17, 14] : [14],
    )
  })

  it('defaults workout messages to medium and applies size changes from the dock', async () => {
    const runtime = await prepare()
    expect(runtime.currentRecord()!.preferences.messageSize).toBe('medium')
    await runtime.preferences({ ...runtime.currentRecord()!.preferences, messageSize: 'small' })
    expect(runtime.currentRecord()!.preferences.messageSize).toBe('small')
  })

  it('defaults live numbers to small and applies size changes from the dock', async () => {
    const runtime = await prepare()
    expect(runtime.currentRecord()!.preferences.metricSize).toBe('small')
    await runtime.preferences({ ...runtime.currentRecord()!.preferences, metricSize: 'large' })
    expect(runtime.currentRecord()!.preferences.metricSize).toBe('large')
  })

  it('uses the saved live number size when preparing', async () => {
    const runtime = await prepare([], workout, { metricSize: 'medium' })
    expect(runtime.currentRecord()!.preferences.metricSize).toBe('medium')
  })

  it('uses the saved workout message size when preparing', async () => {
    const runtime = await prepare([], workout, { messageSize: 'large' })
    expect(runtime.currentRecord()!.preferences.messageSize).toBe('large')
  })

  it.each(['ready', 'starting'] as const)(
    'cancels and removes a free ride while %s',
    async (status) => {
      const runtime = await prepare([], null)
      const id = runtime.currentRecord()!.id
      if (status === 'starting') await runtime.command('start')
      expect(runtime.getSnapshot().progress?.status).toBe(status)
      await runtime.discard({ beforeStart: true })
      await vi.advanceTimersByTimeAsync(4000)
      expect(mocks.discardLocalSession).toHaveBeenCalledWith(ownerId, id)
      expect(runtime.currentRecord()).toBeNull()
    },
  )

  it('protects a ride that has already started from pre-start cancellation', async () => {
    const runtime = await prepare([], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(4000)
    await runtime.command('pause')
    await expect(runtime.discard({ beforeStart: true })).rejects.toThrow(
      'already started',
    )
    expect(mocks.discardLocalSession).not.toHaveBeenCalled()
    expect(runtime.currentRecord()?.snapshot.activeSeconds).toBe(1)
  })

  it('records an open-ended ride with sensors and finishes it from the running state', async () => {
    const runtime = await prepare([cadenceDevice], null)
    receiveCadence(80)
    expect(runtime.getSnapshot().progress).toMatchObject({
      status: 'ready',
      durationSeconds: null,
    })
    await runtime.command('start')
    receiveCadence(80)
    await vi.advanceTimersByTimeAsync(3000)
    receiveCadence(90)
    await vi.advanceTimersByTimeAsync(61000)
    await runtime.intensity(1)
    await runtime.command('pause')
    receiveCadence(95)
    await vi.advanceTimersByTimeAsync(5000)
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(4000)
    receiveCadence(100)
    await runtime.command('end')
    const record = runtime.currentRecord()!
    expect(record.name).toBe('Free ride')
    expect(record.snapshot).toMatchObject({
      workout: null,
      workoutId: null,
      activeSeconds: 62,
      status: 'completed',
      intensityPercent: 100,
      deliveredPromptKeys: [],
    })
    expect(record.snapshot.events.map(({ type }) => type)).toEqual([
      'start',
      'pause',
      'resume',
      'complete',
    ])
    expect(
      record.telemetry?.samples.map(({ cadenceRpm }) => cadenceRpm),
    ).toEqual([90, 100])
    expect(record.telemetry?.samples[0].continuityId).not.toBe(
      record.telemetry?.samples[1].continuityId,
    )
  })

  it('recovers a sensor-free ride paused and saves it without fabricating samples', async () => {
    const runtime = await prepare([], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(8000)
    const checkpoint = runtime.currentRecord()!
    vi.resetModules()
    mocks.readLocalSession.mockResolvedValueOnce(checkpoint)
    const { sessionRuntime: recovered } = await import('./runtime')
    await recovered.recover(checkpoint, ownerId)
    expect(recovered.getSnapshot().progress?.status).toBe('paused')
    await vi.advanceTimersByTimeAsync(10000)
    await recovered.command('end')
    expect(recovered.currentRecord()).toMatchObject({
      id: checkpoint.id,
      snapshot: { status: 'completed', activeSeconds: 5, workout: null },
      telemetry: { samples: [] },
    })
  })

  it('keeps the calendar entry and Hub workout in a recovered no-device recording', async () => {
    const origin = {
      workoutId: '00000000-0000-4000-8000-000000000101',
      workoutRevision: 3,
      hubWorkoutId: '00000000-0000-4000-8000-000000000101',
      calendarEntryId: '00000000-0000-4000-8000-000000000201',
      timeZone: 'Europe/Stockholm',
    }
    mocks.getSnapshot.mockReturnValue({ ownerId, devices: [], selections: {} })
    const { sessionRuntime: runtime } = await import('./runtime')
    await runtime.prepare({ ownerId, workout, ftpWatts: 200, weightKg: null, ...origin },
      { sound: false, wakeLock: false })
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(8000)
    const checkpoint = runtime.currentRecord()!
    vi.resetModules()
    mocks.readLocalSession.mockResolvedValueOnce(checkpoint)
    const { sessionRuntime: recovered } = await import('./runtime')
    await recovered.recover(checkpoint, ownerId)
    await recovered.command('resume')
    await vi.advanceTimersByTimeAsync(61000)
    expect(recovered.currentRecord()?.snapshot).toMatchObject({
      ...origin,
      startedAtUtc: checkpoint.snapshot.startedAtUtc,
      status: 'completed',
    })
  })

  it('waits for a manual start without a connected cadence sensor', async () => {
    const runtime = await prepare([{ ...cadenceDevice, state: 'disconnected' }])
    runtime.setCadenceStartArmed(true)
    receiveCadence(85)
    await vi.advanceTimersByTimeAsync(4000)
    expect(runtime.getSnapshot().progress?.status).toBe('ready')
    await runtime.command('start')
    expect(runtime.getSnapshot().progress?.status).toBe('starting')
  })

  it('preserves sensor-free behavior when recovering a legacy Manual workout', async () => {
    const runtime = await prepare([cadenceDevice])
    const checkpoint = {
      ...runtime.currentRecord()!,
      mode: 'manual' as const,
      telemetry: emptyTelemetry(),
    }
    await runtime.discard({ beforeStart: true })
    mocks.restoreWorkoutConnections.mockClear()
    mocks.readLocalSession.mockResolvedValueOnce(checkpoint)
    await runtime.recover(checkpoint, ownerId)
    runtime.setCadenceStartArmed(true)
    receiveCadence(85)
    expect(runtime.getSnapshot().progress?.status).toBe('ready')
    expect(runtime.getSnapshot().sensorReading).toBeNull()
    expect(runtime.getSnapshot().waitingForCadence).toBe(false)
    expect(mocks.restoreWorkoutConnections).not.toHaveBeenCalled()
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    receiveCadence(88)
    expect(runtime.currentRecord()).toMatchObject({
      mode: 'manual',
      telemetry: { events: [], samples: [], sources: [] },
    })
  })

  it('starts on an accepted positive reading only after arming and never resumes a manual pause', async () => {
    const runtime = await prepare([cadenceDevice])
    receiveCadence(85)
    expect(runtime.getSnapshot().progress?.status).toBe('ready')
    runtime.setCadenceStartArmed(true)
    receiveCadence(null)
    receiveCadence(0)
    expect(runtime.getSnapshot().progress?.status).toBe('ready')
    receiveCadence(85)
    expect(runtime.getSnapshot().progress?.status).toBe('starting')
    await vi.advanceTimersByTimeAsync(3000)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    await runtime.command('pause')
    receiveCadence(85)
    expect(runtime.getSnapshot().progress?.status).toBe('paused')
  })

  it('requires a manual start after canceling a cadence-triggered countdown', async () => {
    const runtime = await prepare([cadenceDevice])
    runtime.setCadenceStartArmed(true)
    receiveCadence(85)
    await runtime.command('cancel')
    receiveCadence(85)
    expect(runtime.getSnapshot().progress?.status).toBe('ready')
    expect(runtime.getSnapshot().waitingForCadence).toBe(false)
  })

  it('auto-pauses on measured zero cadence and resumes on sustained pedaling after the countdown', async () => {
    const { trainer, control } = timedErgTrainer()
    const source = trainer.source
    const runtime = await prepare([trainer], absoluteWorkout())
    await runtime.preferences({
      ...runtime.currentRecord()!.preferences,
      autoPause: true,
    })
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    const send = async (rpm: number) => {
      await vi.advanceTimersByTimeAsync(1000)
      receiveCadence(rpm, source)
    }
    for (let i = 0; i < 4; i++) await send(0)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    await send(85)
    for (let i = 0; i < 3; i++) await send(0)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    await send(0)
    expect(runtime.getSnapshot().progress).toMatchObject({
      status: 'paused',
      pauseReason: 'autoPause',
    })
    expect(runtime.currentRecord()!.snapshot.events.at(-1)).toMatchObject({
      type: 'pause',
      pauseReason: 'autoPause',
    })
    expect(control.stop).toHaveBeenCalledOnce()
    const pausedAt = runtime.currentRecord()!.snapshot.activeSeconds
    await send(85)
    expect(runtime.getSnapshot().progress).toMatchObject({
      status: 'starting',
      countdownSeconds: 3,
      resuming: true,
    })
    await send(0)
    await vi.advanceTimersByTimeAsync(250)
    expect(runtime.getSnapshot().progress?.status).toBe('paused')
    await send(85)
    await vi.advanceTimersByTimeAsync(2750)
    expect(runtime.getSnapshot().progress?.status).toBe('paused')
    setWorkoutTabHidden(true)
    await send(85)
    await send(85)
    await send(85)
    expect(control.start).toHaveBeenCalledTimes(1)
    expect(runtime.currentRecord()!.snapshot.activeSeconds).toBe(pausedAt)
    await send(85)
    expect(runtime.getSnapshot().progress).toMatchObject({
      status: 'running',
      pauseReason: null,
    })
    expect(control.start).toHaveBeenCalledTimes(2)
    expect(
      runtime
        .currentRecord()!
        .snapshot.events.filter(({ type }) => type === 'resume'),
    ).toHaveLength(1)
  })

  it('keeps a workout with disabled intensity changes at its authored targets', () => {
    const clock = {
      nowMilliseconds: () => 0,
      utcNow: () => '2026-12-04T12:00:00Z',
    }
    const session = new WorkoutSession(
      {
        ownerId,
        workout: { ...workout, disableIntensityChange: true },
        ftpWatts: 200,
        weightKg: null,
        intensityPercent: 110,
      },
      clock,
    )
    session.setIntensity(101)
    expect(session.snapshot()).toMatchObject({
      intensityPercent: 100,
      initialIntensityPercent: 100,
      events: [],
    })
  })

  it.each(['physical', 'virtual'])(
    'uses %s cadence to end the ramp, release ERG and offer finish after the next stop',
    async (kind) => {
      const { trainer, control } = timedErgTrainer()
      const warmup = {
        ...absoluteWorkout().sequence[0],
        ergMode: 'off' as const,
      }
      const ramp = Array.from({ length: 28 }, (_, index) => ({
        ...warmup,
        id: crypto.randomUUID(),
        ergMode: 'on' as const,
        power: { unit: 'watts' as const, target: 100 + 20 * index },
      }))
      const document: WorkoutDocument = {
        ...workout,
        coreGrindFtpTest: {
          protocolId: 'ftp-ramp',
          protocolVersion: 1,
          scoredIntervalIds: ramp.map((step) => step.id),
          endRampOnPedalStop: true,
        },
        sequence: [warmup, ...ramp],
      }
      const cadence = kind === 'virtual' ? cadenceDevice : trainer
      const runtime = await prepare(
        kind === 'virtual' ? [cadence, trainer] : [trainer],
        document,
        { autoPause: true },
      )
      await runtime.intensity(1)
      expect(runtime.getSnapshot().progress).toMatchObject({
        status: 'ready',
        intensityLocked: true,
        intensityPercent: 100,
      })
      await runtime.command('start')
      await vi.advanceTimersByTimeAsync(63000)
      expect(control.start).toHaveBeenCalledWith(100)
      await runtime.intensity(1)
      expect(runtime.getSnapshot().ergTargetWatts).toBe(100)
      expect(
        runtime
          .currentRecord()!
          .snapshot.events.some((event) => event.type === 'intensity'),
      ).toBe(false)
      const send = async (rpm: number | null) => {
        await vi.advanceTimersByTimeAsync(1000)
        receiveCadence(rpm, cadence.source)
      }
      await send(85)
      await send(0)
      await send(null)
      await send(85)
      for (let i = 0; i < 5; i++) await send(0)
      expect(runtime.getSnapshot().progress).toMatchObject({
        inScoredRamp: true,
        status: 'running',
      })
      await send(0)
      expect(runtime.getSnapshot().progress).toMatchObject({
        inRampFreeSpin: true,
        status: 'running',
        durationSeconds: null,
      })
      expect(control.stop).toHaveBeenCalledOnce()
      const cutoff = runtime.currentRecord()!.snapshot.rampEnd!
      expect(cutoff.reason).toBe('pedalStop')
      expect(cutoff.activeSeconds).toBeCloseTo(
        runtime.getSnapshot().progress!.activeSeconds - 5,
      )
      for (let i = 0; i < 6; i++) await send(0)
      expect(runtime.getSnapshot().progress?.status).toBe('running')
      await send(85)
      for (let i = 0; i < 6; i++) await send(0)
      expect(runtime.getSnapshot().progress).toMatchObject({
        status: 'paused',
        pauseReason: 'ftpFreeSpin',
      })
      await runtime.command('resume')
      await vi.advanceTimersByTimeAsync(3000)
      await send(85)
      expect(runtime.getSnapshot().progress?.status).toBe('running')
      expect(control.start).toHaveBeenCalledOnce()
      await runtime.command('end')
      expect(runtime.currentRecord()!.snapshot.rampEnd).toEqual(cutoff)
    },
  )

  it('does not auto-pause on simulated cadence, stale samples, missing cadence or a link change', async () => {
    const source = { ...cadenceDevice.source, kind: 'physical' as const }
    const runtime = await prepare([{ ...cadenceDevice, source }], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    const send = async (
      rpm: number | null,
      kind = source.kind as 'physical' | 'virtual',
      link = 1,
      age = 0,
    ) => {
      await vi.advanceTimersByTimeAsync(1000)
      receiveCadence(rpm, { ...source, kind }, link, age)
    }
    await send(85)
    for (let i = 0; i < 4; i++) await send(0)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    await runtime.preferences({
      ...runtime.currentRecord()!.preferences,
      autoPause: true,
    })
    await send(85, 'virtual')
    for (let i = 0; i < 4; i++) await send(0, 'virtual')
    await send(85)
    await send(0)
    await send(null)
    for (let i = 0; i < 4; i++) await send(0)
    await send(85)
    await send(0)
    await send(0, 'physical', 1, 2600)
    for (let i = 0; i < 4; i++) await send(0)
    await send(85)
    await send(0)
    for (let i = 0; i < 4; i++) await send(0, 'physical', 2)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
  })

  it('publishes live NP and IF from recorded workout power and restores them on recovery', async () => {
    const source = { ...cadenceDevice.source, metrics: ['powerWatts'] as const }
    const runtime = await prepare([], workout, { ergForTargets: false })
    const sendPower = () =>
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source: { ...source, metrics: [...source.metrics] },
          connectionId: 1,
          reading: {
            sourceId: source.id,
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            cadenceRpm: null,
            powerWatts: 150,
            heartRateBpm: null,
          },
        },
        ownerId,
      )
    const step = (ms: number) => vi.advanceTimersByTimeAsync(ms)
    const metrics = () => runtime.getSnapshot().powerLoad
    await runtime.command('start')
    await step(4000)
    expect(metrics()).toEqual({
      normalizedPowerWatts: null,
      intensityFactor: null,
    })

    sendPower()
    for (let second = 1; second <= 30; second++) {
      await step(1000)
      sendPower()
    }
    await step(250)
    expect(metrics()).toEqual({
      normalizedPowerWatts: 150,
      intensityFactor: 0.75,
    })
    await runtime.command('pause')
    const checkpoint = runtime.currentRecord()!
    await step(1000)
    sendPower()
    expect(runtime.currentRecord()?.telemetry?.samples).toHaveLength(31)
    expect(metrics()).toEqual({
      normalizedPowerWatts: 150,
      intensityFactor: 0.75,
    })

    vi.resetModules()
    mocks.readLocalSession.mockResolvedValue(checkpoint)
    const { sessionRuntime: recovered } = await import('./runtime')
    await recovered.recover(checkpoint, ownerId)
    expect(recovered.getSnapshot().powerLoad).toEqual({
      normalizedPowerWatts: 150,
      intensityFactor: 0.75,
    })
  })

  it('keeps a three-hour ride with fast sensors within the recording limit (R1-2)', async () => {
    const runtime = await prepare([], null)
    const source = (id: string, metric: 'powerWatts' | 'cadenceRpm' | 'heartRateBpm') => ({
      id,
      name: id,
      kind: 'physical' as const,
      metrics: [metric],
    })
    const power = source('power', 'powerWatts')
    const cadence = source('cadence', 'cadenceRpm')
    const heart = source('hr', 'heartRateBpm')
    mocks.getSnapshot.mockReturnValue({
      ownerId,
      devices: [],
      virtualSpeedSelected: true,
      selections: { powerWatts: 'power', cadenceRpm: 'cadence', heartRateBpm: 'hr' },
    })
    mocks.subscribe.mock.lastCall![0]()
    let readings = 0
    let heartReadings = 0
    let powerReadings = 0
    const send = (
      device: ReturnType<typeof source>,
      values: Partial<Record<'powerWatts' | 'cadenceRpm' | 'heartRateBpm', number | null>>,
    ) => {
      readings++
      if (device === power) powerReadings++
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source: device,
          connectionId: 1,
          reading: {
            sourceId: device.id,
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            powerWatts: null,
            cadenceRpm: null,
            heartRateBpm: null,
            ...values,
          },
        },
        ownerId,
      )
    }
    // Each second: 4 Hz power and cadence, and a 1 Hz heart-rate strap whose
    // notifications alternate on time and 30 ms early, so they are 0.97 s and 1.03 s apart.
    const ride = async (seconds: number, cadenceRpm: (s: number) => number | null = () => 90) => {
      for (let s = 0; s < seconds; s++) {
        let at = 0
        const advance = (to: number) => {
          vi.advanceTimersByTime(to - at)
          at = to
        }
        for (const offset of [0, 250, 500, 750]) {
          advance(offset)
          send(power, { powerWatts: 180 + (s % 40) + offset / 250 })
          send(cadence, { cadenceRpm: cadenceRpm(s) })
          if (offset === 0 && s % 2 === 0) {
            heartReadings++
            send(heart, { heartRateBpm: 130 + (s % 20) })
          }
        }
        advance(970)
        if (s % 2 === 0) {
          heartReadings++
          send(heart, { heartRateBpm: 130 + (s % 20) })
        }
        advance(1000)
        if (s % 5 === 4) await vi.advanceTimersByTimeAsync(0)
      }
    }

    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    // The cadence sensor reports no cadence for three seconds mid-ride.
    await ride(5400, (s) => (s >= 3600 && s < 3603 ? null : 90))
    await runtime.command('pause')
    await vi.advanceTimersByTimeAsync(10000)
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(3000)
    await ride(5400)
    await runtime.command('end')

    const record = mocks.writeLocalSession.mock.lastCall![0] as LocalSessionRecord
    expect(record.snapshot.status).toBe('completed')
    const { activeSeconds } = record.snapshot
    expect(activeSeconds).toBeGreaterThan(3 * 3600 - 2)
    const telemetry = record.telemetry!
    validateTelemetry(telemetry, activeSeconds)
    const bySource = (id: string) => telemetry.samples.filter((s) => s.sourceId === id)

    // Every power reading is stored as received. Cadence keeps one sample per second, plus the
    // null transitions and the last reading before the pause and the end.
    expect(bySource('power')).toHaveLength(powerReadings)
    expect(bySource('cadence').length).toBeLessThanOrEqual(Math.ceil(activeSeconds) + 8)
    expect(bySource('cadence').length).toBeGreaterThan(activeSeconds - 4)
    // Every heart-rate reading is kept despite the jitter.
    expect(bySource('hr')).toHaveLength(heartReadings)
    // Virtual speed is derived, not stored.
    expect(bySource('coregrind-virtual-speed-v1')).toEqual([])
    expect(bySource('power').every((s) => s.virtualSpeed === true)).toBe(true)
    // Before R1-2, every reading was stored, and each power reading added a speed sample.
    expect(telemetry.samples.length).toBeLessThan(readings - 2 * activeSeconds)

    // Missing cadence stays null; nothing fills the gap.
    const gap = bySource('cadence').filter(
      (s) => s.activeSeconds >= 3600.25 && s.activeSeconds < 3602.75,
    )
    expect(gap.length).toBeGreaterThanOrEqual(2)
    expect(gap.every((s) => s.cadenceRpm === null)).toBe(true)

    // Thinning loses no covered time, so the ride still gets a TSS.
    const powerStatistics = sensorStatistics(telemetry.samples, 'powerWatts')
    expect(activeSeconds - powerStatistics.coveredSeconds).toBeLessThan(1)
    expect(
      activityPowerLoad(
        telemetry.samples,
        { ftpWatts: 200, activeSeconds },
        powerStatistics.coveredSeconds,
      ).trainingStressScore,
    ).not.toBeNull()

    // The local record and the uploaded document, with derived speed, fit within the limit.
    const portable = {
      ...record,
      telemetry: withVirtualSpeedSamples(telemetry, record.snapshot.weightKg),
    }
    validateTelemetry(portable.telemetry, activeSeconds)
    // Speed is derived at most once a second, plus the last reading of each run.
    const speed = portable.telemetry.samples.filter(
      (s) => s.sourceId === 'coregrind-virtual-speed-v1',
    )
    expect(speed.length).toBeGreaterThan(activeSeconds - 4)
    expect(speed.length).toBeLessThanOrEqual(Math.ceil(activeSeconds) + 4)
    expect(
      sensorStatistics(portable.telemetry.samples, 'speedMetersPerSecond').coveredSeconds,
    ).toBeCloseTo(powerStatistics.coveredSeconds, 6)
    expect(JSON.stringify(record).length).toBeLessThan(JSON.stringify(portable).length)
    expect(JSON.stringify(portable).length).toBeLessThan(
      localRecordingLimitCharacters,
    )
    expect(runtime.getSnapshot().recordingNotice).toBe('')
  }, 60000)

  it('stores the latest reading when the rider pauses between kept samples', async () => {
    const runtime = await prepare([], null)
    const send = meter('cadenceRpm')
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    send(100)
    await vi.advanceTimersByTimeAsync(250)
    send(110)
    await vi.advanceTimersByTimeAsync(250)
    send(120)
    expect(runtime.currentRecord()!.telemetry!.samples).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(100)
    await runtime.command('pause')
    const samples = (mocks.writeLocalSession.mock.lastCall![0] as LocalSessionRecord)
      .telemetry!.samples
    expect(samples.map((s) => s.cadenceRpm)).toEqual([100, 120])
    expect(samples[1].activeSeconds - samples[0].activeSeconds).toBeCloseTo(0.5)
  })

  /** One sensor selected for one metric; returns a function that sends its readings. */
  function meter(metric: 'powerWatts' | 'cadenceRpm' = 'powerWatts') {
    const id = metric === 'powerWatts' ? 'power' : 'cadence'
    const source = { id, name: id, kind: 'physical' as const, metrics: [metric] }
    mocks.getSnapshot.mockReturnValue({
      ownerId,
      devices: [],
      selections: { [metric]: id },
    })
    return (value: number | null, connectionId = 1) =>
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source,
          connectionId,
          reading: {
            sourceId: id,
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            powerWatts: null,
            cadenceRpm: null,
            heartRateBpm: null,
            [metric]: value,
          },
        },
        ownerId,
      )
  }
  const powerMeter = () => meter('powerWatts')
  const written = () =>
    mocks.writeLocalSession.mock.lastCall![0] as LocalSessionRecord

  it('writes pending endpoints in running checkpoints, including on pagehide, and recovers without a gap', async () => {
    const runtime = await prepare([], null)
    const send = meter('cadenceRpm')
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    for (let i = 0; i < 6; i++) {
      send(80 + i)
      vi.advanceTimersByTime(250)
    }
    // Readings at 0 … 1.25 s: 0 and 0.75 are stored, 1.0 and 1.25 are pending.
    expect(runtime.currentRecord()!.telemetry!.samples).toHaveLength(2)
    vi.advanceTimersByTime(50)
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    const checkpoint = written()
    const samples = checkpoint.telemetry!.samples
    expect(samples).toHaveLength(3)
    expect(samples[2].cadenceRpm).toBe(85)
    expect(checkpoint.snapshot.activeSeconds - samples[2].activeSeconds).toBeCloseTo(0.3)
    validateTelemetry(checkpoint.telemetry, checkpoint.snapshot.activeSeconds)
    // The ride itself has not stored the endpoint.
    expect(runtime.currentRecord()!.telemetry!.samples).toHaveLength(2)

    // A crash right after the checkpoint: recovery keeps coverage up to the last reading.
    vi.resetModules()
    mocks.readLocalSession.mockResolvedValue(checkpoint)
    const { sessionRuntime: recovered } = await import('./runtime')
    await recovered.recover(checkpoint, ownerId)
    const resend = meter('cadenceRpm')
    await recovered.command('resume')
    await vi.advanceTimersByTimeAsync(3000)
    resend(90)
    await vi.advanceTimersByTimeAsync(1000)
    resend(90)
    await recovered.command('end')
    const final = written()
    const cadence = sensorStatistics(final.telemetry!.samples, 'cadenceRpm')
    // Uncovered: 0.3 s before the crash and the time before the first reading after resuming.
    expect(final.snapshot.activeSeconds - cadence.coveredSeconds).toBeLessThan(0.35)
  })

  it('writes no endpoints once the budget is full, so recovery keeps the same cutoff', async () => {
    const runtime = await prepare([], null)
    const send = meter('cadenceRpm')
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    // Room for about two samples beyond the margin.
    mocks.limit = JSON.stringify(runtime.currentRecord()).length + 1024 * 1024 + 2 * 230
    // Readings every 0.25 s up to 4.25 s: the last one is skipped, so it is pending.
    for (let i = 0; i < 18; i++) {
      send(90)
      vi.advanceTimersByTime(250)
    }
    expect(runtime.getSnapshot().recordingNotice).toMatch(/size limit/)
    const stored = runtime.currentRecord()!.telemetry!.samples
    expect(stored.length).toBeGreaterThan(0)
    expect(stored.length).toBeLessThan(5)
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(written().telemetry!.samples).toEqual(stored)
    await runtime.command('pause')
    expect(written().telemetry!.samples).toEqual(stored)
  })

  it('checkpoints the telemetry cutoff and keeps it, with its notice, after recovery', async () => {
    const runtime = await prepare([], null)
    const send = meter('cadenceRpm')
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    mocks.limit = JSON.stringify(runtime.currentRecord()).length + 1024 * 1024 + 2 * 230
    for (let i = 0; i < 8; i++) {
      send(90)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(runtime.getSnapshot().recordingNotice).toMatch(/size limit/)
    const checkpoint = written()
    const cutoff = checkpoint.telemetryCutoffSeconds!
    expect(cutoff).toBeGreaterThan(0)
    expect(cutoff).toBeLessThanOrEqual(checkpoint.snapshot.activeSeconds)
    const stored = checkpoint.telemetry!.samples
    expect(stored.every((s) => s.activeSeconds <= cutoff)).toBe(true)

    // A crash, then recovery with plenty of room: the cutoff still holds.
    mocks.limit = defaultRecordingLimit
    vi.resetModules()
    mocks.readLocalSession.mockResolvedValue(checkpoint)
    const { sessionRuntime: recovered } = await import('./runtime')
    await recovered.recover(checkpoint, ownerId)
    expect(recovered.getSnapshot().recordingNotice).toMatch(/size limit/)
    const resend = meter('cadenceRpm')
    await recovered.command('resume')
    await vi.advanceTimersByTimeAsync(3000)
    for (let i = 0; i < 5; i++) {
      resend(95)
      await vi.advanceTimersByTimeAsync(1000)
    }
    await recovered.command('end')
    const final = written()
    expect(final.snapshot.status).toBe('completed')
    expect(final.telemetry!.samples).toEqual(stored)
    expect(final.telemetryCutoffSeconds).toBe(cutoff)
  })

  it('reserves the journal entries and prompts the plan still adds once samples reach the limit', async () => {
    const document: WorkoutDocument = {
      ...workout,
      name: 'Many prompts',
      blockDefinitions: [
        {
          id: '00000000-0000-4000-8000-000000000300',
          name: 'Pair',
          intervals: [0, 1].map((index) => ({
            id: `00000000-0000-4000-8000-00000000010${index}`,
            name: 'Short',
            type: 'steady' as const,
            durationSeconds: 2,
            power: { unit: 'ftp' as const, target: 0.5 },
            prompts: (['start', 'end'] as const).map((anchor, order) => ({
              id: `00000000-0000-4000-8000-00000000040${index * 2 + order}`,
              anchor,
              offsetSeconds: anchor === 'start' ? 0 : 1,
              displayDurationSeconds: 1,
              text: 'Go',
            })),
          })),
        },
      ],
      sequence: [
        {
          id: '00000000-0000-4000-8000-000000000200',
          type: 'block',
          blockRef: '00000000-0000-4000-8000-000000000300',
          repeatCount: 400,
        },
      ],
    }
    const runtime = await prepare([], document, { ergForTargets: false })
    const send = powerMeter()
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    const plan = compileWorkout(document)
    const reserve = plannedJournalCharacters(
      { activeSeconds: 0, plan, messages: promptEvents(plan) },
      [],
    )
    // The plan's entries alone exceed the margin for the rider's own actions.
    expect(reserve).toBeGreaterThan(1024 * 1024)
    // No room for samples beyond the margin and the plan's entries. Without the reserve, the
    // samples could take the room the journal needs later.
    mocks.limit = JSON.stringify(runtime.currentRecord()).length + 1024 * 1024 + reserve + 100
    let stored = 0
    for (let s = 0; s < 1600; s++) {
      send(150)
      await vi.advanceTimersByTimeAsync(1000)
      const count = runtime.currentRecord()!.telemetry!.samples.length
      // Samples are never taken back to make room for the journal.
      expect(count).toBeGreaterThanOrEqual(stored)
      stored = count
    }
    const final = written()
    expect(final.snapshot.status).toBe('completed')
    expect(final.snapshot.deliveredPromptKeys).toHaveLength(1600)
    expect(stored).toBeLessThan(10)
    expect(final.telemetry!.samples).toHaveLength(stored)
    expect(runtime.getSnapshot().recordingNotice).toMatch(/size limit/)
    for (const [record] of mocks.writeLocalSession.mock.calls)
      expect(JSON.stringify(record).length).toBeLessThanOrEqual(mocks.limit)
  }, 60000)

  it('gives up the newest samples rather than a checkpoint when the journal outgrows its margin', async () => {
    const runtime = await prepare([], null)
    const send = powerMeter()
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    for (let s = 0; s < 20; s++) {
      send(100 + s)
      await vi.advanceTimersByTimeAsync(1000)
    }
    const before = runtime.currentRecord()!.telemetry!.samples
    expect(before).toHaveLength(20)
    // As if many rider actions had grown the journal: only about 15 samples fit now.
    mocks.limit = JSON.stringify(runtime.currentRecord()).length - 5 * 200
    await runtime.command('end')
    const final = written()
    expect(final.snapshot.status).toBe('completed')
    expect(JSON.stringify(final).length).toBeLessThanOrEqual(mocks.limit)
    const kept = final.telemetry!.samples
    expect(kept.length).toBeLessThan(20)
    expect(kept.length).toBeGreaterThan(10)
    expect(kept).toEqual(before.slice(0, kept.length))
    expect(runtime.getSnapshot().recordingNotice).toMatch(/size limit/)
    expect(runtime.getSnapshot().error).toBe('')
  })

  it('stops storing samples at the size limit but still saves and ends the ride', async () => {
    const runtime = await prepare([], null)
    const power = {
      id: 'power',
      name: 'Power',
      kind: 'physical' as const,
      metrics: ['powerWatts' as const],
    }
    mocks.getSnapshot.mockReturnValue({
      ownerId,
      devices: [],
      virtualSpeedSelected: true,
      selections: { powerWatts: 'power' },
    })
    mocks.subscribe.mock.lastCall![0]()
    const send = () =>
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source: power,
          connectionId: 1,
          reading: {
            sourceId: 'power',
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            powerWatts: 200,
            cadenceRpm: null,
            heartRateBpm: null,
          },
        },
        ownerId,
      )
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    const record = () => runtime.currentRecord()!
    // Leave room for about ten samples, with their derived speed, beyond the reserve.
    const size = JSON.stringify(record()).length
    mocks.limit = size + 1024 * 1024 + 10 * 450
    for (let s = 0; s < 30; s++) {
      send()
      await vi.advanceTimersByTimeAsync(1000)
    }
    const stored = record().telemetry!.samples.length
    expect(stored).toBeGreaterThan(5)
    expect(stored).toBeLessThan(15)
    expect(runtime.getSnapshot().recordingNotice).toMatch(/size limit/)
    expect(runtime.getSnapshot().error).toBe('')
    expect(runtime.getSnapshot().progress?.status).toBe('running')

    await runtime.command('end')
    const final = mocks.writeLocalSession.mock.lastCall![0] as LocalSessionRecord
    expect(final.snapshot.status).toBe('completed')
    expect(final.telemetry!.samples).toHaveLength(stored)
    const portable = {
      ...final,
      telemetry: withVirtualSpeedSamples(final.telemetry!, final.snapshot.weightKg),
    }
    expect(JSON.stringify(portable).length).toBeLessThanOrEqual(mocks.limit)
  })

  it('integrates speed while riding and preserves distance across gaps and pauses', async () => {
    const runtime = await prepare()
    const power = {
      id: 'power',
      name: 'Test power meter',
      kind: 'virtual',
      metrics: ['powerWatts'],
    } as const
    const source = { ...power, metrics: [...power.metrics] }
    const selectSpeed = (selected: boolean) => {
      mocks.getSnapshot.mockReturnValue({
        ownerId,
        devices: [],
        virtualSpeedSelected: selected,
        selections: { powerWatts: source.id },
      })
      mocks.subscribe.mock.lastCall![0]()
    }
    const send = (powerWatts: number | null, connectionId = 1) =>
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source,
          connectionId,
          reading: {
            sourceId: source.id,
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            cadenceRpm: null,
            powerWatts,
            heartRateBpm: null,
          },
        },
        ownerId,
      )
    const distance = () => runtime.currentRecord()?.virtualDistance
    const step = (ms = 1000) => vi.advanceTimersByTimeAsync(ms)
    const firstIntervalDistance =
      (virtualSpeedMetersPerSecond(100, null)! +
        virtualSpeedMetersPerSecond(200, null)!) /
      2

    selectSpeed(true)
    send(200)
    await step()
    send(200)
    expect(distance()).toBeUndefined()
    await runtime.command('start')
    await step(3000)
    send(100)
    await step()
    send(200)
    expect(distance()?.distanceMeters).toBeCloseTo(firstIntervalDistance)

    await step(3000)
    send(200)
    expect(distance()?.coveredSeconds).toBe(1)
    await step()
    send(null)
    await step()
    send(200)
    expect(distance()?.coveredSeconds).toBe(1)

    await runtime.command('pause')
    await step()
    send(200)
    await runtime.command('resume')
    await step(3000)
    await step()
    send(200)
    expect(distance()?.coveredSeconds).toBe(1)
    selectSpeed(false)
    selectSpeed(true)
    await step()
    send(200)
    expect(distance()?.coveredSeconds).toBe(1)
    await step()
    send(0, 2)
    expect(distance()?.coveredSeconds).toBe(1)
    await step()
    send(0, 2)
    expect(distance()?.distanceMeters).toBeCloseTo(firstIntervalDistance)
    expect(distance()?.coveredSeconds).toBe(2)

    const record = runtime.currentRecord()!
    const sourceId = 'coregrind-virtual-speed-v1'
    expect(record.telemetry?.sources).toContainEqual({
      id: sourceId,
      name: 'Virtual speed sensor',
      kind: 'virtual',
      metrics: ['speedMetersPerSecond'],
    })
    // R1-2: the local recording marks power samples instead of storing derived speed.
    expect(
      record.telemetry!.samples.filter((sample) => sample.sourceId === sourceId),
    ).toEqual([])
    expect(
      record.telemetry!.samples.filter((sample) => sample.virtualSpeed),
    ).toHaveLength(8)
    validateTelemetry(record.telemetry, record.snapshot.activeSeconds)
    const portable = withVirtualSpeedSamples(
      record.telemetry!,
      record.snapshot.weightKg,
    )
    expect(portable.samples.some((sample) => 'virtualSpeed' in sample)).toBe(
      false,
    )
    const speedSamples = portable.samples.filter(
      (sample) => sample.sourceId === sourceId,
    )
    expect(speedSamples).toHaveLength(8)
    expect(speedSamples[0].speedMetersPerSecond).toBe(
      virtualSpeedMetersPerSecond(100, null),
    )
    expect(speedSamples[0].continuityId).toBe(speedSamples[1].continuityId)
    // A power reading without speed, a pause and a new connection break continuity. Turning
    // virtual speed off and on between two stored samples no longer does: nothing was missed.
    expect(speedSamples[3].continuityId).not.toBe(speedSamples[2].continuityId)
    expect(speedSamples[4].continuityId).not.toBe(speedSamples[3].continuityId)
    expect(speedSamples[5].continuityId).toBe(speedSamples[4].continuityId)
    expect(speedSamples[6].continuityId).not.toBe(speedSamples[5].continuityId)
    expect(speedSamples[7].speedMetersPerSecond).toBe(0)
    validateTelemetry(portable, record.snapshot.activeSeconds)
    expect(
      withVirtualSpeedSamples(record.telemetry!, record.snapshot.weightKg),
    ).toEqual(portable)
  })

  it('records physical trainer speed and integrates distance only across continuous active readings', async () => {
    const runtime = await prepare([], null)
    const source = {
      id: 'trainer',
      name: 'Test trainer',
      kind: 'physical',
      metrics: ['speedMetersPerSecond', 'powerWatts', 'cadenceRpm'],
    } satisfies SelectedSensorReading['source']
    mocks.getSnapshot.mockReturnValue({
      ownerId,
      devices: [],
      selections: { speedMetersPerSecond: source.id },
    })
    const send = (speedMetersPerSecond: number, connectionId = 1) =>
      mocks.subscribeReadings.mock.lastCall![0](
        {
          source,
          connectionId,
          reading: {
            sourceId: source.id,
            observedAtUtc: new Date().toISOString(),
            monotonicMilliseconds: performance.now(),
            cadenceRpm: 80,
            powerWatts: 150,
            heartRateBpm: null,
            speedMetersPerSecond,
          },
        },
        ownerId,
      )

    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    send(6)
    await vi.advanceTimersByTimeAsync(1000)
    send(10)
    expect(runtime.currentRecord()?.virtualDistance).toMatchObject({
      distanceMeters: 8,
      coveredSeconds: 1,
    })
    await runtime.command('pause')
    await vi.advanceTimersByTimeAsync(1000)
    send(10)
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(4000)
    send(10)
    await vi.advanceTimersByTimeAsync(1000)
    send(12, 2)
    expect(runtime.currentRecord()?.virtualDistance?.distanceMeters).toBe(8)
    await vi.advanceTimersByTimeAsync(1000)
    send(12, 2)
    const record = runtime.currentRecord()!
    expect(record.virtualDistance?.distanceMeters).toBe(20)
    expect(record.telemetry?.sources).toEqual([source])
    expect(record.telemetry?.samples).toHaveLength(5)
    validateTelemetry(record.telemetry, record.snapshot.activeSeconds)
  })

  it('restores active ERG at Go after a manual pause but never restarts it after trainer loss', async () => {
    const absolute = structuredClone(workout)
    const interval = absolute.sequence[0]
    if (interval.type !== 'steady') throw new Error('Expected steady interval.')
    interval.power = { unit: 'watts', target: 150 }
    const runtime = await prepare([], absolute)
    const trainer = {
      ...cadenceDevice,
      source: { ...cadenceDevice.source, id: 'trainer', kind: 'physical' },
      reading: {
        speedMetersPerSecond: 5,
        get monotonicMilliseconds() {
          return performance.now()
        },
      },
    }
    mocks.getSnapshot.mockReturnValue({
      ownerId,
      devices: [trainer],
      selections: {},
    })
    const control = {
      error: '',
      targetWatts: (watts: number) => watts,
      start: vi.fn(async () => {}),
      update: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
    }
    mocks.trainerControl.mockReturnValue(control)
    await expect(runtime.enableErg('trainer')).rejects.toThrow('requires')
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    await runtime.enableErg('trainer')
    expect(control.start).toHaveBeenCalledWith(150)
    await runtime.intensity(1)
    await vi.advanceTimersByTimeAsync(1200)
    expect(control.update).toHaveBeenLastCalledWith(151.5)
    await runtime.command('pause')
    expect(control.stop).toHaveBeenCalledTimes(1)
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(2999)
    expect(control.start).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(250)
    expect(control.start).toHaveBeenCalledTimes(2)
    expect(control.start).toHaveBeenLastCalledWith(151.5)
    mocks.trainerControl.mockReturnValue(undefined)
    await vi.advanceTimersByTimeAsync(250)
    expect(control.stop).toHaveBeenCalledTimes(2)
    expect(runtime.getSnapshot()).toMatchObject({
      ergState: 'off',
      ergError: expect.stringContaining('Trainer connection lost'),
    })
    mocks.trainerControl.mockReturnValue(control)
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.start).toHaveBeenCalledTimes(2)
  })

  it('starts default ERG after countdown and allows workout settings to stop and start it again', async () => {
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], absoluteWorkout())
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(2900)
    expect(control.start).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(control.start).toHaveBeenCalledExactlyOnceWith(150)
    const settings = runtime.currentRecord()!.preferences
    await runtime.preferences({ ...settings, ergForTargets: false })
    expect(control.stop).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.start).toHaveBeenCalledTimes(1)
    await runtime.preferences({ ...settings, ergForTargets: true })
    expect(control.start).toHaveBeenCalledTimes(2)
    await runtime.command('pause')
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.start).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(control.start).toHaveBeenCalledTimes(3)
  })

  it('controls the power target while keeping grade simulation informational', async () => {
    const { trainer, control } = timedErgTrainer()
    const plan = absoluteWorkout()
    plan.simulationMode = 'on'
    plan.sequence[0].ergMode = 'on'
    plan.sequence[0].gradeProfile = {
      interpolation: 'linear',
      points: [
        { offsetSeconds: 0, percent: 2 },
        { offsetSeconds: 30, percent: 7 },
      ],
    }
    const runtime = await prepare([trainer], plan, { ergForTargets: true })

    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)

    expect(control.start).toHaveBeenCalledExactlyOnceWith(150)
    expect(runtime.getSnapshot().progress?.status).toBe('running')
    expect(runtime.getSnapshot().ergState).toBe('active')
  })

  it('explains why the settings toggle cannot start ERG during reconnect and allows explicit recovery', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], absoluteWorkout())
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.start).toHaveBeenCalledOnce()

    const snapshot = mocks.getSnapshot()
    mocks.getSnapshot.mockReturnValue({ ...snapshot, devices: [] })
    mocks.trainerControl.mockReturnValue(undefined)
    await vi.advanceTimersByTimeAsync(250)
    const preferences = runtime.currentRecord()!.preferences
    await runtime.preferences({ ...preferences, ergForTargets: false })
    await runtime.preferences({ ...preferences, ergForTargets: true })
    expect(runtime.getSnapshot()).toMatchObject({
      ergState: 'off',
      ergError: expect.stringContaining('Connect an ERG-capable trainer'),
    })
    expect(info).toHaveBeenCalledWith('[CoreGrind ERG]', {
      kind: 'trainerControlUnavailable',
      occurredAtUtc: expect.any(String),
      frontendBuildId: expect.any(String),
    })

    const replacement = { ...control, start: vi.fn(async () => {}) }
    mocks.getSnapshot.mockReturnValue(snapshot)
    mocks.trainerControl.mockReturnValue(replacement)
    await vi.advanceTimersByTimeAsync(1000)
    expect(replacement.start).not.toHaveBeenCalled()
    await runtime.preferences(
      { ...preferences, ergForTargets: true },
      { trainerId: 'trainer' },
    )
    expect(replacement.start).toHaveBeenCalledExactlyOnceWith(150)
    expect(runtime.getSnapshot()).toMatchObject({
      ergState: 'active',
      ergError: '',
    })
  })

  it('continues timing and changing ERG targets in a hidden tab while trainer readings are fresh', async () => {
    const { trainer, control } = timedErgTrainer()
    const plan = absoluteWorkout()
    plan.sequence.push({
      ...plan.sequence[0],
      id: '00000000-0000-4000-8000-000000000002',
      type: 'steady',
      durationSeconds: 60,
      power: { unit: 'watts', target: 180 },
    })
    const runtime = await prepare([trainer], plan)
    await runtime.command('start')
    setWorkoutTabHidden(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.start).toHaveBeenCalledExactlyOnceWith(150)

    await vi.advanceTimersByTimeAsync(61_000)
    expect(control.update).toHaveBeenLastCalledWith(180)
    expect(control.stop).not.toHaveBeenCalled()
    expect(runtime.getSnapshot()).toMatchObject({
      progress: { status: 'running', activeSeconds: 61 },
      ergState: 'active',
    })

    setWorkoutTabHidden(false)
    expect(control.start).toHaveBeenCalledOnce()
    setWorkoutTabHidden(true)
    trainer.reading = { ...trainer.reading! }
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.stop).toHaveBeenCalledOnce()
    expect(runtime.getSnapshot()).toMatchObject({
      progress: { status: 'running', activeSeconds: 64 },
      ergState: 'off',
      ergError: expect.stringContaining('Trainer readings became unavailable'),
    })
  })

  function twoIntervalWorkout(second: { ergMode?: 'on' | 'off' } = {}) {
    const plan = absoluteWorkout()
    plan.sequence.push({
      ...plan.sequence[0],
      id: '00000000-0000-4000-8000-000000000002',
      type: 'steady',
      durationSeconds: 60,
      power: { unit: 'watts', target: 180 },
      ...second,
    })
    return plan
  }

  it.each([
    [0, 60],
    [-1, 59],
    [-2, 58],
  ] as const)(
    'with an ERG timing offset of %i s, sends the next target at %i s',
    async (ergOffsetSeconds, sentAt) => {
      const { trainer, control } = timedErgTrainer()
      const runtime = await prepare([trainer], twoIntervalWorkout(), {
        ergOffsetSeconds,
      })
      await runtime.command('start')
      await vi.advanceTimersByTimeAsync(3000)
      expect(control.start).toHaveBeenCalledExactlyOnceWith(150)
      expect(runtime.getSnapshot().progress?.activeSeconds).toBe(0)

      await vi.advanceTimersByTimeAsync((sentAt - 0.25) * 1000)
      expect(control.update).not.toHaveBeenCalledWith(180)
      await vi.advanceTimersByTimeAsync(250)
      expect(control.update).toHaveBeenLastCalledWith(180)
    },
  )

  it('holds the last target until the workout ends instead of sending past it', async () => {
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], twoIntervalWorkout(), {
      ergOffsetSeconds: -2,
    })
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000 + 119_500)
    expect(control.update).toHaveBeenLastCalledWith(180)
    expect(control.stop).not.toHaveBeenCalled()
    expect(runtime.getSnapshot().ergState).toBe('active')
  })

  it('turns ERG off early for an interval without ERG when the offset is set', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare(
      [trainer],
      twoIntervalWorkout({ ergMode: 'off' }),
      { ergOffsetSeconds: -2 },
    )
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000 + 57_750)
    expect(control.stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(control.stop).toHaveBeenCalledOnce()
    expect(runtime.getSnapshot().progress?.activeSeconds).toBe(58)
    info.mockRestore()
  })

  it('applies a rider intensity change at once, without the offset', async () => {
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], twoIntervalWorkout(), {
      ergOffsetSeconds: -2,
    })
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000 + 10_000)
    control.update.mockClear()
    await runtime.intensity(1)
    expect(control.update).toHaveBeenCalledExactlyOnceWith(151.5)
  })

  /**
   * The real FTMS adapter on a simulated control point. Once `releaseFails` is
   * set, the flat-road release is answered 100 ms later with a rejection, or
   * never, so a Stop is pending for a while in both cases.
   */
  async function simulatedFtmsTrainer(behavior: string) {
    vi.useFakeTimers({
      toFake: [
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
        'performance',
      ],
    })
    const { FitnessMachineControl } = await import(
      '../devices/fitnessMachineControl'
    )
    const characteristic = () =>
      Object.assign(new EventTarget(), {
        value: undefined as DataView | undefined,
        properties: { notify: true, indicate: true, write: true },
        startNotifications: async () => {
          throw new Error('Not used.')
        },
      })
    const writes: number[][] = []
    const simulation = { releaseFails: false }
    const indicate = (opcode: number, result: number) => {
      point.value = new DataView(Uint8Array.of(0x80, opcode, result).buffer)
      point.dispatchEvent(new Event('characteristicvaluechanged'))
    }
    const point = Object.assign(characteristic(), {
      async writeValueWithResponse(bytes: Uint8Array) {
        writes.push(Array.from(bytes))
        if (simulation.releaseFails && bytes[0] === 0x11) {
          if (behavior === 'rejects') setTimeout(() => indicate(0x11, 3), 100)
          return
        }
        indicate(bytes[0], 1)
      },
    })
    const disconnect = vi.fn()
    const control = new FitnessMachineControl(
      { minimumWatts: 30, maximumWatts: 300, incrementWatts: 1 },
      point,
      characteristic(),
      disconnect,
      () => {},
      () => {},
      { kind: 'simulation' },
    )
    const { trainer } = timedErgTrainer()
    mocks.trainerControl.mockReturnValue(control)
    return { trainer, control, writes, simulation, disconnect }
  }

  const lastSavedPreferences = () =>
    (
      mocks.writeLocalSession.mock.lastCall![0] as {
        preferences: { ergForTargets?: boolean }
      }
    ).preferences

  it.each([
    ['rejects', 'The trainer rejected Set Indoor Bike Simulation Parameters'],
    ['ignores', 'The trainer did not acknowledge Set Indoor Bike Simulation Parameters'],
  ])(
    'warns, saves ERG as off and requires ERG to be enabled again when the simulated trainer %s the release',
    async (behavior, cause) => {
      const { trainer, control, writes, simulation, disconnect } =
        await simulatedFtmsTrainer(behavior)
      const runtime = await prepare([trainer], absoluteWorkout())
      await runtime.command('start')
      await vi.advanceTimersByTimeAsync(3000)
      expect(writes).toEqual([[0], [5, 150, 0], [7]])
      expect(runtime.getSnapshot().ergState).toBe('active')
      expect(runtime.currentRecord()!.preferences.ergForTargets).toBe(true)

      simulation.releaseFails = true
      await runtime.command('pause')
      expect(runtime.getSnapshot().ergState).toBe('stopping')
      const preferences = runtime.currentRecord()!.preferences
      await expect(
        runtime.preferences({ ...preferences, ergForTargets: false }),
      ).rejects.toThrow('Wait for the trainer to stop before changing ERG.')
      await vi.advanceTimersByTimeAsync(2500)
      expect(writes.slice(3)).toEqual([[0x11, 0, 0, 0, 0, 40, 51], [8, 1]])
      expect(runtime.getSnapshot()).toMatchObject({
        ergState: 'off',
        ergError: expect.stringContaining(cause),
      })
      expect(runtime.getSnapshot().ergError).toContain(
        'Trainer resistance could not be confirmed. Enable ERG again',
      )
      expect(runtime.currentRecord()!.preferences.ergForTargets).toBe(false)
      expect(lastSavedPreferences().ergForTargets).toBe(false)
      expect(control.error).toBe('')
      expect(disconnect).not.toHaveBeenCalled()

      simulation.releaseFails = false
      await runtime.command('resume')
      await vi.advanceTimersByTimeAsync(5000)
      expect(writes).toHaveLength(5)
      expect(runtime.getSnapshot()).toMatchObject({ ergState: 'off' })
      expect(runtime.getSnapshot().ergError).toContain(cause)

      await runtime.preferences(
        { ...runtime.currentRecord()!.preferences, ergForTargets: true },
        { trainerId: 'trainer' },
      )
      await vi.advanceTimersByTimeAsync(1000)
      expect(writes.slice(5)).toEqual([[0], [5, 150, 0], [7]])
      expect(runtime.getSnapshot()).toMatchObject({
        ergState: 'active',
        ergError: '',
      })
      expect(lastSavedPreferences().ergForTargets).toBe(true)
    },
  )

  it.each([
    ['rejects', 'The trainer rejected Set Indoor Bike Simulation Parameters'],
    ['ignores', 'The trainer did not acknowledge Set Indoor Bike Simulation Parameters'],
  ])(
    'keeps the resistance warning when the simulated trainer %s the release while it is disconnected',
    async (behavior, cause) => {
      const { trainer, control, writes, simulation } =
        await simulatedFtmsTrainer(behavior)
      const runtime = await prepare([trainer], absoluteWorkout())
      await runtime.command('start')
      await vi.advanceTimersByTimeAsync(3000)
      expect(runtime.getSnapshot().ergState).toBe('active')

      // The Bluetooth adapter's disconnect: Stop first, then detach.
      simulation.releaseFails = true
      const disconnected = control
        .stop()
        .catch(() => {})
        .finally(() => {
          control.detach()
          mocks.trainerControl.mockReturnValue(undefined)
        })
      await vi.advanceTimersByTimeAsync(2500)
      await disconnected
      await vi.advanceTimersByTimeAsync(1000)
      expect(writes.slice(3)).toEqual([[0x11, 0, 0, 0, 0, 40, 51], [8, 1]])
      expect(runtime.getSnapshot()).toMatchObject({
        ergState: 'off',
        ergError: expect.stringContaining(cause),
      })
      expect(runtime.getSnapshot().ergError).toContain(
        'Trainer resistance could not be confirmed. Enable ERG again',
      )
      expect(runtime.currentRecord()!.preferences.ergForTargets).toBe(false)
      expect(lastSavedPreferences().ergForTargets).toBe(false)
    },
  )

  it('releases ERG when the workout document is left', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], absoluteWorkout())
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.start).toHaveBeenCalledOnce()

    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(250)
    expect(control.stop).toHaveBeenCalledOnce()
    expect(runtime.getSnapshot()).toMatchObject({
      ergState: 'off',
      ergError: expect.stringContaining('left the workout page'),
    })
    expect(info).toHaveBeenCalledExactlyOnceWith('[CoreGrind ERG]', {
      kind: 'workoutPageLeft',
      occurredAtUtc: expect.any(String),
      frontendBuildId: expect.any(String),
    })
    expect(control.start).toHaveBeenCalledOnce()
  })

  it('uses legacy browser defaults for the current account before they are saved', async () => {
    const { trainer, control } = timedErgTrainer()
    const entries = new Map<string, string>()
    Object.assign(window, {
      localStorage: {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
      },
    })
    const { readWorkoutDefault } = await import('./workoutPreferenceDefaults')
    window.localStorage.setItem(`coregrind:workout-erg:${ownerId}`, 'off')
    expect(readWorkoutDefault('another-rider', 'ergForTargets')).toBe(true)
    const runtime = await prepare([trainer], absoluteWorkout())
    expect(runtime.currentRecord()!.preferences.ergForTargets).toBe(false)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.start).not.toHaveBeenCalled()
  })

  it('honors explicit account defaults over conflicting legacy browser settings', async () => {
    Object.assign(window, {
      localStorage: {
        getItem: () => 'on',
      },
    })
    const runtime = await prepare([], workout, {
      ergForTargets: false,
      autoPause: false,
    })
    expect(runtime.currentRecord()!.preferences).toMatchObject({
      ergForTargets: false,
      autoPause: false,
    })
  })

  it('starts free rides with ERG off and uses an explicit watts target while riding', async () => {
    const { trainer, control } = timedErgTrainer()
    const runtime = await prepare([trainer], null, {
      ergForTargets: true,
      autoPause: true,
    })
    expect(runtime.currentRecord()!.preferences.ergForTargets).toBe(false)
    expect(runtime.currentRecord()!.preferences.autoPause).toBe(true)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    expect(control.start).not.toHaveBeenCalled()
    await expect(runtime.enableErg('trainer', 450)).rejects.toThrow('in range')
    await runtime.enableErg('trainer', 130)
    expect(control.start).toHaveBeenCalledExactlyOnceWith(130)
    runtime.setFreeRideErgTarget(140)
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.update).toHaveBeenLastCalledWith(140)
    await runtime.command('pause')
    expect(control.stop).toHaveBeenCalledOnce()
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(1000)
    expect(control.start).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(control.start).toHaveBeenLastCalledWith(140)
  })

  it('starts free ride ERG at current power rounded to 5 W and steps it by 5 W', async () => {
    const { trainer, control } = timedErgTrainer()
    trainer.reading = { ...trainer.reading!, powerWatts: 147 }
    Object.defineProperty(trainer.reading, 'monotonicMilliseconds', {
      get: () => performance.now(),
    })
    const runtime = await prepare([trainer], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    await runtime.enableFreeRideErg('trainer')
    expect(control.start).toHaveBeenCalledExactlyOnceWith(145)
    expect(runtime.getSnapshot().ergTargetWatts).toBe(145)
    runtime.stepFreeRideErg(1)
    runtime.stepFreeRideErg(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(runtime.getSnapshot().ergTargetWatts).toBe(155)
    expect(control.update).toHaveBeenLastCalledWith(155)
    runtime.stepFreeRideErg(-1)
    expect(runtime.getSnapshot().ergTargetWatts).toBe(150)
  })

  it('keeps free ride ERG steps inside the trainer range', async () => {
    const { trainer } = timedErgTrainer()
    trainer.reading = { ...trainer.reading!, powerWatts: 20 }
    Object.defineProperty(trainer.reading, 'monotonicMilliseconds', {
      get: () => performance.now(),
    })
    const runtime = await prepare([trainer], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(3000)
    await runtime.enableFreeRideErg('trainer')
    expect(runtime.getSnapshot().ergTargetWatts).toBe(30)
    expect(() => runtime.stepFreeRideErg(-1)).toThrow('trainer range')
    expect(runtime.getSnapshot().ergTargetWatts).toBe(30)
  })

  it.each(['reconnected', 'stale', 'disabled'])(
    'resumes timing with ERG off when the original control was %s',
    async (cause) => {
      const { trainer, control } = timedErgTrainer()
      const runtime = await prepare([trainer], absoluteWorkout())
      await runtime.command('start')
      await vi.advanceTimersByTimeAsync(3000)
      expect(control.start).toHaveBeenCalledOnce()
      if (cause === 'disabled') await runtime.stopErg()
      await runtime.command('pause')
      const replacement = { ...control, start: vi.fn(async () => {}) }
      if (cause === 'reconnected')
        mocks.trainerControl.mockReturnValue(replacement)
      if (cause === 'stale') trainer.reading = { ...trainer.reading! }
      await runtime.command('resume')
      await vi.advanceTimersByTimeAsync(3000)
      expect(runtime.getSnapshot()).toMatchObject({
        progress: { status: 'running' },
        ergState: 'off',
      })
      expect(control.start).toHaveBeenCalledTimes(1)
      expect(replacement.start).not.toHaveBeenCalled()
    },
  )

  it('lets a sensor-free rider cancel and retry Resume without advancing active time', async () => {
    const runtime = await prepare([], null)
    await runtime.command('start')
    await vi.advanceTimersByTimeAsync(4000)
    await runtime.command('pause')
    const paused = runtime.currentRecord()!.snapshot
    await runtime.command('resume')
    await expect(runtime.discard({ beforeStart: true })).rejects.toThrow(
      'already started',
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(runtime.getSnapshot().progress).toMatchObject({
      resuming: true,
      countdownSeconds: 2,
      activeSeconds: paused.activeSeconds,
    })
    await runtime.command('cancel')
    expect(runtime.currentRecord()!.snapshot).toMatchObject({
      status: 'paused',
      pauseReason: 'manual',
      events: paused.events,
    })
    await runtime.command('resume')
    await vi.advanceTimersByTimeAsync(3000)
    expect(runtime.currentRecord()!.snapshot).toMatchObject({
      status: 'running',
      startedAtUtc: paused.startedAtUtc,
      activeSeconds: paused.activeSeconds,
    })
  })
})
