import { useEffect, useState } from 'react'
import {
  formatDuration,
  formatTarget,
  type Step,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { WorkoutProfile, WorkoutStats, usePlan } from './WorkoutProfile'
import { formatIntervalPower } from './intervalDisplay'
import { Button } from '../../components/Button'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

function IntervalSummary({
  step,
  offsetSeconds,
  ftp,
}: {
  step: Step
  offsetSeconds: number
  ftp: number | null
}) {
  return (
    <details open>
      <summary>
        {step.name} · {formatDuration(step.durationSeconds)}
        {step.power
          ? ` · ${formatIntervalPower(step.power, ftp)}`
          : step.type === 'freeRide'
            ? ' · Free ride'
            : ''}
        {step.cadenceRpm ? ` · ${formatTarget(step.cadenceRpm)}` : ''}
        <Icon icon={ChevronDown} className="expand-icon" />
      </summary>
      {step.description && (
        <p className="studio-description">{step.description}</p>
      )}
      {step.prompts?.map((p) => (
        <p key={p.id} className="studio-description">
          <span className="interval-message-time">
            {formatDuration(
              offsetSeconds +
                (p.anchor === 'end'
                  ? step.durationSeconds! - p.offsetSeconds
                  : p.offsetSeconds),
            ).padStart(5, '0')}
          </span>{' '}
          {p.text}
        </p>
      ))}
    </details>
  )
}

export function WorkoutPreview({
  document,
  ftp,
}: {
  document: WorkoutDocument
  ftp: number | null
}) {
  const [selectedOccurrenceKey, setSelectedOccurrenceKey] = useState<string>()
  const plan = usePlan(document)
  const selectedOccurrence = plan?.occurrences.find(
    (o) => o.key === selectedOccurrenceKey,
  )
  useEffect(() => {
    if (!selectedOccurrenceKey) return
    const clearOutsideIntervals = (event: MouseEvent) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest('[data-workout-interval]')
      ) {
        setSelectedOccurrenceKey(undefined)
      }
    }
    window.document.addEventListener('click', clearOutsideIntervals, true)
    return () =>
      window.document.removeEventListener('click', clearOutsideIntervals, true)
  }, [selectedOccurrenceKey])
  return (
    <>
      <p className="studio-description">{document.description}</p>
      {document.simulationMode === 'on' && (
        <p className="studio-muted">
          Grade profiles are saved as guidance. Trainer grade simulation is not
          available in this CoreGrind version.
        </p>
      )}
      <WorkoutStats document={document} ftp={ftp} />
      <WorkoutProfile
        document={document}
        ftp={ftp}
        selectedOccurrenceKey={selectedOccurrenceKey}
        onSelectOccurrence={setSelectedOccurrenceKey}
        compact
      />
      {selectedOccurrence && (
        <section
          className="studio-panel"
          aria-label="Selected interval structure"
          aria-live="polite"
        >
          <div className="studio-heading">
            <h2>Selected interval</h2>
            <Button
              variant="secondary"
              type="button"
              onClick={() => setSelectedOccurrenceKey(undefined)}
            >
              Clear selection
            </Button>
          </div>
          <p className="studio-muted">
            Starts at {formatDuration(selectedOccurrence.offsetSeconds)}
            {selectedOccurrence.instanceId &&
              ` · Repetition ${selectedOccurrence.repetitionIndex + 1}`}
            {selectedOccurrence.isRecovery && ' · Recovery'}
          </p>
          <IntervalSummary
            key={selectedOccurrence.key}
            step={selectedOccurrence.interval}
            offsetSeconds={selectedOccurrence.offsetSeconds}
            ftp={ftp}
          />
        </section>
      )}
    </>
  )
}
