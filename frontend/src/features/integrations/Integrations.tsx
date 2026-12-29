import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  changeStrava,
  deliveriesKey,
  fetchDeliveries,
  fetchStrava,
  integrationKey,
  sendToStrava,
  stravaKey,
  type ActivityDelivery,
} from '../../api/integrations'
import { activityFitUrl } from '../../api/activities'
import coreGrindIcon from '../../assets/brand/coregrind-app-icon-dark.png'
import stravaIcon from '../../assets/brand/strava-icon.png'
import { useSession } from '../account/SessionProvider'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import './integrations.css'
import { Check } from 'lucide-react'
import { Icon } from '../../components/Icon'

const connectionMessages: Record<string, string> = {
  connected: 'Strava connected.',
  cancelled: 'Strava connection was cancelled.',
  expired: 'The connection request expired. Start again from Settings.',
  permission: 'Allow activity uploads in Strava to connect.',
  failed: 'Could not connect to Strava. Try again.',
  disconnectFirst:
    'Disconnect the current Strava account before connecting another.',
  inUse: 'That Strava account is already linked to another CoreGrind account.',
}

const deliveryLabels: Record<ActivityDelivery['state'], string> = {
  notSent: 'Ready to send',
  queued: 'Queued',
  submitting: 'Sending…',
  processing: 'Processing on Strava…',
  sent: 'Sent',
  failed: 'Upload failed',
  needsConnection: 'Connection needed',
  unconfirmed: 'Upload could not be confirmed',
}

function DestinationIcon({
  destination,
}: {
  destination: 'coregrind' | 'strava'
}) {
  return (
    <img
      className="integration-icon"
      src={destination === 'coregrind' ? coreGrindIcon : stravaIcon}
      width={36}
      height={36}
      alt=""
    />
  )
}

export function IntegrationSettings() {
  const { session } = useSession()
  const ownerId = session!.id
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const outcome = params.get('strava')
  const query = useQuery({
    queryKey: stravaKey(ownerId),
    queryFn: ({ signal }) => fetchStrava(ownerId, signal),
    retry: false,
  })
  const change = useMutation({
    mutationFn: (action: 'connect' | 'disconnect') =>
      changeStrava(ownerId, action),
    onMutate: () => {
      if (!outcome) return
      const next = new URLSearchParams(params)
      next.delete('strava')
      setParams(next, { replace: true })
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: [...integrationKey, ownerId] })
    },
  })

  return (
    <section
      className="studio-panel integration-panel"
      aria-label="Connected services"
    >
      <div className="integration-row">
        <DestinationIcon destination="strava" />
        <div>
          <strong>Strava</strong>
          <p>
            {query.isPending
              ? 'Checking connection…'
              : query.error
                ? 'Connection status unavailable'
                : query.data?.available
                  ? query.data.connected
                    ? 'Connected. Send individual rides from activity details.'
                    : 'Connect to send individual rides to Strava.'
                  : 'Strava is not configured on this server.'}
          </p>
        </div>
        {query.data?.available && (
          <Button
            type="button"
            variant="secondary"
            disabled={change.isPending}
            onClick={() =>
              change.mutate(query.data.connected ? 'disconnect' : 'connect')
            }
          >
            {query.data.connected ? 'Disconnect' : 'Connect Strava'}
          </Button>
        )}
      </div>
      {query.data?.available && (
        <p>
          CoreGrind stores the Strava account ID and upload credentials you
          authorize. Sending shares the ride name, timing and physical sensor
          readings with Strava. Disconnect to revoke access and remove Strava
          identifiers from CoreGrind.
        </p>
      )}
      {outcome && Object.hasOwn(connectionMessages, outcome) && (
        <p role="status">{connectionMessages[outcome]}</p>
      )}
      {query.error ? (
        <StateMessage
          kind="error"
          inset
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        change.error && (
          <p className="studio-error" role="alert">
            {change.error.message}
          </p>
        )
      )}
    </section>
  )
}

const pendingStates: ActivityDelivery['state'][] = [
  'queued',
  'submitting',
  'processing',
]

/** How long the button shows "Success" or "Failure" after an upload it watched finishes. */
export const stravaOutcomeMs = 2500

export type StravaOutcome = 'success' | 'failure'

export interface StravaButtonState {
  label: string
  disabled: boolean
  tone?: 'busy' | StravaOutcome
}

/**
 * The compact Strava action shows its whole progress in the button: Sync to Strava → Queued → Uploading → Success
 * (then the "Synced to Strava" badge) or Failure → Retry. It stays disabled from the click until the upload ends.
 */
export function stravaButtonState(
  state: ActivityDelivery['state'],
  sending: boolean,
  outcome: StravaOutcome | null,
): StravaButtonState {
  if (outcome === 'success') return { label: 'Success', disabled: true, tone: 'success' }
  if (outcome === 'failure') return { label: 'Failure', disabled: true, tone: 'failure' }
  if (state === 'submitting' || state === 'processing')
    return { label: 'Uploading', disabled: true, tone: 'busy' }
  if (sending || state === 'queued') return { label: 'Queued', disabled: true, tone: 'busy' }
  if (state === 'unconfirmed') return { label: 'Not confirmed', disabled: true }
  if (state === 'notSent') return { label: 'Sync to Strava', disabled: false }
  return { label: 'Retry', disabled: false }
}

export function StravaSyncButton({
  delivery,
  sending,
  sendError,
  onSend,
}: {
  delivery: ActivityDelivery
  sending: boolean
  sendError: Error | null
  onSend: () => void
}) {
  const { state } = delivery
  const busy = sending || pendingStates.includes(state)
  const wasBusy = useRef(busy)
  const [outcome, setOutcome] = useState<StravaOutcome | null>(null)
  useEffect(() => {
    if (wasBusy.current && !busy) {
      setOutcome(state === 'sent' ? 'success' : state === 'unconfirmed' ? null : 'failure')
    }
    wasBusy.current = busy
  }, [busy, state])
  useEffect(() => {
    if (!outcome) return
    const timer = setTimeout(() => setOutcome(null), stravaOutcomeMs)
    return () => clearTimeout(timer)
  }, [outcome])

  if (state === 'sent' && !outcome)
    return (
      <span className="activity-delivery__strava-sent" role="status">
        <span><Icon icon={Check} size="small" /></span>
        <img src={stravaIcon} alt="Strava" />
        <span>Synced to Strava</span>
      </span>
    )
  const button = stravaButtonState(state, sending, outcome)
  const reason =
    state === 'unconfirmed'
      ? 'The upload could not be confirmed. Check your Strava activities for this ride.'
      : state === 'failed' || state === 'needsConnection' || sendError
        ? (sendError?.message ?? delivery.failureReason ?? undefined)
        : undefined
  return (
    <Button
      variant="primary"
      className="activity-delivery__strava-button"
      data-tone={button.tone}
      disabled={button.disabled}
      aria-busy={button.tone === 'busy'}
      title={reason}
      onClick={onSend}
    >
      {button.label}
    </Button>
  )
}

export function ActivityDestinations({
  ownerId,
  id,
  compact = false,
}: {
  ownerId: string
  id: string
  compact?: boolean
}) {
  const client = useQueryClient()
  const key = deliveriesKey(ownerId, id)
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchDeliveries(ownerId, id, signal),
    refetchInterval: ({ state }) =>
      state.data?.destinations.some(({ state }) =>
        pendingStates.includes(state),
      )
        ? 2500
        : false,
    retry: false,
  })
  const send = useMutation({
    mutationFn: () => sendToStrava(ownerId, id),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: key })
    },
  })

  return (
    <section className={compact ? 'activity-delivery' : 'studio-panel integration-panel'}>
      {!compact && <h2>Sync &amp; exports</h2>}
      {!compact && <div className="integration-row">
        <DestinationIcon destination="coregrind" />
        <div><strong>CoreGrind</strong><p>Saved</p></div>
        <ButtonLink variant="secondary" href={activityFitUrl(id)} download>Download FIT</ButtonLink>
      </div>}
      {query.data?.destinations.map((delivery) =>
        delivery.destination === 'strava' ? (
          compact ? (
            delivery.connection === 'connected' && delivery.available ? (
              <div className="activity-delivery__strava" key="strava" aria-live="polite">
                <StravaSyncButton
                  delivery={delivery}
                  sending={send.isPending}
                  sendError={send.error}
                  onSend={() => send.mutate()}
                />
              </div>
            ) : null
          ) : (
            <StravaDelivery key="strava" delivery={delivery} busy={send.isPending} onSend={() => send.mutate()} />
          )
        ) : null,
      )}
      {query.isPending && !compact && (
        <StateMessage kind="loading" inset message="Checking delivery status…" />
      )}
      {/* The compact button reports its own send failures. */}
      {query.error ? (
        <StateMessage
          kind="error"
          inset
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        !compact &&
        send.error && (
          <p className="studio-error" role="alert">
            {send.error.message}
          </p>
        )
      )}
    </section>
  )
}

function StravaDelivery({
  delivery,
  busy,
  onSend,
}: {
  delivery: ActivityDelivery
  busy: boolean
  onSend: () => void
}) {
  const {
    state,
    connection,
    available,
    activityUrl,
    checkingExistingUpload,
    failureReason,
  } = delivery
  const actionable =
    state === 'notSent' || state === 'failed' || state === 'needsConnection'
  const canAct = actionable && available
  const label =
    state === 'notSent' && connection === 'disconnected'
      ? 'Not connected'
      : deliveryLabels[state]
  return (
    <div className="integration-row">
      <DestinationIcon destination="strava" />
      <div>
        <strong>Strava</strong>
        <p role="status">{label}</p>
        {state === 'failed' && (
          <p>
            {failureReason ?? 'The reason was not recorded for this attempt.'}
          </p>
        )}
        {state === 'unconfirmed' && (
          <p>Check your Strava activities for this ride.</p>
        )}
        {canAct && connection === 'differentAccount' && (
          <p>Reconnect the original Strava account.</p>
        )}
      </div>
      {activityUrl && (
        <ButtonLink
          variant="secondary"
          href={activityUrl}
          target="_blank"
          rel="noreferrer"
        >
          View on Strava
        </ButtonLink>
      )}
      {canAct && connection !== 'connected' && (
        <ButtonLink variant="secondary" to="/settings/integrations">
          Manage connection
        </ButtonLink>
      )}
      {canAct && connection === 'connected' && (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={onSend}
        >
          {busy
            ? 'Requesting…'
            : state === 'notSent'
              ? 'Send to Strava'
              : checkingExistingUpload
                ? 'Check Strava again'
                : 'Retry Strava upload'}
        </Button>
      )}
    </div>
  )
}
