import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { LocalSessionRecord } from './storage'
import { useProfile } from '../profile/ProfileProvider'
import { useSession } from '../account/SessionProvider'
import { prepareWorkout } from './prepareWorkout'
import { sessionRuntime } from './runtime'
import { Button, ButtonLink } from '../../components/Button'

export function ReplayWorkout({
  snapshot,
  label = 'Ride again',
}: {
  snapshot: LocalSessionRecord['snapshot']
  label?: ReactNode
}) {
  const { session } = useSession()
  const { profile } = useProfile()
  const navigate = useNavigate()
  const runtime = useSyncExternalStore(
    sessionRuntime.subscribe,
    sessionRuntime.getSnapshot,
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { workout, workoutId, workoutRevision, hubWorkoutId } = snapshot

  if (!workout || !session) return null
  return (
    <>
      {runtime.record ? (
        <ButtonLink variant="secondary" to="/training">
          Return to current session
        </ButtonLink>
      ) : (
        <Button
          variant="secondary"
          type="button"
          disabled={
            pending ||
            runtime.busy ||
            sessionRuntime.deviceManagementVersion !== 2
          }
          onClick={async () => {
            setPending(true)
            setError('')
            try {
              await prepareWorkout(
                session.id,
                workout,
                workoutId,
                workoutRevision,
                profile.values,
                { hubWorkoutId },
              )
              sessionRuntime.setCadenceStartArmed(true)
              navigate('/training')
            } catch (reason) {
              setError((reason as Error).message)
            } finally {
              setPending(false)
            }
          }}
        >
          {pending ? 'Preparing…' : label}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
