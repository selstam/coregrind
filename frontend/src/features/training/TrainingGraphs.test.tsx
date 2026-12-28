import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { WorkoutChartPlots, type WorkoutChartData } from './TrainingGraphs'

const trace = (values: number[]) => ({
  points: values.map((value, index) => ({ seconds: index * 60, value })),
  maximum: Math.max(0, ...values),
  showLatest: false,
})

it('reviews a shared ride whose server traces carry no minimum', () => {
  // Shape of GET /social/recent/{rider}/{ride}/graph before the server sent `minimum`.
  const data = {
    profile: null,
    power: trace([150, 210, 180]),
    heartRate: trace([112, 148, 131]),
    cadence: trace([85, 92, 88]),
  } as unknown as WorkoutChartData
  const markup = renderToStaticMarkup(
    <WorkoutChartPlots
      data={data}
      elapsed={120}
      durationSeconds={120}
      review
    />,
  )
  expect(markup).toContain('Left scale:')
  expect(markup).not.toContain('undefined')
  expect(markup).not.toContain('NaN')
})
