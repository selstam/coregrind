import {
  convertTarget,
  formatTarget,
  type Target,
} from '@coregrind/workout-core'

export function formatIntervalPower(power: Target, ftp: number | null) {
  const formatInUnit = (unit: NonNullable<Target['unit']>) => {
    const convert = (value: number | undefined) => {
      const converted = convertTarget(value ?? null, power.unit, unit, ftp)
      if (converted === null) return undefined
      return unit === 'ftp' ? Math.round(converted * 100) / 100 : converted
    }
    return formatTarget({
      unit,
      target: convert(power.target),
      minimum: convert(power.minimum),
      maximum: convert(power.maximum),
      start: convert(power.start),
      end: convert(power.end),
    })
  }
  const unit = power.unit ?? 'watts'
  const authored = formatInUnit(unit)
  const alternate =
    ftp && ftp > 0 && Number.isFinite(ftp)
      ? formatInUnit(unit === 'ftp' ? 'watts' : 'ftp')
      : undefined
  return alternate ? `${authored} (${alternate})` : authored
}
