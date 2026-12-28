import { resolveTheme } from './themes'

interface SystemAppearance {
  readonly matches: boolean
  addEventListener(type: 'change', listener: () => void): void
  removeEventListener(type: 'change', listener: () => void): void
}

// No React, storage, network or account dependency. A future owner-scoped
// preference adapter can use setSelection without changing theme resolution.
export function createThemeStore(systemAppearance?: SystemAppearance) {
  const getSystemMode = () =>
    systemAppearance ? (systemAppearance.matches ? 'dark' : 'light') : 'dark'
  let current = resolveTheme(undefined, getSystemMode())
  const listeners = new Set<() => void>()

  function setSelection(selection: unknown) {
    const next = resolveTheme(selection, getSystemMode())
    if (
      next.family === current.family &&
      next.appearance === current.appearance &&
      next.mode === current.mode
    )
      return
    current = next
    listeners.forEach((listener) => listener())
  }

  const onSystemChange = () => setSelection(current)
  systemAppearance?.addEventListener('change', onSystemChange)

  return {
    getSnapshot: () => current,
    setSelection,
    reset: () => setSelection(undefined),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      systemAppearance?.removeEventListener('change', onSystemChange)
      listeners.clear()
    },
  }
}
