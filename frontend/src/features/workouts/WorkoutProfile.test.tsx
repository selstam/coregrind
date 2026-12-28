import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { compileWorkout, type WorkoutDocument } from '@coregrind/workout-core'
import { WorkoutProfile } from './WorkoutProfile'

const firstId = '00000000-0000-4000-8000-000000000001'
const secondId = '00000000-0000-4000-8000-000000000002'
const document: WorkoutDocument = {
  schemaVersion: 2,
  documentType: 'workout',
  name: 'Profile selection regression',
  sport: 'cycling',
  blockDefinitions: [],
  sequence: [
    {
      id: firstId,
      name: 'Steady',
      type: 'steady',
      durationSeconds: 60,
      power: { unit: 'ftp', target: 0.706 },
    },
    {
      id: secondId,
      name: 'Ramp',
      type: 'ramp',
      durationSeconds: 60,
      power: { unit: 'ftp', start: 0.5, end: 0.8 },
    },
  ],
}

describe('WorkoutProfile selection', () => {
  it('highlights only the chosen occurrence of a repeated interval in detail mode', () => {
    const repeated: WorkoutDocument = {
      ...document,
      blockDefinitions: [
        {
          id: '00000000-0000-4000-8000-000000000003',
          name: 'Repeat',
          intervals: [document.sequence[0]],
        },
      ],
      sequence: [
        {
          id: secondId,
          type: 'block',
          blockRef: '00000000-0000-4000-8000-000000000003',
          repeatCount: 3,
        },
      ],
    }
    const key = compileWorkout(repeated).occurrences[1].key
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={repeated}
        ftp={null}
        selectedOccurrenceKey={key}
        onSelectOccurrence={() => {}}
        compact
      />,
    )
    expect(markup.match(/class="profile-selection"/g)).toHaveLength(1)
    expect(
      markup.match(/class="profile-interval"[^>]+aria-pressed="true"/g),
    ).toHaveLength(1)
    expect(markup).toContain('Select an interval to see its structure.')
  })
  it('renders colored intervals without selection outlines when nothing is selected', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile document={document} ftp={null} compact />,
    )
    expect(markup).toContain('<path')
    expect(markup).not.toContain('class="profile-selection"')
  })

  it('outlines only the selected standalone interval', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={document}
        ftp={null}
        selectedId={firstId}
        compact
      />,
    )
    expect(markup.match(/class="profile-selection"/g)).toHaveLength(1)
  })
})

describe('WorkoutProfile interval details', () => {
  const withRangeAndFreeRide: WorkoutDocument = {
    ...document,
    sequence: [
      ...document.sequence,
      {
        id: '00000000-0000-4000-8000-000000000003',
        name: 'Power range',
        type: 'steady',
        durationSeconds: 30,
        power: { unit: 'watts', minimum: 101, maximum: 153 },
      },
      {
        id: '00000000-0000-4000-8000-000000000004',
        name: 'Easy spin',
        type: 'freeRide',
        durationSeconds: 90,
      },
    ],
  }

  it('exposes duration and both power units, preserving ramps and ranges', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={withRangeAndFreeRide}
        ftp={200}
        onSelectOccurrence={() => {}}
        compact
      />,
    )
    expect(markup).toContain('Duration 1:00 · Target 71% FTP (141 W)')
    expect(markup).toContain(
      'Duration 1:00 · Target 50 → 80% FTP (100 → 160 W)',
    )
    expect(markup).toContain('Duration 0:30 · Target 101–153 W (51–77% FTP)')
    expect(markup).toContain('Duration 1:30 · Free ride')
  })

  it('shows the selected interval in its authored unit when FTP is unavailable', () => {
    const key = compileWorkout(withRangeAndFreeRide).occurrences[2].key
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={withRangeAndFreeRide}
        ftp={null}
        selectedOccurrenceKey={key}
        onSelectOccurrence={() => {}}
        compact
      />,
    )
    expect(markup).toContain(
      '<p class="profile-interval-readout"><strong>Power range</strong> · Duration 0:30 · Target 101–153 W</p>',
    )
    expect(markup).toContain('Duration 1:00 · Target 71% FTP"')
  })

  it('shows grade profiles in the selected interval details', () => {
    const gradeWorkout: WorkoutDocument = {
      ...document,
      simulationMode: 'on',
      sequence: [
        {
          ...document.sequence[0],
          gradeProfile: {
            interpolation: 'linear',
            points: [
              { offsetSeconds: 0, percent: 2 },
              { offsetSeconds: 30, percent: 7.5 },
            ],
          },
        },
      ],
    }
    const key = compileWorkout(gradeWorkout).occurrences[0].key
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={gradeWorkout}
        ftp={200}
        selectedOccurrenceKey={key}
        onSelectOccurrence={() => {}}
        compact
      />,
    )
    expect(markup).toContain('Grade 2% → 7.5%')
  })
})

describe('WorkoutProfile layout toggle', () => {
  const cadence = {
    id: '00000000-0000-4000-8000-000000000003',
    name: 'Cadence drill',
    type: 'steady',
    durationSeconds: 30,
    cadenceRpm: { target: 90 },
  } as const
  const freeRide = {
    id: '00000000-0000-4000-8000-000000000004',
    name: 'Easy spin',
    type: 'freeRide',
    durationSeconds: 60,
  } as const

  it.each([
    ['power only', document.sequence, false],
    ['cadence only', [cadence], false],
    ['neither target', [freeRide], false],
    [
      'both targets in different intervals',
      [...document.sequence, cadence],
      true,
    ],
  ] as const)(
    'renders the expected layout controls for %s',
    (_, sequence, visible) => {
      const markup = renderToStaticMarkup(
        <WorkoutProfile
          document={{ ...document, sequence: [...sequence] }}
          ftp={200}
          compact
        />,
      )
      expect(markup.includes('>Separate</button>')).toBe(visible)
      expect(markup).toContain('aria-label="Planned power and cadence')
    },
  )
})

describe('WorkoutProfile power scale', () => {
  it('fits a 80% FTP workout to 90% and 45% labels', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={{
          ...document,
          sequence: [
            {
              id: firstId,
              name: 'Steady',
              type: 'steady',
              durationSeconds: 60,
              power: { unit: 'ftp', target: 0.8 },
            },
          ],
        }}
        ftp={200}
        compact
      />,
    )

    expect(markup).toContain('>90%</text>')
    expect(markup).toContain('>45%</text>')
    expect(markup).not.toContain('>150%</text>')
  })

  it('includes the maximum of a power range in a watts scale', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={{
          ...document,
          sequence: [
            {
              id: firstId,
              name: 'Range',
              type: 'steady',
              durationSeconds: 60,
              power: { unit: 'watts', minimum: 101, maximum: 150 },
            },
          ],
        }}
        ftp={null}
        compact
      />,
    )

    expect(markup).toContain('>160</text>')
    expect(markup).toContain('>80</text>')
    expect(markup).not.toContain('>200</text>')
  })

  it('renders a free-ride-only workout without a non-finite scale', () => {
    const markup = renderToStaticMarkup(
      <WorkoutProfile
        document={{
          ...document,
          sequence: [
            {
              id: firstId,
              name: 'Free ride',
              type: 'freeRide',
              durationSeconds: 60,
            },
          ],
        }}
        ftp={null}
        compact
      />,
    )

    expect(markup).not.toContain('NaN')
    expect(markup).not.toContain('Infinity')
  })
})
