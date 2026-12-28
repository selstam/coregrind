import { useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isFinalSession } from '@coregrind/workout-core'
import { activityKey } from '../../api/activities'
import { sessionRuntime } from './runtime'
import { listLocalSessions, type LocalSessionRecord } from './storage'

const unfinishedSessions = (records: LocalSessionRecord[]) =>
  records.filter((record) => !isFinalSession(record.snapshot.status))

export function useRecoverySessions(ownerId: string) {
  const query = useQuery({
    queryKey: [...activityKey, ownerId, 'local'],
    queryFn: () => listLocalSessions(ownerId),
    select: unfinishedSessions,
    staleTime: 0,
    networkMode: 'always',
  })
  const loadedSessionId = useSyncExternalStore(
    sessionRuntime.subscribe,
    () => {
      const { record } = sessionRuntime.getSnapshot()
      return record?.ownerId === ownerId ? record.id : null
    },
  )
  const recoverable = query.data?.filter(({ id }) => id !== loadedSessionId) ?? []
  return { query, recoverable, loadedSessionId }
}
