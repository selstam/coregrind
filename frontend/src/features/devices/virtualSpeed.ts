import { virtualSpeedMetersPerSecond } from '@coregrind/trainer-core'
import type { DeviceManagerState } from './deviceManager'

export const virtualSpeedSourceName = 'Virtual speed sensor'

export function selectedSpeed(
  state: DeviceManagerState,
  weightKg: number | null,
) {
  const selected = state.selections.speedMetersPerSecond
  if (!selected) return selectedVirtualSpeed(state, weightKg)
  return (
    state.devices.find(({ source }) => source.id === selected)?.reading
      ?.speedMetersPerSecond ?? null
  )
}

export function selectedVirtualSpeed(
  state: DeviceManagerState,
  weightKg: number | null,
) {
  if (!state.virtualSpeedSelected) return null
  const powerSource = state.devices.find(
    (device) =>
      device.source.id === state.selections.powerWatts &&
      device.state === 'connected',
  )
  return virtualSpeedMetersPerSecond(
    powerSource?.reading?.powerWatts ?? null,
    weightKg,
  )
}

const speedFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

export function displaySpeed(
  speedMetersPerSecond: number | null,
  unitSystem: 'imperial' | 'metric',
) {
  const imperial = unitSystem === 'imperial'
  return {
    unit: imperial ? 'mph' : 'km/h',
    value:
      speedMetersPerSecond === null
        ? undefined
        : speedFormat.format(
            speedMetersPerSecond * (imperial ? 3600 / 1609.344 : 3.6),
          ),
  }
}
