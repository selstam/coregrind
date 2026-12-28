import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AccountAvatar } from '../features/account/AccountAvatar'
import { accountInitials } from '../features/account/avatarPresentation'
import type { LiveRideRow, RecentRide } from '../features/social/contracts'

interface DashboardSocialData {
  onlineCount: number
  liveRides: LiveRideRow[]
  recentRides: RecentRide[]
}

async function fetchDashboardSocial(ownerId: string, signal: AbortSignal) {
  const response = await fetch('/api/v1/social/dashboard', {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-CoreGrind-Owner': ownerId },
    signal,
  })
  if (!response.ok) throw new Error('Couldn’t load social activity.')
  return response.json() as Promise<DashboardSocialData>
}

function RideTitle({ riderName, workoutName }: { riderName: string; workoutName: string }) {
  return (
    <span className="dashboard-social__ride-title">
      <strong title={riderName}>{riderName}</strong>
      <span title={workoutName}>{workoutName}</span>
    </span>
  )
}

export function DashboardSocial({ ownerId, locale, timeZone }: {
  ownerId: string
  locale: string
  timeZone: string
}) {
  const query = useQuery({
    queryKey: ['dashboard-social', ownerId],
    queryFn: ({ signal }) => fetchDashboardSocial(ownerId, signal),
    refetchInterval: 15_000,
  })
  const data = query.isSuccess ? query.data : undefined
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone })

  return (
    <section className="dashboard-panel dashboard-social" aria-labelledby="dashboard-social-heading">
      <header className="dashboard-section-heading">
        <h2 id="dashboard-social-heading">Live &amp; social</h2>
        {data && (
          <p className="dashboard-social__online" title="Accounts active in the last 15 minutes">
            {data.onlineCount.toLocaleString(locale)} online
          </p>
        )}
      </header>
      {query.isPending && <p className="dashboard-note" role="status">Loading social activity…</p>}
      {query.isError && <p className="dashboard-note" role="status">Couldn’t load social activity.</p>}
      {data && (
        <>
          {data.liveRides.length > 0 && (
            <section className="dashboard-social__group" aria-labelledby="dashboard-friends-live">
              <h3 id="dashboard-friends-live">Friends riding now</h3>
              <ul>
                {data.liveRides.map((ride) => (
                  <li className="dashboard-social__row" key={ride.id}>
                    <AccountAvatar
                      key={ride.avatarVersion}
                      initials={accountInitials(ride.riderName)}
                      imagePath={ride.avatarVersion
                        ? `/api/v1/social/rides/${encodeURIComponent(ride.id)}/avatar/${encodeURIComponent(ride.avatarVersion)}`
                        : undefined}
                    />
                    <span className="dashboard-social__ride">
                      <RideTitle riderName={ride.riderName} workoutName={ride.workoutName ?? 'Free ride'} />
                      {ride.state === 'paused' && <span>Paused</span>}
                    </span>
                    <Link
                      className="secondary-button dashboard-social__watch"
                      to={`/social?watch=${encodeURIComponent(ride.id)}`}
                      aria-label={`Watch ${ride.riderName}`}
                    >
                      Watch
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data.recentRides.length > 0 && (
            <section className="dashboard-social__group" aria-labelledby="dashboard-friends-recent">
              <h3 id="dashboard-friends-recent">Recent rides from friends</h3>
              <ul>
                {data.recentRides.map((ride) => {
                  const path = `${encodeURIComponent(ride.riderId)}/${encodeURIComponent(ride.id)}`
                  const avatarPath = ride.avatarVersion
                    ? `/api/v1/social/recent/${path}/avatar/${encodeURIComponent(ride.avatarVersion)}`
                    : undefined
                  return (
                    <li key={path}>
                      <Link className="dashboard-social__row dashboard-social__recent" to={`/social/recent/${path}`}>
                        <AccountAvatar
                          key={ride.avatarVersion}
                          initials={accountInitials(ride.riderName)}
                          imagePath={avatarPath}
                        />
                        <span className="dashboard-social__ride">
                          <RideTitle riderName={ride.riderName} workoutName={ride.name} />
                          <time dateTime={ride.endedAtUtc}>{date.format(new Date(ride.endedAtUtc))}</time>
                        </span>
                        <span aria-hidden="true">›</span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          {!data.liveRides.length && !data.recentRides.length && (
            <p className="dashboard-note">No friends are live or have shared recent rides.</p>
          )}
        </>
      )}
      <Link className="dashboard-link dashboard-social__link" to="/social">
        View Social <span aria-hidden="true">→</span>
      </Link>
    </section>
  )
}
