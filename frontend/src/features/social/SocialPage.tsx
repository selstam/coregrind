import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { formatDuration, formatTarget } from '@coregrind/workout-core'
import { PageHeader } from '../../components/PageHeader'
import { StateMessage } from '../../components/StateMessage'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import { FriendsPanel } from './FriendsPanel'
import { RecentRides } from './RecentRides'
import { LivePowerChart } from './LivePowerChart'
import { initialViewerState, LiveViewer, type ViewerState } from './viewer'
import { liveStaleMilliseconds } from './liveConnection'
import type { RideInterval, RideTarget } from './contracts'
import { Button } from '../../components/Button'
import './social.css'
import { PartyPopper, X } from 'lucide-react'
import { Icon } from '../../components/Icon'

const narrowWatch = '(max-width: 1000px)'
const metricFormatter = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
})
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  timeStyle: 'medium',
})
const watts = (value: number | null) =>
  value === null ? '—' : `${metricFormatter.format(value)} W`
const elapsed = (seconds: number) => formatDuration(seconds).padStart(5, '0')
const remaining = (seconds: number) => elapsed(Math.ceil(Math.max(0, seconds)))
const rpm = (value: number | null | undefined) =>
  value == null ? '—' : `${metricFormatter.format(value)} RPM`
const targetText = (target: RideTarget) =>
  formatTarget({
    unit: target.unit === 'rpm' ? undefined : target.unit,
    ...(target.minimum === target.maximum
      ? { target: target.minimum }
      : { minimum: target.minimum, maximum: target.maximum }),
  })
const rideId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

export function SocialPage() {
  const [parameters] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const rawId = parameters.get('watch')
  const watching = rawId && rideId.test(rawId) ? rawId.toLowerCase() : null
  const viewer = useRef<LiveViewer>(null)
  const [state, setState] = useState(initialViewerState)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const watchButtons = useRef(new Map<string, HTMLButtonElement>())
  const returnTo = useRef<{ id: string; top: number }>(null)

  useEffect(() => {
    const connection = new LiveViewer(setState)
    viewer.current = connection
    return () => {
      connection.dispose()
      viewer.current = null
    }
  }, [])

  useEffect(() => {
    viewer.current?.watch(watching)
  }, [watching])

  useLayoutEffect(() => {
    if (watching || !returnTo.current) return
    const { id, top } = returnTo.current
    returnTo.current = null
    const focus = watchButtons.current.get(id) ?? listHeading.current
    focus?.focus({ preventScroll: true })
    window.scrollTo({ top, behavior: 'instant' })
  }, [watching])

  function watch(id: string) {
    if (id === watching) return
    if (!watching) returnTo.current = { id, top: window.scrollY }
    void navigate(`?watch=${id}`, {
      replace: watching !== null,
      state: {
        fromSocialList: !watching || location.state?.fromSocialList === true,
      },
      preventScrollReset: true,
    })
  }

  function close() {
    if (location.state?.fromSocialList === true) void navigate(-1)
    else void navigate('/social', { replace: true, preventScrollReset: true })
  }

  const rides = state.list?.rides ?? []

  return (
    <div className="social">
      <PageHeader title="Social" />
      <div className={`social__layout${watching ? '' : ' social__layout--overview'}`}>
        <section
          className="social__panel social__list"
          aria-labelledby="social-live-heading"
        >
          <h2 id="social-live-heading" ref={listHeading} tabIndex={-1}>
            Live now
          </h2>
          {(state.loading || !state.connected) && (
            <StateMessage
              kind="loading"
              inset
              message={
                state.loading
                  ? 'Loading live rides…'
                  : 'Reconnecting to live rides…'
              }
            />
          )}
          {state.connected && !rides.length && (
            <StateMessage
              kind="empty"
              inset
              headingLevel={3}
              title="No riders live right now"
              message="Live rides shared with you appear here."
            />
          )}
          <ul>
            {rides.map((ride) => (
              <li
                key={ride.id}
                className={
                  ride.id === watching
                    ? 'social__rider is-watching'
                    : 'social__rider'
                }
              >
                <AccountAvatar
                  key={ride.avatarVersion}
                  initials={accountInitials(ride.riderName)}
                  imagePath={
                    ride.avatarVersion
                      ? `/api/v1/social/rides/${encodeURIComponent(ride.id)}/avatar/${encodeURIComponent(ride.avatarVersion)}`
                      : undefined
                  }
                />
                <div className="social__ride-name">
                  <strong>{ride.riderName}</strong>
                  <span>
                    {ride.workoutName ?? 'Free ride'} ·{' '}
                    {elapsed(ride.elapsedSeconds)}
                    {ride.state === 'paused' && ' · Paused'}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={
                    ride.id === watching
                      ? `Watching ${ride.riderName}`
                      : `Watch ${ride.riderName}`
                  }
                  aria-pressed={ride.id === watching}
                  ref={(button) => {
                    if (button) watchButtons.current.set(ride.id, button)
                    else watchButtons.current.delete(ride.id)
                  }}
                  onClick={() => watch(ride.id)}
                >
                  {ride.id === watching ? 'Watching' : 'Watch'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
        {watching && (
          <WatchPanel
            key={watching}
            onClose={close}
            onCheer={() => void viewer.current?.cheer()}
            state={state.watching === watching ? state : initialViewerState}
          />
        )}
        {!watching && (
          <>
            <RecentRides />
            <FriendsPanel
              restoreFocus={location.state?.focusFindPeople === true}
              focusRequests={location.hash === '#social-friends'}
            />
          </>
        )}
      </div>
    </div>
  )
}

function WatchPanel({
  onClose,
  onCheer,
  state,
}: {
  onClose: () => void
  onCheer: () => void
  state: ViewerState
}) {
  const {
    snapshot,
    unavailable,
    connected,
    cheerReady,
    cheerPending,
    cheerCooldownUntil,
    cheerError,
  } = state
  const latest = snapshot?.latest
  const ride = snapshot?.ride
  const durationSeconds = snapshot?.segments?.at(-1)?.endSeconds
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, cheerCooldownUntil - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [cheerCooldownUntil])
  const stale =
    latest &&
    (!connected ||
      now - Date.parse(latest.updatedAtUtc) >= liveStaleMilliseconds)
  const status = snapshot?.ended
    ? 'Ride ended'
    : stale
      ? `Last updated ${timeFormatter.format(new Date(latest.updatedAtUtc))}`
      : latest?.state === 'paused'
        ? 'Paused'
        : latest
          ? 'Live'
          : null

  return (
    <ResponsiveWatchPanel
      onClose={onClose}
      heading={ride ? `Watching ${ride.riderName}` : 'Watching'}
      status={status}
      actions={
        <>
          {snapshot && (
            <span className="social__cheer-count" role="status">
              <Icon icon={PartyPopper} size="small" />
              {metricFormatter.format(snapshot.cheerCount ?? 0)}
              <span className="social__cheer-count-label">
                {' '}
                {snapshot.cheerCount === 1 ? 'cheer' : 'cheers'}
              </span>
            </span>
          )}
          {!unavailable && (
            <Button
              type="button"
              variant="primary"
              disabled={
                !latest ||
                !cheerReady ||
                !connected ||
                stale ||
                snapshot?.ended ||
                cheerPending ||
                cheerCooldownUntil > now
              }
              onClick={onCheer}
            >
              <Icon icon={PartyPopper} />
              Cheer
            </Button>
          )}
        </>
      }
    >
      {cheerError && (
        <p className="studio-error" role="status">
          {cheerError}
        </p>
      )}
      {ride && latest ? (
        <>
          <h3>{ride.workoutName ?? 'Free ride'}</h3>
          <dl className="social__metrics">
            <div>
              <dt>
                {ride.workoutName === null ? 'Elapsed' : 'Workout elapsed'}
              </dt>
              <dd>{elapsed(latest.elapsedSeconds)}</dd>
            </div>
            <div>
              <dt>Power</dt>
              <dd>{watts(latest.powerWatts)}</dd>
            </div>
            <div>
              <dt>Cadence</dt>
              <dd>{rpm(latest.cadenceRpm)}</dd>
            </div>
          </dl>
          {latest.interval && durationSeconds !== undefined && (
            <IntervalDetails
              interval={latest.interval}
              workoutLeftSeconds={durationSeconds - latest.elapsedSeconds}
              legacyTargetWatts={latest.targetWatts}
            />
          )}
          <LivePowerChart
            trace={snapshot.trace}
            segments={snapshot.segments}
            elapsedSeconds={latest.elapsedSeconds}
          />
        </>
      ) : (
        !snapshot?.ended && (
          <p role="status">
            {unavailable
              ? 'This live ride is unavailable.'
              : connected
              ? 'Waiting for live ride data…'
              : 'Connecting to the live ride…'}
          </p>
        )
      )}
    </ResponsiveWatchPanel>
  )
}

function IntervalDetails({
  interval,
  workoutLeftSeconds,
  legacyTargetWatts,
}: {
  interval: RideInterval
  workoutLeftSeconds: number
  legacyTargetWatts: number | null
}) {
  const powerTarget = interval.powerTarget
    ? targetText(interval.powerTarget)
    : legacyTargetWatts == null
      ? null
      : watts(legacyTargetWatts)
  return (
    <section
      className="social__interval"
      aria-labelledby="social-interval-heading"
    >
      <h4 id="social-interval-heading">
        Interval {interval.index} of {interval.count}
        {interval.name && ` · ${interval.name}`}
      </h4>
      <dl className="social__interval-metrics">
        <div>
          <dt>Interval left</dt>
          <dd>{remaining(interval.remainingSeconds)}</dd>
        </div>
        <div>
          <dt>Workout left</dt>
          <dd>{remaining(workoutLeftSeconds)}</dd>
        </div>
        {powerTarget && (
          <div>
            <dt>Power target</dt>
            <dd>{powerTarget}</dd>
          </div>
        )}
        {interval.cadenceTarget && (
          <div>
            <dt>Cadence target</dt>
            <dd>{targetText(interval.cadenceTarget)}</dd>
          </div>
        )}
      </dl>
    </section>
  )
}

function ResponsiveWatchPanel({
  onClose,
  heading,
  status,
  actions,
  children,
}: {
  onClose: () => void
  heading: string
  status: string | null
  actions: ReactNode
  children: ReactNode
}) {
  const panel = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const dialog = panel.current
    if (!dialog) return
    const narrow = window.matchMedia(narrowWatch)
    const update = () => {
      if (dialog.open) dialog.close()
      if (narrow.matches) dialog.showModal()
      else dialog.show()
      closeButton.current?.focus({ preventScroll: true })
    }
    update()
    narrow.addEventListener('change', update)
    return () => {
      narrow.removeEventListener('change', update)
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      className="social__panel social__watch"
      ref={panel}
      aria-labelledby="social-watch-heading"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="social__watch-header">
        <h2 id="social-watch-heading">{heading}</h2>
        {status && (
          <span
            className={
              status === 'Live' ? 'social__status is-live' : 'social__status'
            }
            role="status"
          >
            {status}
          </span>
        )}
        <div className="social__watch-actions">
          {actions}
          <button
            type="button"
            className="icon-button social__close"
            onClick={onClose}
            ref={closeButton}
            aria-label="Close watch view"
          >
            <Icon icon={X} />
          </button>
        </div>
      </div>
      {children}
    </dialog>
  )
}
