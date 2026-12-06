import { settingsPrefs } from "./settings-store"
/**
 * 订阅凭据安全存储与公开目录状态：
 * - OAuth 访问/刷新令牌仅保存在 Zotero Gecko 登录管理器（Services.logins），绝不写入明文偏好。
 * - 非敏感的账号摘要与自动同步的模型列表保存在 global 偏好中，供跨窗口模型选择栏即时读取与监听。
 */
import {
  isSubscriptionProviderId,
  SUBSCRIPTION_PROVIDER_IDS,
  type SubscriptionAccountInfo,
  type SubscriptionModel,
  type SubscriptionModelFailure,
  type SubscriptionProviderId,
  type SubscriptionTokenBundle,
} from "@/chat/openai-subscription"
import { normalizeStoredSubscriptionUsage, normalizeSubscriptionUsageFailure, type SubscriptionUsage, type SubscriptionUsageFailure } from "@/chat/openai-subscription-usage"
import { geckoModules } from "./account-credential"
import type { ZoteroLike } from "./runtime"
import { uiText } from "./ui-preferences"

export const SUBSCRIPTION_STATE_PREF_KEY = "extensions.jadenseInZotero.subscriptionState"
const CREDENTIAL_PREF_PREFIX = "extensions.jadenseInZotero.subscriptionCredential."
const POINTER_PREFIX = "jadense-sub-login:v1:"
const LOGIN_ORIGIN = "chrome://jadense-in-zotero"
const LOGIN_REALM = "jadense-subscription-v1"

export type SubscriptionStoredCredential = SubscriptionTokenBundle & {
  version: 1
  provider: SubscriptionProviderId
}

export type SubscriptionProviderState = {
  provider: SubscriptionProviderId
  account?: SubscriptionAccountInfo
  connectedAt?: string
  tokenExpiresAt?: number
  authExpired?: boolean
  models: SubscriptionModel[]
  modelsUpdatedAt?: string
  modelsError?: SubscriptionModelFailure
  usage?: SubscriptionUsageRecord
}

type SubscriptionUsageRecord = {
  credentialPointer: string
  account?: SubscriptionAccountInfo
  data?: SubscriptionUsage
  updatedAt?: string
  error?: SubscriptionUsageFailure
}

export type SubscriptionStateStore = {
  version: 1
  providers: Partial<Record<SubscriptionProviderId, SubscriptionProviderState>>
}

type Login = {
  username: string
  password: string
  init(origin: string, form: null, realm: string, user: string, password: string, usernameField: string, passwordField: string): void
}
type LoginManager = {
  findLogins(origin: string, form: null, realm: string): Login[]
  addLoginAsync(login: Login): Promise<unknown>
  removeLogin(login: Login): void
}
type Platform = {
  ChromeUtils?: { importESModule(path: string): Record<string, unknown> }
  Services?: { logins?: LoginManager }
}
// 密码管理器是跨窗口来源，本地缓存随各调用方释放。
const credentials = new WeakMap<ZoteroLike, Map<SubscriptionProviderId, { pointer: string; credential: SubscriptionStoredCredential }>>()

function credentialCache(host: ZoteroLike) {
  let cache = credentials.get(host)
  if (!cache) { cache = new Map(); credentials.set(host, cache) }
  return cache
}

export function subscriptionCredentialPrefKey(provider: SubscriptionProviderId): string {
  return `${CREDENTIAL_PREF_PREFIX}${provider}`
}

export function allSubscriptionPrefKeys(): string[] {
  return [
    SUBSCRIPTION_STATE_PREF_KEY,
    ...SUBSCRIPTION_PROVIDER_IDS.map(subscriptionCredentialPrefKey),
  ]
}

function loginPlatform(host: ZoteroLike) {
  const chrome = geckoModules(host)
  const services = (globalThis as Platform).Services
    ?? (host.getMainWindow?.() as Platform | undefined)?.Services
    ?? chrome?.importESModule("resource://gre/modules/Services.sys.mjs").Services as Platform["Services"]
  return { chrome, manager: services?.logins }
}

function readGlobalPrefString(host: ZoteroLike, key: string): string {
  try {
    const value = settingsPrefs(host)?.get(key, true)
    return typeof value === "string" ? value.trim() : ""
  } catch {
    return ""
  }
}

export function isSubscriptionCredentialPointer(value: string, provider?: SubscriptionProviderId): boolean {
  if (!value.startsWith(POINTER_PREFIX)) return false
  if (!provider) return true
  return value.startsWith(`${POINTER_PREFIX}${provider}:`)
}

export function subscriptionCredentialPointer(host: ZoteroLike, provider: SubscriptionProviderId): string {
  const saved = readGlobalPrefString(host, subscriptionCredentialPrefKey(provider))
  return isSubscriptionCredentialPointer(saved, provider) ? saved : ""
}

function loginFor(manager: LoginManager, pointer: string): Login | undefined {
  return manager.findLogins(LOGIN_ORIGIN, null, LOGIN_REALM).find((row) => row.username === pointer)
}

function restoreSubscriptionCredential(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  pointer: string,
): SubscriptionStoredCredential | undefined {
  try {
    const manager = loginPlatform(host).manager
    const login = manager && loginFor(manager, pointer)
    if (!login) return undefined
    const parsed = JSON.parse(login.password) as SubscriptionStoredCredential | null
    if (!parsed || parsed.version !== 1 || parsed.provider !== provider || typeof parsed.accessToken !== "string" || !parsed.accessToken.trim()) {
      return undefined
    }
    credentialCache(host).set(provider, { pointer, credential: parsed })
    return parsed
  } catch {
    // 密码管理器锁定或服务未就绪时保留指针，解锁后重读。
    return undefined
  }
}

export function readSubscriptionCredential(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
): SubscriptionStoredCredential | undefined {
  const pointer = subscriptionCredentialPointer(host, provider)
  if (!pointer) { credentials.get(host)?.delete(provider); return undefined }
  const cached = credentials.get(host)?.get(provider)
  if (cached?.pointer === pointer) return cached.credential
  return restoreSubscriptionCredential(host, provider, pointer)
}

function removeSubscriptionLogin(host: ZoteroLike, provider: SubscriptionProviderId, target: string) {
  const cache = credentials.get(host)
  if (cache?.get(provider)?.pointer === target) cache.delete(provider)
  if (!isSubscriptionCredentialPointer(target, provider)) return
  try {
    const manager = loginPlatform(host).manager
    const login = manager && loginFor(manager, target)
    if (login) manager.removeLogin(login)
  } catch {
    // 旧指针已移除，无法再通过插件读取旧登录记录。
  }
}

export async function forgetSubscriptionCredential(host: ZoteroLike, provider: SubscriptionProviderId) {
  const prefs = settingsPrefs(host)
  if (!prefs) return
  const target = subscriptionCredentialPointer(host, provider)
  const { providers } = readSubscriptionStateStore(host)
  delete providers[provider]
  await prefs.setMany([
    { key: subscriptionCredentialPrefKey(provider), value: undefined, global: true },
    { key: SUBSCRIPTION_STATE_PREF_KEY, value: JSON.stringify({ version: 1, providers }), global: true },
  ])
  removeSubscriptionLogin(host, provider, target)
}

/** 原子写入并回读校验新订阅凭据，再替换旧指针；写失败不会覆盖已生效的旧登录。 */
export async function persistSubscriptionCredential(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  bundle: SubscriptionTokenBundle,
  expectedPointer?: string,
  stillCurrent?: () => boolean,
): Promise<SubscriptionStoredCredential> {
  const { chrome, manager } = loginPlatform(host)
  const cryptoApi = host.getMainWindow?.()?.crypto ?? globalThis.crypto
  const prefs = settingsPrefs(host)
  if (!manager || !chrome || !prefs) {
    throw new Error(uiText("无法访问 Zotero 密码管理器，请解锁后重试。", "Unlock the Zotero password manager and try again."))
  }
  const previous = expectedPointer ?? subscriptionCredentialPointer(host, provider)
  const pointer = `${POINTER_PREFIX}${provider}:${cryptoApi.randomUUID()}`
  const { nsLoginInfo } = chrome.importESModule("resource://gre/modules/LoginInfo.sys.mjs") as { nsLoginInfo: new () => Login }
  const credential: SubscriptionStoredCredential = {
    version: 1,
    provider,
    accessToken: bundle.accessToken,
    ...(bundle.refreshToken ? { refreshToken: bundle.refreshToken } : {}),
    ...(bundle.idToken ? { idToken: bundle.idToken } : {}),
    expiresAt: bundle.expiresAt,
    account: bundle.account ?? {},
  }
  const serialized = JSON.stringify(credential)
  const login = new nsLoginInfo()
  login.init(LOGIN_ORIGIN, null, LOGIN_REALM, pointer, serialized, "", "")
  await manager.addLoginAsync(login)
  const cache = credentialCache(host)
  const previousCache = cache.get(provider)
  try {
    if (loginFor(manager, pointer)?.password !== serialized) {
      throw new Error(uiText("未能验证保存的订阅凭据。", "Could not verify the saved subscription credential."))
    }
    await prefs.update(subscriptionCredentialPrefKey(provider), current => {
      const saved = typeof current === "string" && isSubscriptionCredentialPointer(current, provider) ? current : ""
      if (stillCurrent && !stillCurrent() || saved !== previous) {
        throw new Error(uiText("订阅连接操作已被替换。", "The subscription connection changed."))
      }
      // 偏好提交后立即读取新账号的窗口可在安全存储校验后同步拿到新凭据。
      cache.set(provider, { pointer, credential })
      return pointer
    }, true)
  } catch (error) {
    if (subscriptionCredentialPointer(host, provider) !== pointer) {
      if (cache.get(provider)?.pointer === pointer) {
        if (previousCache) cache.set(provider, previousCache)
        else cache.delete(provider)
      }
      try { manager.removeLogin(login) } catch { /* 清理回滚失败不遮盖主错误。 */ }
    }
    throw error
  }
  if (previous && previous !== pointer) removeSubscriptionLogin(host, provider, previous)
  return credential
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function normalizeStoredModel(value: unknown, provider: SubscriptionProviderId): SubscriptionModel | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const id = trimmed(row.id)
  if (!id) return null
  const name = trimmed(row.name) || id
  const description = trimmed(row.description) || undefined
  const contextWindow = positiveInt(row.contextWindow)
  const maxOutputTokens = positiveInt(row.maxOutputTokens)
  const capabilities = Array.isArray(row.capabilities)
    ? [...new Set(row.capabilities.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()))]
    : ["text"]
  const thinkingEfforts = Array.isArray(row.thinkingEfforts)
    ? [...new Set(row.thinkingEfforts.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.trim() !== "auto").map((item) => item.trim()))]
    : undefined
  const rawDefault = trimmed(row.defaultThinkingEffort)
  const defaultThinkingEffort = rawDefault && (!thinkingEfforts || thinkingEfforts.includes(rawDefault)) ? rawDefault : undefined
  return {
    id,
    provider,
    name,
    ...(description ? { description } : {}),
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    capabilities: capabilities.length ? capabilities : ["text"],
    ...(thinkingEfforts?.length ? { thinkingEfforts } : {}),
    ...(defaultThinkingEffort ? { defaultThinkingEffort } : {}),
  }
}

function normalizeAccount(value: unknown): SubscriptionAccountInfo | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  const accountId = trimmed(row.accountId) || undefined
  const userId = trimmed(row.userId) || undefined
  const email = trimmed(row.email) || undefined
  const planType = trimmed(row.planType) || undefined
  const name = trimmed(row.name) || undefined
  if (!accountId && !userId && !email && !planType && !name) return undefined
  return {
    ...(accountId ? { accountId } : {}),
    ...(userId ? { userId } : {}),
    ...(email ? { email } : {}),
    ...(planType ? { planType } : {}),
    ...(name ? { name } : {}),
  }
}

export function isSameSubscriptionAccount(previous?: SubscriptionAccountInfo, next?: SubscriptionAccountInfo): boolean {
  if (!previous || !next || previous.accountId !== next.accountId) return false
  if (previous.userId && next.userId) return previous.userId === next.userId
  if (previous.email && next.email) return previous.email.toLowerCase() === next.email.toLowerCase()
  return Boolean(previous.accountId)
}

export function subscriptionAccountChanged(previous?: SubscriptionAccountInfo, next?: SubscriptionAccountInfo): boolean {
  if (!previous || !next) return false
  if (previous.accountId && next.accountId && previous.accountId !== next.accountId) return true
  if (previous.userId && next.userId) return previous.userId !== next.userId
  return Boolean(previous.email && next.email && previous.email.toLowerCase() !== next.email.toLowerCase())
}

function normalizeStoredModelFailure(value: unknown): SubscriptionModelFailure | undefined {
  if (trimmed(value)) return { kind: "unknown" }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const { kind, status } = value as Record<string, unknown>
  switch (kind) {
    case "network":
    case "format":
    case "empty":
    case "unknown":
      return { kind }
    case "http":
    case "authorization":
      return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
        ? { kind, status }
        : { kind: "unknown" }
    default:
      return undefined
  }
}

function normalizeProviderState(provider: SubscriptionProviderId, value: unknown): SubscriptionProviderState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { provider, models: [] }
  }
  const row = value as Record<string, unknown>
  const models = Array.isArray(row.models)
    ? row.models.map((item) => normalizeStoredModel(item, provider)).filter((item): item is SubscriptionModel => Boolean(item))
    : []
  const account = normalizeAccount(row.account)
  const connectedAt = trimmed(row.connectedAt) || undefined
  const tokenExpiresAt = typeof row.tokenExpiresAt === "number" && Number.isFinite(row.tokenExpiresAt) && row.tokenExpiresAt > 0
    ? row.tokenExpiresAt
    : undefined
  const modelsUpdatedAt = models.length ? trimmed(row.modelsUpdatedAt) || undefined : undefined
  const modelsError = normalizeStoredModelFailure(row.modelsError)
  const usage = normalizeUsageRecord(provider, row.usage)
  return {
    provider,
    ...(account ? { account } : {}),
    ...(connectedAt ? { connectedAt } : {}),
    ...(tokenExpiresAt ? { tokenExpiresAt } : {}),
    ...(row.authExpired === true ? { authExpired: true } : {}),
    models,
    ...(modelsUpdatedAt ? { modelsUpdatedAt } : {}),
    ...(modelsError ? { modelsError } : {}),
    ...(usage ? { usage } : {}),
  }
}

function normalizeUsageRecord(provider: SubscriptionProviderId, value: unknown): SubscriptionUsageRecord | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  const credentialPointer = trimmed(row.credentialPointer)
  if (!isSubscriptionCredentialPointer(credentialPointer, provider)) return undefined
  const account = normalizeAccount(row.account)
  const data = normalizeStoredSubscriptionUsage(row.data)
  const updatedAt = trimmed(row.updatedAt) || undefined
  const error = normalizeSubscriptionUsageFailure(row.error)
  return { credentialPointer, account, data, updatedAt, error }
}

function parseSubscriptionStateStore(host: ZoteroLike, raw: unknown): SubscriptionStateStore {
  if (typeof raw !== "string" || !raw) return { version: 1, providers: {} }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== "object" || !parsed.providers || typeof parsed.providers !== "object") {
      return { version: 1, providers: {} }
    }
    const providers: Partial<Record<SubscriptionProviderId, SubscriptionProviderState>> = {}
    for (const [key, value] of Object.entries(parsed.providers as Record<string, unknown>)) {
      if (!isSubscriptionProviderId(key)) continue
      const state = normalizeProviderState(key, value)
      const account = readSubscriptionCredential(host, key)?.account
      providers[key] = subscriptionAccountChanged(state.account, account) ? { provider: key, models: [] } : state
    }
    return { version: 1, providers }
  } catch {
    return { version: 1, providers: {} }
  }
}

export function readSubscriptionStateStore(host: ZoteroLike): SubscriptionStateStore {
  return parseSubscriptionStateStore(host, readGlobalPrefString(host, SUBSCRIPTION_STATE_PREF_KEY))
}

export function readSubscriptionProviderState(host: ZoteroLike, provider: SubscriptionProviderId): SubscriptionProviderState {
  return readSubscriptionStateStore(host).providers[provider] ?? { provider, models: [] }
}

export function writeSubscriptionProviderState(
  host: ZoteroLike,
  provider: SubscriptionProviderId,
  update: SubscriptionProviderState | ((previous: SubscriptionProviderState) => SubscriptionProviderState),
) {
  return settingsPrefs(host)?.update(SUBSCRIPTION_STATE_PREF_KEY, raw => {
    const { providers } = parseSubscriptionStateStore(host, raw)
    const previous = providers[provider] ?? { provider, models: [] }
    const state = typeof update === "function" ? update(previous) : update
    if (state === previous) return raw
    providers[provider] = normalizeProviderState(provider, state)
    return JSON.stringify({ version: 1, providers } satisfies SubscriptionStateStore)
  }, true)
}

export function observeSubscriptionState(host: ZoteroLike, changed: () => void): () => void {
  const observers: unknown[] = []
  for (const key of allSubscriptionPrefKeys()) {
    try {
      const id = settingsPrefs(host)?.registerObserver?.(key, changed, true)
      if (id !== undefined) observers.push(id)
    } catch {
      // 可选跨窗监听不可阻断界面渲染。
    }
  }
  return () => {
    for (const id of observers) {
      try { settingsPrefs(host)?.unregisterObserver?.(id) } catch { /* 继续清理其余监听。 */ }
    }
  }
}
