import { expect, test } from 'vitest'
import { chartTheme } from '../../components/charts/chartTheme'
import { curveChartOption, curveScale } from './curveChart'

const theme = chartTheme((token) => `var(${token})`)
const curve = {
  from: '2026-11-05',
  through: '2026-12-16',
  points: [
    {
      durationSeconds: 5,
      averageWatts: 910,
      activityId: 'a',
      date: '2026-12-10',
      source: 'test' as const,
    },
    {
      durationSeconds: 60,
      averageWatts: 480.4,
      activityId: 'a',
      date: '2026-12-10',
      source: 'test' as const,
    },
    {
      durationSeconds: 600,
      averageWatts: 300,
      activityId: 'b',
      date: '2026-12-14',
      source: 'ride' as const,
    },
    {
      durationSeconds: 1200,
      averageWatts: 255,
      activityId: 'a',
      date: '2026-12-10',
      source: 'test' as const,
    },
  ],
  criticalPower: { criticalPowerWatts: 240, wPrimeJoules: 24000 },
}

interface Option {
  xAxis: {
    min: number
    max: number
    axisLabel: { customValues: number[]; formatter: (v: number) => string }
  }
  yAxis: { max: number }
  series: {
    data: { value: [number, number]; symbol: string }[]
    markLine?: { data: { yAxis: number }[] }
  }[]
  tooltip: { formatter: (params: { dataIndex: number }) => string }
}

const option = curveChartOption(
  curve,
  theme,
  (date) => date,
) as unknown as Option

test('places durations on a logarithmic axis labelled at familiar durations', () => {
  expect(option.xAxis.min).toBeCloseTo(Math.log(5))
  expect(option.xAxis.max).toBeCloseTo(Math.log(1200))
  expect(
    option.xAxis.axisLabel.customValues.map(option.xAxis.axisLabel.formatter),
  ).toEqual(['5 s', '30 s', '1 min', '5 min', '20 min'])
  expect(option.yAxis.max).toBe(1000)
})

test('marks test values and draws critical power', () => {
  expect(option.series[0].data.map((point) => point.symbol)).toEqual([
    'diamond',
    'diamond',
    'circle',
    'diamond',
  ])
  expect(option.series[0].markLine?.data).toEqual([{ yAxis: 240 }])
})

test('describes a point in its tooltip', () => {
  const text = option.tooltip.formatter({ dataIndex: 1 })
  expect(text).toContain('1 min')
  expect(text).toContain('480 W')
  expect(text).toContain('2026-12-10 · Test')
})

test('ends the power axis just above the highest value', () => {
  expect(curveScale(1161)).toEqual({ max: 1200, interval: 400 })
  expect(curveScale(910)).toEqual({ max: 1000, interval: 200 })
  expect(curveScale(480)).toEqual({ max: 500, interval: 100 })
  expect(curveScale(255)).toEqual({ max: 300, interval: 100 })
})
