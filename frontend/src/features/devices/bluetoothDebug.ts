import { AccountError } from '../../api/account'
import { uploadActivityBluetoothDebug } from '../../api/activities'
import { buildInfo } from '../../app/buildInfo'

type DebugFields = Record<string, string | number | boolean | null | undefined>
export type BluetoothTrace = (
  kind: string,
  fields?: DebugFields,
  packet?: DataView | Uint8Array,
) => void

export type BluetoothDebugEvent = {
  timestampUtc: string
  monotonicMilliseconds: number
  capture: string
  kind: string
  device?: number
  fields?: DebugFields
  packetHex?: string
  packetBytes?: number
}

type Batch = {
  ownerId: string
  activityId: string
  id: string
  createdAt: string
  events: BluetoothDebugEvent[]
  frontendBuildId?: string
}

type Outbox = {
  save: (batch: Batch) => Promise<void>
  list: (ownerId: string) => Promise<Batch[]>
  remove: (id: string) => Promise<void>
}
const batchSize = 128
const flushMilliseconds = 5000
let database: Promise<IDBDatabase> | undefined

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('coregrind-bluetooth-debug', 1)
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore('batches', { keyPath: 'id' })
        .createIndex('owner', ['ownerId', 'createdAt'])
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch((error: unknown) => {
    database = undefined
    throw error
  })
  return database
}

async function transaction<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('batches', mode)
    const request = action(tx.objectStore('batches'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

const browserOutbox: Outbox = {
  save: async (batch) => {
    await transaction('readwrite', (store) => store.put(batch))
  },
  list: (ownerId) =>
    transaction('readonly', (store) =>
      store
        .index('owner')
        .getAll(IDBKeyRange.bound([ownerId, ''], [ownerId, '\uffff']), 16),
    ),
  remove: (id) => transaction('readwrite', (store) => store.delete(id)),
}

const upload = (batch: Batch, signal: AbortSignal) =>
  uploadActivityBluetoothDebug(
    batch.ownerId,
    batch.activityId,
    batch.id,
    batch.events,
    signal,
    batch.frontendBuildId,
  )

export class BluetoothDebugRecording {
  private owner: string | null = null
  private authenticatedOwner: string | null = null
  private enabledOwner: string | null = null
  private activityId: string | null = null
  private capture = ''
  private devices = new Map<string, number>()
  private events: BluetoothDebugEvent[] = []
  private pending = new Map<string, Batch>()
  private timer?: ReturnType<typeof setTimeout>
  private saving = false
  private controller?: AbortController
  private syncRequested = false

  constructor(
    private outbox = browserOutbox,
    private send = upload,
  ) {}

  setAuthenticatedOwner(ownerId: string | null) {
    if (ownerId === this.authenticatedOwner) return
    this.authenticatedOwner = ownerId
    this.controller?.abort()
    void this.sync()
  }

  setPreference(ownerId: string, enabled: boolean) {
    if (!enabled && this.enabledOwner !== ownerId) return
    this.enabledOwner = enabled ? ownerId : null
    if (!enabled) {
      this.flush()
      this.controller?.abort()
    } else {
      this.retry()
    }
  }

  setOwner(ownerId: string | null) {
    if (ownerId === this.owner) return
    if (this.enabledOwner === this.owner && this.enabledOwner !== ownerId)
      this.enabledOwner = null
    this.endWorkout()
    this.owner = ownerId
  }

  beginWorkout(ownerId: string, activityId: string) {
    if (ownerId !== this.owner || activityId === this.activityId) return
    this.endWorkout()
    this.activityId = activityId
    this.capture = crypto.randomUUID()
    this.devices.clear()
  }

  endWorkout(activityId?: string) {
    if (activityId && activityId !== this.activityId) return
    this.flush()
    this.activityId = null
  }

  record(
    ownerId: string | null,
    kind: string,
    fields?: DebugFields,
    deviceId?: string,
    packet?: DataView | Uint8Array,
  ) {
    if (
      !ownerId ||
      ownerId !== this.owner ||
      ownerId !== this.enabledOwner ||
      !this.activityId
    )
      return
    let device: number | undefined
    if (deviceId) {
      device = this.devices.get(deviceId) ?? this.devices.size + 1
      this.devices.set(deviceId, device)
    }
    let packetHex: string | undefined
    if (packet && packet.byteLength <= 512) {
      const bytes = new Uint8Array(
        packet.buffer,
        packet.byteOffset,
        Math.min(packet.byteLength, 64),
      )
      packetHex = Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
    }
    this.events.push({
      timestampUtc: new Date().toISOString(),
      monotonicMilliseconds: performance.now(),
      capture: this.capture,
      kind,
      device,
      fields,
      packetHex,
      packetBytes: packetHex === undefined ? undefined : packet?.byteLength,
    })
    if (this.events.length >= batchSize) this.flush()
    else this.timer ??= setTimeout(this.flush, flushMilliseconds)
  }

  flush = () => {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.owner && this.activityId && this.events.length) {
      const id = crypto.randomUUID()
      this.pending.set(id, {
        ownerId: this.owner,
        activityId: this.activityId,
        id,
        createdAt: this.events[0].timestampUtc,
        events: this.events,
        frontendBuildId: buildInfo.buildId,
      })
      this.events = []
      if (this.pending.size > 32)
        this.pending.delete(this.pending.keys().next().value!)
    }
    void this.persist()
  }

  retry = () => {
    this.flush()
    void this.sync()
  }

  private async persist() {
    if (this.saving || !this.pending.size) return
    this.saving = true
    try {
      for (const [id, batch] of this.pending) {
        await this.outbox.save(batch)
        this.pending.delete(id)
      }
    } catch {
      // Keep a small in-memory queue if browser storage is temporarily unavailable.
    } finally {
      this.saving = false
    }
    await this.sync()
  }

  private async sync() {
    const ownerId = this.authenticatedOwner
    if (
      !ownerId ||
      ownerId !== this.enabledOwner ||
      !navigator.onLine ||
      !navigator.locks
    )
      return
    if (this.controller) {
      this.syncRequested = true
      return
    }
    const controller = new AbortController()
    this.controller = controller
    try {
      await navigator.locks.request(
        'coregrind-bluetooth-debug:' + ownerId,
        { ifAvailable: true },
        async (lock) => {
          if (!lock || controller.signal.aborted) return
          const batches = await this.outbox.list(ownerId)
          for (const batch of batches) {
            if (controller.signal.aborted) return
            try {
              await this.send(
                batch,
                AbortSignal.any([
                  controller.signal,
                  AbortSignal.timeout(10_000),
                ]),
              )
            } catch (error) {
              // Terminal per-batch validation or quota failures cannot be recovered by retry.
              if (
                !(error instanceof AccountError) ||
                ![400, 413].includes(error.status)
              )
                return
            }
            await this.outbox.remove(batch.id)
          }
        },
      )
    } catch {
      // Connectivity and diagnostic storage failures do not affect the ride.
    } finally {
      this.controller = undefined
      if (this.syncRequested) {
        this.syncRequested = false
        void this.sync()
      }
    }
  }
}

export const bluetoothDebug = new BluetoothDebugRecording()
