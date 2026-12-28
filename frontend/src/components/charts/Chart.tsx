import { useEffect, useRef, useState } from 'react'
import type { EChartsCoreOption, EChartsType } from 'echarts/core'
import { useTheme } from '../../hooks/useTheme'
import { readChartTheme, type ChartTheme } from './chartTheme'
import './chart.css'

/**
 * An ECharts chart in CoreGrind's theme. ECharts loads on first use, so pages without charts do not carry it.
 * <c>option</c> builds the chart from the theme; keep it stable (useCallback) so the chart redraws only when the
 * data or the theme changes. Pair every chart with a values table: the chart is not keyboard accessible.
 */
export function Chart({
  option,
  height,
  label,
  onSelect,
  onReady,
}: {
  option: (theme: ChartTheme) => EChartsCoreOption
  height: number
  label: string
  /** Receives the ECharts instance once it is ready, and null when it is disposed, e.g. to link charts. */
  onReady?: (chart: EChartsType | null) => void
  /** Called with the data index when a data point is clicked. */
  onSelect?: (dataIndex: number) => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [chart, setChart] = useState<EChartsType | null>(null)
  const [failed, setFailed] = useState(false)
  const theme = useTheme()

  useEffect(() => {
    const container = element.current
    if (!container) return
    let instance: EChartsType | null = null
    let observer: ResizeObserver | null = null
    let disposed = false
    import('./echarts')
      .then(({ echarts }) => {
        if (disposed) return
        instance = echarts.init(container, undefined, { renderer: 'svg' })
        observer = new ResizeObserver(() => instance?.resize())
        observer.observe(container)
        setChart(instance)
      })
      .catch(() => {
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      observer?.disconnect()
      instance?.dispose()
    }
  }, [])

  useEffect(() => {
    if (!chart || !onReady) return
    onReady(chart)
    return () => onReady(null)
  }, [chart, onReady])

  useEffect(() => {
    if (chart && element.current)
      chart.setOption(option(readChartTheme(element.current)), {
        notMerge: true,
      })
  }, [chart, option, theme])

  useEffect(() => {
    if (!chart || !onSelect) return
    const select = (params: { dataIndex?: number; componentType?: string }) => {
      if (params.componentType === 'series' && params.dataIndex !== undefined)
        onSelect(params.dataIndex)
    }
    chart.on('click', select)
    return () => {
      chart.off('click', select)
    }
  }, [chart, onSelect])

  return failed ? (
    <p className="studio-error" role="alert">
      The chart could not be loaded. The values are still available below.
    </p>
  ) : (
    <div
      ref={element}
      className="chart"
      style={{ height }}
      role="img"
      aria-label={label}
    />
  )
}
