import { describe, expect, it } from 'vitest'
import { accountAvatarPath, accountInitials } from './avatarPresentation'

describe('account avatar initials', () => {
  it('uses the first and last words of the displayed name', () => {
    expect(accountInitials('  Ava   Marie Berg  ')).toBe('AB')
    expect(accountInitials('李')).toBe('李')
  })

  it('keeps combining marks and joined emoji with their initial', () => {
    expect(accountInitials('e\u0301lodie 👩‍💻')).toBe('E\u0301👩‍💻')
  })

  it('leaves unnamed accounts to the generic avatar', () => {
    expect(accountInitials('   ')).toBe('')
  })
})

describe('account avatar paths', () => {
  it('accepts a root-relative path with a version query', () => {
    expect(accountAvatarPath('/avatars/example.webp?v=2')).toBe(
      '/avatars/example.webp?v=2',
    )
  })

  it.each([
    undefined,
    null,
    '',
    'https://example.test/avatar.png',
    '//example.test/avatar.png',
    '/\\example.test/avatar.png',
    '/\texample.test/avatar.png',
    'data:image/png;base64,abc',
  ])('falls back for an unavailable or unsupported source (%s)', (value) => {
    expect(accountAvatarPath(value)).toBeUndefined()
  })
})
