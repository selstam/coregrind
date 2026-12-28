import {
  targetAt,
  type HeartRateLimit,
  type Target,
} from '@coregrind/workout-core'

/** Baseline Test FTP from the ramp: a share of the best one-minute power (ADR 0043). */
export const rampFtpFactor = 0.75
const adjustEverySeconds = 30
const averageSeconds = 15
const stepWatts = 5
const belowMarginBpm = 3
const minimumFtpShare = 0.5
const maximumFtpShare = 1

interface Point {
  at: number
  value: number
}

/**
 * Keeps the ERG target of a heart-rate-limited interval under its limit. Every 30 seconds it compares
 * the 15-second average heart rate with the limit and moves the target 5 W down when above, or 5 W up
 * when more than 3 bpm below. The target stays within 50–100% of the ramp's FTP estimate.
 * Without heart rate the target holds.
 */
export class HeartRateLimiter {
  private peakBpm = 0
  private heart: Point[] = []
  private ramp: Point[] = []
  private bestMinuteWatts = 0
  private key?: string
  private watts: number | null = null
  private adjustedAt = 0

  /** Rebuilds the peak heart rate and ramp power after a recovered session. */
  static fromSamples(
    samples: readonly {
      activeSeconds: number
      heartRateBpm?: number | null
      powerWatts?: number | null
    }[],
    ramp?: { from: number; to: number },
  ) {
    const limiter = new HeartRateLimiter()
    for (const sample of samples) {
      if (sample.heartRateBpm != null)
        limiter.heartRate(sample.activeSeconds, sample.heartRateBpm)
      if (
        ramp &&
        sample.powerWatts != null &&
        sample.activeSeconds >= ramp.from &&
        sample.activeSeconds < ramp.to
      )
        limiter.rampPower(sample.activeSeconds, sample.powerWatts)
    }
    return limiter
  }

  get sessionPeakBpm() {
    return this.peakBpm || null
  }

  heartRate(at: number, bpm: number) {
    if (!Number.isFinite(at) || !Number.isFinite(bpm) || bpm <= 0 || bpm > 250)
      return
    this.peakBpm = Math.max(this.peakBpm, bpm)
    this.heart.push({ at, value: bpm })
    while (this.heart.length && this.heart[0].at < at - averageSeconds)
      this.heart.shift()
  }

  /** Power during the scored ramp, for the FTP estimate the target is clamped to. */
  rampPower(at: number, watts: number) {
    if (!Number.isFinite(at) || !Number.isFinite(watts) || watts < 0) return
    this.ramp.push({ at, value: watts })
    while (this.ramp.length && this.ramp[0].at < at - 60) this.ramp.shift()
    if (at - this.ramp[0].at >= 59)
      this.bestMinuteWatts = Math.max(
        this.bestMinuteWatts,
        this.ramp.reduce((sum, point) => sum + point.value, 0) /
          this.ramp.length,
      )
  }

  ftpEstimate(fallbackFtpWatts: number | null) {
    return this.bestMinuteWatts > 0
      ? rampFtpFactor * this.bestMinuteWatts
      : fallbackFtpWatts
  }

  limitBpm(limit: HeartRateLimit) {
    if (limit.unit === 'bpm') return limit.maximum
    return this.peakBpm ? limit.maximum * this.peakBpm : null
  }

  /** The ERG target for the limited interval `key` at `at` active seconds. */
  target(
    key: string,
    at: number,
    power: Target | undefined,
    limit: HeartRateLimit,
    fallbackFtpWatts: number | null,
  ): number | null {
    const ftp = this.ftpEstimate(fallbackFtpWatts)
    const clamp = (watts: number) =>
      ftp
        ? Math.min(
            ftp * maximumFtpShare,
            Math.max(ftp * minimumFtpShare, watts),
          )
        : watts
    if (key !== this.key) {
      const authored = targetAt(power, 0)
      const start =
        authored === null
          ? null
          : power?.unit === 'ftp'
            ? ftp
              ? authored * ftp
              : null
            : authored
      this.key = key
      this.watts = start === null ? null : clamp(start)
      this.adjustedAt = at
      return this.watts
    }
    if (this.watts === null || at - this.adjustedAt < adjustEverySeconds)
      return this.watts
    this.adjustedAt = at
    const recent = this.heart.filter((point) => point.at >= at - averageSeconds)
    const bpmLimit = this.limitBpm(limit)
    if (!recent.length || bpmLimit === null) return this.watts
    const average =
      recent.reduce((sum, point) => sum + point.value, 0) / recent.length
    if (average > bpmLimit) this.watts = clamp(this.watts - stepWatts)
    else if (average < bpmLimit - belowMarginBpm)
      this.watts = clamp(this.watts + stepWatts)
    return this.watts
  }
}
