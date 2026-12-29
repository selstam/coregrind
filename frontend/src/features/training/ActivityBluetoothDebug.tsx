import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  activityBluetoothDebugDownloadUrl,
  activityKey,
  fetchActivityBluetoothDebug,
} from '../../api/activities'
import { Button, ButtonLink } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

export function ActivityBluetoothDebug({
  id,
  ownerId,
}: {
  id: string
  ownerId: string
}) {
  const [open, setOpen] = useState(false)
  const [offset, setOffset] = useState(0)
  const query = useQuery({
    queryKey: [...activityKey, ownerId, id, 'bluetooth-debug', offset],
    queryFn: ({ signal }) =>
      fetchActivityBluetoothDebug(ownerId, id, offset, signal),
    enabled: open,
    refetchInterval: open ? 30_000 : false,
  })
  return (
    <details
      className="profile-card"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Bluetooth diagnostics
        <Icon icon={ChevronDown} className="expand-icon" />
      </summary>
      {query.isPending && open && (
        <StateMessage
          kind="loading"
          inset
          message="Loading Bluetooth diagnostics…"
        />
      )}
      {query.error && (
        <StateMessage
          kind="error"
          inset
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      )}
      {!!query.data?.builds?.length && (
        <ul className="activity-debug-builds">
          {query.data.builds.map(({ frontendBuildId, backendBuildId }) => (
            <li key={JSON.stringify([frontendBuildId, backendBuildId])}>
              {frontendBuildId && (
                <div>
                  Frontend build <code>{frontendBuildId}</code>
                </div>
              )}
              {backendBuildId && (
                <div>
                  API build <code>{backendBuildId}</code>
                </div>
              )}
              {!frontendBuildId &&
                !backendBuildId &&
                'Build information unavailable'}
            </li>
          ))}
        </ul>
      )}
      {query.data && (query.data.events.length > 0 || offset > 0) && (
        <div className="profile-actions">
          <ButtonLink
            variant="secondary"
            href={activityBluetoothDebugDownloadUrl(id)}
            download
          >
            Download all events
          </ButtonLink>
        </div>
      )}
      {query.data &&
        (query.data.events.length ? (
          <pre
            className="activity-bluetooth-debug"
            tabIndex={0}
            aria-label="Bluetooth diagnostic events"
          >
            {query.data.events.map((event) => JSON.stringify(event)).join('\n')}
          </pre>
        ) : (
          <StateMessage
            kind="empty"
            inset
            title="No Bluetooth diagnostics"
            message="No Bluetooth diagnostics have synced for this workout."
          />
        ))}
      {(offset > 0 || query.data?.nextOffset != null) && (
        <div className="profile-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 10))}
          >
            Previous events
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={query.data?.nextOffset == null}
            onClick={() => setOffset(query.data?.nextOffset ?? offset)}
          >
            Next events
          </Button>
        </div>
      )}
    </details>
  )
}
