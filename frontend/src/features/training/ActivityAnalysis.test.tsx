import { WorkoutSession, type SessionEvent } from '@coregrind/workout-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ActivityAnalysis } from './ActivityAnalysis'
import { defaultTrainingPreferences, type LocalSessionRecord } from './storage'
import type { RecordedSensorSample } from './telemetry'

const observedAtUtc = '2026-12-03T12:00:00Z'
const ownerId = 'test-rider'
const source = {
  id: 'trainer',
  name: 'Test trainer',
  kind: 'virtual' as const,
  metrics: ['powerWatts' as const],
}
const powerSamples = (
  powerWatts: number,
  lastSecond = 30,
): RecordedSensorSample[] =>
  Array.from({ length: lastSecond + 1 }, (_, activeSeconds) => ({
    sourceId: source.id,
    continuityId: 'segment',
    observedAtUtc,
    activeSeconds,
    powerWatts,
    heartRateBpm: null,
    cadenceRpm: null,
  }))

function renderActivity(
  ftpWatts: number | null,
  samples?: RecordedSensorSample[],
  activeSeconds = 30,
  events: SessionEvent[] = [],
) {
  const session = new WorkoutSession(
    { ownerId, workout: null, weightKg: null, ftpWatts },
    { nowMilliseconds: () => 0, utcNow: () => observedAtUtc },
  ).snapshot()
  const record: LocalSessionRecord = {
    ownerId,
    id: session.id,
    snapshot: { ...session, status: 'completed', activeSeconds, events },
    name: 'Free ride',
    notes: '',
    rpe: null,
    preferences: defaultTrainingPreferences,
    telemetry: samples && {
      schemaVersion: 1,
      sources: [source],
      samples,
      events: [],
    },
  }
  return renderToStaticMarkup(<ActivityAnalysis record={record} />)
}

describe('activity power metrics', () => {
  it('displays NP and IF as full metrics using the FTP saved with the ride', () => {
    const markup = renderActivity(240, powerSamples(180))
    expect(markup).not.toContain('Includes simulated power')
    expect(markup).toContain(
      '<dt>Normalized Power (NP)</dt><dd><strong>180 W</strong></dd>',
    )
    expect(markup).toContain(
      '<dt>Intensity Factor (IF)</dt><dd><strong>0.75</strong></dd>',
    )
    expect(markup).not.toContain('Partial power coverage')
  })

  it('shows zero NP and labels partial coverage on a legacy ride without FTP', () => {
    const markup = renderActivity(null, powerSamples(0), 60)
    expect(markup).toContain(
      '<dt>Normalized Power (NP)</dt><dd><strong>0 W</strong><small>Partial power coverage</small></dd>',
    )
    expect(markup).toContain(
      '<dt>Intensity Factor (IF)</dt><dd><strong>—</strong></dd>',
    )
  })

  it('displays measured TSS with the saved FTP without a simulated-power note', () => {
    const markup = renderActivity(240, powerSamples(177, 3600), 3600)
    expect(markup).toContain(
      '<dt>Training Stress Score (TSS)</dt><dd><strong>54</strong></dd>',
    )
    expect(markup).not.toContain('Includes simulated power')
  })

  it('displays zero TSS for observed zero power with sufficient coverage', () => {
    expect(renderActivity(240, powerSamples(0), 32.5)).toContain(
      '<dt>Training Stress Score (TSS)</dt><dd><strong>0</strong>',
    )
  })

  it.each([
    [null, 30],
    [240, 32.51],
  ] as const)(
    'withholds TSS when FTP is %s and active time is %s seconds with 30 seconds covered',
    (ftpWatts, activeSeconds) => {
      expect(renderActivity(ftpWatts, powerSamples(180), activeSeconds)).toContain(
        '<dt>Training Stress Score (TSS)</dt><dd><strong>—</strong></dd>',
      )
    },
  )

  it.each([undefined, powerSamples(180, 29)])(
    'displays unavailable metrics when no complete power window exists',
    (samples) => {
      const markup = renderActivity(240, samples)
      expect(markup).toContain(
        '<dt>Normalized Power (NP)</dt><dd><strong>—</strong></dd>',
      )
      expect(markup).toContain(
        '<dt>Intensity Factor (IF)</dt><dd><strong>—</strong></dd>',
      )
      expect(markup).toContain(
        '<dt>Training Stress Score (TSS)</dt><dd><strong>—</strong></dd>',
      )
    },
  )
})

describe('activity session events', () => {
  it('omits the panel when only routine lifecycle events were recorded', () => {
    const markup = renderActivity(null, undefined, 30, [
      { type: 'start', activeSeconds: 0, atUtc: observedAtUtc },
      { type: 'complete', activeSeconds: 30, atUtc: observedAtUtc },
    ])
    expect(markup).not.toContain('Session events')
    expect(markup).not.toContain('Session breakdown')
  })

  it('shows the panel for a recorded pause', () => {
    const markup = renderActivity(null, undefined, 30, [
      {
        type: 'pause',
        activeSeconds: 10,
        atUtc: observedAtUtc,
        pauseReason: 'autoPause',
      },
    ])
    expect(markup).toContain('<summary>Session events (1)</summary>')
    expect(markup).toContain('<li>0:10 · pause · Auto-pause</li>')
  })
})
