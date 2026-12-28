import { afterEach, expect, it, vi } from 'vitest'
import { ConnectionDiagnostics } from './connectionDiagnostics'
import { buildInfo } from '../../app/buildInfo'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('holds Bluetooth failures while offline and uploads structured reports on reconnect', async () => {
  const network = { onLine: false }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
    url === '/api/v1/account/csrf'
      ? Response.json({ token: 'test-token' })
      : new Response(null, { status: 204 }),
  )
  vi.stubGlobal('navigator', network)
  vi.stubGlobal('fetch', fetch)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const diagnostics = new ConnectionDiagnostics()
  diagnostics.setOwner('rider')
  const issue = {
    kind: 'ftmsAckTimeout',
    profile: 'fitnessMachine',
    opcode: 5,
  } as const
  diagnostics.record('rider', issue, 'test-session')
  expect(fetch).not.toHaveBeenCalled()
  expect(warn).toHaveBeenCalledExactlyOnceWith('[CoreGrind Bluetooth]', {
    ...issue,
    occurredAtUtc: expect.any(String),
    frontendBuildId: buildInfo.buildId,
  })

  network.onLine = true
  await diagnostics.flush()
  const [url, request] = fetch.mock.calls[1]
  expect(url).toBe('/api/v1/account/connection-diagnostics')
  expect(request?.headers).toMatchObject({
    'X-CSRF-TOKEN': 'test-token',
    'X-CoreGrind-Owner': 'rider',
  })
  expect(JSON.parse(request?.body as string)).toEqual({
    events: [
      {
        ...issue,
        eventId: expect.any(String),
        occurredAtUtc: warn.mock.calls[0][1].occurredAtUtc,
        sessionId: 'test-session',
        frontendBuildId: buildInfo.buildId,
      },
    ],
  })
})

it('keeps the same report ID and occurrence time when an upload is retried', async () => {
  const network = { onLine: false }
  const bodies: string[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, request) => {
    if (url === '/api/v1/account/csrf')
      return Response.json({ token: 'test-token' })
    bodies.push(request?.body as string)
    return new Response(null, { status: bodies.length === 1 ? 503 : 204 })
  })
  vi.stubGlobal('navigator', network)
  vi.stubGlobal('fetch', fetch)
  const diagnostics = new ConnectionDiagnostics()
  diagnostics.setOwner('rider')
  diagnostics.record('rider', { kind: 'linkLost' })

  network.onLine = true
  await diagnostics.flush()
  await diagnostics.flush()
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toBe(bodies[0])
})

it('discards an old account report even if the account switches during a token request', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  let issueToken!: (response: Response) => void
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        issueToken = resolve
      }),
  )
  vi.stubGlobal('fetch', fetch)
  const diagnostics = new ConnectionDiagnostics()
  diagnostics.setOwner('rider')
  diagnostics.record('rider', { kind: 'linkLost' })
  diagnostics.setOwner('other-rider')
  issueToken(Response.json({ token: 'test-token' }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  diagnostics.record('rider', { kind: 'linkLost' })
  await diagnostics.flush()
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/account/csrf',
    expect.anything(),
  )
})
