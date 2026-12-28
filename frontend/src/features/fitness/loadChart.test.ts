import { expect, test } from 'vitest'
import { chartTheme } from '../../components/charts/chartTheme'
import { loadChartOption, loadScale } from './loadChart'

const theme = chartTheme((token) => `var(${token})`)
const series = [
  {
    date: '2026-12-15',
    trainingStressScore: 80,
    fitness: 6.4,
    fatigue: 14.6,
    form: -8.2,
  },
  {
    date: '2026-12-16',
    trainingStressScore: 0,
    fitness: 6.3,
    fatigue: 12.8,
    form: -8.2,
  },
]

interface Option {
  series: {
    name: string
    data: number[]
    xAxisIndex?: number
    lineStyle?: { color: string }
  }[]
  yAxis: unknown[]
  tooltip: { formatter: (params: { dataIndex: number }[]) => string }
}

test('draws the load lines above a separate TSS strip', () => {
  const option = loadChartOption(
    series,
    theme,
    (date) => date,
  ) as unknown as Option

  expect(option.series.map((s) => s.name)).toEqual([
    'Form',
    'Fatigue',
    'Fitness',
    'TSS',
  ])
  expect(option.series[3].xAxisIndex).toBe(1)
  expect(option.series[3].data).toEqual([80, 0])
  expect(option.yAxis).toHaveLength(2)
  expect(option.series[2].lineStyle?.color).toBe('var(--cg-color-primary)')
})

test('shows every value of the day in the tooltip', () => {
  const option = loadChartOption(
    series,
    theme,
    (date) => `day ${date}`,
  ) as unknown as Option

  const text = option.tooltip.formatter([{ dataIndex: 0 }])

  expect(text).toContain('day 2026-12-15')
  expect(text).toContain('Fitness 6')
  expect(text).toContain('Fatigue 15')
  expect(text).toContain('Form -8')
  expect(text).toContain('TSS 80')
})

test('scales the load lines in even steps through zero', () => {
  expect(
    loadScale([
      {
        date: 'a',
        trainingStressScore: 0,
        fitness: 38,
        fatigue: 53,
        form: -33,
      },
    ]),
  ).toEqual({ min: -50, max: 75, step: 25 })
  expect(loadScale([])).toEqual({ min: 0, max: 5, step: 5 })
})
