/**
 * 临时AI的账户与能力探针：使用服务端鉴权身份隔离本地任务，凭据轮换不改变归属。
 * 旧服务器保持原令牌摘要；能力缓存优先挂载到宿主共享对象以跨 bundle 复用，不保存密钥到磁盘。
 */
import { readJadenseApiError } from '@/jadense/api'
import { diagnosticFetch, type RequestDiagnostic } from '@/zotero/diagnostics'
import type { ZoteroLike } from '@/zotero/runtime'
import { uiText } from '@/zotero/ui-preferences'
import { requestHash } from './temporary-request-store'

export type TemporaryAccountOptions = {
  baseUrl: string
  token: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  host?: ZoteroLike
  diagnostic?: RequestDiagnostic
}

type Capability = { account: string; verified: boolean; headers: Headers; expires: number }
type CapabilityBucket = {
  resolved: Map<string, Capability>
  inflight: Map<string, Promise<Capability>>
}
type SharedProbePromise = Promise<Capability> & { __jadenseAttachWaiter?: () => () => void }

const RETRYABLE_HEAD_STATUSES = new Set([500, 502, 503, 504])
const HEAD_RETRY_DELAYS_MS = [300, 800] as const
const HEAD_PROBE_TIMEOUT_MS = 30_000

const networkCaches = new WeakMap<typeof fetch, CapabilityBucket>()
const hostFallbackCaches = new WeakMap<ZoteroLike, CapabilityBucket>()
const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

function createBucket(): CapabilityBucket {
  return { resolved: new Map(), inflight: new Map() }
}

function getBucket(options: Pick<TemporaryAccountOptions, 'host' | 'fetchImpl'>): CapabilityBucket {
  if (options.host) {
    if (options.host.__jadenseTemporaryAccountCache) return options.host.__jadenseTemporaryAccountCache
    const existing = hostFallbackCaches.get(options.host)
    if (existing) return existing
    const created = createBucket()
    hostFallbackCaches.set(options.host, created)
    try { options.host.__jadenseTemporaryAccountCache = created } catch { /* 测试用冻结宿主对象回退到模块级 WeakMap。 */ }
    return created
  }
  const network = options.fetchImpl ?? defaultFetch
  let bucket = networkCaches.get(network)
  if (!bucket) { bucket = createBucket(); networkCaches.set(network, bucket) }
  return bucket
}

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

function sleepWithSignal(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value) },
      error => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}

/** 同令牌成功探针短期复用并单飞合并；不同令牌必须重新取得服务器确认，不能猜测同一用户。 */
export async function temporaryAccountCapability(options: TemporaryAccountOptions): Promise<Capability> {
  const base = options.baseUrl.trim().replace(/\/+$/u, ''), network = options.fetchImpl ?? defaultFetch
  const credential = await requestHash(base + '\n' + options.token.trim())
  const bucket = getBucket(options)
  const cached = bucket.resolved.get(credential)
  options.signal?.throwIfAborted()
  if (cached && cached.expires > Date.now()) {
    options.diagnostic?.event('capability_probe', { source: 'cache' })
    return cached
  }
  const existing = bucket.inflight.get(credential)
  if (existing) {
    options.diagnostic?.event('capability_probe', { source: 'inflight' })
    const release = (existing as SharedProbePromise).__jadenseAttachWaiter?.()
    try {
      return await awaitWithSignal(existing, options.signal)
    } catch (error) {
      if (!options.signal?.aborted) options.diagnostic?.fail(error, 'capability_probe')
      throw error
    } finally {
      release?.()
    }
  }

  options.diagnostic?.event('capability_probe', { source: 'network' })
  const probeController = new AbortController()
  const timeout = setTimeout(
    () => probeController.abort(new DOMException('Capability probe timed out.', 'TimeoutError')),
    HEAD_PROBE_TIMEOUT_MS,
  )
  let activeWaiters = 0
  let settled = false

  const runProbe = async (): Promise<Capability> => {
    try {
      for (let attempt = 0; ; attempt++) {
        probeController.signal.throwIfAborted()
        const response = await diagnosticFetch(options.diagnostic, network, `${base}/api/chat/temporary`, {
          method: 'HEAD',
          headers: { authorization: `Bearer ${options.token.trim()}`, 'x-jadense-temporary-protocol': '1' },
          signal: probeController.signal,
        })
        if (!response.ok) {
          // 仅严格只读、无副作用的 HEAD 能力探针允许对瞬时 5xx 做有界退避重试。
          if (RETRYABLE_HEAD_STATUSES.has(response.status) && attempt < HEAD_RETRY_DELAYS_MS.length) {
            options.diagnostic?.event('capability_probe_retry', { status: response.status, source: `attempt_${attempt + 1}` })
            await sleepWithSignal(HEAD_RETRY_DELAYS_MS[attempt]!, probeController.signal)
            continue
          }
          throw await readJadenseApiError(response, uiText('请确认攻玉账号已连接，并有权使用对话。', 'Check that your Jadense account is connected and has permission to use Chat.'))
        }
        if (response.headers.get('x-jadense-temporary-protocol') !== '1') {
          throw Object.assign(new Error(uiText('服务器不支持安全恢复，请升级服务器。', 'Upgrade the server to support safe recovery.')), { code: 'TEMPORARY_PROTOCOL_UNSUPPORTED' })
        }
        const owner = response.headers.get('x-jadense-temporary-account')?.trim()
        return {
          account: owner ? await requestHash(base + '\nowner:' + owner) : credential,
          verified: Boolean(owner),
          headers: response.headers,
          expires: Date.now() + 300_000,
        }
      }
    } finally {
      settled = true
      clearTimeout(timeout)
    }
  }

  const shared: SharedProbePromise = runProbe().then(capability => {
    if (bucket.inflight.get(credential) === shared) bucket.resolved.set(credential, capability)
    return capability
  }).finally(() => {
    if (bucket.inflight.get(credential) === shared) bucket.inflight.delete(credential)
  }) as SharedProbePromise

  shared.__jadenseAttachWaiter = () => {
    activeWaiters++
    let released = false
    return () => {
      if (released) return
      released = true
      activeWaiters = Math.max(0, activeWaiters - 1)
      if (!settled && activeWaiters === 0) probeController.abort()
    }
  }
  // 防止所有等待方都通过各自 signal 提前取消后产生未处理拒绝。
  void shared.catch(() => undefined)
  bucket.inflight.set(credential, shared)

  const release = shared.__jadenseAttachWaiter()
  try {
    return await awaitWithSignal(shared, options.signal)
  } catch (error) {
    if (!options.signal?.aborted) options.diagnostic?.fail(error, 'capability_probe')
    throw error
  } finally {
    release()
  }
}

/** 任务只持久保存隔离摘要，不保存令牌或服务端原始用户标识。 */
export async function resolveTemporaryAccount(options: TemporaryAccountOptions): Promise<{ account: string; verified: boolean }> {
  const { account, verified } = await temporaryAccountCapability(options)
  return { account, verified }
}

export async function forgetTemporaryAccount(options: TemporaryAccountOptions) {
  const base = options.baseUrl.trim().replace(/\/+$/u, '')
  const credential = await requestHash(base + '\n' + options.token.trim())
  if (options.host) {
    options.host.__jadenseTemporaryAccountCache?.resolved.delete(credential)
    options.host.__jadenseTemporaryAccountCache?.inflight.delete(credential)
    hostFallbackCaches.get(options.host)?.resolved.delete(credential)
    hostFallbackCaches.get(options.host)?.inflight.delete(credential)
  }
  const networkBucket = networkCaches.get(options.fetchImpl ?? defaultFetch)
  networkBucket?.resolved.delete(credential)
  networkBucket?.inflight.delete(credential)
}
