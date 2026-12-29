import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { MouseEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryPage } from '../../api/library'
import { libraryKey, type LibraryItem } from '../../api/library'
import { WorkoutBrowse } from './WorkoutBrowse'
import {
  resetWorkoutBrowseFilters,
  WorkoutBrowseEmpty,
} from './WorkoutBrowseEmpty'

vi.mock('../account/SessionProvider', () => ({
  useSession: () => ({ session: { id: 'browse-test-account' } }),
}))
vi.mock('../profile/ProfileProvider', () => ({
  useProfile: () => ({ profile: { values: { ftpWatts: 200 } } }),
}))

beforeEach(() => vi.stubGlobal('window', { scrollY: 0 }))
afterEach(() => vi.unstubAllGlobals())

function renderBrowse(path: string, page: LibraryPage | LibraryPage['items'][number][]) {
  const client = new QueryClient()
  const params = new URLSearchParams(path.split('?')[1])
  const community = params.get('tab') === 'community'
  const prefix = community ? 'c' : 'm'
  const browse = new URLSearchParams()
  for (const key of ['q', 'tag', 'sort', 'offset']) {
    const value = params.get(`${prefix}${key}`) ?? (prefix === 'm' ? params.get(key) : null)
    if (value) browse.set(key, value)
  }
  const duration = params.get(`${prefix}duration`) ?? (prefix === 'm' ? params.get('duration') : null)
  const durationRanges: Record<string, [number | undefined, number | undefined]> = {
    short: [undefined, 1800],
    medium: [1800, 3600],
    long: [3600, 5400],
    extended: [5400, undefined],
  }
  const range = duration ? durationRanges[duration] : undefined
  if (range?.[0]) browse.set('minSeconds', String(range[0]))
  if (range?.[1]) browse.set('maxSeconds', String(range[1]))
  const data = Array.isArray(page)
    ? { items: page, total: page.length, offset: 0, pageSize: 20 }
    : page
  client.setQueryData([...libraryKey, prefix === 'm' ? 'personal-browse' : 'community-browse', browse.toString()], data)

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/library" element={<WorkoutBrowse />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const emptyPage: LibraryPage = { items: [], total: 0, offset: 0, pageSize: 20 }
const workout: LibraryItem = {
  id: 'workout-1', kind: 'workout', name: 'Endurance', revision: 1,
  durationSeconds: 1800, createdAtUtc: '2026-01-01T00:00:00Z',
  updatedAtUtc: '2026-01-01T00:00:00Z', deletedAtUtc: null,
  document: { schemaVersion: 2, documentType: 'workout', name: 'Endurance', sport: 'cycling', blockDefinitions: [], sequence: [] },
}

describe('resetWorkoutBrowseFilters', () => {
  it('clears My Library filters and offset while preserving sort, Community filters and other parameters', () => {
    const reset = resetWorkoutBrowseFilters(new URLSearchParams(
      'tab=community&q=legacy&tag=old&duration=short&offset=40&mq=personal&mtag=tempo&mduration=long&moffset=20&sort=durationAsc&csort=recent&other=keep',
    ), 'm')

    expect(reset.toString()).toBe('tab=mine&sort=durationAsc&csort=recent&other=keep')
  })

  it('clears Community filters and offset while leaving My Library parameters alone', () => {
    const reset = resetWorkoutBrowseFilters(new URLSearchParams(
      'tab=community&mq=personal&mtag=tempo&mduration=long&moffset=20&cq=community&ctag=climb&cduration=short&coffset=40&sort=recent',
    ), 'c')

    expect(reset.get('tab')).toBe('community')
    expect(reset.get('mq')).toBe('personal')
    expect(reset.get('mtag')).toBe('tempo')
    expect(reset.get('mduration')).toBe('long')
    expect(reset.get('moffset')).toBe('20')
    expect(reset.get('cq')).toBeNull()
    expect(reset.get('ctag')).toBeNull()
    expect(reset.get('cduration')).toBeNull()
    expect(reset.get('coffset')).toBeNull()
    expect(reset.get('sort')).toBe('recent')
  })
})

describe('WorkoutBrowse empty state', () => {
  it.each([
    ['/library?tab=mine&mq=tempo', 'My Library search'],
    ['/library?tab=mine&mtag=climb', 'My Library tag'],
    ['/library?tab=mine&mduration=short', 'My Library duration'],
    ['/library?tab=community&cq=tempo', 'Community search'],
    ['/library?tab=community&ctag=climb', 'Community tag'],
    ['/library?tab=community&cduration=short', 'Community duration'],
  ])('offers filter reset for %s (%s)', (path) => {
    const html = renderBrowse(path, emptyPage)
    expect(html).toContain('No workouts match your filters')
    expect(html).toContain('>Reset filters</button>')
  })

  it.each([
    ['/library?tab=mine', 'Your workout library is empty'],
    ['/library?tab=community', 'No community workouts yet'],
  ])('keeps the normal empty message without reset for %s', (path, message) => {
    const html = renderBrowse(path, emptyPage)
    expect(html).toContain(message)
    expect(html).not.toContain('Reset filters')
  })

  it('does not count sorting alone as a filter', () => {
    const html = renderBrowse('/library?tab=mine&msort=durationAsc', emptyPage)
    expect(html).toContain('Your workout library is empty')
    expect(html).not.toContain('Reset filters')
  })

  it('renders TSS and IF sort choices for the workout library', () => {
    const html = renderBrowse('/library?tab=mine', [workout])
    expect(html).toContain('Lowest TSS first')
    expect(html).toContain('Highest TSS first')
    expect(html).toContain('Lowest IF first')
    expect(html).toContain('Highest IF first')
    expect(html).toContain('aria-label="Duration, not sorted"')
    expect(html).toContain('aria-label="Est. TSS, not sorted"')
  })

  it.each([
    ['mine', 'm', 'tssAsc', 'ascending', 'lucide-arrow-up'],
    ['mine', 'm', 'tssDesc', 'descending', 'lucide-arrow-down'],
    ['community', 'c', 'tssAsc', 'ascending', 'lucide-arrow-up'],
    ['community', 'c', 'tssDesc', 'descending', 'lucide-arrow-down'],
  ])('marks only the sorted heading in %s (%ssort=%s)', (tab, prefix, sort, direction, icon) => {
    const item = tab === 'community'
      ? { ...workout, creatorName: 'Rider', readOnly: false }
      : workout
    const html = renderBrowse(`/library?tab=${tab}&${prefix}sort=${sort}`, [item])
    const heading = (label: string) =>
      html.match(new RegExp(`<button[^>]*aria-label="${label}, [^"]*"[^>]*>.*?</button>`))?.[0]
    expect(heading('Est. TSS')).toContain(`aria-label="Est. TSS, sorted ${direction}"`)
    expect(heading('Est. TSS')).toContain(icon)
    for (const other of ['Duration', 'IF']) {
      expect(heading(other)).toContain(`aria-label="${other}, not sorted"`)
      expect(heading(other)).not.toContain('<svg')
    }
  })

  it('does not show an empty state when workouts are present', () => {
    const html = renderBrowse('/library?tab=mine&mq=endurance', [workout])
    expect(html).toContain('Endurance')
    expect(html).not.toContain('No workouts match your filters')
    expect(html).not.toContain('Reset filters')
  })
})

it('wires the empty-state button to the reset callback', () => {
  const onReset = vi.fn()
  const markup = WorkoutBrowseEmpty({ filtered: true, community: false, onReset })
  markup.props.action.props.onClick({} as MouseEvent<HTMLButtonElement>)
  expect(onReset).toHaveBeenCalledOnce()
})
