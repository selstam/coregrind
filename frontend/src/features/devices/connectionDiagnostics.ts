import { AccountError, accountRequest } from '../../api/account'
import { buildInfo } from '../../app/buildInfo'

export type ConnectionIssue = {
  kind:
    | 'discoveryFailed'
    | 'gattConnectFailed'
    | 'sensorSetupFailed'
    | 'linkLost'
    | 'ftmsSetupFailed'
    | 'ftmsWriteFailed'
    | 'ftmsWriteTimeout'
    | 'ftmsAckTimeout'
    | 'ftmsRejected'
    | 'ftmsUnexpectedStatus'
    | 'trainerReadingsStale'
  profile?: 'fitnessMachine' | 'heartRate' | 'cyclingPower' | 'speedCadence'
  model?: 'stagesSb20' | 'kickrBike'
  opcode?: number
  result?: number
  errorType?: string
}

type Report = ConnectionIssue & {
  eventId: string
  occurredAtUtc: string
  sessionId?: string
  frontendBuildId: string
}

export class ConnectionDiagnostics {
  private owner: string | null = null
  private pending: Report[] = []
  private inFlight = false

  setOwner(owner: string | null) {
    if (owner === this.owner) return
    this.owner = owner
    this.pending = []
  }

  record(owner: string, issue: ConnectionIssue, sessionId?: string) {
    if (owner !== this.owner) return
    const occurredAtUtc = new Date().toISOString()
    const frontendBuildId = buildInfo.buildId
    console.warn('[CoreGrind Bluetooth]', {
      ...issue,
      occurredAtUtc,
      frontendBuildId,
    })
    if (this.pending.length === 24) this.pending.shift()
    this.pending.push({
      ...issue,
      eventId: crypto.randomUUID(),
      occurredAtUtc,
      sessionId,
      frontendBuildId,
    })
    void this.flush()
  }

  flush = async () => {
    const owner = this.owner
    if (
      !owner ||
      this.inFlight ||
      !this.pending.length ||
      navigator.onLine === false
    )
      return
    const queue = this.pending
    const events = queue.splice(0, 12)
    this.inFlight = true
    let retryLater = false
    try {
      const signal = AbortSignal.timeout(8000)
      const { token } = (await (
        await accountRequest('csrf', { signal })
      ).json()) as {
        token: string
      }
      if (queue !== this.pending) return
      await accountRequest('connection-diagnostics', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-TOKEN': token,
          'X-CoreGrind-Owner': owner,
        },
        body: JSON.stringify({ events }),
      })
    } catch (error) {
      retryLater =
        !(error instanceof AccountError) ||
        [0, 401, 429].includes(error.status) ||
        error.status >= 500
      if (retryLater && queue === this.pending) {
        queue.unshift(...events)
        if (queue.length > 24) queue.splice(0, queue.length - 24)
      }
    } finally {
      this.inFlight = false
      if (!retryLater || queue !== this.pending) void this.flush()
    }
  }
}
