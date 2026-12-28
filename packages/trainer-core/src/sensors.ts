export const sensorMetrics = [
  'powerWatts',
  'heartRateBpm',
  'cadenceRpm',
  'speedMetersPerSecond',
] as const
export type SensorMetric = (typeof sensorMetrics)[number]
export interface SensorSource {
  id: string
  name: string
  kind: 'virtual' | 'physical'
  metrics: SensorMetric[]
}
export interface SensorReading {
  sourceId: string
  observedAtUtc: string
  monotonicMilliseconds: number
  powerWatts: number | null
  heartRateBpm: number | null
  cadenceRpm: number | null
  speedMetersPerSecond?: number | null
}
export interface SensorDevice {
  readonly source: SensorSource
  readonly batteryPercent?: number | null
  readonly wheelCircumferenceMeters?: number | null
  readonly trainerCapabilities?: {
    reportsDistance: boolean
    targetPower: {
      minimumWatts: number
      maximumWatts: number
      incrementWatts: number
    } | null
  }
  readonly trainerDistanceMeters?: number | null
  readonly reconnect?: {
    delaysMilliseconds: readonly number[]
    shouldRetry(error: unknown): boolean
  }
  connect(
    receive: (reading: SensorReading) => void,
    connectionLost?: () => void,
  ): Promise<void>
  disconnect(): Promise<void>
}
export interface SensorClock {
  nowMilliseconds(): number
  utcNow(): string
}
export const sensorFreshnessMilliseconds = 2500

/** One selected device; asynchronous lifecycle and sample validation are UI-independent. */
export class SensorConnection {
  private device: SensorDevice | null = null
  private generation = 0
  private pending = Promise.resolve()
  private lastMilliseconds = -Infinity
  private reading: SensorReading | null = null
  state:
    'disconnected' | 'connecting' | 'connected' | 'disconnecting' | 'error' =
    'disconnected'
  error = ''
  get source() {
    return this.device?.source ?? null
  }
  get lastObservedAtUtc() {
    return this.reading?.observedAtUtc ?? null
  }
  constructor(
    private clock: SensorClock,
    private changed: () => void,
    private receive: (reading: SensorReading) => void,
    private connectionLost: () => void = () => {},
  ) {}
  latest() {
    return this.state === 'connected' &&
      this.reading &&
      this.clock.nowMilliseconds() - this.reading.monotonicMilliseconds <=
        sensorFreshnessMilliseconds
      ? this.reading
      : null
  }
  private serialize(action: () => Promise<void>) {
    const operation = this.pending.catch(() => {}).then(action)
    this.pending = operation
    return operation
  }
  connect(device: SensorDevice, receive = this.receive) {
    return this.serialize(async () => {
      await this.detach()
      const generation = ++this.generation
      this.device = device
      this.state = 'connecting'
      this.error = ''
      this.lastMilliseconds = -Infinity
      this.changed()
      try {
        // Validate advertised capabilities rather than assuming a protocol/device shape.
        if (
          !device.source.id ||
          !device.source.metrics.length ||
          device.source.metrics.some(
            (metric) => !sensorMetrics.includes(metric),
          )
        )
          throw new Error(
            'The sensor did not advertise supported measurements.',
          )
        const accept = (input: SensorReading) => {
          const now = this.clock.nowMilliseconds()
          if (
            generation !== this.generation ||
            input.sourceId !== device.source.id ||
            !Number.isFinite(input.monotonicMilliseconds) ||
            input.monotonicMilliseconds <= this.lastMilliseconds ||
            input.monotonicMilliseconds > now ||
            now - input.monotonicMilliseconds > sensorFreshnessMilliseconds ||
            !Number.isFinite(Date.parse(input.observedAtUtc))
          )
            return
          const value = (
            metric: SensorMetric,
            maximum: number,
            minimum = 0,
          ) => {
            const v = input[metric]
            return device.source.metrics.includes(metric) &&
              v != null &&
              Number.isFinite(v) &&
              v >= minimum &&
              v <= maximum
              ? v
              : null
          }
          this.lastMilliseconds = input.monotonicMilliseconds
          this.reading = {
            sourceId: device.source.id,
            monotonicMilliseconds: input.monotonicMilliseconds,
            observedAtUtc: input.observedAtUtc,
            powerWatts: value('powerWatts', 5000),
            heartRateBpm: value('heartRateBpm', 255, 1),
            cadenceRpm: value('cadenceRpm', 300),
            ...(device.source.metrics.includes('speedMetersPerSecond') && {
              speedMetersPerSecond: value('speedMetersPerSecond', 30),
            }),
          }
          receive(this.reading)
          this.changed()
        }
        await device.connect(accept, () => {
          if (generation !== this.generation || this.state !== 'connected')
            return
          this.generation++
          this.reading = null
          this.device = null
          this.state = 'error'
          this.error = 'Sensor connection lost. Reconnect to resume readings.'
          this.connectionLost()
          this.changed()
        })
        this.state = 'connected'
      } catch (error) {
        this.generation++
        try {
          await device.disconnect()
        } catch {
          /* Preserve original connection failure. */
        }
        this.reading = null
        this.device = null
        this.state = 'error'
        this.error = (error as Error).message
        throw error
      } finally {
        this.changed()
      }
    })
  }
  disconnect(expectedDevice?: SensorDevice) {
    return this.serialize(async () => {
      if (expectedDevice && this.device !== expectedDevice) return
      await this.detach()
    })
  }
  private async detach() {
    this.generation++
    const device = this.device
    this.reading = null
    this.device = null
    if (!device) {
      this.state = 'disconnected'
      this.error = ''
      this.changed()
      return
    }
    this.state = 'disconnecting'
    this.changed()
    try {
      await device.disconnect()
      this.state = 'disconnected'
      this.error = ''
    } catch (error) {
      this.state = 'error'
      this.error = (error as Error).message
      throw error
    } finally {
      this.changed()
    }
  }
}

/** A passive virtual device: same contract as future Bluetooth adapters, no trainer control. */
export class VirtualSensorDevice implements SensorDevice {
  readonly source: SensorSource
  private timer: ReturnType<typeof setInterval> | undefined
  constructor(
    private clock: SensorClock,
    source: SensorSource = virtualSensorSources[0],
  ) {
    this.source = { ...source, metrics: [...source.metrics] }
  }
  async connect(receive: (reading: SensorReading) => void) {
    await this.disconnect()
    const start = this.clock.nowMilliseconds()
    const sample = () => {
      const now = this.clock.nowMilliseconds()
      const seconds = (now - start) / 1000
      receive({
        sourceId: this.source.id,
        monotonicMilliseconds: now,
        observedAtUtc: this.clock.utcNow(),
        powerWatts: this.source.metrics.includes('powerWatts')
          ? Math.round(
              190 + 22 * Math.sin(seconds / 7) + 8 * Math.sin(seconds / 2),
            )
          : null,
        heartRateBpm: this.source.metrics.includes('heartRateBpm')
          ? Math.round(142 + 9 * Math.sin(seconds / 29))
          : null,
        cadenceRpm: this.source.metrics.includes('cadenceRpm')
          ? Math.round(88 + 5 * Math.sin(seconds / 11))
          : null,
      })
    }
    sample()
    this.timer = setInterval(sample, 1000)
  }
  async disconnect() {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
  }
}

export const virtualSensorSources: readonly SensorSource[] = [
  {
    id: 'coregrind-virtual-sensors-v1',
    name: 'CoreGrind virtual multisensor',
    kind: 'virtual',
    metrics: ['powerWatts', 'heartRateBpm', 'cadenceRpm'],
  },
  {
    id: 'coregrind-virtual-power-v1',
    name: 'Virtual power meter',
    kind: 'virtual',
    metrics: ['powerWatts'],
  },
  {
    id: 'coregrind-virtual-heart-rate-v1',
    name: 'Virtual heart-rate monitor',
    kind: 'virtual',
    metrics: ['heartRateBpm'],
  },
  {
    id: 'coregrind-virtual-cadence-v1',
    name: 'Virtual cadence sensor',
    kind: 'virtual',
    metrics: ['cadenceRpm'],
  },
]
