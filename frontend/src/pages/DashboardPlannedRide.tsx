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
import { spotlightPlan } from '../features/plans/planCatalog'
import { Button, ButtonLink } from '../components/Button'
import { StateMessage } from '../components/StateMessage'
import { Calendar, Play } from 'lucide-react'
import { Icon } from '../components/Icon'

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
            <div className="dashboard-actions">
              <ButtonLink variant="primary" size="large" to={planPath(suggestion)}>View plan</ButtonLink>
              <ButtonLink variant="secondary" size="large" to="/plans">Browse plans</ButtonLink>
            </div>
          </>
        ) : catalog.isPending ? (
          <StateMessage kind="loading" inset message="Loading plans…" />
        ) : catalog.isError ? (
          <StateMessage kind="error" inset error="Could not load training plans." onRetry={() => void catalog.refetch()} />
        ) : (
          <StateMessage kind="empty" inset headingLevel={3} title="No training plans yet"
            message="Plans appear here after this server has synced them from CoreGrind Hub." />
        )}
      </section>
    )
  }

  if (noRide && (active.isPending || active.isError)) {
    return (
      <section className="dashboard-panel dashboard-ride" aria-labelledby="dashboard-planned-heading">
        <h2 id="dashboard-planned-heading">Next planned ride</h2>
        {active.isError
          ? <StateMessage kind="error" inset error="Could not load your plan." onRetry={() => void active.refetch()} />
          : <StateMessage kind="loading" inset message="Loading your plan…" />}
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
          <p className="dashboard-planned-when dashboard-facts">
            <time dateTime={ride.date}>
              {early ? dateLabel.format(new Date(ride.date + 'T00:00:00Z')) : 'Today'}
            </time>
            {ride.plan && (
              <>
                <span>{ride.plan.name}</span>
                <span>Week {ride.plan.week} of {ride.plan.weeks}</span>
              </>
            )}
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
              <Button type="button" variant="primary" size="large" disabled={unavailable || starting} onClick={() => void start()}>
                {!starting && (
                  <Icon icon={Play} />
                )}
                {starting ? 'Preparing…' : early ? 'Start early' : 'Start planned ride'}
              </Button>
              <ButtonLink variant="secondary" size="large" to={calendarUrl}>
                <Icon icon={Calendar} />
                View calendar
              </ButtonLink>
            </div>
          ) : (
            <p>{ride.workout.kind === 'outdoor' ? 'Outdoor ride' : 'Workout unavailable'}</p>
          )}
          {startError && <p className="studio-error" role="alert">{startError}</p>}
        </div>
      ) : next.isError ? (
        <StateMessage kind="error" inset error="Could not load your planned ride." onRetry={() => void next.refetch()} />
      ) : next.isPending ? (
        <StateMessage kind="loading" inset message="Loading your planned ride…" />
      ) : (
        <StateMessage kind="empty" inset headingLevel={3} title="Nothing scheduled"
          message="No upcoming ride on your training plan."
          action={active.data && (
            <ButtonLink variant="secondary" to={planPath({ id: active.data.hubPlanId, version: active.data.hubPlanVersion })}>
              View {active.data.name}
            </ButtonLink>
          )} />
      )}
    </section>
  )
}
