import { WorkoutPreview } from './WorkoutPreview'
import { PublishReview, UnpublishReview } from './PublicationActions'
import { communityPath, copyCommunityLink } from './communityLink'
import { prepareWorkout } from '../training/prepareWorkout'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import {
  cloneDocument,
  isWorkoutIntensityLocked,
  nativeText,
} from '@coregrind/workout-core'
import {
  deleteLibrary,
  downloadNative,
  fetchLibrary,
  fetchLibraryItem,
  libraryKey,
  restoreLibrary,
  suggestName,
  type LibraryItem,
} from '../../api/library'
import { useProfile } from '../profile/ProfileProvider'
import { useSession } from '../account/SessionProvider'
import { sessionRuntime } from '../training/runtime'
import {
  LibraryBrowseHeader,
  LibraryBrowseList,
  LibraryNavigation,
  LibraryPagination,
  LibraryRowMetrics,
  LibraryRowName,
  rememberRow,
  takeRow,
  type BrowseReturn,
} from './LibraryBrowseLayout'
import { Modal, Status, StudioHeading } from './StudioShared'

function libraryFilters(q: string, offset = 0) {
  return {
    ...(q ? { q } : {}),
    ...(offset ? { offset: String(offset) } : {}),
  }
}

export function LibraryList({ recycle = false }: { recycle?: boolean }) {
  const { profile } = useProfile()
  const { session } = useSession()
  const [search, setSearch] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const kind = recycle ? undefined : 'block'
  const itemType = recycle ? 'deleted item' : 'block'
  const q = search.get('q') ?? ''
  const offset = Math.max(0, Number(search.get('offset')) || 0)
  const returnTo = location.pathname + location.search
  const restoreKey = `coregrind-workout-browse:${session?.id}:${returnTo}`
  const query = useQuery({
    queryKey: [...libraryKey, kind, recycle, q, offset],
    queryFn: () => fetchLibrary(kind, q, recycle, offset),
    retry: false,
  })
  const [expanded, setExpanded] = useState(false)
  const [active, setActive] = useState(0)
  const lastRestored = useRef<string | null>(null)
  const restore = useMutation({
    mutationFn: (item: LibraryItem) => restoreLibrary(item, session!.id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: libraryKey })
    },
  })
  const page = query.data
  const rows = page?.items ?? []
  const showSuggestions = !recycle && expanded && !!q && rows.length > 0
  const { ftpWatts, locale, timeZone } = profile.values
  const deletedDate = new Intl.DateTimeFormat(locale, {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  useEffect(() => {
    if (page && offset > 0 && offset >= page.total) {
      const last =
        Math.max(0, Math.ceil(page.total / page.pageSize) - 1) * page.pageSize
      setSearch(libraryFilters(q, last), { replace: true })
    }
  }, [page, offset, q, setSearch])

  useEffect(() => {
    if (!page || lastRestored.current === location.key) return
    const context =
      takeRow(restoreKey) ?? (location.state as BrowseReturn | null)
    if (!context?.focusId || context.returnTo !== returnTo) return
    const row = document.getElementById(context.focusId)
    if (!row) return
    lastRestored.current = location.key
    row.focus({ preventScroll: true })
    window.scrollTo({ top: context.scrollY })
  }, [page, location.key, location.state, restoreKey, returnTo])

  function updateQuery(text: string) {
    setSearch(libraryFilters(text), { replace: true })
    setActive(0)
    setExpanded(true)
  }

  function itemContext(item: LibraryItem): BrowseReturn {
    return { returnTo, scrollY: window.scrollY, focusId: `library-${item.id}` }
  }

  function open(item: LibraryItem) {
    const context = itemContext(item)
    rememberRow(restoreKey, context)
    navigate(`/library/${item.id}`, { state: context })
  }

  return (
    <div className="workout-browse">
      <LibraryBrowseHeader
        title={recycle ? 'Recycle bin' : 'Block library'}
        actions={
          !recycle && (
            <>
              <Link className="secondary-button" to="/library/import">
                Import files
              </Link>
              <Link className="primary-button" to="/library/blocks/new">
                + Create block
              </Link>
            </>
          )
        }
      />
      <div className="workout-browse-toolbar">
        <div
          className="workout-browse-search studio-search"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setExpanded(false)
          }}
        >
          <div className="studio-search-input">
            <input
              type="search"
              maxLength={160}
              role={recycle ? undefined : 'combobox'}
              aria-autocomplete={recycle ? undefined : 'list'}
              aria-expanded={recycle ? undefined : showSuggestions}
              aria-controls={showSuggestions ? 'library-results' : undefined}
              aria-activedescendant={
                showSuggestions && rows[active]
                  ? `suggestion-${rows[active].id}`
                  : undefined
              }
              aria-label={recycle ? 'Search deleted items' : 'Search blocks'}
              placeholder={recycle ? 'Search deleted items' : 'Search blocks'}
              value={q}
              autoComplete="off"
              onChange={(event) => updateQuery(event.target.value)}
              onFocus={() => setExpanded(true)}
              onKeyDown={(event) => {
                if (recycle) return
                if (event.key === 'Escape' && showSuggestions) {
                  event.preventDefault()
                  event.stopPropagation()
                  setExpanded(false)
                }
                if (!rows.length) return
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  setExpanded(true)
                  setActive(
                    (index) =>
                      (index +
                        (event.key === 'ArrowDown' ? 1 : -1) +
                        rows.length) %
                      rows.length,
                  )
                }
                if (event.key === 'Enter' && showSuggestions && rows[active]) {
                  event.preventDefault()
                  open(rows[active])
                }
              }}
            />
            {q && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => updateQuery('')}
              >
                Clear
              </button>
            )}
          </div>
          {showSuggestions && (
            <div
              className="studio-suggestions"
              id="library-results"
              role="listbox"
              aria-label="Matching blocks"
            >
              {rows.map((item, index) => (
                <button
                  key={item.id}
                  id={`suggestion-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => open(item)}
                >
                  {item.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {restore.error && (
        <p role="alert" className="studio-error">
          {restore.error.message}
        </p>
      )}
      {query.isPending || query.error ? (
        <Status error={query.error} retry={() => void query.refetch()} />
      ) : (
        page && (
          <>
            <div className="workout-browse-count">
              <p className="studio-muted" role="status">
                {page.total} {itemType}
                {page.total === 1 ? '' : 's'}
              </p>
            </div>
            {page.total === 0 ? (
              <p className="studio-panel">
                {q
                  ? 'No matching names.'
                  : recycle
                    ? 'The recycle bin is empty.'
                    : 'Your block library is empty. Create a block or import a native file to get started.'}
              </p>
            ) : (
              <LibraryBrowseList
                name={recycle ? 'Item' : 'Block'}
                recycle={recycle}
              >
                {rows.map((item) => (
                  <div className="workout-browse-entry" key={item.id}>
                    {recycle ? (
                      <article className="workout-browse-row workout-browse-grid workout-browse-grid--recycle">
                        <LibraryRowName {...item} ftp={ftpWatts}>
                          <small className="studio-muted">
                            {item.kind === 'block' ? 'Block' : 'Workout'}
                          </small>
                        </LibraryRowName>
                        <span className="workout-browse-metric">
                          <span>Deleted</span>
                          {item.deletedAtUtc && (
                            <time dateTime={item.deletedAtUtc}>
                              {deletedDate.format(new Date(item.deletedAtUtc))}
                            </time>
                          )}
                        </span>
                        <button
                          className="secondary-button workout-browse-restore"
                          type="button"
                          disabled={restore.isPending}
                          onClick={() => restore.mutate(item)}
                        >
                          {restore.isPending && restore.variables.id === item.id
                            ? 'Restoring…'
                            : 'Restore'}
                          <span className="sr-only"> {item.name}</span>
                        </button>
                      </article>
                    ) : (
                      <Link
                        id={`library-${item.id}`}
                        className="workout-browse-row workout-browse-grid"
                        to={`/library/${item.id}`}
                        state={itemContext(item)}
                        onClick={() =>
                          rememberRow(restoreKey, itemContext(item))
                        }
                      >
                        <LibraryRowName {...item} ftp={ftpWatts} />
                        <LibraryRowMetrics {...item} ftp={ftpWatts} />
                        <span
                          className="workout-browse-chevron"
                          aria-hidden="true"
                        >
                          ›
                        </span>
                      </Link>
                    )}
                  </div>
                ))}
              </LibraryBrowseList>
            )}
            <LibraryPagination
              {...page}
              onPage={(next) => setSearch(libraryFilters(q, next))}
            />
          </>
        )
      )}
    </div>
  )
}

export function WorkoutDetail() {
  const { id } = useParams(),
    query = useQuery({
      queryKey: [...libraryKey, id],
      queryFn: () => fetchLibraryItem(id!),
      retry: false,
    })
  if (!query.data || query.error)
    return (
      <Status
        error={query.error}
        retry={() => {
          void query.refetch()
        }}
      />
    )
  return <Detail key={query.data.id + query.data.revision} item={query.data} />
}

const intensityOffsets = [-20, -15, -10, -5, 0, 5, 10, 15, 20]

function formatIntensityOffset(offset: number) {
  const sign = offset < 0 ? '−' : offset > 0 ? '+' : ''
  return `${sign}${Math.abs(offset)}%`
}

function Detail({ item }: { item: LibraryItem }) {
  const { profile } = useProfile(),
    navigate = useNavigate(),
    location = useLocation(),
    client = useQueryClient()
  const { session } = useSession()
  const trainingState = useSyncExternalStore(sessionRuntime.subscribe, () => {
    const { busy, record } = sessionRuntime.getSnapshot()
    if (busy) return 'busy'
    return record ? 'open' : 'idle'
  })
  const canStart = sessionRuntime.deviceManagementVersion === 2
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const [confirm, setConfirm] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [starting, setStarting] = useState(false),
    [intensityOffset, setIntensityOffset] = useState(0),
    [openMenu, setOpenMenu] = useState<'actions' | 'intensity' | null>(null),
    [publicationReview, setPublicationReview] = useState<
      'publish' | 'unpublish' | null
    >(null),
    [publicationFeedback, setPublicationFeedback] = useState('')
  const actionsOpen = openMenu === 'actions'
  const intensityOpen = openMenu === 'intensity'
  const actions = useRef<HTMLDivElement>(null)
  const actionsTrigger = useRef<HTMLButtonElement>(null)
  const actionsId = useId()
  const intensity = useRef<HTMLDivElement>(null)
  const intensityTrigger = useRef<HTMLButtonElement>(null)
  const intensityId = useId()
  const closeActions = () => {
    setOpenMenu(null)
    actionsTrigger.current?.focus()
  }
  useEffect(() => {
    if (!openMenu) return
    const menu = openMenu === 'actions' ? actions : intensity
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menu.current?.contains(event.target)
      )
        setOpenMenu(null)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [openMenu])
  const context = location.state as BrowseReturn | null
  const close = () =>
    navigate(
      context?.returnTo ??
        (item.kind === 'block' ? '/library/blocks' : '/library'),
      { state: context, replace: Boolean(context?.returnTo) },
    )
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        if (actionsOpen) closeActions()
        else if (intensityOpen) {
          setOpenMenu(null)
          intensityTrigger.current?.focus()
        } else close()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })
  const startDisabled = starting || trainingState !== 'idle' || !canStart
  const startLabel = intensityOffset
    ? `Start workout ${formatIntensityOffset(intensityOffset)}`
    : 'Start workout'
  const startWorkout = async () => {
    if (!session || startDisabled) return
    setOpenMenu(null)
    setStarting(true)
    setError('')
    try {
      await prepareWorkout(
        session.id,
        item.document,
        item.id,
        item.revision,
        profile.values,
        { intensityPercent: 100 + intensityOffset },
      )
      if (active.current) {
        sessionRuntime.setCadenceStartArmed(true)
        navigate('/training')
      }
    } catch (e) {
      if (active.current) setError((e as Error).message)
    } finally {
      if (active.current) setStarting(false)
    }
  }
  const duplicate = async () => {
    setBusy(true)
    setError('')
    try {
      const document = cloneDocument(item.document)
      document.name = await suggestName(item.kind, item.name, 'copy')
      if (active.current)
        navigate(
          item.kind === 'block' ? '/library/blocks/new' : '/library/new',
          { state: { document, trainingFocus: item.trainingFocus } },
        )
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const remove = useMutation({
    mutationFn: () => deleteLibrary(item, session!.id),
    onSuccess: async () => {
      if (active.current) {
        await client.invalidateQueries({ queryKey: libraryKey })
        if (active.current) close()
      }
    },
  })
  return (
    <article className="workout-detail">
      <StudioHeading title={item.name}>
        <button className="secondary-button" onClick={close}>
          Close ×
        </button>
        <div
          className="workout-detail-actions"
          ref={actions}
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget)
            )
              setOpenMenu(null)
          }}
        >
          <button
            type="button"
            className="workout-detail-actions__trigger secondary-button"
            ref={actionsTrigger}
            aria-label={
              item.kind === 'workout' ? 'Workout actions' : 'Block actions'
            }
            aria-expanded={actionsOpen}
            aria-controls={actionsId}
            onClick={() => setOpenMenu(actionsOpen ? null : 'actions')}
          >
            <span aria-hidden="true">⋮</span>
          </button>
          <div
            className="workout-detail-actions__panel"
            id={actionsId}
            hidden={!actionsOpen}
          >
            <Link to={`/library/${item.id}/edit`} state={context}>
              Edit {item.kind}
            </Link>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                closeActions()
                void duplicate()
              }}
            >
              Duplicate / Save as
            </button>
            <button
              type="button"
              onClick={() => {
                closeActions()
                try {
                  downloadNative(item.document, nativeText(item.document))
                } catch (e) {
                  setError((e as Error).message)
                }
              }}
            >
              Export native {item.kind === 'workout' ? '(.cgw)' : 'JSON'}
            </button>
            {item.kind === 'workout' && (
              <>
                {item.publicationId && (
                  <>
                    <span className="workout-detail-actions__status">
                      Published
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        closeActions()
                        setPublicationFeedback(
                          await copyCommunityLink(item.publicationId!),
                        )
                      }}
                    >
                      Copy link
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    closeActions()
                    setPublicationFeedback('')
                    setPublicationReview(
                      item.publicationId ? 'unpublish' : 'publish',
                    )
                  }}
                >
                  {item.publicationId ? 'Unpublish workout' : 'Publish workout'}
                </button>
              </>
            )}
            <button
              type="button"
              className="studio-danger"
              onClick={() => {
                closeActions()
                setConfirm(true)
              }}
            >
              Move to recycle bin
            </button>
          </div>
        </div>
      </StudioHeading>
      <LibraryNavigation
        detailSection={item.kind === 'block' ? 'blocks' : 'mine'}
      />
      {item.source && (
        <p>
          Copied from{' '}
          <Link to={communityPath(item.source.id)}>{item.source.name}</Link>
        </p>
      )}
      <WorkoutPreview document={item.document} ftp={profile.values.ftpWatts} />
      {publicationFeedback && (
        <p role="status" className="community-feedback">
          {publicationFeedback}
        </p>
      )}
      {error && (
        <p role="alert" className="studio-error">
          {error}
        </p>
      )}
      {item.kind === 'workout' && (
        <div className="workout-detail-start">
          {trainingState === 'open' && !starting ? (
            <Link className="primary-button" to="/training">
              Return to current session
            </Link>
          ) : (
            <div
              className="workout-detail-start__control"
              ref={intensity}
              onBlur={(event) => {
                if (
                  event.relatedTarget &&
                  !event.currentTarget.contains(event.relatedTarget)
                )
                  setOpenMenu(null)
              }}
            >
              <button
                type="button"
                className="primary-button workout-detail-start__main"
                disabled={startDisabled}
                onClick={() => void startWorkout()}
              >
                {starting ? 'Preparing…' : startLabel}
              </button>
              {!isWorkoutIntensityLocked(item.document) && (
                <>
                  <button
                    type="button"
                    className="primary-button workout-detail-start__trigger"
                    ref={intensityTrigger}
                    aria-label="Choose workout intensity modifier"
                    aria-expanded={intensityOpen && !startDisabled}
                    aria-controls={intensityId}
                    disabled={startDisabled}
                    onClick={() =>
                      setOpenMenu(intensityOpen ? null : 'intensity')
                    }
                  >
                    <span aria-hidden="true" />
                  </button>
                  <div
                    className="workout-detail-actions__panel workout-detail-start__options"
                    id={intensityId}
                    role="group"
                    aria-label="Workout intensity modifiers"
                    hidden={!intensityOpen || startDisabled}
                  >
                    {intensityOffsets.map((offset) => (
                      <button
                        key={offset}
                        type="button"
                        aria-pressed={offset === intensityOffset}
                        onClick={() => {
                          setIntensityOffset(offset)
                          setOpenMenu(null)
                          intensityTrigger.current?.focus()
                        }}
                      >
                        {formatIntensityOffset(offset)}
                        {offset === intensityOffset && (
                          <span aria-hidden="true">✓</span>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {publicationReview === 'publish' && (
        <PublishReview items={[item]} close={() => setPublicationReview(null)} />
      )}
      {publicationReview === 'unpublish' && (
        <UnpublishReview
          item={item}
          close={() => setPublicationReview(null)}
          onUnpublished={() => setPublicationFeedback('Workout unpublished.')}
        />
      )}
      {item.kind === 'workout' && !canStart && (
        <p className="studio-notice">
          Finish and close any existing session, then reload before starting a
          new workout.
        </p>
      )}
      {confirm && (
        <Modal
          title="Move to recycle bin?"
          onCancel={() => {
            if (!remove.isPending) setConfirm(false)
          }}
        >
          <p>
            You can restore “{item.name}” later. Copies in other workouts are
            unaffected.
          </p>
          {remove.error && (
            <p role="alert" className="studio-error">
              {remove.error.message}
            </p>
          )}
          <div className="studio-actions">
            <button
              className="secondary-button"
              disabled={remove.isPending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
            <button
              className="primary-button"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Moving…' : 'Move to recycle bin'}
            </button>
          </div>
        </Modal>
      )}
    </article>
  )
}
