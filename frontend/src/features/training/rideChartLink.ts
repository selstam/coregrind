import type { EChartsType } from 'echarts/core'

/** Close to the top of every ride graph's plot area, where a synced crosshair is placed. */
const pointerTop = 40

type PointerEvent = { axesInfo?: { axisDim: string; value: number }[] }
type ZoomWindow = { startValue?: number; endValue?: number }

/**
 * Links ride graphs by time rather than by data index (ECharts' own chart groups match the n-th data point, and the
 * graphs hold different data). Hovering one graph shows the crosshair and tooltip at the same moment in the others,
 * and zooming one zooms them all. Returns a function that removes the link.
 */
export function linkRideCharts(charts: readonly EChartsType[]) {
  let syncing = false
  // The time last shown on each chart by the link, so the pointer event it causes there is not sent back.
  const shown = new Map<EChartsType, number>()
  const run = (source: EChartsType, action: (other: EChartsType) => void) => {
    if (syncing) return
    syncing = true
    try {
      for (const other of charts) if (other !== source && !other.isDisposed()) action(other)
    } finally {
      syncing = false
    }
  }
  const removers = charts.map((chart) => {
    const pointer = (event: unknown) => {
      const time = (event as PointerEvent).axesInfo?.find(({ axisDim }) => axisDim === 'x')?.value
      if (time === undefined || shown.get(chart) === time) return
      shown.delete(chart)
      run(chart, (other) => {
        shown.set(other, time)
        // The same action a mouse move dispatches, so crosshair and tooltip follow exactly as if hovered.
        other.dispatchAction({
          type: 'updateAxisPointer',
          currTrigger: 'mousemove',
          x: other.convertToPixel({ xAxisIndex: 0 }, time),
          y: pointerTop,
        })
      })
    }
    const leave = () => {
      shown.delete(chart)
      run(chart, (other) => {
        shown.delete(other)
        other.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' })
        other.dispatchAction({ type: 'hideTip' })
      })
    }
    const zoom = () => {
      const [window] = (chart.getOption().dataZoom ?? []) as ZoomWindow[]
      if (window?.startValue === undefined || window.endValue === undefined) return
      run(chart, (other) =>
        other.dispatchAction({
          type: 'dataZoom',
          dataZoomId: 'ride-zoom-inside',
          startValue: window.startValue,
          endValue: window.endValue,
        }),
      )
    }
    chart.on('updateAxisPointer', pointer)
    chart.on('globalout', leave)
    chart.on('datazoom', zoom)
    return () => {
      chart.off('updateAxisPointer', pointer)
      chart.off('globalout', leave)
      chart.off('datazoom', zoom)
    }
  })
  return () => removers.forEach((remove) => remove())
}
