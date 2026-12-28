import { describe, expect, it, vi } from 'vitest'
import { createThemeStore } from './themeStore'

function systemAppearance(initialDark: boolean) {
  let dark = initialDark
  const listeners = new Set<() => void>()
  return {
    get matches() {
      return dark
    },
    addEventListener(_type: 'change', listener: () => void) {
      listeners.add(listener)
    },
    removeEventListener(_type: 'change', listener: () => void) {
      listeners.delete(listener)
    },
    change(isDark: boolean) {
      dark = isDark
      listeners.forEach((listener) => listener())
    },
  }
}

describe('theme selection lifecycle', () => {
  it('follows OS changes in system mode and retains the selected family', () => {
    const system = systemAppearance(false)
    const store = createThemeStore(system)
    const changed = vi.fn()
    store.subscribe(changed)
    store.setSelection({ family: 'alpine', appearance: 'system' })
    system.change(true)
    expect(store.getSnapshot()).toMatchObject({
      family: 'alpine',
      appearance: 'system',
      mode: 'dark',
    })
    expect(changed).toHaveBeenCalledTimes(2)
    store.dispose()
  })

  it('ignores OS changes for an explicit appearance and restores dark defaults on a light OS', () => {
    const system = systemAppearance(true)
    const store = createThemeStore(system)
    store.setSelection({ family: 'industrial', appearance: 'light' })
    const snapshot = store.getSnapshot()
    system.change(false)
    expect(store.getSnapshot()).toBe(snapshot)
    store.reset()
    expect(store.getSnapshot()).toMatchObject({
      family: 'coregrind',
      appearance: 'dark',
      mode: 'dark',
    })
    store.dispose()
  })

  it('keeps snapshot identity for unchanged selections and removes subscriptions', () => {
    const store = createThemeStore()
    const changed = vi.fn()
    const unsubscribe = store.subscribe(changed)
    const initial = store.getSnapshot()
    store.setSelection(undefined)
    expect(store.getSnapshot()).toBe(initial)
    expect(changed).not.toHaveBeenCalled()
    unsubscribe()
    store.setSelection({ family: 'alpine', appearance: 'light' })
    expect(changed).not.toHaveBeenCalled()
    store.dispose()
  })

  it('removes its media listener on disposal', () => {
    const system = systemAppearance(false)
    const store = createThemeStore(system)
    store.setSelection({ family: 'coregrind', appearance: 'system' })
    const snapshot = store.getSnapshot()
    store.dispose()
    system.change(true)
    expect(store.getSnapshot()).toBe(snapshot)
  })

  it('uses the dark default if system appearance is unavailable', () => {
    const store = createThemeStore()
    expect(store.getSnapshot()).toMatchObject({
      family: 'coregrind',
      appearance: 'dark',
      mode: 'dark',
    })
    store.dispose()
  })
})
