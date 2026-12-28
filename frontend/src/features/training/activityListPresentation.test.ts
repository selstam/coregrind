import { expect, it } from 'vitest'
import {
  groupActivitiesByDay,
  type ListedActivity,
} from './activityListPresentation'

it('groups by the rider’s date across midnight and shows the year for older rides', () => {
  const activity = (id: string, endedAtUtc: string): ListedActivity => ({
    id,
    endedAtUtc,
    name: id,
    activeSeconds: 100,
    revision: 1,
    status: 'completed',
    startedAtUtc: endedAtUtc,
    sensorData: 'No sensor data',
    savedAtUtc: endedAtUtc,
    synced: true,
    averagePowerWatts: null,
    distanceMeters: null,
    powerTrace: [],
  })
  const groups = groupActivitiesByDay(
    [
      activity('after midnight UTC', '2026-12-02T00:01:00Z'),
      activity('before midnight UTC', '2026-12-01T23:15:00Z'),
      activity('yesterday locally', '2026-12-01T22:45:00Z'),
      activity('previous year', '2025-12-02T05:00:00Z'),
    ],
    'Europe/Stockholm',
    'en-GB',
    new Date('2026-12-02T01:00:00Z'),
  )

  expect(groups.map((group) => group.label)).toEqual([
    'Today · 2 Dec',
    '1 Dec',
    '2 Dec 2025',
  ])
  expect(groups[0].items.map((item) => item.id)).toEqual([
    'after midnight UTC',
    'before midnight UTC',
  ])
})
