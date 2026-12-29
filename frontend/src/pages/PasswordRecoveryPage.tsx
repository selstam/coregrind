import { useEffect, useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { requestPasswordReset, resetPassword } from '../api/passwordRecovery'
import { BrandLogo } from '../components/BrandLogo'
import { passwordConfirmationError } from '../features/account/passwordValidation'
import { useSession } from '../features/account/SessionProvider'
import { Button } from '../components/Button'

export function PasswordRecoveryPage({ reset = false }: { reset?: boolean }) {
  const { hash } = useLocation()
  return (
    <main className="account-shell">
      {reset && <meta name="referrer" content="no-referrer" />}
      <section className="account-card" aria-labelledby="recovery-heading">
        <BrandLogo variant="full" />
        <h1 id="recovery-heading">
          {reset ? 'Reset your password' : 'Forgot your password?'}
        </h1>
        {reset ? <ResetForm key={hash} /> : <RequestForm />}
        <p className="account-switch">
          <Link to="/login">Back to sign in</Link>
        </p>
      </section>
    </main>
  )
}

function RequestForm() {
  const [email, setEmail] = useState('')
  const request = useMutation({ mutationFn: requestPasswordReset, retry: false })

  if (request.isSuccess)
    return (
      <p role="status">
        If an account matches that email address, we’ll send a password reset
        link. Check your inbox and spam folder.
      </p>
    )

  return (
    <form
      className="account-form"
      onSubmit={(event) => {
        event.preventDefault()
        request.mutate(email.trim())
      }}
    >
      <label htmlFor="recovery-email">Email address</label>
      <input
        id="recovery-email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      {request.error && (
        <p className="account-error" role="alert">
          {request.error.message}
        </p>
      )}
      <Button
        variant="primary"
        size="large"
        type="submit"
        disabled={request.isPending}
      >
        {request.isPending ? 'Requesting link…' : 'Send reset link'}
      </Button>
    </form>
  )
}

function ResetForm() {
  const { pathname, search, hash } = useLocation()
  const { session, update } = useSession()
  const fragment = new URLSearchParams(hash.slice(1))
  const account = fragment.get('account')
  const token = fragment.get('token')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Keep the link proof in router memory while replacing its browser history entry.
    if (hash && window.location.hash === hash)
      window.history.replaceState(window.history.state, '', pathname + search)
  }, [hash, pathname, search])

  const reset = useMutation({
    mutationFn: () => resetPassword(account!, token!, password, confirmation),
    retry: false,
    onSuccess: async () => {
      setPassword('')
      setConfirmation('')
      if (session?.id === account) await update(null)
    },
  })

  if (!account || !token)
    return (
      <p className="account-switch">
        Open the link in your reset email or{' '}
        <Link to="/forgot-password">request a new link</Link>.
      </p>
    )

  if (reset.isSuccess)
    return <p role="status">Password reset. Sign in with your new password.</p>

  function submit(event: FormEvent) {
    event.preventDefault()
    const validation = passwordConfirmationError(password, confirmation)
    setError(validation)
    if (!validation) reset.mutate()
  }

  return (
    <form className="account-form" onSubmit={submit}>
      <label htmlFor="reset-password">New password</label>
      <p className="field-description" id="reset-password-hint">
        At least 12 characters
      </p>
      <input
        id="reset-password"
        type="password"
        autoComplete="new-password"
        aria-describedby="reset-password-hint"
        required
        minLength={12}
        maxLength={128}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <label htmlFor="reset-confirm-password">Confirm new password</label>
      <input
        id="reset-confirm-password"
        type="password"
        autoComplete="new-password"
        required
        minLength={12}
        maxLength={128}
        value={confirmation}
        onChange={(event) => setConfirmation(event.target.value)}
      />
      {(error || reset.error) && (
        <p className="account-error" role="alert">
          {error ?? reset.error?.message}
        </p>
      )}
      <Button variant="primary" size="large" type="submit" disabled={reset.isPending}>
        {reset.isPending ? 'Resetting password…' : 'Reset password'}
      </Button>
      <p className="account-switch">
        <Link to="/forgot-password">Request a new link</Link>
      </p>
    </form>
  )
}
