import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { postAccount } from '../api/account'
import { BrandLogo } from '../components/BrandLogo'
import { Button } from '../components/Button'

export function EmailConfirmationPage({ resend = false }: { resend?: boolean }) {
  const { hash } = useLocation()
  return (
    <main className="account-shell">
      {!resend && <meta name="referrer" content="no-referrer" />}
      <section className="account-card" aria-labelledby="email-confirmation-heading">
        <BrandLogo variant="full" />
        <h1 id="email-confirmation-heading">
          {resend ? 'Resend confirmation email' : 'Confirm your email'}
        </h1>
        {resend ? <ResendForm /> : <ConfirmLink key={hash} />}
        <p className="account-switch">
          <Link to="/login">Back to sign in</Link>
        </p>
      </section>
    </main>
  )
}

function ConfirmLink() {
  const { pathname, search, hash } = useLocation()
  const fragment = new URLSearchParams(hash.slice(1))
  const account = fragment.get('account')
  const token = fragment.get('token')
  const started = useRef(false)
  const confirmation = useMutation({
    mutationFn: () => postAccount('confirm-email', { account, token }),
    retry: false,
  })
  const confirm = confirmation.mutate

  useEffect(() => {
    if (hash && window.location.hash === hash)
      window.history.replaceState(window.history.state, '', pathname + search)
    if (account && token && !started.current) {
      started.current = true
      confirm()
    }
  }, [account, token, confirm, hash, pathname, search])

  if (confirmation.isSuccess)
    return <p role="status">Email confirmed. You can sign in now.</p>

  if (account && token && !confirmation.error)
    return <p role="status">Confirming your email…</p>

  return (
    <>
      {confirmation.error && (
        <p className="account-error" role="alert">{confirmation.error.message}</p>
      )}
      <p className="account-switch">
        Open the link in your confirmation email or{' '}
        <Link to="/resend-confirmation">request a new link</Link>.
      </p>
    </>
  )
}

function ResendForm() {
  const [email, setEmail] = useState('')
  const resend = useMutation({
    mutationFn: () => postAccount('resend-confirmation', { email: email.trim() }),
    retry: false,
  })

  if (resend.isSuccess)
    return (
      <p role="status">
        If an account with that email address still needs confirmation, we’ll
        send a new link. Check your inbox and spam folder.
      </p>
    )

  return (
    <form
      className="account-form"
      onSubmit={(event) => {
        event.preventDefault()
        resend.mutate()
      }}
    >
      <label htmlFor="confirmation-email">Email address</label>
      <input
        id="confirmation-email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      {resend.error && (
        <p className="account-error" role="alert">{resend.error.message}</p>
      )}
      <Button variant="primary" size="large" type="submit" disabled={resend.isPending}>
        {resend.isPending ? 'Requesting link…' : 'Send confirmation link'}
      </Button>
    </form>
  )
}
