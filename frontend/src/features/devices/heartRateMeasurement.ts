// Heart Rate Measurement characteristic (0x2A37), Bluetooth SIG Heart Rate
// Service. Layout, little-endian:
//   flags (1) | heart rate (1 or 2) | energy expended (0 or 2) | RR (2 each)

const FLAG_RATE_IS_UINT16 = 1 << 0
const FLAG_CONTACT_DETECTED = 1 << 1
const FLAG_CONTACT_SUPPORTED = 1 << 2
const FLAG_ENERGY_PRESENT = 1 << 3
const FLAG_RR_PRESENT = 1 << 4

const RATE_OFFSET = 1
const ENERGY_SIZE = 2
const RR_SIZE = 2

const MIN_BPM = 1
const MAX_BPM = 255

/**
 * Reads the heart rate in BPM. Returns null when the packet is malformed, the
 * sensor reports no skin contact, or the rate is not plausible.
 */
export function parseHeartRateMeasurement(value: DataView): number | null {
  if (value.byteLength === 0) return null

  const flags = value.getUint8(0)
  const has = (flag: number): boolean => (flags & flag) !== 0

  const isWide = has(FLAG_RATE_IS_UINT16)
  const rateSize = isWide ? 2 : 1
  const energySize = has(FLAG_ENERGY_PRESENT) ? ENERGY_SIZE : 0
  const rrOffset = RATE_OFFSET + rateSize + energySize
  const rrBytes = value.byteLength - rrOffset

  // Whatever follows the fixed fields must be exactly the RR-Intervals.
  const isLengthValid = has(FLAG_RR_PRESENT)
    ? rrBytes >= RR_SIZE && rrBytes % RR_SIZE === 0
    : rrBytes === 0
  if (!isLengthValid) return null

  // The detected bit carries no meaning unless the feature is supported.
  if (has(FLAG_CONTACT_SUPPORTED) && !has(FLAG_CONTACT_DETECTED)) return null

  const bpm = isWide
    ? value.getUint16(RATE_OFFSET, true)
    : value.getUint8(RATE_OFFSET)
  return bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : null
}
