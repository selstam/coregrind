import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { SensorMetric, SensorDeviceState } from '@coregrind/trainer-core'
import { deviceManager } from './deviceManager'
import { getBluetooth } from './bluetoothSensors'
import {
  wheelCircumferenceMinimumMeters,
  wheelCircumferenceMaximumMeters,
} from './bluetoothCycling'
import {
  displaySpeed,
  selectedSpeed,
  virtualSpeedSourceName,
} from './virtualSpeed'
import { displayDistance } from '../training/virtualDistance'
import { sessionRuntime } from '../training/runtime'
import { Modal } from '../workouts/StudioShared'
import '../../styles/devices.css'

const measurements = [
  { metric: 'powerWatts', label: 'Power', unit: 'W' },
  { metric: 'heartRateBpm', label: 'Heart rate', unit: 'bpm' },
  { metric: 'cadenceRpm', label: 'Cadence', unit: 'rpm' },
] as const satisfies readonly {
  metric: SensorMetric
  label: string
  unit: string
}[]

type Measurement = (typeof measurements)[number]
const speedMeasurement = {
  metric: 'speedMetersPerSecond',
  label: 'Speed',
} as const
const formatReading = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
})

export const useDevices = () =>
  useSyncExternalStore(deviceManager.subscribe, deviceManager.getSnapshot)

function connectionLabel(device: SensorDeviceState, unavailable: boolean) {
  if (unavailable) return 'Select saved device in browser'
  if (device.reconnecting) return 'Reconnecting…'
  return {
    connected: 'Connected',
    disconnected: 'Disconnected',
    connecting: 'Connecting…',
    disconnecting: 'Disconnecting…',
    error: 'Disconnected',
  }[device.state]
}

function WheelCircumferenceField({
  device,
  meters,
  disabled,
}: {
  device: SensorDeviceState
  meters: number | null
  disabled: boolean
}) {
  const fieldId = useId()
  const initial =
    meters === null ? '' : String(Number((meters * 1000).toPrecision(12)))
  const [millimeters, setMillimeters] = useState(initial)
  return (
    <form
      className="device-wheel-form"
      onSubmit={(event) => {
        event.preventDefault()
        void deviceManager
          .setWheelCircumference(
            device.source.id,
            millimeters === '' ? null : Number(millimeters) / 1000,
          )
          .catch(() => {})
      }}
    >
      <label htmlFor={fieldId}>Wheel circumference (mm)</label>
      <div>
        <input
          id={fieldId}
          type="number"
          step="any"
          min={wheelCircumferenceMinimumMeters * 1000}
          max={wheelCircumferenceMaximumMeters * 1000}
          value={millimeters}
          disabled={disabled}
          onChange={(event) => setMillimeters(event.target.value)}
        />
        <button
          type="submit"
          className="secondary-button"
          disabled={disabled || millimeters === initial}
        >
          Save
        </button>
      </div>
    </form>
  )
}

function DeviceRow({
  device,
  unavailable,
  bluetoothAvailable,
  disabled,
}: {
  device: SensorDeviceState
  unavailable: boolean
  bluetoothAvailable: boolean
  disabled: boolean
}) {
  const virtual = device.source.kind === 'virtual'
  const name = device.source.name
  const stop = device.reconnecting || device.state === 'connected'
  const action = unavailable
    ? 'Select in browser'
    : device.reconnecting
      ? 'Stop reconnecting'
      : stop
        ? 'Disconnect'
        : device.state === 'error'
          ? 'Retry'
          : 'Connect'
  return (
    <li className="device-row">
      <div>
        <strong>{name}</strong>
        <div className="device-muted" role="status">
          {virtual ? 'Simulated' : 'Bluetooth'} ·{' '}
          {connectionLabel(device, unavailable)}
        </div>
        {device.error && !device.reconnecting && (
          <div className="device-muted">{device.error}</div>
        )}
        {device.wheelCircumferenceMeters !== undefined && (
          <WheelCircumferenceField
            key={device.wheelCircumferenceMeters ?? 'unset'}
            device={device}
            meters={device.wheelCircumferenceMeters}
            disabled={disabled}
          />
        )}
      </div>
      <span className="device-row__roles">
        {[...measurements, speedMeasurement]
          .filter(({ metric }) => device.selectedMetrics.includes(metric))
          .map(({ label }) => label)
          .join(', ') || 'Unassigned'}
      </span>
      <span className="device-row__battery">
        {device.batteryPercent != null && `Battery ${device.batteryPercent}%`}
      </span>
      <div className="device-actions">
        <button
          type="button"
          className="secondary-button"
          aria-label={`${action} for ${name}`}
          disabled={disabled || (unavailable && !bluetoothAvailable)}
          onClick={() =>
            void (
              unavailable
                ? deviceManager.discoverBluetoothDevice({
                    expectedId: device.source.id,
                  })
                : stop
                  ? deviceManager.disconnect(device.source.id)
                  : deviceManager.connect(device.source.id)
            ).catch(() => {})
          }
        >
          {action}
        </button>
        {!virtual && (
          <details
            className="device-row__menu"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && event.currentTarget.open) {
                event.preventDefault()
                event.stopPropagation()
                event.currentTarget.open = false
                event.currentTarget.querySelector('summary')?.focus()
              }
            }}
          >
            <summary aria-label={`Actions for ${name}`}>···</summary>
            <div className="device-row__menu-actions">
              {!unavailable && !stop && bluetoothAvailable && (
                <button
                  type="button"
                  className="secondary-button"
                  aria-label={`Select ${name} in browser`}
                  disabled={disabled}
                  onClick={() =>
                    void deviceManager.discoverBluetoothDevice({
                      expectedId: device.source.id,
                    })
                  }
                >
                  Select in browser
                </button>
              )}
              <button
                type="button"
                className="secondary-button studio-danger"
                aria-label={`Remove device ${name}`}
                disabled={disabled}
                onClick={() =>
                  void deviceManager.remove(device.source.id).catch(() => {})
                }
              >
                Remove device
              </button>
            </div>
          </details>
        )}
      </div>
    </li>
  )
}

export function DevicePanel({
  weightKg,
  unitSystem,
}: {
  weightKg: number | null
  unitSystem: 'imperial' | 'metric'
}) {
  const state = useDevices()
  const legacy = useSyncExternalStore(
    sessionRuntime.subscribe,
    () =>
      !!sessionRuntime.getSnapshot().record &&
      sessionRuntime.deviceManagementVersion !== 2,
  )
  useEffect(() => {
    if (!legacy) return deviceManager.watchConnections?.()
  }, [legacy])
  const [expanded, setExpanded] = useState(true)
  const [picker, setPicker] = useState<Measurement | typeof speedMeasurement>()
  const [choice, setChoice] = useState('')
  const manageId = useId()
  const selectId = useId()
  const manage = useRef<HTMLButtonElement>(null)
  const bluetooth = getBluetooth()
  const bluetoothAvailable = !!bluetooth
  const disabled = state.busy || state.discovering || !state.ownerId || legacy
  const saved = state.devices.filter(({ source }) => source.kind === 'physical')
  const virtual = state.devices.filter(
    ({ source }) => source.kind === 'virtual',
  )
  const speedPicker = picker?.metric === speedMeasurement.metric
  const compatible = picker
    ? state.devices.filter(
        ({ source }) =>
          source.metrics.includes(picker.metric) &&
          (source.kind === 'physical' ||
            state.showVirtualDevices ||
            state.selections[picker.metric] === source.id),
      )
    : []
  const trainers = saved.filter(
    ({ trainerCapabilities }) => trainerCapabilities,
  )
  const speedDevice = saved.find(
    ({ source }) => source.id === state.selections.speedMetersPerSecond,
  )
  const speed = displaySpeed(selectedSpeed(state, weightKg), unitSystem)
  const renderRow = (device: SensorDeviceState) => (
    <DeviceRow
      key={device.source.id}
      device={device}
      unavailable={!!state.unavailableDeviceIds?.has(device.source.id)}
      bluetoothAvailable={bluetoothAvailable}
      disabled={disabled}
    />
  )

  return (
    <section className="device-panel" aria-label="Device configuration">
      {legacy && (
        <p className="studio-notice">
          Finish and close the current workout, then reload to use device
          management.
        </p>
      )}
      <section
        className="device-trainer"
        aria-labelledby={`${manageId}-trainer`}
      >
        <span className="device-trainer__icon" aria-hidden="true">
          <svg
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <path d="M2 12h5l3-7 4 14 3-7h5" />
          </svg>
        </span>
        <div>
          <h2 id={`${manageId}-trainer`}>Trainer</h2>
          {trainers.length === 0 && <p>No Bluetooth trainer connected.</p>}
          {trainers.map(
            ({ source, trainerCapabilities, trainerDistanceMeters }) => {
              const distance = displayDistance(
                trainerDistanceMeters ?? undefined,
                unitSystem,
              )
              const range = trainerCapabilities?.targetPower
              return (
                <div key={source.id}>
                  <strong>{source.name}</strong>
                  <p>
                    {[...measurements, speedMeasurement]
                      .filter(({ metric }) => source.metrics.includes(metric))
                      .map(({ label }) => label)
                      .join(', ')}
                  </p>
                  <p>
                    {range
                      ? `ERG available during workouts · ${range.minimumWatts}–${range.maximumWatts} W`
                      : 'Trainer telemetry available'}
                  </p>
                  {trainerCapabilities?.reportsDistance && (
                    <p>
                      Trainer distance{' '}
                      {distance.value === undefined
                        ? '—'
                        : `${distance.value} ${distance.unit}`}
                    </p>
                  )}
                </div>
              )
            },
          )}
        </div>
      </section>

      <div className="device-measurements">
        {measurements.map((measurement) => {
          const { metric, label, unit } = measurement
          const id = state.selections[metric]
          const device = state.devices.find(({ source }) => source.id === id)
          const value = device?.reading?.[metric] ?? null
          const status = !device
            ? 'No source selected'
            : device.state === 'connected'
              ? value === null
                ? 'Waiting for data'
                : ''
              : connectionLabel(
                  device,
                  !!state.unavailableDeviceIds?.has(device.source.id),
                )
          return (
            <section
              className="device-measurement"
              key={metric}
              aria-label={label}
            >
              <div className="device-measurement__heading">
                <h2>{label}</h2>
                {device && (
                  <span className="device-badge">
                    {device.source.kind === 'virtual'
                      ? 'Simulated'
                      : 'Selected'}
                  </span>
                )}
              </div>
              <p className="device-measurement__value">
                {value === null ? (
                  <span className="device-muted">—</span>
                ) : (
                  <>
                    {formatReading.format(value)}{' '}
                    <span className="device-unit">{unit}</span>
                  </>
                )}
              </p>
              <div className="device-measurement__source">
                {device && <strong>{device.source.name}</strong>}
                {status && (
                  <span className="device-muted" role="status">
                    {status}
                  </span>
                )}
              </div>
              <div className="device-measurement__actions">
                <button
                  type="button"
                  className="device-text-button"
                  aria-label={
                    device
                      ? `Change ${label.toLowerCase()} source`
                      : `Choose ${label.toLowerCase()} source`
                  }
                  disabled={disabled}
                  onClick={() => {
                    setChoice(id ?? '')
                    setPicker(measurement)
                  }}
                >
                  {device ? 'Change' : 'Choose source'}
                </button>
                {device &&
                  !device.reconnecting &&
                  (device.state === 'disconnected' ||
                    device.state === 'error') &&
                  !state.unavailableDeviceIds?.has(device.source.id) && (
                    <button
                      type="button"
                      className="device-text-button"
                      disabled={disabled}
                      aria-label={`Retry ${device.source.name} for ${label.toLowerCase()}`}
                      onClick={() =>
                        void deviceManager
                          .connect(device.source.id)
                          .catch(() => {})
                      }
                    >
                      Retry
                    </button>
                  )}
              </div>
            </section>
          )
        })}
        <section className="device-measurement" aria-label="Speed">
          <h2>Speed</h2>
          <p className="device-measurement__value">
            {speed.value === undefined ? (
              <span className="device-muted">—</span>
            ) : (
              <>
                {speed.value} <span className="device-unit">{speed.unit}</span>
              </>
            )}
          </p>
          <div className="device-measurement__source">
            {state.virtualSpeedSelected && (
              <strong>{virtualSpeedSourceName}</strong>
            )}
            {speedDevice && <strong>{speedDevice.source.name}</strong>}
            {speed.value === undefined && (
              <span className="device-muted" role="status">
                {state.virtualSpeedSelected
                  ? 'Waiting for power'
                  : speedDevice?.wheelCircumferenceMeters === null
                    ? 'Set wheel circumference'
                    : speedDevice
                      ? connectionLabel(
                          speedDevice,
                          state.unavailableDeviceIds.has(speedDevice.source.id),
                        )
                      : 'No source selected'}
              </span>
            )}
          </div>
          <div className="device-measurement__actions">
            <button
              type="button"
              className="device-text-button"
              aria-label={
                state.virtualSpeedSelected || speedDevice
                  ? 'Change speed source'
                  : 'Choose speed source'
              }
              disabled={disabled}
              onClick={() => {
                setChoice(
                  state.virtualSpeedSelected
                    ? 'virtual'
                    : (speedDevice?.source.id ?? ''),
                )
                setPicker(speedMeasurement)
              }}
            >
              {state.virtualSpeedSelected || speedDevice
                ? 'Change'
                : 'Choose source'}
            </button>
          </div>
        </section>
      </div>

      <section className="device-management" aria-label="Manage devices">
        <header className="device-management__header">
          <h2>
            <button
              type="button"
              ref={manage}
              className="device-text-button device-management__toggle"
              aria-expanded={expanded}
              aria-controls={manageId}
              onClick={() => setExpanded(!expanded)}
            >
              Manage devices{' '}
              <span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
            </button>
          </h2>
          <button
            type="button"
            className="primary-button"
            disabled={disabled || !bluetoothAvailable}
            onClick={() => {
              setExpanded(true)
              void deviceManager.discoverBluetoothDevice()
            }}
          >
            {state.discovering ? 'Finding devices…' : '+ Add device'}
          </button>
        </header>
        {state.error && (
          <p className="device-management__message studio-error" role="alert">
            {state.error}
          </p>
        )}
        {state.notice && (
          <p className="device-management__message studio-notice">
            {state.notice}
          </p>
        )}
        {state.discoveryNotice && (
          <p className="device-management__message studio-notice" role="status">
            {state.discoveryNotice}
          </p>
        )}
        <div
          id={manageId}
          hidden={!expanded}
          className="device-management__body"
        >
          <div className="device-management__group-heading">
            <h3>Saved devices</h3>
            <button
              type="button"
              className="device-text-button"
              disabled={
                disabled ||
                !state.devices.some(
                  (device) =>
                    device.state === 'connected' || device.reconnecting,
                )
              }
              onClick={() => void deviceManager.disconnectAll().catch(() => {})}
            >
              Disconnect all
            </button>
          </div>
          {!bluetoothAvailable ? (
            <p className="device-muted">
              Bluetooth is unavailable in this browser.
            </p>
          ) : (
            saved.length === 0 && (
              <p className="device-muted">
                Use Add device to look for trainers and cycling sensors.
              </p>
            )
          )}
          {saved.length > 0 && (
            <ul className="device-list">{saved.map(renderRow)}</ul>
          )}
          {bluetoothAvailable && (
            <button
              type="button"
              className="device-text-button"
              disabled={disabled}
              onClick={() =>
                void deviceManager.discoverBluetoothDevice({ browseAll: true })
              }
            >
              Browse all Bluetooth devices
            </button>
          )}
          {bluetooth && !!state.unavailableDeviceIds?.size && (
            <p className="device-muted">
              A sensor can appear as paired in your system while this site still
              needs Bluetooth permission. Use Select in browser on its saved row
              to keep its assignments.
            </p>
          )}
          {state.showVirtualDevices && (
            <>
              <h3 className="device-virtual-heading">Virtual devices</h3>
              <ul className="device-list">
                {virtual.map(renderRow)}
                <li className="device-row">
                  <strong>{virtualSpeedSourceName}</strong>
                  <span className="device-row__roles">
                    {state.virtualSpeedSelected ? 'Speed' : 'Unassigned'}
                  </span>
                </li>
              </ul>
            </>
          )}
        </div>
      </section>

      {picker && (
        <Modal
          title={`Choose ${picker.label.toLowerCase()} source`}
          onCancel={() => setPicker(undefined)}
        >
          <form
            className="device-picker"
            onSubmit={(event) => {
              event.preventDefault()
              setPicker(undefined)
              void (
                speedPicker && (choice === 'virtual' || choice === '')
                  ? deviceManager.selectVirtualSpeed(choice === 'virtual')
                  : deviceManager.select({
                      ...state.selections,
                      [picker.metric]: choice || null,
                    })
              ).catch(() => {})
            }}
          >
            <label htmlFor={selectId}>Source</label>
            <select
              id={selectId}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">No source</option>
              {speedPicker &&
                (state.showVirtualDevices || state.virtualSpeedSelected) && (
                  <option value="virtual">{virtualSpeedSourceName}</option>
                )}
              {compatible.map((device) => (
                <option key={device.source.id} value={device.source.id}>
                  {device.source.name} ·{' '}
                  {device.source.kind === 'virtual'
                    ? 'Simulated'
                    : connectionLabel(
                        device,
                        !!state.unavailableDeviceIds?.has(device.source.id),
                      )}
                </option>
              ))}
            </select>
            <div className="device-actions">
              <button
                type="submit"
                className="primary-button"
                disabled={disabled}
              >
                Save source
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setExpanded(true)
                  setPicker(undefined)
                  requestAnimationFrame(() => manage.current?.focus())
                }}
              >
                Manage devices
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  )
}
