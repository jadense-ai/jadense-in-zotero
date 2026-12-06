/**
 * Zotero 订阅接入协调层：
 * - 单次 OAuth PKCE 授权会话跨窗口共享，授权完成后自动读取可用模型目录并同步至全局状态。
 * - 单飞（single-flight）令牌刷新锁防止并行翻译/解析任务竞态刷新 refresh_token。
 */
import {
  buildOpenAiAuthorizeUrl,
  exchangeOpenAiAuthorizationCode,
  fetchOpenAiSubscriptionModels,
  formatSubscriptionModelFailure,
  refreshOpenAiAccessToken,
  SubscriptionAuthError,
  subscriptionModelFailure,
  subscriptionProviderDescriptor,
  type SubscriptionAccountInfo,
  type SubscriptionModel,
  type SubscriptionProviderId,
} from "@/chat/openai-subscription"
import { SubscriptionChatClient, type SubscriptionAuthToken } from "@/chat/subscription-chat"
import { AI_INITIAL_MODEL_PREF_KEY, readConnection, type ZoteroLike } from "./runtime"
import {
  forgetSubscriptionCredential,
  isSameSubscriptionAccount,
  persistSubscriptionCredential,
  readSubscriptionCredential,
  readSubscriptionProviderState,
  subscriptionAccountChanged,
  subscriptionCredentialPointer,
  writeSubscriptionProviderState,
} from "./subscription-credential"
import { openSubscriptionCallback } from "./subscription-loopback"
import { settingsPrefs } from "./settings-store"
import { uiText } from "./ui-preferences"

const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000
const AUTHORIZATION_TIMEOUT_MS = 10 * 60_000

type PendingAuthSession = {
  controller: AbortController
  promise: Promise<SubscriptionAuthorizeResult>
  authUrl: string
  listenerActive: boolean
  submitManualCallback: (rawUrl: string) => void
}

type ModelRefreshSlot = {
  epoch: number
  pending: Promise<SubscriptionModel[]>
}

type SubscriptionHost = ZoteroLike & {
  launchURL?: (url: string) => void
  __jadenseSubscriptionAuthRuntime?: ReturnType<typeof createSubscriptionAuthRuntime>
  __jadenseSubscriptionAuth?: Partial<Record<SubscriptionProviderId, PendingAuthSession>>
  __jadenseSubscriptionRefresh?: Partial<Record<SubscriptionProviderId, Promise<SubscriptionAuthToken>>>
  __jadenseSubscriptionModelsRefresh?: Partial<Record<SubscriptionProviderId, ModelRefreshSlot>>
  __jadenseSubscriptionAuthListeners?: Set<() => void>
  __jadenseSubscriptionEpoch?: Partial<Record<SubscriptionProviderId, number>>
}

export function subscriptionConnectionEpoch(host: ZoteroLike, provider: SubscriptionProviderId): number {
  return (host as SubscriptionHost).__jadenseSubscriptionEpoch?.[provider] ?? 0
}

function bumpConnectionEpoch(host: SubscriptionHost, provider: SubscriptionProviderId): number {
  const map = host.__jadenseSubscriptionEpoch ??= {}
  const next = (map[provider] ?? 0) + 1
  map[provider] = next
  return next
}

function connectionChangedError() {
  return new SubscriptionAuthError(uiText("订阅连接已更改，请重试。", "The subscription connection changed. Try again."))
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

export function subscriptionFetch(host: ZoteroLike, override?: typeof fetch): typeof fetch {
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
    modelsError: stored.modelsError ? formatSubscriptionModelFailure(stored.modelsError) : undefined,
  }
}

/** 仅在新 profile 未配置攻玉、BYOK 或初始模型时，把首个订阅模型设为默认，不覆盖已有用户选择。 */
async function recordInitialSubscriptionModelIfNeeded(host: ZoteroLike, provider: SubscriptionProviderId, models: SubscriptionModel[]) {
  if (!models.length) return
  try {
    const prefs = settingsPrefs(host)
    const existingInitial = prefs?.get(AI_INITIAL_MODEL_PREF_KEY)
    if (typeof existingInitial === "string" && existingInitial.trim()) return
    if (readConnection(host).token) return
    const rawByok = prefs?.get("extensions.jadenseInZotero.byokConfig")
    if (typeof rawByok === "string" && rawByok.trim()) {
      const parsed = JSON.parse(rawByok) as { models?: unknown[] } | null
      if (Array.isArray(parsed?.models) && parsed.models.length > 0) return
    }
    await prefs?.set(AI_INITIAL_MODEL_PREF_KEY, JSON.stringify({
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
  const runtime = (host as SubscriptionHost).__jadenseSubscriptionAuthRuntime
  if (runtime) return runtime.ensure(provider, options.forceRefresh, options.signal, options.fetchImpl)
  return ensureSubscriptionAccessTokenOwned(host, provider, options)
}

async function ensureSubscriptionAccessTokenOwned(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { forceRefresh?: boolean; fetchImpl?: typeof fetch; signal?: AbortSignal },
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

  const web = subscriptionFetch(host, options.fetchImpl)
  const epoch = subscriptionConnectionEpoch(host, provider)
  const isCurrent = () => subscriptionConnectionEpoch(host, provider) === epoch
    && subscriptionCredentialPointer(host, provider) === pointer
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
      await persistSubscriptionCredential(host, provider, next, pointer, isCurrent)
      if (subscriptionConnectionEpoch(host, provider) !== epoch || !subscriptionCredentialPointer(host, provider)) {
        throw connectionChangedError()
      }
      const accountChanged = subscriptionAccountChanged(credential.account, next.account)
      if (accountChanged) bumpConnectionEpoch(typed, provider)
      const committedEpoch = subscriptionConnectionEpoch(host, provider)
      await writeSubscriptionProviderState(host, provider, previous => subscriptionConnectionEpoch(host, provider) !== committedEpoch ? previous : ({
        ...(accountChanged ? { provider, models: [] } : previous),
        account: next.account,
        tokenExpiresAt: next.expiresAt,
        authExpired: false,
      }))
      if (accountChanged) throw connectionChangedError()
      return {
        accessToken: next.accessToken,
        accountId: next.account.accountId,
      }
    } catch (error) {
      if (error instanceof SubscriptionAuthError && error.permanent && isCurrent()) {
        try {
          await writeSubscriptionProviderState(host, provider, previous => isCurrent() ? { ...previous, authExpired: true } : previous)
        } catch { /* 不覆盖原始授权失败。 */ }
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

/** 首次连接或手动请求时读取并保存可用模型；遇到 401 时续期令牌并重试一次。 */
export async function refreshSubscriptionModels(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SubscriptionModel[]> {
  const runtime = (host as SubscriptionHost).__jadenseSubscriptionAuthRuntime
  if (runtime) return runtime.models(provider, options.signal, options.fetchImpl)
  return refreshSubscriptionModelsOwned(host, provider, options)
}

async function refreshSubscriptionModelsOwned(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<SubscriptionModel[]> {
  const typed = host as SubscriptionHost
  const slots = typed.__jadenseSubscriptionModelsRefresh ??= {}
  const epoch = subscriptionConnectionEpoch(host, provider)
  const pending = slots[provider]
  if (pending?.epoch === epoch) return pending.pending

  const pointer = subscriptionCredentialPointer(host, provider)
  const account = readSubscriptionProviderState(host, provider).account
  const isCurrent = () => {
    const currentPointer = subscriptionCredentialPointer(host, provider)
    return subscriptionConnectionEpoch(host, provider) === epoch && Boolean(currentPointer)
      && (currentPointer === pointer || !subscriptionAccountChanged(account, readSubscriptionCredential(host, provider)?.account))
  }
  const checkConnection = () => {
    options.signal?.throwIfAborted()
    if (!isCurrent()) throw connectionChangedError()
  }
  const web = subscriptionFetch(host, options.fetchImpl)
  const task = (async (): Promise<SubscriptionModel[]> => {
    try {
      const authOptions = { fetchImpl: web, signal: options.signal }
      const resolveAuth = async (forceRefresh = false) => {
        const auth = await ensureSubscriptionAccessTokenOwned(host, provider, { ...authOptions, forceRefresh })
        checkConnection()
        return auth
      }
      const auth = await resolveAuth()
      let models: SubscriptionModel[]
      try {
        models = await fetchOpenAiSubscriptionModels({ ...auth, ...authOptions })
      } catch (error) {
        if (!(error instanceof SubscriptionAuthError) || error.status !== 401) throw error
        checkConnection()
        const renewed = await resolveAuth(true)
        models = await fetchOpenAiSubscriptionModels({ ...renewed, ...authOptions })
      }
      checkConnection()
      const credential = readSubscriptionCredential(host, provider)
      await writeSubscriptionProviderState(host, provider, previous => !options.signal?.aborted && isCurrent() ? ({
        ...previous,
        account: credential?.account ?? previous.account,
        tokenExpiresAt: credential?.expiresAt ?? previous.tokenExpiresAt,
        authExpired: false,
        models,
        modelsUpdatedAt: new Date().toISOString(),
        modelsError: undefined,
      }) : previous)
      checkConnection()
      await recordInitialSubscriptionModelIfNeeded(host, provider, models)
      return models
    } catch (error) {
      if (!options.signal?.aborted && isCurrent()) {
        try {
          await writeSubscriptionProviderState(host, provider, previous => isCurrent()
            ? { ...previous, modelsError: subscriptionModelFailure(error) }
            : previous)
        } catch { /* 不覆盖原始模型同步失败。 */ }
      }
      throw error
    }
  })()

  slots[provider] = { epoch, pending: task }
  void task.finally(() => {
    if (slots[provider]?.pending === task) delete slots[provider]
  }).catch(() => undefined)
  return task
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
  const web = subscriptionFetch(host, fetchImpl)
  const epoch = subscriptionConnectionEpoch(host, provider)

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
      subscriptionCredentialPointer(host, provider),
      () => !signal.aborted && subscriptionConnectionEpoch(host, provider) === epoch,
    )
    signal.throwIfAborted()
    bumpConnectionEpoch(host, provider)
    if (host.__jadenseSubscriptionRefresh) delete host.__jadenseSubscriptionRefresh[provider]

    const existing = readSubscriptionProviderState(host, provider)
    const cached = isSameSubscriptionAccount(existing.account, bundle.account) ? existing : { models: [] }
    const committedEpoch = subscriptionConnectionEpoch(host, provider)
    await writeSubscriptionProviderState(host, provider, previous => !signal.aborted && subscriptionConnectionEpoch(host, provider) === committedEpoch ? ({
      ...(isSameSubscriptionAccount(previous.account, bundle.account) ? previous : { models: [] }),
      provider,
      account: bundle.account,
      connectedAt: new Date().toISOString(),
      tokenExpiresAt: bundle.expiresAt,
      authExpired: false,
    }) : previous)

    let models = cached.models
    let modelsError: string | undefined
    if (!models.length) {
      try {
        models = await refreshSubscriptionModelsOwned(host, provider, { fetchImpl: web, signal })
      } catch (error) {
        signal.throwIfAborted()
        modelsError = formatSubscriptionModelFailure(subscriptionModelFailure(error))
      }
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
  const runtime = (host as SubscriptionHost).__jadenseSubscriptionAuthRuntime
  if (runtime) return runtime.authorize(provider, options.fetchImpl)
  return authorizeSubscriptionOwned(host, provider, options)
}

function authorizeSubscriptionOwned(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  options: { fetchImpl?: typeof fetch },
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
  const runtime = (host as SubscriptionHost).__jadenseSubscriptionAuthRuntime
  if (runtime) return runtime.disconnect(provider)
  disconnectSubscriptionOwned(host, provider)
}

async function disconnectSubscriptionOwned(host: ZoteroLike, provider: SubscriptionProviderId) {
  cancelSubscriptionAuthorization(host, provider)
  const typed = host as SubscriptionHost
  bumpConnectionEpoch(typed, provider)
  if (typed.__jadenseSubscriptionRefresh) delete typed.__jadenseSubscriptionRefresh[provider]
  if (typed.__jadenseSubscriptionModelsRefresh) delete typed.__jadenseSubscriptionModelsRefresh[provider]
  await forgetSubscriptionCredential(host, provider)
  emitAuthListeners(typed)
}

function createSubscriptionAuthRuntime(host: ZoteroLike) {
  const shutdown = new AbortController()
  const signal = (caller?: AbortSignal) => caller ? AbortSignal.any([shutdown.signal, caller]) : shutdown.signal
  return {
    ensure: (provider: SubscriptionProviderId, forceRefresh?: boolean, caller?: AbortSignal, fetchImpl?: typeof fetch) =>
      ensureSubscriptionAccessTokenOwned(host, provider, { forceRefresh, signal: signal(caller), fetchImpl }),
    models: (provider: SubscriptionProviderId, caller?: AbortSignal, fetchImpl?: typeof fetch) =>
      refreshSubscriptionModelsOwned(host, provider, { signal: signal(caller), fetchImpl }),
    authorize: (provider: SubscriptionProviderId, fetchImpl?: typeof fetch) => authorizeSubscriptionOwned(host, provider, { fetchImpl }),
    disconnect: (provider: SubscriptionProviderId) => disconnectSubscriptionOwned(host, provider),
    stop: () => shutdown.abort(),
  }
}

export function startSubscriptionAuthRuntime(host: ZoteroLike) {
  const shared = host as SubscriptionHost
  shared.__jadenseSubscriptionAuth = {}
  shared.__jadenseSubscriptionRefresh = {}
  shared.__jadenseSubscriptionModelsRefresh = {}
  shared.__jadenseSubscriptionAuthListeners = new Set()
  shared.__jadenseSubscriptionEpoch = {}
  shared.__jadenseSubscriptionAuthRuntime = createSubscriptionAuthRuntime(host)
}

export async function stopSubscriptionAuthRuntime(host: ZoteroLike) {
  const shared = host as SubscriptionHost
  const pending = [
    ...Object.values(shared.__jadenseSubscriptionAuth ?? {}).map(session => session.promise),
    ...Object.values(shared.__jadenseSubscriptionRefresh ?? {}),
    ...Object.values(shared.__jadenseSubscriptionModelsRefresh ?? {}).map(slot => slot.pending),
  ]
  cancelAllSubscriptionAuthorizations(host)
  shared.__jadenseSubscriptionAuthRuntime?.stop()
  await Promise.allSettled(pending)
  delete shared.__jadenseSubscriptionAuth
  delete shared.__jadenseSubscriptionRefresh
  delete shared.__jadenseSubscriptionModelsRefresh
  delete shared.__jadenseSubscriptionAuthListeners
  delete shared.__jadenseSubscriptionEpoch
  delete shared.__jadenseSubscriptionAuthRuntime
}

/** 发送一次短探针请求验证订阅模型实际连通性；不写入对话历史。 */
export async function testSubscriptionModel(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  modelId: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<string> {
  const web = subscriptionFetch(host, options.fetchImpl)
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
