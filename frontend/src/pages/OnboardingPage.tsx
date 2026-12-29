import { ProfileEditor } from '../features/profile/ProfileEditor'
import { useSignOut } from '../features/account/useSignOut'
import { Button } from '../components/Button'

export function OnboardingPage() {
  const logout = useSignOut()
  return (
    <div className="page onboarding-page">
      <div className="eyebrow">COREGRIND / GET STARTED</div>
      <h1 className="page-title">Your training starts with you.</h1>
      <p className="page-description">
        Set your FTP and choose a few preferences. An estimate is fine, and you
        can train without equipment.
      </p>
      <ProfileEditor onboarding />
      <p className="settings-note">
        Leaving before Finish setup clears your draft. You can start again after
        signing in.
      </p>
      {logout.error && (
        <p className="profile-error" role="alert">
          {logout.error.message}
        </p>
      )}
      <Button
        variant="secondary"
        disabled={logout.isPending}
        onClick={() => logout.mutate()}
      >
        Sign out
      </Button>
    </div>
  )
}
