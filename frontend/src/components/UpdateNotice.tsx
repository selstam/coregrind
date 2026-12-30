import { useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isFinalSession } from '@coregrind/workout-core'
import { fetchLatestBuild } from '../api/latestBuild'
import { sessionRuntime } from '../features/training/runtime'
import { UpdateNoticeBar } from './UpdateNoticeBar'

// Also bounds how long a tab that was visible when the computer went to sleep shows an old
// build after waking, because the browser may not report that as a visibility change.
const checkIntervalMs = 60_000

const isSessionActive = () => {
  const { progress } = sessionRuntime.getSnapshot()
  return progress !== null && !isFinalSession(progress.status)
}

export function UpdateNotice() {
  const sessionActive = useSyncExternalStore(
    sessionRuntime.subscribe,
    isSessionActive,
  )
  const { data } = useQuery({
    queryKey: ['latest-build'],
    queryFn: fetchLatestBuild,
    // The development server has no build.json and replaces modules itself.
    enabled: import.meta.env.PROD && !sessionActive,
    staleTime: checkIntervalMs / 2,
    refetchInterval: checkIntervalMs,
    refetchOnWindowFocus: true,
    retry: false,
  })
  return (
    <UpdateNoticeBar
      latest={data}
      sessionActive={sessionActive}
      onReload={() => window.location.reload()}
    />
  )
}
