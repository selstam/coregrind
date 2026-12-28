import { describe, expect, it } from 'vitest'
import { activityPowerLoad, PowerLoad } from './powerLoad'

function sample(
  activeSeconds: number,
  powerWatts: number | null,
  sourceId = 'power',
  continuityId = 'segment',
) {
  return {
    sourceId,
    continuityId,
    activeSeconds,
    powerWatts,
    heartRateBpm: null,
    cadenceRpm: null,
    observedAtUtc: '2026-12-03T00:00:00Z',
  }
}

describe('live power load', () => {
  it('requires 30 continuous seconds and accepts observed zero without FTP', () => {
    const load = new PowerLoad()
    for (let second = 0; second < 30; second++) load.add(sample(second, 0))
    expect(load.metrics(200)).toEqual({
      normalizedPowerWatts: null,
      intensityFactor: null,
    })
    load.add(sample(30, 0))
    expect(load.metrics(200)).toEqual({
      normalizedPowerWatts: 0,
      intensityFactor: 0,
    })
    for (const ftp of [null, 0, -200, Infinity, NaN])
      expect(load.metrics(ftp)).toEqual({
        normalizedPowerWatts: 0,
        intensityFactor: null,
      })
  })

  it('weights rolling means by time when power and packet timing vary', () => {
    const load = new PowerLoad()
    const offsets = [0.25, 1.5, 0.75, 1.5]
    let seconds = 0
    load.add(sample(seconds, 100))
    for (let index = 0; seconds < 60; index++) {
      seconds += offsets[index % offsets.length]
      load.add(sample(seconds, 100 + 2 * seconds))
      load.add(sample(seconds, null, 'cadence'))
    }
    const sum = Array.from({ length: 31 }, (_, i) => (130 + 2 * i) ** 4).reduce(
      (total, fourthPower) => total + fourthPower,
      0,
    )
    const expected = (sum / 31) ** 0.25
    expect(load.metrics(200).normalizedPowerWatts).toBeCloseTo(expected)
    expect(load.metrics(200).intensityFactor).toBeCloseTo(expected / 200)
  })

  it.each([
    ['a stale gap', 34, 'power', 'segment'],
    ['missing power', 32, 'power', 'segment'],
    ['a pause or reconnect', 31, 'power', 'new-segment'],
    ['a source handover', 31, 'new-power', 'segment'],
  ] as const)(
    'starts a new window after %s and keeps prior eligible windows',
    (reason, start, source, continuity) => {
      const load = new PowerLoad()
      for (let second = 0; second <= 30; second++) load.add(sample(second, 200))
      if (reason === 'missing power') load.add(sample(31, null))
      for (let second = start; second < start + 30; second++)
        load.add(sample(second, 0, source, continuity))
      expect(load.metrics(250)).toEqual({
        normalizedPowerWatts: 200,
        intensityFactor: 0.8,
      })
      load.add(sample(start + 30, 0, source, continuity))
      expect(load.metrics(250).normalizedPowerWatts).toBeCloseTo(
        200 / 2 ** 0.25,
      )
    },
  )
})

describe('activity training stress score', () => {
  it.each([
    [3600, 1, 100],
    [1800, 0.8, 32],
    [5400, 0.7, 73.5],
  ])('scores %i seconds at IF %s as TSS %s', (activeSeconds, intensityFactor, expected) => {
    const samples = Array.from({ length: activeSeconds + 1 }, (_, second) =>
      sample(second, 200 * intensityFactor),
    )
    const result = activityPowerLoad(samples, { ftpWatts: 200, activeSeconds }, activeSeconds)
    expect(result.intensityFactor).toBeCloseTo(intensityFactor, 9)
    expect(result.trainingStressScore).toBeCloseTo(expected, 9)
  })

  it('keeps IF when power coverage is partial and applies the 2.5 second TSS threshold', () => {
    const samples = Array.from({ length: 61 }, (_, second) => sample(second, 200))
    expect(activityPowerLoad(samples, { ftpWatts: 200, activeSeconds: 60 }, 57.5))
      .toMatchObject({ intensityFactor: 1, partialPowerCoverage: false, trainingStressScore: 100 / 60 })
    expect(activityPowerLoad(samples, { ftpWatts: 200, activeSeconds: 60 }, 57.49))
      .toMatchObject({ intensityFactor: 1, partialPowerCoverage: true, trainingStressScore: null })
  })

  it('requires valid FTP and at least 30 active seconds, while scoring observed zero power', () => {
    const samples = Array.from({ length: 61 }, (_, second) => sample(second, 0))
    expect(activityPowerLoad(samples, { ftpWatts: null, activeSeconds: 60 }, 60).trainingStressScore).toBeNull()
    expect(activityPowerLoad(samples, { ftpWatts: 0, activeSeconds: 60 }, 60).trainingStressScore).toBeNull()
    expect(activityPowerLoad(samples.slice(0, 30), { ftpWatts: 200, activeSeconds: 29 }, 29).trainingStressScore).toBeNull()
    expect(activityPowerLoad(samples, { ftpWatts: 200, activeSeconds: 60 }, 60).trainingStressScore).toBe(0)
  })
})
