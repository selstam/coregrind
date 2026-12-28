import type { EChartsCoreOption } from 'echarts/core'
import type { DailyLoad } from '../../api/fitness'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { niceMaximum } from './fitnessCharts'

const round = (value: number) => Math.round(value)

/** About four even steps from below the lowest form to above the highest line, through zero. */
export function loadScale(series: DailyLoad[]) {
  const values = series.flatMap((day) => [day.fitness, day.fatigue, day.form])
  const low = Math.min(0, ...values)
  const high = Math.max(1, ...values)
  // Load values are whole numbers in practice, so steps below 5 only add clutter.
  const step = Math.max(5, niceMaximum((high - low) / 4))
  return {
    min: Math.floor(low / step) * step,
    max: Math.ceil(high / step) * step,
    step,
  }
}

/**
 * Fitness, fatigue and form as lines, with daily TSS as bars in a strip of its own below, sharing the date axis.
 * The two have different scales, so they never share a y-axis.
 */
export function loadChartOption(
  series: DailyLoad[],
  theme: ChartTheme,
  formatDate: (date: string) => string,
): EChartsCoreOption {
  const dates = series.map((day) => day.date)
  const scale = loadScale(series)
  const axisLabel = { color: theme.muted, fontFamily: theme.fontFamily }
  const line = (
    name: string,
    color: string,
    value: (day: DailyLoad) => number,
  ) => ({
    name,
    type: 'line',
    data: series.map(value),
    showSymbol: false,
    symbolSize: 7,
    lineStyle: { width: 2, color },
    itemStyle: { color, borderColor: theme.surface, borderWidth: 2 },
    emphasis: { disabled: true },
  })
  return {
    animation: false,
    textStyle: { fontFamily: theme.fontFamily, color: theme.secondary },
    grid: [
      { left: 40, right: 16, top: 12, bottom: 96 },
      { left: 40, right: 16, height: 52, bottom: 26 },
    ],
    axisPointer: {
      link: [{ xAxisIndex: 'all' }],
      lineStyle: { color: theme.borderStrong },
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      formatter: (params: { dataIndex: number }[] | { dataIndex: number }) => {
        const index = (Array.isArray(params) ? params[0] : params)?.dataIndex
        const day = index === undefined ? undefined : series[index]
        if (!day) return ''
        return [
          `<strong>${formatDate(day.date)}</strong>`,
          `Fitness ${round(day.fitness)}`,
          `Fatigue ${round(day.fatigue)}`,
          `Form ${round(day.form)}`,
          `TSS ${round(day.trainingStressScore)}`,
        ].join('<br>')
      },
    },
    xAxis: [
      {
        type: 'category',
        data: dates,
        gridIndex: 0,
        boundaryGap: false,
        axisLabel: { show: false },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      {
        type: 'category',
        data: dates,
        gridIndex: 1,
        boundaryGap: true,
        axisLabel: { ...axisLabel, formatter: formatDate, hideOverlap: true },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.border } },
      },
    ],
    yAxis: [
      {
        type: 'value',
        gridIndex: 0,
        axisLabel,
        // Even steps that fit the data and always include zero (form is often negative).
        min: scale.min,
        max: scale.max,
        interval: scale.step,
        splitLine: { lineStyle: { color: theme.border } },
      },
      {
        type: 'value',
        gridIndex: 1,
        name: 'TSS',
        nameLocation: 'middle',
        nameGap: 28,
        nameTextStyle: axisLabel,
        axisLabel: { show: false },
        splitNumber: 1,
        splitLine: { show: false },
      },
    ],
    series: [
      {
        ...line('Form', theme.heartRate, (day) => day.form),
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: theme.borderStrong, type: 'solid', width: 1 },
          data: [{ yAxis: 0 }],
        },
      },
      line('Fatigue', theme.muted, (day) => day.fatigue),
      line('Fitness', theme.primary, (day) => day.fitness),
      {
        name: 'TSS',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: series.map((day) => day.trainingStressScore),
        barMaxWidth: 10,
        itemStyle: { color: theme.muted, opacity: 0.55 },
        emphasis: { disabled: true },
      },
    ],
  }
}
