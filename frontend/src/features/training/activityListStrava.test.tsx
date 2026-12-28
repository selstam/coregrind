import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { ListedActivity } from './activityListPresentation'
import { ActivityListRow, stravaListStatus, stravaUploading } from './ActivityList'

vi.mock('./activitySync', () => ({ activitySync: { retry: () => {} } }))
vi.mock('./activityQueries', () => ({ useActivitySyncStatus: () => ({ state: 'synced' }) }))

const ride = (stravaState: ListedActivity['stravaState']): ListedActivity => ({
  id: 'ride', name: 'Hisingen', revision: 1, status: 'completed', startedAtUtc: '2026-12-13T17:00:00Z',
  endedAtUtc: '2026-12-13T18:00:00Z', activeSeconds: 3600, sensorData: 'physical', savedAtUtc: '2026-12-13T18:00:00Z',
  averagePowerWatts: 200, distanceMeters: 30000, powerTrace: [], profileSnapshot: null, synced: true, stravaState,
})
const render = (state: ListedActivity['stravaState']) =>
  renderToStaticMarkup(
    <MemoryRouter><ActivityListRow activity={ride(state)} ownerId="rider" unitSystem="metric" locale="en" /></MemoryRouter>,
  )

describe('Strava status in the rides list', () => {
  it('describes each delivery state', () => {
    expect(stravaListStatus('sent')).toEqual({ label: 'Synced to Strava', tone: 'sent' })
    for (const state of ['queued', 'submitting', 'processing'] as const) {
      expect(stravaListStatus(state)?.tone).toBe('busy')
      expect(stravaUploading(state)).toBe(true)
    }
    expect(stravaListStatus('failed')).toEqual({ label: 'Strava upload failed', tone: 'problem' })
    expect(stravaListStatus('needsConnection')?.tone).toBe('problem')
    expect(stravaListStatus('unconfirmed')?.tone).toBe('problem')
    expect(stravaUploading('sent')).toBe(false)
  })

  it('shows nothing for rides never sent to Strava', () => {
    expect(stravaListStatus(null)).toBeNull()
    expect(stravaListStatus(undefined)).toBeNull()
    expect(stravaListStatus('notSent')).toBeNull()
    expect(render(null)).not.toContain('activity-list__strava')
  })

  it('puts a labelled Strava icon on the ride row', () => {
    const html = render('sent')
    expect(html).toContain('class="activity-list__strava" data-tone="sent" role="img" aria-label="Synced to Strava"')
    expect(render('failed')).toContain('aria-label="Strava upload failed"')
  })
})
