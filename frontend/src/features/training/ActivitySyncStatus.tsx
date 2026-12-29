import { activityFitUrl } from '../../api/activities'
import { activitySync } from './activitySync'
import { useActivitySyncStatus } from './activityQueries'
import { useSession } from '../account/SessionProvider'
import { Button, ButtonLink } from '../../components/Button'

export function ActivitySyncStatus({
  ownerId,
  id,
  synced = false,
  compact = false,
}: {
  ownerId: string
  id: string
  synced?: boolean
  compact?: boolean
}) {
  const status = useActivitySyncStatus(ownerId, id)
  const { session } = useSession()
  const saved = synced || status.state === 'synced'
  return (
    <div className={compact ? 'activity-sync-status activity-sync-status--compact' : 'activity-sync-status'} aria-live="polite">
      {!compact && <span>
        {saved
          ? 'Synced'
          : status.state === 'syncing'
            ? 'Syncing…'
            : status.state === 'failed'
              ? 'Sync failed'
              : 'Unsynced'}
      </span>}
      {saved ? (
        <ButtonLink variant="secondary" href={activityFitUrl(id)} download>
          Download FIT
        </ButtonLink>
      ) : session?.id !== ownerId || status.needsSignIn ? (
        <ButtonLink variant="secondary" to="/login">
          Sign in to sync
        </ButtonLink>
      ) : (
        <Button
          variant="secondary"
          disabled={status.state === 'syncing'}
          onClick={() => activitySync.retry()}
        >
          Retry sync
        </Button>
      )}
      {!saved && status.error && (
        <p className="studio-error" role="alert">
          {status.error}
        </p>
      )}
    </div>
  )
}
