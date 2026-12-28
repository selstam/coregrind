import { expect, it, vi } from 'vitest'
import { installStaleBuildReload } from './staleBuildReload'

function setup(start = 100_000) {
  const target = new EventTarget()
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
  let time = start
  const reload = vi.fn()
  installStaleBuildReload(target, storage, reload, () => time)
  const fail = () => {
    const event = new Event('vite:preloadError', { cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { fail, reload, advance: (ms: number) => (time += ms) }
}

it('reloads once when a page chunk from an old build is missing', () => {
  const page = setup()
  expect(page.fail()).toBe(true)
  expect(page.reload).toHaveBeenCalledOnce()
})

it('leaves a repeated failure to the error page instead of reloading in a loop', () => {
  const page = setup()
  page.fail()
  page.advance(2_000)
  expect(page.fail()).toBe(false)
  expect(page.reload).toHaveBeenCalledOnce()
  page.advance(10_000)
  expect(page.fail()).toBe(true)
  expect(page.reload).toHaveBeenCalledTimes(2)
})

it('does not reload when session storage is unavailable', () => {
  const target = new EventTarget()
  const reload = vi.fn()
  installStaleBuildReload(
    target,
    {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    },
    reload,
  )
  target.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))
  expect(reload).not.toHaveBeenCalled()
})
