import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  activePlanKey, calendarKey, fetchActivePlan, fetchNextPlannedRide, fetchPlanCatalog, planCatalogKey,
} from '../api/calendar'
import type { Profile } from '../api/profile'
import { calendarToday, mondayOf } from '../features/calendar/calendarDates'
import { prepareCalendarWorkout } from '../features/calendar/prepareCalendarWorkout'
import { scheduleName } from '../features/calendar/scheduleName'
import { workoutLibraryPath } from '../features/calendar/workoutLink'
import { MiniProfile } from '../features/workouts/WorkoutProfile'
import { workoutFocusLabel } from '../features/workouts/workoutFocus'
import { PlanDayChart, PlanFacts, planPath } from '../features/plans/PlanComponents'
import { CalendarIcon } from '../features/plans/PlanIcons'
import { spotlightPlan } from '../features/plans/planCatalog'

export function DashboardPlannedRide({ ownerId, profile, now, unavailable }: {
  ownerId: string
  profile: Profile['values']
  now: number
  unavailable: boolean
}) {
  const today = calendarToday(profile.timeZone, new Date(now))
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const next = useQuery({
    queryKey: [...calendarKey(ownerId), 'next-planned-ride', today],
    queryFn: ({ signal }) => fetchNextPlannedRide(today, signal),
    retry: false,
  })

  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: [...calendarKey(ownerId), 'next-planned-ride'] })
    }
    window.addEventListener('coregrind:activity-sync-changed', refresh)
    return () => window.removeEventListener('coregrind:activity-sync-changed', refresh)
  }, [ownerId, queryClient])

  const ride = next.isError ? null : next.data
  // Only an active plan with a scheduled ride uses the planned-ride card.
  const noRide = next.isSuccess && !next.data
  const active = useQuery({
    queryKey: activePlanKey(ownerId, today),
    queryFn: ({ signal }) => fetchActivePlan(today, signal),
    enabled: noRide,
  })
  const tryPlan = noRide && active.isSuccess && !active.data
  const catalog = useQuery({
    queryKey: planCatalogKey,
    queryFn: ({ signal }) => fetchPlanCatalog(signal),
    enabled: tryPlan,
  })
  // The same daily pick as the Plans page, but any synced plan qualifies here.
  const suggestion = catalog.data ? spotlightPlan(catalog.data, `${today}:${ownerId}`, 1) : null
  const calendarUrl = ride ? `/calendar?week=${mondayOf(ride.date)}` : '/calendar'
  const canStart = ride?.definition != null && ride.workout.kind !== 'outdoor'
  const early = !!ride && ride.date > today
  const libraryPath = ride ? workoutLibraryPath(ride.workout) : null
  const metrics: [string, string][] = ride ? [
    ...(ride.workout.durationSeconds !== null ? [['Time', `${Math.round(ride.workout.durationSeconds / 60)} min`] as [string, string]] : []),
    ...(ride.workout.estimatedTss !== null ? [['TSS', String(Math.round(ride.workout.estimatedTss))] as [string, string]] : []),
    ...(ride.workout.intensityFactor != null ? [['IF', ride.workout.intensityFactor.toFixed(2)] as [string, string]] : []),
    ...(ride.workout.focus ? [['Focus', workoutFocusLabel(ride.workout.focus)] as [string, string]] : []),
  ] : []
  const dateLabel = new Intl.DateTimeFormat(profile.locale, {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  })

  async function start() {
    if (!ride?.definition || !canStart || unavailable || starting) return
    setStarting(true)
    setStartError('')
    try {
      await prepareCalendarWorkout(ownerId, ride, ride.definition, profile)
      navigate('/training')
    } catch (error) {
      setStartError((error as Error).message)
    } finally {
      setStarting(false)
    }
  }

  if (tryPlan) {
    return (
      <section className="dashboard-panel dashboard-try-plan" aria-labelledby="dashboard-try-plan-heading">
        <h2 id="dashboard-try-plan-heading">Try a plan</h2>
        {suggestion ? (
          <>
            <article className="dashboard-suggested-plan" aria-labelledby="dashboard-suggested-plan">
              <h3 id="dashboard-suggested-plan">
                <Link to={planPath(suggestion)}>{suggestion.name}</Link>
              </h3>
              <PlanFacts plan={suggestion} />
              <PlanDayChart
                days={suggestion.summary.averageDayDurationSeconds}
                intensities={suggestion.summary.averageDayIntensityFactor}
                label="Average riding time per day"
              />
            </article>
            <div className="dashboard-plan-suggestion__actions">
              <Link className="primary-button" to={planPath(suggestion)}>View plan</Link>
              <Link className="secondary-button" to="/plans">Browse plans</Link>
            </div>
          </>
        ) : catalog.isPending ? (
          <p className="dashboard-note" role="status">Loading plans…</p>
        ) : catalog.isError ? (
          <p className="dashboard-note" role="status">Plans are unavailable right now.</p>
        ) : (
          <p className="dashboard-note">No training plans are available yet.</p>
        )}
      </section>
    )
  }

  if (noRide && (active.isPending || active.isError)) {
    return (
      <section className="dashboard-panel dashboard-ride" aria-labelledby="dashboard-planned-heading">
        <h2 id="dashboard-planned-heading">Next planned ride</h2>
        <p className="dashboard-note" role="status">
          {active.isError ? 'Could not load your plan.' : 'Loading your plan…'}
        </p>
        {active.isError && <Link className="dashboard-link" to="/calendar">View calendar</Link>}
      </section>
    )
  }

  return (
    <section className="dashboard-panel dashboard-ride" aria-labelledby="dashboard-planned-heading">
      <header className="dashboard-section-heading">
        <h2 id="dashboard-planned-heading">Next planned ride</h2>
      </header>
      {ride ? (
        <div className="dashboard-planned-details">
          <p className="dashboard-planned-when">
            <time dateTime={ride.date}>
              {early ? dateLabel.format(new Date(ride.date + 'T00:00:00Z')) : 'Today'}
            </time>
            {ride.plan && <span>{ride.plan.name} · Week {ride.plan.week} of {ride.plan.weeks}</span>}
          </p>
          <h3 className="dashboard-planned-name">
            {libraryPath ? <Link to={libraryPath}>{scheduleName(ride.workout.name)}</Link> : scheduleName(ride.workout.name)}
          </h3>
          {metrics.length > 0 && (
            <dl className="dashboard-planned-metrics">
              {metrics.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          )}
          {ride.definition && (
            <div className="dashboard-planned-profile" role="img"
              aria-label={`Workout profile of ${scheduleName(ride.workout.name)}`}>
              <MiniProfile document={ride.definition} ftp={profile.ftpWatts} width={600} height={90}
                className="dashboard-planned-chart" stretch />
            </div>
          )}
          {canStart ? (
            <div className="dashboard-actions">
              <button type="button" className="primary-button" disabled={unavailable || starting} onClick={() => void start()}>
                {!starting && (
                  <svg className="dashboard-action-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M7 4.5a1 1 0 0 1 1.53-.85l12 7.5a1 1 0 0 1 0 1.7l-12 7.5A1 1 0 0 1 7 19.5z" />
                  </svg>
                )}
                {starting ? 'Preparing…' : early ? 'Start early' : 'Start planned ride'}
              </button>
              <Link className="secondary-button" to={calendarUrl}>
                <CalendarIcon className="dashboard-action-icon" />
                View calendar
              </Link>
            </div>
          ) : (
            <p>{ride.workout.kind === 'outdoor' ? 'Outdoor ride' : 'Workout unavailable'}</p>
          )}
          {startError && <p className="studio-error" role="alert">{startError}</p>}
        </div>
      ) : (
        <p className="dashboard-note" role="status">
          {next.isError
            ? 'Could not load your planned ride.'
            : next.isPending || (noRide && active.isPending) ? 'Loading your plan…' : (
              <>No upcoming ride on your training plan.{' '}
                {active.data && <Link to={planPath({ id: active.data.hubPlanId, version: active.data.hubPlanVersion })}>
                  View {active.data.name}</Link>}</>
            )}
        </p>
      )}
    </section>
  )
}
