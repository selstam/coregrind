import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { activePlanKey, calendarWeekKey, fetchActivePlan, fetchCalendarWeek } from '../api/calendar'
import { PlanDayChart } from '../features/plans/PlanComponents'
import { dashboardPlanTarget, type dashboardActivities } from '../features/training/dashboardActivities'
import { StateMessage } from '../components/StateMessage'

const emptyWeekMessages = [
  'Your bike is waiting. Let’s give it something to do.',
  'No rides yet — but there’s plenty of week left.',
  'The week won’t ride itself.',
  'Your first watt of the week is waiting.',
  'Ready when you are. One ride is all it takes to get started.',
  'A blank week is just a fresh start.',
  'The week is still wide open. Let’s put the first ride on the board.',
]

function WeekMetric({ label, actual, target }: {
  label: string
  actual: string
  target?: string
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>{actual}</strong>
        {target !== undefined && <span> of {target}</span>}
      </dd>
    </div>
  )
}

export function DashboardWeek({ ownerId, today, weekStart, locale, summary, loading, incomplete, onRetry }: {
  ownerId: string
  today: string
  weekStart: string
  locale: string
  summary: ReturnType<typeof dashboardActivities>
  loading: boolean
  incomplete: boolean
  onRetry: () => void
}) {
  const [emptyMessage] = useState(() => emptyWeekMessages[Math.floor(Math.random() * emptyWeekMessages.length)])
  const available = !incomplete && !loading
  const empty = available && summary.rides === 0
  const active = useQuery({
    queryKey: activePlanKey(ownerId, today),
    queryFn: ({ signal }) => fetchActivePlan(today, signal),
  })
  const calendar = useQuery({
    queryKey: calendarWeekKey(ownerId, weekStart),
    queryFn: ({ signal }) => fetchCalendarWeek(weekStart, signal),
    enabled: !!active.data && available && !empty,
  })
  const target = active.isSuccess && active.data && calendar.isSuccess
    ? dashboardPlanTarget(calendar.data.entries, active.data.id)
    : null
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })
  const minutes = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 })
  const hours = (seconds: number) => {
    const rounded = Math.round(seconds / 60)
    return `${number.format(Math.floor(rounded / 60))}:${minutes.format(rounded % 60)}`
  }
  const showTss = available && summary.tssRides > 0
  const partialTss = showTss && summary.tssRides < summary.rides
  const todayIndex = (new Date(today).getUTCDay() + 6) % 7

  return (
    <section className="dashboard-panel dashboard-week" aria-labelledby="dashboard-summary-heading">
      <h2 id="dashboard-summary-heading">This week</h2>
      {empty ? (
        <StateMessage kind="empty" inset headingLevel={3} title="No rides this week" message={emptyMessage} />
      ) : available ? (
        <dl className="dashboard-totals">
          <WeekMetric label="Rides" actual={number.format(summary.rides)}
            target={target ? number.format(target.rides) : undefined} />
          <WeekMetric label="Hours" actual={hours(summary.activeSeconds)}
            target={target?.durationSeconds != null ? hours(target.durationSeconds) : undefined} />
          <WeekMetric label={partialTss ? 'TSS (partial)' : 'TSS'} actual={showTss ? number.format(summary.tss) : '–'}
            target={target?.tss != null ? number.format(target.tss) : undefined} />
        </dl>
      ) : null}
      {available && (
        <PlanDayChart days={summary.days} intensities={summary.intensities}
          label="Recorded riding time this week" todayIndex={todayIndex} />
      )}
      {loading && !incomplete && <StateMessage kind="loading" inset message="Loading this week…" />}
      {incomplete && <StateMessage kind="error" inset error="Could not load this week’s totals." onRetry={onRetry} />}
      {available && !empty && (active.isError || (!!active.data && calendar.isError)) && (
        <StateMessage kind="error" inset error="Could not load the targets from your plan."
          onRetry={() => void (active.isError ? active : calendar).refetch()} />
      )}
    </section>
  )
}
