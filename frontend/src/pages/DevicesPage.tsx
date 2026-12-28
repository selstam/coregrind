import { PageBreadcrumb } from '../components/PageBreadcrumb'
import { DevicePanel } from '../features/devices/DevicePanel'
import { useProfile } from '../features/profile/ProfileProvider'

export function DevicesPage() {
  const { profile } = useProfile()
  return (
    <section className="workout-studio">
      <PageBreadcrumb current="Devices" />
      <header className="studio-heading studio-heading--page">
        <h1>Devices &amp; sensors</h1>
      </header>
      <DevicePanel
        weightKg={profile.values.weightKg}
        unitSystem={profile.values.unitSystem}
      />
    </section>
  )
}
