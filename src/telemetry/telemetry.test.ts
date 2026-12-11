import { describe, expect, it, vi } from 'vitest'
import { TelemetryBatcher } from './batch'
import {
  buildTelemetryPayload,
  createErrorSummaryEvent,
  createFeatureUsageEvent,
  createHeartbeatEvent,
  extractSafeErrorFields,
  sanitizeEnvironment,
  sanitizeErrorCode,
  sanitizeStage,
  serializeTelemetryPayload,
  TELEMETRY_ENDPOINT_PATH,
  TELEMETRY_MAX_COUNT,
  TELEMETRY_SCHEMA_VERSION,
  toDurationBucket,
  truncateToUtcMinute,
} from './schema'
import { isAllowedTelemetryBaseUrl, parseRetryAfterMs, sendTelemetryBatch } from './transport'

const SAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000'

describe('telemetry schema and sanitization', () => {
  it('quantizes durations and truncates timestamps to UTC minutes', () => {
    expect(toDurationBucket(-1)).toBeUndefined()
    expect(toDurationBucket(Number.NaN)).toBeUndefined()
    expect(toDurationBucket(0)).toBe('lt_1s')
    expect(toDurationBucket(999)).toBe('lt_1s')
    expect(toDurationBucket(1_000)).toBe('1s_5s')
    expect(toDurationBucket(4_999)).toBe('1s_5s')
    expect(toDurationBucket(5_000)).toBe('5s_30s')
    expect(toDurationBucket(30_000)).toBe('30s_120s')
    expect(toDurationBucket(120_000)).toBe('gt_120s')
    expect(truncateToUtcMinute(Date.parse('2026-12-11T08:12:47.921Z'))).toBe('2026-12-11T08:12:00.000Z')
  })

  it('normalizes environment fields into closed coarse categories and strips noisy suffixes', () => {
    const env = sanitizeEnvironment({
      pluginVersion: '1.0.1-beta.2+localbuild',
      zoteroVersion: '10.0.8+abcdef123 (custom)',
      os: 'Win32',
      arch: 'x86_64',
      uiLocale: 'en-US',
      displayTheme: 'dark',
      ocrEngine: 'siliconflow',
      localOcrReady: true,
      pdfEngineReady: false,
      hasByok: true,
      hasJadenseAccount: false,
      hasSubscription: true,
      selectionTranslationKind: 'machine',
      documentTranslationKind: 'ai',
    })
    expect(env).toEqual({
      pluginVersion: '1.0.1-beta.2',
      zoteroVersion: '10.0.8',
      os: 'windows',
      arch: 'x64',
      uiLocale: 'en-US',
      displayTheme: 'dark',
      engines: {
        ocrEngine: 'cloud',
        localOcrReady: true,
        pdfEngineReady: false,
      },
      connections: {
        hasByok: true,
        hasJadenseAccount: false,
        hasSubscription: true,
        selectionTranslationKind: 'machine',
        documentTranslationKind: 'ai',
      },
    })
  })

  it('never leaks error messages, stacks, secrets, URLs, or local file paths', () => {
    const secretError = Object.assign(
      new Error('Bearer sk-live-secret-123 failed reading C:\\Users\\alice\\paper.pdf from https://private.corp/v1'),
      {
        name: 'ByokResponseError',
        code: 'sk-live-secret-123',
        status: 429,
        stage: 'https://private.corp/v1',
        stack: 'Error at C:\\Users\\alice\\secret.ts:42:1',
        body: 'private paper abstract text',
      },
    )
    const fields = extractSafeErrorFields(secretError)
    expect(fields).toEqual({ errorCode: 'BYOK_RESPONSE_ERROR', httpStatus: 429 })
    expect(sanitizeErrorCode('rate-limited')).toBe('RATE_LIMITED')
    expect(sanitizeErrorCode('sk_live_abc')).toBeUndefined()
    expect(sanitizeErrorCode('Bearer abc')).toBeUndefined()
    expect(sanitizeStage('provider-failed')).toBe('provider_failed')
    expect(sanitizeStage('C:\\Users\\alice\\file.pdf')).toBe('unknown')

    const event = createErrorSummaryEvent({
      feature: 'paper_chat',
      stage: 'provider-failed',
      error: secretError,
      elapsedMs: 2500,
    }, Date.parse('2026-12-11T08:12:47.000Z'))
    expect(event).toEqual({
      type: 'error_summary',
      at: '2026-12-11T08:12:00.000Z',
      feature: 'paper_chat',
      stage: 'provider_failed',
      errorCode: 'BYOK_RESPONSE_ERROR',
      httpStatus: 429,
      durationBucket: '1s_5s',
      count: 1,
    })
    const serialized = JSON.stringify(event)
    expect(serialized).not.toContain('alice')
    expect(serialized).not.toContain('sk-live')
    expect(serialized).not.toContain('private.corp')
    expect(serialized).not.toContain('abstract')
  })

  it('enforces payload byte limits by trimming excess events', () => {
    const env = sanitizeEnvironment({ pluginVersion: '1.0.1', zoteroVersion: '10.0.8', os: 'linux' })
    const events = Array.from({ length: 40 }, (_, i) =>
      createErrorSummaryEvent({
        feature: 'paper_analysis',
        stage: `stage_${i}`,
        errorCode: `ERR_CODE_${i}`,
        elapsedMs: 1200,
      })!,
    )
    const payload = buildTelemetryPayload({ installId: SAMPLE_UUID, environment: env, events })
    const serialized = serializeTelemetryPayload(payload, 900)
    expect(serialized).not.toBeNull()
    expect(serialized!.bytes).toBeLessThanOrEqual(900)
    expect(serialized!.events.length).toBeGreaterThan(0)
    expect(serialized!.events.length).toBeLessThan(events.length)
  })
})

describe('TelemetryBatcher', () => {
  it('coalesces identical feature and error dimensions and bounds entry count', () => {
    const batcher = new TelemetryBatcher(3)
    const t1 = Date.parse('2026-12-11T08:01:10.000Z')
    const t2 = Date.parse('2026-12-11T08:04:40.000Z')
    batcher.add(createHeartbeatEvent(t1))
    batcher.add(createHeartbeatEvent(t2))
    batcher.add(createFeatureUsageEvent({ feature: 'selection_translation', outcome: 'success', mode: 'machine', elapsedMs: 500 }, t1)!)
    batcher.add(createFeatureUsageEvent({ feature: 'selection_translation', outcome: 'success', mode: 'machine', elapsedMs: 800, count: 2 }, t2)!)
    batcher.add(createErrorSummaryEvent({ feature: 'ocr', stage: 'local_ocr', errorCode: 'OCR_TIMEOUT' }, t1)!)
    expect(batcher.size).toBe(3)

    // Adding a 4th distinct key evicts the oldest entry (heartbeat)
    batcher.add(createFeatureUsageEvent({ feature: 'paper_chat', outcome: 'cancelled', mode: 'ai_byok' }, t2)!)
    expect(batcher.size).toBe(3)

    const drained = batcher.takeBatch()
    expect(batcher.size).toBe(0)
    expect(drained.find(e => e.type === 'heartbeat')).toBeUndefined()
    const selection = drained.find(e => e.type === 'feature_usage' && e.feature === 'selection_translation')
    expect(selection).toMatchObject({ count: 3, durationBucket: 'lt_1s', at: '2026-12-11T08:04:00.000Z' })

    // Restoring merges with newly added events and caps count
    batcher.add(createFeatureUsageEvent({ feature: 'selection_translation', outcome: 'success', mode: 'machine', elapsedMs: 300, count: TELEMETRY_MAX_COUNT }, t2)!)
    batcher.restore(drained)
    const merged = batcher.takeBatch().find(e => e.type === 'feature_usage' && e.feature === 'selection_translation')
    expect(merged).toMatchObject({ count: TELEMETRY_MAX_COUNT })
  })
})

describe('telemetry transport', () => {
  it('allows only HTTPS or loopback HTTP endpoints', () => {
    expect(isAllowedTelemetryBaseUrl('https://jadense.cn')).toBe(true)
    expect(isAllowedTelemetryBaseUrl('https://staging.jadense.cn')).toBe(true)
    expect(isAllowedTelemetryBaseUrl('http://127.0.0.1:4317')).toBe(true)
    expect(isAllowedTelemetryBaseUrl('http://localhost:3000')).toBe(true)
    expect(isAllowedTelemetryBaseUrl('http://jadense.cn')).toBe(false)
    expect(isAllowedTelemetryBaseUrl('https://user:pass@jadense.cn')).toBe(false)
    expect(isAllowedTelemetryBaseUrl('https://jadense.cn?foo=bar')).toBe(false)
  })

  it('sends credential-free JSON POST and classifies retryable vs non-retryable failures', async () => {
    const env = sanitizeEnvironment({ pluginVersion: '1.0.1', zoteroVersion: '10.0.8', os: 'macos' })
    const payload = buildTelemetryPayload({
      installId: SAMPLE_UUID,
      environment: env,
      events: [createHeartbeatEvent(Date.parse('2026-12-11T08:00:00.000Z'))],
    })

    const fetchOk = vi.fn(async () => new Response(null, { status: 204 }))
    const ok = await sendTelemetryBatch({ baseUrl: 'https://jadense.cn/', payload, fetchImpl: fetchOk as unknown as typeof fetch })
    expect(ok).toMatchObject({ ok: true, status: 204 })
    expect(fetchOk).toHaveBeenCalledTimes(1)
    const [url, init] = fetchOk.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`https://jadense.cn${TELEMETRY_ENDPOINT_PATH}`)
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('omit')
    expect(init.redirect).toBe('error')
    expect(init.cache).toBe('no-store')
    expect(new Headers(init.headers).get('authorization')).toBeNull()
    expect(JSON.parse(String(init.body))).toMatchObject({ schemaVersion: TELEMETRY_SCHEMA_VERSION, installId: SAMPLE_UUID })

    const fetch429 = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
    expect(await sendTelemetryBatch({ baseUrl: 'https://jadense.cn', payload, fetchImpl: fetch429 as unknown as typeof fetch }))
      .toEqual({ ok: false, retryable: true, status: 429, retryAfterMs: 120_000 })

    const fetch400 = vi.fn(async () => new Response(null, { status: 400 }))
    expect(await sendTelemetryBatch({ baseUrl: 'https://jadense.cn', payload, fetchImpl: fetch400 as unknown as typeof fetch }))
      .toEqual({ ok: false, retryable: false, status: 400 })

    const fetch503 = vi.fn(async () => new Response(null, { status: 503 }))
    expect(await sendTelemetryBatch({ baseUrl: 'https://jadense.cn', payload, fetchImpl: fetch503 as unknown as typeof fetch }))
      .toEqual({ ok: false, retryable: true, status: 503 })

    expect(parseRetryAfterMs('7200')).toBe(60 * 60_000)
  })
})
