import { useId, useState } from 'react'
import { formatDuration, formatTarget } from '@coregrind/workout-core'
import type { activityIntervals } from './activityIntervals'

type Interval = ReturnType<typeof activityIntervals>[number]

const groups = [
  {
    name: 'Power (W)',
    columns: ['Min', 'Avg', 'Max', 'Δ target', 'NP (W)', 'Work (kJ)'],
  },
  { name: 'Heart rate (bpm)', columns: ['Min', 'Avg', 'Max'] },
  { name: 'Cadence (rpm)', columns: ['Min', 'Avg', 'Max'] },
]

function deltaLabel(value: number | null) {
  if (value === null) return '—'
  const magnitude = Math.round(Math.abs(value))
  if (magnitude === 0) return '0'
  return `${value < 0 ? '−' : '+'}${magnitude}`
}

function measured(value: number | null) {
  return value === null ? '—' : Math.round(value)
}

export function ActivityIntervalBreakdown({
  intervals,
}: {
  intervals: Interval[]
}) {
  const headingId = useId()
  const noteId = useId()
  const [highlightedRows, setHighlightedRows] = useState<Set<string>>(
    () => new Set(),
  )

  function toggleHighlight(key: string) {
    setHighlightedRows((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <section className="activity-intervals" aria-labelledby={headingId}>
      <h2 id={headingId}>Interval breakdown</h2>
      {intervals.length === 0 ? (
        <p className="studio-muted">No intervals were started.</p>
      ) : (
        <>
          <div className="activity-intervals__frame">
            <table
              aria-labelledby={headingId}
              aria-describedby={noteId}
              role="table"
            >
              <colgroup span={3} />
              <colgroup span={4} />
              <colgroup span={2} />
              <colgroup span={3} />
              <colgroup span={3} />
              <thead role="rowgroup">
                <tr role="row">
                  <th
                    scope="col"
                    rowSpan={2}
                    className="activity-intervals__interval-heading"
                  >
                    Interval
                  </th>
                  <th scope="col" rowSpan={2}>
                    Duration
                  </th>
                  <th scope="col" rowSpan={2}>
                    Target
                  </th>
                  <th
                    scope="colgroup"
                    colSpan={4}
                    className="activity-intervals__group-start"
                  >
                    Power (W)
                  </th>
                  <th
                    scope="col"
                    rowSpan={2}
                    className="activity-intervals__group-start"
                  >
                    NP (W)
                  </th>
                  <th scope="col" rowSpan={2}>
                    Work (kJ)
                  </th>
                  {groups.slice(1).map(({ name, columns }) => (
                    <th
                      key={name}
                      scope="colgroup"
                      colSpan={columns.length}
                      className="activity-intervals__group-start"
                    >
                      {name}
                    </th>
                  ))}
                </tr>
                <tr role="row">
                  {groups.flatMap(({ name, columns }, groupIndex) =>
                    (groupIndex === 0 ? columns.slice(0, 4) : columns).map(
                      (column, index) => (
                        <th
                          key={`${name}/${column}`}
                          scope="col"
                          className={
                            index === 0
                              ? 'activity-intervals__group-start'
                              : undefined
                          }
                        >
                          {column === 'Avg' ? (
                            <strong className="activity-intervals__average">
                              {column}
                            </strong>
                          ) : (
                            column
                          )}
                        </th>
                      ),
                    ),
                  )}
                </tr>
              </thead>
              <tbody
                role="rowgroup"
                data-has-highlights={highlightedRows.size > 0}
              >
                {intervals.map((row) => {
                  const { occurrence, power, heartRate, cadence } = row
                  const intervalName =
                    occurrence.interval.name || occurrence.interval.type
                  const repetition = occurrence.instanceId
                    ? ` · repetition ${occurrence.repetitionIndex + 1}`
                    : ''
                  const delta = deltaLabel(row.deltaWatts)
                  const values = [
                    [
                      measured(power.minimum),
                      measured(power.average),
                      measured(power.maximum),
                      delta,
                      measured(row.normalizedPowerWatts),
                      power.integral === null
                        ? '—'
                        : (power.integral / 1000).toFixed(1),
                    ],
                    [
                      measured(heartRate.minimum),
                      measured(heartRate.average),
                      measured(heartRate.maximum),
                    ],
                    [
                      measured(cadence.minimum),
                      measured(cadence.average),
                      measured(cadence.maximum),
                    ],
                  ]
                  return (
                    <tr
                      key={occurrence.key}
                      role="row"
                      data-highlighted={highlightedRows.has(occurrence.key)}
                      onClick={() => toggleHighlight(occurrence.key)}
                    >
                      <th
                        scope="row"
                        role="rowheader"
                        className="activity-intervals__name"
                      >
                        <button
                          type="button"
                          className="activity-intervals__highlight"
                          aria-label={`Highlight ${intervalName}${repetition}`}
                          aria-pressed={highlightedRows.has(occurrence.key)}
                        />
                        {intervalName}
                        {repetition}
                        <small>
                          {formatDuration(occurrence.offsetSeconds)}
                        </small>
                      </th>
                      <td role="cell" className="activity-intervals__meta">
                        <span
                          className="activity-intervals__mobile-label"
                          aria-hidden="true"
                        >
                          Duration
                        </span>
                        {formatDuration(row.durationSeconds)}
                      </td>
                      <td role="cell" className="activity-intervals__meta">
                        <span
                          className="activity-intervals__mobile-label"
                          aria-hidden="true"
                        >
                          Target
                        </span>
                        {formatTarget(row.targetWatts) || '—'}
                      </td>
                      {groups.flatMap(({ name, columns }, groupIndex) =>
                        columns.map((column, index) => (
                          <td
                            key={`${name}/${column}`}
                            role="cell"
                            className={
                              index < 3
                                ? `activity-intervals__group-top${index === 0 ? ' activity-intervals__group-start' : ''}`
                                : index === 4
                                  ? 'activity-intervals__group-start'
                                  : undefined
                            }
                          >
                            {index === 0 && (
                              <span
                                className="activity-intervals__mobile-group"
                                aria-hidden="true"
                              >
                                {name}
                              </span>
                            )}
                            <span
                              className="activity-intervals__mobile-label"
                              aria-hidden="true"
                            >
                              {column}
                            </span>
                            {column === 'Avg' ? (
                              <strong className="activity-intervals__average">
                                {values[groupIndex][index]}
                              </strong>
                            ) : column === 'Δ target' ? (
                              <strong
                                className={
                                  delta.startsWith('−')
                                    ? 'activity-intervals__below'
                                    : delta.startsWith('+')
                                      ? 'activity-intervals__above'
                                      : undefined
                                }
                              >
                                {delta}
                              </strong>
                            ) : (
                              values[groupIndex][index]
                            )}
                          </td>
                        )),
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p id={noteId} className="activity-intervals__note">
            Δ target is average power minus the intensity-adjusted target over
            the same recorded time. The Target column shows the planned target.
          </p>
        </>
      )}
    </section>
  )
}
