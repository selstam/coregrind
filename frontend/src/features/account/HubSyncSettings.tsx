import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { calendarKey, fetchHubSyncStatus, syncHubPlans } from '../../api/calendar'

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export function HubSyncSettings({ owner }: { owner: string }) {
  const client = useQueryClient()
  const statusKey = ['hub-sync-status', owner]
  const status = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => fetchHubSyncStatus(signal),
    refetchInterval: 30_000,
  })
  const sync = useMutation({
    mutationFn: syncHubPlans,
    retry: false,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: statusKey })
      void client.invalidateQueries({ queryKey: calendarKey(owner) })
    },
  })
  const lastSync = status.data?.lastSuccessfulSyncAtUtc

  return (
    <section className="profile-card admin-controls" aria-labelledby="hub-heading">
      <h2 id="hub-heading">CoreGrind Hub</h2>
      <p>Check Hub for new or updated training plans and their required workouts.</p>
      {lastSync && (
        <p>Last successful sync: <time dateTime={lastSync}>{dateTime.format(new Date(lastSync))}</time></p>
      )}
      {status.data && !lastSync && <p>No successful sync recorded yet.</p>}
      {status.isPending && <p>Loading sync status…</p>}
      {status.isError && <p role="status">Could not refresh the latest sync time.</p>}
      <button
        type="button"
        className="primary-button"
        disabled={sync.isPending}
        onClick={() => sync.mutate()}
      >
        {sync.isPending ? 'Syncing training plans…' : 'Sync training plans'}
      </button>
      <div role="status">
        {sync.isPending && 'Checking CoreGrind Hub…'}
        {sync.data && (
          <p>
            Sync finished. {sync.data.ready} ready, {sync.data.pending} pending
            and {sync.data.blocked} blocked plan revisions.
          </p>
        )}
      </div>
      {sync.error && <p className="account-error" role="alert">{sync.error.message}</p>}
    </section>
  )
}
