import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { abandonPlan, calendarKey, type ActivePlan, type PlanCatalogItem } from '../../api/calendar'
import { Dialog } from '../../components/Dialog'
import { displayDate, mondayOf } from '../calendar/calendarDates'
import { workoutFocusLabel } from '../workouts/workoutFocus'
import {
  dayChartDescription, dayIntensities, dayIntensity, formatMinutes, planWeeks, weekdayNames, weekdayShort, weeklyHours,
  weeklySessions,
} from './planCatalog'
import '../calendar/calendar.css'
import './plans.css'
import { scheduleName } from '../calendar/scheduleName'
import { Button, ButtonLink } from '../../components/Button'
import { ArrowRight, Calendar, Clock, Layers } from 'lucide-react'
import { Icon } from '../../components/Icon'

export const planPath = (plan: { id: string; version: number }) => `/plans/${plan.id}/${plan.version}`

/**
 * Riding time per weekday, Monday first. Bars are relative to the busiest day of this chart; when intensities are
 * given, each bar is coloured by how hard that day is.
 */
export function PlanDayChart({ days, intensities, label, todayIndex }: {
  days: number[]
  intensities?: readonly (number | null)[]
  label: string
  todayIndex?: number
}) {
  const max = Math.max(...days, 1)
  const todayName = todayIndex === undefined ? undefined : weekdayNames[todayIndex]
  const description = dayChartDescription(days, intensities)
  return (
    <figure className="plan-day-chart" role="img"
      aria-label={`${label}: ${description}${todayName ? `. Today is ${todayName}.` : ''}`}>
      {days.map((seconds, index) => {
        const intensity = dayIntensity(intensities?.[index])
        return (
          <div className="plan-day-chart__day" key={weekdayShort[index]} aria-hidden="true"
            title={seconds > 0 ? `${weekdayNames[index]}: ${formatMinutes(seconds)}${intensity ? ` · ${intensity.label}` : ''}` : undefined}>
            <span className="plan-day-chart__track">
              {seconds > 0 && <span className="plan-day-chart__bar" data-zone={intensity?.zone}
                style={{ blockSize: `${Math.max(8, (seconds / max) * 100)}%` }} />}
            </span>
            <span className="plan-day-chart__label" data-today={index === todayIndex || undefined}>
              {weekdayShort[index]}
            </span>
          </div>
        )
      })}
    </figure>
  )
}

/** Key for the day chart colours, easiest first. */
export function PlanIntensityLegend() {
  return (
    <ul className="plan-intensity-legend" aria-label="Day colours show how hard each day is">
      {dayIntensities.map(({ zone, label }) => (
        <li key={zone}><span className="plan-intensity-legend__swatch" data-zone={zone} aria-hidden="true" />{label}</li>
      ))}
    </ul>
  )
}

export function PlanFacts({ plan }: { plan: PlanCatalogItem }) {
  return (
    <div className="plan-facts">
      <span><Icon icon={Calendar} size="small" />{planWeeks(plan.summary.weekCount)}</span>
      <span><Icon icon={Layers} size="small" />{weeklySessions(plan.summary)}</span>
      <span><Icon icon={Clock} size="small" />{weeklyHours(plan.summary)}</span>
    </div>
  )
}

export function PlanCard({ plan }: { plan: PlanCatalogItem }) {
  return (
    <article className="plan-card">
      <PlanDayChart days={plan.summary.averageDayDurationSeconds} intensities={plan.summary.averageDayIntensityFactor}
        label="Average riding time per day" />
      <h3><Link to={planPath(plan)} className="plan-card__title">{plan.name}</Link></h3>
      <PlanFacts plan={plan} />
      {plan.description && <p className="plan-card__description">{plan.description}</p>}
      {/* The title is the card's link for keyboards and screen readers; this is the same link drawn as a button. */}
      <ButtonLink to={planPath(plan)} variant="primary" className="plan-card__button" aria-hidden="true" tabIndex={-1}>
        View plan <Icon icon={ArrowRight} />
      </ButtonLink>
    </article>
  )
}

export function ActivePlanBanner({ plan, onAbandon }: { plan: ActivePlan; onAbandon: () => void }) {
  const shownWeek = Math.max(plan.currentWeek, 1)
  const weekStart = displayDate(plan.startDate, { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <section className="plan-banner plan-banner--active" aria-labelledby="active-plan-title">
      <div className="plan-banner__text">
        <span className="plan-banner__label">Current plan</span>
        <h2 id="active-plan-title">{plan.name}</h2>
        <p className="plan-banner__details">
          <span>{plan.currentWeek === 0 ? `Starts ${weekStart}` : `Week ${plan.currentWeek} of ${plan.weekCount}`}</span>
          {plan.weekFocus && <span>{workoutFocusLabel(plan.weekFocus)} focus</span>}
          <span>{plan.completedSessionCount} of {plan.sessionCount} sessions completed</span>
        </p>
        {plan.weekNote && <p className="plan-banner__note">{plan.weekNote}</p>}
        <p className="plan-banner__next">
          {plan.next
            ? <><strong>Next up:</strong> {scheduleName(plan.next.name)}
              {plan.next.durationSeconds !== null && ` · ${formatMinutes(plan.next.durationSeconds)}`}
              {' · '}{displayDate(plan.next.date, { weekday: 'long', day: 'numeric', month: 'short' })}</>
            : 'No more scheduled sessions in this plan.'}
        </p>
      </div>
      <PlanDayChart days={plan.weekDayDurationSeconds} label={`Scheduled riding time in week ${shownWeek}`} />
      <div className="plan-banner__actions">
        <ButtonLink variant="primary" to={`/calendar?week=${plan.next ? mondayOf(plan.next.date) : plan.startDate}`}>
          View calendar
        </ButtonLink>
        <ButtonLink variant="secondary" to={planPath({ id: plan.hubPlanId, version: plan.hubPlanVersion })}>View plan</ButtonLink>
        <Button type="button" variant="danger" onClick={onAbandon}>Abandon plan</Button>
      </div>
    </section>
  )
}

export function AbandonPlanDialog({ owner, plan, onClose, onDone }: {
  owner: string
  plan: ActivePlan
  onClose: () => void
  onDone: (removed: number) => void
}) {
  const client = useQueryClient()
  const abandon = useMutation({
    mutationFn: () => abandonPlan(owner, plan.id),
    onSettled: () => client.invalidateQueries({ queryKey: calendarKey(owner) }),
    onSuccess: (result) => onDone(result.removedSessions),
  })
  return (
    <Dialog title={`Abandon ${plan.name}?`} size="small" onClose={onClose}>
        <p>
          All {plan.sessionCount} sessions of this plan are removed from your calendar
          {plan.completedSessionCount > 0 && `, including the ${plan.completedSessionCount} you have completed`}. Workouts you added yourself stay.
        </p>
        <p>Your recorded rides stay in Rides. They are no longer linked to the plan.</p>
        <p><strong>This cannot be undone.</strong></p>
        {abandon.error && <p className="studio-error" role="alert">{abandon.error.message}</p>}
        <div className="button-row">
          <Button type="button" variant="secondary" onClick={onClose}>Keep plan</Button>
          <Button type="button" variant="danger" confirm disabled={abandon.isPending}
            onClick={() => abandon.mutate()}>
            {abandon.isPending ? 'Abandoning…' : 'Abandon plan'}
          </Button>
        </div>
    </Dialog>
  )
}
