import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import type { HubWorkoutInfo } from '../../api/library'
import { HubWorkoutNotice, isUnlistedRevision } from './HubWorkout'

const render = (hub: HubWorkoutInfo) => renderToStaticMarkup(
  <MemoryRouter><HubWorkoutNotice id="hub-1" hub={hub} /></MemoryRouter>,
)

it('explains Hub workouts with attribution and points pinned revisions to the latest', () => {
  const current = { version: 2, latestVersion: 2, author: 'CoreGrind', license: 'CC-BY-SA-4.0', retracted: false }
  const html = render(current)
  expect(html).toContain('CoreGrind Hub')
  expect(html).toContain('Version 2 · By CoreGrind')
  expect(html).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"')
  expect(html).toContain('Save it in My Library')
  expect(html).not.toContain('newer version')
  expect(isUnlistedRevision(current)).toBe(false)

  const pinned = { ...current, version: 1, retracted: true }
  const older = render(pinned)
  expect(older).toContain('A newer version (2) is available.')
  expect(older).toContain('href="/library/community/hub-1"')
  expect(older).toContain('This version was withdrawn from CoreGrind Hub.')
  expect(isUnlistedRevision(pinned)).toBe(true)

  expect(render({ ...current, latestVersion: null })).toContain('No version of this workout is currently available')
})
