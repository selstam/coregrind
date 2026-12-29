import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { WorkoutDocument } from '@coregrind/workout-core'
import { PageHeader } from '../../components/PageHeader'
import {
  activePlanKey, calendarKey, fetchActivePlan, fetchPlanDetail, planDetailKey, startPlan, type ActivePlan,
  type PlanDetail, type PlanDetailSession, type PlanDetailWeek,
} from '../../api/calendar'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { Dialog } from '../../components/Dialog'
import { addCalendarDays, calendarToday, displayDate, isCalendarMonday } from '../calendar/calendarDates'
import { MiniProfile } from '../workouts/WorkoutProfile'
import { workoutFocusLabel } from '../workouts/workoutFocus'
import {
  difficultyLabels, formatMinutes, nextPlanMonday, phaseLabel, planLicenseUrl, planWeeks, weekdayNames, weekdayShort,
} from './planCatalog'
import './plans.css'
import { scheduleName } from '../calendar/scheduleName'
import { hubWorkoutPath } from '../calendar/workoutLink'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { ChevronDown, Clock, Play, Sofa } from 'lucide-react'
import { Icon } from '../../components/Icon'

export function PlanDetailPage() {
  const { id = '', version = '' } = useParams()
  const revision = Number(version)
  const validVersion = Number.isInteger(revision) && revision > 0
  const owner = useSession().session!.id
  const { profile } = useProfile()
  const today = calendarToday(profile.values.timeZone)
  const [starting, setStarting] = useState(false)
  const detail = useQuery({
    queryKey: planDetailKey(id, revision),
    queryFn: ({ signal }) => fetchPlanDetail(id, revision, signal),
    enabled: validVersion,
  })
  const active = useQuery({ queryKey: activePlanKey(owner, today), queryFn: ({ signal }) => fetchActivePlan(today, signal) })
  const plan = detail.data

  return (
    <section className="page plans-page plan-detail" aria-labelledby="plan-title">
      <PageHeader title={plan?.name ?? 'Training plan'} titleId="plan-title"
        parent={{ label: 'Plans', to: '/plans' }}
        subtitle={plan && (
          <>
            {plan.description && <p>{plan.description}</p>}
            <p className="plan-detail__attribution">
              By {plan.author} · <a href={planLicenseUrl} target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
            </p>
          </>
        )}
        actions={plan && (
          <>
            <PlanAction plan={plan} active={active.data ?? null} activeLoading={active.isPending}
              onStart={() => setStarting(true)} />
            <ButtonLink variant="secondary" size="large" to={`/plans/${encodeURIComponent(plan.id)}/${plan.version}/print`}>Print / PDF</ButtonLink>
          </>
        )} />
      {!validVersion && (
        <StateMessage kind="empty" title="Plan not found" message="This address does not match a training plan."
          action={<ButtonLink variant="secondary" to="/plans">Browse plans</ButtonLink>} />
      )}
      {validVersion && detail.isPending && <StateMessage kind="loading" message="Loading training plan…" />}
      {detail.error && <StateMessage kind="error" error={detail.error} onRetry={() => void detail.refetch()} />}
      {plan && (
        <>
          {!plan.isCurrent && <p className="plan-detail__notice" role="note">
            This is an earlier version of the plan. A newer version is available on the Plans page.
          </p>}
          <dl className="plan-stats">
            <div><dt>Length</dt><dd>{planWeeks(plan.summary.weekCount)}</dd></div>
            <div><dt>Average time</dt><dd>{formatMinutes(plan.summary.averageWeeklyDurationSeconds)}<small>/week</small></dd></div>
            <div>
              <dt>Average TSS</dt>
              <dd>
                {plan.summary.averageWeeklyTss === null ? 'Unavailable'
                  : <>{plan.summary.tssComplete ? '' : '≈ '}{Math.round(plan.summary.averageWeeklyTss)}<small>/week</small></>}
              </dd>
            </div>
            <div><dt>Sessions</dt><dd>{plan.summary.averageSessionsPerWeek.toLocaleString(undefined, { maximumFractionDigits: 1 })}<small>/week</small></dd></div>
          </dl>
          {!plan.summary.tssComplete && plan.summary.averageWeeklyTss !== null && (
            <p className="plan-detail__footnote">≈ Some workouts have no TSS estimate, so TSS totals are partial.</p>
          )}
          <PlanSchedule plan={plan} ftp={profile.values.ftpWatts} />
          {starting && <StartPlanDialog owner={owner} plan={plan} today={today} onClose={() => setStarting(false)} />}
        </>
      )}
    </section>
  )
}

function PlanAction({ plan, active, activeLoading, onStart }: {
  plan: PlanDetail
  active: ActivePlan | null
  activeLoading: boolean
  onStart: () => void
}) {
  if (activeLoading) return null
  if (active?.hubPlanId === plan.id) {
    return (
      <div className="plan-detail__action">
        <ButtonLink variant="primary" size="large" to="/plans">Manage plan</ButtonLink>
        <p className="plan-detail__following">You are following this plan.</p>
      </div>
    )
  }
  if (active) {
    return (
      <div className="plan-detail__action">
        <Button type="button" variant="primary" size="large" disabled>Follow this plan</Button>
        <p className="plan-detail__hint">
          You can follow one plan at a time. To start this plan, first abandon {active.name} on the{' '}
          <Link to="/plans">Plans page</Link>.
        </p>
      </div>
    )
  }
  if (!plan.canActivate) {
    return (
      <div className="plan-detail__action">
        <Button type="button" variant="primary" size="large" disabled>Follow this plan</Button>
        <p className="plan-detail__hint">{plan.issue ?? 'This plan cannot be started right now.'}</p>
      </div>
    )
  }
  return (
    <div className="plan-detail__action">
      <Button type="button" variant="primary" size="large" onClick={onStart}>
        <Icon icon={Play} /> Follow this plan
      </Button>
    </div>
  )
}

function StartPlanDialog({ owner, plan, today, onClose }: {
  owner: string
  plan: PlanDetail
  today: string
  onClose: () => void
}) {
  const [date, setDate] = useState(() => nextPlanMonday(today))
  const [activationId] = useState(() => crypto.randomUUID())
  const navigate = useNavigate()
  const client = useQueryClient()
  const monday = isCalendarMonday(date)
  const start = useMutation({
    mutationFn: () => startPlan(owner, plan, activationId, date),
    onSettled: () => client.invalidateQueries({ queryKey: calendarKey(owner) }),
    onSuccess: () => navigate(`/calendar?week=${date}`),
  })
  const end = monday ? addCalendarDays(date, plan.summary.weekCount * 7 - 1) : null
  return (
    <Dialog title={`Follow ${plan.name}`} size="medium" onClose={onClose}>
      <form className="dialog-form" onSubmit={(event) => {
        event.preventDefault()
        if (monday) start.mutate()
      }}>
        <p>Plans start on a Monday. All {plan.summary.sessionCount} sessions are added to your calendar, where you can move, swap or skip them.</p>
        <label>
          Start date (Monday)
          <input type="date" required value={date}
            aria-invalid={Boolean(date && !monday)} onChange={(event) => setDate(event.target.value)} />
        </label>
        {date && !monday && <p className="studio-error" role="alert">Choose a Monday to start the plan.</p>}
        {end && <p className="plan-detail__hint">
          The plan ends on {displayDate(end, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.
        </p>}
        {start.error && <p className="studio-error" role="alert">{start.error.message}</p>}
        <div className="button-row">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!monday || start.isPending}>
            {start.isPending ? 'Starting…' : 'Start plan'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function PlanSchedule({ plan, ftp }: { plan: PlanDetail; ftp: number | null }) {
  return (
    <section className="plan-schedule" aria-labelledby="plan-schedule-title">
      <h2 id="plan-schedule-title">Plan schedule</h2>
      {plan.blocks.map((block, index) => {
        const first = block.weeks[0]?.number
        const last = block.weeks.at(-1)?.number
        return (
          <section className="plan-block" key={index} aria-label={block.name ?? phaseLabel(block.phase)}>
            <header className="plan-block__header">
              <h3>{block.name ?? phaseLabel(block.phase)}</h3>
              <span className="plan-chip">{phaseLabel(block.phase)}</span>
              {first !== undefined && <span className="plan-block__weeks">
                {first === last ? `Week ${first}` : `Weeks ${first}–${last}`}
              </span>}
            </header>
            {block.weeks.map((week) => (
              <PlanWeek key={week.number} week={week} profiles={plan.profiles} ftp={ftp} open />
            ))}
          </section>
        )
      })}
    </section>
  )
}

function PlanWeek({ week, profiles, ftp, open }: {
  week: PlanDetailWeek
  profiles: WorkoutDocument[]
  ftp: number | null
  open: boolean
}) {
  const { totals } = week
  return (
    <details className="plan-week" open={open}>
      <summary>
        <span className="plan-week__title">Week {week.number}</span>
        <span className="plan-week__totals">
          {totals.sessionCount === 0 ? 'Rest week' : <>
            {formatMinutes(totals.durationSeconds)}
            {totals.tss !== null && <> · {totals.tssComplete ? '' : '≈ '}{Math.round(totals.tss)} TSS</>}
            {' · '}{totals.sessionCount} {totals.sessionCount === 1 ? 'session' : 'sessions'}
          </>}
        </span>
        {week.focus && <span className="plan-chip">{workoutFocusLabel(week.focus)}</span>}
        <Icon icon={ChevronDown} className="expand-icon" />
      </summary>
      {week.note && <p className="plan-week__note">{week.note}</p>}
      {/* Monday to Sunday like the calendar; narrow screens list only the days with sessions. */}
      <ol className="plan-week__days">
        {weekdayNames.map((dayName, index) => {
          const sessions = week.sessions.filter((session) => session.dayOfWeek === index + 1)
          return (
            <li key={dayName} className="plan-day" data-rest={sessions.length === 0 || undefined}>
              <h4 className="plan-day__name"><abbr title={dayName}>{weekdayShort[index]}</abbr></h4>
              {sessions.length === 0
                ? <p className="plan-day__rest"><Icon icon={Sofa} size="small" /> Rest day</p>
                : sessions.map((session) => (
                  <PlanSessionCard key={session.sessionId} session={session}
                    profile={session.profileKey === null ? undefined : profiles[session.profileKey]} ftp={ftp} />
                ))}
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function PlanSessionCard({ session, profile, ftp }: {
  session: PlanDetailSession
  profile: WorkoutDocument | undefined
  ftp: number | null
}) {
  const navigate = useNavigate()
  const { workout } = session
  const name = scheduleName(workout.name)
  // The exact revision the plan uses, shown in the Community library.
  const path = hubWorkoutPath(workout.id, workout.version)
  return (
    <article className="plan-session" onClick={(event) => {
      // The whole card opens the workout; the name link stays the keyboard and screen reader target.
      if (event.target instanceof Element && event.target.closest('a')) return
      navigate(path)
    }}>
      <h5 className="plan-session__title"><Link className="plan-session__name" to={path}>{name}</Link></h5>
      <p className="plan-session__chips">
        {workout.focus && <span className="plan-chip">{workoutFocusLabel(workout.focus)}</span>}
        {workout.difficulty && <span className="plan-chip plan-chip--muted">{difficultyLabels[workout.difficulty] ?? workout.difficulty}</span>}
      </p>
      {session.note && <p className="plan-session__note">{session.note}</p>}
      <div className="plan-session__profile">
        {profile && <MiniProfile document={profile} ftp={ftp} width={240} height={48} className="plan-session__chart" stretch />}
      </div>
      <dl className="plan-session__metrics">
        <div><dt><Icon icon={Clock} size="small" /><span className="sr-only">Duration</span></dt><dd>{formatMinutes(workout.durationSeconds)}</dd></div>
        <div><dt>TSS</dt><dd>{workout.estimatedTss === null ? '–' : Math.round(workout.estimatedTss)}</dd></div>
        <div><dt>IF</dt><dd>{workout.intensityFactor === null ? '–' : workout.intensityFactor.toFixed(2)}</dd></div>
      </dl>
    </article>
  )
}
