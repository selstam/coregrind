const reloadKey = 'coregrind:stale-build-reload'
const retryAfterMilliseconds = 10_000

/**
 * After a deploy, a tab that is still running the previous build asks for page chunks that
 * no longer exist. Vite reports that as `vite:preloadError`; reloading picks up the new
 * build. A ride in progress and unsaved edits keep their own `beforeunload` prompts, so the
 * reload cannot discard them silently. If the page fails again soon after reloading, the
 * error is left to the router's error page instead of reloading in a loop.
 */
export function installStaleBuildReload(
  target: Pick<Window, 'addEventListener'> = window,
  storage: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage,
  reload: () => void = () => window.location.reload(),
  now: () => number = Date.now,
) {
  const lastReload = () => {
    try {
      return Number(storage.getItem(reloadKey)) || 0
    } catch {
      return null
    }
  }
  target.addEventListener('vite:preloadError', (event) => {
    const last = lastReload()
    if (last === null || now() - last < retryAfterMilliseconds) return
    try {
      storage.setItem(reloadKey, String(now()))
    } catch {
      return
    }
    event.preventDefault()
    reload()
  })
}
