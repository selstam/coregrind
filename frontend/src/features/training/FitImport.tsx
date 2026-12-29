import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  activityKey,
  ActivityImportOverlapError,
  importActivityFit,
  type ImportOverlap,
} from '../../api/activities'
import { Button } from '../../components/Button'
import { Upload } from 'lucide-react'
import { Icon } from '../../components/Icon'

type ImportState =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'overlap'; file: File; message: string; overlaps: ImportOverlap[] }
  | { kind: 'done'; id: string; duplicate: boolean; withoutLoad: boolean }
  | { kind: 'error'; message: string }

/**
 * Imports a ride recorded by another device or app from its FIT file (ADR 0042).
 * The button and its feedback are returned separately so the button can sit in a page header.
 */
export function useFitImport(ownerId: string) {
  const client = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<ImportState>({ kind: 'idle' })

  async function run(file: File, confirmOverlap = false) {
    setState({ kind: 'working' })
    try {
      const result = await importActivityFit(ownerId, file, confirmOverlap)
      await client.invalidateQueries({ queryKey: activityKey })
      setState({
        kind: 'done',
        id: result.id,
        duplicate: result.duplicate,
        withoutLoad: result.trainingStressScore === null,
      })
    } catch (error) {
      if (error instanceof ActivityImportOverlapError)
        setState({
          kind: 'overlap',
          file,
          message: error.message,
          overlaps: error.overlaps,
        })
      else
        setState({
          kind: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'The FIT file could not be imported.',
        })
    }
  }

  const button = (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={state.kind === 'working'}
        onClick={() => input.current?.click()}
      >
        <Icon icon={Upload} />
        {state.kind === 'working' ? 'Importing…' : 'Import FIT file'}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".fit,application/vnd.ant.fit"
        aria-label="FIT activity file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void run(file)
        }}
      />
    </>
  )

  const feedback =
    state.kind === 'idle' || state.kind === 'working' ? null : (
      <div className="activity-import">
        {state.kind === 'done' && (
          <p role="status">
            {state.duplicate
              ? 'This file was already imported.'
              : 'Ride imported.'}{' '}
            {!state.duplicate &&
              state.withoutLoad &&
              'Training load needs continuous power and your FTP, so it is unavailable for this ride. '}
            <Link to={`/rides/${state.id}`}>View ride</Link>
          </p>
        )}
        {state.kind === 'overlap' && (
          <div className="studio-error activity-import__overlap" role="alert">
            <p>{state.message}</p>
            <ul>
              {state.overlaps.map((overlap) => (
                <li key={overlap.id}>
                  <Link to={`/rides/${overlap.id}`}>{overlap.name}</Link>
                </li>
              ))}
            </ul>
            <div className="button-row">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setState({ kind: 'idle' })}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void run(state.file, true)}
              >
                Import anyway
              </Button>
            </div>
          </div>
        )}
        {state.kind === 'error' && (
          <p className="studio-error" role="alert">
            {state.message}
          </p>
        )}
      </div>
    )

  return { button, feedback }
}
