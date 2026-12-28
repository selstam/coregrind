import { useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../account/SessionProvider'
import { useProfile } from '../profile/ProfileProvider'
import { sessionRuntime } from './runtime'

function freeRideUnavailable() {
  const { busy, record } = sessionRuntime.getSnapshot()
  return busy || record !== null
}

export function useFreeRide() {
  const { session } = useSession()
  const { profile } = useProfile()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const unavailable = useSyncExternalStore(
    sessionRuntime.subscribe,
    freeRideUnavailable,
  )

  const prepare = async () => {
    if (!session) return
    setError('')
    const { ftpWatts, weightKg, timeZone, unitSystem, themeFamily, themeAppearance } =
      profile.values
    try {
      await sessionRuntime.prepare(
        { ownerId: session.id, workout: null, ftpWatts, weightKg, timeZone },
        {
          unitSystem,
          autoPause: profile.values.autoPause ?? undefined,
          showCheerAnimation: profile.values.showCheerAnimation ?? undefined,
          theme: { family: themeFamily, appearance: themeAppearance },
        },
      )
      navigate('/training')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return { prepare, unavailable, error }
}
