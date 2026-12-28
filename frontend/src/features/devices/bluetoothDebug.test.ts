import { afterEach, expect, it, vi } from 'vitest'
import { BluetoothDebugRecording } from './bluetoothDebug'
import { buildInfo } from '../../app/buildInfo'
import { AccountError } from '../../api/account'

type Outbox = NonNullable<
  ConstructorParameters<typeof BluetoothDebugRecording>[0]
>
type Batch = Parameters<Outbox['save']>[0]

function fixture() {
  const batches = new Map<string, Batch>()
  const network = {
    onLine: false,
    locks: {
      request: async (
        _name: string,
        _options: unknown,
        action: (lock: object) => Promise<void>,
      ) => action({}),
    },
  }
  vi.stubGlobal('navigator', network)
  const outbox: Outbox = {
    save: async (batch) => {
      batches.set(batch.id, batch)
    },
    list: async (owner) =>
      [...batches.values()].filter((batch) => batch.ownerId === owner),
    remove: async (id) => {
      batches.delete(id)
    },
  }
  const send = vi.fn<(batch: Batch, signal: AbortSignal) => Promise<void>>(
    async () => {},
  )
  const recorder = new BluetoothDebugRecording(outbox, send)
  recorder.setOwner('rider')
  recorder.setAuthenticatedOwner('rider')
  return { recorder, send, network, batches, outbox }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('captures only opted-in workout data and retries the persisted batch after reload', async () => {
  vi.useFakeTimers()
  const { recorder, send, network, batches, outbox } = fixture()
  recorder.beginWorkout('rider', 'activity')
  recorder.record('rider', 'disabled')
  recorder.setPreference('rider', true)
  const payload = Uint8Array.of(255, 0x05, 0x64, 0x00, 255)
  recorder.record('other', 'different account')
  recorder.record(
    'rider',
    'ftms.controlPoint.write',
    { opcode: 5 },
    'private-device-id',
    new DataView(payload.buffer, 1, 3),
  )
  await vi.advanceTimersByTimeAsync(5000)

  const [batch] = batches.values()
  expect(batch.activityId).toBe('activity')
  expect(batch.frontendBuildId).toBe(buildInfo.buildId)
  expect(batch.events).toEqual([
    expect.objectContaining({
      kind: 'ftms.controlPoint.write',
      packetHex: '056400',
      packetBytes: 3,
      device: 1,
    }),
  ])
  expect(JSON.stringify(batch.events)).not.toContain('private-device-id')
  expect(send).not.toHaveBeenCalled()

  const reloaded = new BluetoothDebugRecording(outbox, send)
  network.onLine = true
  reloaded.setAuthenticatedOwner('other')
  reloaded.setPreference('other', true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send).not.toHaveBeenCalled()
  reloaded.setAuthenticatedOwner('rider')
  reloaded.setPreference('rider', true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenCalledExactlyOnceWith(batch, expect.any(AbortSignal))
  expect(batches.size).toBe(0)
})

it('keeps the original batch ID after a server failure and seals the last events on finish', async () => {
  vi.useFakeTimers()
  const { recorder, send, network, batches } = fixture()
  network.onLine = true
  send.mockRejectedValueOnce(new AccountError(503, 'Unavailable'))
  recorder.setPreference('rider', true)
  recorder.beginWorkout('rider', 'activity')
  recorder.record('rider', 'workout.closed')
  recorder.endWorkout('activity')
  recorder.record('rider', 'outside workout')
  await vi.advanceTimersByTimeAsync(0)
  expect(batches.size).toBe(1)
  expect(send).toHaveBeenCalledOnce()
  recorder.retry()
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0])
  expect(send.mock.calls[0][0].events).toHaveLength(1)
  expect(batches.size).toBe(0)
})
