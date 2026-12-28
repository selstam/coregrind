import { describe, expect, it } from 'vitest'
import { virtualSpeedMetersPerSecond as speed } from './virtualSpeed.js'

describe('virtual speed', () => {
  it('uses 80 kg when the rider has no weight and includes a 10 kg bike', () => {
    const metersPerSecond = speed(200, 80)!
    expect(speed(200, null)).toBe(metersPerSecond)
    const rollingWatts = 0.004 * 90 * 9.80665 * metersPerSecond
    const dragWatts = 0.5 * 1.225 * 0.32 * metersPerSecond ** 3
    expect(rollingWatts + dragWatts).toBeCloseTo(200 * 0.97, 3)
    expect(speed(200, 100)).toBeLessThan(metersPerSecond)
    expect(speed(300, 80)).toBeGreaterThan(metersPerSecond)
  })

  it('keeps missing power unavailable and preserves zero', () => {
    expect(speed(null, 80)).toBeNull()
    expect(speed(-1, 80)).toBeNull()
    expect(speed(Number.NaN, 80)).toBeNull()
    expect(speed(0, null)).toBe(0)
  })
})
