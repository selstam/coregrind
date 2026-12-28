import { sensorFreshnessMilliseconds } from '@coregrind/trainer-core'
import { contiguous, type RecordedSensorSample } from './telemetry'

const windowSeconds = 30

/** Integrate measured power and take one rolling-window value per active second. */
export class PowerLoad {
  private previous: RecordedSensorSample | undefined
  private startSeconds = 0
  private nextSecond = 1
  private energyJoules = 0
  private readonly cumulativeEnergy = new Float64Array(windowSeconds)
  private fourthPowerSum = 0
  private windows = 0

  constructor(samples: readonly RecordedSensorSample[] = []) {
    for (const sample of samples) this.add(sample)
  }

  add(sample: RecordedSensorSample) {
    const previous = this.previous
    const watts = sample.powerWatts
    if (watts === null) {
      if (sample.sourceId === previous?.sourceId) this.previous = undefined
      return
    }
    this.previous = sample
    if (
      previous?.activeSeconds === sample.activeSeconds &&
      previous.sourceId === sample.sourceId &&
      previous.continuityId === sample.continuityId
    )
      return

    const previousWatts = previous?.powerWatts
    if (!previous || previousWatts == null || !contiguous(previous, sample)) {
      this.startSeconds = sample.activeSeconds
      this.nextSecond = 1
      this.energyJoules = 0
      this.cumulativeEnergy[0] = 0
      return
    }

    const start = previous.activeSeconds - this.startSeconds
    const end = sample.activeSeconds - this.startSeconds
    const duration = end - start
    for (; this.nextSecond <= end; this.nextSecond++) {
      const offset = this.nextSecond - start
      const wattsAtSecond =
        previousWatts + (watts - previousWatts) * (offset / duration)
      const energyAtSecond =
        this.energyJoules + ((previousWatts + wattsAtSecond) / 2) * offset
      const slot = this.nextSecond % windowSeconds
      if (this.nextSecond >= windowSeconds) {
        const meanWatts =
          (energyAtSecond - this.cumulativeEnergy[slot]) / windowSeconds
        this.fourthPowerSum += meanWatts ** 4
        this.windows++
      }
      this.cumulativeEnergy[slot] = energyAtSecond
    }
    this.energyJoules += ((previousWatts + watts) / 2) * duration
  }

  metrics(ftpWatts: number | null) {
    const normalizedPowerWatts =
      this.windows > 0 ? (this.fourthPowerSum / this.windows) ** 0.25 : null
    const intensityFactor =
      normalizedPowerWatts !== null &&
      ftpWatts !== null &&
      Number.isFinite(ftpWatts) &&
      ftpWatts > 0
        ? normalizedPowerWatts / ftpWatts
        : null
    return { normalizedPowerWatts, intensityFactor }
  }
}

export function activityPowerLoad(
  samples: readonly RecordedSensorSample[],
  { ftpWatts, activeSeconds }: { ftpWatts: number | null; activeSeconds: number },
  coveredPowerSeconds: number,
) {
  const { normalizedPowerWatts, intensityFactor } = new PowerLoad(
    samples,
  ).metrics(ftpWatts)
  const partialPowerCoverage =
    activeSeconds - coveredPowerSeconds > sensorFreshnessMilliseconds / 1000
  const trainingStressScore =
    intensityFactor === null || partialPowerCoverage
      ? null
      : (activeSeconds / 3600) * intensityFactor ** 2 * 100
  return {
    normalizedPowerWatts,
    intensityFactor,
    partialPowerCoverage,
    trainingStressScore,
  }
}
