import { HubConnectionState } from '@microsoft/signalr'
import type { RideCheerUpdate } from './contracts'
import { liveConnection } from './liveConnection'

export interface CheerBurst {
  key: number
  count: number
}

export class RiderCheers {
  count: number | null = null
  burst: CheerBurst | null = null
  private readonly hub = liveConnection()
  private disposed = false
  private ready = false
  private buffered = 0
  private burstKey = 0
  private burstTimer?: ReturnType<typeof setTimeout>
  private retry?: ReturnType<typeof setTimeout>
  private initialPublicationAt = performance.now()

  constructor(
    private readonly rideId: string,
    initialCount: number,
    private readonly changed: () => void,
  ) {
    this.count = initialCount
    this.hub.on('CheerChanged', ({ id, total }: RideCheerUpdate) => {
      if (id !== this.rideId || this.disposed) return
      if (this.ready) this.receive(total)
      else this.buffered = Math.max(total, this.buffered)
    })
    this.hub.onreconnecting(() => this.resetSubscription())
    this.hub.onreconnected(() => this.subscribe())
    this.hub.onclose(() => {
      this.resetSubscription()
      this.scheduleStart()
    })
    void this.start()
  }

  private async start() {
    if (this.disposed || this.hub.state !== HubConnectionState.Disconnected)
      return
    try {
      await this.hub.start()
      await this.subscribe()
    } catch {
      this.initialPublicationAt = -Infinity
      this.scheduleStart()
    }
  }

  private scheduleStart() {
    clearTimeout(this.retry)
    if (!this.disposed) this.retry = setTimeout(() => void this.start(), 5000)
  }

  private async subscribe() {
    if (this.disposed) return
    try {
      const count = await this.hub.invoke<number | null>(
        'SubscribeRider',
        this.rideId,
      )
      if (this.disposed) return
      if (count === null) {
        await this.hub.stop()
        return
      }
      // The first HTTP confirmation predates this subscription. Include fresh
      // cheers sent in that gap, then use reconnect snapshots as baselines.
      const firstSubscription =
        performance.now() - this.initialPublicationAt < 2000
      this.initialPublicationAt = -Infinity
      this.ready = true
      if (!firstSubscription) this.count = count
      this.receive(Math.max(count, this.buffered))
      this.buffered = 0
      this.changed()
    } catch {
      await this.hub.stop()
    }
  }

  private receive(total: number) {
    if (this.count === null || total <= this.count) return
    const added = total - this.count
    this.count = total
    if (this.burst) {
      this.burst = { ...this.burst, count: this.burst.count + added }
    } else {
      this.burst = { key: ++this.burstKey, count: added }
      this.burstTimer = setTimeout(() => {
        this.burst = null
        this.changed()
      }, 2000)
    }
    this.changed()
  }

  clearBurst() {
    clearTimeout(this.burstTimer)
    this.burst = null
  }

  private resetSubscription() {
    this.initialPublicationAt = -Infinity
    this.ready = false
    this.buffered = 0
    const hadBurst = this.burst !== null
    this.clearBurst()
    if (hadBurst && !this.disposed) this.changed()
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.retry)
    this.resetSubscription()
    void this.hub.stop()
  }
}
