import { useDevices } from '../devices/DevicePanel'
import { DeviceIndicators } from '../devices/DeviceIndicators'
import type { sessionRuntime } from './runtime'

type ErgState = ReturnType<typeof sessionRuntime.getSnapshot>['ergState']

export function DockWatcherIndicator({ count }: { count: number }) {
  return (
    <span
      className="training-dock__watchers"
      role="img"
      aria-label={`${count} watching`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      >
        <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
      {count}
    </span>
  )
}

export function DockCheerIndicator({ count }: { count: number }) {
  const display = count.toLocaleString()
  return (
    <span
      className="training-dock__watchers training-dock__cheers"
      role="img"
      aria-label={`${display} ${count === 1 ? 'cheer' : 'cheers'}`}
    >
      <span aria-hidden="true">👏</span>
      {display}
    </span>
  )
}

export function DockDeviceIndicators({
  watcherCount,
  cheerCount,
  ergState,
  ergWatts,
  ergDisabled,
  onToggleErg,
  autoPause,
  autoPaused,
}: {
  watcherCount: number | null
  cheerCount: number | null
  ergState: ErgState
  ergWatts: number | null
  ergDisabled: boolean
  onToggleErg: () => void
  autoPause: boolean
  autoPaused: boolean
}) {
  const { devices, selections } = useDevices()
  const ergLabel = {
    off: 'ERG off',
    starting: 'ERG starting',
    active:
      ergWatts === null
        ? 'Disable ERG'
        : `Disable ERG (trainer acknowledged ${ergWatts} W)`,
    stopping: 'ERG stopping',
  }[ergState]
  const cadence = devices.find(
    ({ source }) => source.id === selections.cadenceRpm,
  )
  const cadenceAvailable =
    cadence?.source.kind === 'physical' &&
    cadence.state === 'connected' &&
    cadence.reading?.cadenceRpm != null
  const autoPauseLabel = autoPaused
    ? 'Paused automatically'
    : !autoPause
      ? 'Auto-pause off'
      : cadenceAvailable
        ? 'Auto-pause on'
        : 'Auto-pause on. Waiting for physical cadence.'
  const autoPauseState = autoPaused
    ? 'pending'
    : !autoPause
      ? 'off'
      : cadenceAvailable
        ? 'active'
        : 'pending'
  return (
    <div
      className="training-device-indicators"
      role="group"
      aria-label="Dock indicators"
    >
      <div className="training-device-indicators__group">
        {cheerCount !== null && <DockCheerIndicator count={cheerCount} />}
        {watcherCount !== null && <DockWatcherIndicator count={watcherCount} />}
        <button
          type="button"
          className="training-erg-button"
          aria-pressed={ergState === 'active' || ergState === 'starting'}
          title={ergState === 'off' ? 'Enable ERG' : ergLabel}
          disabled={ergDisabled}
          onClick={onToggleErg}
        >
          <span
            className="training-device-indicator training-device-indicator--erg"
            data-state={ergState}
          >
            ERG
          </span>
        </button>
        <span
          className="training-device-indicator"
          data-state={autoPauseState}
          role="img"
          aria-label={autoPauseLabel}
          title={autoPauseLabel}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="17"
            height="17"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 10a8 8 0 1 1 2 8m-2-8V5m0 5h5m2-1v6m4-6v6" />
          </svg>
        </span>
      </div>
      <DeviceIndicators />
    </div>
  )
}
