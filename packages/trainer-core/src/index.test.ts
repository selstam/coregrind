import { describe, expect, it } from 'vitest'
import { trainerCorePhase } from './index.js'

describe('trainer-core package entry point', () => {
  it('identifies this release as foundation-only', () => {
    expect(trainerCorePhase).toBe('foundation')
  })
})
