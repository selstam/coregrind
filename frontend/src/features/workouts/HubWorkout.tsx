import { Link } from 'react-router-dom'
import type { HubWorkoutInfo } from '../../api/library'
import { hubWorkoutPath } from '../calendar/workoutLink'
import './hubWorkout.css'

const licenseUrl = 'https://creativecommons.org/licenses/by-sa/4.0/'

/** Marks a shared workout that comes from CoreGrind Hub. */
export function HubBadge() {
  return <span className="hub-badge">CoreGrind Hub</span>
}

/** True for a pinned Hub revision that Community no longer lists (older or withdrawn). */
export function isUnlistedRevision(hub: HubWorkoutInfo) {
  return hub.latestVersion !== hub.version
}

/** Origin, license and version state of a Hub workout in Community. */
export function HubWorkoutNotice({ id, hub }: { id: string; hub: HubWorkoutInfo }) {
  const newer = hub.latestVersion !== null && hub.latestVersion > hub.version
  return (
    <div className="hub-workout-notice" role="note">
      <p>
        <HubBadge /> Version {hub.version} · By {hub.author} ·{' '}
        <a href={licenseUrl} target="_blank" rel="noreferrer">CC BY-SA 4.0</a>
      </p>
      <p className="studio-muted">
        CoreGrind Hub updates this workout. Save it in My Library to make a personal copy you can change.
      </p>
      {hub.retracted && <p>This version was withdrawn from CoreGrind Hub. Plans that already use it keep it.</p>}
      {newer && (
        <p>
          A newer version ({hub.latestVersion}) is available.{' '}
          <Link to={hubWorkoutPath(id)}>Show the latest version</Link>
        </p>
      )}
      {hub.latestVersion === null && <p>No version of this workout is currently available in Community.</p>}
    </div>
  )
}
