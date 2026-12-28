import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  compileWorkout,
  convertTarget,
  estimatePlan,
  formatDuration,
  formatTarget,
  promptEvents,
  targetAt,
  validateDocument,
  type Compilation,
  type Step,
  type Target,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { formatIntervalPower } from './intervalDisplay'
import { profileScale } from './profileScale'

function intervalValues(step: Step, ftp: number | null) {
  const values = [`Duration ${formatDuration(step.durationSeconds)}`]
  if (step.power) {
    values.push(`Target ${formatIntervalPower(step.power, ftp)}`)
  } else {
    values.push(step.type === 'freeRide' ? 'Free ride' : 'No power target')
  }
  if (step.cadenceRpm) values.push(`Cadence ${formatTarget(step.cadenceRpm)}`)
  if (step.gradeProfile)
    values.push(
      'Grade ' +
        step.gradeProfile.points.map((point) => point.percent + '%').join(' → '),
    )
  return values.join(' · ')
}

export function usePlan(document: WorkoutDocument) {
  return useMemo(() => {
    const preview = document.name.trim()
      ? document
      : { ...document, name: 'Draft preview' }
    return validateDocument(preview).some((i) => i.severity === 'error')
      ? null
      : compileWorkout(preview)
  }, [document])
}
function zone(target: Target | undefined, ftp: number | null) {
  const ratio = target
    ? convertTarget(targetAt(target, 0), target.unit, 'ftp', ftp)
    : null
  if (ratio === null) return 'var(--cg-telemetry-target-power)'
  const index = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5].findIndex((x) => ratio <= x)
  return `var(--cg-zone-${index < 0 ? 7 : index + 1})`
}

// Round the two upper corners of a steady or ramp segment inside its bounds.
// The baseline stays square, and zero-height targets stay at zero.
function segmentPath(
  left: number,
  width: number,
  topLeft: number,
  topRight: number,
  baseline: number,
  radius: number,
) {
  const right = left + width
  const inset = Math.min(radius, width / 3)
  const slope = width > 0 ? (topRight - topLeft) / width : 0
  const leftRadius = Math.min(inset, Math.max(0, baseline - topLeft) / 2)
  const rightRadius = Math.min(inset, Math.max(0, baseline - topRight) / 2)
  return `M${left} ${baseline} V${topLeft + leftRadius} Q${left} ${topLeft} ${left + leftRadius} ${topLeft + slope * leftRadius} L${right - rightRadius} ${topRight - slope * rightRadius} Q${right} ${topRight} ${right} ${topRight + rightRadius} V${baseline}Z`
}
export function WorkoutStats({
  document,
  ftp,
}: {
  document: WorkoutDocument
  ftp: number | null
}) {
  const plan = usePlan(document),
    estimates = useMemo(() => estimatePlan(plan, ftp), [plan, ftp])
  const values = [
    formatDuration(plan?.durationSeconds),
    estimates.trainingStressScore === null
      ? '–'
      : Math.round(estimates.trainingStressScore),
    estimates.intensityFactor?.toFixed(2) ?? '–',
    estimates.workJoules === null
      ? '–'
      : `${Math.round(estimates.workJoules / 1000)} kJ`,
  ]
  return (
    <dl className="workout-stats">
      {['Duration', 'Est. TSS', 'Est. IF', 'Est. work'].map((name, i) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{values[i]}</dd>
        </div>
      ))}
    </dl>
  )
}
export function MiniProfile({
  document,
  ftp,
  width = 120,
  height = 40,
  className = 'mini-profile',
  stretch = false,
}: {
  document: WorkoutDocument
  ftp: number | null
  /** Drawing size in SVG units; a wider box keeps bars low and readable when stretched across a card. */
  width?: number
  height?: number
  className?: string
  /** Fill the element's box exactly instead of keeping the drawing's proportions. */
  stretch?: boolean
}) {
  const plan = usePlan(document)
  if (!plan || plan.occurrences.length > 2000)
    return <span className="mini-profile studio-muted">Profile in details</span>
  const values = plan.occurrences.map((o) =>
    [targetAt(o.interval.power, 0), targetAt(o.interval.power, 1)].map((v) =>
      convertTarget(v, o.interval.power?.unit, 'ftp', ftp),
    ),
  )
  const max = Math.max(
    1.5,
    ...values.flat().filter((v): v is number => v !== null),
  )
  return (
    <svg className={className} viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={stretch ? 'none' : undefined} aria-hidden="true">
      {plan.occurrences.map((o, i) => {
        const x = (o.offsetSeconds / plan.durationSeconds) * width,
          w = (o.interval.durationSeconds! / plan.durationSeconds) * width,
          gap = Math.min(2.5, w * 0.15),
          segmentX = x + gap / 2,
          segmentWidth = Math.max(0, w - gap),
          color = zone(o.interval.power, ftp),
          [a, b] = values[i]
        return a === null || b === null ? (
          <rect
            key={o.key}
            x={segmentX}
            y={height * 0.3}
            width={segmentWidth}
            height={height * 0.55}
            rx={2.5}
            fill="var(--cg-text-muted)"
            opacity=".3"
          />
        ) : (
          <path
            key={o.key}
            d={segmentPath(
              segmentX,
              segmentWidth,
              height - 1 - (a / max) * (height - 6),
              height - 1 - (b / max) * (height - 6),
              height - 1,
              2,
            )}
            fill={color}
          />
        )
      })}
    </svg>
  )
}

export function WorkoutProfile({
  document,
  ftp,
  selectedId,
  onSelect,
  selectedOccurrenceKey,
  onSelectOccurrence,
  compact = false,
}: {
  document: WorkoutDocument
  ftp: number | null
  selectedId?: string
  onSelect?: (id: string) => void
  selectedOccurrenceKey?: string
  onSelectOccurrence?: (key: string) => void
  compact?: boolean
}) {
  const plan = usePlan(document)
  const [unit, setUnit] = useState<'ftp' | 'watts'>('ftp'),
    [combined, setCombined] = useState(false),
    [zoom, setZoom] = useState(1),
    [collapsed, setCollapsed] = useState(
      () => !compact && window.matchMedia('(max-width: 640px)').matches,
    )
  const [width, setWidth] = useState(800),
    container = useRef<HTMLDivElement>(null)
  const hasPlan = plan !== null
  useEffect(() => {
    if (!container.current) return
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(240, entries[0].contentRect.width)),
    )
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [hasPlan])
  const wattsOnly =
    ftp === null &&
    plan?.occurrences.every((o) => o.interval.power?.unit !== 'ftp')
  const resolvedUnit = wattsOnly ? 'watts' : unit
  const hasCadence =
    plan?.occurrences.some((o) => o.interval.cadenceRpm) ?? false
  const canCombine =
    hasCadence && (plan?.occurrences.some((o) => o.interval.power) ?? false)
  return (
    <section
      className={`workout-profile${compact ? '' : ' workout-profile--sticky'}`}
      aria-label="Planned workout profile"
    >
      <div className="studio-heading">
        <h2>Workout profile</h2>
        <div className="studio-actions">
          {canCombine && (
            <button
              onClick={() => setCombined((v) => !v)}
              aria-pressed={combined}
            >
              {combined ? 'Combined' : 'Separate'}
            </button>
          )}
          <div
            className="profile-button-group"
            role="group"
            aria-label="Power units"
          >
            <button
              type="button"
              aria-label="Watts"
              aria-pressed={resolvedUnit === 'watts'}
              onClick={() => setUnit('watts')}
            >
              W
            </button>
            <button
              type="button"
              aria-pressed={resolvedUnit === 'ftp'}
              disabled={wattsOnly}
              onClick={() => setUnit('ftp')}
            >
              % FTP
            </button>
          </div>
          <div
            className="profile-button-group"
            role="group"
            aria-label="Profile zoom"
          >
            <button
              type="button"
              onClick={() => setZoom((v) => Math.max(1, v / 1.5))}
              disabled={zoom === 1}
              aria-label="Zoom out profile"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => setZoom((v) => Math.min(16, v * 1.5))}
              disabled={zoom === 16}
              aria-label="Zoom in profile"
            >
              +
            </button>
            <button
              type="button"
              aria-label="Fit workout"
              title="Fit workout"
              onClick={() => {
                setZoom(1)
                container.current?.scrollTo({ left: 0 })
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path
                  d="M2 5V3a1 1 0 0 1 1-1h2m6 0h2a1 1 0 0 1 1 1v2m0 6v2a1 1 0 0 1-1 1h-2m-6 0H3a1 1 0 0 1-1-1v-2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
          {!compact && (
            <button
              onClick={() => setCollapsed((v) => !v)}
              aria-expanded={!collapsed}
            >
              {collapsed ? 'Expand' : 'Collapse'}
            </button>
          )}
        </div>
      </div>
      {plan ? (
        <ProfilePlot
          plan={plan}
          scrollerRef={container}
          collapsed={collapsed}
          width={width * zoom}
          ftp={ftp}
          unit={resolvedUnit}
          hasCadence={hasCadence}
          combined={canCombine && combined}
          selectedId={selectedId}
          onSelect={onSelect}
          selectedOccurrenceKey={selectedOccurrenceKey}
          onSelectOccurrence={onSelectOccurrence}
        />
      ) : (
        <p className="studio-muted" hidden={collapsed}>
          Add valid intervals and a workout name to preview the profile.
        </p>
      )}
      {!collapsed && (
        <p className="profile-legend">
          <span>Power · {resolvedUnit === 'ftp' ? '% FTP' : 'watts'}</span>
          <span>Cadence · RPM</span>
          <span>Messages below time axis</span>
          {onSelectOccurrence ? (
            <span>Select an interval to see its structure.</span>
          ) : onSelect ? (
            <span>Select intervals here or in the list to edit.</span>
          ) : null}
        </p>
      )}
    </section>
  )
}
function ProfilePlot({
  plan,
  scrollerRef,
  collapsed,
  width,
  ftp,
  unit,
  hasCadence,
  combined,
  selectedId,
  onSelect,
  selectedOccurrenceKey,
  onSelectOccurrence,
}: {
  plan: Compilation
  scrollerRef: RefObject<HTMLDivElement | null>
  collapsed: boolean
  width: number
  ftp: number | null
  unit: 'ftp' | 'watts'
  hasCadence: boolean
  combined: boolean
  selectedId?: string
  onSelect?: (id: string) => void
  selectedOccurrenceKey?: string
  onSelectOccurrence?: (key: string) => void
}) {
  const [hoveredKey, setHoveredKey] = useState<string>()
  const [focusedKey, setFocusedKey] = useState<string>()
  const interactive = !!(onSelect || onSelectOccurrence)
  const values = useMemo(
    () =>
      interactive
        ? plan.occurrences.map((o) => intervalValues(o.interval, ftp))
        : [],
    [plan, ftp, interactive],
  )
  const inspectedIndex = plan.occurrences.findIndex(
    (o) => o.key === (selectedOccurrenceKey ?? hoveredKey ?? focusedKey),
  )
  const separate = hasCadence && !combined
  const powers = plan.occurrences.map((o) =>
    [0, 1].map((f) =>
      convertTarget(
        targetAt(o.interval.power, f),
        o.interval.power?.unit,
        unit,
        ftp,
      ),
    ),
  )
  const maximum = profileScale(
    [
      ...powers.flat(),
      ...plan.occurrences.map((o) =>
        convertTarget(
          o.interval.power?.maximum ?? null,
          o.interval.power?.unit,
          unit,
          ftp,
        ),
      ),
    ],
    unit,
  )
  const cadenceMax = Math.max(
    120,
    ...plan.occurrences.flatMap((o) =>
      o.interval.cadenceRpm
        ? [
            targetAt(o.interval.cadenceRpm, 0) ?? 0,
            targetAt(o.interval.cadenceRpm, 1) ?? 0,
            o.interval.cadenceRpm.maximum ?? 0,
          ]
        : [],
    ),
  )
  const right = hasCadence && combined ? 48 : 16,
    left = 48,
    axis = separate ? 285 : 210,
    height = axis + 45
  const x = (seconds: number) =>
      left + (seconds / plan.durationSeconds) * (width - left - right),
    y = (v: number) => 180 - (v / maximum) * 140
  const cy = (v: number) =>
    separate ? 265 - (v / cadenceMax) * 55 : 180 - (v / cadenceMax) * 140
  let unresolved = false
  const prompts = promptEvents(plan)
  const chart = (
    <div
      ref={scrollerRef}
      className="profile-scroller"
      tabIndex={0}
      aria-label="Workout profile; scroll horizontally when zoomed"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role={interactive ? 'group' : 'img'}
        aria-label={`Planned power and cadence for ${formatDuration(plan.durationSeconds)}`}
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line
              x1={left}
              x2={width - right}
              y1={y(maximum * f)}
              y2={y(maximum * f)}
              className="profile-grid"
            />
            <text x={left - 7} y={y(maximum * f) + 4} textAnchor="end">
              {unit === 'ftp'
                ? `${Math.round(maximum * f * 100)}%`
                : Math.round(maximum * f)}
            </text>
          </g>
        ))}
        {hasCadence &&
          [0, 0.5, 1].map((f) => (
            <text
              className="profile-cadence-label"
              key={f}
              x={combined ? width - right + 7 : left - 7}
              y={cy(cadenceMax * f) + 4}
              textAnchor={combined ? 'start' : 'end'}
            >
              {Math.round(cadenceMax * f)}
            </text>
          ))}
        {plan.occurrences.map((o, i) => {
          const s = o.interval,
            l = x(o.offsetSeconds),
            r = x(o.offsetSeconds + s.durationSeconds!),
            gap = Math.min(3.5, (r - l) * 0.15),
            segmentX = l + gap / 2,
            segmentWidth = Math.max(0, r - l - gap),
            color = zone(s.power, ftp),
            [a, b] = powers[i]
          const selected = onSelectOccurrence
            ? selectedOccurrenceKey === o.key
            : selectedId !== undefined &&
              (selectedId === s.id || selectedId === o.instanceId)
          const select = () =>
            onSelectOccurrence ? onSelectOccurrence(o.key) : onSelect?.(s.id)
          const min = convertTarget(
              s.power?.minimum ?? null,
              s.power?.unit,
              unit,
              ftp,
            ),
            max = convertTarget(
              s.power?.maximum ?? null,
              s.power?.unit,
              unit,
              ftp,
            )
          const ca = targetAt(s.cadenceRpm, 0),
            cb = targetAt(s.cadenceRpm, 1)
          if (s.power && (a === null || b === null)) unresolved = true
          return (
            <g
              key={o.key}
              className={interactive ? 'profile-interval' : undefined}
              data-workout-interval={onSelectOccurrence ? '' : undefined}
              role={interactive ? 'button' : undefined}
              tabIndex={interactive ? 0 : undefined}
              aria-pressed={interactive ? selected : undefined}
              aria-label={
                interactive
                  ? `${s.name}, starts at ${formatDuration(o.offsetSeconds)} · ${values[i]}`
                  : undefined
              }
              onClick={select}
              onPointerEnter={
                interactive && !selectedOccurrenceKey
                  ? (event) => {
                      if (event.pointerType !== 'touch') setHoveredKey(o.key)
                    }
                  : undefined
              }
              onFocus={interactive ? () => setFocusedKey(o.key) : undefined}
              onBlur={interactive ? () => setFocusedKey(undefined) : undefined}
              onKeyDown={(event) => {
                if (
                  interactive &&
                  (event.key === 'Enter' || event.key === ' ')
                ) {
                  event.preventDefault()
                  select()
                }
              }}
            >
              {interactive && (
                <rect
                  x={l}
                  y={25}
                  width={r - l}
                  height={axis - 40}
                  fill="transparent"
                />
              )}
              {a === null || b === null ? (
                <rect
                  x={segmentX}
                  y={75}
                  width={segmentWidth}
                  height={65}
                  rx={4}
                  className="profile-power-shape profile-unavailable"
                />
              ) : min !== null && max !== null ? (
                <rect
                  x={segmentX}
                  y={y(max)}
                  width={segmentWidth}
                  height={Math.max(1, y(min) - y(max))}
                  rx={4}
                  className="profile-power-shape"
                  fill={color}
                  fillOpacity=".6"
                />
              ) : (
                <path
                  d={segmentPath(segmentX, segmentWidth, y(a), y(b), 180, 4)}
                  className="profile-power-shape"
                  fill={color}
                  fillOpacity=".8"
                />
              )}
              {ca !== null && cb !== null && (
                <path
                  d={`M${segmentX} ${cy(ca)} L${segmentX + segmentWidth} ${cy(cb)}`}
                  className="profile-cadence"
                />
              )}
              {s.cadenceRpm?.minimum !== undefined &&
                s.cadenceRpm.maximum !== undefined && (
                  <rect
                    x={segmentX}
                    y={cy(s.cadenceRpm.maximum)}
                    width={segmentWidth}
                    height={Math.max(
                      1,
                      cy(s.cadenceRpm.minimum) - cy(s.cadenceRpm.maximum),
                    )}
                    rx={3}
                    className="profile-cadence-band"
                  />
                )}
              {o.instanceId && (
                <rect
                  x={segmentX}
                  y={27}
                  width={segmentWidth}
                  height={157}
                  rx={4}
                  className="profile-repeat"
                />
              )}
              {selected && (
                <rect
                  x={segmentX}
                  y={25}
                  width={segmentWidth}
                  height={axis - 40}
                  rx={4}
                  className="profile-selection"
                />
              )}
              {o.instanceId && !o.isRecovery && r - l > 60 && (
                <text x={(l + r) / 2} y={20} textAnchor="middle">
                  {o.repetitionIndex + 1} · {s.name}
                </text>
              )}
            </g>
          )
        })}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text
            x={x(plan.durationSeconds * f)}
            y={axis}
            key={f}
            textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}
          >
            {formatDuration(Math.round(plan.durationSeconds * f))}
          </text>
        ))}
        <line
          x1={left}
          x2={width - right}
          y1={axis + 22}
          y2={axis + 22}
          className="profile-grid"
        />
        {prompts.map((p) => (
          <g
            key={p.key}
            onClick={() =>
              onSelectOccurrence
                ? !selectedOccurrenceKey && onSelectOccurrence(p.occurrenceKey)
                : onSelect?.(
                    plan.occurrences.find((o) => o.key === p.occurrenceKey)!
                      .intervalId,
                  )
            }
          >
            <circle
              cx={x(p.offsetSeconds)}
              cy={axis + 22}
              r={4}
              className="profile-message"
            />
            <title>{p.prompt.text}</title>
          </g>
        ))}
      </svg>
    </div>
  )
  return (
    <div
      hidden={collapsed}
      data-interval-selected={selectedOccurrenceKey !== undefined}
      onPointerLeave={() => setHoveredKey(undefined)}
      onClick={() => setHoveredKey(undefined)}
    >
      {chart}
      {interactive && (
        <p className="profile-interval-readout">
          {inspectedIndex < 0 ? (
            <span className="studio-muted">
              Hover over, focus, or select an interval to see its targets.
            </span>
          ) : (
            <>
              <strong>{plan.occurrences[inspectedIndex].interval.name}</strong>
              {' · '}
              {values[inspectedIndex]}
            </>
          )}
        </p>
      )}
      {unresolved && (
        <p className="studio-muted">
          Some power targets cannot be converted without FTP. Their values
          remain available in the interval list.
        </p>
      )}
    </div>
  )
}
