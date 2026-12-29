import { useMemo, useState } from 'react'
import {
  endsInFreeSpin,
  formatDuration,
  sessionPlan,
} from '@coregrind/workout-core'
import { ActivityIntervalBreakdown } from './ActivityIntervalBreakdown'
import { activityIntervals } from './activityIntervals'
import { sensorStatistics } from './telemetry'
import { activityPowerLoad } from './powerLoad'
import { TrainingGraphs } from './TrainingGraphs'
import type { LocalSessionRecord } from './storage'
import { displayDistance } from './virtualDistance'
import { Button } from '../../components/Button'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

function SensorSummary({
  label,
  unit,
  sourceNote,
  statistics: { average, maximum },
}: {
  label: string
  unit: string
  sourceNote?: string
  statistics: ReturnType<typeof sensorStatistics>
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>
          {average === null ? '—' : `${Math.round(average)} ${unit}`}
        </strong>
        <small>
          {average === null ? 'Avg unavailable' : 'Avg'}
          {maximum !== null && ` · ${Math.round(maximum)} ${unit} max`}
        </small>
        {sourceNote && <small>{sourceNote}</small>}
      </dd>
    </div>
  )
}

export function ActivityAnalysis({ record }: { record: LocalSessionRecord }) {
  const [shown, setShown] = useState(100)
  const snapshot = record.snapshot
  const { activeSeconds, ftpWatts } = snapshot
  const plan = useMemo(
    () => sessionPlan(snapshot),
    [snapshot.workout, snapshot.rampEnd],
  )
  const statistics = useMemo(() => {
    const samples = record.telemetry?.samples ?? []
    const power = sensorStatistics(samples, 'powerWatts')
    const virtualIds = new Set(
      record.telemetry?.sources
        .filter(
          (source) =>
            source.kind === 'virtual' && source.metrics.includes('powerWatts'),
        )
        .map((source) => source.id),
    )
    return {
      power,
      simulatedPower:
        virtualIds.size > 0 &&
        samples.some(
          (sample) =>
            sample.powerWatts !== null && virtualIds.has(sample.sourceId),
        ),
      hr: sensorStatistics(samples, 'heartRateBpm'),
      cadence: sensorStatistics(samples, 'cadenceRpm'),
      powerLoad: activityPowerLoad(
        samples,
        { activeSeconds, ftpWatts },
        power.coveredSeconds,
      ),
    }
  }, [record.telemetry, activeSeconds, ftpWatts])
  const {
    normalizedPowerWatts,
    intensityFactor,
    partialPowerCoverage,
    trainingStressScore,
  } = statistics.powerLoad
  const distance = displayDistance(
    record.virtualDistance?.distanceMeters,
    record.preferences.unitSystem,
  )
  const intervals = useMemo(
    () =>
      plan
        ? activityIntervals(plan, snapshot, record.telemetry?.samples ?? [])
        : [],
    [plan, snapshot, record.telemetry?.samples],
  )
  const events = snapshot.events.filter((event) =>
    ['pause', 'resume', 'intensity', 'recover'].includes(event.type),
  )
  return (
    <>
      <dl
        className="activity-metrics activity-metrics--overview"
        aria-label="Activity totals"
      >
        <div>
          <dt>Active time</dt>
          <dd>
            <strong>{formatDuration(snapshot.activeSeconds)}</strong>
          </dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>
            <strong>
              {distance.value === undefined
                ? '—'
                : `${distance.value} ${distance.unit}`}
            </strong>
          </dd>
        </div>
        <div>
          <dt>Work</dt>
          <dd>
            <strong>
              {statistics.power.integral === null
                ? '—'
                : `${(statistics.power.integral / 1000).toFixed(1)} kJ`}
            </strong>
          </dd>
        </div>
        {plan && !endsInFreeSpin(snapshot) && (
          <div>
            <dt>Completion</dt>
            <dd>
              <strong>
                {Math.min(
                  100,
                  (snapshot.activeSeconds / plan.durationSeconds) * 100,
                ).toFixed(1)}
                %
              </strong>
            </dd>
          </div>
        )}
      </dl>
      <dl
        className="activity-metrics activity-metrics--sensors"
        aria-label="Sensor and power metrics"
      >
        <SensorSummary
          label="Power"
          unit="W"
          statistics={statistics.power}
        />
        <SensorSummary
          label="Heart rate"
          unit="bpm"
          statistics={statistics.hr}
        />
        <SensorSummary
          label="Cadence"
          unit="rpm"
          statistics={statistics.cadence}
        />
        <div>
          <dt>Normalized Power (NP)</dt>
          <dd>
            <strong>
              {normalizedPowerWatts === null
                ? '—'
                : `${Math.round(normalizedPowerWatts)} W`}
            </strong>
            {normalizedPowerWatts !== null && partialPowerCoverage && (
              <small>Partial power coverage</small>
            )}
          </dd>
        </div>
        <div>
          <dt>Intensity Factor (IF)</dt>
          <dd>
            <strong>{intensityFactor?.toFixed(2) ?? '—'}</strong>
          </dd>
        </div>
        <div>
          <dt>Training Stress Score (TSS)</dt>
          <dd>
            <strong>
              {trainingStressScore === null ? '—' : Math.round(trainingStressScore)}
            </strong>
          </dd>
        </div>
      </dl>
      <TrainingGraphs
        snapshot={snapshot}
        elapsed={snapshot.activeSeconds}
        durationSeconds={
          endsInFreeSpin(snapshot) ? null : (plan?.durationSeconds ?? null)
        }
        telemetry={record.telemetry}
        review
        exportActivity={{ id: record.id, name: record.name }}
      />
      {plan && (
        <ActivityIntervalBreakdown key={record.id} intervals={intervals} />
      )}
      {events.length > 0 && (
        <section
          className="activity-analysis studio-panel"
          aria-label="Session breakdown"
        >
          <details>
            <summary>
              Session events ({events.length})
              <Icon icon={ChevronDown} className="expand-icon" />
            </summary>
            <ol>
              {events.slice(0, shown).map((event, index) => (
                <li key={index}>
                  {formatDuration(event.activeSeconds)} · {event.type}
                  {event.intensityPercent !== undefined
                    ? ` · ${event.intensityPercent}% intensity`
                    : ''}
                  {event.pauseReason
                    ? ` · ${event.pauseReason === 'autoPause' ? 'Auto-pause' : event.pauseReason}`
                    : ''}
                </li>
              ))}
            </ol>
            {shown < events.length && (
              <Button variant="secondary" onClick={() => setShown(shown + 100)}>
                Show more events
              </Button>
            )}
          </details>
        </section>
      )}
    </>
  )
}
