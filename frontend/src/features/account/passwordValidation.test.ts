import { describe, expect, it } from 'vitest'
import {
  passwordConfirmationError,
  passwordChangeError,
} from './passwordValidation'

describe('password form validation', () => {
  it.each([12, 128])('accepts a matching %i-character password', (length) => {
    const password = 'x'.repeat(length)
    expect(passwordConfirmationError(password, password)).toBeNull()
  })
  it.each([0, 11, 129])('rejects length %i', (length) => {
    const password = 'x'.repeat(length)
    expect(passwordConfirmationError(password, password)).toBe(
      'Passwords must be between 12 and 128 characters.',
    )
  })
  it.each([undefined, '', 'Other test passphrase', 'Test passphrase '])(
    'requires exact confirmation %s',
    (confirmation) => {
      expect(passwordConfirmationError('Test passphrase', confirmation)).toBe(
        'Passwords must match.',
      )
    },
  )
  it('does not trim or normalize passwords', () => {
    expect(
      passwordConfirmationError(' Test passphrase ', ' Test passphrase '),
    ).toBeNull()
  })
  it('rejects unchanged passwords', () => {
    expect(
      passwordChangeError(
        'Test passphrase',
        'Test passphrase',
        'Test passphrase',
      ),
    ).toBe('Choose a different new password.')
  })
  it('requires a bounded current password', () => {
    expect(
      passwordChangeError(
        'short',
        'New test passphrase',
        'New test passphrase',
      ),
    ).not.toBeNull()
  })
  it('accepts a distinct confirmed new password', () => {
    expect(
      passwordChangeError(
        'Old test passphrase',
        'New test passphrase',
        'New test passphrase',
      ),
    ).toBeNull()
  })
})
