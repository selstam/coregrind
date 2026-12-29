import { useState } from 'react'
import { Dialog } from '../../components/Dialog'
import { useSession } from './SessionProvider'
import { PasswordChangeForm } from './PasswordChangeForm'
import { useSignOut } from './useSignOut'
import { Button } from '../../components/Button'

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
        <Button
          type="button"
          variant="secondary"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          {logout.isPending ? 'Signing out…' : 'Sign out'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={logout.isPending}
          onClick={() => {
            logoutEverywhere.reset()
            setConfirmEverywhere(true)
          }}
        >
          Sign out everywhere
        </Button>
      </div>
      {confirmEverywhere && (
        <Dialog
          title="Sign out everywhere?"
          size="small"
          onClose={() => {
            if (!logoutEverywhere.isPending) setConfirmEverywhere(false)
          }}
        >
          <p>
            This ends your sessions in all browsers and stops live sharing on
            other devices.
          </p>
          {logoutEverywhere.error && (
            <p className="studio-error" role="alert">
              {logoutEverywhere.error.message}
            </p>
          )}
          <div className="button-row">
            <Button
              type="button"
              variant="secondary"
              disabled={logoutEverywhere.isPending}
              onClick={() => setConfirmEverywhere(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={logoutEverywhere.isPending}
              onClick={() => logoutEverywhere.mutate()}
            >
              {logoutEverywhere.isPending
                ? 'Signing out…'
                : 'Sign out everywhere'}
            </Button>
          </div>
        </Dialog>
      )}
      <PasswordChangeForm />
    </section>
  )
}
