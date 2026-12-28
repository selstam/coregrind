import { Link } from 'react-router-dom'
import { useDevices } from './DevicePanel'

const sensors = [
  { metric: 'powerWatts', label: 'Power', path: 'M13 2 4 14h7l-1 8 10-12h-7z' },
  {
    metric: 'heartRateBpm',
    label: 'Heart rate',
    path: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
  },
  {
    metric: 'cadenceRpm',
    label: 'Cadence',
    path: 'M4 10a8 8 0 0 1 13-4l3 3m0-5v5h-5m5 5a8 8 0 0 1-13 4l-3-3m0 5v-5h5',
  },
] as const

const trainerPath =
  'M3 20h18m-5-3 2 3M6 17l-2 3m4-8L6 4m-2 0h5m5 8 4-7h4m-9 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm-3 0h3l2 2'

export function DeviceIndicators({
  linkToDevices = false,
}: {
  linkToDevices?: boolean
}) {
  const { devices, selections } = useDevices()
  const trainerConnected = devices.some(
    ({ source, state, trainerCapabilities }) =>
      source.kind === 'physical' &&
      state === 'connected' &&
      trainerCapabilities?.targetPower != null,
  )
  const indicators = sensors.map(({ metric, label, path }) => {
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
    return { label, path, state, description }
  })
  const items = [
    ...indicators,
    {
      label: 'Smart trainer',
      path: trainerPath,
      state: trainerConnected ? 'active' : 'off',
      description: trainerConnected
        ? 'connected, supports target power'
        : 'no controllable trainer connected',
    },
  ]
  const badges = items.map(({ label, description, state, path }) => {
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
          <path d={path} />
        </svg>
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
