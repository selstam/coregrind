import type { EChartsCoreOption } from 'echarts/core'
import type { PowerCurve } from '../../api/fitness'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { durationLabel, niceMaximum } from './fitnessCharts'

const labelledDurations = [1, 5, 30, 60, 300, 1200, 3600]
const round = (value: number) => Math.round(value)

/**
 * A y-axis that ends just above the highest power. The top is the highest power rounded up to a tenth-of-the-range
 * step, so a 1,161 W sprint gives a 1,200 W top, not 2,000 W. The gridlines split it into 2 to 5 even steps.
 */
export function curveScale(maximumWatts: number) {
  const step = niceMaximum(maximumWatts / 10)
  const max = Math.ceil(maximumWatts / step) * step
  const parts = [4, 3, 5, 2].find((count) => (max / count) % step === 0) ?? 1
  return { max, interval: max / parts }
}

/**
 * Best power by duration on a logarithmic duration axis. The axis is a value axis over ln(seconds), so it can be
 * labelled at familiar durations rather than at powers of ten. Test values get a diamond; critical power is a line.
 */
export function curveChartOption(
  curve: PowerCurve,
  theme: ChartTheme,
  formatDate: (date: string) => string,
): EChartsCoreOption {
  const points = curve.points
  const durations = points.map((point) => point.durationSeconds)
  const first = Math.min(...durations)
  const last = Math.max(...durations)
  // A single duration still needs a range to draw on.
  const low = Math.log(first) - (first === last ? 1 : 0)
  const high = Math.log(last) + (first === last ? 1 : 0)
  const ticks = labelledDurations
    .filter((seconds) => seconds >= first && seconds <= last)
    .map(Math.log)
  const cp = curve.criticalPower?.criticalPowerWatts
  const scale = curveScale(
    Math.max(...points.map((point) => point.averageWatts)),
  )
  const axisLabel = { color: theme.muted, fontFamily: theme.fontFamily }
  return {
    animation: false,
    textStyle: { fontFamily: theme.fontFamily, color: theme.secondary },
    grid: { left: 48, right: 16, top: 16, bottom: 28 },
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      formatter: (params: { dataIndex: number }) => {
        const point = points[params.dataIndex]
        if (!point) return ''
        return [
          `<strong>${durationLabel(point.durationSeconds)}</strong>`,
          `${round(point.averageWatts)} W`,
          `${formatDate(point.date)}${point.source === 'test' ? ' · Test' : ''}`,
        ].join('<br>')
      },
    },
    xAxis: {
      type: 'value',
      min: low,
      max: high,
      axisLabel: {
        ...axisLabel,
        customValues: ticks,
        formatter: (value: number) =>
          durationLabel(Math.round(Math.exp(value))),
      },
      axisTick: { customValues: ticks },
      splitLine: { show: false },
      axisLine: { lineStyle: { color: theme.border } },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: scale.max,
      interval: scale.interval,
      axisLabel,
      splitLine: { lineStyle: { color: theme.border } },
    },
    series: [
      {
        name: 'Best power',
        type: 'line',
        data: points.map((point) => ({
          value: [Math.log(point.durationSeconds), point.averageWatts],
          symbol: point.source === 'test' ? 'diamond' : 'circle',
          symbolSize: point.source === 'test' ? 11 : 7,
        })),
        showSymbol: true,
        lineStyle: { width: 2, color: theme.power },
        itemStyle: {
          color: theme.power,
          borderColor: theme.surface,
          borderWidth: 2,
        },
        emphasis: { scale: 1.4 },
        cursor: 'pointer',
        markLine:
          cp === undefined
            ? undefined
            : {
                silent: true,
                symbol: 'none',
                lineStyle: { color: theme.secondary, type: [5, 4], width: 1 },
                label: {
                  position: 'insideEndTop',
                  color: theme.secondary,
                  formatter: `CP ${round(cp)} W`,
                },
                data: [{ yAxis: cp }],
              },
      },
    ],
  }
}
