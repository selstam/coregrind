import type { LatestBuild } from '../api/latestBuild'
import { buildInfo } from '../app/buildInfo'
import { Button } from './Button'
import './updateNotice.css'

export function UpdateNoticeBar({
  latest,
  current = buildInfo,
  sessionActive,
  onReload,
}: {
  latest: LatestBuild | undefined
  current?: LatestBuild
  /** A reload would interrupt the ride and disconnect its devices. */
  sessionActive: boolean
  onReload: () => void
}) {
  if (!latest || latest.buildId === current.buildId || sessionActive) return null
  return (
    <div className="update-notice" role="status">
      <p>
        A new version of CoreGrind is available
        {latest.version !== current.version && ` (${latest.version})`}. Reload
        the page to use it.
      </p>
      <Button variant="secondary" onClick={onReload}>
        Reload
      </Button>
    </div>
  )
}
