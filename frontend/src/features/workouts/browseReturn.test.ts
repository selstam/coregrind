import { expect, test } from 'vitest'
import { libraryParent } from './browseReturn'

test('links to the plain list when the page was opened directly', () => {
  expect(libraryParent('mine')).toEqual({ label: 'Library', to: '/library' })
  expect(libraryParent('community', null)).toEqual({
    label: 'Community',
    to: '/library?tab=community',
  })
  expect(libraryParent('blocks')).toEqual({
    label: 'Block library',
    to: '/library/blocks',
  })
})

test('returns to the same filters, page, scroll position and row', () => {
  const context = {
    returnTo: '/library?q=tempo&offset=24',
    scrollY: 640,
    focusId: 'library-open-7',
  }
  expect(libraryParent('mine', context)).toEqual({
    label: 'Library',
    to: context.returnTo,
    state: context,
    replace: true,
  })
})
