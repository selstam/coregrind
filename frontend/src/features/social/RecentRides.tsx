import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useParams } from 'react-router-dom'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { formatDuration } from '@coregrind/workout-core'
import {
  WorkoutChartPlots,
  type WorkoutChartData,
} from '../training/TrainingGraphs'
import './social.css'
import type { RecentRide } from './contracts'
import { ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { PageHeader } from '../../components/PageHeader'
import { ChevronRight } from 'lucide-react'
import { Icon } from '../../components/Icon'

const recentPath = '/api/v1/social/recent'
const refreshMilliseconds = 15_000
const rideKey = (ride: RecentRide) => `${ride.riderId}/${ride.id}`
const ridePath = (riderId: string, id: string) =>
  `${encodeURIComponent(riderId)}/${encodeURIComponent(id)}`

async function fetchRecent<T>(
  path: string,
  owner: string,
  signal: AbortSignal,
): Promise<T | null> {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
    headers: { 'X-CoreGrind-Owner': owner },
  })
  if (response.status === 404 && path !== recentPath) return null
  if (!response.ok) throw new Error('Couldn’t load shared rides.')
  return response.json() as Promise<T>
}

function RideAvatar({ ride }: { ride: RecentRide }) {
  return (
    <AccountAvatar
      key={ride.avatarVersion}
      initials={accountInitials(ride.riderName)}
      imagePath={
        ride.avatarVersion
          ? `${recentPath}/${ridePath(ride.riderId, ride.id)}/avatar/${encodeURIComponent(ride.avatarVersion)}`
          : undefined
      }
    />
  )
}

function rideDateLabel(instant: string, locale: string, timeZone: string) {
  const isoDay = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const date = new Date(instant)
  const now = new Date()
  const days =
    (Date.parse(isoDay.format(date)) - Date.parse(isoDay.format(now))) /
    86_400_000
  if (Number.isInteger(days) && days >= -6 && days <= 0)
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
      days,
      'day',
    )
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: 'medium',
  }).format(date)
}

export function RecentRides() {
  const owner = useSession().session!.id
  const { locale, timeZone } = useProfile().profile.values
  const location = useLocation()
  const focusRide = location.state?.focusRecentRide as string | undefined
  const heading = useRef<HTMLHeadingElement>(null)
  const returnLink = useRef<HTMLAnchorElement>(null)
  const focusRestored = useRef(false)
  const query = useQuery({
    queryKey: ['social-recent-rides', owner],
    queryFn: ({ signal }) =>
      fetchRecent<RecentRide[]>(recentPath, owner, signal),
    staleTime: 0,
    refetchInterval: refreshMilliseconds,
  })
  const { isPending } = query
  useEffect(() => {
    if (!focusRide || isPending || focusRestored.current) return
    focusRestored.current = true
    const target = returnLink.current ?? heading.current
    target?.focus()
  }, [focusRide, isPending])

  return (
    <section
      className="social__panel social-recent"
      aria-labelledby="social-recent-heading"
    >
      <h2 id="social-recent-heading" ref={heading} tabIndex={-1}>
        Recent rides
      </h2>
      {query.isPending && (
        <StateMessage kind="loading" inset message="Loading recent rides…" />
      )}
      {query.isError && (
        <StateMessage
          kind="error"
          inset
          error="Couldn’t load recent rides."
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isSuccess &&
        (!query.data?.length ? (
          <StateMessage
            kind="empty"
            inset
            headingLevel={3}
            title="No recent rides"
            message="Rides shared with you appear here."
          />
        ) : (
          <ul className="social-people social-recent__list">
            {query.data.map((ride) => (
              <li key={rideKey(ride)}>
                <Link
                  ref={focusRide === rideKey(ride) ? returnLink : undefined}
                  to={`/social/recent/${ridePath(ride.riderId, ride.id)}`}
                  className="social-recent__row"
                >
                  <RideAvatar ride={ride} />
                  <span className="social__ride-name">
                    <strong>{ride.riderName}</strong>
                    <span>{ride.name}</span>
                  </span>
                  <span className="social-recent__meta">
                    <span>
                      {ride.activeSeconds < 60
                        ? formatDuration(ride.activeSeconds)
                        : new Intl.NumberFormat(locale, {
                            style: 'unit',
                            unit: 'minute',
                            unitDisplay: 'short',
                          }).format(Math.floor(ride.activeSeconds / 60))}
                    </span>
                    {' · '}
                    <time dateTime={ride.endedAtUtc}>
                      {rideDateLabel(ride.endedAtUtc, locale, timeZone)}
                    </time>
                  </span>
                  <Icon icon={ChevronRight} size="small" />
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}

export function RecentRidePage() {
  const owner = useSession().session!.id
  const { locale, timeZone } = useProfile().profile.values
  const { riderId = '', id = '' } = useParams()
  const heading = useRef<HTMLHeadingElement>(null)
  const query = useQuery({
    queryKey: ['social-recent-rides', owner, riderId, id],
    queryFn: ({ signal }) =>
      fetchRecent<RecentRide>(
        `${recentPath}/${ridePath(riderId, id)}`,
        owner,
        signal,
      ),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: refreshMilliseconds,
  })
  useEffect(() => {
    heading.current?.focus()
  }, [])
  const ride = query.isSuccess ? query.data : null

  return (
    <div className="social activity-details">
      <PageHeader
        title={ride?.name ?? 'Ride summary'}
        titleRef={heading}
        parent={{
          label: 'Social',
          to: '/social',
          state: { focusRecentRide: `${riderId}/${id}` },
        }}
        subtitle={
          ride && (
            <p className="social-recent__rider">
              <RideAvatar ride={ride} />
              <strong>{ride.riderName}</strong>
            </p>
          )
        }
      />
      {ride && (
        <dl className="social-recent__details">
          <div>
            <dt>Active time</dt>
            <dd>{formatDuration(ride.activeSeconds)}</dd>
          </div>
          <div>
            <dt>Finished</dt>
            <dd>
              <time dateTime={ride.endedAtUtc}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone,
                }).format(new Date(ride.endedAtUtc))}
              </time>
            </dd>
          </div>
        </dl>
      )}
      {query.isPending && (
        <StateMessage kind="loading" message="Loading ride…" />
      )}
      {query.isError && (
        <StateMessage
          kind="error"
          error="Couldn’t load this ride."
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isSuccess && !ride && (
        <StateMessage
          kind="empty"
          title="This ride is unavailable"
          message="It was removed, or it is no longer shared with you."
          action={
            <ButtonLink variant="secondary" to="/social">
              Go to Social
            </ButtonLink>
          }
        />
      )}
      {ride && <SharedWorkoutGraph ride={ride} owner={owner} />}
    </div>
  )
}

function SharedWorkoutGraph({
  ride,
  owner,
}: {
  ride: RecentRide
  owner: string
}) {
  const query = useQuery({
    queryKey: ['social-recent-graph', owner, ride.riderId, ride.id],
    queryFn: ({ signal }) =>
      fetchRecent<WorkoutChartData>(
        `${recentPath}/${ridePath(ride.riderId, ride.id)}/graph`,
        owner,
        signal,
      ),
    staleTime: Infinity,
    gcTime: 0,
  })
  if (query.isPending)
    return <StateMessage kind="loading" message="Loading workout graph…" />
  if (query.isError)
    return (
      <StateMessage
        kind="error"
        error="Couldn’t load the workout graph."
        onRetry={() => void query.refetch()}
      />
    )
  const graph = query.data
  if (
    !graph ||
    (!graph.profile &&
      !graph.power.points.length &&
      !graph.heartRate.points.length &&
      !graph.cadence.points.length)
  )
    return (
      <StateMessage
        kind="empty"
        title="No workout graph"
        message="No workout graph is available for this ride."
      />
    )
  return (
    <section
      className="training-graphs activity-charts"
      aria-label="Workout graph"
    >
      <WorkoutChartPlots
        data={graph}
        elapsed={ride.activeSeconds}
        durationSeconds={
          graph.profile?.durationSeconds ?? Math.max(1, ride.activeSeconds)
        }
        review
      />
    </section>
  )
}
