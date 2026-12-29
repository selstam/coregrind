import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { AccountAvatar } from '../features/account/AccountAvatar'
import { accountInitials } from '../features/account/avatarPresentation'
import type { LiveRideRow, RecentRide } from '../features/social/contracts'
import { ButtonLink } from '../components/Button'
import { StateMessage } from '../components/StateMessage'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { Icon } from '../components/Icon'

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
      {query.isPending && <StateMessage kind="loading" inset message="Loading social activity…" />}
      {query.isError && (
        <StateMessage kind="error" inset error="Couldn’t load social activity." onRetry={() => void query.refetch()} />
      )}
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
                    <ButtonLink
                      variant="secondary"
                      className="dashboard-social__watch"
                      to={`/social?watch=${encodeURIComponent(ride.id)}`}
                      aria-label={`Watch ${ride.riderName}`}
                    >
                      Watch
                    </ButtonLink>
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
                        <Icon icon={ChevronRight} size="small" />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          {!data.liveRides.length && !data.recentRides.length && (
            <StateMessage kind="empty" inset headingLevel={3} title="Nothing from friends yet"
              message="No friends are live or have shared recent rides."
              action={<ButtonLink variant="secondary" to="/social/people">Find people</ButtonLink>} />
          )}
        </>
      )}
      <Link className="dashboard-link dashboard-social__link" to="/social">
        View Social <Icon icon={ArrowRight} size="small" />
      </Link>
    </section>
  )
}
