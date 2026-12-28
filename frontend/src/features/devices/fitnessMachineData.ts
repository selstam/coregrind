import type { SensorMetric } from '@coregrind/trainer-core'

export const fitnessMachineService = 0x1826

export function fitnessMachineFeatures(value: DataView | undefined) {
  if (value?.byteLength !== 8) return null
  const measurements = value.getUint32(0, true)
  const targets = value.getUint32(4, true)
  const metrics: SensorMetric[] = ['speedMetersPerSecond']
  if (measurements & (1 << 1)) metrics.push('cadenceRpm')
  if (measurements & (1 << 11)) metrics.push('heartRateBpm')
  if (measurements & (1 << 14)) metrics.push('powerWatts')
  return {
    metrics,
    reportsDistance: Boolean(measurements & (1 << 2)),
    setsResistanceLevel: Boolean(targets & (1 << 2)),
    setsTargetPower: Boolean(targets & (1 << 3)),
    simulatesIndoorBike: Boolean(targets & (1 << 13)),
  }
}

/** Lowest Target Resistance Level byte (FTMS 0x2AD6, resolution 0.1), clamped to 0-255. */
export function fitnessMachineMinimumResistanceLevel(
  value: DataView | undefined,
) {
  if (value?.byteLength !== 6) return 0
  const minimum = value.getInt16(0, true)
  const maximum = value.getInt16(2, true)
  if (minimum > maximum) return 0
  return Math.min(255, Math.max(0, minimum))
}

export function fitnessMachinePowerRange(value: DataView | undefined) {
  if (value?.byteLength !== 6) return null
  const minimumWatts = value.getInt16(0, true)
  const maximumWatts = value.getInt16(2, true)
  const incrementWatts = value.getUint16(4, true)
  if (
    minimumWatts >= maximumWatts ||
    maximumWatts <= 0 ||
    !incrementWatts ||
    incrementWatts > maximumWatts - minimumWatts
  )
    return null
  return { minimumWatts, maximumWatts, incrementWatts }
}

export type FitnessMachinePowerRange = NonNullable<
  ReturnType<typeof fitnessMachinePowerRange>
>

export interface BikeData {
  speedMetersPerSecond?: number
  cadenceRpm?: number
  powerWatts?: number
  distanceMeters?: number
  heartRateBpm?: number
}

export function parseIndoorBikeData(value: DataView) {
  if (value.byteLength < 2) return null
  const flags = value.getUint16(0, true)
  if (flags & 0xe000) return null
  const moreData = Boolean(flags & 1)
  const widths = [2, 2, 2, 2, 3, 2, 2, 2, 5, 1, 1, 2, 2]
  let length = moreData ? 2 : 4
  for (let bit = 1; bit < widths.length; bit++)
    if (flags & (1 << bit)) length += widths[bit]
  if (value.byteLength !== length) return null

  const data: BikeData = {}
  let offset = 2
  if (!moreData) {
    data.speedMetersPerSecond = value.getUint16(offset, true) / 360
    offset += 2
  }
  for (let bit = 1; bit < widths.length; bit++) {
    if (!(flags & (1 << bit))) continue
    if (bit === 2) data.cadenceRpm = value.getUint16(offset, true) / 2
    if (bit === 4)
      data.distanceMeters =
        value.getUint16(offset, true) + value.getUint8(offset + 2) * 65536
    if (bit === 6) data.powerWatts = value.getInt16(offset, true)
    if (bit === 9) data.heartRateBpm = value.getUint8(offset)
    offset += widths[bit]
  }
  return { data, moreData }
}
