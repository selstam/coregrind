import { Link } from 'react-router-dom'
import { Heart, Zap } from 'lucide-react'
import { CadenceIcon, TrainerIcon } from '../../components/cyclingIcons'
import { Icon } from '../../components/Icon'
import { useDevices } from './DevicePanel'

const sensors = [
  { metric: 'powerWatts', label: 'Power', icon: Zap },
  { metric: 'heartRateBpm', label: 'Heart rate', icon: Heart },
  { metric: 'cadenceRpm', label: 'Cadence', icon: CadenceIcon },
] as const

export function DeviceIndicators({
  linkToDevices = false,
  iconSize = 'small',
}: {
  linkToDevices?: boolean
  iconSize?: 'small' | 'training'
}) {
  const { devices, selections } = useDevices()
  const trainerConnected = devices.some(
    ({ source, state, trainerCapabilities }) =>
      source.kind === 'physical' &&
      state === 'connected' &&
      trainerCapabilities?.targetPower != null,
  )
  const indicators = sensors.map(({ metric, label, icon }) => {
    const device = devices.find(
      ({ source }) => source.id === selections[metric],
    )
    const live =
      device?.state === 'connected' && device.reading?.[metric] != null
    const simulated = live && device.source.kind === 'virtual'
    const pending = device?.reconnecting || device?.state === 'connecting'
    const state = live
      ? simulated
        ? 'simulated'
        : 'active'
      : pending
        ? 'pending'
        : 'off'
    const description = live
      ? simulated
        ? 'simulated'
        : 'receiving data'
      : pending
        ? device.reconnecting
          ? 'reconnecting'
          : 'connecting'
        : device?.state === 'connected'
          ? 'waiting for data'
          : device
            ? 'disconnected'
            : 'no source selected'
    return { label, icon, state, description }
  })
  const items = [
    ...indicators,
    {
      label: 'Smart trainer',
      icon: TrainerIcon,
      state: trainerConnected ? 'active' : 'off',
      description: trainerConnected
        ? 'connected, supports target power'
        : 'no controllable trainer connected',
    },
  ]
  const badges = items.map(({ label, description, state, icon }) => {
    const status = `${label}: ${description}`
    return (
      <span
        key={label}
        className="training-device-indicator"
        data-state={state}
        role="img"
        aria-label={status}
        title={status}
      >
        <Icon icon={icon} size={iconSize} />
      </span>
    )
  })

  if (!linkToDevices)
    return <div className="training-device-indicators__group">{badges}</div>

  const status = items
    .map(({ label, description }) => `${label}: ${description}`)
    .join('. ')
  return (
    <Link
      to="/devices"
      className="topbar__device-indicators training-device-indicators__group"
      aria-label={`Devices and sensors. ${status}`}
    >
      {badges}
    </Link>
  )
}
