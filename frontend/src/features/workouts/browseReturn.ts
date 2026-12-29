import type { BreadcrumbParent } from '../../components/PageBreadcrumb'

/** Where a library list was left: its address with filters and page, the scroll position and the opened row. */
export interface BrowseReturn {
  returnTo: string
  scrollY: number
  focusId: string
}

const lists = {
  mine: { label: 'Library', to: '/library' },
  community: { label: 'Community', to: '/library?tab=community' },
  blocks: { label: 'Block library', to: '/library/blocks' },
}

export type LibrarySection = keyof typeof lists

/**
 * The list a workout or block page goes back to. When the page was opened from a list, the link returns to the same
 * filters, page, scroll position and row, and replaces the page in the history.
 */
export function libraryParent(
  section: LibrarySection,
  context?: BrowseReturn | null,
): BreadcrumbParent {
  const list = lists[section]
  return context?.returnTo
    ? { ...list, to: context.returnTo, state: context, replace: true }
    : list
}
