import { sensorFreshnessMilliseconds } from '@coregrind/trainer-core'

export interface VirtualDistance {
  calculationVersion: 1
  distanceMeters: number
  coveredSeconds: number
}

export interface VirtualSpeedSample {
  speedMetersPerSecond: number
  activeSeconds: number
  monotonicMilliseconds: number
  continuityId: string
}

export function accumulateVirtualDistance(
  total: VirtualDistance | undefined,
  previous: VirtualSpeedSample | undefined,
  current: VirtualSpeedSample,
) {
  if (!previous || previous.continuityId !== current.continuityId) return total
  const activeDelta = current.activeSeconds - previous.activeSeconds
  const sampleDelta =
    current.monotonicMilliseconds - previous.monotonicMilliseconds
  if (
    activeDelta <= 0 ||
    activeDelta > sensorFreshnessMilliseconds / 1000 ||
    sampleDelta <= 0 ||
    sampleDelta > sensorFreshnessMilliseconds
  )
    return total

  const averageSpeed =
    (previous.speedMetersPerSecond + current.speedMetersPerSecond) / 2
  return {
    calculationVersion: 1,
    distanceMeters: (total?.distanceMeters ?? 0) + averageSpeed * activeDelta,
    coveredSeconds: (total?.coveredSeconds ?? 0) + activeDelta,
  } satisfies VirtualDistance
}

const distanceFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function displayDistance(
  distanceMeters: number | undefined,
  unitSystem: 'imperial' | 'metric',
) {
  const imperial = unitSystem === 'imperial'
  return {
    unit: imperial ? 'mi' : 'km',
    value:
      distanceMeters === undefined
        ? undefined
        : distanceFormat.format(distanceMeters / (imperial ? 1609.344 : 1000)),
  }
}
