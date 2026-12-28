import { expect, it } from 'vitest'
import { durationLabel, isoDaysAgo, niceMaximum } from './fitnessCharts'

it('rounds axis limits up to readable values', () => {
  expect(niceMaximum(43)).toBe(50)
  expect(niceMaximum(180)).toBe(200)
  expect(niceMaximum(230)).toBe(250)
  expect(niceMaximum(0)).toBe(10)
})

it('labels durations', () => {
  expect(durationLabel(5)).toBe('5 s')
  expect(durationLabel(300)).toBe('5 min')
  expect(durationLabel(90)).toBe('1:30 min')
  expect(durationLabel(3600)).toBe('1 h')
})

it('counts days back in local time', () => {
  expect(isoDaysAgo(13, new Date(2026, 11, 14, 23, 30))).toBe('2026-12-01')
})
