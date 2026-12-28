import { PageBreadcrumb } from '../components/PageBreadcrumb'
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
import './dashboard.css'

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
            <svg className="dashboard-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3" />
            </svg>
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
  const totalsAvailable = !incomplete && !loading
  const dateLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

  return (
    <div className="page dashboard-page">
      <header>
        <PageBreadcrumb current="CoreGrind" home />
        <h1>Dashboard</h1>
      </header>
      <div className="dashboard-top">
        <DashboardPlannedRide ownerId={ownerId} profile={profile.values} now={now} unavailable={freeRide.unavailable} />
        <section
          className="dashboard-panel dashboard-ride dashboard-start-training"
          aria-labelledby="dashboard-ride-heading"
        >
          <h2 id="dashboard-ride-heading">Start training</h2>
          <div className="dashboard-actions">
            <Link className="primary-button" to="/library">
              <svg className="dashboard-action-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="3" y="14" width="4" height="7" rx="1" />
                <rect x="10" y="9" width="4" height="12" rx="1" />
                <rect x="17" y="3" width="4" height="18" rx="1" />
              </svg>
              Choose workout
            </Link>
            <button
              className="secondary-button"
              disabled={freeRide.unavailable}
              onClick={() => void freeRide.prepare()}
            >
              <svg className="dashboard-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="5" cy="17" r="3.5" />
                <circle cx="19" cy="17" r="3.5" />
                <path d="m5 17 4-8 4 8H5m8 0 3-7M8 9h8m3 8L15 5h3M7 7h3" />
              </svg>
              Free ride
            </button>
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
          summary={summary} loading={loading} incomplete={incomplete} />
      </div>
      <section aria-labelledby="dashboard-recent-heading">
        <header className="dashboard-section-heading">
          <h2 id="dashboard-recent-heading">Recent rides</h2>
          <Link className="dashboard-link" to="/rides">
            View all<span className="sr-only"> rides</span>
          </Link>
        </header>
        {loading && (
          <p className="dashboard-note" role="status">
            Loading rides…
          </p>
        )}
        {incomplete && (
          <p className="dashboard-note" role="status">
            Some rides could not be loaded.
          </p>
        )}
        {recent.length > 0 ? (
          <ul className="dashboard-panel dashboard-activities">
            {recent.map((activity) => (
              <li key={activity.id}>
                <Link to={`/rides/${activity.id}`}>
                  <span className="dashboard-activity-name">
                    <strong>{activity.name}</strong>
                    <span className="dashboard-activity-meta">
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
                  <span className="dashboard-chevron" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          totalsAvailable && (
            <p className="dashboard-panel dashboard-empty">
              No rides yet. Your saved rides will appear here.
            </p>
          )
        )}
      </section>
    </div>
  )
}
