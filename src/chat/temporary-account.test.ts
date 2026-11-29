/** 账户身份由已鉴权服务端提供；换令牌不换任务，换账户必须隔离。 */
import { expect, it, vi } from 'vitest'
import { Diagnostics } from '@/zotero/diagnostics'
import type { ZoteroLike } from '@/zotero/runtime'
import { forgetTemporaryAccount, resolveTemporaryAccount, temporaryAccountCapability } from './temporary-account'
import { requestHash } from './temporary-request-store'

it('keeps one owner across token renewal but separates another owner and server', async () => {
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => new Response(null, { headers: {
    'x-jadense-temporary-protocol': '1',
    'x-jadense-temporary-account': String(new Headers(init?.headers).get('authorization')).includes('other') ? 'owner-b' : 'owner-a',
  } }))
  const before = await resolveTemporaryAccount({ baseUrl: 'https://account.test/', token: 'before', fetchImpl })
  expect(await resolveTemporaryAccount({ baseUrl: 'https://account.test', token: 'after', fetchImpl })).toEqual(before)
  expect(await resolveTemporaryAccount({ baseUrl: 'https://account.test', token: 'other', fetchImpl })).not.toEqual(before)
  expect(await resolveTemporaryAccount({ baseUrl: 'https://another.test', token: 'after', fetchImpl })).not.toEqual(before)
  expect(before.verified).toBe(true)
})

it('keeps legacy token-scoped identity without inventing verified ownership', async () => {
  const fetchImpl = vi.fn(async () => new Response(null, { headers: { 'x-jadense-temporary-protocol': '1' } }))
  expect(await resolveTemporaryAccount({ baseUrl: 'https://old.test', token: 'synthetic', fetchImpl })).toEqual({
    account: await requestHash('https://old.test\nsynthetic'), verified: false,
  })
})

it('does not turn an authorization failure or offline probe into another account', async () => {
  await expect(resolveTemporaryAccount({ baseUrl: 'https://denied.test', token: 'synthetic',
    fetchImpl: async () => Response.json({ error: 'denied' }, { status: 401 }) })).rejects.toMatchObject({ status: 401 })
  await expect(resolveTemporaryAccount({ baseUrl: 'https://offline.test', token: 'synthetic',
    fetchImpl: async () => { throw new TypeError('offline') } })).rejects.toThrow('offline')
})

it('coalesces concurrent HEAD probes into one request and isolates per-caller cancellation', async () => {
  let resolveFetch!: (response: Response) => void
  let fetchStarted!: () => void
  const started = new Promise<void>(resolve => { fetchStarted = resolve })
  const fetchImpl = vi.fn(() => {
    fetchStarted()
    return new Promise<Response>(resolve => { resolveFetch = resolve })
  })
  const host = {} as ZoteroLike
  const firstAbort = new AbortController()
  const secondAbort = new AbortController()

  const first = temporaryAccountCapability({ baseUrl: 'https://singleflight.test', token: 'tok', host, fetchImpl, signal: firstAbort.signal })
  const second = temporaryAccountCapability({ baseUrl: 'https://singleflight.test', token: 'tok', host, fetchImpl, signal: secondAbort.signal })
  await started

  // 取消第一个调用方时，第二个调用方仍继续等待同一在途请求。
  firstAbort.abort(new DOMException('caller 1 cancelled', 'AbortError'))
  await expect(first).rejects.toThrow(/caller 1 cancelled|aborted/i)

  resolveFetch(new Response(null, { headers: { 'x-jadense-temporary-protocol': '1', 'x-jadense-temporary-account': 'owner-sf' } }))
  const capability = await second
  expect(capability.verified).toBe(true)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})

it('shares capability cache across distinct fetch implementations via host and clears on forget', async () => {
  const host = {} as ZoteroLike
  const fetchA = vi.fn(async () => new Response(null, { headers: { 'x-jadense-temporary-protocol': '1', 'x-jadense-temporary-account': 'owner-host' } }))
  const fetchB = vi.fn(async () => new Response(null, { headers: { 'x-jadense-temporary-protocol': '1', 'x-jadense-temporary-account': 'owner-host-2' } }))

  const a = await temporaryAccountCapability({ baseUrl: 'https://shared-host.test', token: 'tok', host, fetchImpl: fetchA })
  const b = await temporaryAccountCapability({ baseUrl: 'https://shared-host.test', token: 'tok', host, fetchImpl: fetchB })
  expect(b.account).toBe(a.account)
  expect(fetchA).toHaveBeenCalledTimes(1)
  expect(fetchB).not.toHaveBeenCalled()

  await forgetTemporaryAccount({ baseUrl: 'https://shared-host.test', token: 'tok', host })
  await temporaryAccountCapability({ baseUrl: 'https://shared-host.test', token: 'tok', host, fetchImpl: fetchB })
  expect(fetchB).toHaveBeenCalledTimes(1)
})

it('retries transient 500/503 HEAD probes up to twice and records diagnostic events', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const diag = new Diagnostics({ IOUtils: undefined, PathUtils: undefined })
    const trace = diag.start({ feature: 'figure' })
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 500, headers: { 'x-request-id': 'req-1' } }))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'x-request-id': 'req-2' } }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'x-jadense-temporary-protocol': '1', 'x-jadense-temporary-account': 'owner-retry' } }))

    const pending = temporaryAccountCapability({ baseUrl: 'https://retry-ok.test', token: 'tok', fetchImpl, diagnostic: trace })
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(300)
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    await vi.advanceTimersByTimeAsync(800)
    const capability = await pending
    expect(capability.verified).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(trace.row.events.filter(e => e.stage === 'capability_probe_retry').map(e => e.status)).toEqual([500, 503])
  } finally {
    vi.useRealTimers()
  }
})

it('never retries 401/403/404 and records failure metadata in diagnostics', async () => {
  for (const status of [401, 403, 404]) {
    const diag = new Diagnostics({ IOUtils: undefined, PathUtils: undefined })
    const trace = diag.start({ feature: 'chat' })
    const fetchImpl = vi.fn(async () => Response.json(
      { code: 'UNAUTHORIZED', error: 'denied' },
      { status, headers: { 'x-request-id': `req-${status}`, 'x-diagnostic-id': `diag-${status}` } },
    ))
    await expect(temporaryAccountCapability({
      baseUrl: `https://no-retry-${status}.test`,
      token: 'tok',
      fetchImpl,
      diagnostic: trace,
    })).rejects.toMatchObject({ status, requestId: `req-${status}`, diagnosticId: `diag-${status}` })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(trace.row.firstError).toMatchObject({ stage: 'capability_probe', status })
    expect(trace.row.context.requestId).toBe(`req-${status}`)
    expect(trace.row.context.diagnosticId).toBe(`diag-${status}`)
  }
})

it('aborts retry backoff immediately when caller signal cancels', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 }))
    const pending = temporaryAccountCapability({
      baseUrl: 'https://abort-backoff.test',
      token: 'tok',
      fetchImpl,
      signal: controller.signal,
    })
    const handled = expect(pending).rejects.toThrow(/aborted|Abort/i)
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    controller.abort()
    await handled
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})
