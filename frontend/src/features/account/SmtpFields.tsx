import { useId } from 'react'

export interface SmtpSettings {
  host: string
  port: number
  security: 'StartTls' | 'SslOnConnect' | 'None'
  authenticate: boolean
  username: string
  password: string
  mailFrom: string
  timeoutMilliseconds: number
}

export const initialSmtpSettings: SmtpSettings = {
  host: '',
  port: 587,
  security: 'StartTls',
  authenticate: true,
  username: '',
  password: '',
  mailFrom: '',
  timeoutMilliseconds: 30000,
}

export function SmtpFields({
  value, onChange, passwordStored = false,
}: {
  value: SmtpSettings
  onChange: (value: SmtpSettings) => void
  passwordStored?: boolean
}) {
  const relayNoteId = useId()
  const securityLabelId = useId()
  return (
    <>
      <label>
        SMTP server
        <input required value={value.host} maxLength={253} autoComplete="off"
          pattern="[\p{L}\p{N}._:\[\]\-]+" title="Enter a hostname or IP address."
          onChange={(event) => onChange({ ...value, host: event.target.value })} />
      </label>
      <div className="smtp-field-row">
        <label>
          <span id={securityLabelId}>Connection security</span>
          <select value={value.security} aria-labelledby={securityLabelId}
            aria-describedby={value.security === 'None' ? relayNoteId : undefined}
            onChange={(event) => {
              const security = event.target.value as SmtpSettings['security']
              onChange({
                ...value, security, port: security === 'SslOnConnect' ? 465 : security === 'None' ? 25 : 587,
                authenticate: security === 'None' ? false : value.authenticate,
              })
            }}>
            <option value="StartTls">STARTTLS</option>
            <option value="SslOnConnect">TLS on connect</option>
            <option value="None">None</option>
          </select>
        </label>
        <label>
          Port
          <input required type="number" min={1} max={65535} value={value.port || ''}
            onChange={(event) => onChange({ ...value, port: Number(event.target.value) })} />
        </label>
      </div>
      {value.security === 'None' && (
        <p className="settings-note setup-field-note" id={relayNoteId}>
          Use “None” only with a trusted local relay that accepts mail without authentication.
        </p>
      )}
      <label className="account-check">
        <input type="checkbox" checked={value.authenticate} disabled={value.security === 'None'}
          onChange={(event) => onChange({ ...value, authenticate: event.target.checked })} />
        SMTP server requires sign-in
      </label>
      {value.authenticate && (
        <div className="smtp-field-row">
          <label>
            SMTP username
            <input required value={value.username} maxLength={1024} autoComplete="off" pattern=".*\S.*"
              onChange={(event) => onChange({ ...value, username: event.target.value })} />
          </label>
          <label>
            SMTP password
            <input required={!passwordStored} type="password" value={value.password} maxLength={4096} pattern=".*\S.*"
              autoComplete="new-password" placeholder={passwordStored ? 'Password configured' : undefined}
              onChange={(event) => onChange({ ...value, password: event.target.value })} />
          </label>
        </div>
      )}
      <label>
        Sender email address
        <input required type="email" value={value.mailFrom} maxLength={254}
          onChange={(event) => onChange({ ...value, mailFrom: event.target.value })} />
      </label>
    </>
  )
}
