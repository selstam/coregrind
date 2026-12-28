import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  activityBluetoothDebugDownloadUrl,
  activityKey,
  fetchActivityBluetoothDebug,
} from '../../api/activities'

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
      <summary>Bluetooth diagnostics</summary>
      {query.isPending && open && (
        <p role="status">Loading Bluetooth diagnostics…</p>
      )}
      {query.error && <p role="alert">{query.error.message}</p>}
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
          <a
            className="secondary-button"
            href={activityBluetoothDebugDownloadUrl(id)}
            download
          >
            Download all events
          </a>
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
          <p>No Bluetooth diagnostics have synced for this workout.</p>
        ))}
      {(offset > 0 || query.data?.nextOffset != null) && (
        <div className="profile-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 10))}
          >
            Previous events
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={query.data?.nextOffset == null}
            onClick={() => setOffset(query.data?.nextOffset ?? offset)}
          >
            Next events
          </button>
        </div>
      )}
    </details>
  )
}
