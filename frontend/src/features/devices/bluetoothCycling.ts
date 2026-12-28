import {
  sensorFreshnessMilliseconds,
  type SensorMetric,
} from '@coregrind/trainer-core'
import { optionalGatt, type GattServer } from './bluetoothGatt'

export const cyclingPowerService = 'cycling_power'
export const speedCadenceService = 'cycling_speed_and_cadence'
export type CyclingProfile = 'cyclingPower' | 'speedCadence'

export const wheelCircumferenceMinimumMeters = 0.5
export const wheelCircumferenceMaximumMeters = 4
export function validWheelCircumference(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= wheelCircumferenceMinimumMeters &&
    value <= wheelCircumferenceMaximumMeters
  )
}

interface RevolutionEvent {
  revolutions: number
  ticks: number
}

interface CyclingMeasurement {
  powerWatts: number | null
  wheel?: RevolutionEvent
  crank?: RevolutionEvent
}

const wheelEvent = (value: DataView, offset: number): RevolutionEvent => ({
  revolutions: value.getUint32(offset, true),
  ticks: value.getUint16(offset + 4, true),
})
const crankEvent = (value: DataView, offset: number): RevolutionEvent => ({
  revolutions: value.getUint16(offset, true),
  ticks: value.getUint16(offset + 2, true),
})

export function decodeCyclingPower(value: DataView): CyclingMeasurement | null {
  if (value.byteLength < 4) return null
  const flags = value.getUint16(0, true)
  if (flags & 0xe000) return null
  // Reference and offset-compensation bits carry no payload.
  const widths = [1, 0, 2, 0, 6, 4, 4, 4, 3, 2, 2, 2]
  let length = 4
  for (let bit = 0; bit < widths.length; bit++)
    if (flags & (1 << bit)) length += widths[bit]
  if (value.byteLength !== length) return null
  const wheelOffset = 4 + (flags & 1 ? 1 : 0) + (flags & 4 ? 2 : 0)
  const hasWheel = Boolean(flags & 0x10)
  return {
    powerWatts: value.getInt16(2, true),
    wheel: hasWheel ? wheelEvent(value, wheelOffset) : undefined,
    crank:
      flags & 0x20
        ? crankEvent(value, wheelOffset + (hasWheel ? 6 : 0))
        : undefined,
  }
}

export function decodeSpeedCadence(value: DataView): CyclingMeasurement | null {
  if (value.byteLength < 1) return null
  const flags = value.getUint8(0)
  if (!flags || flags & ~3) return null
  const hasWheel = Boolean(flags & 1)
  const hasCrank = Boolean(flags & 2)
  if (value.byteLength !== 1 + (hasWheel ? 6 : 0) + (hasCrank ? 4 : 0))
    return null
  return {
    powerWatts: null,
    wheel: hasWheel ? wheelEvent(value, 1) : undefined,
    crank: hasCrank ? crankEvent(value, hasWheel ? 7 : 1) : undefined,
  }
}

/** Event-clock rollover is independent of notification arrival times. */
class RevolutionRate {
  private last?: RevolutionEvent
  private lastPacketAt = -Infinity
  private lastChangeAt = -Infinity
  private value: number | null = null
  private stopAfterMilliseconds = 3000

  constructor(
    private ticksPerSecond: number,
    private unitsPerRevolution: number,
    private maximum: number,
    private crankCounter: boolean,
  ) {}

  measure(event: RevolutionEvent | undefined, now: number) {
    if (!event) return null
    const previous = this.last
    const gap = now - this.lastPacketAt
    this.last = event
    this.lastPacketAt = now
    if (!previous || gap <= 0 || gap > sensorFreshnessMilliseconds) {
      this.lastChangeAt = now
      this.value = null
      this.stopAfterMilliseconds = 3000
      return null
    }

    const sinceChange = now - this.lastChangeAt
    if (
      event.revolutions === previous.revolutions &&
      event.ticks === previous.ticks
    )
      return sinceChange >= this.stopAfterMilliseconds ? 0 : this.value

    let revolutions = event.revolutions - previous.revolutions
    if (this.crankCounter) revolutions = revolutions & 0xffff
    const elapsed =
      ((event.ticks - previous.ticks) & 0xffff) / this.ticksPerSecond
    const value = (revolutions * this.unitsPerRevolution) / elapsed
    this.lastChangeAt = now
    if (
      revolutions <= 0 ||
      !Number.isFinite(value) ||
      value > this.maximum ||
      sinceChange >= (65536 / this.ticksPerSecond) * 1000 ||
      elapsed * 1000 > sinceChange + sensorFreshnessMilliseconds
    ) {
      this.value = null
      this.stopAfterMilliseconds = 3000
      return null
    }
    this.stopAfterMilliseconds = Math.max(3000, (elapsed * 1500) / revolutions)
    return (this.value = value)
  }

  reset() {
    this.last = undefined
  }
}

export function cyclingReader(
  profile: CyclingProfile,
  metrics: readonly SensorMetric[],
  wheelCircumferenceMeters: number | null,
) {
  const wheel =
    wheelCircumferenceMeters && metrics.includes('speedMetersPerSecond')
      ? new RevolutionRate(
          profile === 'cyclingPower' ? 2048 : 1024,
          wheelCircumferenceMeters,
          30,
          false,
        )
      : null
  const crank = metrics.includes('cadenceRpm')
    ? new RevolutionRate(1024, 60, 300, true)
    : null
  const decode =
    profile === 'cyclingPower' ? decodeCyclingPower : decodeSpeedCadence
  return (value: DataView, now: number) => {
    const packet = decode(value)
    if (!packet) {
      wheel?.reset()
      crank?.reset()
    }
    return {
      powerWatts: packet?.powerWatts ?? null,
      cadenceRpm: crank?.measure(packet?.crank, now) ?? null,
      speedMetersPerSecond: wheel?.measure(packet?.wheel, now) ?? null,
    }
  }
}

export async function probeCyclingSensor(
  server: GattServer,
  preferred?: CyclingProfile,
) {
  const profiles = [
    {
      profile: 'cyclingPower',
      service: cyclingPowerService,
      feature: 0x2a65,
      measurement: 0x2a63,
    },
    {
      profile: 'speedCadence',
      service: speedCadenceService,
      feature: 0x2a5c,
      measurement: 0x2a5b,
    },
  ] as const
  for (const { profile, service: uuid, feature, measurement } of profiles) {
    if (preferred && preferred !== profile) continue
    const service = await optionalGatt(server.getPrimaryService(uuid))
    if (!service) continue
    const characteristic = await optionalGatt(
      service.getCharacteristic(measurement),
    )
    if (!characteristic?.properties.notify) continue
    const features = await optionalGatt(service.getCharacteristic(feature))
    const data =
      features?.properties.read && features.readValue
        ? await optionalGatt(features.readValue())
        : null
    const power = profile === 'cyclingPower'
    if (data?.byteLength !== (power ? 4 : 2)) continue
    const flags = power
      ? data.getUint32(0, true) >>> 2
      : data.getUint16(0, true)
    const metrics: SensorMetric[] = power ? ['powerWatts'] : []
    if (flags & 1) metrics.push('speedMetersPerSecond')
    if (flags & 2) metrics.push('cadenceRpm')
    if (metrics.length) return { profile, characteristic, metrics }
  }
  return null
}
