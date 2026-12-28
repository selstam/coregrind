import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { PageBreadcrumb } from '../../components/PageBreadcrumb'
import { activePlanKey, fetchActivePlan, fetchPlanCatalog, planCatalogKey } from '../../api/calendar'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { calendarToday } from '../calendar/calendarDates'
import {
  defaultFilters, durationOptions, filterPlans, sessionsOptions, sortOptions, spotlightPlan, type PlanFilters,
} from './planCatalog'
import {
  AbandonPlanDialog, ActivePlanBanner, PlanCard, PlanDayChart, PlanFacts, PlanIntensityLegend, planPath,
} from './PlanComponents'
import './plans.css'

export function PlansPage() {
  const owner = useSession().session!.id
  const { profile } = useProfile()
  const today = calendarToday(profile.values.timeZone)
  const [filters, setFilters] = useState<PlanFilters>(defaultFilters)
  const [abandoning, setAbandoning] = useState(false)
  const [notice, setNotice] = useState('')
  const searchId = useId()
  const catalog = useQuery({ queryKey: planCatalogKey, queryFn: ({ signal }) => fetchPlanCatalog(signal) })
  const active = useQuery({
    queryKey: activePlanKey(owner, today),
    queryFn: ({ signal }) => fetchActivePlan(today, signal),
  })
  const activePlan = active.data ?? null
  const plans = (catalog.data ?? []).filter((plan) => plan.id !== activePlan?.hubPlanId)
  const shown = filterPlans(plans, filters)
  const spotlight = active.isSuccess && !activePlan ? spotlightPlan(plans, `${today}:${owner}`) : null
  const filtered = filters.search.trim() !== '' || filters.duration !== 'all' || filters.sessions !== 'all'
  const set = <K extends keyof PlanFilters>(key: K, value: PlanFilters[K]) => setFilters((current) => ({ ...current, [key]: value }))

  return (
    <section className="page plans-page" aria-labelledby="plans-title">
      <header>
        <PageBreadcrumb current="Plans" />
        <h1 id="plans-title">Training plans</h1>
        <p className="plans-page__intro">Find a plan that fits your goals and your week.</p>
      </header>
      <div role="status">{notice}</div>

      {active.error && <p className="studio-error" role="alert">{active.error.message}</p>}
      {activePlan && <ActivePlanBanner plan={activePlan} onAbandon={() => setAbandoning(true)} />}
      {spotlight && (
        <section className="plan-banner" aria-labelledby="spotlight-title">
          <div className="plan-banner__text">
            <span className="plan-banner__label">Plan spotlight</span>
            <h2 id="spotlight-title">{spotlight.name}</h2>
            {spotlight.description && <p className="plan-banner__note">{spotlight.description}</p>}
            <PlanFacts plan={spotlight} />
          </div>
          <PlanDayChart days={spotlight.summary.averageDayDurationSeconds}
            intensities={spotlight.summary.averageDayIntensityFactor} label="Average riding time per day" />
          <div className="plan-banner__actions">
            <Link className="primary-button" to={planPath(spotlight)}>View plan</Link>
          </div>
        </section>
      )}

      {catalog.isPending && <p role="status">Loading training plans…</p>}
      {catalog.error && (
        <div role="alert">
          <p>{catalog.error.message}</p>
          <button type="button" className="secondary-button" onClick={() => void catalog.refetch()}>Try again</button>
        </div>
      )}
      {catalog.data && (
        <>
          {plans.length > 0 && (
            <form className="plan-filters" role="search" aria-label="Find training plans" onSubmit={(event) => event.preventDefault()}>
              <label className="plan-filters__search" htmlFor={searchId}>
                <span className="plan-sr-only">Search plans</span>
                <input id={searchId} type="search" placeholder="Search plans" value={filters.search}
                  onChange={(event) => set('search', event.target.value)} />
              </label>
              <label>
                <span className="plan-sr-only">Plan length</span>
                <select value={filters.duration} onChange={(event) => set('duration', event.target.value as PlanFilters['duration'])}>
                  {durationOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>
                <span className="plan-sr-only">Sessions per week</span>
                <select value={filters.sessions} onChange={(event) => set('sessions', event.target.value as PlanFilters['sessions'])}>
                  {sessionsOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>
                <span className="plan-sr-only">Sort plans</span>
                <select value={filters.sort} onChange={(event) => set('sort', event.target.value as PlanFilters['sort'])}>
                  {sortOptions.map((option) => <option key={option.value} value={option.value}>Sort: {option.label}</option>)}
                </select>
              </label>
            </form>
          )}
          <section className="plan-catalog" aria-labelledby="plan-catalog-title">
            <header className="plan-catalog__header">
              <h2 id="plan-catalog-title">{activePlan ? 'Explore other plans' : 'Browse plans'}</h2>
              {activePlan && <p>You can follow one plan at a time.</p>}
              {plans.length > 0 && <PlanIntensityLegend />}
              {plans.length > 0 && <p className="plan-catalog__count" aria-live="polite">
                {filtered ? `${shown.length} of ${plans.length} plans` : `${plans.length} ${plans.length === 1 ? 'plan' : 'plans'}`}
              </p>}
            </header>
            {catalog.data.length === 0 && (
              <p className="plan-empty">
                No training plans are available yet. Plans appear here after this server has synced them from CoreGrind Hub.
              </p>
            )}
            {catalog.data.length > 0 && plans.length === 0 && <p className="plan-empty">No other plans are available yet.</p>}
            {plans.length > 0 && shown.length === 0 && (
              <div className="plan-empty">
                <p>No plans match your search and filters.</p>
                <button type="button" className="secondary-button" onClick={() => setFilters(defaultFilters)}>Clear filters</button>
              </div>
            )}
            <div className="plan-grid">
              {shown.map((plan) => <PlanCard key={`${plan.id}/${plan.version}`} plan={plan} />)}
            </div>
          </section>
        </>
      )}

      {abandoning && activePlan && (
        <AbandonPlanDialog owner={owner} plan={activePlan} onClose={() => setAbandoning(false)}
          onDone={(removed) => {
            setAbandoning(false)
            setNotice(`${activePlan.name} was abandoned. ${removed} ${removed === 1 ? 'session was' : 'sessions were'} removed from your calendar.`)
          }} />
      )}
    </section>
  )
}
