import { mutateAccount } from '../../api/account'

const reportIntervalMs = 15 * 60_000
const retryIntervalMs = 60_000

export function trackLastActive(owner: string): () => void {
  const lifetime = new AbortController()
  let nextAttempt = 0
  let inFlight = false

  const report = async () => {
    const now = performance.now()
    if (
      document.visibilityState !== 'visible' ||
      navigator.onLine === false ||
      now < nextAttempt ||
      inFlight
    )
      return

    inFlight = true
    nextAttempt = now + retryIntervalMs
    try {
      await mutateAccount('last-active', 'POST', undefined, undefined, {
        owner,
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(8000)]),
      })
      nextAttempt = performance.now() + reportIntervalMs
    } catch {
      // Accounting is best effort. A later interaction can retry independently.
    } finally {
      inFlight = false
    }
  }

  const listeners = { signal: lifetime.signal, passive: true }
  document.addEventListener('visibilitychange', report, listeners)
  window.addEventListener('focus', report, listeners)
  window.addEventListener('online', report, listeners)
  window.addEventListener('pointerdown', report, listeners)
  window.addEventListener('keydown', report, listeners)
  void report()
  return () => lifetime.abort()
}
