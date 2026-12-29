import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {

  useBlocker,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom'
import {
  blockSnapshot,
  changeHistory,
  cleanDocument,
  cloneDocument,
  definitionOf,
  duplicateStep,
  formatDuration,
  formatTargetValue,
  groupIntervals,
  hasContent,
  insertBlock,
  insertStep,
  makeIndependent,
  moveStep,
  nativeText,
  newDocument,
  newId,
  newInterval,
  removeStep,
  replaceStep,
  stepDuration,
  targetAt,
  ungroup,
  validateDocument,
  type Definition,
  type History,
  type Issue,
  type Step,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import {
  downloadNative,
  fetchLibrary,
  fetchLibraryItem,
  libraryKey,
  LibraryError,
  saveLibrary,
  suggestName,
  type LibraryItem,
} from '../../api/library'
import { calendarKey } from '../../api/calendar'
import { useProfile } from '../profile/ProfileProvider'
import { useSession } from '../account/SessionProvider'
import type { WorkoutDraft } from './drafts'
import { DraftSlot } from './draftSlot'
import { RecoverDraftDialog } from './RecoverDraftDialog'
import { EditorHeader, Issues } from './StudioShared'
import { Dialog } from '../../components/Dialog'
import { StepEditor } from './StepEditor'
import { MiniProfile, WorkoutProfile, WorkoutStats } from './WorkoutProfile'
import { workoutFocusLabels, type WorkoutFocus } from './workoutFocus'
import { Button } from '../../components/Button'
import { StateMessage } from '../../components/StateMessage'
import { ChevronDown, Plus, Redo2, Undo2 } from 'lucide-react'
import { ActionMenu } from '../../components/ActionMenu'
import { Icon } from '../../components/Icon'

export function WorkoutEditorPage({
  kind = 'workout',
}: {
  kind?: 'workout' | 'block'
}) {
  const { id } = useParams(),
    location = useLocation()
  const query = useQuery({
    queryKey: [...libraryKey, id],
    queryFn: () => fetchLibraryItem(id!),
    enabled: !!id,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
  if (id && (!query.data || query.error))
    return (
      <>
        <EditorHeader title="Edit workout" kind={kind} />
        {query.error ? (
          <StateMessage
            kind="error"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <StateMessage kind="loading" message="Loading workout…" />
        )}
      </>
    )
  const incoming = location.state as {
    document?: WorkoutDocument
    importReport?: ImportReport
    trainingFocus?: WorkoutFocus | null
  } | null
  return (
    <Editor
      key={id ?? location.key}
      item={id ? query.data : undefined}
      initial={
        id ? query.data!.document : (incoming?.document ?? newDocument(kind))
      }
      importReport={id ? undefined : incoming?.importReport}
      initialFocus={(id ? query.data?.trainingFocus : incoming?.trainingFocus) ?? null}
    />
  )
}

interface ImportReport {
  file: string
  warnings: Issue[]
  importFileHash?: string
  renamedFrom?: string
}

function Editor({
  item,
  initial,
  importReport,
  initialFocus,
}: {
  item?: LibraryItem
  initial: WorkoutDocument
  importReport?: ImportReport
  initialFocus: WorkoutFocus | null
}) {
  const { session } = useSession(),
    { profile } = useProfile(),
    navigate = useNavigate(),
    client = useQueryClient()
  const owner = session!.id,
    draftKey = item?.id ?? `new-${initial.documentType}`
  const draftSlot = useMemo(() => new DraftSlot(owner, draftKey), [owner, draftKey])
  const [importFileHash, setImportFileHash] = useState(
    importReport?.importFileHash,
  )
  const [history, setHistory] = useState<History>({
      past: [],
      present: structuredClone(initial),
      future: [],
    }),
    doc = history.present
  const [baseline, setBaseline] = useState(
      item ? JSON.stringify(item.document) : '',
    ),
    [revision, setRevision] = useState(item?.revision ?? 0)
  const [trainingFocus, setTrainingFocus] = useState(initialFocus)
  const [baselineFocus, setBaselineFocus] = useState(item?.trainingFocus ?? null)
  const [recordId, setRecordId] = useState(item?.id ?? null),
    [selected, setSelected] = useState<string>(),
    [selection, setSelection] = useState<string[] | null>(null)
  const [editing, setEditing] = useState<{
    initial: Step
    definition?: Definition
    adding: boolean
  } | null>(null)
  const [picking, setPicking] = useState(false),
    [savedBlocks, setSavedBlocks] = useState(false)
  const [insertionDefinition, setInsertionDefinition] = useState<string>()
  const [ready, setReady] = useState(false),
    [recovery, setRecovery] = useState<WorkoutDraft | null>(null),
    [storageError, setStorageError] = useState('')
  const [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [showIssues, setShowIssues] = useState(false),
    [saving, setSaving] = useState(false)
  const [nameDialog, setNameDialog] = useState<{
    mode: 'copy' | 'block'
    name: string
    document: WorkoutDocument
  } | null>(null)
  const [ftpText, setFtpText] = useState(
    profile.values.ftpWatts?.toString() ?? '',
  )
  const ftp =
    ftpText.trim() &&
    Number.isFinite(Number(ftpText)) &&
    Number(ftpText) > 0 &&
    Number(ftpText) <= 1000000
      ? Number(ftpText)
      : null
  const bypass = useRef(false),
    checkpoint = useRef<ReturnType<typeof setTimeout> | null>(null),
    alive = useRef(true),
    busy = useRef(false)
  const dirty =
    (JSON.stringify(doc) !== baseline && (recordId !== null || hasContent(doc))) ||
    trainingFocus !== baselineFocus
  const issues = validateDocument(doc)
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !bypass.current &&
      dirty &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search ||
        currentLocation.key !== nextLocation.key),
  )
  const blocks = useQuery({
    queryKey: [...libraryKey, 'picker'],
    queryFn: () => fetchLibrary('block'),
    enabled: savedBlocks,
    retry: false,
  })
  const [blockPage, setBlockPage] = useState(0)
  const moreBlocks = useQuery({
    queryKey: [...libraryKey, 'picker', blockPage],
    queryFn: () => fetchLibrary('block', '', false, blockPage),
    enabled: savedBlocks && blockPage > 0,
    retry: false,
  })
  const blockQuery = blockPage > 0 ? moreBlocks : blocks

  useEffect(() => {
    alive.current = true
    let active = true
    void draftSlot
      .find(
        (draft) =>
          JSON.stringify(draft.document) !== JSON.stringify(initial) ||
          (draft.trainingFocus !== undefined && draft.trainingFocus !== initialFocus) ||
          draft.baseRevision !== (item?.revision ?? 0) ||
          draft.importFileHash !== importReport?.importFileHash,
      )
      .then((draft) => {
        if (!active) return
        if (draft) setRecovery(draft)
        setReady(true)
      })
      .catch((e) => {
        if (active) {
          setStorageError((e as Error).message)
          setReady(true)
        }
      })
    return () => {
      active = false
      alive.current = false
      if (checkpoint.current) clearTimeout(checkpoint.current)
    }
  }, [draftSlot])
  useEffect(() => {
    if (!ready || recovery || !dirty || saving) return
    checkpoint.current = setTimeout(() => {
      void draftSlot.store(doc, revision, importFileHash, trainingFocus)
        .then(() => {
          if (alive.current) setStorageError('')
        })
        .catch((e) => {
          if (alive.current) setStorageError((e as Error).message)
        })
    }, 500)
    return () => {
      if (checkpoint.current) clearTimeout(checkpoint.current)
    }
  }, [
    ready,
    recovery,
    dirty,
    saving,
    draftSlot,
    doc,
    revision,
    importFileHash,
    trainingFocus,
  ])
  useEffect(() => {
    if (!dirty) return
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [dirty])
  const change = (next: WorkoutDocument) => {
    // Saving an interval without changing it is not an edit.
    if (JSON.stringify(next) !== JSON.stringify(doc)) draftSlot.edited()
    setHistory((h) => changeHistory(h, next))
    setNotice('')
    setError('')
  }
  const command = (action: () => WorkoutDocument) => {
    try {
      change(action())
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const undo = () =>
    setHistory((h) =>
      !h.past.length
        ? h
        : {
            past: h.past.slice(0, -1),
            present: h.past.at(-1)!,
            future: [h.present, ...h.future],
          },
    )
  const redo = () =>
    setHistory((h) =>
      !h.future.length
        ? h
        : {
            past: [...h.past, h.present],
            present: h.future[0],
            future: h.future.slice(1),
          },
    )
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select'))
      )
        return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
      if (e.key === 'Escape' && selection) {
        e.preventDefault()
        setSelection(null)
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [selection])
  const commit = (step: Step, definition?: Definition) => {
    let next: WorkoutDocument
    if (editing?.adding) {
      if (
        insertionDefinition ||
        (doc.documentType === 'block' &&
          !doc.blockDefinitions.some((b) =>
            b.intervals.some((i) => i.id === selected),
          ))
      ) {
        next = {
          ...doc,
          blockDefinitions: doc.blockDefinitions.map((b, index) =>
            b.id === insertionDefinition ||
            (!insertionDefinition && index === 0)
              ? { ...b, intervals: [...b.intervals, step] }
              : b,
          ),
        }
      } else next = insertStep(doc, step, selected)
    } else next = replaceStep(doc, step)
    if (definition)
      next = {
        ...next,
        ...(doc.documentType === 'block' ? { name: definition.name } : {}),
        blockDefinitions: next.blockDefinitions.map((b) =>
          b.id === definition.id ? definition : b,
        ),
      }
    change(next)
    setSelected(step.id)
    setEditing(null)
  }
  const persist = async (copy?: {
    document: WorkoutDocument
    name: string
  }) => {
    if (busy.current) return null
    const candidate = cleanDocument(
        copy ? { ...copy.document, name: copy.name } : doc,
      ),
      problems = validateDocument(candidate)
    if (problems.some((i) => i.severity === 'error')) {
      setShowIssues(true)
      setError(
        problems
          .filter((i) => i.severity === 'error')
          .slice(0, 3)
          .map((i) => `${i.path}: ${i.message}`)
          .join(' · '),
      )
      return null
    }
    busy.current = true
    setSaving(true)
    setError('')
    if (checkpoint.current) clearTimeout(checkpoint.current)
    try {
      const saved = await saveLibrary(
        candidate,
        copy ? null : recordId,
        copy ? 0 : revision,
        owner,
        false,
        !recordId && (!copy || nameDialog?.mode === 'copy')
          ? importFileHash
          : undefined,
        candidate.documentType === 'workout' ? { trainingFocus } : undefined,
      )
      if (!alive.current) return null
      await client.invalidateQueries({ queryKey: libraryKey })
      if (candidate.documentType === 'workout')
        void client.invalidateQueries({ queryKey: calendarKey(owner) })
      if (
        !copy ||
        (copy.document.documentType === doc.documentType &&
          nameDialog?.mode === 'copy')
      ) {
        setRecordId(saved.id)
        setRevision(saved.revision)
        setImportFileHash(undefined)
        setBaseline(JSON.stringify(saved.document))
        setTrainingFocus(saved.trainingFocus ?? null)
        setBaselineFocus(saved.trainingFocus ?? null)
        setHistory((h) =>
          copy
            ? { past: [], present: saved.document, future: [] }
            : { ...h, present: saved.document },
        )
        try {
          await draftSlot.clear()
        } catch (e) {
          setStorageError(`Saved on the server. ${(e as Error).message}`)
        }
      }
      setNotice(`Saved “${saved.name}”.`)
      return saved
    } catch (e) {
      setError((e as Error).message)
      if (e instanceof LibraryError && e.issues.length) setShowIssues(true)
      return null
    } finally {
      busy.current = false
      if (alive.current) setSaving(false)
    }
  }
  const save = async (close = false) => {
    const saved = await persist()
    if (!saved) return false
    if (blocker.state === 'blocked') {
      bypass.current = true
      blocker.proceed()
    } else if (close) {
      bypass.current = true
      navigate(`/library/${saved.id}`)
    } else if (!recordId) {
      bypass.current = true
      navigate(`/library/${saved.id}/edit`, { replace: true })
    }
    return true
  }
  const saveAs = async () => {
    if (issues.some((i) => i.severity === 'error')) {
      setShowIssues(true)
      return
    }
    try {
      const name = await suggestName(doc.documentType, doc.name, 'copy')
      if (alive.current)
        setNameDialog({ mode: 'copy', name, document: cloneDocument(doc) })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const saveBlock = async (id: string) => {
    try {
      const snapshot = blockSnapshot(doc, id),
        name = await suggestName('block', snapshot.name)
      if (alive.current)
        setNameDialog({ mode: 'block', name, document: snapshot })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const flushAndLeave = async (discard: boolean) => {
    if (busy.current) return
    try {
      if (checkpoint.current) clearTimeout(checkpoint.current)
      if (discard) await draftSlot.clear()
      else await draftSlot.store(doc, revision, importFileHash, trainingFocus)
      bypass.current = true
      if (blocker.state === 'blocked') blocker.proceed()
    } catch (e) {
      setStorageError((e as Error).message)
    }
  }
  const addBlock = () => {
    const definition: Definition = {
        id: newId(),
        name: 'New block',
        intervals: [],
      },
      step: Step = {
        id: newId(),
        type: 'block',
        blockRef: definition.id,
        repeatCount: 1,
      }
    change(
      insertStep(
        { ...doc, blockDefinitions: [...doc.blockDefinitions, definition] },
        step,
        doc.sequence.find(
          (s) =>
            s.id === selected ||
            definitionOf(doc, s)?.intervals.some((i) => i.id === selected),
        )?.id,
      ),
    )
    setSelected(step.id)
    setPicking(false)
  }
  const title = recordId
    ? `Edit ${doc.documentType}`
    : `Create ${doc.documentType}`
  return (
    <>
      <EditorHeader title={title} kind={doc.documentType} />
      {importReport && (
        <section className="studio-panel" aria-label="Import review">
          <h2>Review imported {doc.documentType}</h2>
          <p>
            Opened “{importReport.file}”. Review it before saving it to your
            library.
          </p>
          {importReport.renamedFrom && (
            <p>
              Import name adjusted from “{importReport.renamedFrom}” to “
              {initial.name}”. You can edit it before saving.
            </p>
          )}
          {!!importReport.warnings.length && (
            <>
              <h3>Import warnings</h3>
              <ul>
                {importReport.warnings.map((warning, index) => (
                  <li key={index}>
                    {warning.path}: {warning.message}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      {!ready && <p role="status">Checking for a recoverable draft…</p>}
      {storageError && (
        <p role="alert" className="studio-error">
          {storageError}
        </p>
      )}
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="studio-notice">
          {notice}
        </p>
      )}
      <fieldset
        className="studio-editor-body"
        disabled={saving || !ready || !!recovery}
      >
        <div className="studio-heading studio-editor-toolbar">
          <div className="studio-actions">
            <Button
              variant="secondary"
              onClick={undo}
              disabled={!history.past.length}
              aria-label="Undo last edit"
            >
              <Icon icon={Undo2} />
              Undo
            </Button>
            <Button
              variant="secondary"
              onClick={redo}
              disabled={!history.future.length}
              aria-label="Redo last edit"
            >
              <Icon icon={Redo2} />
              Redo
            </Button>
            <span className="studio-muted">
              {dirty ? 'Unsaved changes' : recordId ? 'Saved' : 'New draft'}
            </span>
          </div>
          <div className="studio-actions">
            <Button
              variant="secondary"
              onClick={() => {
                try {
                  downloadNative(doc, nativeText(doc))
                } catch (e) {
                  setError((e as Error).message)
                }
              }}
            >
              Export native
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                void saveAs()
              }}
            >
              Save as
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                void save()
              }}
            >
              {saving ? 'Saving…' : `Save ${doc.documentType}`}
            </Button>
          </div>
        </div>
        <div className={doc.documentType === 'workout'
          ? 'studio-title-inputs studio-title-inputs--workout' : 'studio-title-inputs'}>
          <label>
            {doc.documentType === 'block' ? 'Block' : 'Workout'} name
            <input
              value={doc.name}
              maxLength={160}
              placeholder="Name your workout"
              onChange={(e) =>
                change({
                  ...doc,
                  name: e.target.value,
                  ...(doc.documentType === 'block'
                    ? {
                        blockDefinitions: doc.blockDefinitions.map((b) => ({
                          ...b,
                          name: e.target.value,
                        })),
                      }
                    : {}),
                })
              }
            />
          </label>
          <label>
            Preview FTP (W)
            <input
              inputMode="decimal"
              value={ftpText}
              placeholder="Unknown"
              onChange={(e) => setFtpText(e.target.value)}
            />
            <small>Temporary · does not change your profile</small>
          </label>
          {doc.documentType === 'workout' && (
            <label>
              Training focus
              <select value={trainingFocus ?? ''} onChange={(event) => {
                draftSlot.edited()
                setTrainingFocus((event.target.value || null) as WorkoutFocus | null)
                setNotice('')
                setError('')
              }}>
                <option value="">No focus</option>
                {Object.entries(workoutFocusLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <details className="studio-description">
          <summary>
            Description
            <Icon icon={ChevronDown} className="expand-icon" />
          </summary>
          <label>
            Description
            <textarea
              value={doc.description ?? ''}
              maxLength={8000}
              onChange={(e) => change({ ...doc, description: e.target.value })}
            />
          </label>
        </details>
        <WorkoutStats document={doc} ftp={ftp} />
        <WorkoutProfile
          document={doc}
          ftp={ftp}
          selectedId={selected}
          onSelect={setSelected}
        />
        <div className="studio-heading">
          <h2>Intervals</h2>
          <div className="studio-actions">
            {doc.documentType === 'workout' && (
              <Button
                variant="secondary"
                onClick={() => setSelection(selection ? null : [])}
              >
                {selection ? 'Cancel selection' : 'Select'}
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setInsertionDefinition(undefined)
                setPicking(true)
              }}
            >
              <Icon icon={Plus} />
              Add interval
            </Button>
          </div>
        </div>
        {!hasContent(doc) && (
          <p className="studio-empty">
            Start with an interval
            {doc.documentType === 'workout' ? ' or a saved block' : ''}. Nothing
            is saved until you choose Save.
          </p>
        )}
        <div className="interval-list">
          {doc.sequence.map((s) => (
            <StepRow
              key={s.id}
              document={doc}
              step={s}
              selected={selected}
              selection={selection}
              ftp={ftp}
              onSelect={setSelected}
              onToggle={(id) =>
                setSelection((values) =>
                  values?.includes(id)
                    ? values.filter((v) => v !== id)
                    : [...(values ?? []), id],
                )
              }
              onEdit={(step) => {
                setInsertionDefinition(undefined)
                setEditing({
                  initial: structuredClone(step),
                  definition:
                    step.type === 'block'
                      ? structuredClone(definitionOf(doc, step))
                      : undefined,
                  adding: false,
                })
              }}
              onChange={command}
              onAddChild={(id) => {
                setSelected(id)
                setInsertionDefinition(
                  doc.sequence.find((s) => s.id === id && s.type === 'block')
                    ?.blockRef,
                )
                setPicking(true)
              }}
              onSaveBlock={(id) => {
                void saveBlock(id)
              }}
            />
          ))}
        </div>
        {selection && (
          <div className="studio-selection-bar">
            <span>{selection.length} selected</span>
            <Button variant="secondary" onClick={() => setSelection(null)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                try {
                  const next = groupIntervals(doc, selection)
                  change(next)
                  setSelection(null)
                  setSelected(
                    next.sequence.find(
                      (s) =>
                        s.type === 'block' &&
                        !doc.sequence.some((old) => old.id === s.id),
                    )?.id,
                  )
                } catch (e) {
                  setError((e as Error).message)
                }
              }}
            >
              Create block
            </Button>
          </div>
        )}
        <Button
          variant="secondary"
          onClick={() => setShowIssues((v) => !v)}
        >
          {showIssues ? 'Hide' : 'Review'} validation (
          {issues.filter((i) => i.severity === 'error').length} errors,{' '}
          {issues.filter((i) => i.severity === 'warning').length} warnings)
        </Button>
        {showIssues && <Issues issues={issues} />}
      </fieldset>
      {editing && (
        <StepEditor
          key={editing.initial.id}
          document={doc}
          initial={editing.initial}
          definition={editing.definition}
          adding={editing.adding}
          ftp={ftp}
          onCommit={commit}
          onCancel={() => setEditing(null)}
        />
      )}
      {picking && (
        <Dialog title="Add to workout" size="medium" onClose={() => setPicking(false)}>
          <div className="workout-studio">
            <div className="studio-presets">
              {[
                'Steady',
                'Ramp',
                'Free ride',
                'Warm-up',
                'Recovery',
                'Cool-down',
                'Sprint',
              ].map((name) => (
                <button
                  key={name}
                  onClick={() => {
                    setPicking(false)
                    setEditing({ initial: newInterval(name), adding: true })
                  }}
                >
                  <strong>{name}</strong>
                  <span>{formatDuration(newInterval(name).durationSeconds)}</span>
                </button>
              ))}
            </div>
            {doc.documentType === 'workout' && (
              <div className="studio-modal-stack">
                <Button variant="secondary" onClick={addBlock}>
                  <Icon icon={Plus} />
                  Create empty block
                </Button>
                {doc.blockDefinitions.map((b) => (
                  <Button
                    key={b.id}
                    variant="secondary"
                    onClick={() => {
                      change(
                        insertStep(
                          doc,
                          {
                            id: newId(),
                            type: 'block',
                            blockRef: b.id,
                            repeatCount: 1,
                          },
                          doc.sequence.find(
                            (s) =>
                              s.id === selected ||
                              definitionOf(doc, s)?.intervals.some(
                                (i) => i.id === selected,
                              ),
                          )?.id,
                        ),
                      )
                      setPicking(false)
                    }}
                  >
                    Insert linked {b.name}
                  </Button>
                ))}
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSavedBlocks(true)
                    setPicking(false)
                  }}
                >
                  Insert from block library
                </Button>
              </div>
            )}
          </div>
        </Dialog>
      )}
      {savedBlocks && (
        <Dialog
          title="Insert saved block"
          size="medium"
          onClose={() => setSavedBlocks(false)}
        >
          <div className="workout-studio">
            {blockQuery.error ? (
              <StateMessage
                kind="error"
                inset
                error={blockQuery.error}
                onRetry={() => void blockQuery.refetch()}
              />
            ) : !blockQuery.data ? (
              <StateMessage kind="loading" inset message="Loading saved blocks…" />
            ) : (
              <>
                <p className="studio-muted">
                  Inserted blocks are independent snapshots. Later library changes
                  will not change this workout.
                </p>
                {blockQuery.data.items.map((b) => (
                  <button
                    className="studio-block-choice"
                    key={b.id}
                    onClick={() => {
                      change(
                        insertBlock(
                          doc,
                          b.document,
                          doc.sequence.find(
                            (s) =>
                              s.id === selected ||
                              definitionOf(doc, s)?.intervals.some(
                                (i) => i.id === selected,
                              ),
                          )?.id,
                        ),
                      )
                      setSavedBlocks(false)
                    }}
                  >
                    <MiniProfile document={b.document} ftp={ftp} />
                    <span>{b.name}</span>
                  </button>
                ))}
                {blockQuery.data.total === 0 && (
                  <StateMessage
                    kind="empty"
                    inset
                    headingLevel={3}
                    title="No saved blocks yet"
                    message="Blocks you save in the block library appear here."
                  />
                )}
                {(blockPage > 0 || blockQuery.data.total > 20) && (
                  <div className="studio-actions">
                    <Button
                      variant="secondary"
                      disabled={blockPage === 0}
                      onClick={() => setBlockPage((v) => Math.max(0, v - 20))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={blockPage + 20 >= blockQuery.data.total}
                      onClick={() => setBlockPage((v) => v + 20)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
      {recovery && (
        <RecoverDraftDialog
          updatedAtUtc={recovery.updatedAtUtc}
          serverChanged={!!item && recovery.baseRevision !== item.revision}
          onClose={() => setRecovery(null)}
          onDiscard={() => {
            void draftSlot
              .discard()
              .then(() => setRecovery(null))
              .catch((e) => setStorageError((e as Error).message))
          }}
          onRecover={() => {
            draftSlot.recovered()
            setHistory({ past: [], present: recovery.document, future: [] })
            setRevision(recovery.baseRevision)
            setTrainingFocus(recovery.trainingFocus === undefined ? initialFocus : recovery.trainingFocus)
            setImportFileHash(recordId ? undefined : recovery.importFileHash)
            setRecovery(null)
          }}
        />
      )}
      {nameDialog && (
        <Dialog
          title={
            nameDialog.mode === 'copy' ? 'Save as' : 'Save to block library'
          }
          size="medium"
          onClose={() => {
            if (!saving) setNameDialog(null)
          }}
        >
          <form
            className="dialog-form"
            onSubmit={(e) => {
              e.preventDefault()
              void persist({
                document: nameDialog.document,
                name: nameDialog.name,
              }).then((saved) => {
                if (!saved) return
                if (nameDialog.mode === 'copy') {
                  bypass.current = true
                  navigate(`/library/${saved.id}`)
                } else setNameDialog(null)
              })
            }}
          >
            <label>
              Name
              <input
                value={nameDialog.name}
                maxLength={160}
                disabled={saving}
                onChange={(e) =>
                  setNameDialog((v) => v && { ...v, name: e.target.value })
                }
              />
            </label>
            {error && (
              <p className="studio-error" role="alert">
                {error}
              </p>
            )}
            <div className="button-row">
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={() => setNameDialog(null)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                type="submit"
              >
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
      {blocker.state === 'blocked' && (
        <Dialog
          title="Unsaved workout changes"
          size="small"
          onClose={() => {
            if (!saving) blocker.reset()
          }}
        >
          <p>
            {draftSlot.keepsEarlierDraft
              ? 'Choose what to do with this workout before leaving. Your earlier draft is kept.'
              : 'Choose what to do with your edits before leaving.'}
          </p>
          {(error || storageError) && (
            <p role="alert" className="studio-error">
              {error || storageError}
            </p>
          )}
          <div className="studio-modal-stack">
            <Button
              variant="primary"
              disabled={saving}
              onClick={() => {
                void save(true)
              }}
            >
              Save and close
            </Button>
            {!draftSlot.keepsEarlierDraft && (
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => {
                  void flushAndLeave(false)
                }}
              >
                Keep draft and close
              </Button>
            )}
            <Button
              variant="danger"
              disabled={saving}
              onClick={() => {
                void flushAndLeave(true)
              }}
            >
              Discard changes
            </Button>
            <Button variant="secondary" disabled={saving} onClick={() => blocker.reset()}>
              Continue editing
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

function StepRow({
  document,
  step: s,
  selected,
  selection,
  ftp,
  onSelect,
  onToggle,
  onEdit,
  onChange,
  onAddChild,
  onSaveBlock,
  child = false,
}: {
  document: WorkoutDocument
  step: Step
  selected?: string
  selection: string[] | null
  ftp: number | null
  onSelect: (id: string) => void
  onToggle: (id: string) => void
  onEdit: (step: Step) => void
  onChange: (action: () => WorkoutDocument) => void
  onAddChild: (id: string) => void
  onSaveBlock: (id: string) => void
  child?: boolean
}) {
  const definition = s.type === 'block' ? definitionOf(document, s) : undefined
  const [expanded, setExpanded] = useState(
    document.documentType === 'block' ||
      (definition?.intervals.length ?? 1) === 0,
  )
  const name = definition?.name ?? s.name ?? 'Untitled',
    power = s.power
  const value = (v: number | undefined) => formatTargetValue(v, power?.unit)
  const powerText = !power
    ? ''
    : power.target !== undefined
      ? value(power.target)
      : power.minimum !== undefined
        ? `${value(power.minimum)}–${value(power.maximum)}`
        : `${value(power.start)} → ${value(power.end)}`
  const linked =
    definition &&
    document.sequence.filter(
      (i) => i.blockRef?.toLowerCase() === definition.id.toLowerCase(),
    ).length > 1
  const isRecovery = document.sequence.some(
    (i) => i.recoveryBetweenRepetitions?.id === s.id,
  )
  /** The definition row of a block document stands for the whole document, so it can't be moved or deleted. */
  const blockDefinition = document.documentType === 'block' && !!definition
  const callbacks = {
    selected,
    selection: null,
    ftp,
    onSelect,
    onToggle,
    onEdit,
    onChange,
    onAddChild,
    onSaveBlock,
  }
  return (
    <article
      className={`interval-item${definition ? ' interval-item--block' : ''}${selected === s.id ? ' is-selected' : ''}`}
    >
      <div className="interval-row">
        {selection && !child && !definition && (
          <input
            className="interval-select"
            type="checkbox"
            aria-label={`Select ${name}`}
            checked={selection.includes(s.id)}
            onChange={() => onToggle(s.id)}
          />
        )}
        <button
          className="interval-body"
          onClick={() => {
            onSelect(s.id)
            if (selection && !child && !definition) onToggle(s.id)
            else onEdit(s)
          }}
        >
          <strong>
            {name}
            {definition ? ` × ${s.repeatCount}` : ''}
            {linked ? ' · linked' : ''}
          </strong>
          <span className="studio-muted">
            {definition
              ? `${definition.intervals.length} intervals${s.recoveryBetweenRepetitions ? ' · recovery between repetitions' : ''}`
              : `${s.cadenceRpm ? `${targetAt(s.cadenceRpm, 0)} RPM` : ''}${s.prompts?.length ? ` · ${s.prompts.length} messages` : ''}`}
          </span>
          <span className="interval-values">
            <span>{formatDuration(stepDuration(document, s))}</span>
            <b>
              {powerText}
              {power
                ? power.unit === 'ftp'
                  ? '%'
                  : ' W'
                : s.type === 'freeRide'
                  ? 'Free ride'
                  : ''}
            </b>
          </span>
        </button>
        {definition && (
          <button
            className="icon-button"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${name}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <Icon icon={ChevronDown} className="expand-icon" />
          </button>
        )}
        <ActionMenu
          label={`Actions for ${name}`}
          items={[
            { label: 'Edit', onSelect: () => onEdit(s) },
            ...(!isRecovery && !blockDefinition
              ? [
                  {
                    label: 'Move up',
                    onSelect: () => onChange(() => moveStep(document, s.id, -1)),
                  },
                  {
                    label: 'Move down',
                    onSelect: () => onChange(() => moveStep(document, s.id, 1)),
                  },
                  {
                    label: 'Duplicate independently',
                    onSelect: () => onChange(() => duplicateStep(document, s.id)),
                  },
                ]
              : []),
            ...(definition && document.documentType === 'workout'
              ? [
                  {
                    label: 'Insert linked copy',
                    onSelect: () => onChange(() => duplicateStep(document, s.id, true)),
                  },
                  {
                    label: 'Make independent',
                    onSelect: () => onChange(() => makeIndependent(document, s.id)),
                  },
                  {
                    label: 'Ungroup',
                    onSelect: () => onChange(() => ungroup(document, s.id)),
                  },
                  {
                    label: 'Save to block library',
                    onSelect: () => onSaveBlock(s.id),
                  },
                ]
              : []),
            !blockDefinition && {
              label: `Delete ${definition ? 'instance' : 'interval'}`,
              danger: true,
              onSelect: () => onChange(() => removeStep(document, s.id)),
            },
          ]}
        />
      </div>
      {definition && expanded && (
        <div className="block-children">
          {definition.intervals.map((i) => (
            <StepRow
              key={i.id}
              {...callbacks}
              document={document}
              step={i}
              child
            />
          ))}
          <Button
            variant="secondary"
            onClick={() => onAddChild(definition.intervals.at(-1)?.id ?? s.id)}
          >
            <Icon icon={Plus} />
            Add interval to block
          </Button>
          {s.recoveryBetweenRepetitions && (
            <section className="recovery-row">
              <p className="studio-muted">
                Recovery between repetitions · no recovery after the last
              </p>
              <StepRow
                {...callbacks}
                document={document}
                step={s.recoveryBetweenRepetitions}
                child
              />
            </section>
          )}
        </div>
      )}
    </article>
  )
}
