import { useCallback, useState } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import {
  fetchFitnessLoad,
  fetchPowerCurve,
  fitnessKey,
  type DailyLoad,
  type PowerCurve,
} from '../../api/fitness'
import { PageHeader } from '../../components/PageHeader'
import { ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { Chart } from '../../components/charts/Chart'
import { InfoTip } from '../../components/InfoTip'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { useSession } from '../account/SessionProvider'
import { displayDate } from '../calendar/calendarDates'
import { durationLabel, isoDaysAgo } from './fitnessCharts'
import { curveChartOption } from './curveChart'
import { RiderProfilePanel } from './RiderProfilePanel'
import { loadChartOption } from './loadChart'
import './fitness.css'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

interface Range {
  days: number
  label: string
}
const loadRanges: Range[] = [
  { days: 42, label: '6 weeks' },
  { days: 91, label: '3 months' },
  { days: 183, label: '6 months' },
  { days: 365, label: '1 year' },
]
const curveRanges: Range[] = [
  { days: 42, label: '6 weeks' },
  { days: 91, label: '3 months' },
  { days: 365, label: '1 year' },
  { days: 3660, label: 'All' },
]

const round = (value: number) => Math.round(value)
const shortDate = (date: string) =>
  displayDate(date, { day: 'numeric', month: 'short' })

export type PerformanceTab = 'fitness' | 'power-profile'

const tabs: { tab: PerformanceTab; label: string }[] = [
  { tab: 'fitness', label: 'Fitness & freshness' },
  { tab: 'power-profile', label: 'Power profile' },
]

/** Training load and power profile (Athlete → Performance), one tab each. */
export function PerformancePage({ tab }: { tab: PerformanceTab }) {
  return (
    <section className="workout-studio fitness-page">
      <PageHeader title="Performance" />
      <nav className="page-tabs" aria-label="Performance views">
        {tabs.map((item) => (
          <NavLink
            key={item.tab}
            to={`/performance/${item.tab}`}
            className={({ isActive }) =>
              `page-tabs__link${isActive ? ' is-active' : ''}`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      {tab === 'fitness' ? <LoadPanel /> : <PowerProfileTab />}
    </section>
  )
}

function RangePicker({
  label,
  ranges,
  value,
  onChange,
}: {
  label: string
  ranges: Range[]
  value: number
  onChange: (days: number) => void
}) {
  return (
    <div className="fitness-range" role="group" aria-label={label}>
      {ranges.map((range) => (
        <button
          key={range.days}
          type="button"
          aria-pressed={range.days === value}
          onClick={() => onChange(range.days)}
        >
          {range.label}
        </button>
      ))}
    </div>
  )
}

function LoadPanel() {
  const owner = useSession().session!.id
  const [days, setDays] = useState(183)
  const query = useQuery({
    queryKey: [...fitnessKey, owner, 'load', days],
    queryFn: ({ signal }) => fetchFitnessLoad(isoDaysAgo(days - 1), signal),
  })
  const series = query.data?.days ?? []
  const hasLoad = series.some(
    (day) => day.trainingStressScore > 0 || day.fitness >= 0.5,
  )
  return (
    <section
      className="studio-panel fitness-panel"
      aria-labelledby="fitness-load-title"
    >
      <div className="fitness-panel__heading">
        <h2 id="fitness-load-title">Fitness &amp; freshness</h2>
        <RangePicker
          label="Training load period"
          ranges={loadRanges}
          value={days}
          onChange={setDays}
        />
      </div>
      <p className="studio-muted">
        Fitness is your training load over 42 days, fatigue over 7 days, and
        form the difference between them at the start of each day. Load (TSS)
        comes from rides with measured power and an FTP in your profile.
        <InfoTip label="TSS">
          Training stress score: how hard a ride was, from its duration and
          intensity. One hour at your FTP is 100 TSS; an easy hour is about 50.
        </InfoTip>
      </p>
      {query.isPending && (
        <StateMessage kind="loading" inset message="Loading training load…" />
      )}
      {query.error && (
        <StateMessage
          kind="error"
          inset
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.data && !hasLoad && (
        <StateMessage
          kind="empty"
          inset
          headingLevel={3}
          title="No training load yet"
          message="No ride in this period has measured power and an FTP."
          action={
            <ButtonLink variant="secondary" to="/library">
              Choose a workout
            </ButtonLink>
          }
        />
      )}
      {query.data && hasLoad && <LoadChart series={series} />}
    </section>
  )
}

function LoadChart({ series }: { series: DailyLoad[] }) {
  const latest = series[series.length - 1]
  const option = useCallback(
    (theme: ChartTheme) => loadChartOption(series, theme, shortDate),
    [series],
  )

  return (
    <figure className="fitness-chart">
      <dl className="fitness-current" aria-label="Current values">
        <div>
          <dt>
            <span
              className="fitness-key fitness-key--fitness"
              aria-hidden="true"
            />
            Fitness
            <InfoTip label="fitness">
              Your training load averaged over the last 42 days. It grows slowly
              as you train consistently and falls slowly when you stop.
            </InfoTip>
          </dt>
          <dd>{round(latest.fitness)}</dd>
        </div>
        <div>
          <dt>
            <span
              className="fitness-key fitness-key--fatigue"
              aria-hidden="true"
            />
            Fatigue
            <InfoTip label="fatigue">
              Your training load averaged over the last 7 days. It rises quickly
              after hard days and drops quickly with rest.
            </InfoTip>
          </dt>
          <dd>{round(latest.fatigue)}</dd>
        </div>
        <div>
          <dt>
            <span
              className="fitness-key fitness-key--form"
              aria-hidden="true"
            />
            Form
            <InfoTip label="form">
              Fitness minus fatigue at the start of the day. It is negative
              while you build fitness and positive when you are rested, for
              example before an event.
            </InfoTip>
          </dt>
          <dd>{round(latest.form)}</dd>
        </div>
      </dl>
      <Chart
        option={option}
        height={320}
        label={`Fitness, fatigue and form from ${shortDate(series[0].date)} to ${shortDate(latest.date)}, with daily TSS below`}
      />
      <details className="fitness-chart__values">
        <summary>
          Show values
          <Icon icon={ChevronDown} size="small" className="expand-icon" />
        </summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">TSS</th>
              <th scope="col">Fitness</th>
              <th scope="col">Fatigue</th>
              <th scope="col">Form</th>
            </tr>
          </thead>
          <tbody>
            {[...series].reverse().map((day) => (
              <tr key={day.date}>
                <th scope="row">{shortDate(day.date)}</th>
                <td>{round(day.trainingStressScore)}</td>
                <td>{round(day.fitness)}</td>
                <td>{round(day.fatigue)}</td>
                <td>{round(day.form)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

/** The power curve and the rider profile, from one request for the chosen period. */
function PowerProfileTab() {
  const owner = useSession().session!.id
  const [days, setDays] = useState(42)
  const query = useQuery({
    queryKey: [...fitnessKey, owner, 'power-curve', days],
    queryFn: ({ signal }) => fetchPowerCurve(days, signal),
  })
  return (
    <div className="power-profile-layout">
      <CurvePanel query={query} days={days} onDays={setDays} />
      {query.data && query.data.points.length > 0 && (
        <RiderProfilePanel curve={query.data} />
      )}
    </div>
  )
}

function CurvePanel({
  query,
  days,
  onDays,
}: {
  query: UseQueryResult<PowerCurve>
  days: number
  onDays: (days: number) => void
}) {
  return (
    <section
      className="studio-panel fitness-panel"
      aria-labelledby="fitness-curve-title"
    >
      <div className="fitness-panel__heading">
        <h2 id="fitness-curve-title">Power curve</h2>
        <RangePicker
          label="Power curve period"
          ranges={curveRanges}
          value={days}
          onChange={onDays}
        />
      </div>
      <p className="studio-muted">
        Your best average power for each duration, from rides with a power
        meter. Critical power (CP) is estimated from your best efforts between 2
        and 20 minutes.
      </p>
      {query.data?.test && (
        <p className="studio-muted">
          Starts from your{' '}
          <Link to={`/rides/${query.data.test.activityId}`}>
            Power Profile Test on {shortDate(query.data.test.date)}
          </Link>
          : its efforts set the tested values, and later rides only raise them.
        </p>
      )}
      {query.isPending && (
        <StateMessage kind="loading" inset message="Loading power curve…" />
      )}
      {query.error && (
        <StateMessage
          kind="error"
          inset
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      )}
      {query.data && query.data.points.length === 0 && (
        <StateMessage
          kind="empty"
          inset
          headingLevel={3}
          title="No power data yet"
          message="No ride in this period has measured power."
          action={
            <ButtonLink variant="secondary" to="/library">
              Choose a workout
            </ButtonLink>
          }
        />
      )}
      {query.data && query.data.points.length > 0 && (
        <CurveChart curve={query.data} />
      )}
    </section>
  )
}

function CurveChart({ curve }: { curve: PowerCurve }) {
  const navigate = useNavigate()
  const points = curve.points
  const option = useCallback(
    (theme: ChartTheme) => curveChartOption(curve, theme, shortDate),
    [curve],
  )
  const openRide = useCallback(
    (index: number) => {
      const point = points[index]
      if (point) void navigate(`/rides/${point.activityId}`)
    },
    [navigate, points],
  )

  return (
    <figure className="fitness-chart">
      <Chart
        option={option}
        height={280}
        label={`Best average power by duration, from ${durationLabel(points[0].durationSeconds)} to ${durationLabel(points[points.length - 1].durationSeconds)}. Select a point to open its ride.`}
        onSelect={openRide}
      />
      <details className="fitness-chart__values">
        <summary>
          Show values
          <Icon icon={ChevronDown} size="small" className="expand-icon" />
        </summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Duration</th>
              <th scope="col">Power</th>
              <th scope="col">Date</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.durationSeconds}>
                <th scope="row">{durationLabel(point.durationSeconds)}</th>
                <td>{round(point.averageWatts)} W</td>
                <td>
                  <Link to={`/rides/${point.activityId}`}>
                    {shortDate(point.date)}
                  </Link>
                  {point.source === 'test' && ' · Test'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
