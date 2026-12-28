// Only the parts of ECharts that CoreGrind uses, so the rest stays out of the bundle. Loaded lazily by Chart.
import * as echarts from 'echarts/core'
import { BarChart, CustomChart, LineChart, RadarChart } from 'echarts/charts'
import {
  AxisPointerComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  RadarComponent,
  TooltipComponent,
} from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

echarts.use([
  LineChart,
  BarChart,
  CustomChart,
  RadarChart,
  GridComponent,
  DataZoomInsideComponent,
  DataZoomSliderComponent,
  RadarComponent,
  TooltipComponent,
  AxisPointerComponent,
  MarkLineComponent,
  MarkAreaComponent,
  SVGRenderer,
])

export { echarts }
