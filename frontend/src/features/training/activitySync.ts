import { isFinalSession } from '@coregrind/workout-core'
import { uploadActivity } from '../../api/activities'
import { AccountError } from '../../api/account'
import {
  findLocalSession,
  listLocalSessions,
  removeSyncedLocalSession,
} from './storage'
import { withInactiveRecording } from './sessionLocks'

export type SyncStatus = {
  state: 'unsynced' | 'syncing' | 'synced' | 'failed'
  error?: string
  needsSignIn?: boolean
}
const unsynced: SyncStatus = { state: 'unsynced' }

/** Background outbox; never participates in workout execution or local durability. */
class ActivitySynchronizer {
  private owner: string | null = null
  private generation = 0
  private running = false
  private controller: AbortController | null = null
  private states = new Map<string, SyncStatus>()
  private listeners = new Set<() => void>()
  error = ''
  constructor() {
    window.addEventListener('online', () => this.retry())
    window.addEventListener('coregrind:local-activities-changed', () =>
      this.schedule(),
    )
    window.addEventListener('coregrind:account-ended', () =>
      this.setOwner(null),
    )
    setInterval(() => this.schedule(), 30_000)
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  status = (owner: string, id: string) =>
    this.states.get(`${owner}/${id}`) ?? unsynced
  private emit() {
    this.listeners.forEach((listener) => listener())
    window.dispatchEvent(new Event('coregrind:activity-sync-changed'))
  }
  private statusChanged(owner: string, id: string, status: SyncStatus) {
    this.states.set(`${owner}/${id}`, status)
    this.emit()
  }
  setOwner(owner: string | null) {
    if (owner === this.owner) return
    this.owner = owner
    this.generation++
    this.controller?.abort()
    this.states.clear()
    this.error = ''
    this.emit()
    this.schedule()
  }
  retry = () => {
    this.error = ''
    this.schedule()
  }
  private schedule() {
    setTimeout(() => {
      void this.run()
    }, 0)
  }
  private async run() {
    if (this.running || !this.owner || !navigator.onLine || !navigator.locks)
      return
    this.running = true
    const owner = this.owner,
      generation = this.generation
    const valid = () => this.owner === owner && this.generation === generation
    try {
      await navigator.locks.request(
        `coregrind-activity-sync:${owner}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock || !valid()) return
          const records = (await listLocalSessions(owner)).filter((r) =>
            isFinalSession(r.snapshot.status),
          )
          for (const candidate of records) {
            if (!valid()) break
            try {
              await withInactiveRecording(owner, candidate.id, async () => {
                if (!valid()) return
                const record = await findLocalSession(owner, candidate.id)
                if (!record || !isFinalSession(record.snapshot.status)) return
                this.controller = new AbortController()
                const signal = AbortSignal.any([
                  this.controller.signal,
                  AbortSignal.timeout(60_000),
                ])
                this.statusChanged(owner, record.id, { state: 'syncing' })
                await uploadActivity(record, signal)
                if (!valid()) return
                await removeSyncedLocalSession(record)
                if (valid())
                  this.statusChanged(owner, record.id, { state: 'synced' })
              })
            } catch (error) {
              if (valid())
                this.statusChanged(owner, candidate.id, {
                  state: 'failed',
                  error: (error as Error).message,
                  needsSignIn:
                    error instanceof AccountError && error.status === 401,
                })
            } finally {
              this.controller = null
            }
          }
        },
      )
    } catch (error) {
      if (valid()) {
        this.error = (error as Error).message
        this.emit()
      }
    } finally {
      this.running = false
      // Local cleanup emits a change too. Do not retry failures in a tight loop.
      if (!valid() && this.owner) this.schedule()
    }
  }
}
export const activitySync: ActivitySynchronizer =
  import.meta.hot?.data.activitySync ?? new ActivitySynchronizer()
if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.activitySync = activitySync
  })
