import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import {
  formatDuration,
  formatTarget,
  type Step,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import {
  activePlanKey,
  fetchActivePlan,
  fetchPlanDetail,
  planDetailKey,
  type PlanDetailWeek,
} from '../../api/calendar'
import { setDocumentTitleOverride } from '../../components/InstanceTitle'
import {
  calendarToday,
  displayDate,
  isCalendarMonday,
} from '../calendar/calendarDates'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { resolveTheme } from '../../app/theme/themes'
import { MiniProfile } from '../workouts/WorkoutProfile'
import { formatIntervalPower } from '../workouts/intervalDisplay'
import { workoutFocusLabel } from '../workouts/workoutFocus'
import {
  difficultyLabels,
  formatMinutes,
  phaseLabel,
  planLicenseUrl,
  planWeeks,
} from './planCatalog'
import {
  distinctPlanWorkouts,
  intervalRows,
  printDateRange,
  printWeekStart,
  restDayNames,
  usedWeekdays,
  weekNotes,
} from './planPrint'
import { scheduleName } from '../calendar/scheduleName'
import { Button, ButtonLink } from '../../components/Button'
import './planPrint.css'

const longDate = {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
} as const

export function PlanPrintPage() {
  const { id = '', version = '' } = useParams()
  const revision = Number(version)
  const validVersion = Number.isInteger(revision) && revision > 0
  const { profile } = useProfile()
  const owner = useSession().session!.id
  const today = calendarToday(profile.values.timeZone)
  const detail = useQuery({
    queryKey: planDetailKey(id, revision),
    queryFn: ({ signal }) => fetchPlanDetail(id, revision, signal),
    enabled: validVersion,
    networkMode: 'always',
  })
  const active = useQuery({
    queryKey: activePlanKey(owner, today),
    queryFn: ({ signal }) => fetchActivePlan(today, signal),
  })
  const plan = detail.data
  const following =
    active.data?.hubPlanId === plan?.id &&
    active.data?.hubPlanVersion === plan?.version
  const [startDate, setStartDate] = useState('')
  const [dateTouched, setDateTouched] = useState(false)
  const [includeDetails, setIncludeDetails] = useState(true)
  const [showWatts, setShowWatts] = useState(profile.values.ftpWatts !== null)
  const ftp = profile.values.ftpWatts

  useEffect(() => {
    if (!plan) return
    setDocumentTitleOverride(plan.name)
    return () => {
      setDocumentTitleOverride(null)
    }
  }, [plan?.name])

  const lightTheme = resolveTheme({
    family: profile.values.themeFamily,
    appearance: 'light',
  })
  const themeStyle = Object.fromEntries(
    Object.entries(lightTheme.tokens).map(([name, value]) => [
      `--cg-${name}`,
      value,
    ]),
  ) as CSSProperties
  const days = plan ? usedWeekdays(plan) : []
  const restDays = restDayNames(days)
  const workouts = useMemo(
    () => (plan ? distinctPlanWorkouts(plan) : []),
    [plan],
  )
  const effectiveStartDate =
    !dateTouched && following && active.data ? active.data.startDate : startDate
  const dateRange = printDateRange(
    effectiveStartDate,
    plan?.summary.weekCount ?? 0,
  )
  const wattsAvailable = ftp !== null && ftp > 0
  const errorMessage = !validVersion
    ? 'This plan version is not available.'
    : detail.error?.message

  return (
    <main className="plan-print" style={themeStyle}>
      <style>{'@page { margin: 14mm; }'}</style>
      <div className="plan-print__toolbar" aria-label="Print options">
        {plan && (
          <>
            <Button
              type="button"
              variant="primary"
              onClick={() => window.print()}
            >
              Print / Save as PDF
            </Button>
            <ButtonLink
              variant="secondary"
              to={`/plans/${encodeURIComponent(id)}/${revision}`}
            >
              Back to plan
            </ButtonLink>
            <label>
              <input
                type="checkbox"
                checked={includeDetails}
                onChange={(event) => setIncludeDetails(event.target.checked)}
              />{' '}
              Include workout details
            </label>
            {wattsAvailable && (
              <label>
                <input
                  type="checkbox"
                  checked={showWatts}
                  onChange={(event) => setShowWatts(event.target.checked)}
                />{' '}
                Show my watts
              </label>
            )}
            <label>
              Start date{' '}
              <input
                type="date"
                value={effectiveStartDate}
                aria-invalid={Boolean(
                  effectiveStartDate && !isCalendarMonday(effectiveStartDate),
                )}
                onChange={(event) => {
                  setDateTouched(true)
                  setStartDate(event.target.value)
                }}
              />
            </label>
            {effectiveStartDate && !isCalendarMonday(effectiveStartDate) && (
              <span className="plan-print__invalid" role="alert">
                Choose a Monday to start the plan.
              </span>
            )}
          </>
        )}
      </div>
      {detail.isPending && validVersion && (
        <p role="status">Loading the plan…</p>
      )}
      {errorMessage && (
        <section className="plan-print__message" role="alert">
          <p>{errorMessage}</p>
          <ButtonLink variant="secondary" to="/plans">
            Back to plans
          </ButtonLink>
        </section>
      )}
      {plan && (
        <article className="plan-print__document">
          <header className="plan-print__heading">
            <h1>{plan.name}</h1>
            <p>
              By {plan.author} ·{' '}
              <a href={planLicenseUrl} target="_blank" rel="noreferrer">
                CC BY-SA 4.0
              </a>
            </p>
            <dl className="plan-print__stats">
              <div>
                <dt>Length</dt>
                <dd>{planWeeks(plan.summary.weekCount)}</dd>
              </div>
              <div>
                <dt>Sessions</dt>
                <dd>
                  {plan.summary.averageSessionsPerWeek.toLocaleString(
                    undefined,
                    { maximumFractionDigits: 1 },
                  )}{' '}
                  per week
                </dd>
              </div>
              <div>
                <dt>Average time</dt>
                <dd>
                  {formatMinutes(plan.summary.averageWeeklyDurationSeconds)} per
                  week
                </dd>
              </div>
              <div>
                <dt>Average TSS</dt>
                <dd>
                  {plan.summary.averageWeeklyTss === null
                    ? '–'
                    : `${plan.summary.tssComplete ? '' : '≈ '}${Math.round(plan.summary.averageWeeklyTss)} per week`}
                </dd>
              </div>
            </dl>
            {!plan.summary.tssComplete &&
              plan.summary.averageWeeklyTss !== null && (
                <p>
                  ≈ Some workouts have no TSS estimate, so TSS totals are
                  partial.
                </p>
              )}
            {dateRange && (
              <p>
                Plan dates: {displayDate(dateRange.start, longDate)} –{' '}
                {displayDate(dateRange.end, longDate)}.
              </p>
            )}
            {showWatts && wattsAvailable && (
              <p>Watts are based on an FTP of {ftp} W.</p>
            )}
            {!plan.isCurrent && (
              <p className="plan-print__notice">
                This is an earlier version of the plan. A newer version is
                available on the Plans page.
              </p>
            )}
            {plan.description && (
              <p className="plan-print__description">{plan.description}</p>
            )}
            {dateRange && (
              <p>
                Dates follow the original plan. Changes you make in the calendar
                are not included.
              </p>
            )}
            {restDays.length > 0 && <p>Rest days: {restDays.join(', ')}</p>}
          </header>
          <section
            className="plan-print__schedule"
            aria-labelledby="plan-print-schedule"
          >
            <h2 id="plan-print-schedule">Schedule</h2>
            {plan.blocks.map((block, blockIndex) => {
              const first = block.weeks[0]?.number,
                last = block.weeks.at(-1)?.number
              const title = `${block.name ?? phaseLabel(block.phase)} · ${phaseLabel(block.phase)}${first ? ` · ${first === last ? `week ${first}` : `weeks ${first}–${last}`}` : ''}`
              return (
                <table key={blockIndex} className="plan-print__table">
                  <thead>
                    <tr>
                      <th colSpan={days.length + 2}>{title}</th>
                    </tr>
                    <tr>
                      <th>Week</th>
                      {days.map((day) => (
                        <th key={day}>
                          {
                            ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][
                              day - 1
                            ]
                          }
                        </th>
                      ))}
                      <th>Total</th>
                    </tr>
                  </thead>
                  {block.weeks.map((week) => (
                    <WeekRows
                      key={week.number}
                      week={week}
                      days={days}
                      startDate={effectiveStartDate}
                    />
                  ))}
                </table>
              )
            })}
          </section>
          {includeDetails && (
            <section
              className="plan-print__workouts"
              aria-labelledby="plan-print-workouts"
            >
              <h2 id="plan-print-workouts">Workout details</h2>
              {workouts.map((workout) => (
                <WorkoutDetails
                  key={`${workout.id}-${workout.version}`}
                  workout={workout}
                  showWatts={showWatts}
                  ftp={ftp}
                />
              ))}
            </section>
          )}
          <footer className="plan-print__footer">
            <p>Plan by {plan.author}, licensed under CC BY-SA 4.0</p>
            <p>{planLicenseUrl}</p>
            <p>Created with CoreGrind</p>
          </footer>
        </article>
      )}
    </main>
  )
}

function WeekRows({
  week,
  days,
  startDate,
}: {
  week: PlanDetailWeek
  days: number[]
  startDate: string
}) {
  const notes = weekNotes(week)
  const weekStart = printWeekStart(startDate, week.number)
  return (
    <tbody>
      <tr className="plan-print__week">
        <th scope="row">
          Week {week.number}
          {week.focus && <small>{workoutFocusLabel(week.focus)}</small>}
          {weekStart && <small>{displayDate(weekStart, longDate)}</small>}
        </th>
        {days.map((day) => {
          const sessions = week.sessions.filter(
            (session) => session.dayOfWeek === day,
          )
          return (
            <td key={day}>
              {sessions.length
                ? sessions.map((session) => (
                    <div
                      className="plan-print__session"
                      key={session.sessionId}
                    >
                      <strong>{scheduleName(session.workout.name)}</strong>
                      <span>
                        {formatMinutes(session.workout.durationSeconds)}
                      </span>
                    </div>
                  ))
                : week.sessions.length === 0
                  ? day === days[0]
                    ? 'Rest week'
                    : ''
                  : '–'}
            </td>
          )
        })}
        <td>
          {formatMinutes(week.totals.durationSeconds)}
          <br />
          {week.totals.tss === null
            ? '–'
            : `${week.totals.tssComplete ? '' : '≈ '}${Math.round(week.totals.tss)} TSS`}
        </td>
      </tr>
      {notes.length > 0 && (
        <tr className="plan-print__notes">
          <td colSpan={days.length + 2}>{notes.join(' · ')}</td>
        </tr>
      )}
    </tbody>
  )
}

function WorkoutDetails({
  workout,
  showWatts,
  ftp,
}: {
  workout: ReturnType<typeof distinctPlanWorkouts>[number]
  showWatts: boolean
  ftp: number | null
}) {
  const document = workout.profile
  return (
    <article className="plan-print__workout">
      <div className="plan-print__workout-summary">
        <h3>{document?.name ?? workout.name}</h3>
        <p>
          Used in {workout.weeks.length === 1 ? 'week' : 'weeks'}{' '}
          {weekList(workout.weeks)}
        </p>
        <dl className="plan-print__workout-stats">
          {workout.focus && (
            <div>
              <dt>Focus</dt>
              <dd>{workoutFocusLabel(workout.focus)}</dd>
            </div>
          )}
          {workout.difficulty && (
            <div>
              <dt>Difficulty</dt>
              <dd>
                {difficultyLabels[workout.difficulty] ?? workout.difficulty}
              </dd>
            </div>
          )}
          <div>
            <dt>Duration</dt>
            <dd>{formatMinutes(workout.durationSeconds)}</dd>
          </div>
          <div>
            <dt>IF</dt>
            <dd>{workout.intensityFactor?.toFixed(2) ?? '–'}</dd>
          </div>
          <div>
            <dt>TSS</dt>
            <dd>
              {workout.estimatedTss === null
                ? '–'
                : Math.round(workout.estimatedTss)}
            </dd>
          </div>
        </dl>
        {document ? (
          <>
            {document.description && (
              <p className="plan-print__description">{document.description}</p>
            )}
            <MiniProfile
              document={document}
              ftp={showWatts ? ftp : null}
              width={760}
              height={180}
              className="plan-print__profile"
              stretch
            />
          </>
        ) : (
          <p>Workout details are not available.</p>
        )}
      </div>
      {document && (
        <IntervalTable document={document} showWatts={showWatts} ftp={ftp} />
      )}
    </article>
  )
}

function IntervalTable({
  document,
  showWatts,
  ftp,
}: {
  document: WorkoutDocument
  showWatts: boolean
  ftp: number | null
}) {
  const rows = intervalRows(document)
  return (
    <table className="plan-print__intervals">
      <thead>
        <tr>
          <th>Interval</th>
          <th>Duration</th>
          <th>Power</th>
          <th>Cadence</th>
          <th>Mode</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) =>
          row.kind === 'block' ? (
            <Fragment key={`block-${index}`}>
              <tr key={`block-${index}`} className="plan-print__block">
                <th colSpan={5}>
                  {row.repeatCount} × {row.name}
                </th>
              </tr>
              {row.steps.map((step) => (
                <IntervalStep
                  key={`${index}-${step.id}`}
                  step={step}
                  showWatts={showWatts}
                  ftp={ftp}
                />
              ))}
              {row.recovery && (
                <IntervalStep
                  key={`${index}-recovery`}
                  step={row.recovery}
                  showWatts={showWatts}
                  ftp={ftp}
                />
              )}
            </Fragment>
          ) : (
            <IntervalStep
              key={row.step.id}
              step={row.step}
              showWatts={showWatts}
              ftp={ftp}
            />
          ),
        )}
      </tbody>
    </table>
  )
}

function IntervalStep({
  step,
  showWatts,
  ftp,
}: {
  step: Step
  showWatts: boolean
  ftp: number | null
}) {
  return (
    <tr>
      <th scope="row">
        {step.name ?? (step.type === 'freeRide' ? 'Free ride' : step.type)}
      </th>
      <td>{formatDuration(step.durationSeconds)}</td>
      <td>
        {step.power
          ? formatIntervalPower(step.power, showWatts ? ftp : null)
          : step.type === 'freeRide'
            ? 'Free ride'
            : '–'}
      </td>
      <td>{step.cadenceRpm ? formatTarget(step.cadenceRpm) : '–'}</td>
      <td>{step.ergMode === 'off' ? 'ERG off' : '–'}</td>
    </tr>
  )
}

function weekList(weeks: number[]) {
  if (weeks.length === 1) return String(weeks[0])
  if (weeks.length === 2) return `${weeks[0]} and ${weeks[1]}`
  return `${weeks.slice(0, -1).join(', ')} and ${weeks.at(-1)}`
}
