import { effectiveSessionTarget, WorkoutSession } from '@coregrind/workout-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import {
  formatDockPowerTarget,
  trainingChartAxis,
  trainingHeartRateAxis,
  trainingProfile,
  type TrainingProfileSnapshot,
} from './presentation'
import { TrainingGraphs } from './TrainingGraphs'

it('formats a resolved FTP target in whole watts at the current intensity', () => {
  const target = effectiveSessionTarget(
    { unit: 'ftp', target: 0.74 },
    0,
    250,
    105,
  )

  expect(formatDockPowerTarget(target)).toBe('194 W')
})

it('keeps absolute watt ranges and withholds unresolved or absent targets', () => {
  expect(
    formatDockPowerTarget({ unit: 'watts', minimum: 0, maximum: 155.7 }),
  ).toBe('0–156 W')
  expect(
    formatDockPowerTarget(
      effectiveSessionTarget({ unit: 'ftp', target: 0.74 }, 0, null),
    ),
  ).toBeUndefined()
  expect(formatDockPowerTarget(undefined)).toBeUndefined()
})

it('plots dock targets and measured power on one watt scale', () => {
  const snapshot: TrainingProfileSnapshot = {
    workout: {
      schemaVersion: 2,
      documentType: 'workout',
      name: 'Relative power',
      sport: 'cycling',
      blockDefinitions: [],
      sequence: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Warm-up',
          type: 'ramp',
          durationSeconds: 30,
          power: { unit: 'ftp', start: 0.5, end: 0.65 },
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          name: 'Steady',
          type: 'steady',
          durationSeconds: 30,
          power: { unit: 'ftp', target: 0.95 },
        },
      ],
    },
    ftpWatts: null,
    initialIntensityPercent: 100,
    intensityPercent: 100,
    events: [],
  }

  expect(trainingProfile(snapshot, 0, true)).toMatchObject({
    unit: 'watts',
    segments: [
      { a: null, b: null },
      { a: null, b: null },
    ],
  })
  expect(trainingProfile({ ...snapshot, ftpWatts: 200 }, 0)).toMatchObject({
    unit: 'watts',
    segments: [
      { a: 100, b: 130, zone: 1 },
      { a: 190, b: 190, zone: 4 },
    ],
  })

  const atUtc = '2026-12-03T12:00:00Z'
  let nowMilliseconds = 0
  const session = new WorkoutSession(
    {
      ownerId: 'owner',
      workout: snapshot.workout,
      ftpWatts: 200,
      weightKg: null,
    },
    { nowMilliseconds: () => nowMilliseconds, utcNow: () => atUtc },
  )
  const targetText = () => {
    const occurrence = session.currentOccurrence!
    return formatDockPowerTarget(
      effectiveSessionTarget(
        occurrence.interval.power,
        (session.activeSeconds - occurrence.offsetSeconds) /
          occurrence.interval.durationSeconds!,
        session.snapshot().ftpWatts,
        session.intensityPercent,
      ),
    )
  }
  expect(targetText()).toBe('100 W')
  session.startCountdown()
  expect(targetText()).toBe('100 W')
  nowMilliseconds = 3000
  session.tick()
  nowMilliseconds = 18000
  session.tick()
  expect(targetText()).toBe('115 W')
  nowMilliseconds = 33000
  session.tick()
  expect(targetText()).toBe('190 W')
  const view = renderToStaticMarkup(
    createElement(TrainingGraphs, {
      snapshot: session.snapshot(),
      elapsed: 10,
      durationSeconds: 60,
      telemetry: {
        schemaVersion: 1,
        sources: [],
        events: [],
        samples: [
          {
            activeSeconds: 10,
            continuityId: 'sample',
            sourceId: 'sensor',
            observedAtUtc: atUtc,
            powerWatts: 160,
            cadenceRpm: null,
            heartRateBpm: null,
          },
        ],
      },
    }),
  )
  expect(view).toContain('fill="var(--cg-zone-1)"')
  expect(view).toContain('fill="var(--cg-zone-4)"')
  expect(view).toContain('stroke="var(--cg-telemetry-power)"')
  expect(view.match(/class="training-profile__unit">W<\/span>/g)).toHaveLength(
    1,
  )
  expect(view).not.toContain('% FTP')
})

it('keeps zero-based chart axes unchanged', () => {
  const axis = trainingChartAxis(176)
  expect(axis.minimum).toBe(0)
  expect(axis.maximum).toBe(200)
  expect(axis.ticks.map(({ label }) => label)).toEqual([
    '0',
    '50',
    '100',
    '150',
    '200',
  ])
})

it('fits a reviewed heart-rate axis to the recorded range', () => {
  const axis = trainingHeartRateAxis(99, 144)
  expect(axis.minimum).toBe(90)
  expect(axis.maximum).toBe(150)
  expect(axis.ticks.map(({ label }) => label)).toEqual([
    '90',
    '100',
    '110',
    '120',
    '130',
    '140',
    '150',
  ])
  expect(trainingHeartRateAxis(62, 191)).toMatchObject({
    minimum: 50,
    maximum: 200,
  })
})

it('keeps a flat heart-rate trace readable and never below zero', () => {
  const flat = trainingHeartRateAxis(120, 120)
  expect(flat.minimum).toBeLessThan(120)
  expect(flat.maximum).toBeGreaterThan(120)
  expect(trainingHeartRateAxis(2, 40).minimum).toBe(0)
})

it('always returns ticks for an empty, missing or non-finite range', () => {
  for (const axis of [
    trainingChartAxis(0),
    trainingChartAxis(Number.NaN),
    trainingChartAxis(Infinity),
    trainingChartAxis(100, 1, 100),
    trainingChartAxis(100, 1, undefined as unknown as number),
    trainingHeartRateAxis(undefined as unknown as number, 150),
    trainingHeartRateAxis(Number.NaN, Number.NaN),
  ]) {
    expect(axis.ticks.length).toBeGreaterThan(1)
    expect(Number.isFinite(axis.minimum)).toBe(true)
    expect(axis.maximum).toBeGreaterThan(axis.minimum)
  }
})
