import { afterEach, expect, it, vi } from 'vitest'
import { virtualSpeedMetersPerSecond } from '@coregrind/trainer-core'
import { uploadActivity } from './activities'
import type { LocalSessionRecord } from '../features/training/storage'

afterEach(() => vi.unstubAllGlobals())

it('uploads virtual speed derived from marked power samples (R1-2)', async () => {
  const id = '00000000-0000-4000-8000-000000000042'
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async (path) =>
    Response.json(
      path === '/api/v1/account/csrf'
        ? { token: 'token' }
        : { id, revision: 1, fitReady: true, uploadHash: 'A'.repeat(64) },
    ),
  )
  vi.stubGlobal('fetch', fetch)
  const sample = (activeSeconds: number) => ({
    sourceId: 'power',
    observedAtUtc: '2026-01-01T00:00:0' + activeSeconds + '.000Z',
    activeSeconds,
    continuityId: 'run',
    powerWatts: 200,
    heartRateBpm: null,
    cadenceRpm: null,
    virtualSpeed: true as const,
  })
  const record = {
    ownerId: 'rider',
    id,
    snapshot: { weightKg: 70 },
    metadataRevision: 3,
    telemetryCutoffSeconds: 1,
    telemetry: {
      schemaVersion: 1,
      sources: [],
      events: [],
      samples: [sample(0), sample(1)],
    },
  } as unknown as LocalSessionRecord

  await uploadActivity(record, new AbortController().signal)

  const body = JSON.parse(fetch.mock.calls[1][1]!.body as string)
  expect(body.metadataRevision).toBeUndefined()
  expect(body.telemetryCutoffSeconds).toBeUndefined()
  expect(body.telemetry.samples).toHaveLength(4)
  expect(JSON.stringify(body)).not.toContain('virtualSpeed"')
  expect(body.telemetry.samples[1]).toEqual({
    sourceId: 'coregrind-virtual-speed-v1',
    observedAtUtc: '2026-01-01T00:00:00.000Z',
    activeSeconds: 0,
    continuityId: 'virtual-speed-1',
    powerWatts: null,
    heartRateBpm: null,
    cadenceRpm: null,
    speedMetersPerSecond: virtualSpeedMetersPerSecond(200, 70),
  })
  // The local record itself is unchanged.
  expect(record.telemetry!.samples).toHaveLength(2)
})
