import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  fetchCommunityPage,
  fetchCommunityTags,
  fetchPrivateWorkoutMatches,
  fetchWorkoutPage,
  fetchWorkoutTags,
  libraryKey,
  type CommunityWorkout,
  type LibraryItem,
} from '../../api/library'
import { useSession } from '../account/SessionProvider'
import { AccountAvatar } from '../account/AccountAvatar'
import { accountInitials } from '../account/avatarPresentation'
import { useProfile } from '../profile/ProfileProvider'
import { PublishReview } from './PublicationActions'
import {
  resetWorkoutBrowseFilters,
  WorkoutBrowseEmpty,
} from './WorkoutBrowseEmpty'
import { communityPath } from './communityLink'
import {
  LibraryBrowseHeader,
  LibraryBrowseList,
  LibraryPagination,
  LibraryRowMetrics,
  LibraryRowName,
  rememberRow,
  takeRow,
} from './LibraryBrowseLayout'
import type { BrowseReturn } from './browseReturn'
import { HubBadge } from './HubWorkout'
import { Button, ButtonLink } from '../../components/Button'
import { SearchField } from '../../components/SearchField'
import { StateMessage } from '../../components/StateMessage'
import { ChevronRight, Plus } from 'lucide-react'
import { Icon } from '../../components/Icon'

const durations = [
  { value: 'short', label: 'Under 30 min', max: 1800 },
  { value: 'medium', label: '30–59 min', min: 1800, max: 3600 },
  { value: 'long', label: '60–89 min', min: 3600, max: 5400 },
  { value: 'extended', label: '90 min or more', min: 5400 },
]

export function CommunityCreator({ item }: { item: CommunityWorkout }) {
  const avatarPath = item.avatarVersion
    ? `/api/v1/library/community/${item.id}/avatar/${item.avatarVersion}`
    : undefined
  return (
    <span className="community-creator">
      {avatarPath && (
        <AccountAvatar
          key={avatarPath}
          imagePath={avatarPath}
          initials={accountInitials(item.creatorName)}
        />
      )}
      <span>By {item.creatorName}</span>
    </span>
  )
}

export function WorkoutBrowse() {
  const [search, setSearch] = useSearchParams()
  const location = useLocation()
  const { profile } = useProfile()
  const { session } = useSession()
  const lastRestored = useRef<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const tabScroll = useRef<Record<string, number>>({})
  const pendingTab = useRef<string | null>(null)
  const [selecting, setSelecting] = useState(false)
  const selectAllRequest = useRef<AbortController | null>(null)
  const [selectingAll, setSelectingAll] = useState(false)
  const [selectionNotice, setSelectionNotice] = useState<{
    message: string
    error?: boolean
  }>()
  useEffect(() => () => selectAllRequest.current?.abort(), [])
  const [selected, setSelected] = useState<Record<string, LibraryItem>>({})
  const [review, setReview] = useState<LibraryItem[] | null>(null)
  const returnTo = location.pathname + location.search
  const restoreKey = `coregrind-workout-browse:${session?.id}:${returnTo}`
  const requestedTab = search.get('tab')
  const baseline = useQuery({
    queryKey: [...libraryKey, 'personal-browse', ''],
    queryFn: ({ signal }) => fetchWorkoutPage(new URLSearchParams(), signal),
    enabled: requestedTab !== 'community',
  })
  const community =
    requestedTab === 'community' ||
    (requestedTab !== 'mine' && baseline.data?.total === 0)
  const prefix = community ? 'c' : 'm'
  const read = (key: string) =>
    search.get(prefix + key) ?? (prefix === 'm' ? search.get(key) : null) ?? ''
  const filter = new URLSearchParams()
  for (const key of ['q', 'tag', 'sort', 'offset']) {
    const value = read(key)
    if (value) filter.set(key, value)
  }
  const duration = durations.find((option) => option.value === read('duration'))
  if (duration?.min) filter.set('minSeconds', String(duration.min))
  if (duration?.max) filter.set('maxSeconds', String(duration.max))
  const personal = useQuery({
    queryKey: [...libraryKey, 'personal-browse', filter.toString()],
    queryFn: ({ signal }) => fetchWorkoutPage(filter, signal),
    enabled: !community,
    placeholderData: (previous) => previous,
  })
  const publicCatalog = useQuery({
    queryKey: [...libraryKey, 'community-browse', filter.toString()],
    queryFn: ({ signal }) => fetchCommunityPage(filter, signal),
    enabled: community,
    placeholderData: (previous) => previous,
  })
  const results = community ? publicCatalog : personal
  const tags = useQuery({
    queryKey: [...libraryKey, 'browse-tags', community],
    queryFn: community ? fetchCommunityTags : fetchWorkoutTags,
  })
  const ftp = profile.values.ftpWatts

  useEffect(() => {
    if (!results.data) return
    if (lastRestored.current === location.key) return
    const context =
      takeRow(restoreKey) ?? (location.state as BrowseReturn | null)
    if (pendingTab.current === prefix) {
      pendingTab.current = null
      window.scrollTo({ top: tabScroll.current[prefix] ?? 0 })
    }
    if (!context?.focusId || context.returnTo !== returnTo) return
    const row = document.getElementById(context.focusId)
    if (!row) return
    lastRestored.current = location.key
    row.focus({ preventScroll: true })
    window.scrollTo({ top: context.scrollY })
  }, [location.key, location.state, prefix, restoreKey, results.data, returnTo])

  function change(key: string, value: string) {
    if (key !== 'offset') cancelSelectAll()
    setSearch(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('tab', community ? 'community' : 'mine')
        if (prefix === 'm') next.delete(key)
        if (value) next.set(prefix + key, value)
        else next.delete(prefix + key)
        if (key !== 'offset') {
          next.delete(prefix + 'offset')
          if (prefix === 'm') next.delete('offset')
        }
        return next
      },
      { replace: key !== 'offset', preventScrollReset: true },
    )
  }

  function resetFilters() {
    cancelSelectAll()
    setSearch(
      (previous) => resetWorkoutBrowseFilters(previous, prefix),
      { replace: true, preventScrollReset: true },
    )
    searchInput.current?.focus()
  }

  function showTab(tab: string) {
    if ((tab === 'community') === community) return
    cancelSelectAll()
    tabScroll.current[prefix] = window.scrollY
    pendingTab.current = tab === 'community' ? 'c' : 'm'
    setSearch((previous) => {
      const next = new URLSearchParams(previous)
      next.set('tab', tab)
      return next
    })
  }

  useEffect(() => {
    if (!results.data) return
    const { total, pageSize, offset } = results.data
    const lastOffset = Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize
    if (offset > lastOffset) {
      setSearch(
        (previous) => {
          const next = new URLSearchParams(previous)
          if (prefix === 'm') next.delete('offset')
          if (lastOffset) next.set(prefix + 'offset', String(lastOffset))
          else next.delete(prefix + 'offset')
          return next
        },
        { replace: true, preventScrollReset: true },
      )
    }
  }, [prefix, results.data, setSearch])

  function cancelSelectAll() {
    selectAllRequest.current?.abort()
    selectAllRequest.current = null
    setSelectingAll(false)
    setSelectionNotice(undefined)
  }

  async function selectAll() {
    if (selectAllRequest.current) return
    const controller = new AbortController()
    selectAllRequest.current = controller
    setSelectingAll(true)
    setSelectionNotice(undefined)
    try {
      const matches = await fetchPrivateWorkoutMatches(
        (() => {
          const selectionFilter = new URLSearchParams(filter)
          if (selectionFilter.get('sort')?.startsWith('tss') || selectionFilter.get('sort')?.startsWith('if'))
            selectionFilter.delete('sort')
          return selectionFilter
        })(),
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (!matches.length) {
        setSelectionNotice({ message: 'No private workouts match this view.' })
        return
      }
      setSelected((previous) => ({
        ...previous,
        ...Object.fromEntries(matches.map((item) => [item.id, item])),
      }))
    } catch (error) {
      if (!controller.signal.aborted)
        setSelectionNotice({ message: (error as Error).message, error: true })
    } finally {
      if (!controller.signal.aborted) {
        selectAllRequest.current = null
        setSelectingAll(false)
      }
    }
  }

  function toggle(item: LibraryItem) {
    setSelected((previous) => {
      const next = { ...previous }
      if (next[item.id]) delete next[item.id]
      else next[item.id] = item
      return next
    })
  }

  const chosen = Object.values(selected)
  const filtered = !!(read('q') || read('tag') || duration)
  const data = results.data
  const loadingDefault = !requestedTab && baseline.isPending
  return (
    <div className="workout-browse">
      <LibraryBrowseHeader
        title="Library"
        actions={
          <>
            <ButtonLink variant="secondary" to="/library/import">
              Import workouts
            </ButtonLink>
            <ButtonLink variant="primary" to="/library/new">
              <Icon icon={Plus} />
              Create workout
            </ButtonLink>
          </>
        }
        workoutTabs={
          <>
            <button
              type="button"
              aria-current={!community ? 'page' : undefined}
              onClick={() => showTab('mine')}
            >
              My Library
            </button>
            <button
              type="button"
              aria-current={community ? 'page' : undefined}
              onClick={() => showTab('community')}
            >
              Community
            </button>
          </>
        }
      />
      <div className="workout-browse-toolbar">
        <SearchField
          ref={searchInput}
          className="workout-browse-search"
          disabled={loadingDefault}
          maxLength={160}
          value={read('q')}
          label={
            community ? 'Search workouts or creators' : 'Search workouts'
          }
          onChange={(value) => change('q', value)}
        />
        <select
          disabled={loadingDefault}
          aria-label="Duration"
          value={read('duration')}
          onChange={(event) => change('duration', event.target.value)}
        >
          <option value="">All durations</option>
          {durations.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          disabled={loadingDefault}
          aria-label="Tags"
          value={read('tag')}
          onChange={(event) => change('tag', event.target.value)}
        >
          <option value="">All tags</option>
          {read('tag') && !tags.data?.includes(read('tag')) && (
            <option value={read('tag')}>{read('tag')}</option>
          )}
          {tags.data?.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
        <select
          disabled={loadingDefault}
          aria-label="Sort"
          value={read('sort')}
          onChange={(event) => change('sort', event.target.value)}
        >
          <option value="">Sort: Name A–Z</option>
          <option value="nameDesc">Name Z–A</option>
          <option value="durationAsc">Shortest first</option>
          <option value="durationDesc">Longest first</option>
          <option value="tssAsc">Lowest TSS first</option>
          <option value="tssDesc">Highest TSS first</option>
          <option value="ifAsc">Lowest IF first</option>
          <option value="ifDesc">Highest IF first</option>
          {community && <option value="recent">Recently published</option>}
        </select>
      </div>
      {tags.error && !results.error && (
        <StateMessage
          kind="error"
          error="Couldn’t load tags."
          onRetry={() => void tags.refetch()}
        />
      )}
      {results.error ? (
        <StateMessage
          kind="error"
          error={results.error}
          onRetry={() => {
            void results.refetch()
            if (tags.error) void tags.refetch()
          }}
        />
      ) : loadingDefault || results.isPending ? (
        <StateMessage
          kind="loading"
          message={
            community ? 'Loading community workouts…' : 'Loading workouts…'
          }
        />
      ) : (
        data && (
          <>
            <div className="workout-browse-count">
              <p className="studio-muted" role="status">
                {data.total} {data.total === 1 ? 'workout' : 'workouts'}
              </p>
              {!community && (data.total > 0 || selecting) && (
                <div className="studio-actions">
                  {selecting && (
                    <>
                      <span role="status">
                        {chosen.length} selected across pages
                      </span>
                      <Button
                        variant="secondary"
                        type="button"
                        title="Select private workouts matching the current search and filters across all pages"
                        disabled={selectingAll || data.total === 0}
                        onClick={() => void selectAll()}
                      >
                        {selectingAll ? 'Selecting…' : 'Select all'}
                      </Button>
                      <Button
                        variant="primary"
                        type="button"
                        disabled={selectingAll || !chosen.length}
                        onClick={() => setReview(chosen)}
                      >
                        Publish selected
                      </Button>
                    </>
                  )}
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      setSelecting(!selecting)
                      if (selecting) {
                        cancelSelectAll()
                        setSelected({})
                      }
                    }}
                  >
                    {selecting ? 'Cancel selection' : 'Select'}
                  </Button>
                </div>
              )}
            </div>
            {selecting && !community && selectionNotice && (
              <p role={selectionNotice.error ? 'alert' : 'status'}>
                {selectionNotice.message}
              </p>
            )}
            {data.total === 0 ? (
              <WorkoutBrowseEmpty
                filtered={filtered}
                community={community}
                onReset={resetFilters}
              />
            ) : (
              <LibraryBrowseList name="Workout" sort={read('sort')} onSort={(value) => change('sort', value)}>
                {data.items.map((item) => {
                  const publicItem = 'creatorName' in item ? item : null
                  const mine = 'creatorName' in item ? null : item
                  const rowTags = (publicItem?.readOnly ? publicItem : mine)
                    ?.document.tags
                  const focusId = `library-${item.id}`
                  const context = { returnTo, scrollY: 0, focusId }
                  return (
                    <div key={item.id} className="workout-browse-entry">
                      {selecting && mine && (
                        <input
                          type="checkbox"
                          className="workout-browse-select"
                          aria-label={`Select ${mine.name}`}
                          checked={!!selected[mine.id]}
                          disabled={selectingAll || !!mine.publicationId}
                          onChange={() => toggle(mine)}
                        />
                      )}
                      <Link
                        id={focusId}
                        className="workout-browse-row workout-browse-grid"
                        to={
                          publicItem
                            ? communityPath(item.id)
                            : `/library/${item.id}`
                        }
                        state={{
                          ...context,
                          scrollY: window.scrollY,
                        }}
                        onClick={() =>
                          rememberRow(restoreKey, {
                            ...context,
                            scrollY: window.scrollY,
                          })
                        }
                      >
                        <LibraryRowName {...item} ftp={ftp}>
                          {publicItem && <CommunityCreator item={publicItem} />}
                          {publicItem?.hub && <HubBadge />}
                          {!!rowTags?.length && (
                            <small className="studio-muted">
                              {rowTags.join(', ')}
                            </small>
                          )}
                          {!!mine?.publicationId && (
                            <small className="workout-published">
                              Published
                            </small>
                          )}
                        </LibraryRowName>
                        <LibraryRowMetrics {...item} ftp={ftp} />
                        <Icon
                          icon={ChevronRight}
                          size="small"
                          className="workout-browse-chevron"
                        />
                      </Link>
                    </div>
                  )
                })}
              </LibraryBrowseList>
            )}
            <LibraryPagination
              {...data}
              onPage={(offset) =>
                change('offset', offset ? String(offset) : '')
              }
            />
          </>
        )
      )}
      {review && (
        <PublishReview
          items={review}
          close={() => setReview(null)}
          onPublished={(ids) => {
            setSelected((previous) =>
              Object.fromEntries(
                Object.entries(previous).filter(([id]) => !ids.includes(id)),
              ),
            )
          }}
        />
      )}
    </div>
  )
}
