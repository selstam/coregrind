import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchEmailStatus, saveSmtpSettings, sendTestEmail, type EmailStatus } from '../../api/email'
import { initialSmtpSettings, SmtpFields } from './SmtpFields'
import { Button } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'

export function EmailSettings() {
  const status = useQuery({
    queryKey: ['email-status'],
    queryFn: ({ signal }) => fetchEmailStatus(signal),
    retry: false,
  })
  const send = useMutation({ mutationFn: sendTestEmail, retry: false })

  return (
    <section
      className="profile-card admin-controls"
      aria-labelledby="email-delivery"
    >
      <h2 id="email-delivery">Email delivery</h2>
      {status.isPending && (
        <StateMessage kind="loading" inset message="Checking SMTP settings…" />
      )}
      {status.error && (
        <StateMessage
          kind="error"
          inset
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      )}
      {status.data?.error && <p className="account-error" role="alert">{status.data.error}</p>}
      {status.data?.configured === false && !status.data.error && <p>SMTP settings are missing or invalid.</p>}
      {status.data?.environmentManaged && <p>SMTP settings are managed by the server environment.</p>}
      {status.data?.environmentManaged === false && <StoredSmtpSettings status={status.data} />}
      {status.data?.configured && !status.error && (
        <>
          <p>Send a test message to the email address on your account.</p>
          <Button
            type="button"
            variant="primary"
            disabled={send.isPending}
            onClick={() => send.mutate()}
          >
            {send.isPending ? 'Sending test email…' : 'Send test email'}
          </Button>
        </>
      )}
      {send.isSuccess && (
        <p role="status">
          The SMTP server accepted the message. Check your inbox and spam folder.
        </p>
      )}
      {send.error && (
        <p className="account-error" role="alert">
          {send.error.message}
        </p>
      )}
    </section>
  )
}

function StoredSmtpSettings({ status }: { status: EmailStatus }) {
  const [editing, setEditing] = useState(false)
  const client = useQueryClient()
  const [settings, setSettings] = useState(initialSmtpSettings)
  const save = useMutation({
    mutationFn: saveSmtpSettings,
    onSuccess: async () => {
      setSettings(initialSmtpSettings)
      setEditing(false)
      await client.invalidateQueries({ queryKey: ['email-status'] })
    },
  })
  const missingKey = settings.authenticate && !status.encryptionKeyConfigured
  if (!editing) return (
    <>
      {save.isSuccess && <p role="status">SMTP settings saved. The server accepted the test email.</p>}
      <Button type="button" variant="secondary" onClick={() => {
        save.reset()
        setSettings({ ...initialSmtpSettings, ...status.settings, password: '' })
        setEditing(true)
      }}>{status.settings ? 'Edit SMTP settings' : 'Configure SMTP'}</Button>
    </>
  )
  return (
    <form className="account-form" onSubmit={(event) => {
      event.preventDefault()
      save.mutate(settings)
    }}>
      <fieldset className="setup-fields" disabled={save.isPending}>
        <SmtpFields value={settings} onChange={setSettings} passwordStored={status.configured && status.passwordStored} />
      </fieldset>
      {missingKey && <p role="alert">Set <code>COREGRIND_ENCRYPTION_KEY</code> in the backend environment before saving SMTP credentials.</p>}
      <p className="settings-note">CoreGrind will test these settings by sending an email to your account before saving.</p>
      {save.error && <p className="account-error" role="alert">{save.error.message}</p>}
      <div className="button-row">
        <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => {
          setSettings(initialSmtpSettings)
          setEditing(false)
        }}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={save.isPending || missingKey}>
          {save.isPending ? 'Testing SMTP…' : 'Test and save'}
        </Button>
      </div>
    </form>
  )
}
