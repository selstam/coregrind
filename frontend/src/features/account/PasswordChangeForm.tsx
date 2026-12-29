import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AccountError, changePassword } from '../../api/account'
import { useSession } from './SessionProvider'
import { passwordChangeError } from './passwordValidation'
import { Button } from '../../components/Button'

export function PasswordChangeForm() {
  const { update } = useSession()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const clear = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
  }
  const change = useMutation({
    mutationFn: () =>
      changePassword({ currentPassword, newPassword, confirmPassword }),
    onSuccess: async () => {
      clear()
      await update(null, 'password-changed')
    },
    onError: async (error) => {
      clear()
      if (error instanceof AccountError && error.status === 401)
        await update(null)
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const error = passwordChangeError(
      currentPassword,
      newPassword,
      confirmPassword,
    )
    setFormError(error)
    if (!error) change.mutate()
  }
  return (
    <section className="password-settings" aria-labelledby="password-heading">
      <h3 id="password-heading">Change password</h3>
      <p>
        Use a different, unique passphrase of 12–128 characters. Changing your
        password signs you out of all browsers, including this one.
      </p>
      <form
        className="account-form password-form"
        onSubmit={submit}
        aria-busy={change.isPending}
      >
        <label htmlFor="current-password">Current password</label>
        <input
          id="current-password"
          type="password"
          autoComplete="current-password"
          required
          minLength={12}
          maxLength={128}
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          disabled={change.isPending}
        />
        <label htmlFor="new-password">New password</label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          value={newPassword}
          onChange={(event) => {
            setNewPassword(event.target.value)
            setFormError(null)
          }}
          disabled={change.isPending}
        />
        <label htmlFor="confirm-new-password">Confirm new password</label>
        <input
          id="confirm-new-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          aria-invalid={Boolean(formError)}
          aria-describedby={
            formError || change.error ? 'password-change-error' : undefined
          }
          value={confirmPassword}
          onChange={(event) => {
            setConfirmPassword(event.target.value)
            setFormError(null)
          }}
          disabled={change.isPending}
        />
        {(formError || change.error) && (
          <p id="password-change-error" className="account-error" role="alert">
            {formError ?? change.error?.message}
          </p>
        )}
        <div className="button-row">
          <Button
            type="submit"
            variant="primary"
            disabled={change.isPending}
          >
            {change.isPending
              ? 'Changing password…'
              : 'Change password and sign out'}
          </Button>
        </div>
      </form>
      <p className="account-footnote">
        Forgot your password? Contact the server owner for help resetting it.
      </p>
    </section>
  )
}
