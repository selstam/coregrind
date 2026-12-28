import { afterEach, expect, it, vi } from 'vitest'
import { newDocument } from '@coregrind/workout-core'
import { beginLibraryBatchImport, fetchPrivateWorkoutMatches } from './library'

afterEach(() => vi.unstubAllGlobals())

it('reuses one CSRF token for a batch and binds each save to the original owner', async () => {
  const fetch = vi.fn(async (path: string) =>
    Response.json(
      path === '/api/v1/account/csrf'
        ? { token: 'batch-token' }
        : { name: 'Imported workout' },
    ),
  )
  vi.stubGlobal('fetch', fetch)
  const save = await beginLibraryBatchImport('batch-owner')
  const document = newDocument()
  const hashes = ['a'.repeat(64), 'b'.repeat(64)]

  for (const hash of hashes) await save(document, hash)

  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/account/csrf',
    '/api/v1/library/save',
    '/api/v1/library/save',
  ])
  for (const [index, hash] of hashes.entries()) {
    expect(fetch).toHaveBeenNthCalledWith(
      index + 2,
      '/api/v1/library/save',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'X-CSRF-TOKEN': 'batch-token',
          'X-CoreGrind-Owner': 'batch-owner',
        }),
        body: JSON.stringify({
          id: null,
          expectedRevision: 0,
          document,
          allocateName: true,
          importFileHash: hash,
        }),
      }),
    )
  }
})

it('selects private workouts across all pages of a filtered browse', async () => {
  const fetch = vi.fn(async (path: string) => {
    const params = new URL(path, 'https://coregrind.example').searchParams
    const offset = Number(params.get('offset'))
    return Response.json({
      items:
        offset === 0
          ? [
              { id: 'private-first' },
              { id: 'published', publicationId: 'live' },
            ]
          : [{ id: 'private-last', publicationId: null }],
      total: 3,
      offset,
      pageSize: 2,
    })
  })
  vi.stubGlobal('fetch', fetch)

  const browse = new URLSearchParams(
    'q=tempo&tag=steady&minSeconds=1800&sort=durationAsc&offset=2',
  )
  const result = await fetchPrivateWorkoutMatches(
    browse,
    new AbortController().signal,
  )

  expect(result.map((item) => item.id)).toEqual([
    'private-first',
    'private-last',
  ])
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/v1/library/?q=tempo&tag=steady&minSeconds=1800&sort=durationAsc&offset=0&kind=workout',
    '/api/v1/library/?q=tempo&tag=steady&minSeconds=1800&sort=durationAsc&offset=2&kind=workout',
  ])
  expect(browse.get('offset')).toBe('2')
})
