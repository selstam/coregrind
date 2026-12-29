import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, NavLink, useParams } from 'react-router-dom'
import { PageHeader } from '../components/PageHeader'
import { StateMessage } from '../components/StateMessage'
import { EmailSettings } from '../features/account/EmailSettings'
import { HubMetricsSettings } from '../features/account/HubMetricsSettings'
import { HubSyncSettings } from '../features/account/HubSyncSettings'
import { InvitationSettings } from '../features/account/InvitationSettings'
import { UserAdministration } from '../features/account/UserAdministration'
import { useInstanceName, useSaveInstanceName } from '../features/account/instanceName'
import { useSession } from '../features/account/SessionProvider'
import {
  adminSections,
  findAdminSection,
} from '../features/account/adminSections'
import { Button } from '../components/Button'

export function AdminPage() {
  const { session } = useSession()
  const { section: slug, userId } = useParams()
  const section = findAdminSection(slug)
  const title = userId ? 'User details' : (section?.title ?? 'Admin')
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => heading.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [slug, userId])

  if (!session?.isAdmin) return <Navigate to="/settings" replace />
  if ((slug && !section) || (userId && section?.slug !== 'users'))
    return <Navigate to="/admin" replace />

  return (
    <div className="page settings-page">
      <PageHeader
        title={title}
        titleRef={heading}
        parent={
          userId
            ? { label: 'Users', to: '/admin/users', compactLabel: 'All users' }
            : section
            ? { label: 'Admin', to: '/admin', compactLabel: 'All admin sections' }
            : undefined
        }
      />
      <div
        className={
          section ? 'settings-layout settings-layout--section' : 'settings-layout'
        }
      >
        <nav className="settings-nav" aria-label="Admin sections">
          {adminSections.map(({ slug, title }) => (
            <NavLink key={slug} to={`/admin/${slug}`}>
              {title}
            </NavLink>
          ))}
        </nav>
        {section?.slug === 'invitations' && <InvitationSettings />}
        {section?.slug === 'users' && <UserAdministration userId={userId} />}
        {section?.slug === 'email' && <EmailSettings />}
        {section?.slug === 'instance' && <InstanceSettings />}
        {section?.slug === 'hub' && (
          <div className="admin-hub-sections">
            <HubSyncSettings owner={session.id} />
            <HubMetricsSettings />
          </div>
        )}
      </div>
    </div>
  )
}

function InstanceSettings() {
  const name = useInstanceName()
  const save = useSaveInstanceName()
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? name.data ?? ''
  const canSave = value.trim() !== (name.data ?? '') && !save.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canSave) save.mutate(value, { onSuccess: () => setDraft(null) })
  }

  return (
    <section
      className="profile-card admin-controls"
      aria-labelledby="instance-heading"
    >
      <h2 id="instance-heading">
        <label htmlFor="instance-name">Instance name</label>
      </h2>
      {name.isPending && (
        <StateMessage kind="loading" inset message="Loading instance name…" />
      )}
      {name.isError && (
        <StateMessage
          kind="error"
          inset
          error={name.error}
          onRetry={() => void name.refetch()}
        />
      )}
      {name.data !== undefined && (
        <form className="account-form instance-name-form" onSubmit={submit}>
          <input
            id="instance-name"
            value={value}
            placeholder="No name set"
            aria-describedby="instance-name-help"
            readOnly={save.isPending}
            onChange={(event) => {
              setDraft(event.target.value)
              save.reset()
            }}
          />
          <p id="instance-name-help" className="field-description">
            Use up to 80 characters. Leave it blank to use the default CoreGrind
            branding.
          </p>
          <div className="button-row">
            <Button type="submit" variant="primary" disabled={!canSave}>
              {save.isPending ? 'Saving…' : 'Save name'}
            </Button>
          </div>
          {save.isSuccess && <p role="status">Instance name saved.</p>}
          {save.error && (
            <p className="account-error" role="alert">{save.error.message}</p>
          )}
        </form>
      )}
    </section>
  )
}
