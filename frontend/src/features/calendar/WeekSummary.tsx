import { formatDuration } from '@coregrind/workout-core'
import type { OriginalPlanWeekSummary, WeekTotals } from '../../api/calendar'

function Tss({ value, covered, total, label }: { value: number; covered: number; total: number; label: string }) {
  return <span aria-label={`${label}: ${covered === 0 ? 'unavailable' : Math.round(value)} TSS, available for ${covered} of ${total} sessions`}>
    {covered === 0 ? '—' : Math.round(value)} <small>TSS · {covered}/{total} with data</small>
  </span>
}

function TotalsCard({ title, totals }: { title: string; totals: WeekTotals }) {
  return <section className="calendar-summary-card" aria-label={title}>
    <h3>{title}</h3>
    <dl>
      <div><dt>Scheduled</dt><dd>{formatDuration(totals.scheduledDurationSeconds)}</dd></div>
      <div><dt>Completed</dt><dd>{formatDuration(totals.completedDurationSeconds)}</dd></div>
      <div><dt>Remaining</dt><dd>{formatDuration(totals.remainingDurationSeconds)}</dd></div>
      <div><dt>Planned TSS</dt><dd><Tss label={`${title} planned`} value={totals.scheduledTss}
        covered={totals.scheduledTssCoveredSessions} total={totals.scheduledSessionCount} /></dd></div>
      <div><dt>Completed TSS</dt><dd><Tss label={`${title} completed`} value={totals.completedTss}
        covered={totals.completedTssCoveredActivities} total={totals.completedSessionCount} /></dd></div>
      <div><dt>Sessions</dt><dd>{totals.scheduledSessionCount} planned · {totals.completedSessionCount} completed · {totals.skippedSessionCount} skipped</dd></div>
    </dl>
  </section>
}

export function WeekSummary({ all, plan, own, originalPlanWeeks }: {
  all: WeekTotals
  plan: WeekTotals
  own: WeekTotals
  originalPlanWeeks: OriginalPlanWeekSummary[]
}) {
  return <section className="calendar-summary" aria-labelledby="calendar-summary-title">
    <h2 id="calendar-summary-title">Week overview</h2>
    <div className="calendar-summary__grid">
      <TotalsCard title="All calendar workouts" totals={all} />
      <TotalsCard title="Plan workouts" totals={plan} />
      <TotalsCard title="Own workouts" totals={own} />
    </div>
    <section className="calendar-original-plans" aria-labelledby="original-plan-title">
      <h3 id="original-plan-title">Original plan progress</h3>
      {originalPlanWeeks.length === 0
        ? <p>No original plan sessions or linked plan rides this week.</p>
        : <div className="calendar-summary__grid">{originalPlanWeeks.map(item =>
          <TotalsCard key={item.planId} title={item.planName} totals={item.totals} />,
        )}</div>}
      <p className="calendar-summary__note">Original planned load stays in its authored week. Completed rides count in the week they started; rides without a calendar workout count in all and own totals.</p>
    </section>
  </section>
}
