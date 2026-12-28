import { describe, expect, it } from 'vitest'
import { findSettingsSection, isSettingsPath } from './sections'

describe('settings section routing', () => {
  it('recognizes the email preferences section and URL', () => {
    expect(findSettingsSection('email')?.title).toBe('Email preferences')
    expect(isSettingsPath('/settings/email')).toBe(true)
    expect(isSettingsPath('/settings/EMAIL/')).toBe(true)
  })
})
