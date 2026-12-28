import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerActivitySummary } from '../../api/activities'
import {
  dashboardActivities,
  fetchDashboardActivities,
  dashboardPlanTarget,
} from './dashboardActivities'
import type { CalendarEntry } from '../../api/calendar'
import type { LocalSessionRecord } from './storage'

const now = Date.parse('2026-12-02T12:00:00Z')
const weekStart = '2026-11-30'
const timeZone = 'Europe/Stockholm'
const cutoff = Date.parse('2026-11-29T23:00:00Z')

function activity(id: string, end: number): ServerActivitySummary {
  return {
    id,
    name: id,
    status: 'endedEarly',
    startedAtUtc: new Date(end - 30_000).toISOString(),
    endedAtUtc: new Date(end).toISOString(),
    activeSeconds: 30,
    revision: 1,
    savedAtUtc: new Date(end).toISOString(),
    sensorData: 'No sensor data',
    averagePowerWatts: null,
    distanceMeters: null,
    powerTrace: [],
  }
}

function localActivity(
  id: string,
  end: number,
  status: LocalSessionRecord['snapshot']['status'],
) {
  return {
    id,
    name: 'Local edit',
    snapshot: {
      endedAtUtc: new Date(end).toISOString(),
      status,
      activeSeconds: 60,
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('dashboard activities', () => {
  it('counts unique finalized rides ending in the local Monday-to-Sunday week', () => {
    const synced = [
      activity('old', cutoff - 1),
      { ...activity('boundary', cutoff), activeSeconds: 3600, trainingStressScore: 64 },
      activity('shared', now - 1000),
    ]
    const local = [
      localActivity('shared', now - 1000, 'completed'),
      localActivity('unsynced', now, 'endedEarly'),
      localActivity('in-progress', now, 'paused'),
    ]
    const result = dashboardActivities(synced, local, now, weekStart, timeZone)
    expect(result.rides).toBe(3)
    expect(result.activeSeconds).toBe(3720)
    expect(result.days).toEqual([3600, 0, 120, 0, 0, 0, 0])
    expect(result.tss).toBe(64)
    expect(result.tssRides).toBe(1)
    expect(result.intensities[0]).toBe(0.8)
    expect(result.intensities[2]).toBeNull()
    expect(result.recent.map(({ id }) => id)).toEqual([
      'unsynced',
      'shared',
      'boundary',
    ])
    expect(result.recent[1].name).toBe('Local edit')
  })

  it('keeps older recent rides even when this week is empty', () => {
    const older = activity('previous', cutoff - 1)
    expect(dashboardActivities([older], [], now, weekStart, timeZone)).toMatchObject({
      rides: 0,
      activeSeconds: 0,
      recent: [older],
    })
  })

  it('reads past the first server page and stops after the cutoff', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const first = Array.from({ length: 20 }, (_, index) =>
      activity(`ride-${index}`, now - index * 1000),
    )
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ items: first, total: 45, pageSize: 20 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [activity('boundary', cutoff), activity('older', cutoff - 1)],
          total: 45,
          pageSize: 20,
        }),
      )
    vi.stubGlobal('fetch', fetch)
    const items = await fetchDashboardActivities(
      'owner',
      weekStart,
      timeZone,
      new AbortController().signal,
    )
    expect(items).toHaveLength(21)
    expect(items.at(-1)?.id).toBe('boundary')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/activities/?offset=0',
      '/api/v1/activities/?offset=20',
    ])
  })

  it('uses the active plan schedule and leaves incomplete targets unavailable', () => {
    const entry = (planId: string | null, status: CalendarEntry['status'], estimatedTss: number | null) => ({
      planId, status, workout: { durationSeconds: 3600, estimatedTss },
    } as CalendarEntry)
    const entries = [
      entry('active', 'completed', 50),
      entry('active', 'scheduled', null),
      entry('active', 'skipped', 50),
      entry(null, 'scheduled', 50),
      entry('old', 'completed', 50),
    ]
    expect(dashboardPlanTarget(entries, 'active')).toEqual({ rides: 2, durationSeconds: 7200, tss: null })
    expect(dashboardPlanTarget(entries, 'none')).toBeNull()
  })
})
