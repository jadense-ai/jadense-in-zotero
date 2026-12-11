/** 匿名遥测 HTTP 传输：零凭据、禁重定向、带超时和重试分类，永不抛出未捕获异常。 */
import {
  serializeTelemetryPayload,
  TELEMETRY_ENDPOINT_PATH,
  type TelemetryEvent,
  type TelemetryPayload,
} from './schema'

export type TelemetrySendResult =
  | { ok: true; status: number; sentEvents: TelemetryEvent[] }
  | { ok: false; retryable: boolean; aborted?: boolean; status?: number; retryAfterMs?: number }

const MAX_RETRY_AFTER_MS = 60 * 60_000
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i

export function isAllowedTelemetryBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl)
    if (url.username || url.password || url.search || url.hash) return false
    if (url.protocol === 'https:') return true
    return url.protocol === 'http:' && LOOPBACK_HOST.test(url.hostname)
  } catch {
    return false
  }
}

export function telemetryEndpointUrl(baseUrl: string): string | null {
  const trimmed = baseUrl.trim().replace(/\/+$/g, '')
  if (!isAllowedTelemetryBaseUrl(trimmed)) return null
  return `${trimmed}${TELEMETRY_ENDPOINT_PATH}`
}

export function parseRetryAfterMs(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined
  const trimmed = header.trim()
  if (!trimmed) return undefined
  const seconds = Number(trimmed)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1_000))
  }
  const timestamp = Date.parse(trimmed)
  if (Number.isFinite(timestamp)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, timestamp - now))
  }
  return undefined
}

export async function sendTelemetryBatch(options: {
  baseUrl: string
  payload: TelemetryPayload
  fetchImpl: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<TelemetrySendResult> {
  const endpoint = telemetryEndpointUrl(options.baseUrl)
  if (!endpoint) return { ok: false, retryable: false }
  const serialized = serializeTelemetryPayload(options.payload)
  if (!serialized) return { ok: false, retryable: false }

  const controller = new AbortController()
  let timedOut = false
  const abortFromCaller = () => controller.abort()
  if (options.signal?.aborted) return { ok: false, retryable: false, aborted: true }
  options.signal?.addEventListener('abort', abortFromCaller, { once: true })
  const timeoutMs = Math.max(250, options.timeoutMs ?? 10_000)
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)

  try {
    const response = await options.fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serialized.json,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (response.ok) {
      return { ok: true, status: response.status, sentEvents: serialized.events }
    }
    if (response.status === 429) {
      return {
        ok: false,
        retryable: true,
        status: response.status,
        retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after') ?? null),
      }
    }
    return {
      ok: false,
      retryable: response.status >= 500 || response.status === 408,
      status: response.status,
    }
  } catch {
    if (options.signal?.aborted && !timedOut) {
      return { ok: false, retryable: false, aborted: true }
    }
    return { ok: false, retryable: true }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }
}
