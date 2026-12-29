import { describe, expect, it } from 'vitest'
import { canGoNextUserPage, nextUserSort } from './userSort'

describe('user roster sort cycle', () => {
  it('cycles one selected column through ascending, descending and unsorted', () => {
    expect(nextUserSort('', 'name')).toBe('nameAsc')
    expect(nextUserSort('nameAsc', 'name')).toBe('nameDesc')
    expect(nextUserSort('nameDesc', 'name')).toBe('')
  })

  it('switches directly to ascending when another column is chosen', () => {
    expect(nextUserSort('emailDesc', 'workout')).toBe('workoutAsc')
  })

  it('disables Next while placeholder page data is shown', () => {
    expect(canGoNextUserPage(true, true)).toBe(false)
    expect(canGoNextUserPage(false, true)).toBe(true)
    expect(canGoNextUserPage(false, false)).toBe(false)
  })
})
