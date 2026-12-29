import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { limits } from '@coregrind/workout-core'
import { readWorkoutFile } from '../../adapters/zwo'
import {
  beginLibraryBatchImport,
  checkImportFile,
  LibraryError,
  libraryKey,
  suggestName,
} from '../../api/library'
import { AccountError } from '../../api/account'
import { useSession } from '../account/SessionProvider'
import { LibraryBrowseHeader, LibraryPagination } from './LibraryBrowseLayout'
import { Button } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'

interface Result {
  file: string
  status: 'imported' | 'warning' | 'skipped' | 'failed'
  message: string
}
const resultsPageSize = 50
const batchLimits = `${limits.batchFiles.toLocaleString()} files and ${limits.batchBytes / (1024 * 1024)} MiB per batch`
const resultLabels: Record<Result['status'], string> = {
  imported: 'Imported',
  warning: 'Imported with warnings',
  skipped: 'Skipped duplicate',
  failed: 'Failed',
}

export function ImportPage() {
  const { session } = useSession(),
    owner = session!.id,
    navigate = useNavigate(),
    client = useQueryClient()
  const [results, setResults] = useState<Result[]>([]),
    [progress, setProgress] = useState<{
      completed: number
      total: number
    } | null>(null),
    [stopping, setStopping] = useState(false),
    [remaining, setRemaining] = useState(0),
    [resultFilter, setResultFilter] = useState<Result['status'] | ''>(''),
    [resultOffset, setResultOffset] = useState(0),
    [error, setError] = useState(''),
    [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const importing = useRef(false)
  const alive = useRef(true)
  const stop = useRef(false)
  const filteredResults = resultFilter
    ? results.filter((result) => result.status === resultFilter)
    : results
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const filesChosen = async (files: File[]) => {
    if (importing.current || !files.length) return
    setError('')
    setResults([])
    setRemaining(0)
    setResultFilter('')
    setResultOffset(0)
    if (
      files.length > limits.batchFiles ||
      files.reduce((total, file) => total + file.size, 0) > limits.batchBytes
    ) {
      setError(`Choose at most ${batchLimits}.`)
      return
    }
    importing.current = true
    stop.current = false
    setStopping(false)
    setProgress({ completed: 0, total: files.length })
    const shouldStop = () => stop.current || !alive.current
    const finished: Result[] = []
    let submit: Awaited<ReturnType<typeof beginLibraryBatchImport>> | undefined
    let lastProgressUpdate = performance.now()
    for (const file of files) {
      if (shouldStop()) break
      try {
        const { document, warnings, importFileHash } =
          await readWorkoutFile(file)
        if (shouldStop()) break
        if (files.length === 1) {
          await checkImportFile(importFileHash)
          if (shouldStop()) break
          const originalName = document.name
          document.name = await suggestName(
            document.documentType,
            document.name,
          )
          if (!shouldStop())
            navigate(
              document.documentType === 'block'
                ? '/library/blocks/new'
                : '/library/new',
              {
                state: {
                  document,
                  importReport: {
                    file: file.name,
                    warnings,
                    importFileHash,
                    renamedFrom:
                      originalName !== document.name ? originalName : undefined,
                  },
                },
              },
            )
          break
        }
        submit ??= await beginLibraryBatchImport(owner)
        if (shouldStop()) break
        const saved = await submit(document, importFileHash)
        const renamed = saved.name !== document.name
        finished.push({
          file: file.name,
          status: warnings.length ? 'warning' : 'imported',
          message: `${renamed ? 'Renamed and imported' : 'Imported'} as “${saved.name}”.${warnings.length ? '\n' + warnings.map((w) => `${w.path}: ${w.message}`).join('\n') : ''}`,
        })
      } catch (e) {
        finished.push({
          file: file.name,
          status:
            e instanceof LibraryError && e.code === 'duplicateImport'
              ? 'skipped'
              : 'failed',
          message: (e as Error).message,
        })
        if (
          e instanceof AccountError &&
          (e.status === 0 || e.status === 401 || e.status >= 500)
        )
          break
      }
      const now = performance.now()
      if (alive.current && now - lastProgressUpdate >= 200) {
        setProgress({ completed: finished.length, total: files.length })
        lastProgressUpdate = now
      }
    }
    if (files.length > 1 && finished.length)
      void client.invalidateQueries({ queryKey: libraryKey })
    importing.current = false
    if (alive.current) {
      setRemaining(files.length > 1 ? files.length - finished.length : 0)
      setResults(finished)
      setProgress(null)
    }
  }
  return (
    <div className="workout-browse">
      <LibraryBrowseHeader title="Import workouts" />
      <section aria-labelledby="workout-import-files">
        <div
          className="workout-import-dropzone"
          data-dragging={dragging}
          onDragEnter={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            dragDepth.current++
            if (!importing.current) setDragging(true)
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            event.dataTransfer.dropEffect = importing.current ? 'none' : 'copy'
          }}
          onDragLeave={() => {
            dragDepth.current = Math.max(0, dragDepth.current - 1)
            if (!dragDepth.current) setDragging(false)
          }}
          onDrop={(event) => {
            const { files, types } = event.dataTransfer
            if (!files.length && !types.includes('Files')) return
            event.preventDefault()
            dragDepth.current = 0
            setDragging(false)
            void filesChosen(Array.from(files))
          }}
        >
          <h2 id="workout-import-files">
            {dragging
              ? 'Release to import files'
              : 'Drag and drop workout files here'}
          </h2>
          <p id="workout-import-formats">
            CoreGrind (.cgw, .json) and Zwift (.zwo)
          </p>
          <Button
            type="button"
            variant="primary"
            aria-describedby="workout-import-formats workout-import-guidance"
            disabled={!!progress}
            onClick={() => fileInput.current?.click()}
          >
            Choose files
          </Button>
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept=".cgw,.json,.zwo,application/json,application/xml,text/xml"
            disabled={!!progress}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [])
              e.target.value = ''
              void filesChosen(files)
            }}
          />
        </div>
        <p className="workout-import-guidance" id="workout-import-guidance">
          One file opens for review before saving. Multiple files import
          directly. Previously imported files are skipped.
        </p>
        <p className="studio-muted">Up to {batchLimits}, 256 KiB per file.</p>
      </section>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      {progress && (
        <section
          className="workout-import-progress workout-browse-list"
          aria-label="Import progress"
        >
          <div>
            <p id="workout-import-progress-label">
              {progress.completed} of {progress.total} files processed
            </p>
            <progress
              aria-labelledby="workout-import-progress-label"
              value={progress.completed}
              max={progress.total}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={stopping}
            onClick={() => {
              stop.current = true
              setStopping(true)
            }}
          >
            {stopping ? 'Stopping…' : 'Stop import'}
          </Button>
        </section>
      )}
      {!!(results.length || remaining) && (
        <section>
          <h2>Import results</h2>
          <p role="status">
            {results.filter((r) => r.status === 'imported').length} imported ·{' '}
            {results.filter((r) => r.status === 'warning').length} imported with
            warnings · {results.filter((r) => r.status === 'skipped').length}{' '}
            skipped · {results.filter((r) => r.status === 'failed').length}{' '}
            failed{remaining ? ` · ${remaining} not processed` : ''}
          </p>
          {remaining > 0 && (
            <p className="studio-muted">
              Select the files again to continue. Already saved imports will be
              skipped.
            </p>
          )}
          {results.length > resultsPageSize && (
            <label>
              Show results
              <select
                value={resultFilter}
                onChange={(e) => {
                  setResultFilter(e.target.value as typeof resultFilter)
                  setResultOffset(0)
                }}
              >
                <option value="">All results</option>
                <option value="imported">Imported</option>
                <option value="warning">Imported with warnings</option>
                <option value="skipped">Skipped duplicates</option>
                <option value="failed">Failed</option>
              </select>
            </label>
          )}
          {filteredResults.length > 0 && (
            <ul className="workout-browse-list workout-import-results">
              {filteredResults
                .slice(resultOffset, resultOffset + resultsPageSize)
                .map((result, index) => (
                  <li
                    className="workout-import-result"
                    key={resultOffset + index}
                  >
                    <h3>{result.file}</h3>
                    <strong
                      className={
                        result.status === 'failed'
                          ? 'studio-error'
                          : 'studio-muted'
                      }
                    >
                      {resultLabels[result.status]}
                    </strong>
                    <p className="studio-description">{result.message}</p>
                  </li>
                ))}
            </ul>
          )}
          {resultFilter && !filteredResults.length && (
            <StateMessage
              kind="empty"
              title="No files match"
              message="No file in this import had this result."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setResultFilter('')
                    setResultOffset(0)
                  }}
                >
                  Show all results
                </Button>
              }
            />
          )}
          <LibraryPagination
            label="Import result pages"
            offset={resultOffset}
            pageSize={resultsPageSize}
            total={filteredResults.length}
            onPage={setResultOffset}
          />
        </section>
      )}
    </div>
  )
}
