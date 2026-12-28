import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readManagementLocation,
  rememberManagementLocation,
} from './managementLocation'

describe('remembered management location', () => {
  const entries = new Map<string, string>()
  const storage = {
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => entries.set(key, value)),
  }

  beforeEach(() => {
    entries.clear()
    vi.stubGlobal('localStorage', storage)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('remembers only the current account’s management page', () => {
    rememberManagementLocation('first', '/rides')
    rememberManagementLocation('second', '/library/blocks')
    expect(readManagementLocation('first')).toBe('/rides')
    expect(readManagementLocation('second')).toBe('/library/blocks')
    expect(readManagementLocation('third')).toBe('/')
  })

  it('ignores paths outside management and rejects unsafe saved values', () => {
    rememberManagementLocation('owner', '/devices')
    for (const path of [
      '/login',
      '/training',
      '/train',
      '/recovery',
      '/library?q=private',
      '//elsewhere.test',
    ]) {
      rememberManagementLocation('owner', path)
      expect(readManagementLocation('owner')).toBe('/devices')
    }

    entries.set('coregrind:management-location:owner', '/train')
    expect(readManagementLocation('owner')).toBe('/')

    storage.getItem.mockReturnValueOnce('/\\elsewhere.test')
    expect(readManagementLocation('owner')).toBe('/')
  })

  it('remembers Settings pages and rejects unknown sections', () => {
    rememberManagementLocation('owner', '/settings/appearance')
    rememberManagementLocation('owner', '/settings/unknown')
    expect(readManagementLocation('owner')).toBe('/settings/appearance')
  })

  it('remembers Calendar as a management page', () => {
    rememberManagementLocation('owner', '/calendar')
    expect(readManagementLocation('owner')).toBe('/calendar')
  })

  it('remembers Admin and still restores the old Invitations bookmark', () => {
    rememberManagementLocation('owner', '/admin')
    expect(readManagementLocation('owner')).toBe('/admin')
    rememberManagementLocation('owner', '/admin/email')
    rememberManagementLocation('owner', '/admin/unknown')
    expect(readManagementLocation('owner')).toBe('/admin/email')
    entries.set('coregrind:management-location:owner', '/settings/invitations')
    expect(readManagementLocation('owner')).toBe('/settings/invitations')
  })

  it('falls back to the Dashboard when storage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => rememberManagementLocation('owner', '/settings')).not.toThrow()
    expect(readManagementLocation('owner')).toBe('/')
  })
})
