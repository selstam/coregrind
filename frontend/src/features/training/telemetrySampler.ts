import { sensorFreshnessMilliseconds } from '@coregrind/trainer-core'
import type { RecordedSensorSample } from './telemetry'

/** A reading this much early still counts as the next second's, so a 1 Hz sensor keeps every reading. */
const jitterToleranceSeconds = 0.25

const availabilityKeys = [
  'powerWatts',
  'heartRateBpm',
  'cadenceRpm',
  'speedMetersPerSecond',
  'virtualSpeed',
] as const

/** Whether any metric, or derived virtual speed, became available or unavailable between two readings. */
function availabilityChanged(a: RecordedSensorSample, b: RecordedSensorSample) {
  return availabilityKeys.some((key) => (a[key] == null) !== (b[key] == null))
}

interface SourceState {
  /** The source's last stored sample. */
  kept: RecordedSensorSample
  due: number
  /** The latest reading not stored yet. */
  pending?: RecordedSensorSample
}

/**
 * Chooses which sensor readings a local recording keeps (R1-2). Every reading with power is
 * kept exactly as received, so power, the power curve and work see every reading. Other
 * readings are thinned per source and continuity to one per second of active time: each kept
 * reading sets the next one due a second later (or 0.75 s after it, whichever is later), so N
 * seconds hold at most N + 1 regular samples. A fast sensor stores one sample a second and a
 * 1 Hz sensor keeps every reading despite jitter. Kept readings are never changed.
 *
 * Thinning never hides a gap or shortens coverage. A reading where a metric (or derived virtual
 * speed) becomes unavailable or available again is stored together with the reading before it,
 * so a null stays exactly where it was observed. The latest skipped reading is also stored
 * when it ends a run: before a new continuity
 * (reconnection, resume or recovery), before a gap that would otherwise exceed the sensor
 * freshness limit, and at a pause or the end (`flush`). Checkpoints add it provisionally
 * (`endpoints`), so a recovery from a checkpoint keeps coverage up to its last reading.
 */
export class TelemetrySampler {
  private sources = new Map<string, SourceState>()

  /** The samples to store for a new reading, in order; often none. */
  offer(sample: RecordedSensorSample): RecordedSensorSample[] {
    const state = this.sources.get(sample.sourceId)
    if (
      !state ||
      state.kept.continuityId !== sample.continuityId ||
      availabilityChanged(state.pending ?? state.kept, sample)
    ) {
      const ending = state?.pending ? [state.pending] : []
      this.keep(sample, -Infinity)
      return [...ending, sample]
    }
    // A reading with power is never skipped. Anything pending had no power, so a reading with
    // power after it changed availability and was handled above.
    if (sample.powerWatts != null) {
      this.keep(sample, -Infinity)
      return [sample]
    }
    if (sample.activeSeconds < state.due) {
      state.pending = sample
      return []
    }
    const endsRun =
      sample.activeSeconds - state.kept.activeSeconds >
      sensorFreshnessMilliseconds / 1000
    const ending = state.pending && endsRun ? [state.pending] : []
    this.keep(sample, state.due + 1)
    return [...ending, sample]
  }

  private keep(sample: RecordedSensorSample, due: number) {
    this.sources.set(sample.sourceId, {
      kept: sample,
      due: Math.max(due, sample.activeSeconds + 1 - jitterToleranceSeconds),
    })
  }

  /** Every source's latest reading not stored yet, in recording order, without storing it. */
  endpoints(): RecordedSensorSample[] {
    return [...this.sources.values()]
      .flatMap((state) => (state.pending ? [state.pending] : []))
      .sort((a, b) => a.activeSeconds - b.activeSeconds)
  }

  /** Stores every source's pending reading, for a pause or the end of the ride. */
  flush(): RecordedSensorSample[] {
    const pending = this.endpoints()
    for (const sample of pending) {
      const state = this.sources.get(sample.sourceId)!
      state.kept = sample
      state.pending = undefined
    }
    return pending
  }

  reset() {
    this.sources.clear()
  }
}

/** Adds samples to a recording in active-time order, as storage validation requires. */
export function insertSamples(
  samples: readonly RecordedSensorSample[],
  additions: readonly RecordedSensorSample[],
) {
  const result = [...samples]
  for (const sample of additions) {
    let index = result.length
    while (index > 0 && result[index - 1].activeSeconds > sample.activeSeconds)
      index--
    result.splice(index, 0, sample)
  }
  return result
}
