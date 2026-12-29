import { communityReturn } from './communityReturn'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Navigate, useLocation } from 'react-router-dom'
import { fetchSession, type Session } from '../../api/account'
import { themeStore } from '../../app/theme/bootstrap'
import { activitySync } from '../training/activitySync'
import { deviceManager } from '../devices/deviceManager'
import { trackLastActive } from './lastActive'
import { Button } from '../../components/Button'

const sessionKey = ['session'] as const
type SessionNotice = 'password-changed' | 'email-changed'
type SessionState = {
  session: Session | null | undefined
  loading: boolean
  error: Error | null
  notice: SessionNotice | undefined
  retry: () => void
  update: (
    session: Session | null,
    notice?: SessionNotice,
  ) => Promise<void>
}
const SessionContext = createContext<SessionState | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<SessionNotice>()
  const client = useQueryClient()
  const sessionChanges = useRef<BroadcastChannel | null>(null)
  const query = useQuery({
    queryKey: sessionKey,
    queryFn: fetchSession,
    retry: false,
    staleTime: 0,
  })
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('coregrind:session-changed')
    sessionChanges.current = channel
    channel.onmessage = ({ data }) => {
      if (data === 'signed-out')
        window.dispatchEvent(new Event('coregrind:account-ended'))
      void client.invalidateQueries({ queryKey: sessionKey })
    }
    return () => {
      sessionChanges.current = null
      channel.close()
    }
  }, [client])
  const activeOwner = query.error ? null : query.data?.id
  useEffect(() => {
    if (activeOwner) return trackLastActive(activeOwner)
  }, [activeOwner])
  useEffect(() => {
    activitySync.setOwner(query.data?.id ?? null)
    return () => activitySync.setOwner(null)
  }, [query.data?.id])
  useEffect(() => {
    if (query.data !== undefined)
      deviceManager.setAuthenticatedOwner(query.data?.id ?? null)
  }, [query.data])
  useEffect(() => {
    if (query.data?.id)
      window.dispatchEvent(
        new CustomEvent('coregrind:account-started', {
          detail: { ownerId: query.data.id },
        }),
      )
  }, [query.data?.id])
  const update = async (
    session: Session | null,
    notice?: SessionNotice,
  ) => {
    const previous = client.getQueryData<Session | null>(sessionKey)
    if (!session || (previous && previous.id !== session.id))
      window.dispatchEvent(new Event('coregrind:account-ended'))
    await client.cancelQueries({ queryKey: sessionKey })
    setNotice(notice)
    client.setQueryData(sessionKey, session)
    sessionChanges.current?.postMessage(session ? 'signed-in' : 'signed-out')
    if (session)
      window.dispatchEvent(
        new CustomEvent('coregrind:account-started', {
          detail: { ownerId: session.id },
        }),
      )
    themeStore.reset()
  }
  return (
    <SessionContext.Provider
      value={{
        session: query.data,
        loading: query.isPending,
        error: query.error,
        notice,
        retry: () => {
          void query.refetch()
        },
        update,
      }}
    >
      {children}
    </SessionContext.Provider>
  )
}

export function useSession() {
  const context = useContext(SessionContext)
  if (!context) throw new Error('SessionProvider is missing')
  return context
}

// Every account gets its own query cache, destroyed on logout or identity change.
function AccountWorkspace({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
      }),
  )
  useEffect(() => {
    themeStore.reset()
    return () => {
      client.clear()
      themeStore.reset()
    }
  }, [client])
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

export function RequireSession({ children }: { children: ReactNode }) {
  const location = useLocation()
  const { session, loading, error, retry, notice } = useSession()
  if (loading || error)
    return (
      <main className="account-shell">
        <section className="account-card" aria-labelledby="session-heading">
          <p className="eyebrow">COREGRIND ACCOUNT</p>
          <h1 id="session-heading">
            {loading ? 'Checking your session…' : 'Cannot verify your session'}
          </h1>
          <p role="status">
            {error?.message ?? 'Checking your account with the server.'}
          </p>
          {error && (
            <Button variant="primary" onClick={retry}>
              Try again
            </Button>
          )}
        </section>
      </main>
    )
  if (!session)
    return (
      <Navigate
        to="/login"
        replace
        state={{
          passwordChanged: notice === 'password-changed',
          emailChanged: notice === 'email-changed',
          communityPath: communityReturn(location.pathname, location.search),
        }}
      />
    )
  return <AccountWorkspace key={session.id}>{children}</AccountWorkspace>
}
