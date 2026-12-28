import { expect, it } from 'vitest'
import { workoutLibraryPath } from './workoutLink'

it('links Hub revisions exactly, personal workouts by id and outdoor rides nowhere', () => {
  expect(workoutLibraryPath({ kind: 'hub', id: 'hub-1', version: 3 })).toBe('/library/community/hub-1?version=3')
  expect(workoutLibraryPath({ kind: 'personal', id: 'mine-1', version: 7 })).toBe('/library/mine-1')
  expect(workoutLibraryPath({ kind: 'outdoor', id: null, version: null })).toBeNull()
})
