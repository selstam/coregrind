import { afterEach, describe, expect, it, vi } from 'vitest'
import { HubConnectionState, type HubConnection } from '@microsoft/signalr'
import type { LiveRideFrame, LiveRideSnapshot, RideProgress } from './contracts'
import * as connection from './liveConnection'
import {
  LiveRidePublisher,
  liveIntervalTarget,
  liveTargetSegment,
  liveTargetWatts,
} from './publisher'
import { applyLiveBatch, initialViewerState, LiveViewer } from './viewer'

const running: RideProgress = {
  state: 'running',
  elapsedSeconds: 0,
  powerWatts: null,
  targetWatts: null,
  interval: null,
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('live ride publishing', () => {
  it('uses the active ride count and lets it expire when publishing fails', async () => {
    vi.useFakeTimers()
    let count = '0'
    let offline = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (offline) throw new Error('offline')
        return init?.method === 'POST'
          ? new Response(null, {
              status: 204,
              headers: { 'X-CoreGrind-Watcher-Count': count },
            })
          : Response.json({ token: 'test-token' })
      }),
    )
    const publisher = new LiveRidePublisher()
    const ride = {
      id: 'ride-id',
      ownerId: 'owner-id',
      startedAtUtc: new Date().toISOString(),
      plan: () => ({ workoutName: null, segments: null }),
    }

    expect(publisher.watcherCount(ride.id)).toBeNull()
    publisher.observe(ride, running)
    await vi.advanceTimersByTimeAsync(2000)
    expect(publisher.watcherCount(ride.id)).toBe(0)
    expect(publisher.watcherCount('other-ride')).toBeNull()
    count = '2'
    publisher.observe(ride, { ...running, state: 'paused' })
    await vi.advanceTimersByTimeAsync(0)
    expect(publisher.watcherCount(ride.id)).toBe(2)
    offline = true
    publisher.reconnect()
    await vi.advanceTimersByTimeAsync(8000)
    expect(publisher.watcherCount(ride.id)).toBeNull()
    offline = false
    publisher.reconnect()
    await vi.advanceTimersByTimeAsync(0)
    expect(publisher.watcherCount(ride.id)).toBe(2)
    publisher.observe(ride, { ...running, state: 'finished' })
    expect(publisher.watcherCount(ride.id)).toBeNull()
    publisher.stop()
  })

  it('registers once, sends lifecycle updates immediately, and retries an offline finish', async () => {
    vi.useFakeTimers()
    let offline = false
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (offline) throw new Error('offline')
      return init?.method === 'POST'
        ? new Response(null, { status: 204 })
        : Response.json({ token: 'test-token' })
    })
    vi.stubGlobal('fetch', fetch)
    const publisher = new LiveRidePublisher()
    const plan = vi.fn(() => ({ workoutName: null, segments: null }))
    const id = {
      id: 'ride-id',
      ownerId: 'owner-id',
      startedAtUtc: new Date().toISOString(),
      plan,
    }

    publisher.observe(id, { ...running, powerWatts: 150, cadenceRpm: 93 })
    await vi.advanceTimersByTimeAsync(0)
    publisher.observe(id, { ...running, state: 'paused', elapsedSeconds: 1 })
    await vi.advanceTimersByTimeAsync(0)
    publisher.observe(id, { ...running, state: 'paused', elapsedSeconds: 1 })
    await vi.advanceTimersByTimeAsync(2000)
    publisher.observe(id, { ...running, state: 'paused', elapsedSeconds: 1 })
    await vi.advanceTimersByTimeAsync(0)
    offline = true
    publisher.observe(id, { ...running, state: 'finished', elapsedSeconds: 1 })
    await vi.advanceTimersByTimeAsync(0)
    offline = false
    publisher.reconnect()
    await vi.advanceTimersByTimeAsync(0)
    const posts = fetch.mock.calls.flatMap(([url, init]) =>
      init?.body
        ? [{ url, body: JSON.parse(String(init.body)), headers: init.headers }]
        : [],
    )
    expect(posts.map(({ body }) => body.state)).toEqual([
      'running',
      'paused',
      'paused',
      'finished',
      'finished',
    ])
    expect(posts.every(({ url }) => url.endsWith('/ride-id'))).toBe(true)
    expect(posts[0].headers).toMatchObject({ 'X-CoreGrind-Owner': 'owner-id' })
    expect(posts[0].body.powerWatts).toBe(150)
    expect(posts[0].body.cadenceRpm).toBe(93)
    expect(posts[0].body).not.toHaveProperty('powerSource')
    expect(posts[0].body.plan).toEqual({ workoutName: null, segments: null })
    expect(plan).toHaveBeenCalledOnce()
    expect(
      posts.every(
        ({ body }, index) =>
          !index || body.sequence > posts[index - 1].body.sequence,
      ),
    ).toBe(true)
    publisher.stop()
  })

  it('publishes the next interval before the next heartbeat', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(null, { status: 204 })
        : Response.json({ token: 'test-token' }),
    )
    vi.stubGlobal('fetch', fetch)
    const publisher = new LiveRidePublisher()
    const segments = [
      { endSeconds: 1, startWatts: 150, endWatts: 150 },
      { endSeconds: 2, startWatts: 200, endWatts: 200 },
    ]
    const id = {
      id: 'ride-id',
      ownerId: 'owner-id',
      startedAtUtc: new Date().toISOString(),
      plan: () => ({ workoutName: 'Short intervals', segments }),
    }
    publisher.observe(id, {
      ...running,
      interval: { index: 1, count: 2, remainingSeconds: 1 },
    })
    await vi.advanceTimersByTimeAsync(1000)
    publisher.observe(id, {
      ...running,
      elapsedSeconds: 1,
      interval: { index: 2, count: 2, remainingSeconds: 1 },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(
      fetch.mock.calls.flatMap(([, init]) =>
        init?.body ? [JSON.parse(String(init.body)).interval.index] : [],
      ),
    ).toEqual([1, 2])
    publisher.stop()
  })

  it('projects ramp watts and keeps unresolved relative targets unavailable', () => {
    const ramp = { unit: 'ftp', start: 0.6, end: 0.8 } as const
    expect(liveTargetWatts(ramp, 0.5, 200, 125)).toBeCloseTo(175)
    expect(liveTargetWatts(ramp, 1, null, 100)).toBeNull()
    expect(liveTargetSegment(90, ramp, 200, 125)).toEqual({
      endSeconds: 90,
      startWatts: 150,
      endWatts: 200,
      zone: 2,
    })
    expect(liveTargetSegment(90, ramp, null, 100)).toEqual({
      endSeconds: 90,
      startWatts: null,
      endWatts: null,
    })
    expect(
      liveIntervalTarget(
        { unit: 'ftp', minimum: 0.6, maximum: 0.8 },
        0,
        200,
        125,
      ),
    ).toEqual({ unit: 'watts', minimum: 150, maximum: 200 })
    expect(liveIntervalTarget(ramp, 1)).toEqual({
      unit: 'ftp',
      minimum: 0.8,
      maximum: 0.8,
    })
    expect(liveIntervalTarget({ start: 80, end: 100 }, 0.5)).toEqual({
      unit: 'rpm',
      minimum: 90,
      maximum: 90,
    })
    expect(liveIntervalTarget(undefined, 0)).toBeNull()
  })
})

it('deduplicates snapshot overlaps, preserves gaps, and treats ride end as terminal', () => {
  const update = (
    sequence: number,
    powerWatts: number | null,
  ): LiveRideFrame => ({
    ...running,
    sequence,
    elapsedSeconds: sequence,
    powerWatts,
    updatedAtUtc: new Date().toISOString(),
    point: {
      sequence,
      elapsedSeconds: sequence,
      powerWatts,
      breakBefore: sequence === 3,
    },
  })
  const first = update(1, 180)
  const snapshot: LiveRideSnapshot = {
    ride: null,
    latest: first,
    segments: null,
    trace: [first.point!],
    ended: false,
  }
  const unseen = update(3, null)
  const live = applyLiveBatch(snapshot, {
    id: 'id',
    frames: [first, unseen],
    ended: false,
  })
  expect(live.latest).toBe(unseen)
  expect(live.trace).toEqual([first.point, unseen.point])
  expect(
    applyLiveBatch(live, { id: 'id', frames: [first], ended: false }),
  ).toBe(live)
  const ended = applyLiveBatch(live, { id: 'id', frames: [], ended: true })
  expect(ended.ended).toBe(true)
  expect(
    applyLiveBatch(ended, { id: 'id', frames: [update(4, 250)], ended: false }),
  ).toBe(ended)
})

it('keeps cheer totals increasing across overlapping frames and the terminal batch', () => {
  const snapshot: LiveRideSnapshot = {
    ride: null,
    latest: null,
    segments: null,
    trace: [],
    ended: false,
    cheerCount: 12,
  }
  const old = { id: 'id', cheerCount: 11, frames: [], ended: false }
  expect(applyLiveBatch(snapshot, old)).toBe(snapshot)
  const newer = applyLiveBatch(snapshot, { ...old, cheerCount: 14 })
  expect(newer.cheerCount).toBe(14)
  const ended = applyLiveBatch(newer, { ...old, cheerCount: 15, ended: true })
  expect(ended.cheerCount).toBe(15)
  expect(applyLiveBatch(ended, old)).toBe(ended)
})

it('keeps the confirmed count on a send failure and retries the same request ID', async () => {
  const snapshot: LiveRideSnapshot = {
    ride: null,
    latest: {
      ...running,
      updatedAtUtc: new Date().toISOString(),
      point: null,
      sequence: 1,
    },
    segments: null,
    trace: [],
    ended: false,
    canCheer: true,
    cheerCount: 5,
  }
  const requests: string[] = []
  const invoke = vi.fn(
    async (method: string, _rideId?: string, requestId?: string) => {
      if (method === 'Subscribe') return { revision: 1, rides: [] }
      if (method === 'Watch') return snapshot
      requests.push(requestId!)
      if (requests.length === 1) throw new Error('Connection interrupted')
      return { status: 'duplicate', total: 6, cooldownMilliseconds: 3000 }
    },
  )
  const hub = {
    state: HubConnectionState.Connected,
    on: vi.fn(),
    onreconnecting: vi.fn(),
    onreconnected: vi.fn(),
    onclose: vi.fn(),
    start: async () => {},
    stop: async () => {},
    invoke,
  }
  vi.spyOn(connection, 'liveConnection').mockReturnValue(
    hub as unknown as HubConnection,
  )
  let state = initialViewerState
  const viewer = new LiveViewer((next) => {
    state = next
  })
  try {
    await vi.waitFor(() => expect(state.connected).toBe(true))
    viewer.watch('ride')
    await vi.waitFor(() => expect(state.cheerReady).toBe(true))
    await viewer.cheer()
    expect(state.snapshot?.cheerCount).toBe(5)
    expect(state.cheerError).toContain('Try again')
    expect(state.cheerPending).toBe(false)
    await viewer.cheer()
    expect(requests).toEqual([expect.any(String), requests[0]])
    expect(state.snapshot?.cheerCount).toBe(6)
    expect(state.cheerCooldownUntil).toBeGreaterThan(Date.now())
    await viewer.cheer()
    expect(requests).toHaveLength(2)
  } finally {
    viewer.dispose()
  }
})
