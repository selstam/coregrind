import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchApplicationInfo } from './info'

describe('fetchApplicationInfo', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads the API information response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      name: 'CoreGrind', version: '1.0.0', environment: 'Testing',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    await expect(fetchApplicationInfo()).resolves.toEqual({
      name: 'CoreGrind', version: '1.0.0', environment: 'Testing',
    })
  })

  it('reports an unsuccessful API response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))

    await expect(fetchApplicationInfo()).rejects.toThrow('Backend returned 503')
  })
})
