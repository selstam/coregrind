import {
  formatTargetValue,
  targetAt,
  type Target,
} from '@coregrind/workout-core'

export type TargetMode = 'none' | 'fixed' | 'range' | 'ramp'
export interface TargetDraft {
  mode: TargetMode
  unit: 'ftp' | 'watts'
  original?: Target
  target: string
  minimum: string
  maximum: string
  start: string
  end: string
}
export const inputNumber = (text: string) =>
  text.trim() === '' ? NaN : Number(text)
/**
 * Text for a number field. Scaling a stored ratio gives results such as
 * 110.00000000000001, so the text is rounded as in the interval list.
 */
export const numberText = (value: number | undefined, scale = 1) =>
  value === undefined ? '' : String(Number((value * scale).toFixed(4)))
/** Reads a field back. Text the rider did not change keeps the exact stored value. */
export const readNumberText = (
  text: string,
  original: number | undefined,
  scale = 1,
) =>
  original !== undefined && text === numberText(original, scale)
    ? original
    : inputNumber(text) / scale
export function targetDraft(t?: Target): TargetDraft {
  const scale = t?.unit === 'ftp' ? 100 : 1
  const text = (value: number | undefined) => numberText(value, scale)
  return {
    mode: !t
      ? 'none'
      : t.target !== undefined
        ? 'fixed'
        : t.minimum !== undefined
          ? 'range'
          : 'ramp',
    unit: t?.unit ?? 'ftp',
    original: t,
    target: text(t?.target),
    minimum: text(t?.minimum),
    maximum: text(t?.maximum),
    start: text(t?.start),
    end: text(t?.end),
  }
}
export function readTarget(d: TargetDraft, power: boolean): Target | undefined {
  if (d.mode === 'none') return undefined
  const scale = power && d.unit === 'ftp' ? 100 : 1
  const value = (key: 'target' | 'minimum' | 'maximum' | 'start' | 'end') =>
    readNumberText(d[key], d.original?.[key], scale)
  return {
    ...(power ? { unit: d.unit } : {}),
    ...(d.mode === 'fixed'
      ? { target: value('target') }
      : d.mode === 'range'
        ? { minimum: value('minimum'), maximum: value('maximum') }
        : { start: value('start'), end: value('end') }),
  }
}
export function changeTargetMode(
  d: TargetDraft,
  mode: TargetMode,
  power: boolean,
): TargetDraft {
  const t = readTarget(d, power),
    v = targetAt(t, 0) ?? (power ? (d.unit === 'ftp' ? 0.75 : 150) : 90)
  return {
    ...targetDraft(
      mode === 'none'
        ? undefined
        : {
            ...(power ? { unit: d.unit } : {}),
            ...(mode === 'fixed'
              ? { target: v }
              : mode === 'range'
                ? { minimum: v, maximum: v }
                : { start: v, end: v }),
          },
    ),
    mode,
  }
}
export function suggestedIntervalName(
  type: string,
  power?: Target,
  cadence?: Target,
) {
  if (type === 'freeRide') return 'Free ride'
  const t = power ?? cadence
  const value = (n: number | undefined) =>
    n === undefined || !Number.isFinite(n)
      ? '…'
      : formatTargetValue(n, power?.unit)
  const values = !t
    ? ''
    : t.target !== undefined
      ? value(t.target)
      : t.minimum !== undefined
        ? `${value(t.minimum)}–${value(t.maximum)}`
        : `${value(t.start)} → ${value(t.end)}`
  return `${type === 'ramp' ? 'Ramp' : power ? 'Steady' : 'Cadence'}${values ? ` · ${values}${power ? (power.unit === 'ftp' ? '% FTP' : ' W') : ' RPM'}` : ''}`
}
