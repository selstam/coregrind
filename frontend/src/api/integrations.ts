import { AccountError, accountRequest } from './account'

export const integrationKey = ['integrations'] as const
export const stravaKey = (ownerId: string) =>
  [...integrationKey, ownerId, 'strava'] as const
export const deliveriesKey = (ownerId: string, activityId: string) =>
  [...integrationKey, ownerId, 'deliveries', activityId] as const

export interface StravaConnection {
  available: boolean
  connected: boolean
}

export interface ActivityDelivery {
  destination: string
  available: boolean
  state:
    | 'notSent'
    | 'queued'
    | 'submitting'
    | 'processing'
    | 'sent'
    | 'failed'
    | 'needsConnection'
    | 'unconfirmed'
  connection: 'disconnected' | 'differentAccount' | 'connected'
  activityUrl: string | null
  checkingExistingUpload: boolean
  failureReason: string | null
}

const settingsPath = 'integrations/strava'
const activityPath = (id: string) =>
  `/api/v1/activities/${encodeURIComponent(id)}/deliveries`

async function mutationHeaders(ownerId: string) {
  const { token } = (await (await accountRequest('csrf')).json()) as {
    token: string
  }
  return { 'X-CSRF-TOKEN': token, 'X-CoreGrind-Owner': ownerId }
}

export async function fetchStrava(
  ownerId: string,
  signal: AbortSignal,
): Promise<StravaConnection> {
  const response = await accountRequest(settingsPath, {
    headers: { 'X-CoreGrind-Owner': ownerId },
    signal,
  })
  return response.json()
}

export async function changeStrava(
  ownerId: string,
  action: 'connect' | 'disconnect',
) {
  const response = await accountRequest(`${settingsPath}/${action}`, {
    method: 'POST',
    headers: await mutationHeaders(ownerId),
  })
  if (action === 'connect') {
    const { authorizeUrl } = (await response.json()) as { authorizeUrl: string }
    window.location.assign(authorizeUrl)
  }
}

async function deliveryRequest(
  ownerId: string,
  id: string,
  signal?: AbortSignal,
  send = false,
) {
  const headers = send
    ? await mutationHeaders(ownerId)
    : { 'X-CoreGrind-Owner': ownerId }
  const response = await fetch(`${activityPath(id)}${send ? '/strava' : ''}`, {
    method: send ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers,
    signal,
  })
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      title?: string
    } | null
    throw new AccountError(
      response.status,
      problem?.title ?? 'Could not load or update activity deliveries.',
    )
  }
  return response
}

export async function fetchDeliveries(
  ownerId: string,
  id: string,
  signal: AbortSignal,
): Promise<{ destinations: ActivityDelivery[] }> {
  return (await deliveryRequest(ownerId, id, signal)).json()
}

export async function sendToStrava(ownerId: string, id: string) {
  await deliveryRequest(ownerId, id, undefined, true)
}
