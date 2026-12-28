import { HubConnectionState } from '@microsoft/signalr'
import { liveConnection, liveStaleMilliseconds } from './liveConnection'
import type {
  LivePowerPoint,
  LiveRideBatch,
  LiveRideList,
  LiveRideSnapshot,
  RideCheerCooldown,
  RideCheerResult,
  RideCheerUpdate,
} from './contracts'

export function applyLiveBatch(
  snapshot: LiveRideSnapshot,
  batch: LiveRideBatch,
): LiveRideSnapshot {
  if (snapshot.ended) return snapshot
  const frames = batch.frames.filter(
    ({ sequence }) => sequence > (snapshot.latest?.sequence ?? 0),
  )
  const latest = frames.at(-1) ?? snapshot.latest
  const cheerCount = Math.max(snapshot.cheerCount ?? 0, batch.cheerCount ?? 0)
  if (
    latest === snapshot.latest &&
    !batch.ended &&
    cheerCount === (snapshot.cheerCount ?? 0)
  )
    return snapshot
  const trace = snapshot.trace.concat(
    frames.flatMap(({ point }) => (point ? [point] : [])),
  )
  return {
    ...snapshot,
    latest,
    trace: compactTrace(trace),
    ended: batch.ended,
    cheerCount,
  }
}

function compactTrace(trace: LivePowerPoint[]) {
  if (trace.length <= 7200) return trace
  const compact = [trace[0]]
  for (let index = 1; index < trace.length - 1; index += 2) {
    const skipped = trace[index]
    const point = trace[index + 1]
    compact.push({
      ...point,
      breakBefore:
        point.breakBefore || skipped.breakBefore || skipped.powerWatts === null,
    })
  }
  if (compact.at(-1) !== trace.at(-1) && trace.length % 2 === 0)
    compact.push(trace[trace.length - 1])
  return compact
}

export interface ViewerState {
  list: LiveRideList | null
  watching: string | null
  snapshot: LiveRideSnapshot | null
  unavailable: boolean
  connected: boolean
  loading: boolean
  cheerReady: boolean
  cheerPending: boolean
  cheerCooldownUntil: number
  cheerError: string
}

export const initialViewerState: ViewerState = {
  list: null,
  watching: null,
  snapshot: null,
  unavailable: false,
  connected: false,
  loading: true,
  cheerReady: false,
  cheerPending: false,
  cheerCooldownUntil: 0,
  cheerError: '',
}

export class LiveViewer {
  private state = initialViewerState
  private disposed = false
  private retry?: ReturnType<typeof setTimeout>
  private watchQueue = Promise.resolve()
  private generation = 0
  private watchingSnapshot = false
  private awaitingRide = false
  private buffered: LiveRideBatch[] = []
  private bufferedCheers = 0
  private cheerRequest?: string
  private readonly hub = liveConnection()

  constructor(private readonly onChange: (state: ViewerState) => void) {
    this.hub.on('ListChanged', (list: LiveRideList) => this.receiveList(list))
    this.hub.on('RideChanged', (batch: LiveRideBatch) =>
      this.receiveRide(batch),
    )
    this.hub.on('RideUnavailable', (id: string) => {
      if (id !== this.state.watching) return
      this.generation++
      this.watchingSnapshot = false
      this.awaitingRide = true
      this.cheerRequest = undefined
      this.update({
        snapshot: null,
        unavailable: true,
        cheerReady: false,
        cheerPending: false,
        cheerCooldownUntil: 0,
        cheerError: '',
      })
    })
    this.hub.on('CheerChanged', ({ id, total }: RideCheerUpdate) => {
      if (id !== this.state.watching) return
      if (this.watchingSnapshot)
        this.bufferedCheers = Math.max(this.bufferedCheers, total)
      else if (!this.state.snapshot?.ended) this.receiveCheer(total)
    })
    this.hub.on(
      'CheerCooldown',
      ({ id, cooldownMilliseconds }: RideCheerCooldown) => {
        if (id === this.state.watching)
          this.update({
            cheerCooldownUntil: Math.max(
              this.state.cheerCooldownUntil,
              Date.now() + cooldownMilliseconds,
            ),
          })
      },
    )
    this.hub.onreconnecting(() => this.lostConnection())
    this.hub.onreconnected(() => this.subscribe())
    this.hub.onclose(() => {
      this.lostConnection()
      this.scheduleStart()
    })
    void this.start()
  }

  private update(patch: Partial<ViewerState>) {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    this.onChange(this.state)
  }

  private async start() {
    try {
      await this.hub.start()
      await this.subscribe()
    } catch {
      this.update({ loading: false })
      this.scheduleStart()
    }
  }

  private scheduleStart() {
    clearTimeout(this.retry)
    if (!this.disposed)
      this.retry = setTimeout(() => {
        void this.start()
      }, 5000)
  }

  private lostConnection() {
    this.generation++
    this.update({ connected: false, loading: false, cheerReady: false })
  }

  private async subscribe() {
    if (this.disposed) return
    // A restarted server begins its list revision again.
    this.update({ list: null })
    try {
      this.receiveList(await this.hub.invoke<LiveRideList>('Subscribe'))
      this.update({ connected: true, loading: false })
      this.requestWatch()
    } catch {
      // Stop after a failed subscription so the next start has a fresh connection.
      await this.hub.stop()
    }
  }

  private receiveList(list: LiveRideList) {
    if (list.revision < (this.state.list?.revision ?? -1)) return
    this.update({ list })
    if (
      this.awaitingRide &&
      this.state.connected &&
      list.rides.some((ride) => ride.id === this.state.watching)
    )
      this.requestWatch()
  }

  watch(id: string | null) {
    if (this.state.watching === id) return
    this.cheerRequest = undefined
    this.update({
      watching: id,
      snapshot: null,
      unavailable: false,
      cheerReady: false,
      cheerPending: false,
      cheerCooldownUntil: 0,
      cheerError: '',
    })
    this.requestWatch()
  }

  private requestWatch() {
    const generation = ++this.generation
    const id = this.state.watching
    this.buffered = []
    this.bufferedCheers = 0
    this.awaitingRide = false
    this.watchingSnapshot = id !== null
    this.watchQueue = this.watchQueue.then(async () => {
      if (
        this.disposed ||
        generation !== this.generation ||
        this.hub.state !== HubConnectionState.Connected
      )
        return
      try {
        const snapshot = await this.hub.invoke<LiveRideSnapshot | null>(
          'Watch',
          id,
        )
        if (generation !== this.generation || this.disposed) return
        this.awaitingRide = snapshot === null && id !== null
        const previous = this.state.snapshot
        const base =
          snapshot?.ended && previous
            ? { ...previous, ended: true, cheerCount: snapshot.cheerCount }
            : snapshot
        this.watchingSnapshot = false
        if (base)
          this.update({
            snapshot: this.buffered.reduce(applyLiveBatch, {
              ...base,
              cheerCount: Math.max(
                base.cheerCount ?? 0,
                previous?.cheerCount ?? 0,
                this.bufferedCheers,
              ),
            }),
            unavailable: false,
            cheerReady: snapshot?.canCheer === true && !snapshot.ended,
            cheerCooldownUntil: Math.max(
              this.state.cheerCooldownUntil,
              Date.now() + (snapshot?.cooldownMilliseconds ?? 0),
            ),
          })
        else
          this.update({
            snapshot: null,
            unavailable: id !== null,
            cheerReady: false,
          })
        const arrivedDuringSnapshot = this.buffered.length > 0
        this.buffered = []
        if (this.awaitingRide && arrivedDuringSnapshot) this.requestWatch()
      } catch {
        if (generation === this.generation && !this.disposed)
          await this.hub.stop()
      }
    })
  }

  private receiveCheer(total: number) {
    const snapshot = this.state.snapshot
    if (snapshot && total > (snapshot.cheerCount ?? 0))
      this.update({ snapshot: { ...snapshot, cheerCount: total } })
  }

  async cheer() {
    const {
      watching,
      snapshot,
      connected,
      cheerReady,
      cheerPending,
      cheerCooldownUntil,
    } = this.state
    const now = Date.now()
    if (
      !watching ||
      !connected ||
      !cheerReady ||
      cheerPending ||
      cheerCooldownUntil > now ||
      !snapshot?.latest ||
      snapshot.ended ||
      now - Date.parse(snapshot.latest.updatedAtUtc) >= liveStaleMilliseconds
    )
      return

    const request = this.cheerRequest ?? crypto.randomUUID()
    this.cheerRequest = request
    this.update({ cheerPending: true, cheerError: '' })
    try {
      const result = await this.hub.invoke<RideCheerResult>(
        'Cheer',
        watching,
        request,
      )
      if (this.disposed || this.cheerRequest !== request) return
      if (result.total !== null) this.receiveCheer(result.total)
      this.update({
        cheerPending: false,
        cheerCooldownUntil: Math.max(
          this.state.cheerCooldownUntil,
          Date.now() + result.cooldownMilliseconds,
        ),
        cheerError:
          result.status === 'unavailable'
            ? 'Cheer unavailable. Try again when the ride is live.'
            : '',
      })
      this.cheerRequest = undefined
    } catch {
      if (this.disposed || this.cheerRequest !== request) return
      this.update({
        cheerPending: false,
        cheerError: 'Could not send cheer. Try again.',
      })
    }
  }

  private receiveRide(batch: LiveRideBatch) {
    if (batch.id !== this.state.watching) return
    if (this.watchingSnapshot) {
      this.buffered.push(batch)
      if (this.buffered.length > 32) this.buffered.shift()
    } else if (this.awaitingRide || !this.state.snapshot) {
      this.requestWatch()
    } else {
      this.update({ snapshot: applyLiveBatch(this.state.snapshot, batch) })
    }
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.retry)
    void this.hub.stop()
  }
}
