import { useState } from 'react'
import { Modal } from '../workouts/StudioShared'
import { useSession } from './SessionProvider'
import { PasswordChangeForm } from './PasswordChangeForm'
import { useSignOut } from './useSignOut'

export function AccountSettings() {
  const { session } = useSession()
  const logout = useSignOut()
  const logoutEverywhere = useSignOut(true)
  const [confirmEverywhere, setConfirmEverywhere] = useState(false)
  return (
    <section
      className="account-settings"
      aria-labelledby="account-settings-heading"
    >
      <div>
        <p className="eyebrow">YOUR ACCOUNT</p>
        <h2 id="account-settings-heading">Signed in</h2>
      </div>
      <p className="account-email">{session?.email}</p>
      <p>Sign out ends your session in this browser.</p>
      {logout.error && (
        <p className="account-error" role="alert">
          {logout.error.message}
        </p>
      )}
      <div className="account-session-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          {logout.isPending ? 'Signing out…' : 'Sign out'}
        </button>
        <button
          type="button"
          className="secondary-button"
          disabled={logout.isPending}
          onClick={() => {
            logoutEverywhere.reset()
            setConfirmEverywhere(true)
          }}
        >
          Sign out everywhere
        </button>
      </div>
      {confirmEverywhere && (
        <Modal
          title="Sign out everywhere?"
          onCancel={() => {
            if (!logoutEverywhere.isPending) setConfirmEverywhere(false)
          }}
        >
          <p>
            This ends your sessions in all browsers and stops live sharing on
            other devices.
          </p>
          {logoutEverywhere.error && (
            <p className="account-error" role="alert">
              {logoutEverywhere.error.message}
            </p>
          )}
          <div className="account-session-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={logoutEverywhere.isPending}
              onClick={() => setConfirmEverywhere(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={logoutEverywhere.isPending}
              onClick={() => logoutEverywhere.mutate()}
            >
              {logoutEverywhere.isPending
                ? 'Signing out…'
                : 'Sign out everywhere'}
            </button>
          </div>
        </Modal>
      )}
      <PasswordChangeForm />
    </section>
  )
}
