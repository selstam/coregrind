import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { fetchLatestBuild, type LatestBuild } from '../api/latestBuild'
import { UpdateNoticeBar } from './UpdateNoticeBar'

const current = { version: '0.1.0-alpha.6', buildId: '0.1.0-alpha.6-aaa' }
const newer = { version: '0.1.0-alpha.7', buildId: '0.1.0-alpha.7-bbb' }
const render = (latest: LatestBuild | undefined, sessionActive = false) =>
  renderToStaticMarkup(
    <UpdateNoticeBar
      latest={latest}
      current={current}
      sessionActive={sessionActive}
      onReload={() => {}}
    />,
  )

afterEach(() => vi.unstubAllGlobals())

test('offers a reload when another version is deployed', () => {
  const markup = render(newer)
  expect(markup).toContain('role="status"')
  expect(markup).toContain('(0.1.0-alpha.7)')
  expect(markup).toContain('>Reload</button>')
})

test('offers a reload for a new build of the same version, without repeating the number', () => {
  const markup = render({ ...current, buildId: '0.1.0-alpha.6-ccc' })
  expect(markup).toContain('>Reload</button>')
  expect(markup).not.toContain('alpha.6')
})

test('shows nothing for the current build or while the build is unknown', () => {
  expect(render(current)).toBe('')
  expect(render(undefined)).toBe('')
})

test('waits until an unfinished session has ended', () => {
  expect(render(newer, true)).toBe('')
})

test('reads the deployed build past the browser cache', async () => {
  const fetch = vi.fn(async () => Response.json({ ...newer, extra: 1 }))
  vi.stubGlobal('fetch', fetch)
  await expect(fetchLatestBuild()).resolves.toEqual(newer)
  expect(fetch).toHaveBeenCalledWith('/build.json', { cache: 'no-store' })
})

test.each([
  ['a missing file', () => new Response('', { status: 404 })],
  ['the app page', () => new Response('<!doctype html>')],
  ['another document', () => Response.json({ name: 'CoreGrind' })],
  ['an empty document', () => Response.json(null)],
])('does not take %s for a build', async (_, respond) => {
  vi.stubGlobal('fetch', async () => respond())
  await expect(fetchLatestBuild()).rejects.toThrow()
})
