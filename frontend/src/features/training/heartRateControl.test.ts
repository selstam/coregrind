import { describe, expect, it } from 'vitest'
import { HeartRateLimiter } from './heartRateControl'

const limit = { unit: 'sessionMaximum' as const, maximum: 0.9 }
const power = { unit: 'ftp' as const, target: 0.7 }

function afterRamp(peak = 190) {
  const limiter = new HeartRateLimiter()
  // A minute at 400 W in the ramp: FTP estimate 300 W.
  for (let at = 0; at <= 60; at++) limiter.rampPower(at, 400)
  limiter.heartRate(60, peak)
  return limiter
}

describe('HeartRateLimiter', () => {
  it('starts from the authored target scaled by the ramp FTP estimate', () => {
    const limiter = afterRamp()
    expect(limiter.ftpEstimate(250)).toBe(300)
    expect(limiter.target('hr', 1000, power, limit, 250)).toBe(210)
  })

  it('lowers the target above the limit and raises it well below', () => {
    const limiter = afterRamp()
    limiter.target('hr', 1000, power, limit, 250)
    for (let at = 1015; at <= 1030; at++) limiter.heartRate(at, 175)
    expect(limiter.target('hr', 1029, power, limit, 250)).toBe(210)
    expect(limiter.target('hr', 1030, power, limit, 250)).toBe(205)
    for (let at = 1046; at <= 1060; at++) limiter.heartRate(at, 160)
    expect(limiter.target('hr', 1060, power, limit, 250)).toBe(210)
    for (let at = 1076; at <= 1090; at++) limiter.heartRate(at, 169)
    expect(limiter.target('hr', 1090, power, limit, 250)).toBe(210)
  })

  it('holds without heart rate and stays within 50 to 100 percent of FTP', () => {
    const limiter = afterRamp()
    limiter.target('hr', 100, { unit: 'watts', target: 500 }, limit, 250)
    expect(limiter.target('hr', 130, power, limit, 250)).toBe(300)
    for (let at = 131; at < 1200; at++) {
      limiter.heartRate(at, 200)
      limiter.target('hr', at, power, limit, 250)
    }
    expect(limiter.target('hr', 1200, power, limit, 250)).toBe(150)
  })

  it('uses a fixed bpm limit and falls back to the session FTP', () => {
    const limiter = new HeartRateLimiter()
    expect(
      limiter.target('hr', 0, power, { unit: 'bpm', maximum: 150 }, 200),
    ).toBe(140)
    for (let at = 16; at <= 30; at++) limiter.heartRate(at, 155)
    expect(
      limiter.target('hr', 30, power, { unit: 'bpm', maximum: 150 }, 200),
    ).toBe(135)
  })

  it('rebuilds the peak and ramp estimate from recorded samples', () => {
    const samples = Array.from({ length: 120 }, (_, at) => ({
      activeSeconds: at,
      powerWatts: at < 60 ? 200 : 400,
      heartRateBpm: 120 + at / 2,
    }))
    const limiter = HeartRateLimiter.fromSamples(samples, { from: 60, to: 121 })
    expect(limiter.sessionPeakBpm).toBe(179.5)
    expect(limiter.ftpEstimate(250)).toBe(300)
  })
})
