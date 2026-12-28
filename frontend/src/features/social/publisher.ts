import {
  effectiveSessionTarget,
  targetAt,
  type Target,
} from '@coregrind/workout-core'
import { trainingPowerZone } from '../training/presentation'
import { RiderCheers } from './riderCheers'
import type {
  RidePlan,
  RideProgress,
  RideTarget,
  TargetSegment,
} from './contracts'

type Publication = Omit<RideProgress, 'state'> & {
  state: RideProgress['state'] | 'finished'
}

const samePhase = (update: Publication, previous?: Publication) =>
  update.state === previous?.state &&
  update.interval?.index === previous.interval?.index

interface RideIdentity {
  id: string
  ownerId: string
  startedAtUtc: string
  plan: () => RidePlan
}

export function liveTargetWatts(
  target: Target | undefined,
  fraction: number,
  ftpWatts: number | null,
  intensityPercent: number,
): number | null {
  const resolved = effectiveSessionTarget(
    target,
    fraction,
    ftpWatts,
    intensityPercent,
  )
  return resolved?.unit === 'watts' ? targetAt(resolved, fraction) : null
}

export function liveTargetSegment(
  endSeconds: number,
  target: Target | undefined,
  ftpWatts: number | null,
  intensityPercent: number,
): TargetSegment {
  const startWatts = liveTargetWatts(target, 0, ftpWatts, intensityPercent)
  const endWatts = liveTargetWatts(target, 1, ftpWatts, intensityPercent)
  return {
    endSeconds,
    startWatts,
    endWatts,
    ...(startWatts !== null &&
      ftpWatts !== null && {
        zone: trainingPowerZone(startWatts / ftpWatts),
      }),
  }
}

export function liveIntervalTarget(
  target: Target | undefined,
  fraction: number,
  ftpWatts: number | null = null,
  intensityPercent = 100,
): RideTarget | null {
  const resolved = effectiveSessionTarget(
    target,
    fraction,
    ftpWatts,
    intensityPercent,
  )
  if (!resolved) return null
  const minimum = resolved.minimum ?? resolved.target
  const maximum = resolved.maximum ?? resolved.target
  return minimum === undefined || maximum === undefined
    ? null
    : {
        unit: resolved.unit ?? 'rpm',
        minimum,
        maximum,
      }
}

function nextSequence(last: number) {
  const key = 'coregrind:live-sequence'
  const now = Math.max(last + 1, Date.now())
  try {
    const stored = Number(localStorage.getItem(key))
    const sequence = Math.max(
      now,
      Number.isSafeInteger(stored) ? stored + 1 : 0,
    )
    localStorage.setItem(key, String(sequence))
    return sequence
  } catch {
    return now
  }
}

/** Sends only the latest local state. No workout operation awaits this class. */
export class LiveRidePublisher {
  private active?: RidePublication
  private readonly endings = new Map<string, RidePublication>()

  constructor(private readonly onCheers: () => void = () => {}) {}

  watcherCount(id: string) {
    return this.active?.id === id ? this.active.watcherCount : null
  }

  cheerCount(id: string) {
    const ride = this.active?.id === id ? this.active : this.endings.get(id)
    return ride?.cheerCount ?? null
  }

  cheerBurst(id: string) {
    return this.active?.id === id ? this.active.cheerBurst : null
  }

  clearCheerBurst() {
    this.active?.clearCheerBurst()
  }

  observe(identity: RideIdentity, progress: Publication) {
    if (this.endings.has(identity.id)) return
    if (this.active?.id !== identity.id) {
      this.active?.dispose()
      this.active = new RidePublication(identity, this.onCheers)
    }
    const ride = this.active
    if (progress.state === 'finished') {
      this.active = undefined
      if (this.endings.size >= 16) {
        const oldest = this.endings.keys().next().value!
        this.endings.get(oldest)?.dispose()
        this.endings.delete(oldest)
      }
      this.endings.set(ride.id, ride)
    }
    ride.observe(progress)
  }

  reconnect() {
    this.active?.reconnect()
    this.endings.forEach((ride) => ride.reconnect())
  }

  stop() {
    this.active?.dispose()
    this.active = undefined
    this.endings.forEach((ride) => ride.dispose())
    this.endings.clear()
  }
}

class RidePublication {
  private latest?: Publication
  private sequence = 0
  private lastAttempt = -Infinity
  private lastSent?: Publication
  private lastCount?: { value: number; receivedAt: number }
  private inFlight = false
  private registered = false
  private token?: string
  private abort = new AbortController()
  private retry?: ReturnType<typeof setTimeout>
  private cheers?: RiderCheers
  private lastCheerCount: number | null = null

  constructor(
    private readonly identity: RideIdentity,
    private readonly onCheers: () => void,
  ) {}

  get id() {
    return this.identity.id
  }

  get watcherCount() {
    return this.lastCount &&
      performance.now() - this.lastCount.receivedAt < 8000
      ? this.lastCount.value
      : null
  }

  get cheerCount() {
    const liveCount = this.cheers?.count
    return liveCount == null
      ? this.lastCheerCount
      : Math.max(liveCount, this.lastCheerCount ?? 0)
  }

  get cheerBurst() {
    return this.cheers?.burst ?? null
  }

  clearCheerBurst() {
    this.cheers?.clearBurst()
  }

  observe(update: Publication) {
    this.latest = update
    if (update.state === 'finished') this.stopCheerFeed()
    this.send()
  }

  reconnect() {
    clearTimeout(this.retry)
    this.lastAttempt = -Infinity
    this.send()
  }

  dispose() {
    this.stopCheerFeed()
    this.abort.abort()
    clearTimeout(this.retry)
  }

  private stopCheerFeed() {
    this.lastCheerCount = this.cheerCount
    this.cheers?.dispose()
    this.cheers = undefined
  }

  private send() {
    const update = this.latest
    if (
      !update ||
      this.inFlight ||
      this.abort.signal.aborted ||
      (samePhase(update, this.lastSent) &&
        performance.now() - this.lastAttempt < 2000)
    )
      return
    this.inFlight = true
    this.lastSent = update
    this.lastAttempt = performance.now()
    this.sequence = nextSequence(this.sequence)
    void this.post(update)
      .catch(() => false)
      .then((accepted) => {
        this.inFlight = false
        if (this.abort.signal.aborted) return
        if (!samePhase(update, this.latest)) {
          this.send()
        } else if (update.state === 'finished') {
          if (accepted) this.dispose()
          else this.retry = setTimeout(() => this.reconnect(), 5000)
        }
      })
  }

  private async post(update: Publication): Promise<boolean> {
    const signal = AbortSignal.any([
      this.abort.signal,
      AbortSignal.timeout(4500),
    ])
    if (!this.token) {
      const csrf = await fetch('/api/v1/account/csrf', {
        cache: 'no-store',
        signal,
      })
      if (!csrf.ok) return false
      const { token } = (await csrf.json()) as { token: string }
      this.token = token
    }
    const send = (registering: boolean) =>
      fetch(`/api/v1/social/rides/${this.id}`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-TOKEN': this.token!,
          'X-CoreGrind-Owner': this.identity.ownerId,
        },
        body: JSON.stringify({
          ...update,
          startedAtUtc: this.identity.startedAtUtc,
          sequence: this.sequence,
          plan: registering ? this.identity.plan() : null,
        }),
      })
    const register = update.state !== 'finished' && !this.registered
    let response = await send(register)
    if (response.status === 404 && !register && update.state !== 'finished') {
      this.registered = false
      response = await send(true)
    }
    if (
      response.status === 400 ||
      response.status === 401 ||
      response.status === 403
    )
      this.token = undefined
    if (response.ok && update.state !== 'finished') {
      this.registered = true
      const count = response.headers.get('X-CoreGrind-Watcher-Count')
      const value = Number(count)
      this.lastCount =
        count !== null && /^\d+$/.test(count) && Number.isSafeInteger(value)
          ? { value, receivedAt: performance.now() }
          : undefined
    }
    if (response.ok) {
      const header = response.headers.get('X-CoreGrind-Cheer-Count')
      if (
        header !== null &&
        /^\d+$/.test(header) &&
        Number.isSafeInteger(Number(header))
      ) {
        this.lastCheerCount = Math.max(this.lastCheerCount ?? 0, Number(header))
        if (this.latest?.state !== 'finished') {
          this.cheers ??= new RiderCheers(
            this.id,
            Number(header),
            this.onCheers,
          )
        } else if (update.state === 'finished') {
          this.onCheers()
        }
      }
    }
    return response.ok
  }
}
