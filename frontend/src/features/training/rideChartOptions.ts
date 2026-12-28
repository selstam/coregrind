import type { EChartsCoreOption } from 'echarts/core'
import { formatDuration } from '@coregrind/workout-core'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { chartTargetAt, recordedValueAt } from './activityChartInspection'
import {
  trainingChartAxis,
  trainingHeartRateAxis,
  trainingPowerAxes,
} from './presentation'
import type { RecordedSensorSample } from './telemetry'
import type { WorkoutChartData } from './TrainingGraphs'

/**
 * ECharts settings for a finished ride's two graphs: power with the workout target, and heart rate with cadence
 * (ADR 0045). Live charts stay native SVG. The x-axis is elapsed active time, stored in milliseconds on a UTC
 * time axis so ECharts picks round minute and second ticks; labels show it as a duration.
 */
export interface RideChartInput {
  data: WorkoutChartData
  durationSeconds: number
  streams: Record<
    'powerWatts' | 'heartRateBpm' | 'cadenceRpm',
    readonly RecordedSensorSample[]
  >
  /** The lower graph carries the zoom slider. */
  slider: boolean
}

/** Same left and right margins in both graphs, so their time axes line up. */
const grid = (slider: boolean) => ({
  left: 52,
  right: 52,
  top: 28,
  bottom: slider ? 76 : 30,
})

/** A 6-digit hex token with about 18 % opacity; other color formats fall back. */
const translucent = (color: string, fallback: string) =>
  /^#[0-9a-f]{6}$/i.test(color) ? `${color}2e` : fallback

const milliseconds = (points: readonly { seconds: number; value: number }[]) =>
  points.map(({ seconds, value }) => [seconds * 1000, value])

/** Seconds on either side of a reading that the displayed heart-rate and cadence lines average over. */
export const rideSensorSmoothingSeconds = 2.5

/**
 * A centered moving average over time, for display only: whole-number readings once per second draw as stair-steps.
 * Only readings within the window count, so a gap in the recording is never bridged with made-up values.
 * Recorded values are unchanged; the tooltip shows the actual reading.
 */
export function smoothedPoints(
  points: readonly { seconds: number; value: number }[],
  halfWindowSeconds = rideSensorSmoothingSeconds,
) {
  let first = 0
  let last = -1
  let sum = 0
  return points.map(({ seconds }) => {
    while (last + 1 < points.length && points[last + 1].seconds <= seconds + halfWindowSeconds)
      sum += points[++last].value
    while (points[first].seconds < seconds - halfWindowSeconds) sum -= points[first++].value
    return { seconds, value: sum / (last - first + 1) }
  })
}

interface AxisScale {
  minimum: number
  maximum: number
  ticks: readonly { value: number }[]
}

function shared(
  { durationSeconds, slider }: RideChartInput,
  theme: ChartTheme,
  lines: (seconds: number) => string[],
) {
  const label = { color: theme.muted, fontFamily: theme.fontFamily }
  return {
    animation: false,
    useUTC: true,
    textStyle: { fontFamily: theme.fontFamily, color: theme.secondary },
    grid: grid(slider),
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: theme.surface,
      borderColor: theme.border,
      textStyle: { color: theme.text, fontFamily: theme.fontFamily },
      axisPointer: {
        type: 'line',
        snap: false,
        lineStyle: { color: theme.borderStrong },
        label: { show: false },
      },
      formatter: (params: { axisValue?: number }[] | { axisValue?: number }) => {
        const first = Array.isArray(params) ? params[0] : params
        if (first?.axisValue === undefined) return ''
        const seconds = Math.round(first.axisValue / 1000)
        return [`<strong>${formatDuration(seconds)}</strong>`, ...lines(seconds)].join('<br>')
      },
    },
    xAxis: {
      type: 'time',
      min: 0,
      max: durationSeconds * 1000,
      axisLabel: {
        ...label,
        hideOverlap: true,
        formatter: (value: number) => formatDuration(value / 1000),
      },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: theme.border } },
      splitLine: { show: false },
    },
    // Both graphs carry the same two zoom controls with fixed ids, so linkRideCharts can apply a zoom in one
    // graph to the other. Only the lower graph shows its slider.
    dataZoom: [
      {
        id: 'ride-zoom-inside',
        type: 'inside',
        xAxisIndex: 0,
        filterMode: 'weakFilter',
        // Plain wheel and touch scrolling keep scrolling the page.
        zoomOnMouseWheel: 'ctrl',
        moveOnMouseWheel: false,
        moveOnMouseMove: true,
        preventDefaultMouseMove: false,
        minValueSpan: 30_000,
      },
      {
        id: 'ride-zoom-slider',
        type: 'slider',
        show: slider,
        xAxisIndex: 0,
        filterMode: 'weakFilter',
        height: 24,
        bottom: 10,
        minValueSpan: 30_000,
        showDataShadow: false,
        borderColor: theme.border,
        fillerColor: translucent(theme.primary, theme.border),
        handleStyle: { color: theme.surface, borderColor: theme.borderStrong },
        moveHandleStyle: { color: theme.borderStrong },
        textStyle: label,
        labelFormatter: (value: number) => formatDuration(value / 1000),
      },
    ],
  }
}

function valueAxis(
  scale: AxisScale,
  unit: string,
  theme: ChartTheme,
  position: 'left' | 'right',
  factor = 1,
  gridLines = position === 'left',
) {
  const step =
    scale.ticks.length > 1 ? scale.ticks[1].value - scale.ticks[0].value : undefined
  return {
    type: 'value',
    position,
    name: unit,
    nameGap: 10,
    nameTextStyle: { color: theme.muted, fontFamily: theme.fontFamily, align: position },
    min: scale.minimum * factor,
    max: scale.maximum * factor,
    interval: step === undefined ? undefined : step * factor,
    axisLabel: {
      color: theme.muted,
      fontFamily: theme.fontFamily,
      formatter: (value: number) => String(Math.round(value)),
    },
    splitLine: { show: gridLines, lineStyle: { color: theme.border } },
  }
}

function line(
  name: string,
  color: string,
  data: number[][],
  yAxisIndex = 0,
  smooth: number | false = false,
) {
  return {
    name,
    type: 'line',
    yAxisIndex,
    smooth,
    data,
    showSymbol: false,
    // Largest-triangle-three-buckets keeps short peaks such as sprints when there are more readings than pixels.
    sampling: 'lttb',
    lineStyle: { width: 1.6, color },
    itemStyle: { color },
    emphasis: { disabled: true },
  }
}

const reading = (value: number | null, unit: string) =>
  value === null ? '—' : `${Math.round(value)} ${unit}`

interface Polygon {
  type: 'polygon'
  shape: { points: number[][] }
  style: { fill: string; opacity: number }
}

/** Power with the workout target drawn as zone-colored blocks and ramps behind it. */
export function ridePowerOption(input: RideChartInput, theme: ChartTheme): EChartsCoreOption {
  const { profile, power } = input.data
  const hasPower = power.points.length > 0
  const observedMaximum = Math.max(100, power.maximum * 1.1)
  const powerAxis = trainingChartAxis(observedMaximum)
  const { axis, sensorAxis } =
    profile && !profile.tooLarge
      ? trainingPowerAxes(profile, observedMaximum)
      : { axis: powerAxis, sensorAxis: powerAxis }
  const relative = profile?.unit === 'ftp' && !profile.tooLarge
  const factor = relative ? 100 : 1
  const separatePowerAxis = relative && hasPower
  const segments = profile && !profile.tooLarge ? profile.segments : []
  const hasTarget = segments.some(({ a }) => a !== null)
  const zones = [
    theme.zone1,
    theme.zone2,
    theme.zone3,
    theme.zone4,
    theme.zone5,
    theme.zone6,
    theme.zone7,
  ]
  const yAxis = [valueAxis(axis, relative ? '% FTP' : 'W', theme, 'left', factor)]
  if (separatePowerAxis) yAxis.push(valueAxis(sensorAxis, 'W', theme, 'right'))

  const target = {
    name: 'Workout target',
    type: 'custom',
    data: segments.map(({ start, end }) => [start * 1000, end * 1000]),
    encode: { x: [0, 1] },
    silent: true,
    tooltip: { show: false },
    renderItem: (
      params: {
        dataIndex: number
        coordSys: { x: number; y: number; width: number; height: number }
      },
      api: { coord: (value: number[]) => number[] },
    ): Polygon | null => {
      const segment = segments[params.dataIndex]
      if (!segment) return null
      const { x, y, width, height } = params.coordSys
      const base = y + height
      const left = api.coord([segment.start * 1000, 0])[0]
      const right = api.coord([segment.end * 1000, 0])[0]
      // Clip to the visible window when zoomed, keeping ramps straight.
      const from = Math.max(left, x)
      const to = Math.min(right, x + width)
      if (to <= from) return null
      if (segment.a === null || segment.b === null)
        return {
          type: 'polygon',
          shape: {
            points: [
              [from, base],
              [from, base - height * 0.12],
              [to, base - height * 0.12],
              [to, base],
            ],
          },
          style: { fill: theme.muted, opacity: 0.3 },
        }
      const yAt = (value: number) => api.coord([0, value * factor])[1]
      const a = segment.a
      const b = segment.b
      const valueAt = (position: number) =>
        right === left ? a : a + ((b - a) * (position - left)) / (right - left)
      const lower = segment.minimum === null ? base : yAt(segment.minimum)
      return {
        type: 'polygon',
        shape: {
          points: [
            [from, lower],
            [from, yAt(valueAt(from))],
            [to, yAt(valueAt(to))],
            [to, lower],
          ],
        },
        style: {
          fill: segment.zone === null ? theme.targetPower : zones[segment.zone - 1],
          opacity: 0.7,
        },
      }
    },
  }

  return {
    ...shared(input, theme, (seconds) => {
      const lines: string[] = []
      if (hasPower)
        lines.push(
          `Actual power ${reading(recordedValueAt(input.streams.powerWatts, 'powerWatts', seconds), 'W')}`,
        )
      if (hasTarget) {
        const value = chartTargetAt(profile, seconds)
        const upper = value && Math.round(value.maximum * factor)
        const lower = value?.minimum != null ? Math.round(value.minimum * factor) : upper
        lines.push(
          `Target power ${value ? `${lower === upper ? upper : `${lower}–${upper}`} ${relative ? '% FTP' : 'W'}` : '—'}`,
        )
      }
      return lines
    }),
    yAxis,
    series: [
      ...(segments.length ? [target] : []),
      ...(hasPower
        ? [
            line(
              'Actual power',
              theme.activityPower,
              milliseconds(power.points),
              separatePowerAxis ? 1 : 0,
            ),
          ]
        : []),
    ],
  }
}

/** Heart rate and cadence on their own bpm and rpm scales. */
export function rideSensorOption(input: RideChartInput, theme: ChartTheme): EChartsCoreOption {
  const { heartRate, cadence } = input.data
  const hasHeartRate = heartRate.points.length > 0
  const hasCadence = cadence.points.length > 0
  const heartRateMinimum = Number.isFinite(heartRate.minimum)
    ? heartRate.minimum
    : heartRate.points.reduce(
        (minimum, point) => Math.min(minimum, point.value),
        heartRate.maximum,
      )
  const hrAxis = trainingHeartRateAxis(heartRateMinimum, heartRate.maximum)
  const cadenceAxis = trainingChartAxis(Math.max(100, cadence.maximum * 1.1))
  const yAxis = []
  const series = []
  if (hasHeartRate) {
    yAxis.push(valueAxis(hrAxis, 'bpm', theme, 'left'))
    series.push(
      line('Heart rate', theme.heartRate, milliseconds(smoothedPoints(heartRate.points)), 0, 0.3),
    )
  }
  if (hasCadence) {
    // Beside heart rate, cadence gets the same number of steps so its labels sit on the shared grid lines.
    const steps = hrAxis.ticks.length - 1
    // The step is a round number, so 100 rpm beside six heart-rate steps becomes 0–120 in steps of 20.
    const cadenceStep =
      [5, 10, 15, 20, 25, 30, 40, 50, 75, 100].find(
        (value) => value * steps >= cadenceAxis.maximum,
      ) ?? Math.ceil(cadenceAxis.maximum / steps)
    const aligned = hasHeartRate
      ? {
          minimum: 0,
          maximum: cadenceStep * steps,
          ticks: Array.from({ length: steps + 1 }, (_, index) => ({
            value: cadenceStep * index,
          })),
        }
      : cadenceAxis
    yAxis.push(valueAxis(aligned, 'rpm', theme, hasHeartRate ? 'right' : 'left'))
    series.push(
      line(
        'Cadence',
        theme.cadence,
        milliseconds(smoothedPoints(cadence.points)),
        yAxis.length - 1,
        0.3,
      ),
    )
  }
  return {
    ...shared(input, theme, (seconds) => [
      ...(hasHeartRate
        ? [
            `Heart rate ${reading(recordedValueAt(input.streams.heartRateBpm, 'heartRateBpm', seconds), 'bpm')}`,
          ]
        : []),
      ...(hasCadence
        ? [
            `Cadence ${reading(recordedValueAt(input.streams.cadenceRpm, 'cadenceRpm', seconds), 'rpm')}`,
          ]
        : []),
    ]),
    yAxis,
    series,
  }
}
