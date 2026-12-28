import { describe, expect, it } from 'vitest'
import { communityReturn } from './communityReturn'

describe('communityReturn', () => {
  it('preserves a calendar entry link through authentication and onboarding', () => {
    const saved = '/calendar?entry=123e4567-e89b-42d3-a456-426614174000'
    expect(communityReturn('/calendar', '?entry=123e4567-e89b-42d3-a456-426614174000')).toBe(saved)
    expect(communityReturn(saved)).toBe(saved)
  })

  it('preserves an exact friend request link through authentication and onboarding', () => {
    const saved = '/social/requests/123e4567-e89b-42d3-a456-426614174000'
    expect(communityReturn(saved)).toBe(saved)
  })

  it.each([
    '/rides/123e4567-e89b-42d3-a456-426614174000',
    '/performance',
    '/performance/fitness',
    '/performance/power-profile',
  ])('preserves first-workout destination %s', (path) => {
    expect(communityReturn(path)).toBe(path)
  })

  it.each([
    ['https://evil.example', ''],
    ['//evil.example', ''],
    ['/calendar', '?entry=not-a-guid'],
    ['/calendar', '?entry=123e4567-e89b-42d3-a456-426614174000&next=https://evil.example'],
    ['/calendar?entry=123e4567-e89b-42d3-a456-426614174000&next=https://evil.example', ''],
    ['/social/requests/not-a-guid', ''],
    ['/social/requests/123e4567-e89b-42d3-a456-426614174000/accept', ''],
    ['/social/requests/123e4567-e89b-42d3-a456-426614174000?next=https://evil.example', ''],
    ['/rides/not-a-guid', ''],
    ['/rides/123e4567-e89b-42d3-a456-426614174000/extra', ''],
    ['/rides/123e4567-e89b-42d3-a456-426614174000?next=https://evil.example', ''],
    ['/performance/fitness?next=https://evil.example', ''],
    ['/performance', '?next=https://evil.example'],
    ['/rides/123e4567-e89b-42d3-a456-426614174000', '?x=1'],
    ['/performance/power-profile/extra', ''],
  ])('rejects unsafe or malformed return path %s %s', (path, search) => {
    expect(communityReturn(path, search)).toBeUndefined()
  })
})
