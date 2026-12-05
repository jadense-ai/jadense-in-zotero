/**
 * Zotero 订阅接入协调层：
 * - 单次 OAuth PKCE 授权会话跨窗口共享，授权完成后自动读取可用模型目录并同步至全局状态。
 * - 单飞（single-flight）令牌刷新锁防止并行翻译/解析任务竞态刷新 refresh_token。
 */
import {
  buildOpenAiAuthorizeUrl,
  exchangeOpenAiAuthorizationCode,
  fetchOpenAiSubscriptionModels,
  refreshOpenAiAccessToken,
  SubscriptionAuthError,
  subscriptionProviderDescriptor,
  type SubscriptionAccountInfo,
  type SubscriptionModel,
  type SubscriptionProviderId,
} from "@/chat/openai-subscription"
import { SubscriptionChatClient, type SubscriptionAuthToken } from "@/chat/subscription-chat"
import { AI_INITIAL_MODEL_PREF_KEY, readConnection, type ZoteroLike } from "./runtime"
import {
  forgetSubscriptionCredential,
  persistSubscriptionCredential,
  readSubscriptionCredential,
  readSubscriptionProviderState,
  subscriptionCredentialPointer,
  writeSubscriptionProviderState,
} from "./subscription-credential"
import { openSubscriptionCallback } from "./subscription-loopback"
import { uiText } from "./ui-preferences"

const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000
const MODEL_REFRESH_TTL_MS = 60_000
const MODEL_REFRESH_FAILURE_COOLDOWN_MS = 10_000
const AUTHORIZATION_TIMEOUT_MS = 10 * 60_000

type PendingAuthSession = {
  controller: AbortController
  promise: Promise<SubscriptionAuthorizeResult>
  authUrl: string
  listenerActive: boolean
  submitManualCallback: (rawUrl: string) => void
}

type ModelRefreshSlot = {
  pending?: Promise<SubscriptionModel[]>
  fetchedAt?: number
  failedAt?: number
}

type SubscriptionHost = ZoteroLike & {
  launchURL?: (url: string) => void
  __jadenseSubscriptionAuth?: Partial<Record<SubscriptionProviderId, PendingAuthSession>>
  __jadenseSubscriptionRefresh?: Partial<Record<SubscriptionProviderId, Promise<SubscriptionAuthToken>>>
  __jadenseSubscriptionModelsRefresh?: Partial<Record<SubscriptionProviderId, ModelRefreshSlot>>
  __jadenseSubscriptionAuthListeners?: Set<() => void>
  __jadenseSubscriptionEpoch?: Partial<Record<SubscriptionProviderId, number>>
}

function currentConnectionEpoch(host: SubscriptionHost, provider: SubscriptionProviderId): number {
  return host.__jadenseSubscriptionEpoch?.[provider] ?? 0
}

function bumpConnectionEpoch(host: SubscriptionHost, provider: SubscriptionProviderId): number {
  const map = host.__jadenseSubscriptionEpoch ??= {}
  const next = (map[provider] ?? 0) + 1
  map[provider] = next
  return next
}

export type SubscriptionConnectionState = "disconnected" | "pending" | "connected" | "locked" | "expired"

export type SubscriptionStatusSnapshot = {
  provider: SubscriptionProviderId
  state: SubscriptionConnectionState
  pending: boolean
  listenerActive: boolean
  authUrl: string
  available: boolean
  hasStoredCredential: boolean
  account?: SubscriptionAccountInfo
  connectedAt?: string
  tokenExpiresAt?: number
  models: SubscriptionModel[]
  modelsUpdatedAt?: string
  modelsError?: string
}

export type SubscriptionAuthorizeResult = {
  provider: SubscriptionProviderId
  account: SubscriptionAccountInfo
  models: SubscriptionModel[]
  modelsError?: string
}

function network(host: ZoteroLike, override?: typeof fetch): typeof fetch {
  if (override) return override
  const win = host.getMainWindow?.()
  return win?.fetch?.bind(win) ?? globalThis.fetch.bind(globalThis)
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")
}

function emitAuthListeners(host: SubscriptionHost) {
  const listeners = host.__jadenseSubscriptionAuthListeners
  if (!listeners) return
  for (const listener of listeners) {
    try { listener() } catch { /* 单个视图回调异常不影响其他订阅者。 */ }
  }
}

export function subscribeSubscriptionAuth(host: ZoteroLike, listener: () => void): () => void {
  const typed = host as SubscriptionHost
  const set = typed.__jadenseSubscriptionAuthListeners ??= new Set()
  set.add(listener)
  return () => { set.delete(listener) }
}

export function readSubscriptionStatus(host: ZoteroLike, provider: SubscriptionProviderId): SubscriptionStatusSnapshot {
  const typed = host as SubscriptionHost
  const pendingSession = typed.__jadenseSubscriptionAuth?.[provider]
  const pointer = subscriptionCredentialPointer(host, provider)
  const credential = readSubscriptionCredential(host, provider)
  const stored = readSubscriptionProviderState(host, provider)
  const hasStoredCredential = Boolean(pointer)
  const available = Boolean(credential?.accessToken)
  const state: SubscriptionConnectionState = pendingSession
    ? "pending"
    : !hasStoredCredential
      ? "disconnected"
      : !available
        ? "locked"
        : stored.authExpired
          ? "expired"
          : "connected"

  return {
    provider,
    state,
    pending: Boolean(pendingSession),
    listenerActive: Boolean(pendingSession?.listenerActive),
    authUrl: pendingSession?.authUrl ?? "",
    available,
    hasStoredCredential,
    account: credential?.account ?? stored.account,
    connectedAt: stored.connectedAt,
    tokenExpiresAt: credential?.expiresAt ?? stored.tokenExpiresAt,
    models: stored.models,
    modelsUpdatedAt: stored.modelsUpdatedAt,
    modelsError: stored.modelsError,
  }
}

/** 仅在新 profile 未配置攻玉、BYOK 或初始模型时，把首个订阅模型设为默认，不覆盖已有用户选择。 */
function recordInitialSubscriptionModelIfNeeded(host: ZoteroLike, provider: SubscriptionProviderId, models: SubscriptionModel[]) {
  if (!models.length) return
  try {
    const existingInitial = host.Prefs?.get(AI_INITIAL_MODEL_PREF_KEY)
    if (typeof existingInitial === "string" && existingInitial.trim()) return
    if (readConnection(host).token) return
    const rawByok = host.Prefs?.get("extensions.jadenseInZotero.byokConfig")
    if (typeof rawByok === "string" && rawByok.trim()) {
      const parsed = JSON.parse(rawByok) as { models?: unknown[] } | null
      if (Array.isArray(parsed?.models) && parsed.models.length > 0) return
    }
    host.Prefs?.set(AI_INITIAL_MODEL_PREF_KEY, JSON.stringify({
      route: "subscription",
      provider,
      modelId: models[0].id,
    }))
  } catch {
    // 可选初始模型写入失败不影响已完成的订阅连接与模型同步。
  }
}

/** 获取可用访问令牌；过期前 5 分钟或显式强制刷新时执行单飞刷新并持久化新凭据。 */
export async function ensureSubscriptionAccessToken(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { forceRefresh?: boolean; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SubscriptionAuthToken> {
  const typed = host as SubscriptionHost
  const pointer = subscriptionCredentialPointer(host, provider)
  if (!pointer) {
    throw new SubscriptionAuthError(
      uiText("请先在「设置 → 订阅接入」中登录 GPT 订阅。", "Sign in to your GPT subscription in Settings → Subscriptions first."),
      401,
      true,
    )
  }
  const credential = readSubscriptionCredential(host, provider)
  if (!credential) {
    throw new SubscriptionAuthError(
      uiText("无法读取已保存的订阅凭据，请解锁 Zotero 密码管理器后重试。", "Saved subscription credentials are locked. Unlock the Zotero password manager and try again."),
      401,
      false,
    )
  }
  const now = Date.now()
  if (!options.forceRefresh && credential.expiresAt - now > TOKEN_REFRESH_MARGIN_MS) {
    return {
      accessToken: credential.accessToken,
      accountId: credential.account.accountId,
    }
  }

  const refreshMap = typed.__jadenseSubscriptionRefresh ??= {}
  if (refreshMap[provider]) {
    return refreshMap[provider]!
  }

  const web = network(host, options.fetchImpl)
  const work = (async (): Promise<SubscriptionAuthToken> => {
    try {
      if (!credential.refreshToken) {
        if (!options.forceRefresh && credential.expiresAt > Date.now()) {
          return { accessToken: credential.accessToken, accountId: credential.account.accountId }
        }
        throw new SubscriptionAuthError(
          uiText("GPT 订阅令牌已过期且缺少刷新令牌，请在「设置 → 订阅接入」中重新登录。", "Your GPT subscription token expired and cannot be refreshed. Sign in again in Settings → Subscriptions."),
          401,
          true,
        )
      }
      const next = await refreshOpenAiAccessToken({
        refreshToken: credential.refreshToken,
        previousAccount: credential.account,
        fetchImpl: web,
        signal: options.signal,
      })
      await persistSubscriptionCredential(host, provider, next, pointer, () => subscriptionCredentialPointer(host, provider) === pointer)
      const stored = readSubscriptionProviderState(host, provider)
      writeSubscriptionProviderState(host, provider, {
        ...stored,
        account: next.account,
        tokenExpiresAt: next.expiresAt,
        authExpired: false,
      })
      return {
        accessToken: next.accessToken,
        accountId: next.account.accountId,
      }
    } catch (error) {
      if (error instanceof SubscriptionAuthError && error.permanent) {
        const stored = readSubscriptionProviderState(host, provider)
        writeSubscriptionProviderState(host, provider, {
          ...stored,
          authExpired: true,
        })
      }
      throw error
    }
  })()

  refreshMap[provider] = work
  void work.finally(() => {
    if (refreshMap[provider] === work) delete refreshMap[provider]
  }).catch(() => undefined)
  return work
}

/** 自动读取并缓存订阅账号当前可用模型；遇到 401 时强制刷新令牌并重试一次。 */
export async function refreshSubscriptionModels(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { force?: boolean; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SubscriptionModel[]> {
  const typed = host as SubscriptionHost
  const pointer = subscriptionCredentialPointer(host, provider)
  if (!pointer) return []

  const slots = typed.__jadenseSubscriptionModelsRefresh ??= {}
  const slot = slots[provider] ??= {}
  const now = Date.now()
  if (slot.pending) return slot.pending
  if (!options.force && slot.fetchedAt && now - slot.fetchedAt < MODEL_REFRESH_TTL_MS) {
    return readSubscriptionProviderState(host, provider).models
  }
  if (!options.force && slot.failedAt && now - slot.failedAt < MODEL_REFRESH_FAILURE_COOLDOWN_MS) {
    return readSubscriptionProviderState(host, provider).models
  }

  const web = network(host, options.fetchImpl)
  const epoch = currentConnectionEpoch(typed, provider)
  const task = (async (): Promise<SubscriptionModel[]> => {
    try {
      let auth = await ensureSubscriptionAccessToken(host, provider, { fetchImpl: web, signal: options.signal })
      let models: SubscriptionModel[]
      try {
        models = await fetchOpenAiSubscriptionModels({
          accessToken: auth.accessToken,
          accountId: auth.accountId,
          fetchImpl: web,
          signal: options.signal,
        })
      } catch (error) {
        if (error instanceof SubscriptionAuthError && error.status === 401) {
          auth = await ensureSubscriptionAccessToken(host, provider, { forceRefresh: true, fetchImpl: web, signal: options.signal })
          models = await fetchOpenAiSubscriptionModels({
            accessToken: auth.accessToken,
            accountId: auth.accountId,
            fetchImpl: web,
            signal: options.signal,
          })
        } else {
          throw error
        }
      }
      // 防止在异步拉取期间用户已断开或切换订阅账号，把旧结果写回；允许同会话的 401 令牌指针轮换。
      if (currentConnectionEpoch(typed, provider) !== epoch || !subscriptionCredentialPointer(host, provider)) return []
      const previous = readSubscriptionProviderState(host, provider)
      const credential = readSubscriptionCredential(host, provider)
      writeSubscriptionProviderState(host, provider, {
        ...previous,
        account: credential?.account ?? previous.account,
        tokenExpiresAt: credential?.expiresAt ?? previous.tokenExpiresAt,
        authExpired: false,
        models,
        modelsUpdatedAt: new Date().toISOString(),
        modelsError: undefined,
      })
      slot.fetchedAt = Date.now()
      slot.failedAt = undefined
      recordInitialSubscriptionModelIfNeeded(host, provider, models)
      return models
    } catch (error) {
      slot.failedAt = Date.now()
      if (!options.signal?.aborted && currentConnectionEpoch(typed, provider) === epoch && subscriptionCredentialPointer(host, provider)) {
        const previous = readSubscriptionProviderState(host, provider)
        writeSubscriptionProviderState(host, provider, {
          ...previous,
          modelsError: error instanceof Error ? error.message : uiText("读取可用模型失败。", "Failed to load available models."),
        })
      }
      throw error
    }
  })()

  slot.pending = task
  void task.finally(() => {
    if (slot.pending === task) slot.pending = undefined
  }).catch(() => undefined)
  return task
}

/** 后台静默刷新：失败时保留已有缓存模型，绝不阻断发送或界面渲染。 */
export async function refreshSubscriptionModelsSilently(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  fetchImpl?: typeof fetch,
): Promise<void> {
  if (!subscriptionCredentialPointer(host, provider)) return
  try {
    await refreshSubscriptionModels(host, provider, { force: false, fetchImpl })
  } catch {
    // 可选刷新失败保留本地已同步目录。
  }
}

async function runAuthorizeFlow(
  host: SubscriptionHost,
  provider: SubscriptionProviderId,
  controller: AbortController,
  onReady: (info: { authUrl: string; listenerActive: boolean; submitManualCallback: (rawUrl: string) => void }) => void,
  fetchImpl?: typeof fetch,
): Promise<SubscriptionAuthorizeResult> {
  const { signal } = controller
  const descriptor = subscriptionProviderDescriptor(provider)
  const platform = host.getMainWindow?.()?.crypto ?? globalThis.crypto
  const web = network(host, fetchImpl)
  const previousPointer = subscriptionCredentialPointer(host, provider)

  const state = base64Url(platform.getRandomValues(new Uint8Array(32)))
  const codeVerifier = base64Url(platform.getRandomValues(new Uint8Array(32)))
  const codeChallenge = base64Url(new Uint8Array(await platform.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier))))
  signal.throwIfAborted()

  const callback = openSubscriptionCallback(host, {
    port: descriptor.callbackPort,
    path: descriptor.callbackPath,
    state,
    signal,
  })

  try {
    const authUrl = buildOpenAiAuthorizeUrl({
      state,
      codeChallenge,
      redirectUri: callback.redirectUri,
    })
    onReady({
      authUrl,
      listenerActive: callback.listenerActive,
      submitManualCallback: callback.submitManualCallback,
    })
    if (!host.launchURL) {
      throw new Error(uiText("无法打开系统浏览器。", "The system browser is unavailable."))
    }
    host.launchURL(authUrl)

    const code = await callback.result
    signal.throwIfAborted()
    const bundle = await exchangeOpenAiAuthorizationCode({
      code,
      codeVerifier,
      redirectUri: callback.redirectUri,
      fetchImpl: web,
      signal,
    })
    signal.throwIfAborted()

    await persistSubscriptionCredential(
      host,
      provider,
      bundle,
      previousPointer,
      () => !signal.aborted,
    )
    bumpConnectionEpoch(host, provider)

    const existing = readSubscriptionProviderState(host, provider)
    writeSubscriptionProviderState(host, provider, {
      ...existing,
      provider,
      account: bundle.account,
      connectedAt: new Date().toISOString(),
      tokenExpiresAt: bundle.expiresAt,
      authExpired: false,
      modelsError: undefined,
    })

    // 订阅连接成功后立即自动读取上游可用模型目录并写入本地模型列表。
    let models: SubscriptionModel[] = []
    let modelsError: string | undefined
    try {
      models = await refreshSubscriptionModels(host, provider, { force: true, fetchImpl: web, signal })
    } catch (error) {
      models = readSubscriptionProviderState(host, provider).models
      modelsError = error instanceof Error ? error.message : uiText("已连接订阅，但读取可用模型列表失败。", "Connected, but failed to load available models.")
    }

    return {
      provider,
      account: bundle.account,
      models,
      ...(modelsError ? { modelsError } : {}),
    }
  } finally {
    callback.close()
  }
}

/** 发起订阅浏览器 OAuth 登录；同一宿主与提供商并发发起时复用同一次授权会话。 */
export function authorizeSubscription(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<SubscriptionAuthorizeResult> {
  const typed = host as SubscriptionHost
  const sessions = typed.__jadenseSubscriptionAuth ??= {}
  if (sessions[provider]) return sessions[provider]!.promise

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(uiText("订阅授权已超时，请重新发起登录。", "Subscription sign-in timed out. Start sign-in again.")))
  }, AUTHORIZATION_TIMEOUT_MS)

  const session: PendingAuthSession = {
    controller,
    promise: undefined as unknown as Promise<SubscriptionAuthorizeResult>,
    authUrl: "",
    listenerActive: false,
    submitManualCallback: () => {
      throw new Error(uiText("正在准备授权链接，请稍后再试。", "Preparing authorization link, please wait."))
    },
  }

  const promise = Promise.resolve()
    .then(() => runAuthorizeFlow(
      typed,
      provider,
      controller,
      (ready) => {
        session.authUrl = ready.authUrl
        session.listenerActive = ready.listenerActive
        session.submitManualCallback = ready.submitManualCallback
        emitAuthListeners(typed)
      },
      options.fetchImpl,
    ))
    .finally(() => {
      clearTimeout(timer)
      if (sessions[provider] === session) delete sessions[provider]
      emitAuthListeners(typed)
    })

  session.promise = promise
  sessions[provider] = session
  emitAuthListeners(typed)
  return promise
}

export function submitSubscriptionCallbackUrl(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  rawUrl: string,
) {
  const typed = host as SubscriptionHost
  const session = typed.__jadenseSubscriptionAuth?.[provider]
  if (!session) {
    throw new Error(uiText("当前没有等待中的订阅授权会话，请先点击登录按钮。", "No active sign-in session. Start sign-in first."))
  }
  session.submitManualCallback(rawUrl)
}

export function cancelSubscriptionAuthorization(host: ZoteroLike, provider: SubscriptionProviderId) {
  const typed = host as SubscriptionHost
  const session = typed.__jadenseSubscriptionAuth?.[provider]
  if (!session) return
  delete typed.__jadenseSubscriptionAuth![provider]
  session.controller.abort(new Error(uiText("订阅授权已取消。", "Subscription sign-in cancelled.")))
  emitAuthListeners(typed)
}

export function cancelAllSubscriptionAuthorizations(host: ZoteroLike) {
  const typed = host as SubscriptionHost
  const sessions = typed.__jadenseSubscriptionAuth
  if (!sessions) return
  for (const provider of Object.keys(sessions) as SubscriptionProviderId[]) {
    cancelSubscriptionAuthorization(host, provider)
  }
}

export function disconnectSubscription(host: ZoteroLike, provider: SubscriptionProviderId) {
  cancelSubscriptionAuthorization(host, provider)
  const typed = host as SubscriptionHost
  bumpConnectionEpoch(typed, provider)
  if (typed.__jadenseSubscriptionRefresh) delete typed.__jadenseSubscriptionRefresh[provider]
  if (typed.__jadenseSubscriptionModelsRefresh) delete typed.__jadenseSubscriptionModelsRefresh[provider]
  forgetSubscriptionCredential(host, provider)
  writeSubscriptionProviderState(host, provider, null)
  emitAuthListeners(typed)
}

/** 发送一次短探针请求验证订阅模型实际连通性；不写入对话历史。 */
export async function testSubscriptionModel(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  modelId: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<string> {
  const web = network(host, options.fetchImpl)
  const client = new SubscriptionChatClient({
    config: { provider, model: modelId },
    resolveAuth: (authOptions) => ensureSubscriptionAccessToken(host, provider, {
      forceRefresh: authOptions?.forceRefresh,
      fetchImpl: web,
      signal: authOptions?.signal,
    }),
    fetchImpl: web,
  })
  return client.send({
    clientRequestId: `sub-test-${Date.now()}`,
    conversationId: `subscription-test-${provider}`,
    messages: [{ id: "sub-test", role: "user", text: "Reply with OK." }],
    acceptTruncated: true,
    signal: options.signal,
  })
}
