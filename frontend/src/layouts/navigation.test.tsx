import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import {
  isGroup,
  isWithin,
  navigation,
  NavigationGroupSection,
  type NavigationGroup,
} from './navigation'

const group = (label: string) =>
  navigation.find(
    (entry): entry is NavigationGroup =>
      isGroup(entry) && entry.label === label,
  )!

test('groups Calendar and Plans under Training, Performance and Rides under Athlete', () => {
  expect(group('Training').items.map((item) => item.path)).toEqual([
    '/calendar',
    '/plans',
  ])
  expect(group('Athlete').items.map((item) => item.path)).toEqual([
    '/performance',
    '/rides',
  ])
})

test('matches a page and the pages below it', () => {
  expect(isWithin('/rides', '/rides')).toBe(true)
  expect(isWithin('/rides/123', '/rides')).toBe(true)
  expect(isWithin('/ridesx', '/rides')).toBe(false)
})

test('opens the group of the current page and keeps the others closed', () => {
  const render = (label: string, pathname: string) =>
    renderToStaticMarkup(
      <NavigationGroupSection group={group(label)} pathname={pathname}>
        <a href="/x">child</a>
      </NavigationGroupSection>,
    )

  const athlete = render('Athlete', '/rides/123')
  expect(athlete).toContain('aria-expanded="true"')
  expect(athlete).not.toContain(' hidden=""')

  const training = render('Training', '/rides/123')
  expect(training).toContain('aria-expanded="false"')
  expect(training).toContain(' hidden=""')
})
