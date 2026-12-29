import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  limits,
  newId,
  newInterval,
  replaceStep,
  validateDocument,
  type Definition,
  type Issue,
  type Prompt,
  type Step,
  type Target,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { Dialog } from '../../components/Dialog'
import { Issues } from './StudioShared'
import {
  changeTargetMode,
  inputNumber,
  numberText,
  readNumberText,
  readTarget,
  suggestedIntervalName,
  targetDraft,
  type TargetDraft,
  type TargetMode,
} from './intervalForm'
import { Button } from '../../components/Button'
import { ChevronDown, Minus, Plus } from 'lucide-react'
import { Icon } from '../../components/Icon'

function Stepper({
  label,
  children,
  onStep,
}: {
  label: string
  children: React.ReactNode
  onStep: (delta: number) => void
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    action = useRef(onStep)
  action.current = onStep
  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => {
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    return () => {
      stop()
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
    }
  }, [])
  const button = (delta: number) => (
    <button
      type="button"
      className="icon-button"
      aria-label={`${delta < 0 ? 'Decrease' : 'Increase'} ${label}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        stop()
        action.current(delta)
        const repeat = () => {
          action.current(delta)
          timer.current = setTimeout(repeat, 100)
        }
        timer.current = setTimeout(repeat, 400)
      }}
      onPointerLeave={stop}
      onClick={(e) => {
        if (e.detail === 0) action.current(delta)
      }}
    >
      <Icon icon={delta < 0 ? Minus : Plus} />
    </button>
  )
  return (
    <div className="studio-stepper">
      {button(-1)}
      {children}
      {button(1)}
    </div>
  )
}
function TargetFields({
  label,
  value,
  onChange,
  power,
  ftp,
  rampAllowed = true,
}: {
  label: string
  value: TargetDraft
  onChange: (d: TargetDraft) => void
  power: boolean
  ftp: number | null
  rampAllowed?: boolean
}) {
  const [notice, setNotice] = useState('')
  const fields: ('target' | 'minimum' | 'maximum' | 'start' | 'end')[] =
    value.mode === 'fixed'
      ? ['target']
      : value.mode === 'range'
        ? ['minimum', 'maximum']
        : value.mode === 'ramp'
          ? ['start', 'end']
          : []
  const conversion = () => {
    if (!(ftp && ftp > 0)) {
      setNotice('Set a temporary preview FTP to convert units.')
      return
    }
    const target = readTarget(value, true)
    const unit = value.unit === 'ftp' ? 'watts' : 'ftp',
      multiplier = unit === 'watts' ? ftp : 1 / ftp
    const converted: Target = { unit }
    if (target)
      for (const key of [
        'target',
        'minimum',
        'maximum',
        'start',
        'end',
      ] as const)
        if (target[key] !== undefined)
          converted[key] = target[key]! * multiplier
    onChange(targetDraft(converted))
    setNotice(
      'Converted using preview FTP; stored units change only when you save this interval.',
    )
  }
  return (
    <fieldset className="studio-target">
      <legend>{label}</legend>
      <label>
        Target shape
        <select
          value={value.mode}
          onChange={(e) =>
            onChange(
              changeTargetMode(value, e.target.value as TargetMode, power),
            )
          }
        >
          <option value="none">No target</option>
          <option value="fixed">Fixed target</option>
          <option value="range">Target range</option>
          {rampAllowed && <option value="ramp">Ramp</option>}
        </select>
      </label>
      {power && value.mode !== 'none' && (
        <div className="studio-actions">
          <span>Stored as {value.unit === 'ftp' ? '% FTP' : 'watts'}</span>
          <Button
            type="button"
            variant="secondary"
            onClick={conversion}
          >
            Convert to {value.unit === 'ftp' ? 'watts' : '% FTP'}
          </Button>
        </div>
      )}
      {fields.map((key) => (
        <label key={key}>
          {key[0].toUpperCase() + key.slice(1)}{' '}
          {power ? (value.unit === 'ftp' ? '(% FTP)' : '(W)') : '(RPM)'}
          <Stepper
            label={`${label} ${key}`}
            onStep={(delta) =>
              onChange({
                ...value,
                [key]: numberText((Number(value[key]) || 0) + delta),
              })
            }
          >
            <input
              type="text"
              inputMode="decimal"
              value={value[key]}
              onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            />
          </Stepper>
        </label>
      ))}
      {notice && (
        <p className="studio-muted" role="status">
          {notice}
        </p>
      )}
    </fieldset>
  )
}

export function StepEditor({
  document,
  initial,
  definition,
  adding,
  ftp,
  onCommit,
  onCancel,
}: {
  document: WorkoutDocument
  initial: Step
  definition?: Definition
  adding: boolean
  ftp: number | null
  onCommit: (step: Step, definition?: Definition) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(definition?.name ?? initial.name ?? ''),
    [manual, setManual] = useState(initial.nameMode === 'manual')
  const [type, setType] = useState(initial.type),
    [minutes, setMinutes] = useState(
      String(Math.floor((initial.durationSeconds ?? 300) / 60)),
    ),
    [seconds, setSeconds] = useState(
      String((initial.durationSeconds ?? 300) % 60),
    ),
    [part, setPart] = useState<'minutes' | 'seconds'>('minutes')
  const [power, setPower] = useState(targetDraft(initial.power)),
    [cadence, setCadence] = useState(targetDraft(initial.cadenceRpm))
  const [prompts, setPrompts] = useState<Prompt[]>(
      structuredClone(initial.prompts ?? []),
    ),
    [description, setDescription] = useState(initial.description ?? '')
  const [repeats, setRepeats] = useState(String(initial.repeatCount ?? 1)),
    [recovery, setRecovery] = useState(!!initial.recoveryBetweenRepetitions)
  const [tolerances, setTolerances] = useState({
    powerWatts: numberText(initial.tolerance?.powerWatts),
    powerRatio: numberText(initial.tolerance?.powerRatio, 100),
    cadenceRpm: numberText(initial.tolerance?.cadenceRpm),
  })
  const [issues, setIssues] = useState<Issue[]>([])
  const duration = inputNumber(minutes) * 60 + inputNumber(seconds)
  const changedTargets =
    type !== initial.type ||
    JSON.stringify(readTarget(power, true)) !== JSON.stringify(initial.power) ||
    JSON.stringify(readTarget(cadence, false)) !==
      JSON.stringify(initial.cadenceRpm)
  const actualName =
    initial.type !== 'block' && !manual && changedTargets
      ? suggestedIntervalName(
          type,
          readTarget(power, true),
          readTarget(cadence, false),
        )
      : name
  const stepDuration = (delta: number) => {
    const value = Math.max(
      1,
      (Number.isFinite(duration) ? duration : 0) +
        delta * (part === 'minutes' ? 60 : 1),
    )
    setMinutes(String(Math.floor(value / 60)))
    setSeconds(String(value % 60))
  }
  const updatePrompt = (id: string, patch: Partial<Prompt>) =>
    setPrompts((values) =>
      values.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (
      initial.type !== 'block' &&
      (inputNumber(minutes) < 0 || inputNumber(seconds) < 0)
    ) {
      setIssues([
        {
          path: 'durationSeconds',
          message: 'Minutes and seconds must be nonnegative.',
          severity: 'error',
        },
      ])
      return
    }
    let step: Step, block: Definition | undefined
    if (initial.type === 'block') {
      step = {
        id: initial.id,
        type: 'block',
        blockRef: initial.blockRef,
        repeatCount: inputNumber(repeats),
        ...(recovery
          ? {
              recoveryBetweenRepetitions:
                initial.recoveryBetweenRepetitions ?? newInterval('Recovery'),
            }
          : {}),
      }
      block = { ...definition!, name }
    } else {
      const tolerance = Object.fromEntries(
        Object.entries(tolerances)
          .filter(([, value]) => value.trim() !== '')
          .map(([key, value]) => [
            key,
            readNumberText(
              value,
              initial.tolerance?.[key as keyof typeof initial.tolerance],
              key === 'powerRatio' ? 100 : 1,
            ),
          ]),
      )
      step = {
        ...initial,
        id: initial.id,
        type,
        name: actualName,
        nameMode: manual ? 'manual' : 'auto',
        durationSeconds: duration,
        ...(description ? { description } : { description: undefined }),
      }
      if (type === 'freeRide') {
        delete step.ergMode
        delete step.power
        delete step.cadenceRpm
        delete step.prompts
        delete step.tolerance
        delete step.gradeProfile
      } else {
        const nextPower = readTarget(power, true),
          nextCadence = readTarget(cadence, false)
        if (nextPower) step.power = nextPower
        else delete step.power
        if (nextCadence) step.cadenceRpm = nextCadence
        else delete step.cadenceRpm
        if (prompts.length) step.prompts = prompts
        else delete step.prompts
        if (Object.keys(tolerance).length)
          step.tolerance = tolerance as Step['tolerance']
        else delete step.tolerance
      }
    }
    let candidate = adding
      ? {
          ...document,
          documentType: 'workout' as const,
          name: document.name || 'Draft',
          blockDefinitions: [],
          sequence: [step],
        }
      : replaceStep(document, step)
    if (block)
      candidate = {
        ...candidate,
        blockDefinitions: candidate.blockDefinitions.map((b) =>
          b.id === block!.id ? block! : b,
        ),
      }
    const all = validateDocument({
      ...candidate,
      name: candidate.name || 'Draft',
    })
    // Other unfinished draft items must not prevent a transactional edit of this item.
    const path = adding
      ? 'sequence[0]'
      : candidate.sequence.some((s) => s.id === step.id)
        ? `sequence[${candidate.sequence.findIndex((s) => s.id === step.id)}]`
        : candidate.sequence.find(
              (s) => s.recoveryBetweenRepetitions?.id === step.id,
            )
          ? `sequence[${candidate.sequence.findIndex((s) => s.recoveryBetweenRepetitions?.id === step.id)}].recoveryBetweenRepetitions`
          : `blockDefinitions[${candidate.blockDefinitions.findIndex((b) => b.intervals.some((s) => s.id === step.id))}].intervals[${candidate.blockDefinitions.find((b) => b.intervals.some((s) => s.id === step.id))?.intervals.findIndex((s) => s.id === step.id)}]`
    const relevant = all.filter(
      (i) =>
        i.path.startsWith(path) ||
        (block &&
          i.path ===
            `blockDefinitions[${candidate.blockDefinitions.findIndex((b) => b.id === block!.id)}].name`),
    )
    if (relevant.some((i) => i.severity === 'error')) {
      setIssues(relevant)
      return
    }
    onCommit(step, block)
  }
  return (
    <Dialog
      title={`${adding ? 'Add' : 'Edit'} ${initial.type === 'block' ? 'block' : 'interval'}`}
      size="panel"
      onClose={onCancel}
    >
      <form className="workout-studio interval-form" onSubmit={submit} noValidate>
        <label>
          Name
          <input
            value={actualName}
            maxLength={160}
            onChange={(e) => {
              setName(e.target.value)
              setManual(true)
            }}
          />
        </label>
        {initial.type === 'block' ? (
          <>
            <label>
              Repetitions
              <Stepper
                label="repetitions"
                onStep={(delta) =>
                  setRepeats(
                    String(Math.max(1, (Number(repeats) || 0) + delta)),
                  )
                }
              >
                <input
                  inputMode="numeric"
                  value={repeats}
                  onChange={(e) => setRepeats(e.target.value)}
                />
              </Stepper>
            </label>
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={recovery}
                onChange={(e) => setRecovery(e.target.checked)}
              />{' '}
              Add recovery between repetitions
            </label>
            <p className="studio-muted">
              Recovery appears only between repetitions. Edit its duration and
              targets from the recovery row after saving.
            </p>
            <p className="studio-muted">
              The name and child intervals belong to the shared definition.
              Repeats and recovery belong to this instance.
            </p>
          </>
        ) : (
          <>
            <label>
              Interval type
              <select
                value={type}
                onChange={(e) => {
                  const next = e.target.value as Step['type']
                  setType(next)
                  if (next === 'ramp' && power.mode !== 'none')
                    setPower(changeTargetMode(power, 'ramp', true))
                  if (next === 'steady' && power.mode === 'ramp')
                    setPower(changeTargetMode(power, 'fixed', true))
                }}
              >
                <option value="steady">Steady</option>
                <option value="ramp">Ramp</option>
                <option value="freeRide">Free ride</option>
              </select>
            </label>
            <fieldset className="studio-target">
              <legend>Duration</legend>
              <Stepper label={`duration ${part}`} onStep={stepDuration}>
                <div className="duration-pair">
                  <label>
                    Minutes
                    <input
                      inputMode="numeric"
                      value={minutes}
                      onFocus={() => setPart('minutes')}
                      onChange={(e) => setMinutes(e.target.value)}
                      aria-label="Duration minutes"
                    />
                  </label>
                  <span>:</span>
                  <label>
                    Seconds
                    <input
                      inputMode="numeric"
                      value={seconds}
                      onFocus={() => setPart('seconds')}
                      onChange={(e) => setSeconds(e.target.value)}
                      aria-label="Duration seconds"
                    />
                  </label>
                </div>
              </Stepper>
              <p className="studio-muted">
                Select minutes or seconds, then use −/+ or hold to adjust.
                Minimum one second.
              </p>
            </fieldset>
            {type === 'freeRide' ? (
              <p className="studio-muted">
                Free ride has no prescribed power, cadence or coaching messages.
              </p>
            ) : (
              <>
                <TargetFields
                  label="Power"
                  value={power}
                  onChange={setPower}
                  power
                  ftp={ftp}
                  rampAllowed={type === 'ramp'}
                />
                <TargetFields
                  label="Cadence"
                  value={cadence}
                  onChange={setCadence}
                  power={false}
                  ftp={ftp}
                />
                <section>
                  <h3>Coaching messages</h3>
                  {prompts.map((p, index) => (
                    <fieldset className="studio-target" key={p.id}>
                      <legend>Message {index + 1}</legend>
                      <label>
                        Text
                        <textarea
                          value={p.text}
                          maxLength={2000}
                          onChange={(e) =>
                            updatePrompt(p.id, { text: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        Timing
                        <select
                          value={p.anchor}
                          onChange={(e) =>
                            updatePrompt(p.id, {
                              anchor: e.target.value as Prompt['anchor'],
                            })
                          }
                        >
                          <option value="start">
                            Seconds after interval start
                          </option>
                          <option value="end">
                            Seconds before interval end
                          </option>
                        </select>
                      </label>
                      <label>
                        Offset seconds
                        <input
                          inputMode="decimal"
                          value={
                            Number.isFinite(p.offsetSeconds)
                              ? p.offsetSeconds
                              : ''
                          }
                          onChange={(e) =>
                            updatePrompt(p.id, {
                              offsetSeconds: inputNumber(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Display seconds
                        <input
                          inputMode="decimal"
                          value={
                            p.displayDurationSeconds === undefined
                              ? '10'
                              : Number.isFinite(p.displayDurationSeconds)
                                ? p.displayDurationSeconds
                                : ''
                          }
                          onChange={(e) =>
                            updatePrompt(p.id, {
                              displayDurationSeconds: inputNumber(
                                e.target.value,
                              ),
                            })
                          }
                        />
                      </label>
                      <label>
                        Countdown seconds (optional)
                        <input
                          inputMode="decimal"
                          value={
                            p.countdownDurationSeconds === undefined
                              ? ''
                              : Number.isFinite(p.countdownDurationSeconds)
                                ? p.countdownDurationSeconds
                                : ''
                          }
                          onChange={(e) =>
                            updatePrompt(p.id, {
                              countdownDurationSeconds: e.target.value.trim()
                                ? inputNumber(e.target.value)
                                : undefined,
                            })
                          }
                        />
                      </label>
                      <label className="studio-checkbox">
                        <input
                          type="checkbox"
                          checked={p.speak ?? false}
                          onChange={(e) =>
                            updatePrompt(p.id, { speak: e.target.checked })
                          }
                        />{' '}
                        Spoken instruction when enabled in training settings
                      </label>
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() =>
                          setPrompts((values) =>
                            values.filter((v) => v.id !== p.id),
                          )
                        }
                      >
                        Remove message
                      </Button>
                    </fieldset>
                  ))}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={prompts.length >= limits.authoredPrompts}
                    onClick={() =>
                      setPrompts((values) => [
                        ...values,
                        {
                          id: newId(),
                          anchor: 'start',
                          offsetSeconds: 0,
                          text: '',
                          displayDurationSeconds: 10,
                        },
                      ])
                    }
                  >
                    <Icon icon={Plus} />
                    Add message
                  </Button>
                </section>
              </>
            )}
            <details>
              <summary>
                Advanced properties
                <Icon icon={ChevronDown} className="expand-icon" />
              </summary>
              <label>
                Description
                <textarea
                  value={description}
                  maxLength={8000}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              {type !== 'freeRide' && (
                <>
                  <p className="studio-muted">
                    Optional feedback tolerances override workout/user defaults.
                    Explicit target ranges use their full range.
                  </p>
                  {(['powerWatts', 'powerRatio', 'cadenceRpm'] as const).map(
                    (key) => (
                      <label key={key}>
                        {key === 'powerWatts'
                          ? 'Power tolerance (W)'
                          : key === 'powerRatio'
                            ? 'Power tolerance (%)'
                            : 'Cadence tolerance (RPM)'}
                        <input
                          inputMode="decimal"
                          value={tolerances[key]}
                          onChange={(e) =>
                            setTolerances((values) => ({
                              ...values,
                              [key]: e.target.value,
                            }))
                          }
                        />
                      </label>
                    ),
                  )}
                </>
              )}
            </details>
          </>
        )}
        <Issues issues={issues} />
        <div className="button-row interval-actions">
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" type="submit">
            Save {initial.type === 'block' ? 'block' : 'interval'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
