import { describe, expect, it } from 'vitest'
import { profileScale } from './profileScale'

describe('profileScale', () => {
  it.each([
    ['75% FTP', [0.75], 'ftp', 0.8],
    ['80% FTP', [0.8], 'ftp', 0.9],
    ['200% FTP', [2], 'ftp', 2.1],
    ['150 W', [150], 'watts', 160],
  ] as const)(
    'fits %s with a small rounded margin',
    (_, targets, unit, expected) => {
      expect(profileScale(targets, unit)).toBeCloseTo(expected)
    },
  )

  it.each([
    ['empty FTP targets', [], 'ftp', 1.5],
    ['unavailable FTP targets', [null, null], 'ftp', 1.5],
    ['zero FTP targets', [0, 0], 'ftp', 1.5],
    ['empty watt targets', [], 'watts', 200],
    ['unavailable watt targets', [null], 'watts', 200],
    ['zero watt targets', [0], 'watts', 200],
  ] as const)(
    'keeps the existing fallback for %s',
    (_, targets, unit, expected) => {
      expect(profileScale(targets, unit)).toBe(expected)
    },
  )

  it.each([
    ['FTP', [0.01, 0.76, 1.42], 'ftp'],
    ['watts', [1, 150, 437], 'watts'],
  ] as const)(
    'always leaves the %s peak below the axis top',
    (_, targets, unit) => {
      expect(profileScale(targets, unit)).toBeGreaterThan(Math.max(...targets))
    },
  )
})
