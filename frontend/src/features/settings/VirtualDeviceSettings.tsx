import { useDevices } from '../devices/DevicePanel'
import { deviceManager } from '../devices/deviceManager'

export function VirtualDeviceSettings() {
  const { ownerId, busy, showVirtualDevices, notice } = useDevices()
  return (
    <section className="profile-card" aria-label="Virtual devices">
      <label className="training-setting">
        <input
          type="checkbox"
          checked={showVirtualDevices}
          disabled={!ownerId || busy}
          onChange={(event) => {
            void deviceManager
              .setVirtualDevicesVisible(event.target.checked)
              .catch(() => {})
          }}
        />
        Show virtual devices
      </label>
      <p>
        Show simulated sensors in Devices and in the source pickers. Existing
        source selections stay active when the list is hidden.
      </p>
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
