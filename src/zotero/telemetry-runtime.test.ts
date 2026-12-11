import { afterEach, describe, expect, it, vi } from 'vitest'
import { TELEMETRY_ENDPOINT_PATH, TELEMETRY_SAMPLE_INSTALL_ID } from '@/telemetry/schema'
import {
  recordTelemetryError,
  recordTelemetryFeature,
  startTelemetryRuntime,
  stopTelemetryRuntime,
  type TelemetryHost,
} from './telemetry-runtime'
import {
  buildTelemetrySamplePayload,
  readTelemetryEnabled,
  readTelemetryInstallId,
  readTelemetryLastHeartbeatDay,
  saveTelemetryEnabled,
  TELEMETRY_ENABLED_PREF,
  TELEMETRY_INSTALL_ID_PREF,
} from './telemetry-state'

const UUID_1 = '11111111-1111-4111-8111-111111111111'
const UUID_2 = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_UUID = '99999999-9999-4999-8999-999999999999'

function createHost(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial))
  const observers = new Map<symbol, { key: string; handler: () => void }>()
  const host: TelemetryHost = {
    version: '10.0.8',
    locale: 'zh-CN',
    Prefs: {
      get: (key: string) => store.get(key),
      set: (key: string, value: unknown) => {
        store.set(key, value)
        for (const entry of observers.values()) {
          if (entry.key === key) entry.handler()
        }
      },
      clear: (key: string) => {
        store.delete(key)
        for (const entry of observers.values()) {
          if (entry.key === key) entry.handler()
        }
      },
      registerObserver: (key: string, handler: () => void) => {
        const id = Symbol(key)
        observers.set(id, { key, handler })
        return id
      },
      unregisterObserver: (id: unknown) => {
        if (typeof id === 'symbol') observers.delete(id)
      },
    },
  }
  return { host, store }
}

const activeHosts: TelemetryHost[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const host of activeHosts.splice(0)) {
    await stopTelemetryRuntime(host)
  }
})

describe('telemetry runtime lifecycle and opt-in guarantees', () => {
  it('stays completely silent by default: zero network requests and no install ID created', async () => {
    const { host } = createHost({
      'extensions.jadenseInZotero.accountInstallId': ACCOUNT_UUID,
      'extensions.jadenseInZotero.baseUrl': 'https://jadense.cn',
    })
    activeHosts.push(host)
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const runtime = startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      startupDelayMs: 10,
      randomUUID: () => UUID_1,
    })

    expect(readTelemetryEnabled(host)).toBe(false)
    recordTelemetryFeature(host, { feature: 'selection_translation', outcome: 'success', mode: 'machine', elapsedMs: 600 })
    recordTelemetryError(host, { feature: 'paper_chat', stage: 'dispatch', error: Object.assign(new Error('secret'), { code: 'NETWORK_ERROR' }) })
    await runtime.flushNow()

    const preview = buildTelemetrySamplePayload(host, { pluginVersion: '1.0.1' })
    expect(preview.installId).toBe(TELEMETRY_SAMPLE_INSTALL_ID)
    expect(readTelemetryInstallId(host)).toBe('')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends anonymous heartbeat, feature usage, and sanitized errors after opt-in without credentials or account ID', async () => {
    let now = Date.parse('2026-12-11T08:00:00.000Z')
    const { host } = createHost({
      'extensions.jadenseInZotero.accountInstallId': ACCOUNT_UUID,
      'extensions.jadenseInZotero.baseUrl': 'https://jadense.cn',
    })
    activeHosts.push(host)
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    const runtime = startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
      randomUUID: () => UUID_1,
      startupDelayMs: 60_000,
    })

    expect(await saveTelemetryEnabled(host, true)).toBe(true)
    recordTelemetryFeature(host, { feature: 'paper_chat', outcome: 'success', mode: 'ai_byok', elapsedMs: 2_300 })
    recordTelemetryFeature(host, { feature: 'paper_chat', outcome: 'success', mode: 'ai_byok', elapsedMs: 3_100 })
    recordTelemetryError(host, {
      feature: 'pdf_translation',
      stage: 'provider_failed',
      error: Object.assign(new Error('Bearer sk-secret-token /home/user/doc.pdf'), { code: 'RATE_LIMITED', status: 429 }),
      elapsedMs: 9_000,
    })

    expect(await runtime.flushNow()).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`https://jadense.cn${TELEMETRY_ENDPOINT_PATH}`)
    expect(new Headers(init.headers).get('authorization')).toBeNull()
    const body = JSON.parse(String(init.body))
    expect(body.installId).toBe(UUID_1)
    expect(body.installId).not.toBe(ACCOUNT_UUID)
    expect(String(init.body)).not.toContain('sk-secret-token')
    expect(String(init.body)).not.toContain('/home/user/doc.pdf')
    expect(body.events).toEqual([
      { type: 'heartbeat', at: '2026-12-11T08:00:00.000Z', day: '2026-12-11' },
      { type: 'feature_usage', at: '2026-12-11T08:00:00.000Z', feature: 'paper_chat', outcome: 'success', mode: 'ai_byok', durationBucket: '1s_5s', count: 2 },
      { type: 'error_summary', at: '2026-12-11T08:00:00.000Z', feature: 'pdf_translation', stage: 'provider_failed', errorCode: 'RATE_LIMITED', httpStatus: 429, durationBucket: '5s_30s', count: 1 },
    ])
    expect(readTelemetryLastHeartbeatDay(host)).toBe('2026-12-11')

    // Same UTC day does not re-send heartbeat when flushing again with a new feature event
    now += 60_000
    recordTelemetryFeature(host, { feature: 'ocr', outcome: 'success', mode: 'local', elapsedMs: 400 })
    expect(await runtime.flushNow()).toBe(true)
    const secondBody = JSON.parse(String((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body))
    expect(secondBody.events.some((event: { type: string }) => event.type === 'heartbeat')).toBe(false)
  })

  it('aborts in-flight upload, clears install ID, and rotates ID on re-enable when user opts out', async () => {
    const ids = [UUID_1, UUID_2]
    let index = 0
    const { host, store } = createHost({ [TELEMETRY_ENABLED_PREF]: true })
    activeHosts.push(host)

    let aborted = false
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    }))

    const runtime = startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      randomUUID: () => ids[index++] ?? UUID_2,
      startupDelayMs: 60_000,
    })

    const pending = runtime.flushNow()
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    expect(readTelemetryInstallId(host)).toBe(UUID_1)

    expect(await saveTelemetryEnabled(host, false)).toBe(true)
    expect(await pending).toBe(false)
    expect(aborted).toBe(true)
    expect(readTelemetryInstallId(host)).toBe('')
    expect(store.get(TELEMETRY_INSTALL_ID_PREF)).toBe('')

    // Re-enabling generates a fresh unlinkable UUID
    const fetchOk = vi.fn(async () => new Response(null, { status: 204 }))
    await stopTelemetryRuntime(host)
    const nextRuntime = startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchOk as unknown as typeof fetch,
      randomUUID: () => ids[index++] ?? UUID_2,
      startupDelayMs: 60_000,
    })
    expect(await saveTelemetryEnabled(host, true)).toBe(true)
    expect(await nextRuntime.flushNow()).toBe(true)
    expect(readTelemetryInstallId(host)).toBe(UUID_2)
  })

  it('backs off on 5xx, restores batch for retry, and drops non-retryable 4xx batches', async () => {
    let now = Date.parse('2026-12-11T09:00:00.000Z')
    const { host } = createHost({ [TELEMETRY_ENABLED_PREF]: true })
    activeHosts.push(host)

    const statuses = [503, 204, 400]
    const fetchImpl = vi.fn(async () => new Response(null, { status: statuses.shift() ?? 204 }))
    const runtime = startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
      randomUUID: () => UUID_1,
      startupDelayMs: 60_000,
      baseBackoffMs: 10_000,
    })

    recordTelemetryFeature(host, { feature: 'classification', outcome: 'success', mode: 'ai_byok', elapsedMs: 1_500 })
    expect(await runtime.flushNow()).toBe(false)
    // Blocked while inside backoff window
    expect(await runtime.flushNow()).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    // After backoff expires, restored batch succeeds
    now += 10_000
    expect(await runtime.flushNow()).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const retriedBody = JSON.parse(String((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body))
    expect(retriedBody.events.some((event: { feature?: string }) => event.feature === 'classification')).toBe(true)

    // Non-retryable 400 drops batch cleanly
    recordTelemetryFeature(host, { feature: 'citation_lineage', outcome: 'success', mode: 'online', elapsedMs: 900 })
    expect(await runtime.flushNow()).toBe(false)
    expect(await runtime.flushNow()).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('performs bounded best-effort flush on stop without throwing when offline', async () => {
    const { host } = createHost({ [TELEMETRY_ENABLED_PREF]: true })
    activeHosts.push(host)
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))
    startTelemetryRuntime(host, {
      pluginVersion: '1.0.1',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      randomUUID: () => UUID_1,
      startupDelayMs: 60_000,
      shutdownTimeoutMs: 500,
    })

    recordTelemetryFeature(host, { feature: 'frontier_radar', outcome: 'success', mode: 'offline_demo', elapsedMs: 500 })
    await stopTelemetryRuntime(host)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(host.__jadenseTelemetry).toBeUndefined()
  })
})
