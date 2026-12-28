import { expect, it } from 'vitest'
import * as echarts from 'echarts/core'
import type { EChartsCoreOption } from 'echarts/core'
import { CustomChart, LineChart } from 'echarts/charts'
import {
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  GridComponent,
  TooltipComponent,
} from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { chartTheme } from '../../components/charts/chartTheme'
import { linkRideCharts } from './rideChartLink'
import { ridePowerOption, rideSensorOption } from './rideChartOptions'

echarts.use([
  LineChart,
  CustomChart,
  GridComponent,
  TooltipComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  SVGRenderer,
])

const theme = chartTheme(() => '#888888')
const trace = (points: { seconds: number; value: number }[]) => ({
  points,
  minimum: 100,
  maximum: 160,
  showLatest: true,
})
const empty = { points: [], minimum: 0, maximum: 0, showLatest: false }
const streams = { powerWatts: [], heartRateBpm: [], cadenceRpm: [] }
const chart = (option: EChartsCoreOption) => {
  const instance = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 800, height: 250 })
  instance.setOption(option)
  return instance
}

function setup() {
  // Power every second, heart rate every 3 s: the graphs' data indexes do not match.
  const power = Array.from({ length: 1201 }, (_, seconds) => ({ seconds, value: 150 }))
  const heartRate = Array.from({ length: 401 }, (_, index) => ({ seconds: index * 3, value: 120 }))
  const base = { profile: null, power: empty, heartRate: empty, cadence: empty }
  const charts = [
    chart(ridePowerOption({ data: { ...base, power: trace(power) }, durationSeconds: 1200, streams, slider: false }, theme)),
    chart(rideSensorOption({ data: { ...base, heartRate: trace(heartRate) }, durationSeconds: 1200, streams, slider: true }, theme)),
  ]
  const crosshairs: [number, number | undefined][] = []
  charts.forEach((instance, index) =>
    instance.on('updateAxisPointer', (event: unknown) => {
      const { axesInfo } = event as { axesInfo?: { axisDim: string; value: number }[] }
      crosshairs.push([index, axesInfo?.find(({ axisDim }) => axisDim === 'x')?.value])
    }),
  )
  const hover = (index: number, seconds: number) =>
    charts[index].dispatchAction({
      type: 'updateAxisPointer',
      currTrigger: 'mousemove',
      x: charts[index].convertToPixel({ xAxisIndex: 0 }, seconds * 1000),
      y: 60,
    })
  return { charts, crosshairs, hover, unlink: linkRideCharts(charts) }
}

it('shows the crosshair at the same time in both graphs, whichever is hovered', () => {
  const { crosshairs, hover, unlink } = setup()
  hover(0, 590)
  hover(1, 905)
  // Within two pixels (about 1.7 s each at this width), and each move reaches the other graph exactly once.
  expect(crosshairs.map(([index]) => index)).toEqual([0, 1, 1, 0])
  for (const [, value] of crosshairs.slice(0, 2)) expect(Math.abs(value! - 590_000)).toBeLessThanOrEqual(3500)
  for (const [, value] of crosshairs.slice(2)) expect(Math.abs(value! - 905_000)).toBeLessThanOrEqual(3500)
  unlink()
})

it('applies the lower graph’s slider zoom to the power graph', () => {
  const { charts, unlink } = setup()
  charts[1].dispatchAction({
    type: 'dataZoom',
    dataZoomId: 'ride-zoom-slider',
    startValue: 120_000,
    endValue: 240_000,
  })
  const [inside] = charts[0].getOption().dataZoom as { startValue: number; endValue: number }[]
  expect([inside.startValue, inside.endValue]).toEqual([120_000, 240_000])
  unlink()
})
