import { communityReturn } from '../features/account/communityReturn'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { skipToken, useMutation, useQuery } from '@tanstack/react-query'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AccountError, authenticate, fetchAccountOptions } from '../api/account'
import { checkInvitation } from '../api/invitations'
import { useSession } from '../features/account/SessionProvider'
import { readManagementLocation } from '../features/account/managementLocation'
import { BrandLogo } from '../components/BrandLogo'
import { passwordConfirmationError } from '../features/account/passwordValidation'
import { invitationFromHash } from '../features/account/invitationLink'
import { useInstanceName } from '../features/account/instanceName'
import { Button } from '../components/Button'

export function AccountPage({ action }: { action: 'login' | 'register' }) {
  const registering = action === 'register'
  const { session, loading, update } = useSession()
  const { data: instanceName } = useInstanceName()
  const location = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [rememberMe, setRememberMe] = useState(false)
  const [signedInHere, setSignedInHere] = useState(false)
  const [code, setCode] = useState('')
  const [checkedCode, setCheckedCode] = useState<string>()
  const [invitationRejected, setInvitationRejected] = useState(false)
  const [registrationQueued, setRegistrationQueued] = useState(false)
  const options = useQuery({
    queryKey: ['account-options'],
    queryFn: fetchAccountOptions,
    retry: false,
    enabled: registering && !loading && !session && !registrationQueued,
  })
  const registrationUnavailable =
    registering && options.data?.registrationAvailable === false
  const linkedCode = registering
    ? invitationFromHash(location.hash)
    : undefined
  const hasLinkedCode = linkedCode !== undefined
  const linkedInvitation = useQuery({
    queryKey: ['invitation-check', linkedCode],
    queryFn: hasLinkedCode
      ? async () => {
          await checkInvitation(linkedCode)
          return linkedCode
        }
      : skipToken,
    enabled:
      hasLinkedCode && !loading && !session &&
      options.data?.registrationAvailable === true && !registrationQueued,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  })
  const invitationCode = hasLinkedCode ? linkedInvitation.data : checkedCode
  const checkingLink = hasLinkedCode && linkedInvitation.isPending
  const linkError = linkedInvitation.error
  const emailInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const needsCode =
    registering &&
    !invitationCode &&
    (linkError || invitationRejected || options.data?.invitationRequired)
  useEffect(() => {
    if (invitationCode) emailInput.current?.focus()
    else if (linkError || invitationRejected) codeInput.current?.focus()
  }, [invitationCode, invitationRejected, linkError])
  const clearInviteLink = () => {
    if (hasLinkedCode)
      void navigate(
        { pathname: location.pathname, search: location.search, hash: '' },
        { replace: true, state: location.state },
      )
  }
  const invitation = useMutation({
    mutationFn: () => checkInvitation(code),
    onSuccess: () => {
      setCheckedCode(code)
      setCode('')
      setInvitationRejected(false)
      clearInviteLink()
    },
  })
  const mutation = useMutation({
    mutationFn: () =>
      authenticate(action, {
        email,
        password,
        rememberMe,
        confirmPassword,
        invitationCode,
      }),
    onSuccess: async (account) => {
      setPassword('')
      setConfirmPassword('')
      if (!account) {
        setRegistrationQueued(true)
        clearInviteLink()
        return
      }
      setSignedInHere(true)
      await update(account)
    },
    onError: (error) => {
      setPassword('')
      setConfirmPassword('')
      if (
        registering &&
        error instanceof AccountError &&
        error.status === 403
      ) {
        setCheckedCode(undefined)
        setInvitationRejected(true)
        clearInviteLink()
      }
    },
  })
  const credentialError =
    invitationRejected &&
    mutation.error instanceof AccountError &&
    mutation.error.status === 403
      ? null
      : mutation.error
  const invitationError = invitation.error ?? mutation.error ?? linkError
  if (session && !loading)
    return (
      <Navigate
        to={
          communityReturn(location.state?.communityPath) ??
          (signedInHere ? '/' : readManagementLocation(session.id))
        }
        replace
      />
    )
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const error = registering
      ? passwordConfirmationError(password, confirmPassword)
      : null
    setFormError(error)
    if (error) return
    mutation.mutate()
  }

  return (
    <main className="account-shell">
      <div className="account-intro">
        <BrandLogo variant="full" />
        {instanceName && (
          <p className="instance-name">
            <strong>{instanceName}</strong>
          </p>
        )}
        <h1>
          Your training.
          <br />
          <span>Your space.</span>
        </h1>
        <p>
          {registering
            ? 'A focused home for indoor cycling, on your own server.'
            : 'Indoor cycling software, forever free to run on your own server.'}
        </p>
        {!registering && (
          <p className="account-source">
            <strong>Open source - AGPL-3.0</strong>
            <a
              href="https://github.com/selstam/coregrind"
              aria-label="CoreGrind on GitHub"
            >
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 16 16"
                fill="currentColor"
              >
                <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
              </svg>
            </a>
          </p>
        )}
        <p className="account-preview-note">
          Alpha preview · CoreGrind is still in development.
          <br />
          Want to test CoreGrind, suggest a feature, or help build it?{' '}
          <a href="mailto:coregrind@selstam.nu?subject=Coregrind%20Alpha">
            Get in touch.
          </a>
        </p>
      </div>
      <section className="account-card" aria-labelledby="account-heading">
        <p className="eyebrow">
          {registering ? 'GET STARTED' : 'WELCOME BACK'}
        </p>
        <h2 id="account-heading">
          {registering ? 'Create your account' : 'Sign in to CoreGrind'}
        </h2>
        {!registering &&
          (location.state as { passwordChanged?: boolean } | null)
            ?.passwordChanged && (
            <p role="status">
              Password changed. All browser sessions have ended. Sign in with
              your new password.
            </p>
          )}
        {!registering && (location.state as { emailChanged?: boolean } | null)?.emailChanged && (
          <p role="status">Email address changed. Sign in with your new email address.</p>
        )}
        {!checkingLink && !registrationQueued && !registrationUnavailable && (
          <p>
            {registering
              ? needsCode
                ? 'Enter the invitation code shared by your server administrator.'
                : 'Start with your email and a strong password.'
              : 'Continue to your personal training space.'}
          </p>
        )}
        {registrationQueued ? (
          <div>
            <p role="status">
              Check your inbox for a confirmation link. Confirm your email
              before signing in.
            </p>
            <p className="account-switch">
              <Link to="/resend-confirmation">Resend confirmation email</Link>
            </p>
          </div>
        ) : registrationUnavailable ? (
          <p role="status">
            Registration and invitations require email delivery. Contact the
            server owner.
          </p>
        ) : registering && !options.isSuccess ? (
          options.isPending && <p role="status">Checking registration…</p>
        ) : checkingLink ? (
          <p role="status">Checking invitation…</p>
        ) : needsCode ? (
          <form
            className="account-form"
            aria-busy={invitation.isPending}
            onSubmit={(event) => {
              event.preventDefault()
              mutation.reset()
              invitation.mutate()
            }}
          >
            <label htmlFor="invitation-code">Invitation code</label>
            <input
              id="invitation-code"
              ref={codeInput}
              autoComplete="off"
              spellCheck={false}
              required
              maxLength={128}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={invitation.isPending}
            />
            {invitationError && (
              <p className="account-error" role="alert">
                {invitationError.message}
              </p>
            )}
            <Button
              type="submit"
              variant="primary"
              size="large"
              disabled={invitation.isPending}
            >
              {invitation.isPending ? 'Checking…' : 'Continue'}
            </Button>
          </form>
        ) : (
          <form
            onSubmit={submit}
            className="account-form"
            aria-busy={mutation.isPending}
          >
            <label htmlFor="account-email">Email</label>
            <input
              id="account-email"
              ref={emailInput}
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={mutation.isPending}
            />
            {registering ? (
              <label htmlFor="account-password">Password</label>
            ) : (
              <div className="account-password-row">
                <label htmlFor="account-password">Password</label>
                <Link className="account-help-link" to="/forgot-password">
                  Forgot password?
                </Link>
              </div>
            )}
            <input
              id="account-password"
              type="password"
              autoComplete={registering ? 'new-password' : 'current-password'}
              required
              minLength={12}
              maxLength={128}
              aria-describedby={registering ? 'password-help' : undefined}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={mutation.isPending}
            />
            {registering && (
              <>
                <p className="field-description" id="password-help">
                  at least 12 characters
                </p>
                <label htmlFor="account-confirm-password">
                  Confirm password
                </label>
                <input
                  id="account-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={128}
                  aria-describedby={
                    formError ? 'registration-error' : 'password-help'
                  }
                  aria-invalid={Boolean(formError)}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value)
                    setFormError(null)
                  }}
                  disabled={mutation.isPending}
                />
              </>
            )}
            {!registering && (
              <label className="remember-choice">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                  disabled={mutation.isPending}
                />
                Keep me signed in
              </label>
            )}
            {(formError || credentialError) && (
              <p id="registration-error" className="account-error" role="alert">
                {formError ?? credentialError?.message}
              </p>
            )}
            <Button
              type="submit"
              variant="primary"
              size="large"
              disabled={mutation.isPending}
            >
              {mutation.isPending
                ? 'Please wait…'
                : registering
                  ? 'Create account'
                  : 'Sign in'}
            </Button>
          </form>
        )}
        {options.error && !registrationQueued && (
          <div role="status">
            <p>{options.error.message}</p>
            <Button
              variant="secondary"
              onClick={() => {
                void options.refetch()
              }}
            >
              Retry connection
            </Button>
          </div>
        )}
        {registering ? (
          <p className="account-switch">
            Already have an account?{' '}
            <Link to="/login" state={location.state}>
              Sign in
            </Link>
          </p>
        ) : (
          <div className="account-sign-in-links">
            <p className="account-switch">
              New here?{' '}
              <Link to="/register" state={location.state}>
                Create an account
              </Link>
            </p>
            <p className="account-switch">
              Missing your confirmation email?{' '}
              <Link
                to="/resend-confirmation"
                aria-label="Resend it (confirmation email)"
              >
                Resend it
              </Link>
            </p>
          </div>
        )}
      </section>
    </main>
  )
}
