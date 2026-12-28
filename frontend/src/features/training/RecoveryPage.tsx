import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatDuration } from '@coregrind/workout-core'
import { Link, useNavigate } from 'react-router-dom'
import { activityKey } from '../../api/activities'
import { PageBreadcrumb } from '../../components/PageBreadcrumb'
import { useSession } from '../account/SessionProvider'
import { Modal } from '../workouts/StudioShared'
import { useRecoverySessions } from './recoverySessions'
import { sessionRuntime } from './runtime'
import { withInactiveRecording } from './sessionLocks'
import { discardLocalSession, type LocalSessionRecord } from './storage'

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
      <PageBreadcrumb current="Recovery" />
      <header className="studio-heading studio-heading--page">
        <h1>Recovery</h1>
      </header>
      {query.isPending && <p role="status">Checking local recordings…</p>}
      {query.error && (
        <p className="studio-error" role="alert">{query.error.message}</p>
      )}
      {error && !discard && (
        <p className="studio-error" role="alert">{error}</p>
      )}
      {query.isSuccess && recoverable.length === 0 && (
        <section className="studio-panel">
          <h2>No sessions to recover</h2>
          <Link to="/">Return to Dashboard</Link>
        </section>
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
                <button
                  className="primary-button"
                  disabled={busy || loadedSessionId !== null}
                  onClick={() => {
                    void recover(record, 'recover')
                  }}
                >
                  Recover session
                </button>
                {!!record.snapshot.startedAtUtc && (
                  <button
                    className="secondary-button"
                    disabled={busy || loadedSessionId !== null}
                    onClick={() => {
                      void recover(record, 'partial')
                    }}
                  >
                    {record.snapshot.workout === null
                      ? 'Finish and save ride'
                      : 'Save as unfinished activity'}
                  </button>
                )}
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setDiscard(record)
                  }}
                >
                  Discard
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
      {discard && (
        <Modal
          title="Discard unfinished session?"
          onCancel={() => {
            if (!busy) setDiscard(null)
          }}
        >
          <p>This removes the local recording of “{discard.name}”.</p>
          {error && (
            <p className="studio-error" role="alert">
              {error}
            </p>
          )}
          <div className="studio-actions">
            <button disabled={busy} onClick={() => setDiscard(null)}>
              Cancel
            </button>
            <button
              className="primary-button"
              disabled={busy}
              onClick={() => {
                void discardRecording(discard)
              }}
            >
              Discard recording
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
