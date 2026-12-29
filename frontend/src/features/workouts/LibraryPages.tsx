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
} from './LibraryBrowseLayout'
import { libraryParent, type BrowseReturn } from './browseReturn'
import { Dialog } from '../../components/Dialog'
import { Button, ButtonLink } from '../../components/Button'
import { SearchField } from '../../components/SearchField'
import { StateMessage } from '../../components/StateMessage'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
} from 'lucide-react'
import { ActionMenu } from '../../components/ActionMenu'
import { Icon } from '../../components/Icon'
import { PageHeader } from '../../components/PageHeader'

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
  const searchInput = useRef<HTMLInputElement>(null)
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
              <ButtonLink variant="secondary" to="/library/import">
                Import files
              </ButtonLink>
              <ButtonLink variant="primary" to="/library/blocks/new">
                <Icon icon={Plus} />
                Create block
              </ButtonLink>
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
          <SearchField
            ref={searchInput}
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
            label={recycle ? 'Search deleted items' : 'Search blocks'}
            value={q}
            autoComplete="off"
            onChange={updateQuery}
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
      {query.error ? (
        <StateMessage
          kind="error"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : query.isPending ? (
        <StateMessage
          kind="loading"
          message={recycle ? 'Loading recycle bin…' : 'Loading block library…'}
        />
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
              q ? (
                <StateMessage
                  kind="empty"
                  title={`No ${itemType}s match your search`}
                  message="Try another name, or clear the search."
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        updateQuery('')
                        searchInput.current?.focus()
                      }}
                    >
                      Clear search
                    </Button>
                  }
                />
              ) : recycle ? (
                <StateMessage
                  kind="empty"
                  title="The recycle bin is empty"
                  message="Workouts and blocks you delete appear here."
                />
              ) : (
                <StateMessage
                  kind="empty"
                  title="Your block library is empty"
                  message="Create a block to reuse its intervals in your workouts."
                  action={
                    <ButtonLink variant="primary" to="/library/blocks/new">
                      Create block
                    </ButtonLink>
                  }
                />
              )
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
                        <Button
                          variant="secondary"
                          className="workout-browse-restore"
                          type="button"
                          disabled={restore.isPending}
                          onClick={() => restore.mutate(item)}
                        >
                          {restore.isPending && restore.variables.id === item.id
                            ? 'Restoring…'
                            : 'Restore'}
                          <span className="sr-only"> {item.name}</span>
                        </Button>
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
                        <Icon
                          icon={ChevronRight}
                          size="small"
                          className="workout-browse-chevron"
                        />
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
  const context = useLocation().state as BrowseReturn | null
  if (!query.data || query.error) {
    // Until it loads, only the list it was opened from tells a block from a workout.
    const block = context?.returnTo?.startsWith('/library/blocks')
    return (
      <>
        <PageHeader
          title={block ? 'Block' : 'Workout'}
          parent={libraryParent(block ? 'blocks' : 'mine', context)}
        />
        {query.error ? (
          <StateMessage
            kind="error"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <StateMessage
            kind="loading"
            message={block ? 'Loading block…' : 'Loading workout…'}
          />
        )}
      </>
    )
  }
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
    [intensityOpen, setIntensityOpen] = useState(false),
    [publicationReview, setPublicationReview] = useState<
      'publish' | 'unpublish' | null
    >(null),
    [publicationFeedback, setPublicationFeedback] = useState('')
  const intensity = useRef<HTMLDivElement>(null)
  const intensityTrigger = useRef<HTMLButtonElement>(null)
  const intensityId = useId()
  const reviewPublication = (review: 'publish' | 'unpublish') => {
    setPublicationFeedback('')
    setPublicationReview(review)
  }
  useEffect(() => {
    if (!intensityOpen) return
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !intensity.current?.contains(event.target)
      )
        setIntensityOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [intensityOpen])
  const context = location.state as BrowseReturn | null
  const parent = libraryParent(
    item.kind === 'block' ? 'blocks' : 'mine',
    context,
  )
  const close = () =>
    navigate(parent.to, { state: parent.state, replace: parent.replace })
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        if (intensityOpen) {
          setIntensityOpen(false)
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
    setIntensityOpen(false)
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
      <PageHeader
        title={item.name}
        parent={parent}
        actions={
          <ActionMenu
          label={item.kind === 'workout' ? 'Workout actions' : 'Block actions'}
          items={[
            {
              label: `Edit ${item.kind}`,
              to: `/library/${item.id}/edit`,
              state: context,
            },
            {
              label: 'Duplicate / Save as',
              disabled: busy,
              onSelect: () => void duplicate(),
            },
            {
              label: `Export native ${item.kind === 'workout' ? '(.cgw)' : 'JSON'}`,
              onSelect: () => {
                try {
                  downloadNative(item.document, nativeText(item.document))
                } catch (e) {
                  setError((e as Error).message)
                }
              },
            },
            item.kind === 'workout' &&
              (item.publicationId
                ? {
                    label: 'Copy link',
                    note: 'Published',
                    onSelect: async () =>
                      setPublicationFeedback(
                        await copyCommunityLink(item.publicationId!),
                      ),
                  }
                : {
                    label: 'Publish workout',
                    onSelect: () => reviewPublication('publish'),
                  }),
            item.kind === 'workout' &&
              !!item.publicationId && {
                label: 'Unpublish workout',
                danger: true,
                onSelect: () => reviewPublication('unpublish'),
              },
            {
              label: 'Move to recycle bin',
              danger: true,
              onSelect: () => setConfirm(true),
            },
          ]}
          />
        }
      />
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
            <ButtonLink variant="primary" size="large" to="/training">
              Return to current session
            </ButtonLink>
          ) : (
            <div
              className="workout-detail-start__control"
              ref={intensity}
              onBlur={(event) => {
                if (
                  event.relatedTarget &&
                  !event.currentTarget.contains(event.relatedTarget)
                )
                  setIntensityOpen(false)
              }}
            >
              <Button
                type="button"
                variant="primary"
                size="large"
                className="workout-detail-start__main"
                disabled={startDisabled}
                onClick={() => void startWorkout()}
              >
                {starting ? 'Preparing…' : startLabel}
              </Button>
              {!isWorkoutIntensityLocked(item.document) && (
                <>
                  <Button
                    type="button"
                    variant="primary"
                    size="large"
                    className="workout-detail-start__trigger"
                    ref={intensityTrigger}
                    aria-label="Choose workout intensity modifier"
                    aria-expanded={intensityOpen && !startDisabled}
                    aria-controls={intensityId}
                    disabled={startDisabled}
                    onClick={() =>
                      setIntensityOpen(!intensityOpen)
                    }
                  >
                    <Icon icon={ChevronDown} className="expand-icon" />
                  </Button>
                  <div
                    className="workout-detail-start__options"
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
                          setIntensityOpen(false)
                          intensityTrigger.current?.focus()
                        }}
                      >
                        {formatIntensityOffset(offset)}
                        {offset === intensityOffset && (
                          <Icon icon={Check} size="small" />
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
        <Dialog
          title="Move to recycle bin?"
          size="small"
          onClose={() => {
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
          <div className="button-row">
            <Button
              variant="secondary"
              disabled={remove.isPending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              confirm
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Moving…' : 'Move to recycle bin'}
            </Button>
          </div>
        </Dialog>
      )}
    </article>
  )
}
