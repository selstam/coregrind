import { activityFitUrl } from '../../api/activities'
import { activitySync } from './activitySync'
import { useActivitySyncStatus } from './activityQueries'
import { useSession } from '../account/SessionProvider'
import { Link } from 'react-router-dom'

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
        <a className="secondary-button" href={activityFitUrl(id)} download>
          Download FIT
        </a>
      ) : session?.id !== ownerId || status.needsSignIn ? (
        <Link className="secondary-button" to="/login">
          Sign in to sync
        </Link>
      ) : (
        <button
          className="secondary-button"
          disabled={status.state === 'syncing'}
          onClick={() => activitySync.retry()}
        >
          Retry sync
        </button>
      )}
      {!saved && status.error && (
        <p className="studio-error" role="alert">
          {status.error}
        </p>
      )}
    </div>
  )
}
