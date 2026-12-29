import { PageHeader } from '../components/PageHeader'
import { DevicePanel } from '../features/devices/DevicePanel'
import { useProfile } from '../features/profile/ProfileProvider'

export function DevicesPage() {
  const { profile } = useProfile()
  return (
    <section className="workout-studio">
      <PageHeader title="Devices" />
      <DevicePanel
        weightKg={profile.values.weightKg}
        unitSystem={profile.values.unitSystem}
      />
    </section>
  )
}
