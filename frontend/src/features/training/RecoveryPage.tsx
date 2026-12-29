import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatDuration } from '@coregrind/workout-core'
import { useNavigate } from 'react-router-dom'
import { activityKey } from '../../api/activities'
import { PageHeader } from '../../components/PageHeader'
import { StateMessage } from '../../components/StateMessage'
import { useSession } from '../account/SessionProvider'
import { Dialog } from '../../components/Dialog'
import { useRecoverySessions } from './recoverySessions'
import { sessionRuntime } from './runtime'
import { withInactiveRecording } from './sessionLocks'
import { discardLocalSession, type LocalSessionRecord } from './storage'
import { Button, ButtonLink } from '../../components/Button'

export function RecoveryPage() {
  const { session } = useSession()
  const ownerId = session!.id
  const { query, recoverable, loadedSessionId } = useRecoverySessions(ownerId)
  const navigate = useNavigate()
  const client = useQueryClient()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState<LocalSessionRecord | null>(null)

  const recover = async (
    record: LocalSessionRecord,
    action: 'recover' | 'partial',
  ) => {
    setBusy(true)
    setError('')
    try {
      await sessionRuntime.recover(record, ownerId)
      if (action === 'partial') {
        if (!record.snapshot.startedAtUtc)
          throw new Error(
            'This workout was never started. Recover it or discard the local recording.',
          )
        await sessionRuntime.command('end')
      }
      navigate('/training')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const discardRecording = async (record: LocalSessionRecord) => {
    setBusy(true)
    setError('')
    try {
      await withInactiveRecording(ownerId, record.id, () =>
        discardLocalSession(ownerId, record.id),
      )
      setDiscard(null)
      await client.invalidateQueries({
        queryKey: [...activityKey, ownerId, 'local'],
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="workout-studio">
      <PageHeader title="Recovery" />
      {query.isPending && (
        <StateMessage kind="loading" message="Checking for unfinished sessions…" />
      )}
      {query.error && (
        <StateMessage
          kind="error"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      )}
      {error && !discard && (
        <p className="studio-error" role="alert">{error}</p>
      )}
      {query.isSuccess && recoverable.length === 0 && (
        <StateMessage
          kind="empty"
          title="No sessions to recover"
          message="This browser has no unfinished sessions."
          action={
            <ButtonLink variant="secondary" to="/">
              Return to Dashboard
            </ButtonLink>
          }
        />
      )}
      {recoverable.length > 0 && (
        <section aria-labelledby="unfinished-sessions">
          <h2 id="unfinished-sessions">Unfinished sessions</h2>
          <p className="studio-muted">
            Unfinished sessions stay in this browser. Finished rides sync
            to your account when connected. Export important unsynced
            recordings before clearing browser storage.
          </p>
          {recoverable.map((record) => (
            <article className="studio-panel" key={record.id}>
              <h3>{record.name}</h3>
              <p>
                {formatDuration(record.snapshot.activeSeconds)} recorded ·{' '}
                {new Date(record.snapshot.updatedAtUtc).toLocaleString()}
              </p>
              <div className="studio-actions">
                <Button
                  variant="primary"
                  disabled={busy || loadedSessionId !== null}
                  onClick={() => {
                    void recover(record, 'recover')
                  }}
                >
                  Recover session
                </Button>
                {!!record.snapshot.startedAtUtc && (
                  <Button
                    variant="secondary"
                    disabled={busy || loadedSessionId !== null}
                    onClick={() => {
                      void recover(record, 'partial')
                    }}
                  >
                    {record.snapshot.workout === null
                      ? 'Finish and save ride'
                      : 'Save as unfinished activity'}
                  </Button>
                )}
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setDiscard(record)
                  }}
                >
                  Discard
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}
      {discard && (
        <Dialog
          title="Discard unfinished session?"
          size="small"
          onClose={() => {
            if (!busy) setDiscard(null)
          }}
        >
          <p>This removes the local recording of “{discard.name}”.</p>
          {error && (
            <p className="studio-error" role="alert">
              {error}
            </p>
          )}
          <div className="button-row">
            <Button variant="secondary" disabled={busy} onClick={() => setDiscard(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              confirm
              disabled={busy}
              onClick={() => {
                void discardRecording(discard)
              }}
            >
              Discard recording
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
