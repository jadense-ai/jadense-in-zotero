import type { SubscriptionAccountInfo, SubscriptionProviderId } from "@/chat/openai-subscription"
import {
  fetchOpenAiSubscriptionUsage,
  formatSubscriptionUsageFailure,
  SubscriptionUsageError,
  type SubscriptionUsage,
  type SubscriptionUsageFailure,
} from "@/chat/openai-subscription-usage"
import type { ZoteroLike } from "./runtime"
import { ensureSubscriptionAccessToken, subscriptionConnectionEpoch, subscriptionFetch } from "./subscription-auth"
import {
  isSameSubscriptionAccount,
  readSubscriptionCredential,
  readSubscriptionProviderState,
  subscriptionCredentialPointer,
  writeSubscriptionProviderState,
} from "./subscription-credential"

export type SubscriptionUsageSnapshot = {
  usage?: SubscriptionUsage
  updatedAt?: string
  error?: string
  refreshing: boolean
}

type UsageConnection = { epoch: number; pointer: string; account?: SubscriptionAccountInfo }
type UsageRefresh = { connection: UsageConnection; promise: Promise<SubscriptionUsageSnapshot> }
type UsageHost = ZoteroLike & {
  __jadenseSubscriptionUsageRuntime?: ReturnType<typeof createSubscriptionUsageRuntime>
  __jadenseSubscriptionUsageRequests?: Partial<Record<SubscriptionProviderId, UsageRefresh>>
  __jadenseSubscriptionUsageListeners?: Set<() => void>
}

function readConnection(host: ZoteroLike, provider: SubscriptionProviderId): UsageConnection {
  return {
    epoch: subscriptionConnectionEpoch(host, provider),
    pointer: subscriptionCredentialPointer(host, provider),
    account: readSubscriptionCredential(host, provider)?.account,
  }
}

function sameConnection(previous: UsageConnection, next: UsageConnection) {
  return previous.epoch === next.epoch && Boolean(next.pointer)
    && (previous.pointer === next.pointer || isSameSubscriptionAccount(previous.account, next.account))
}

function emitUsageListeners(host: UsageHost) {
  for (const listener of host.__jadenseSubscriptionUsageListeners ?? []) {
    try { listener() } catch { /* 其他已打开的订阅面板仍可收到更新。 */ }
  }
}

export function subscribeSubscriptionUsage(host: ZoteroLike, listener: () => void): () => void {
  const listeners = (host as UsageHost).__jadenseSubscriptionUsageListeners ??= new Set()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function readSubscriptionUsage(host: ZoteroLike, provider: SubscriptionProviderId): SubscriptionUsageSnapshot {
  const connection = readConnection(host, provider)
  if (!connection.pointer) return { refreshing: false }
  const record = readSubscriptionProviderState(host, provider).usage
  const visible = record && (record.credentialPointer === connection.pointer || isSameSubscriptionAccount(record.account, connection.account))
    ? record
    : undefined
  const pending = (host as UsageHost).__jadenseSubscriptionUsageRequests?.[provider]
  return {
    usage: visible?.data,
    updatedAt: visible?.updatedAt,
    error: visible?.error ? formatSubscriptionUsageFailure(visible.error) : undefined,
    refreshing: Boolean(pending && sameConnection(pending.connection, connection)),
  }
}

export function refreshSubscriptionUsage(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SubscriptionUsageSnapshot> {
  const runtime = (host as UsageHost).__jadenseSubscriptionUsageRuntime
  if (runtime) return runtime.refresh(provider, options.signal, options.fetchImpl)
  return refreshSubscriptionUsageOwned(host, provider, options)
}

function refreshSubscriptionUsageOwned(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<SubscriptionUsageSnapshot> {
  const typed = host as UsageHost
  let connection = readConnection(host, provider)
  if (!connection.pointer) return Promise.resolve({ refreshing: false })
  const requests = typed.__jadenseSubscriptionUsageRequests ??= {}
  const pending = requests[provider]
  if (pending && sameConnection(pending.connection, connection)) return pending.promise

  const fetchImpl = subscriptionFetch(host, options.fetchImpl)
  const signal = options.signal
  const isCurrent = () => !signal?.aborted && sameConnection(connection, readConnection(host, provider))
  const query = async (forceRefresh = false) => {
    const auth = await ensureSubscriptionAccessToken(host, provider, { fetchImpl, signal, forceRefresh })
    const current = readConnection(host, provider)
    if (signal?.aborted || current.epoch !== connection.epoch || !current.pointer
      || readSubscriptionCredential(host, provider)?.accessToken !== auth.accessToken) return undefined
    connection = current
    request.connection = current
    return fetchOpenAiSubscriptionUsage({ ...auth, fetchImpl, signal })
  }
  const run = async () => {
    if (!isCurrent()) return
    try {
      let usage: SubscriptionUsage | undefined
      try {
        usage = await query()
      } catch (error) {
        if (!(error instanceof SubscriptionUsageError) || error.failure.kind !== "http" || error.failure.status !== 401 || !isCurrent()) throw error
        usage = await query(true)
      }
      if (!usage || !isCurrent()) return
      await writeSubscriptionProviderState(host, provider, state => isCurrent() ? ({
        ...state,
        usage: { credentialPointer: connection.pointer, account: connection.account, data: usage, updatedAt: new Date().toISOString() },
      }) : state)
    } catch (error) {
      if (!isCurrent()) return
      const failure: SubscriptionUsageFailure = error instanceof SubscriptionUsageError ? error.failure : { kind: "general" }
      const previous = readSubscriptionUsage(host, provider)
      try {
        await writeSubscriptionProviderState(host, provider, state => isCurrent() ? ({
          ...state,
          usage: { credentialPointer: connection.pointer, account: connection.account, data: previous.usage, updatedAt: previous.updatedAt, error: failure },
        }) : state)
      } catch {
        return failure
      }
    }
  }

  const promise = Promise.resolve().then(run).finally(() => {
    if (requests[provider] === request) delete requests[provider]
    emitUsageListeners(typed)
  }).then((failure) => {
    const snapshot = readSubscriptionUsage(host, provider)
    return failure && isCurrent() ? { ...snapshot, error: formatSubscriptionUsageFailure(failure) } : snapshot
  })
  const request = { connection, promise }
  requests[provider] = request
  emitUsageListeners(typed)
  return promise
}

function createSubscriptionUsageRuntime(host: ZoteroLike) {
  const shutdown = new AbortController()
  return {
    refresh: (provider: SubscriptionProviderId, caller?: AbortSignal, fetchImpl?: typeof fetch) => refreshSubscriptionUsageOwned(host, provider, {
      signal: caller ? AbortSignal.any([shutdown.signal, caller]) : shutdown.signal,
      fetchImpl,
    }),
    stop: () => shutdown.abort(),
  }
}

export function startSubscriptionUsageRuntime(host: ZoteroLike) {
  const shared = host as UsageHost
  shared.__jadenseSubscriptionUsageRequests = {}
  shared.__jadenseSubscriptionUsageListeners = new Set()
  shared.__jadenseSubscriptionUsageRuntime = createSubscriptionUsageRuntime(host)
}

export async function stopSubscriptionUsageRuntime(host: ZoteroLike) {
  const shared = host as UsageHost
  const pending = Object.values(shared.__jadenseSubscriptionUsageRequests ?? {}).map(request => request.promise)
  shared.__jadenseSubscriptionUsageRuntime?.stop()
  await Promise.allSettled(pending)
  delete shared.__jadenseSubscriptionUsageRequests
  delete shared.__jadenseSubscriptionUsageListeners
  delete shared.__jadenseSubscriptionUsageRuntime
}
