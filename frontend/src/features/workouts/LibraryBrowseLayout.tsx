import { PageHeader } from '../../components/PageHeader'
import { useMemo, type ReactNode } from 'react'
import { Link, NavLink, useMatch } from 'react-router-dom'
import {
  estimatePlan,
  formatDuration,
  type WorkoutDocument,
} from '@coregrind/workout-core'
import { MiniProfile, usePlan } from './WorkoutProfile'
import { Button } from '../../components/Button'
import { Icon } from '../../components/Icon'
import { ArrowDown, ArrowUp } from 'lucide-react'
import {
  libraryParent,
  type BrowseReturn,
  type LibrarySection,
} from './browseReturn'

export function rememberRow(key: string, context: BrowseReturn) {
  try {
    sessionStorage.setItem(key, JSON.stringify(context))
  } catch {
    /* Storage is optional. */
  }
}

export function takeRow(key: string): BrowseReturn | null {
  try {
    const value = sessionStorage.getItem(key)
    sessionStorage.removeItem(key)
    return value ? (JSON.parse(value) as BrowseReturn) : null
  } catch {
    return null
  }
}

export function LibraryBrowseHeader({
  title,
  actions,
  workoutTabs,
}: {
  title: string
  actions?: ReactNode
  workoutTabs?: ReactNode
}) {
  return (
    <>
      <PageHeader
        title={title}
        parent={workoutTabs ? undefined : libraryParent('mine')}
        actions={actions}
      />
      <LibraryNavigation workoutTabs={workoutTabs} />
    </>
  )
}

export function LibraryNavigation({
  workoutTabs,
  detailSection,
}: {
  workoutTabs?: ReactNode
  detailSection?: LibrarySection
}) {
  const isBlockLibrary = useMatch('/library/blocks')
  return (
    <nav className="workout-browse-nav" aria-label="Library">
      {workoutTabs ?? (
        <>
          <Link
            to="/library?tab=mine"
            aria-current={detailSection === 'mine' ? 'location' : undefined}
          >
            My Library
          </Link>
          <Link
            to="/library?tab=community"
            aria-current={detailSection === 'community' ? 'location' : undefined}
          >
            Community
          </Link>
        </>
      )}
      <Link
        className="workout-browse-secondary-start"
        to="/library/blocks"
        aria-current={
          isBlockLibrary
            ? 'page'
            : detailSection === 'blocks'
              ? 'location'
              : undefined
        }
      >
        Block library
      </Link>
      <NavLink to="/library/recycle-bin" end>
        Recycle bin
      </NavLink>
    </nav>
  )
}

export function LibraryBrowseList({
  name,
  recycle = false,
  sort = '',
  onSort,
  children,
}: {
  name: string
  recycle?: boolean
  sort?: string
  onSort?: (sort: string) => void
  children: ReactNode
}) {
  const heading = (label: string, asc: string, desc: string) => {
    const active = sort === asc ? 'ascending' : sort === desc ? 'descending' : null
    return <button className="column-sort" type="button" onClick={() => onSort?.(sort === asc ? desc : sort === desc ? '' : asc)}
      aria-label={`${label}${active ? `, sorted ${active}` : ', not sorted'}`}>
      {label}{active && <Icon icon={active === 'ascending' ? ArrowUp : ArrowDown} size="small" />}
    </button>
  }
  return (
    <div className={onSort ? 'workout-browse-list workout-browse-list--sortable' : 'workout-browse-list'}>
      <div
        className={`workout-browse-columns workout-browse-grid${recycle ? ' workout-browse-grid--recycle' : ''}`}
      >
        <span>{name}</span>
        {recycle ? (
          <span>Deleted</span>
        ) : (
          <>
            {onSort ? <>{heading('Duration', 'durationAsc', 'durationDesc')}{heading('Est. TSS', 'tssAsc', 'tssDesc')}{heading('IF', 'ifAsc', 'ifDesc')}</> : <><span>Duration</span><span>Est. TSS</span><span>IF</span></>}
          </>
        )}
        <span />
      </div>
      {children}
    </div>
  )
}

export function LibraryRowName({
  name,
  document,
  ftp,
  children,
}: {
  name: string
  document: WorkoutDocument
  ftp: number | null
  children?: ReactNode
}) {
  return (
    <span className="workout-browse-name">
      <MiniProfile document={document} ftp={ftp} />
      <span>
        <strong>{name}</strong>
        {children}
      </span>
    </span>
  )
}

export function LibraryRowMetrics({
  document,
  durationSeconds,
  ftp,
}: {
  document: WorkoutDocument
  durationSeconds: number
  ftp: number | null
}) {
  const plan = usePlan(document)
  const { trainingStressScore, intensityFactor } = useMemo(
    () => estimatePlan(plan, ftp),
    [plan, ftp],
  )
  return (
    <>
      <span className="workout-browse-metric">
        <span>Duration</span>
        {formatDuration(durationSeconds)}
      </span>
      <span className="workout-browse-metric">
        <span>Est. TSS</span>
        {trainingStressScore === null ? '—' : Math.round(trainingStressScore)}
      </span>
      <span className="workout-browse-metric">
        <span>IF</span>
        {intensityFactor?.toFixed(2) ?? '—'}
      </span>
    </>
  )
}

export function LibraryPagination({
  label = 'Library pages',
  offset,
  pageSize,
  total,
  onPage,
}: {
  label?: string
  offset: number
  pageSize: number
  total: number
  onPage: (offset: number) => void
}) {
  if (total <= pageSize) return null
  return (
    <nav className="studio-actions studio-pagination" aria-label={label}>
      <Button
        variant="secondary"
        type="button"
        disabled={offset === 0}
        onClick={() => onPage(Math.max(0, offset - pageSize))}
      >
        Previous
      </Button>
      <span>
        {offset + 1}–{Math.min(offset + pageSize, total)} of {total}
      </span>
      <Button
        variant="secondary"
        type="button"
        disabled={offset + pageSize >= total}
        onClick={() => onPage(offset + pageSize)}
      >
        Next
      </Button>
    </nav>
  )
}
