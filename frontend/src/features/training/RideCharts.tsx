import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EChartsType } from 'echarts/core'
import { formatDuration } from '@coregrind/workout-core'
import { Chart } from '../../components/charts/Chart'
import { readChartTheme, type ChartTheme } from '../../components/charts/chartTheme'
import { metricSamples, type RecordedSensorSample } from './telemetry'
import {
  activityChartPlotWidth,
  downloadActivityCharts,
} from './activityChartImage'
import { linkRideCharts } from './rideChartLink'
import { ridePowerOption, rideSensorOption, type RideChartInput } from './rideChartOptions'
import type { WorkoutChartData } from './TrainingGraphs'

/** Height of each graph in the downloaded image. */
const exportPlotHeight = 300

/**
 * A finished ride's graphs, drawn with ECharts (ADR 0045). Power with the workout target, and heart rate with
 * cadence, share one crosshair and zoom. Zoom with the slider, Ctrl + mouse wheel or a pinch; drag to pan.
 * Live workout charts stay native SVG.
 */
export function RideCharts({
  data,
  durationSeconds,
  samples,
  exportActivity,
}: {
  data: WorkoutChartData
  durationSeconds: number
  samples: readonly RecordedSensorSample[]
  exportActivity?: { id: string; name: string }
}) {
  const container = useRef<HTMLDivElement>(null)
  const [exporting, setExporting] = useState(false)
  const [exportFailed, setExportFailed] = useState(false)
  // Hover and zoom are linked by time once both graphs are ready.
  const [powerChart, setPowerChart] = useState<EChartsType | null>(null)
  const [sensorChart, setSensorChart] = useState<EChartsType | null>(null)
  useEffect(() => {
    if (powerChart && sensorChart) return linkRideCharts([powerChart, sensorChart])
  }, [powerChart, sensorChart])
  // Reset zoom is only enabled while the graphs show part of the ride.
  const [zoomed, setZoomed] = useState(false)
  useEffect(() => {
    const charts = [powerChart, sensorChart].filter((chart) => chart !== null)
    const update = function (this: EChartsType) {
      const [window] = (this.getOption().dataZoom ?? []) as { start?: number; end?: number }[]
      setZoomed((window?.start ?? 0) > 0 || (window?.end ?? 100) < 100)
    }
    charts.forEach((chart) => chart.on('datazoom', update))
    return () => charts.forEach((chart) => chart.off('datazoom', update))
  }, [powerChart, sensorChart])
  const resetZoom = () => {
    // The graphs are linked, so resetting one resets both.
    ;(powerChart ?? sensorChart)?.dispatchAction({
      type: 'dataZoom',
      dataZoomId: 'ride-zoom-inside',
      start: 0,
      end: 100,
    })
    setZoomed(false)
  }
  const resetButton = (
    <button
      type="button"
      className="secondary-button ride-chart__reset"
      disabled={!zoomed}
      onClick={resetZoom}
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </svg>
      Reset zoom
    </button>
  )
  const { profile, power, heartRate, cadence } = data
  const hasPower = power.points.length > 0
  const hasTarget = !!profile?.segments.some(({ a }) => a !== null)
  const showPower = hasPower || (!!profile && !profile.tooLarge)
  const showSensors = heartRate.points.length > 0 || cadence.points.length > 0
  const streams = useMemo(
    () => ({
      powerWatts: metricSamples(samples, 'powerWatts'),
      heartRateBpm: metricSamples(samples, 'heartRateBpm'),
      cadenceRpm: metricSamples(samples, 'cadenceRpm'),
    }),
    [samples],
  )
  const input = useCallback(
    (slider: boolean): RideChartInput => ({ data, durationSeconds, streams, slider }),
    [data, durationSeconds, streams],
  )
  const powerOption = useCallback(
    (theme: ChartTheme) => ridePowerOption(input(!showSensors), theme),
    [input, showSensors],
  )
  const sensorOption = useCallback(
    (theme: ChartTheme) => rideSensorOption(input(true), theme),
    [input],
  )
  const both = heartRate.points.length > 0 && cadence.points.length > 0
  // The image shows the whole ride at a fixed size, whatever the page's zoom or width.
  const exportCharts = async () => {
    if (!container.current || !exportActivity) return
    setExporting(true)
    setExportFailed(false)
    try {
      const { echarts } = await import('../../components/charts/echarts')
      const theme = { ...readChartTheme(container.current), fontFamily: 'system-ui, sans-serif' }
      const options = [
        ...(showPower ? [ridePowerOption(input(false), theme)] : []),
        ...(showSensors ? [rideSensorOption(input(false), theme)] : []),
      ]
      const plots = options.map((option) => {
        const chart = echarts.init(null, null, {
          renderer: 'svg',
          ssr: true,
          width: activityChartPlotWidth,
          height: exportPlotHeight,
        })
        try {
          chart.setOption(option)
          return { svg: chart.renderToSVGString(), height: exportPlotHeight }
        } finally {
          chart.dispose()
        }
      })
      await downloadActivityCharts(container.current, exportActivity, null, plots)
    } catch {
      setExportFailed(true)
    } finally {
      setExporting(false)
    }
  }
  return (
    <div ref={container} className="ride-charts">
      {profile?.tooLarge && (
        <p className="studio-muted">
          The workout target profile is too large to display.
          {hasPower && ' Recorded power is shown below.'}
        </p>
      )}
      {showPower && (
        <figure className="ride-chart">
          <figcaption className="activity-chart__caption">
            <strong>Power</strong>
            <div className="training-profile__legend">
              {hasPower && <span className="activity-chart__power">Actual power</span>}
              {hasTarget && <span className="activity-chart__target">Workout target</span>}
            </div>
            {resetButton}
          </figcaption>
          <Chart
            option={powerOption}
            height={showSensors ? 240 : 290}
            onReady={setPowerChart}
            label={
              profile && !profile.tooLarge
                ? `Workout target profile in ${profile.unit === 'ftp' ? 'percent FTP' : 'watts'}, ${formatDuration(durationSeconds)}.${hasPower ? ' The power line connects available readings across gaps.' : ' Sensor power is unavailable.'}`
                : 'Recorded power in watts. The power line connects available readings across gaps.'
            }
          />
        </figure>
      )}
      {showSensors && (
        <figure className="ride-chart">
          <figcaption className="activity-chart__caption">
            <div className="training-profile__legend">
              {heartRate.points.length > 0 && (
                <span className="training-trace-hr">Heart rate</span>
              )}
              {cadence.points.length > 0 && (
                <span className="training-trace-cadence">Cadence</span>
              )}
            </div>
            {!showPower && resetButton}
          </figcaption>
          <Chart
            option={sensorOption}
            height={250}
            onReady={setSensorChart}
            label={`Recorded ${both ? 'heart rate and cadence, on independent BPM and RPM scales' : heartRate.points.length ? 'heart rate' : 'cadence'}. Lines connect available readings across gaps.`}
          />
        </figure>
      )}
      <p className="ride-chart__hint">
        Zoom with the slider, Ctrl + mouse wheel or a pinch. Drag the chart to move along the ride.
      </p>
      {exportActivity && (showPower || showSensors) && (
        <div className="activity-chart-export">
          <button
            type="button"
            className="secondary-button"
            disabled={exporting}
            onClick={() => void exportCharts()}
          >
            {exporting ? 'Preparing image…' : 'Download chart PNG'}
          </button>
          {exportFailed && (
            <p className="studio-error" role="alert">
              Could not create the chart image. Try again.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
