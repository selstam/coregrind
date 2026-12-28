import type { Occurrence } from '@coregrind/workout-core'
import { describe, expect, it } from 'vitest'
import { ergLookAhead, isErgOffsetSeconds } from './ergOffset'

const occurrence = (key: string, offsetSeconds: number) =>
  ({ key, offsetSeconds }) as Occurrence
// 10 s warm-up, 10 s sprint, 40 s recovery: the workout ends at 60 s.
const plan = {
  durationSeconds: 60,
  occurrences: [
    occurrence('warm-up', 0),
    occurrence('sprint', 10),
    occurrence('recovery', 20),
  ],
}
const keyAt = (seconds: number, offset: number) =>
  ergLookAhead(plan, seconds, offset).occurrence?.key

describe('ERG timing offset', () => {
  it('accepts only 0, -1 and -2 seconds', () => {
    expect([0, -1, -2].every(isErgOffsetSeconds)).toBe(true)
    expect([1, 2, -3, '0', null, undefined].some(isErgOffsetSeconds)).toBe(
      false,
    )
  })

  it('follows the workout clock at 0', () => {
    expect(keyAt(9.9, 0)).toBe('warm-up')
    expect(keyAt(10, 0)).toBe('sprint')
    expect(ergLookAhead(plan, 15, 0).seconds).toBe(15)
  })

  it('reaches every interval change early, including short intervals', () => {
    expect(keyAt(7.9, -2)).toBe('warm-up')
    expect(keyAt(8, -2)).toBe('sprint')
    expect(keyAt(17.9, -2)).toBe('sprint')
    expect(keyAt(18, -2)).toBe('recovery')
    expect(keyAt(9, -1)).toBe('sprint')
  })

  it('shifts positions inside an interval, so ramps run ahead too', () => {
    expect(ergLookAhead(plan, 30, -2).seconds).toBe(32)
    expect(ergLookAhead(plan, 30, -1).seconds).toBe(31)
  })

  it('starts at the first interval and holds the last one until the end', () => {
    expect(keyAt(0, -2)).toBe('warm-up')
    const end = ergLookAhead(plan, 59, -2)
    expect(end.occurrence?.key).toBe('recovery')
    expect(end.seconds).toBeLessThan(60)
    expect(end.seconds).toBeGreaterThanOrEqual(59)
    expect(ergLookAhead(plan, 60, -2).seconds).toBe(60)
  })
})
