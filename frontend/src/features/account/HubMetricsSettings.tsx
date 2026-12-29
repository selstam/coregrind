import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  changeHubMetrics,
  fetchHubMetrics,
  hubMetricsKey,
  type HubMetricsStatus,
  type MetricScalar,
  type MetricValue,
} from '../../api/hubMetrics'
import { Button } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

const labels: Record<string, string> = {
  'app.version': 'CoreGrind version',
  'users.total': 'Users',
  'users.active30d': 'Users active in the last 30 days',
  'users.sex.male': 'Users who said male',
  'users.sex.female': 'Users who said female',
  'users.sex.notSet': 'Users who have not set their sex',
  'rides.total': 'Rides',
  'rides.last30d': 'Rides in the last 30 days',
  'plans.active': 'Active training plans',
  'workouts.library.total': 'Workouts in the library',
  'workouts.library.own': 'Riders’ own workouts',
  'workouts.library.hub': 'Hub workouts',
  'workouts.library.community': 'Community workouts',
  devices: 'Devices',
}

function Time({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>
}

export function HubMetricsSettings() {
  const client = useQueryClient()
  const status = useQuery({
    queryKey: hubMetricsKey,
    queryFn: ({ signal }) => fetchHubMetrics(signal),
  })
  const change = useMutation({
    mutationFn: changeHubMetrics,
    retry: false,
    onSuccess: (next) => client.setQueryData(hubMetricsKey, next),
  })
  const data = status.data

  return (
    <section className="profile-card admin-controls" aria-labelledby="hub-metrics-heading">
      <h2 id="hub-metrics-heading">Usage metrics</h2>
      {status.isPending && <StateMessage kind="loading" inset message="Loading metrics settings…" />}
      {status.isError && <StateMessage kind="error" inset error={status.error} onRetry={() => void status.refetch()} />}
      {data && (
        <>
          <p>
            {data.instanceId ? (
              <>
                This instance identifies itself to CoreGrind Hub with the ID{' '}
                <code>{data.instanceId}</code>. The Hub records when it was last
                seen and which CoreGrind version it runs.
              </>
            ) : (
              'This instance has no Hub identity because accounts are not configured.'
            )}
          </p>
          <p>
            When metrics are on, CoreGrind sends counts every{' '}
            {formatHours(data.intervalHours)}: users (also split by the sex
            riders chose in their profile), rides, active training plans,
            workouts in the library and the names of the devices used, with how
            many of each. Nothing about individual riders is sent, but on an
            instance with only a few users the split by sex can reveal a
            rider's answer. The Hub also stores the IP address the metrics come from. Turning metrics
            off asks the Hub to delete the stored metrics and addresses.
          </p>
          <p>
            Metrics are <strong>{data.enabled ? 'on' : 'off'}</strong>.
          </p>
          <Button
            type="button"
            variant={data.enabled ? 'secondary' : 'primary'}
            disabled={change.isPending || !data.instanceId}
            onClick={() => change.mutate(!data.enabled)}
          >
            {change.isPending
              ? 'Saving…'
              : data.enabled
                ? 'Turn off metrics'
                : 'Turn on metrics'}
          </Button>
          {change.error && (
            <p className="account-error" role="alert">{change.error.message}</p>
          )}
          <Attempt status={data} />
          {data.lastSent && <SentData sent={data.lastSent} />}
        </>
      )}
    </section>
  )
}

function Attempt({ status }: { status: HubMetricsStatus }) {
  const { lastAttempt, deletePending } = status
  return (
    <div role="status">
      {deletePending && (
        <p>
          The Hub has not confirmed that it deleted this instance’s metrics yet.
          CoreGrind keeps asking.
        </p>
      )}
      {lastAttempt && !lastAttempt.succeeded && (
        <p className="account-error">
          Sending failed <Time value={lastAttempt.attemptedAtUtc} />:{' '}
          {lastAttempt.error ?? 'Unknown error.'}{' '}
          {status.enabled && 'CoreGrind tries again within an hour.'}
        </p>
      )}
    </div>
  )
}

function SentData({ sent }: { sent: NonNullable<HubMetricsStatus['lastSent']> }) {
  const metrics = Object.entries(sent.report.metrics)
  return (
    <div className="hub-metrics-sent">
      <h3>
        Data sent <Time value={sent.sentAtUtc} />
      </h3>
      <dl className="admin-user-facts">
        {metrics
          .filter(([key]) => key !== 'devices')
          .map(([key, value]) => (
            <div key={key}>
              <dt>{labels[key] ?? key}</dt>
              <dd>{plain(value)}</dd>
            </div>
          ))}
      </dl>
      <Devices value={sent.report.metrics.devices} />
      <details>
        <summary>
          Show the exact JSON
          <Icon icon={ChevronDown} className="expand-icon" />
        </summary>
        <pre>{JSON.stringify(sent.report, null, 2)}</pre>
      </details>
    </div>
  )
}

function Devices({ value }: { value: MetricValue | undefined }) {
  const devices = Array.isArray(value)
    ? (value as unknown[]).filter(
        (item): item is Record<string, MetricScalar> =>
          typeof item === 'object' && item !== null,
      )
    : []
  return (
    <>
      <h4>{labels.devices}</h4>
      {devices.length === 0 ? (
        <p>No devices recorded.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Device</th>
              <th scope="col">Category</th>
              <th scope="col">Count</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((device) => (
              <tr key={`${device.category}-${device.model}`}>
                <td>{String(device.model ?? '')}</td>
                <td>{String(device.category ?? '')}</td>
                <td>{String(device.count ?? '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function plain(value: MetricValue): string {
  if (Array.isArray(value)) return `${value.length} items`
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

export function formatHours(hours: number) {
  if (hours === 1) return 'hour'
  if (Number.isInteger(hours)) return `${hours} hours`
  const minutes = Math.round(hours * 60)
  return `${minutes} minutes`
}
