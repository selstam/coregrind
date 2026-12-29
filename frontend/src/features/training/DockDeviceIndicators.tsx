import { useDevices } from '../devices/DevicePanel'
import { DeviceIndicators } from '../devices/DeviceIndicators'
import type { sessionRuntime } from './runtime'
import { CirclePause, Eye, PartyPopper } from 'lucide-react'
import { Icon } from '../../components/Icon'

type ErgState = ReturnType<typeof sessionRuntime.getSnapshot>['ergState']

export function DockWatcherIndicator({ count }: { count: number }) {
  return (
    <span
      className="training-dock__watchers"
      role="img"
      aria-label={`${count} watching`}
    >
      <Icon icon={Eye} size="training" />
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
      <Icon icon={PartyPopper} size="training" />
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
          <Icon icon={CirclePause} size="training" />
        </span>
      </div>
      <DeviceIndicators iconSize="training" />
    </div>
  )
}
