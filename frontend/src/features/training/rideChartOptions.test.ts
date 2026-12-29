import { expect, it } from 'vitest'
import { chartTheme } from '../../components/charts/chartTheme'
import {
  ridePowerOption,
  rideSensorOption,
  smoothedPoints,
  type RideChartInput,
} from './rideChartOptions'

const theme = chartTheme((token) => `var(${token})`)
const trace = (values: number[]) => ({
  points: values.map((value, seconds) => ({ seconds, value })),
  minimum: Math.min(...values),
  maximum: Math.max(...values),
  showLatest: true,
})
const empty = { points: [], minimum: 0, maximum: 0, showLatest: false }
const input = (data: Partial<RideChartInput['data']>, slider = true): RideChartInput => ({
  data: { profile: null, power: empty, heartRate: empty, cadence: empty, ...data },
  durationSeconds: 600,
  streams: { powerWatts: [], heartRateBpm: [], cadenceRpm: [] },
  slider,
})
type Option = {
  series: { name: string; type: string; sampling?: string; yAxisIndex: number; lineStyle: { color: string } }[]
  yAxis: { name: string; min: number; max: number; position: string }[]
  xAxis: { type: string; max: number }
  dataZoom: { id: string; type: string; show?: boolean }[]
}

it('draws power with peak-preserving sampling on a time axis in milliseconds', () => {
  const option = ridePowerOption(input({ power: trace([150, 900, 160]) }, false), theme) as Option
  expect(option.xAxis).toMatchObject({ type: 'time', max: 600_000 })
  expect(option.series).toEqual([
    expect.objectContaining({ name: 'Actual power', type: 'line', sampling: 'lttb' }),
  ])
  expect(option.series[0].lineStyle.color).toBe('var(--cg-telemetry-power)')
  // The same zoom ids as the lower graph, so the shared group applies the lower graph's slider here too.
  expect(option.dataZoom.map(({ id, show }) => [id, show])).toEqual([
    ['ride-zoom-inside', undefined],
    ['ride-zoom-slider', false],
  ])
})

it('puts heart rate and cadence on their own scales with the zoom slider underneath', () => {
  const option = rideSensorOption(
    input({ heartRate: trace([99, 144]), cadence: trace([80, 95]) }),
    theme,
  ) as Option
  expect(option.yAxis).toEqual([
    expect.objectContaining({ name: 'bpm', min: 90, max: 150, position: 'left' }),
    expect.objectContaining({ name: 'rpm', position: 'right', max: 150, interval: 25 }),
  ])
  expect(option.series.map(({ name, yAxisIndex }) => [name, yAxisIndex])).toEqual([
    ['Heart rate', 0],
    ['Cadence', 1],
  ])
  expect(option.dataZoom.map(({ id, show }) => [id, show])).toEqual([
    ['ride-zoom-inside', undefined],
    ['ride-zoom-slider', true],
  ])
})

it('shows cadence alone on the left scale', () => {
  const option = rideSensorOption(input({ cadence: trace([80, 95]) }), theme) as Option
  expect(option.yAxis).toEqual([expect.objectContaining({ name: 'rpm', position: 'left' })])
})

it('averages heart rate and cadence over a few seconds without bridging gaps', () => {
  const points = [
    { seconds: 0, value: 100 },
    { seconds: 1, value: 101 },
    { seconds: 2, value: 100 },
    { seconds: 3, value: 101 },
    // A 30-second gap in the recording.
    { seconds: 33, value: 140 },
    { seconds: 34, value: 141 },
  ]
  const smoothed = smoothedPoints(points)
  expect(smoothed.map(({ seconds }) => seconds)).toEqual([0, 1, 2, 3, 33, 34])
  expect(smoothed[1].value).toBeCloseTo(100.5)
  // Readings after the gap are averaged only with each other.
  expect(smoothed[4].value).toBeCloseTo(140.5)
  expect(smoothedPoints([])).toEqual([])
})

it('keeps cadence labels whole numbers when aligned with the heart-rate grid', () => {
  const option = rideSensorOption(
    input({ heartRate: trace([99, 144]), cadence: trace([60, 88]) }),
    theme,
  ) as Option & { yAxis: { interval: number; axisLabel: { formatter: (v: number) => string } }[] }
  expect(option.yAxis[1]).toMatchObject({ min: 0, max: 120, interval: 20 })
  expect(option.yAxis[1].axisLabel.formatter(83.33333333333334)).toBe('83')
})
