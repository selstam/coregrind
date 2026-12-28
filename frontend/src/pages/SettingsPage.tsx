import { useEffect, useRef } from 'react'
import { Navigate, NavLink, useParams } from 'react-router-dom'
import { PageBreadcrumb } from '../components/PageBreadcrumb'
import { AccountSettings } from '../features/account/AccountSettings'
import { IntegrationSettings } from '../features/integrations/Integrations'
import { ProfileEditor } from '../features/profile/ProfileEditor'
import { VirtualDeviceSettings } from '../features/settings/VirtualDeviceSettings'
import { EmailPreferences } from '../features/settings/EmailPreferences'
import {
  findSettingsSection,
  settingsSections,
} from '../features/settings/sections'

export function SettingsPage() {
  const { section: slug } = useParams()
  const section = findSettingsSection(slug)
  const heading = useRef<HTMLHeadingElement>(null)
  const previousSection = useRef(slug)
  useEffect(() => {
    if (slug !== previousSection.current) heading.current?.focus()
    previousSection.current = slug
  }, [slug])

  if (slug && !section) return <Navigate to="/settings" replace />

  return (
    <div className="page settings-page">
      <PageBreadcrumb
        current={section?.title ?? 'Settings'}
        parent={
          section
            ? {
                label: 'Settings',
                to: '/settings',
                compactLabel: 'All settings',
              }
            : undefined
        }
      />
      <h1
        className="page-title"
        id="settings-page-heading"
        ref={heading}
        tabIndex={-1}
      >
        {section?.title ?? 'Settings'}
      </h1>
      <div
        className={
          section
            ? 'settings-layout settings-layout--section'
            : 'settings-layout'
        }
      >
        <nav className="settings-nav" aria-label="Settings sections">
          {settingsSections.map(({ slug, title }) => (
            <NavLink key={slug} to={`/settings/${slug}`}>
              {title}
            </NavLink>
          ))}
        </nav>
        <div className="settings-content">
          <ProfileEditor settingsSection={section?.slug} />
          {section?.slug === 'account' && <AccountSettings />}
          {section?.slug === 'integrations' && <IntegrationSettings />}
          {section?.slug === 'devices' && <VirtualDeviceSettings />}
          {section?.slug === 'email' && <EmailPreferences />}
          {section && 'status' in section && (
            <div className="profile-card">
              <p>{section.status}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
