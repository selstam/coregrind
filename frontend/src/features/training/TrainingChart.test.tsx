import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RecordedTrace, TrainingChart } from './TrainingChart'
import { chartTargetAt, recordedValueAt } from './activityChartInspection'
import {
  recordedChartTrace,
  sensorStatistics,
  type RecordedSensorSample,
} from './telemetry'

const sample = (
  activeSeconds: number,
  heartRateBpm: number | null,
  continuityId = 'initial',
): RecordedSensorSample => ({
  activeSeconds,
  heartRateBpm,
  continuityId,
  sourceId: 'sensor',
  observedAtUtc: '2026-12-02T10:00:00Z',
  powerWatts: heartRateBpm === null ? null : heartRateBpm - 100,
  cadenceRpm: heartRateBpm === null ? null : 100,
})

const samples = [
  sample(0, null),
  sample(1, 100),
  sample(2, 150),
  sample(3, null),
  sample(8, 175, 'reconnected'),
  sample(10, null, 'reconnected'),
]

it('inspects nearby raw readings, preserves zero and leaves gaps blank', () => {
  expect(recordedValueAt(samples, 'powerWatts', 1.2)).toBe(0)
  expect(recordedValueAt(samples, 'powerWatts', 1.8)).toBe(50)
  expect(recordedValueAt(samples, 'powerWatts', 2.5)).toBeNull()
  expect(recordedValueAt(samples, 'powerWatts', 6)).toBeNull()
  expect(recordedValueAt(samples, 'powerWatts', 8)).toBe(75)
})

it('reads the planned ramp and range, with no target in free spin', () => {
  const profile = {
    durationSeconds: 30,
    unit: 'watts' as const,
    maximum: 220,
    tooLarge: false,
    segments: [
      {
        key: 'ramp',
        start: 0,
        end: 10,
        a: 100,
        b: 200,
        minimum: null,
        zone: null,
      },
      {
        key: 'range',
        start: 10,
        end: 20,
        a: 220,
        b: 220,
        minimum: 180,
        zone: null,
      },
    ],
  }
  expect(chartTargetAt(profile, 5)).toEqual({
    minimum: null,
    maximum: 150,
    unit: 'watts',
  })
  expect(chartTargetAt(profile, 10)).toEqual({
    minimum: 180,
    maximum: 220,
    unit: 'watts',
  })
  expect(chartTargetAt(profile, 20)).toBeNull()
})

function renderTrace(
  metric: 'heartRateBpm' | 'cadenceRpm' | 'powerWatts',
  readings: readonly RecordedSensorSample[] = samples,
) {
  return renderToStaticMarkup(
    <svg>
      <RecordedTrace
        {...recordedChartTrace(readings, metric)}
        maximum={200}
        durationSeconds={20}
        color="currentColor"
      />
    </svg>,
  )
}

describe('Recorded sensor traces', () => {
  it.each([
    ['heartRateBpm', 'M50,76 L100,49 L400,35.5', 125],
    ['cadenceRpm', 'M50,76 L100,76 L400,76', 100],
    ['powerWatts', 'M50,130 L100,103 L400,89.5', 25],
  ] as const)(
    'connects %s across a dropout without adding measured coverage',
    (metric, path, average) => {
      expect(renderTrace(metric)).toContain(`d="${path} "`)
      expect(sensorStatistics(samples, metric)).toMatchObject({
        coveredSeconds: 1,
        average,
      })
    },
  )

  it('leaves heart rate empty when the sensor has supplied no readings', () => {
    expect(renderTrace('heartRateBpm', [sample(0, null)])).toContain('d=""')
  })
})

it('draws the workout-position indicator one pixel wide', () => {
  const markup = renderToStaticMarkup(
    <TrainingChart
      axis={{ unit: 'W', maximum: 200, ticks: [{ value: 200, label: '200' }] }}
      durationSeconds={20}
      elapsed={8}
      label="Workout chart"
    >
      {null}
    </TrainingChart>,
  )
  expect(markup).toContain(
    'x1="400" x2="400" y1="22" y2="130" stroke="var(--cg-text-primary)" stroke-width="1" vector-effect="non-scaling-stroke"',
  )
})

it.each([true, false])(
  'keeps review grid ticks aligned whether the time labels are displayed (%s)',
  (showTimeAxis) => {
    const markup = renderToStaticMarkup(
      <TrainingChart
        axis={{
          unit: 'W',
          maximum: 200,
          ticks: [{ value: 200, label: '200' }],
        }}
        durationSeconds={601}
        elapsed={601}
        label="Activity chart"
        review={{ showTimeAxis }}
      >
        {null}
      </TrainingChart>,
    )
    expect(markup).toContain('x1="1000" x2="1000"')
    expect(markup).not.toContain('stroke="var(--cg-text-primary)"')
    expect(markup.includes('>9:00</span>')).toBe(showTimeAxis)
    expect(markup.includes('>10:01</span>')).toBe(showTimeAxis)
    expect(markup).not.toContain('>10:00</span>')
  },
)
