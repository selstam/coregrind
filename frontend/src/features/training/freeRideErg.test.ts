import { describe, expect, it } from 'vitest'
import { freeRideErgStartWatts, freeRideErgStepTarget } from './freeRideErg'

const range = { minimumWatts: 0, maximumWatts: 2000, incrementWatts: 1 }

describe('free ride ERG targets', () => {
  it.each([
    [152, 150],
    [153, 155],
    [157.4, 155],
    [0, 5],
    [3000, 2000],
  ])('starts %s W of current power at %s W', (power, expected) => {
    expect(freeRideErgStartWatts(power, range)).toBe(expected)
  })

  it('respects a trainer minimum and maximum off the 5 W grid', () => {
    const narrow = { minimumWatts: 32, maximumWatts: 298, incrementWatts: 1 }
    expect(freeRideErgStartWatts(10, narrow)).toBe(35)
    expect(freeRideErgStartWatts(400, narrow)).toBe(295)
  })

  it('needs a power reading and a trainer range', () => {
    expect(freeRideErgStartWatts(null, range)).toBeNull()
    expect(freeRideErgStartWatts(150, null)).toBeNull()
  })

  it('steps by 5 W and stops at the trainer range', () => {
    expect(freeRideErgStepTarget(150, 1, range)).toBe(155)
    expect(freeRideErgStepTarget(150, -1, range)).toBe(145)
    expect(freeRideErgStepTarget(5, -1, range)).toBeNull()
    expect(freeRideErgStepTarget(2000, 1, range)).toBeNull()
  })

  it('snaps an off-grid target onto the 5 W grid first', () => {
    expect(freeRideErgStepTarget(152, 1, range)).toBe(155)
    expect(freeRideErgStepTarget(152, -1, range)).toBe(150)
  })
})
