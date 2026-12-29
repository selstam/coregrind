import { PageHeader } from '../components/PageHeader'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { formatDuration } from '@coregrind/workout-core'
import { Link } from 'react-router-dom'
import { activityKey } from '../api/activities'
import { ReplayWorkout } from '../features/training/ReplayWorkout'
import { useSession } from '../features/account/SessionProvider'
import { useProfile } from '../features/profile/ProfileProvider'
import { loadActivity } from '../features/training/activityQueries'
import {
  dashboardActivities,
  fetchDashboardActivities,
} from '../features/training/dashboardActivities'
import { listLocalSessions } from '../features/training/storage'
import { useFreeRide } from '../features/training/useFreeRide'
import { DashboardPlannedRide } from './DashboardPlannedRide'
import { DashboardSocial } from './DashboardSocial'
import { DashboardWeek } from './DashboardWeek'
import { calendarToday, mondayOf } from '../features/calendar/calendarDates'
import { Button, ButtonLink } from '../components/Button'
import { StateMessage } from '../components/StateMessage'
import './dashboard.css'
import { ChevronRight, Library, PersonCycling, Repeat } from 'lucide-react'
import { Icon } from '../components/Icon'

function RepeatWorkout({
  ownerId,
  activityId,
}: {
  ownerId: string
  activityId?: string
}) {
  const activity = useQuery({
    queryKey: [...activityKey, ownerId, activityId],
    queryFn: ({ signal }) => loadActivity(ownerId, activityId!, signal),
    enabled: !!activityId,
    retry: false,
  })
  const snapshot = activity.data?.record.snapshot
  if (!snapshot?.workout || activity.error) return null

  return (
    <div className="dashboard-repeat">
      <ReplayWorkout
        snapshot={snapshot}
        label={
          <>
            <Icon icon={Repeat} />
            Repeat last workout
          </>
        }
      />
      <span>{snapshot.workout.name}</span>
    </div>
  )
}

export function DashboardPage() {
  const freeRide = useFreeRide()
  const { session } = useSession()
  const ownerId = session!.id
  const { profile } = useProfile()
  const { locale, timeZone } = profile.values
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const local = useQuery({
    queryKey: [...activityKey, ownerId, 'local'],
    queryFn: () => listLocalSessions(ownerId),
  })
  const today = calendarToday(timeZone, new Date(now))
  const weekStart = mondayOf(today)
  const server = useQuery({
    queryKey: [...activityKey, ownerId, 'dashboard', weekStart, timeZone],
    queryFn: ({ signal }) => fetchDashboardActivities(ownerId, weekStart, timeZone, signal),
    retry: false,
  })
  const summary = dashboardActivities(
    server.data ?? [],
    local.data ?? [],
    Math.max(now, local.dataUpdatedAt, server.dataUpdatedAt),
    weekStart,
    timeZone,
  )
  const { recent } = summary
  const incomplete = !!(local.error || server.error)
  const loading = local.isPending || server.isPending
  const retryRides = () => {
    for (const query of [local, server]) if (query.error) void query.refetch()
  }
  const totalsAvailable = !incomplete && !loading
  const dateLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

  return (
    <div className="page dashboard-page">
      <PageHeader title="Dashboard" home />
      <div className="dashboard-top">
        <DashboardPlannedRide ownerId={ownerId} profile={profile.values} now={now} unavailable={freeRide.unavailable} />
        <section
          className="dashboard-panel dashboard-ride dashboard-start-training"
          aria-labelledby="dashboard-ride-heading"
        >
          <h2 id="dashboard-ride-heading">Start training</h2>
          <div className="dashboard-actions">
            <ButtonLink variant="primary" size="large" to="/library">
              <Icon icon={Library} />
              Choose workout
            </ButtonLink>
            <Button
              variant="secondary"
              size="large"
              disabled={freeRide.unavailable}
              onClick={() => void freeRide.prepare()}
            >
              <Icon icon={PersonCycling} />
              Free ride
            </Button>
          </div>
          {freeRide.error && (
            <p className="dashboard-note studio-error" role="alert">
              {freeRide.error}
            </p>
          )}
          <RepeatWorkout
            ownerId={ownerId}
            activityId={totalsAvailable ? recent[0]?.id : undefined}
          />
        </section>
        <DashboardSocial ownerId={ownerId} locale={locale} timeZone={timeZone} />
        <DashboardWeek ownerId={ownerId} today={today} weekStart={weekStart} locale={locale}
          summary={summary} loading={loading} incomplete={incomplete} onRetry={retryRides} />
      </div>
      <section aria-labelledby="dashboard-recent-heading">
        <header className="dashboard-section-heading">
          <h2 id="dashboard-recent-heading">Recent rides</h2>
          <Link className="dashboard-link" to="/rides">
            View all<span className="sr-only"> rides</span>
          </Link>
        </header>
        {loading && !incomplete && (
          <StateMessage kind="loading" message="Loading rides…" />
        )}
        {incomplete && (
          <StateMessage
            kind="error"
            error={
              recent.length > 0
                ? 'Some rides could not be loaded.'
                : 'Could not load your recent rides.'
            }
            onRetry={retryRides}
          />
        )}
        {recent.length > 0 ? (
          <ul className="dashboard-panel dashboard-activities">
            {recent.map((activity) => (
              <li key={activity.id}>
                <Link to={`/rides/${activity.id}`}>
                  <span className="dashboard-activity-name">
                    <strong>{activity.name}</strong>
                    <span className="dashboard-activity-meta dashboard-facts">
                      <time dateTime={activity.endedAtUtc}>
                        {dateLabel.format(new Date(activity.endedAtUtc))}
                      </time>
                      <span>
                        {activity.status === 'endedEarly'
                          ? 'Ended early'
                          : 'Completed'}
                      </span>
                    </span>
                  </span>
                  <span className="dashboard-activity-time">
                    <span className="sr-only">Active time </span>
                    {formatDuration(activity.activeSeconds)}
                  </span>
                  <Icon icon={ChevronRight} size="small" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          totalsAvailable && (
            <StateMessage
              kind="empty"
              headingLevel={3}
              title="No rides yet"
              message="Your saved rides will appear here."
            />
          )
        )}
      </section>
    </div>
  )
}
