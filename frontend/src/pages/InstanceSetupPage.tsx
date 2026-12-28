import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate } from 'react-router-dom'
import { accountRequest, postAccount } from '../api/account'
import { BrandLogo } from '../components/BrandLogo'
import { passwordConfirmationError } from '../features/account/passwordValidation'
import { initialSmtpSettings, SmtpFields } from '../features/account/SmtpFields'

type SetupStatus =
  | { state: 'complete' | 'locked' }
  | { state: 'configurationRequired'; setupTokenConfigured: boolean; encryptionKeyConfigured: boolean }
type SetupConfiguration = {
  publicUrl: string | null
  smtpEnvironmentManaged: boolean
}

const setupKey = ['instance-setup'] as const
const setupSteps = [
  { id: 'unlock', title: 'Unlock setup' },
  { id: 'instance', title: 'Instance' },
  { id: 'email', title: 'Email delivery' },
  { id: 'hub', title: 'CoreGrind Hub' },
  { id: 'metrics', title: 'Help improve CoreGrind' },
  { id: 'administrator', title: 'First administrator' },
] as const

function useSetupStatus() {
  return useQuery({
    queryKey: setupKey,
    queryFn: async ({ signal }): Promise<SetupStatus> =>
      (await accountRequest('setup', { signal })).json(),
    retry: false,
  })
}

export function InstanceSetupGate({ children }: { children: ReactNode }) {
  const setup = useSetupStatus()
  if (setup.data && setup.data.state !== 'complete') return <Navigate to="/setup" replace />
  // Keep the normal account screen available to explain unrelated account or network errors.
  return setup.isPending ? (
    <SetupCard title="CoreGrind"><p role="status">Checking instance status…</p></SetupCard>
  ) : children
}

export function InstanceSetupPage() {
  const setup = useSetupStatus()
  const client = useQueryClient()
  const [finished, setFinished] = useState(false)
  if (finished) return (
    <SetupCard title="Check your email">
      <p role="status">Your administrator account was created. Confirm your email address before signing in.</p>
      <nav className="setup-actions setup-confirmation-actions" aria-label="Email confirmation actions">
        <Link className="secondary-button" to="/resend-confirmation">Resend confirmation email</Link>
        <Link className="primary-button" to="/login">Go to sign in</Link>
      </nav>
    </SetupCard>
  )
  if (setup.data?.state === 'complete') return <Navigate to="/login" replace />
  if (setup.data?.state === 'configurationRequired') return (
    <SetupCard title="Configure CoreGrind before setup">
      <p>Set the missing or invalid backend environment variables to continue:</p>
      <ul>
        {!setup.data.setupTokenConfigured && (
          <li><code>COREGRIND_SETUP_TOKEN</code> — a random secret of 32 to 256 characters.</li>
        )}
        {!setup.data.encryptionKeyConfigured && (
          <li><code>COREGRIND_ENCRYPTION_KEY</code> — a long, randomly generated secret. For example, run <code>openssl rand -hex 32</code>.</li>
        )}
      </ul>
      <p>For Docker Compose, update the environment file your stack loads and recreate the backend container. Otherwise, restart the backend with the updated environment.</p>
      <button type="button" className="secondary-button" disabled={setup.isFetching}
        onClick={() => void setup.refetch()}>Check again</button>
      {setup.error && <p className="account-error" role="alert">{setup.error.message}</p>}
    </SetupCard>
  )
  if (setup.data?.state === 'locked') return (
    <SetupWizard onFinish={() => {
      setFinished(true)
      client.setQueryData<SetupStatus>(setupKey, { state: 'complete' })
      void client.invalidateQueries({ queryKey: ['account-options'] })
    }} />
  )
  return (
    <SetupCard title="CoreGrind setup">
      {setup.error ? (
        <>
          <p className="account-error" role="alert">{setup.error.message}</p>
          <button type="button" className="secondary-button" onClick={() => void setup.refetch()}>Try again</button>
        </>
      ) : <p role="status">Checking instance status…</p>}
    </SetupCard>
  )
}

function SetupCard({ title, children, step }: { title: string; children: ReactNode; step?: number }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (step !== undefined) heading.current?.focus()
  }, [step])
  return (
    <main className="account-shell">
      <section className="account-card instance-setup" aria-labelledby="instance-setup-heading">
        <BrandLogo variant="full" />
        {step !== undefined && <p className="settings-note">Step {step + 1} of {setupSteps.length}</p>}
        <h1 id="instance-setup-heading" tabIndex={step === undefined ? undefined : -1} ref={heading}>{title}</h1>
        {children}
      </section>
    </main>
  )
}

function SetupWizard({ onFinish }: { onFinish: () => void }) {
  const [step, setStep] = useState(0)
  const activeStep = setupSteps[step]
  const [token, setToken] = useState('')
  const [configuration, setConfiguration] = useState<SetupConfiguration>()
  const [instanceName, setInstanceName] = useState('')
  const [openRegistration, setOpenRegistration] = useState(false)
  const [usageMetrics, setUsageMetrics] = useState(false)
  const [smtp, setSmtp] = useState(initialSmtpSettings)
  const [testEmail, setTestEmail] = useState('')
  const [administratorEmail, setAdministratorEmail] = useState<string | null>(null)
  const [proof, setProof] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [emailFormValid, setEmailFormValid] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const emailRequest = { token: token.trim(), email: testEmail.trim(), smtp: configuration?.smtpEnvironmentManaged ? null : smtp }
  const accountEmail = administratorEmail ?? emailRequest.email

  useEffect(() => {
    if (activeStep.id === 'email') setEmailFormValid(form.current?.matches(':valid') ?? false)
  }, [activeStep.id, testEmail, smtp, configuration?.smtpEnvironmentManaged])

  function goTo(next: number) {
    setError('')
    setStep(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (activeStep.id === 'instance' || activeStep.id === 'hub' || activeStep.id === 'metrics' ||
      (activeStep.id === 'email' && proof)) {
      goTo(step + 1)
      return
    }
    if (activeStep.id === 'administrator') {
      const passwordError = passwordConfirmationError(password, confirmPassword)
      if (passwordError) {
        setError(passwordError)
        return
      }
    }
    setPending(true)
    setError('')
    try {
      if (activeStep.id === 'unlock') {
        setConfiguration(await (await postAccount('setup/unlock', { token: token.trim() })).json())
        setProof('')
        goTo(step + 1)
      } else if (activeStep.id === 'email') {
        const test = await (await postAccount('setup/test-email', emailRequest)).json() as { proof: string }
        setProof(test.proof)
      } else {
        await postAccount('setup/finish', {
          ...emailRequest, email: accountEmail.trim(), testEmail: emailRequest.email,
          instanceName, openRegistration, usageMetrics, proof, password, confirmPassword,
        })
        onFinish()
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Setup failed. Try again.')
    } finally {
      setPending(false)
    }
  }

  const action = activeStep.id === 'unlock' ? 'Unlock setup'
    : activeStep.id === 'email' && !proof ? 'Send test email'
    : activeStep.id === 'administrator' ? 'Create administrator' : 'Continue'

  return (
    <SetupCard title={activeStep.title} step={step}>
      <form ref={form} className="account-form" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={pending} className="setup-fields" key={step}>
          {activeStep.id === 'unlock' && (
            <label>
              Setup token
              <input type="password" required minLength={32} maxLength={256} autoComplete="off"
                value={token} onChange={(event) => setToken(event.target.value)} />
            </label>
          )}
          {activeStep.id === 'instance' && (
            <>
              <label>
                Instance name (optional)
                <input value={instanceName} maxLength={80}
                  onChange={(event) => setInstanceName(event.target.value)} />
              </label>
              <fieldset className="setup-registration">
                <legend>Registration</legend>
                <label className="setup-registration__option">
                  <input type="radio" name="registration" value="invitations" checked={!openRegistration}
                    aria-labelledby="registration-invitations-label" aria-describedby="registration-invitations-description"
                    onChange={() => setOpenRegistration(false)} />
                  <span>
                    <strong id="registration-invitations-label">Invitations only</strong>
                    <span id="registration-invitations-description">Riders need an invitation from an administrator to create an account.</span>
                  </span>
                </label>
                <label className="setup-registration__option">
                  <input type="radio" name="registration" value="open" checked={openRegistration}
                    aria-labelledby="registration-open-label" aria-describedby="registration-open-description"
                    onChange={() => setOpenRegistration(true)} />
                  <span>
                    <strong id="registration-open-label">Open registration</strong>
                    <span id="registration-open-description">Anyone who can reach this CoreGrind instance can create an account.</span>
                  </span>
                </label>
              </fieldset>
              <p className="settings-note">You can change these settings in Admin after setup.</p>
            </>
          )}
          {activeStep.id === 'email' && (
            <>
              {configuration?.publicUrl ? (
                <p className="settings-note">Confirmation links will use <strong>{configuration.publicUrl}</strong>.</p>
              ) : (
                <p role="alert">Set <code>COREGRIND_PUBLIC_URL</code> on the server and restart CoreGrind before testing email.</p>
              )}
              {configuration?.smtpEnvironmentManaged ? (
                <p>CoreGrind will use the SMTP settings provided by the server.</p>
              ) : (
                <SmtpFields value={smtp} onChange={(settings) => { setSmtp(settings); setProof('') }} />
              )}
              <label>
                Test email recipient
                <input required type="email" maxLength={254} autoComplete="email" value={testEmail}
                  aria-describedby="setup-test-email"
                  onChange={(event) => { setTestEmail(event.target.value); setProof('') }} />
              </label>
              <p className="settings-note setup-field-note" id="setup-test-email">
                Use an inbox you can access. CoreGrind will suggest this address for the first administrator.
              </p>
              {proof && <p role="status">The SMTP server accepted the test email. Check your inbox and spam folder.</p>}
              {proof && <button type="button" className="secondary-button" onClick={() => setProof('')}>Test again</button>}
            </>
          )}
          {activeStep.id === 'hub' && (
            <>
              <p className="setup-field-note">
                The CoreGrind Hub is CoreGrind’s online service for distributing official workouts and training plans. Your CoreGrind installation connects to the Hub to browse and download content from the CoreGrind Catalog.
              </p>
              <p className="setup-field-note">
                Catalog requests include your instance ID and CoreGrind version so the Hub can identify your installation and provide compatible content.
              </p>
              <p className="setup-field-note">The Hub does not contain any personal data.</p>
            </>
          )}
          {activeStep.id === 'metrics' && (
            <>
              <p className="setup-field-note">Sharing usage metrics helps us understand how CoreGrind is used and which devices and features to prioritize.</p>
              <div className="setup-metrics-report">
                <p className="setup-field-note">Reports may include:</p>
                <ul>
                  <li>Number of users, rides and training plans</li>
                  <li>Workout library size</li>
                  <li>CoreGrind version</li>
                  <li>Device names and device counts</li>
                </ul>
              </div>
              <p className="setup-field-note" id="setup-metrics-disclosure">A device name may include its serial number. The Hub also stores the reporting IP address for up to 90 days after the last report.</p>
              <label className="account-check">
                <input type="checkbox" checked={usageMetrics} aria-describedby="setup-metrics-disclosure"
                  onChange={(event) => setUsageMetrics(event.target.checked)} />
                Share usage metrics to help improve CoreGrind
              </label>
              <p className="settings-note setup-field-note">You can change this setting later under <strong>Admin → Hub</strong>.</p>
            </>
          )}
          {activeStep.id === 'administrator' && (
            <>
              <dl className="setup-summary">
                <dt>Instance name</dt><dd>{instanceName.trim() || 'CoreGrind'}</dd>
                <dt>Registration</dt><dd>{openRegistration ? 'Open registration' : 'Invitations only'}</dd>
                <dt>Usage metrics</dt><dd>{usageMetrics ? 'On' : 'Off'}</dd>
              </dl>
              <label>
                Administrator email address
                <input required type="email" maxLength={254} autoComplete="username" value={accountEmail}
                  aria-describedby="setup-administrator-email"
                  onChange={(event) => setAdministratorEmail(event.target.value)} />
              </label>
              <p className="settings-note setup-field-note" id="setup-administrator-email">
                This is your sign-in address and where CoreGrind sends the confirmation link.
              </p>
              <label>
                Administrator password
                <input required type="password" minLength={12} maxLength={128} autoComplete="new-password"
                  value={password} onChange={(event) => setPassword(event.target.value)} />
              </label>
              <label>
                Confirm password
                <input required type="password" minLength={12} maxLength={128} autoComplete="new-password"
                  value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </label>
            </>
          )}
        </fieldset>
        {error && <p className="account-error" role="alert">{error}</p>}
        <div className="setup-actions">
          {step > 0 && <button className="secondary-button" type="button" disabled={pending}
            onClick={() => goTo(step - 1)}>Back</button>}
          <button className="primary-button" type="submit"
            disabled={pending || (activeStep.id === 'email' && (!configuration?.publicUrl || !emailFormValid))}>
            {pending ? 'Working…' : action}
          </button>
        </div>
      </form>
    </SetupCard>
  )
}
