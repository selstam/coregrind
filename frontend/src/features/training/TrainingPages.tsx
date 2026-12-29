import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { SensorDeviceState } from '@coregrind/trainer-core'
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom'
import {
  effectiveSessionTarget,
  formatDuration,
  formatTarget,
  gradeAt,
  isFinalSession,
} from '@coregrind/workout-core'
import { BrandLogo } from '../../components/BrandLogo'
import { themeStore } from '../../app/theme/bootstrap'
import { useSession } from '../account/SessionProvider'
import { Dialog } from '../../components/Dialog'
import { sessionRuntime } from './runtime'
import { TrainingGraphs } from './TrainingGraphs'
import { formatDockPowerTarget } from './presentation'
import { CoachingOverlay } from './CoachingOverlay'
import { StageMessage } from './StageMessage'
import {
  isWorkoutMessageSize,
  workoutMessageSizeLabels,
  workoutMessageSizes,
} from './workoutMessageSize'
import {
  isWorkoutMetricSize,
  workoutMetricSizeLabels,
  workoutMetricSizes,
} from './workoutMetricSize'
import { DockCheerSwarm } from './DockCheerSwarm'
import {
  DockCheerIndicator,
  DockDeviceIndicators,
  DockWatcherIndicator,
} from './DockDeviceIndicators'
import { sensorStatistics } from './telemetry'
import { SavedActivityPanel } from './ActivityPages'
import { DevicePanel, useDevices } from '../devices/DevicePanel'
import { deviceManager } from '../devices/deviceManager'
import { resolveTrainerPower } from '../devices/fitnessMachineControl'
import { displaySpeed } from '../devices/virtualSpeed'
import { displayDistance } from './virtualDistance'
import {
  freeRideErgStartWatts,
  freeRideErgStepTarget,
  freeRideErgStepWatts,
} from './freeRideErg'
import { exportLocalSession, type TrainingPreferences } from './storage'
import { Button, ButtonLink } from '../../components/Button'
import { Minus, Plus } from 'lucide-react'
import { Icon } from '../../components/Icon'

export const useTrainingRuntime = () =>
  useSyncExternalStore(sessionRuntime.subscribe, sessionRuntime.getSnapshot)

export function TrainingShell() {
  const runtime = useTrainingRuntime(),
    { session } = useSession(),
    location = useLocation()
  useEffect(() => {
    if (location.pathname !== '/training')
      sessionRuntime.setCadenceStartArmed?.(false)
  }, [location.pathname])
  useEffect(() => {
    if (!session || !runtime.record) return
    if (session.id !== runtime.record.ownerId && runtime.accessAllowed)
      sessionRuntime.revokeAccess()
  }, [session, runtime.record, runtime.accessAllowed])
  useEffect(() => {
    if (
      location.pathname === '/training' &&
      runtime.record &&
      runtime.accessAllowed &&
      (!session || session.id === runtime.record.ownerId)
    )
      themeStore.setSelection(runtime.record.preferences.theme)
  }, [location.pathname, runtime.record, runtime.accessAllowed, session])
  const visible =
    runtime.accessAllowed &&
    (!session || session.id === runtime.record?.ownerId)
  return (
    <>
      <Outlet />
      {visible && runtime.progress && location.pathname !== '/training' && (
        <aside className="training-return" aria-label="Current session">
          <span>
            {runtime.record!.name} ·{' '}
            {isFinalSession(runtime.progress.status)
              ? 'Summary ready'
              : runtime.progress.status}{' '}
            · {formatDuration(runtime.progress.activeSeconds)}
          </span>
          <ButtonLink variant="primary" to="/training">
            {isFinalSession(runtime.progress.status)
              ? 'View summary'
              : 'Return to session'}
          </ButtonLink>
        </aside>
      )}
    </>
  )
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}
function Metric({
  label,
  value = '-',
  target,
  unit,
  live = false,
}: {
  label: string
  value?: string
  target?: string
  unit?: string
  live?: boolean
}) {
  return (
    <div
      className={
        live ? 'training-metric training-metric--live' : 'training-metric'
      }
    >
      <span
        className={
          label.length > 8
            ? 'training-metric__label training-metric__label--long'
            : 'training-metric__label'
        }
      >
        {label}
      </span>
      <div>
        <span className="training-metric__value">
          <strong>{value}</strong>
          {unit && <small> {unit}</small>}
        </span>
        {target && <span className="training-metric__target"> | {target}</span>}
      </div>
    </div>
  )
}
function TrainerControls({
  runtime,
  freeRide,
  trainers,
  trainer,
  selectTrainer,
}: {
  runtime: ReturnType<typeof useTrainingRuntime>
  freeRide: boolean
  trainers: SensorDeviceState[]
  trainer: SensorDeviceState | undefined
  selectTrainer: (id: string) => void
}) {
  const [error, setError] = useState('')
  const range = trainer?.trainerCapabilities?.targetPower
  const state = runtime.ergState
  const notice = error || runtime.ergError
  const target = runtime.ergTargetWatts
  const showTarget =
    freeRide &&
    (state === 'active' || state === 'starting') &&
    target !== null &&
    !!range
  const chooseTrainer = state === 'off' && trainers.length > 1
  if (!chooseTrainer && !showTarget && !notice) return null
  const step = (direction: 1 | -1) => {
    try {
      setError('')
      sessionRuntime.stepFreeRideErg(direction)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  return (
    <div
      className={freeRide ? 'training-ride-erg' : 'training-dock__sources'}
      aria-label="Trainer control"
    >
      {chooseTrainer && (
        <select
          aria-label="Trainer to control"
          value={trainer?.source.id ?? ''}
          onChange={(event) => {
            selectTrainer(event.target.value)
            setError('')
          }}
        >
          <option value="">Choose trainer</option>
          {trainers.map(({ source }) => (
            <option key={source.id} value={source.id}>
              {source.name}
            </option>
          ))}
        </select>
      )}
      {showTarget && (
        <div className="training-intensity">
          <button
            aria-label={`Decrease ERG target by ${freeRideErgStepWatts} W`}
            disabled={
              state !== 'active' ||
              freeRideErgStepTarget(target, -1, range) === null
            }
            onClick={() => step(-1)}
          >
            <Icon icon={Minus} size="training" />
          </button>
          <strong aria-live="polite">
            {target} W<small>ERG</small>
          </strong>
          <button
            aria-label={`Increase ERG target by ${freeRideErgStepWatts} W`}
            disabled={
              state !== 'active' ||
              freeRideErgStepTarget(target, 1, range) === null
            }
            onClick={() => step(1)}
          >
            <Icon icon={Plus} size="training" />
          </button>
        </div>
      )}
      {notice && (
        <span className="studio-error" role="alert">
          {notice}
        </span>
      )}
    </div>
  )
}

function CommunityCopyNotice({ expiresAt }: { expiresAt: number }) {
  const [visible, setVisible] = useState(() => Date.now() < expiresAt)
  useEffect(() => {
    const timer = window.setTimeout(
      () => setVisible(false),
      Math.max(0, expiresAt - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [expiresAt])
  return visible ? (
    <p className="studio-notice" role="status">
      Saved to My Library.
    </p>
  ) : null
}

export function TrainingPage() {
  const dock = useRef<HTMLElement>(null)
  const runtime = useTrainingRuntime(),
    { session, loading, error: accountError } = useSession(),
    navigate = useNavigate()
  const online = useOnline()
  const devices = useDevices()
  const copyNotice = (
    useLocation().state as {
      communityCopySaved?: { sessionId: string; expiresAt: number }
    } | null
  )?.communityCopySaved
  const [error, setError] = useState(''),
    [settings, setSettings] = useState(false),
    [sensors, setSensors] = useState(false),
    [quit, setQuit] = useState<'quit' | 'discard' | null>(null),
    [closedFtpPromptAt, setClosedFtpPromptAt] = useState<number | null>(null),
    [busy, setBusy] = useState(false)
  const [selectedTrainerId, selectTrainer] = useState('')
  const powerStatistics = useMemo(
    () =>
      sensorStatistics(runtime.record?.telemetry?.samples ?? [], 'powerWatts'),
    [runtime.record?.telemetry?.samples],
  )
  const watchDevices = Boolean(
    runtime.record &&
    runtime.record.mode !== 'manual' &&
    runtime.progress &&
    !isFinalSession(runtime.progress.status) &&
    runtime.accessAllowed &&
    (!session || runtime.record.ownerId === session.id) &&
    sessionRuntime.deviceManagementVersion === 2,
  )
  useEffect(() => {
    if (watchDevices) return deviceManager.watchConnections?.()
  }, [watchDevices])
  const command = async (
    action: Parameters<typeof sessionRuntime.command>[0],
  ) => {
    setBusy(true)
    setError('')
    try {
      await sessionRuntime.command(action)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!runtime.record || !runtime.progress) {
    if (loading || accountError)
      return (
        <main className="training-session-page">
          <h1>No session is loaded in this tab</h1>
          <p>
            Reconnect and sign in to the original account to recover a local
            checkpoint. Already loaded workouts can continue offline.
          </p>
          <Link to="/recovery">Open session recovery</Link>
        </main>
      )
    return <Navigate to="/recovery" replace />
  }
  if (
    !runtime.accessAllowed ||
    (session && session.id !== runtime.record.ownerId)
  )
    return (
      <main className="training-session-page">
        <h1>Session retained for its original account</h1>
        <p>Sign in with the account that prepared this workout to continue.</p>
        <ButtonLink variant="primary" to="/login">
          Sign in
        </ButtonLink>
        <Link to="/">Dashboard</Link>
      </main>
    )
  const record = runtime.record,
    p = runtime.progress,
    current = p.current,
    freeRide = record.snapshot.workout === null
  if (isFinalSession(p.status)) {
    const closeSummary = (
      <Button
        variant="primary"
        onClick={() => {
          setError('')
          void sessionRuntime
            .close()
            .then(() => navigate('/rides'))
            .catch((e: Error) => setError(e.message))
        }}
      >
        Close summary
      </Button>
    )
    return (
      <main className="training-summary-page">
        <SavedActivityPanel
          key={record.id}
          closeAction={closeSummary}
          closeError={error}
          notice={
            runtime.ergError && (
              <p className="studio-error" role="alert">
                {runtime.ergError}
              </p>
            )
          }
          record={sessionRuntime.currentRecord()!}
          storageError={runtime.error}
          saving={!isFinalSession(record.snapshot.status)}
          onRetry={() => sessionRuntime.persist()}
        />
      </main>
    )
  }
  const fraction = current
    ? (p.activeSeconds - current.offsetSeconds) /
      current.interval.durationSeconds!
    : 0
  const gradePercent = current?.interval.gradeProfile
    ? gradeAt(
        current.interval.gradeProfile,
        Math.max(0, p.activeSeconds - current.offsetSeconds),
      )
    : null
  // In a heart-rate-limited interval the ERG target follows heart rate, so show that target.
  const heartRateTargetWatts =
    p.heartRateLimitBpm !== undefined ? runtime.ergTargetWatts : null
  const power: ReturnType<typeof effectiveSessionTarget> =
    heartRateTargetWatts !== null
      ? { unit: 'watts' as const, target: heartRateTargetWatts }
      : effectiveSessionTarget(
          current?.interval.power,
          fraction,
          record.snapshot.ftpWatts,
          p.targetIntensityPercent ?? p.intensityPercent,
        )
  const cadence = effectiveSessionTarget(
    current?.interval.cadenceRpm,
    fraction,
    null,
  )
  const formatGuidance = (target: typeof power) =>
    target ? formatTarget(target) : undefined
  const officialTest = record.snapshot.workout?.coreGrindFtpTest
  const scoredEffort =
    officialTest?.protocolId === 'ftp-20-minute' &&
    current &&
    officialTest.scoredIntervalIds.includes(current.intervalId)
  const scoredAverage = scoredEffort
    ? sensorStatistics(
        (record.telemetry?.samples ?? []).filter(
          (sample) => sample.activeSeconds >= current.offsetSeconds,
        ),
        'powerWatts',
      ).average
    : null
  const reading = runtime.sensorReading
  const speed = displaySpeed(
    runtime.speedMetersPerSecond ?? null,
    record.preferences.unitSystem,
  )
  const distance = displayDistance(
    record.virtualDistance?.distanceMeters,
    record.preferences.unitSystem,
  )
  const readingValue = (value: number | null | undefined) =>
    value == null ? undefined : String(Math.round(value))
  const watcherCount = online ? runtime.watcherCount : null
  const trainers = devices.devices.filter(
    ({ state, trainerCapabilities }) =>
      state === 'connected' && trainerCapabilities?.targetPower != null,
  )
  const trainer =
    trainers.find(
      ({ source }) => source.id === (runtime.ergTrainerId ?? selectedTrainerId),
    ) ?? (trainers.length === 1 ? trainers[0] : undefined)
  const ergOn = runtime.ergState === 'active' || runtime.ergState === 'starting'
  const setWorkoutErg = (enabled: boolean) =>
    sessionRuntime.preferences(
      { ...record.preferences, ergForTargets: enabled },
      { trainerId: trainer?.source.id },
    )
  const trainerRange = trainer?.trainerCapabilities?.targetPower
  const workoutErgTarget =
    power?.unit === 'watts'
      ? power.target ??
        (power.minimum !== undefined && power.maximum !== undefined
          ? (power.minimum + power.maximum) / 2
          : null)
      : null
  const ergDisabled =
    runtime.ergState === 'stopping' ||
    (!ergOn &&
      (p.status !== 'running' ||
        !trainer ||
        trainer.reading?.speedMetersPerSecond == null ||
        (freeRide &&
          freeRideErgStartWatts(
            runtime.sensorReading?.powerWatts ?? trainer.reading?.powerWatts,
            trainerRange,
          ) === null) ||
        (!freeRide &&
          (current?.interval.ergMode === 'off' ||
            workoutErgTarget === null ||
            !trainerRange ||
            resolveTrainerPower(workoutErgTarget, trainerRange) === null))))
  const toggleErg = () => {
    if (freeRide) {
      if (ergOn) void sessionRuntime.stopErg()
      else if (trainer)
        void sessionRuntime
          .enableFreeRideErg(trainer.source.id)
          .catch((failure: Error) => setError(failure.message))
    } else {
      void setWorkoutErg(!ergOn).catch((failure: Error) =>
        setError(failure.message),
      )
    }
  }
  const trainerControls = watchDevices && (
    <TrainerControls
      runtime={runtime}
      freeRide={freeRide}
      trainers={trainers}
      trainer={trainer}
      selectTrainer={selectTrainer}
    />
  )
  const cheerCount = watcherCount !== null ? (runtime.cheerCount ?? null) : null
  const burst =
    online && record.preferences.showCheerAnimation !== false
      ? runtime.cheerBurst
      : null
  const discard = async (beforeStart = false) => {
    setBusy(true)
    setError('')
    try {
      await sessionRuntime.discard({ beforeStart })
      navigate('/')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main
      className={`training-session-page training-position-${record.preferences.position}`}
    >
      <div className="training-dock-space" />
      <section
        ref={dock}
        className="training-dock"
        data-metric-size={record.preferences.metricSize}
        aria-label="Compact training dock"
      >
        <header className="training-dock__header">
          <div className="training-dock__title">
            <BrandLogo />
            <h1>{record.name}</h1>
          </div>
          <div className="training-dock__sources">
            {watchDevices ? (
              <DockDeviceIndicators
                watcherCount={watcherCount}
                cheerCount={cheerCount}
                ergState={runtime.ergState}
                ergWatts={runtime.ergAcknowledgedTargetWatts}
                ergDisabled={ergDisabled}
                onToggleErg={toggleErg}
                autoPause={record.preferences.autoPause}
                autoPaused={
                  p.status === 'paused' && p.pauseReason === 'autoPause'
                }
              />
            ) : watcherCount !== null ? (
              <div className="training-device-indicators__group">
                {cheerCount !== null && (
                  <DockCheerIndicator count={cheerCount} />
                )}
                <DockWatcherIndicator count={watcherCount} />
              </div>
            ) : null}
            {record.mode === 'manual' && <span>Manual · Sensors ignored</span>}
            {record.mode !== 'manual' && (
              <Button
                variant="secondary"
                onClick={() => setSensors(true)}
              >
                Sensors
              </Button>
            )}
          </div>
        </header>
        {p.status === 'ready' && copyNotice?.sessionId === record.id && (
          <CommunityCopyNotice expiresAt={copyNotice.expiresAt} />
        )}
        {!freeRide && trainerControls}
        {sessionRuntime.deviceManagementVersion !== 2 && (
          <p className="studio-muted">
            Finish and close this session, then reload to enable device
            management.
          </p>
        )}
        {runtime.sensorError && (
          <p className="studio-error" role="alert">
            {runtime.sensorError}
          </p>
        )}
        {runtime.recordingNotice && (
          <p className="studio-notice" role="status">
            {runtime.recordingNotice}
          </p>
        )}
        {!online && (
          <p className="studio-notice" role="status">
            Offline · local recording continues.
          </p>
        )}
        {(runtime.error || error) && (
          <div className="studio-error" role="alert">
            <p>{runtime.error || error}</p>
            {runtime.error && (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void sessionRuntime.persist()
                  }}
                >
                  Retry storage
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    exportLocalSession(sessionRuntime.currentRecord()!)
                  }
                >
                  Export recording
                </Button>
              </>
            )}
          </div>
        )}
        {runtime.wakeLockNotice && (
          <p className="studio-muted" role="status">
            {runtime.wakeLockNotice}
          </p>
        )}
        <div
          className={
            freeRide
              ? 'training-primary training-primary--free-ride'
              : 'training-primary'
          }
        >
          <Metric
            label="POWER"
            live
            value={readingValue(reading?.powerWatts)}
            target={formatDockPowerTarget(power)}
            unit="W"
          />
          {record.mode !== 'manual' && (
            <Metric
              label="HR"
              live
              value={readingValue(reading?.heartRateBpm)}
              unit="bpm"
            />
          )}
          <Metric
            label="CADENCE"
            live
            value={readingValue(reading?.cadenceRpm)}
            target={
              p.status === 'ready' || p.status === 'starting'
                ? undefined
                : formatGuidance(cadence)
            }
            unit={
              reading?.cadenceRpm != null ||
              !cadence ||
              p.status === 'ready' ||
              p.status === 'starting'
                ? 'rpm'
                : undefined
            }
          />
          {!freeRide && !p.inRampFreeSpin && (
            <Metric
              label="INTERVAL LEFT"
              value={formatDuration(
                Math.ceil(
                  Math.max(
                    0,
                    (current?.offsetSeconds ?? 0) +
                      (current?.interval.durationSeconds ?? 0) -
                      p.activeSeconds,
                  ),
                ),
              )}
            />
          )}
          <Metric
            label={freeRide ? 'RIDE ELAPSED' : 'WORKOUT ELAPSED'}
            value={formatDuration(p.activeSeconds)}
          />
          {p.durationSeconds !== null && (
            <Metric
              label="WORKOUT LEFT"
              value={formatDuration(
                Math.ceil(Math.max(0, p.durationSeconds - p.activeSeconds)),
              )}
            />
          )}
        </div>
        {record.mode !== 'manual' && record.preferences.secondary && (
          <div
            className={
              freeRide
                ? 'training-secondary training-secondary--free-ride'
                : 'training-secondary'
            }
          >
            <Metric label="SPEED" value={speed.value} unit={speed.unit} />
            <Metric label="DIST" value={distance.value} unit={distance.unit} />
            <Metric
              label="AVG"
              unit="W"
              value={readingValue(powerStatistics.average)}
            />
            {!freeRide && (
              <>
                <Metric
                  label="NP"
                  unit="W"
                  value={readingValue(runtime.powerLoad?.normalizedPowerWatts)}
                />
                <Metric
                  label="IF"
                  value={runtime.powerLoad?.intensityFactor?.toFixed(2)}
                />
              </>
            )}
            <Metric
              label="WORK"
              unit="kJ"
              value={
                powerStatistics.integral === null
                  ? undefined
                  : (powerStatistics.integral / 1000).toFixed(1)
              }
            />
          </div>
        )}
        {record.snapshot.ftpWatts === null && p.status === 'ready' && (
          <p className="studio-muted">
            This session was prepared without FTP. Set your FTP in{' '}
            <Link to="/settings/profile">Personal profile</Link>, then cancel
            and reopen the ride to use it.
          </p>
        )}
        {power?.unit === 'ftp' && p.status !== 'ready' && (
          <p className="studio-muted">
            Target watts unavailable. Set your FTP in Settings → Personal
            profile before starting a new workout.
          </p>
        )}
        {current?.interval.gradeProfile && gradePercent !== null && (
          <p className="studio-muted">
            {`Grade guide ${gradePercent.toFixed(1)}%`}
          </p>
        )}
        <div className="training-stage">
          {record.preferences.graph && (
            <TrainingGraphs
              snapshot={record.snapshot}
              elapsed={p.activeSeconds}
              durationSeconds={p.durationSeconds}
              telemetry={record.telemetry}
            />
          )}
          {p.status === 'ready' && (
            <StageMessage content="ready">
              <strong>Ready when you are!</strong>
            </StageMessage>
          )}
          {p.status === 'starting' && (
            <StageMessage
              countdown
              live="assertive"
              content={String(p.resuming)}
            >
              {p.resuming && (
                <span className="training-countdown__label">Resuming</span>
              )}
              {p.countdownSeconds}
            </StageMessage>
          )}
          {p.status === 'paused' && (
            <StageMessage
              live="polite"
              content={`${p.pauseReason}|${record.preferences.autoPause}`}
            >
              <strong>
                {p.pauseReason === 'ftpFreeSpin' ? 'Free spin paused' : 'Paused'}
              </strong>
              <span>
                {p.pauseReason === 'autoPause'
                  ? record.preferences.autoPause
                    ? 'Pedaling stopped. Pedal again or press Resume.'
                    : 'Pedaling stopped. Press Resume when you’re ready.'
                  : p.pauseReason === 'ftpFreeSpin'
                    ? 'Resume free spin or finish and save your FTP test.'
                    : p.pauseReason === 'recovered'
                      ? 'Recovered checkpoint · resume when ready.'
                      : freeRide
                        ? 'Ride timing is paused.'
                        : 'Time and coaching are paused.'}
              </span>
            </StageMessage>
          )}
          {p.status === 'running' && (
            <CoachingOverlay
              size={record.preferences.messageSize}
              prompt={record.preferences.coaching ? p.prompt : undefined}
            />
          )}
        </div>
        {scoredEffort && (
          <p>
            Test average{' '}
            {scoredAverage === null
              ? 'unavailable'
              : `${Math.round(scoredAverage)} W`}
            {current.interval.ergMode === 'on' &&
              power?.target !== undefined &&
              ` · FTP if held ${Math.round(power.target * 0.95)} W`}
          </p>
        )}
        {p.inScoredRamp && p.nextRampWatts !== undefined && current && (
          <p>
            Next target {p.nextRampWatts} W in{' '}
            {formatDuration(
              Math.max(
                0,
                current.offsetSeconds +
                  current.interval.durationSeconds! -
                  p.activeSeconds,
              ),
            )}
          </p>
        )}
        {p.inRampFreeSpin && p.status === 'running' && <p>Free spin</p>}
        {p.heartRateLimitBpm !== undefined && (
          <p>
            {p.heartRateLimitBpm === null
              ? 'Connect a heart-rate monitor: without it the power target stays fixed.'
              : `Heart-rate limit ${Math.round(p.heartRateLimitBpm)} bpm · the power target follows your heart rate`}
          </p>
        )}
        {burst && (
          <DockCheerSwarm key={burst.key} dock={dock} count={burst.count} />
        )}
        <div
          className={
            freeRide
              ? 'training-controls training-controls--free-ride'
              : 'training-controls'
          }
        >
          {freeRide && trainerControls}
          {!freeRide && !p.intensityLocked && (
            <div className="training-intensity">
              <button
                aria-label="Decrease intensity"
                disabled={
                  p.intensityPercent <= 50 ||
                  busy ||
                  !!runtime.error ||
                  p.status === 'starting'
                }
                onClick={() => {
                  void sessionRuntime
                    .intensity(-1)
                    .catch((e: Error) => setError(e.message))
                }}
              >
                <Icon icon={Minus} size="training" />
              </button>
              <strong>
                {p.intensityPercent}%<small>INTENSITY</small>
              </strong>
              <button
                aria-label="Increase intensity"
                disabled={
                  p.intensityPercent >= 150 ||
                  busy ||
                  !!runtime.error ||
                  p.status === 'starting'
                }
                onClick={() => {
                  void sessionRuntime
                    .intensity(1)
                    .catch((e: Error) => setError(e.message))
                }}
              >
                <Icon icon={Plus} size="training" />
              </button>
            </div>
          )}
          {p.status === 'ready' && (
            <Button
              variant="primary"
              className="training-play"
              disabled={
                busy || !!runtime.error || record.snapshot.ftpWatts === null
              }
              onClick={() => {
                void command('start')
              }}
            >
              {freeRide ? 'Start ride' : 'Start workout'}
            </Button>
          )}
          {p.status === 'starting' && (
            <Button
              variant="secondary"
              className="training-play"
              disabled={busy}
              onClick={() => {
                if (freeRide && !p.resuming) void discard(true)
                else void command('cancel')
              }}
            >
              {freeRide && !p.resuming ? 'Cancel ride' : 'Cancel countdown'}
            </Button>
          )}
          {p.status === 'running' && (
            <Button
              variant="primary"
              className="training-play"
              disabled={busy}
              onClick={() => {
                void command('pause')
              }}
            >
              Pause
            </Button>
          )}
          {p.status === 'paused' && (
            <Button
              variant="primary"
              className="training-play"
              disabled={busy || !!runtime.error}
              onClick={() => {
                void command('resume')
              }}
            >
              {p.pauseReason === 'ftpFreeSpin' ? 'Resume free spin' : 'Resume'}
            </Button>
          )}
          <div className="studio-actions">
            {p.status !== 'starting' && (
              <Button variant="secondary" onClick={() => setSettings(true)}>Settings</Button>
            )}
            {p.inScoredRamp && p.status === 'running' && (
              <Button variant="secondary" onClick={() => void command('endRamp')}>End test</Button>
            )}
            {p.pauseReason === 'ftpFreeSpin' && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void command('end')}
              >
                Finish and save
              </Button>
            )}
            {(freeRide || p.inRampFreeSpin) && p.status === 'running' && (
              <Button variant="secondary" onClick={() => setQuit('quit')}>Finish ride</Button>
            )}
            {p.status === 'paused' && p.pauseReason !== 'ftpFreeSpin' && (
              <>
                <Button variant="secondary" onClick={() => setQuit('quit')}>
                  {freeRide || p.inRampFreeSpin ? 'Finish ride' : 'Quit'}
                </Button>
              </>
            )}
            {p.status === 'ready' && (
              <Button variant="secondary" disabled={busy} onClick={() => void discard(true)}>
                {freeRide ? 'Cancel ride' : 'Cancel workout'}
              </Button>
            )}
          </div>
        </div>
        {!record.preferences.graph && p.durationSeconds !== null && (
          <div className="training-progress">
            <progress
              max={p.durationSeconds}
              value={p.activeSeconds}
              aria-label="Workout progress"
            />
            <span>{formatDuration(p.durationSeconds)} total</span>
          </div>
        )}
      </section>
      {settings && (
        <DockSettings
          freeRide={freeRide}
          allowTrainer={record.mode !== 'manual'}
          preferences={record.preferences}
          ergOn={ergOn}
          ergStopping={runtime.ergState === 'stopping'}
          setWorkoutErg={setWorkoutErg}
          freeRideErg={
            freeRide && watchDevices
              ? { enabled: ergOn, disabled: ergDisabled, toggle: toggleErg }
              : undefined
          }
          onClose={() => setSettings(false)}
        />
      )}
      {sensors && (
        <Dialog
          title="Devices & sensors"
          size="wide"
          controls="training"
          onClose={() => setSensors(false)}
        >
          <p className="studio-muted">
            Opening this panel keeps the current workout state. Use Pause before
            changing sensors if you need a break.
          </p>
          <DevicePanel
            controls="training"
            weightKg={record.snapshot.weightKg}
            unitSystem={record.preferences.unitSystem}
          />
          <div className="button-row">
            <Button variant="primary" onClick={() => setSensors(false)}>
              Done
            </Button>
          </div>
        </Dialog>
      )}
      {p.pauseReason === 'ftpFreeSpin' &&
        closedFtpPromptAt !== p.activeSeconds &&
        !quit &&
        !settings && (
          <Dialog
            title="Finish FTP test?"
            size="small"
            controls="training"
            onClose={() => setClosedFtpPromptAt(p.activeSeconds)}
          >
            <p>Free spin is paused. Your scored ramp has ended.</p>
            <div className="button-row">
              <Button
                variant="secondary"
                disabled={busy || !!runtime.error}
                onClick={() => void command('resume')}
              >
                Resume free spin
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => void command('end')}
              >
                Finish and save
              </Button>
            </div>
            {error && (
              <p className="studio-error" role="alert">
                {error}
              </p>
            )}
          </Dialog>
        )}
      {quit && (
        // The key opens the second question as a new dialog, so focus starts on Cancel again.
        <Dialog
          key={quit}
          title={
            quit === 'discard'
              ? 'Discard local recording?'
              : freeRide || p.inRampFreeSpin
                ? 'Finish this ride?'
                : 'End this workout?'
          }
          // Its three buttons need the extra width to share a row.
          size={quit === 'quit' && !freeRide && !p.inRampFreeSpin ? 'medium' : 'small'}
          controls="training"
          onClose={() => {
            if (!busy) setQuit(null)
          }}
        >
          <p>
            {quit === 'discard'
              ? 'This removes the local session and its recorded progress.'
              : freeRide || p.inRampFreeSpin
                ? 'Save the ride and its recorded sensor data to Rides.'
                : 'Save your progress as an unfinished ride, or return to the paused workout.'}
          </p>
          <div className="button-row">
            <Button variant="secondary" disabled={busy} onClick={() => setQuit(null)}>
              Cancel
            </Button>
            {quit === 'quit' ? (
              <>
                {p.status === 'paused' && (
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => setQuit('discard')}
                  >
                    End and discard activity
                  </Button>
                )}
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => {
                    setQuit(null)
                    void command('end')
                  }}
                >
                  {freeRide || p.inRampFreeSpin
                    ? 'Save ride'
                    : 'End and save activity'}
                </Button>
              </>
            ) : (
              <Button
                variant="danger"
                confirm
                disabled={busy}
                onClick={() => {
                  void discard()
                }}
              >
                Discard recording
              </Button>
            )}
          </div>
        </Dialog>
      )}
    </main>
  )
}

export function DockSettings({
  freeRide,
  allowTrainer,
  preferences,
  ergOn,
  ergStopping,
  setWorkoutErg,
  freeRideErg,
  onClose,
}: {
  freeRide: boolean
  allowTrainer: boolean
  preferences: TrainingPreferences
  ergOn: boolean
  /** A trainer Stop is pending, so the workout ERG choice cannot change yet. */
  ergStopping: boolean
  setWorkoutErg: (enabled: boolean) => Promise<void>
  freeRideErg?: { enabled: boolean; disabled: boolean; toggle: () => void }
  onClose: () => void
}) {
  const [error, setError] = useState('')
  const update = (patch: Partial<TrainingPreferences>) => {
    void sessionRuntime
      .preferences({ ...preferences, ...patch })
      .catch((e: Error) => setError(e.message))
  }
  return (
    <Dialog
      title={freeRide ? 'Ride settings' : 'Workout settings'}
      size="medium"
      controls="training"
      onClose={onClose}
    >
      <p>These settings are saved with this session.</p>
      {!freeRide && allowTrainer && (
        <label className="training-setting">
          <input
            type="checkbox"
            checked={preferences.ergForTargets || ergOn}
            disabled={ergStopping}
            onChange={(event) =>
              void setWorkoutErg(event.target.checked).catch((failure: Error) =>
                setError(failure.message),
              )
            }
          />
          Use ERG for workout targets
        </label>
      )}
      {freeRideErg && (
        <Button
          variant="secondary"
          type="button"
          disabled={freeRideErg.disabled}
          onClick={freeRideErg.toggle}
        >
          {freeRideErg.enabled ? 'Disable ERG' : 'Enable ERG'}
        </Button>
      )}
      {allowTrainer && (
        <label className="training-setting">
          <input
            type="checkbox"
            checked={preferences.autoPause}
            onChange={(event) => update({ autoPause: event.target.checked })}
          />
          Auto-pause when I stop pedaling
        </label>
      )}
      {[
        ...(freeRide ? [] : [['coaching', 'Show coaching']]),
        ['graph', freeRide ? 'Show ride graphs' : 'Show workout graphs'],
        ['secondary', 'Show secondary metrics'],
        ['sound', freeRide ? 'Sound cues' : 'Sound cues and authored speech'],
        ['wakeLock', 'Keep the screen awake while running'],
      ].map(([key, label]) => (
        <label className="training-setting" key={key}>
          <input
            type="checkbox"
            checked={Boolean(preferences[key as keyof TrainingPreferences])}
            onChange={(e) => update({ [key]: e.target.checked })}
          />
          {label}
        </label>
      ))}
      <label className="training-setting">
        <input
          type="checkbox"
          checked={preferences.showCheerAnimation !== false}
          onChange={(event) =>
            update({ showCheerAnimation: event.target.checked })
          }
        />
        Show cheer animation
      </label>
      <label className="training-setting training-setting--value">
        Number size
        <select
          value={preferences.metricSize}
          onChange={(event) => {
            const next = event.target.value
            if (isWorkoutMetricSize(next)) update({ metricSize: next })
          }}
        >
          {workoutMetricSizes.map((size) => (
            <option key={size} value={size}>
              {workoutMetricSizeLabels[size]}
            </option>
          ))}
        </select>
      </label>
      {!freeRide && (
        <label className="training-setting training-setting--value">
          Message size
          <select
            value={preferences.messageSize}
            onChange={(event) => {
              const next = event.target.value
              if (isWorkoutMessageSize(next)) update({ messageSize: next })
            }}
          >
            {workoutMessageSizes.map((size) => (
              <option key={size} value={size}>
                {workoutMessageSizeLabels[size]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="training-setting training-setting--value">
        Volume
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={preferences.volume}
          onChange={(e) => update({ volume: Number(e.target.value) })}
        />
      </label>
      <label className="training-setting training-setting--value">
        Dock position
        <select
          value={preferences.position}
          onChange={(e) =>
            update({ position: e.target.value as 'top' | 'bottom' })
          }
        >
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
        </select>
      </label>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  )
}
