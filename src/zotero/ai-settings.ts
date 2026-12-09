import { uiText } from "@/zotero/ui-preferences"
/**
 * Zotero 本地功能模型选择与 BYOK 提供商、模型目录。
 * 旧通道仅用于升级迁移；功能偏好与目录编辑独立，兼容未知附加字段。
 */
import {
  DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
  DEFAULT_BYOK_PROTOCOL,
  byokConfigurationIssue,
  defaultByokBaseUrl,
  defaultByokConfig,
  isByokProtocol,
  type ByokConfig,
  type ByokProtocol,
} from "@/chat/byok-chat"
import {
  isSubscriptionProviderId,
  subscriptionProviderDescriptor,
  type SubscriptionProviderId,
} from "@/chat/openai-subscription"
import type { JadenseChatSelection, JadenseChatModelCatalog } from "@/jadense/api"
import { AI_INITIAL_MODEL_PREF_KEY, readConnection, type ZoteroLike } from "./runtime"
import { readSubscriptionCredential, readSubscriptionProviderState, subscriptionCredentialPointer } from "./subscription-credential"
import { forgetByokCredential, readByokCredential, saveByokCredential, validByokCredentialReference } from "./byok-credential"
import { geckoModules } from "./account-credential"
import { settingsPrefs, settingsStorageStatus, type SettingsMigration } from "./settings-store"

const PREF_AI_ROUTE = "extensions.jadenseInZotero.aiRoute"
export const PREF_BYOK_CONFIG = "extensions.jadenseInZotero.byokConfig"
export const JADENSE_CHAT_MODEL_PREF_KEY = "extensions.jadenseInZotero.jadenseChatModel"
export const PAPER_ANALYSIS_MODEL_PREF_KEY = "extensions.jadenseInZotero.paperAnalysisModel"
export const AUTO_FOLLOW_CHAT_MODEL_PREF_KEY = "extensions.jadenseInZotero.autoFollowChatModel"
export const AI_MODEL_SETTINGS_PREF_KEY = "extensions.jadenseInZotero.aiModelSettings"

export type AiRoute = "jadense" | "byok" | "subscription"

export type SubscriptionModelConfig = {
  provider: SubscriptionProviderId
  model: string
  modelName: string
  thinkingEffort?: string
}

export type FeatureModelSelection =
  | { route: "jadense"; selection?: JadenseChatSelection }
  | { route: "byok"; modelId: string; thinkingEffort?: string }
  | { route: "subscription"; provider: SubscriptionProviderId; modelId: string; thinkingEffort?: string }

export type PaperAnalysisModelSelection = FeatureModelSelection

export const AI_FEATURES = ["chat", "translation", "fullTranslation", "analysis", "figure"] as const
export const AI_SETTINGS_FEATURES = ["chat", "translation", "analysis"] as const
export type AiFeature = typeof AI_FEATURES[number]
export const AI_FEATURE_LABELS: Record<AiFeature, string> = {
  get chat() { return uiText("AI 对话", "AI Chat") },
  get translation() { return uiText("翻译", "Translation") },
  get fullTranslation() { return uiText("翻译", "Translation") },
  get analysis() { return uiText("文献解析", "Literature analysis") },
  get figure() { return uiText("图片解读", "Image interpretation") },
}
export const FEATURE_MODEL_PREF_KEYS: Record<AiFeature, string> = {
  chat: "extensions.jadenseInZotero.chatModel",
  translation: "extensions.jadenseInZotero.selectionTranslationModel",
  fullTranslation: "extensions.jadenseInZotero.fullTranslationModel",
  analysis: PAPER_ANALYSIS_MODEL_PREF_KEY,
  figure: "extensions.jadenseInZotero.figureModel",
}

export type ByokProvider = {
  id: string
  name: string
  protocol: ByokProtocol
  baseUrl: string
  apiKey: string
  credentialRef?: string
}

export type ByokModel = {
  id: string
  providerId: string
  name: string
  model: string
  contextWindow?: number
  maxOutputTokens?: number
  thinkingEfforts?: string[]
}

export const DEFAULT_BYOK_THINKING_EFFORTS = ["low", "medium", "high"] as const
export const BYOK_THINKING_PRESETS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const

/** 自定义项只影响可选档位；空值恢复默认，未知但有效的 Provider 值原样保留。 */
export function normalizeByokThinkingEfforts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = [...new Set(value.filter((item): item is string => typeof item === "string").map(item => item.trim()).filter(item => item && item !== "auto"))]
  return values.length ? values : undefined
}

export function byokModelThinkingEfforts(model?: ByokModel): string[] {
  return model?.thinkingEfforts?.length ? [...model.thinkingEfforts] : [...DEFAULT_BYOK_THINKING_EFFORTS]
}

export type ByokSettings = {
  version: 2
  activeProviderId: string
  activeModelId: string
  providers: ByokProvider[]
  models: ByokModel[]
}

function prefString(zotero: ZoteroLike, key: string) {
  try {
    const value = settingsPrefs(zotero)?.get(key)
    return typeof value === "string" ? value : ""
  } catch {
    return ""
  }
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function positiveInteger(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function trimBaseUrl(value: string) {
  return value.trim().replace(/\/+$/g, "")
}

function defaultProvider(): ByokProvider {
  return {
    id: "default-provider",
    name: "自定义提供商",
    protocol: DEFAULT_BYOK_PROTOCOL,
    baseUrl: "",
    apiKey: "",
  }
}

export function defaultByokSettings(): ByokSettings {
  return { version: 2, activeProviderId: "default-provider", activeModelId: "", providers: [defaultProvider()], models: [] }
}

function normalizeProvider(value: unknown): ByokProvider | null {
  if (!value || typeof value !== "object") return null
  const row = value as Record<string, unknown>
  const id = text(row.id)
  if (!id) return null
  const protocol = isByokProtocol(row.protocol) ? row.protocol : DEFAULT_BYOK_PROTOCOL
  return {
    id,
    name: text(row.name) || "自定义提供商",
    protocol,
    baseUrl: trimBaseUrl(text(row.baseUrl)),
    apiKey: text(row.apiKey),
    ...(validByokCredentialReference(row.credentialRef) ? { credentialRef: row.credentialRef } : {}),
  }
}

function normalizeModel(value: unknown, providerIds: Set<string>): ByokModel | null {
  if (!value || typeof value !== "object") return null
  const row = value as Record<string, unknown>
  const id = text(row.id)
  const providerId = text(row.providerId)
  if (!id || !providerIds.has(providerId)) return null
  const model = text(row.model)
  const contextWindow = positiveInteger(row.contextWindow)
  const maxOutputTokens = positiveInteger(row.maxOutputTokens)
  const thinkingEfforts = normalizeByokThinkingEfforts(row.thinkingEfforts)
  return {
    id,
    providerId,
    name: text(row.name) || model || "未命名模型",
    model,
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(thinkingEfforts ? { thinkingEfforts } : {}),
  }
}

function normalizeV2(row: Record<string, unknown>): ByokSettings {
  const providers = (Array.isArray(row.providers) ? row.providers : [])
    .map(normalizeProvider)
    .filter((provider): provider is ByokProvider => Boolean(provider))
  if (providers.length === 0) providers.push(defaultProvider())
  const providerIds = new Set(providers.map((provider) => provider.id))
  const models = (Array.isArray(row.models) ? row.models : [])
    .map((model) => normalizeModel(model, providerIds))
    .filter((model): model is ByokModel => Boolean(model))
  const requestedProviderId = text(row.activeProviderId)
  const requestedModelId = text(row.activeModelId)
  const selectedModel = models.find((model) => model.id === requestedModelId)
  const activeProviderId = selectedModel?.providerId
    ?? (providerIds.has(requestedProviderId) ? requestedProviderId : providers[0].id)
  const activeModelId = selectedModel?.id
    ?? models.find((model) => model.providerId === activeProviderId)?.id
    ?? ""
  return { version: 2, activeProviderId, activeModelId, providers, models }
}

function migrateLegacy(row: Record<string, unknown>): ByokSettings {
  const fallback = defaultByokConfig()
  const protocol = isByokProtocol(row.protocol) ? row.protocol : fallback.protocol
  const configuredBaseUrl = trimBaseUrl(text(row.baseUrl))
  const provider: ByokProvider = {
    id: "default-provider",
    name: configuredBaseUrl && configuredBaseUrl !== defaultByokBaseUrl(protocol)
      ? "自定义提供商"
      : protocol === "anthropic-messages" ? "Anthropic" : "OpenAI",
    protocol,
    baseUrl: configuredBaseUrl || defaultByokBaseUrl(protocol),
    apiKey: text(row.apiKey),
  }
  const modelId = text(row.model)
  const model: ByokModel | null = modelId ? {
    id: "default-model",
    providerId: provider.id,
    name: modelId,
    model: modelId,
    maxOutputTokens: positiveInteger(row.maxOutputTokens) ?? DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
  } : null
  return {
    version: 2,
    activeProviderId: provider.id,
    activeModelId: model?.id ?? "",
    providers: [provider],
    models: model ? [model] : [],
  }
}

export function readAiRoute(zotero: ZoteroLike): AiRoute {
  return prefString(zotero, PREF_AI_ROUTE) === "byok" ? "byok" : "jadense"
}

export function saveAiRoute(zotero: ZoteroLike, route: AiRoute) {
  const storage = settingsPrefs(zotero)
  if (storage?.managed(PREF_AI_ROUTE)) return storage.set(PREF_AI_ROUTE, route)
  zotero.Prefs?.set(PREF_AI_ROUTE, route)
}

const DEFAULT_JADENSE_MODEL = { kind: "model", modelId: "deepseek-v4-flash-vision-exp" } as const

/** 缺省与旧版账号默认选择统一到具体模型；是否已连接仍由功能运行状态判断。 */
export function normalizeJadenseChatSelection(value: unknown, catalog?: JadenseChatModelCatalog | null): { kind: "model"; modelId: string; thinkingEffort?: string } {
  const fallback = () => {
    const selected = catalog?.defaultSelection
    return selected?.kind === "model" && selected.modelId.trim() ? { kind: "model" as const, modelId: selected.modelId.trim() } : DEFAULT_JADENSE_MODEL
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_JADENSE_MODEL
  const row = value as Record<string, unknown>
  const modelId = text(row.modelId)
  if (row.kind === "auto" || row.kind === "route" || row.kind === "default") return fallback()
  if (row.kind === "model" && modelId) return { kind: "model", modelId, ...(text(row.thinkingEffort) ? { thinkingEffort: text(row.thinkingEffort) } : {}) }
  return DEFAULT_JADENSE_MODEL
}

export function readJadenseChatSelection(zotero: ZoteroLike): JadenseChatSelection {
  try {
    const raw = prefString(zotero, JADENSE_CHAT_MODEL_PREF_KEY)
    return raw ? normalizeJadenseChatSelection(JSON.parse(raw), currentModelCatalog(zotero)) : DEFAULT_JADENSE_MODEL
  } catch {
    return DEFAULT_JADENSE_MODEL
  }
}

export function saveJadenseChatSelection(zotero: ZoteroLike, selection: JadenseChatSelection) {
  const normalized = normalizeJadenseChatSelection(selection, currentModelCatalog(zotero))
  const storage = settingsPrefs(zotero)
  if (storage?.managed(JADENSE_CHAT_MODEL_PREF_KEY)) {
    return Promise.resolve(storage.set(JADENSE_CHAT_MODEL_PREF_KEY, JSON.stringify(normalized))).then(() => normalized)
  }
  zotero.Prefs?.set(JADENSE_CHAT_MODEL_PREF_KEY, JSON.stringify(normalized))
  return normalized
}

/** 功能配置默认跟随对话模型；只有明确保存 false 时才启用逐功能模型。 */
export function readAutoFollowChatModel(zotero: ZoteroLike) {
  return readAiModelSettings(zotero).followChatModel
}

export function saveAutoFollowChatModel(zotero: ZoteroLike, enabled: boolean) {
  return changeAiModelSettings(zotero, settings => ({ ...settings, followChatModel: enabled }), enabled)
}

export function jadenseChatSelectionKey(selection: JadenseChatSelection, catalog?: JadenseChatModelCatalog | null) {
  return `model:${normalizeJadenseChatSelection(selection, catalog).modelId}`
}

export function jadenseChatSelectionFromKey(value: string, catalog?: JadenseChatModelCatalog | null): JadenseChatSelection {
  const [kind, ...parts] = value.split(":")
  const id = parts.join(":").trim()
  if (kind === "model" && id) return { kind, modelId: id }
  return normalizeJadenseChatSelection(kind === "auto" || kind === "route" ? { kind: "auto" } : value, catalog)
}

export function normalizeFeatureModelSelection(value: unknown, catalog?: JadenseChatModelCatalog | null): FeatureModelSelection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.route === "jadense") {
    if (row.selection === undefined) return { route: "jadense" }
    return { route: "jadense", selection: normalizeJadenseChatSelection(row.selection, catalog) }
  }
  if (row.route === "subscription") {
    if (!isSubscriptionProviderId(row.provider)) return null
    const thinkingEffort = text(row.thinkingEffort)
    return {
      route: "subscription",
      provider: row.provider,
      modelId: text(row.modelId),
      ...(thinkingEffort && thinkingEffort !== "auto" ? { thinkingEffort } : {}),
    }
  }
  // 保留升级时尚未配置模型的 BYOK 目的地，不自动改发攻玉。
  if (row.route !== "byok") return null
  const thinkingEffort = text(row.thinkingEffort)
  return { route: "byok", modelId: text(row.modelId), ...(thinkingEffort && thinkingEffort !== "auto" ? { thinkingEffort } : {}) }
}

export const LEGACY_TRANSLATION_MODEL_PREF = "extensions.jadenseInZotero.translationModel"

function storedFeatureModelSelection(zotero: ZoteroLike, feature: AiFeature) {
  try { return normalizeFeatureModelSelection(JSON.parse(prefString(zotero, FEATURE_MODEL_PREF_KEYS[feature]) || String(zotero.Prefs?.get(FEATURE_MODEL_PREF_KEYS[feature], true) ?? '') || ((feature === "translation" || feature === "fullTranslation") ? prefString(zotero, LEGACY_TRANSLATION_MODEL_PREF) : "")), currentModelCatalog(zotero)) }
  catch { return null }
}

function readInitialFeatureModelSelection(zotero: ZoteroLike): FeatureModelSelection | null {
  try {
    const row = JSON.parse(prefString(zotero, AI_INITIAL_MODEL_PREF_KEY)) as Record<string, unknown>
    if (row?.route === "jadense") return { route: "jadense", selection: readJadenseChatSelection(zotero) }
    if (row?.route === "byok" && text(row.modelId)) return { route: "byok", modelId: text(row.modelId) }
    if (row?.route === "subscription" && isSubscriptionProviderId(row.provider) && text(row.modelId)) {
      return { route: "subscription", provider: row.provider, modelId: text(row.modelId) }
    }
  } catch { /* 未完成初始化时保持未选择。 */ }
  return null
}

function readLegacyFeatureModelSelection(zotero: ZoteroLike): FeatureModelSelection | null {
  if (readAiRoute(zotero) === "byok") {
    const modelId = readByokMetadata(zotero).activeModelId
    return modelId ? { route: "byok", modelId } : null
  }
  // 迁移旧的显式 Chat 模型或已有令牌；没有任何配置的新 profile 保持未选择。
  if (prefString(zotero, JADENSE_CHAT_MODEL_PREF_KEY) || readConnection(zotero).token) {
    return { route: "jadense", selection: readJadenseChatSelection(zotero) }
  }
  return null
}

type ModelSlot = Exclude<AiFeature, 'fullTranslation'>
type AiModelSettings = { version: 1; followChatModel: boolean; models: Record<ModelSlot, FeatureModelSelection>; chatDefaultMigration0610?: true; followChatMigration100?: true }
const slot = (feature: AiFeature): ModelSlot => feature === 'fullTranslation' ? 'translation' : feature
const modelCatalogs = new WeakMap<ZoteroLike, { identity: string; catalog: JadenseChatModelCatalog }>()
const migrationFailures = new WeakSet<ZoteroLike>()

/** 目录只用于显式保存时的默认值；缺目录不阻断调用，也不在展示时偷偷改偏好。 */
function catalogIdentity(host: ZoteroLike) { const { baseUrl, token } = readConnection(host); return JSON.stringify([baseUrl, token]) }
function currentModelCatalog(host: ZoteroLike) { const cache = host.__jadenseAiModelCatalogs ?? modelCatalogs.get(host); return cache?.identity === catalogIdentity(host) ? cache.catalog : undefined }
export function rememberAiModelCapabilities(host: ZoteroLike, catalog: JadenseChatModelCatalog) {
  const entry = { identity: catalogIdentity(host), catalog }
  modelCatalogs.set(host, entry)
  try { host.__jadenseAiModelCatalogs = entry } catch { /* 测试用冻结宿主对象回退到模块级 WeakMap。 */ }
}
export function aiModelMigrationFailed(host: ZoteroLike) { return migrationFailures.has(host) }
export function featureFollowsChat(host: ZoteroLike, feature: AiFeature) {
  return feature === 'figure' || feature === 'analysis' && readAutoFollowChatModel(host)
}

function legacyAiModelSettings(zotero: ZoteroLike): AiModelSettings {
  const hasLegacyChatSelection = Boolean(prefString(zotero, JADENSE_CHAT_MODEL_PREF_KEY))
  const initial = readInitialFeatureModelSelection(zotero)
  const legacy = initial ? null : readLegacyFeatureModelSelection(zotero)
  const inherited = initial ?? legacy ?? { route: "jadense" as const }
  const selections = {} as Record<AiFeature, FeatureModelSelection>
  for (const feature of AI_FEATURES) {
    const stored = storedFeatureModelSelection(zotero, feature)
    const fallback = legacy && hasLegacyChatSelection && inherited.route === "jadense" && feature !== "chat" && feature !== "figure"
      ? { route: "jadense" as const }
      : inherited
    selections[feature] = stored ?? normalizeFeatureModelSelection(fallback, currentModelCatalog(zotero))!
  }
  const followChatModel = settingsPrefs(zotero)?.get(AUTO_FOLLOW_CHAT_MODEL_PREF_KEY) !== false
  const configured = (value: FeatureModelSelection | null | undefined) => value && (value.route === 'byok' || value.route === 'subscription' || value.selection) ? value : undefined
  const translation = (followChatModel ? configured(selections.chat) : undefined)
    ?? configured(storedFeatureModelSelection(zotero, 'fullTranslation'))
    ?? configured(storedFeatureModelSelection(zotero, 'translation')) ?? initial ?? configured(selections.fullTranslation) ?? { route: 'jadense' }
  return { version: 1, followChatModel, models: { chat: selections.chat, translation, analysis: selections.analysis, figure: selections.figure } }
}

function parseAiModelSettings(zotero: ZoteroLike, saved: unknown): AiModelSettings | undefined {
  try {
    const row = JSON.parse(String(saved ?? 'null'))
    if (!row || row.version !== 1 || !row.models || typeof row.models !== 'object') return
    const fallback = legacyAiModelSettings(zotero)
    return {
      version: 1,
      followChatModel: row.followChatModel !== false,
      ...(row.chatDefaultMigration0610 === true ? { chatDefaultMigration0610: true as const } : {}),
      ...(row.followChatMigration100 === true ? { followChatMigration100: true as const } : {}),
      models: Object.fromEntries(
      (['chat', 'translation', 'analysis', 'figure'] as const).map(feature => [feature, normalizeFeatureModelSelection(row.models[feature], currentModelCatalog(zotero)) ?? fallback.models[feature]]),
      ) as AiModelSettings['models'],
    }
  } catch { return }
}

function storedAiModelSettings(zotero: ZoteroLike) {
  try { return parseAiModelSettings(zotero, settingsPrefs(zotero)?.get(AI_MODEL_SETTINGS_PREF_KEY, true)) }
  catch { return undefined }
}

/** 读取纯函数；迁移失败时仍使用同一旧配置投影，不能重置用户的目的地。 */
function readAiModelSettings(zotero: ZoteroLike) { return storedAiModelSettings(zotero) ?? legacyAiModelSettings(zotero) }
function changeAiModelSettings<T>(zotero: ZoteroLike, change: (settings: AiModelSettings) => AiModelSettings, result: T): T | Promise<T> {
  const storage = settingsPrefs(zotero)
  if (storage?.managed(AI_MODEL_SETTINGS_PREF_KEY)) {
    return Promise.resolve(storage.update(AI_MODEL_SETTINGS_PREF_KEY, saved =>
      JSON.stringify(change(parseAiModelSettings(zotero, saved) ?? legacyAiModelSettings(zotero))), true))
      .then(() => { migrationFailures.delete(zotero); return result })
  }
  if (!zotero.Prefs?.set) throw new Error(uiText('模型设置无法保存。', 'Model settings could not be saved.'))
  zotero.Prefs.set(AI_MODEL_SETTINGS_PREF_KEY, JSON.stringify(change(readAiModelSettings(zotero))), true)
  migrationFailures.delete(zotero)
  return result
}

/** 显式启动迁移；空 profile 留待首次连接，旧键不清除、不再双写。 */
export function initializeFeatureModelSelections(zotero: ZoteroLike, waitForCommit?: false): Record<AiFeature, FeatureModelSelection>
export function initializeFeatureModelSelections(zotero: ZoteroLike, waitForCommit: true): Record<AiFeature, FeatureModelSelection> | Promise<Record<AiFeature, FeatureModelSelection>>
export function initializeFeatureModelSelections(zotero: ZoteroLike, waitForCommit = false) {
  const saved = storedAiModelSettings(zotero), settings = saved ?? legacyAiModelSettings(zotero)
  const initial = readInitialFeatureModelSelection(zotero)
  let initialized = false
  if (saved) {
    try {
      const raw = JSON.parse(String(settingsPrefs(zotero)?.get(AI_MODEL_SETTINGS_PREF_KEY, true)))
      initialized = AI_SETTINGS_FEATURES.some(feature =>
        raw.models?.[feature]?.route === 'jadense' && raw.models[feature].selection?.kind === 'route')
    } catch { /* 不可读取的可选偏好留待下次启动。 */ }
  }
  if (saved && initial) for (const feature of AI_SETTINGS_FEATURES) {
    const previous = settings.models[feature]
    if (previous.route === 'jadense' && !previous.selection) { settings.models[feature] = initial; initialized = true }
  }
  const selections = { ...settings.models, fullTranslation: settings.models.translation }
  if (initialized || !saved && Object.values(settings.models).some(value => value.route === 'byok' || value.route === 'subscription' || value.selection)) {
    try {
      const write = changeAiModelSettings(zotero, latest => {
        if (!initial) return latest
        const models = { ...latest.models }
        for (const feature of AI_SETTINGS_FEATURES) {
          const current = models[feature]
          if (current.route === 'jadense' && !current.selection) models[feature] = initial
        }
        return { ...latest, models }
      }, undefined)
      if (write) {
        const committed = write.then(() => selections, () => { migrationFailures.add(zotero); return selections })
        if (waitForCommit) return committed
      }
    } catch { migrationFailures.add(zotero) }
  }
  return selections
}

/** 仅 0.6.10 首次启动时改一次攻玉对话模型；完成标记和选择原子地写入同一偏好。 */
export function migrateChatDefault0610(zotero: ZoteroLike, buildId: string): boolean | Promise<boolean> {
  if (!/^0\.6\.10(?:-|$)/.test(buildId)) return false
  const settings = readAiModelSettings(zotero)
  if (settings.chatDefaultMigration0610) return true
  try {
    const written = changeAiModelSettings(zotero, latest => {
      if (latest.chatDefaultMigration0610) return latest
      const models = latest.models.chat.route === 'jadense'
        ? { ...latest.models, chat: { route: 'jadense' as const, selection: { kind: 'model' as const, modelId: 'qwen-3.8-flash' } } }
        : latest.models
      return { ...latest, models, chatDefaultMigration0610: true }
    }, true)
    return typeof written === 'boolean' ? written : written.catch(() => false)
  } catch { return false }
}

/** 仅 1.0.0 首次启动时恢复一次默认跟随；标记完成后保留用户随后手动关闭的选择。 */
export function migrateAutoFollowChatModel100(zotero: ZoteroLike, buildId: string): boolean | Promise<boolean> {
  if (!/^1\.0\.0(?:-|$)/.test(buildId)) return false
  if (readAiModelSettings(zotero).followChatMigration100) return true
  try {
    const written = changeAiModelSettings(zotero, latest => latest.followChatMigration100
      ? latest
      : { ...latest, followChatModel: true, followChatMigration100: true }, true)
    return typeof written === 'boolean' ? written : written.catch(() => false)
  } catch { return false }
}

/** 新记录为 global 路径；跨窗通知与持久化采用完全相同的物理地址。 */
export function observeAiModelSettings(host: ZoteroLike, changed: () => void) {
  const storage = settingsPrefs(host)
  let observer: unknown
  try { observer = storage?.registerObserver?.(AI_MODEL_SETTINGS_PREF_KEY, changed, true) } catch { /* 可选通知不影响保存。 */ }
  return () => { if (observer !== undefined) storage?.unregisterObserver?.(observer) }
}

/** 面向用户的当前模型摘要，不包含凭据；传统翻译入口由调用方展示服务名称。 */
export function featureModelDescription(host: ZoteroLike, feature: AiFeature) {
  const value = effectiveFeatureModelSelection(host, feature)
  if (value.route === 'byok') {
    const model = readByokMetadata(host).models.find(model => model.id === value.modelId)
    const valid = Boolean(value.thinkingEffort && byokModelThinkingEfforts(model).includes(value.thinkingEffort))
    return `BYOK · ${model?.name ?? value.modelId} · ${valid ? value.thinkingEffort : uiText('提供商默认', 'Provider default')}`
  }
  if (value.route === 'subscription') {
    const providerLabel = subscriptionProviderDescriptor(value.provider).shortName()
    const model = readSubscriptionProviderState(host, value.provider).models.find(item => item.id === value.modelId)
    const efforts = model?.thinkingEfforts ?? []
    const valid = Boolean(value.thinkingEffort && efforts.includes(value.thinkingEffort))
    return `${providerLabel} · ${model?.name ?? value.modelId} · ${valid ? value.thinkingEffort : uiText('模型默认', 'Model default')}`
  }
  if (!value.selection) return uiText('未选择模型', 'No model selected')
  if (value.selection.kind !== 'model') return uiText('模型默认', 'Model default')
  const effort = value.selection.thinkingEffort ?? uiText('模型默认', 'Model default')
  return `${value.selection.modelId} · ${uiText('已选', 'Selected')} ${effort}`
}

export function readFeatureModelSelection(zotero: ZoteroLike, feature: AiFeature): FeatureModelSelection {
  return readAiModelSettings(zotero).models[slot(feature)]
}

/** 图片对话始终使用对话模型；解析可选跟随，翻译始终独立。旧图片槽位仅保留兼容读取。 */
export function effectiveFeatureModelSelection(zotero: ZoteroLike, feature: AiFeature): FeatureModelSelection {
  return readFeatureModelSelection(zotero, featureFollowsChat(zotero, feature) ? 'chat' : feature)
}

/** 选择只写所属功能；不改变 BYOK 编辑器当前项或其他功能。 */
export function saveFeatureModelSelection(zotero: ZoteroLike, feature: AiFeature, selection: FeatureModelSelection, catalog = currentModelCatalog(zotero), expectedSelectionKey?: string) {
  let normalized = normalizeFeatureModelSelection(selection, catalog)
  // 目的地完整性：不能把不完整的显式选择默认成另一个提供商。
  if (!normalized || (normalized.route === "byok" && !normalized.modelId)) throw new Error(uiText("BYOK 模型不能为空。", "Select a BYOK model."))
  if (normalized.route === "subscription" && !normalized.modelId) throw new Error(uiText("订阅模型不能为空。", "Select a subscription model."))
  if (normalized.route === 'jadense' && normalized.selection?.kind === 'model' && !normalized.selection.thinkingEffort) {
    const selected = normalized.selection
    const option = catalog?.options.find(option => option.kind === 'model' && option.modelId === selected.modelId)
    {
      const efforts = option?.reasoningConfig?.reasoningEfforts ?? []
      const fallback = option?.defaultThinkingEffort
      const supportedDefault = fallback && (fallback !== 'none' || option?.reasoningConfig?.reasoningRequired === false)
        && (fallback === 'auto' || efforts.includes(fallback)) ? fallback : 'auto'
      const thinkingEffort = slot(feature) === 'translation' ? ['low', 'minimal'].find(value => efforts.includes(value)) ?? supportedDefault : supportedDefault
      normalized = { route: 'jadense', selection: { ...selected, thinkingEffort } }
    }
  }
  const selected = normalized
  return changeAiModelSettings(zotero, settings => {
    if (expectedSelectionKey !== undefined && featureModelSelectionKey(settings.models[slot(feature)]) !== expectedSelectionKey) return settings
    return { ...settings, models: { ...settings.models, [slot(feature)]: selected } }
  }, selected)
}

export function readPaperAnalysisModelSelection(zotero: ZoteroLike) {
  return readFeatureModelSelection(zotero, "analysis")
}

export function savePaperAnalysisModelSelection(zotero: ZoteroLike, selection: PaperAnalysisModelSelection) {
  return saveFeatureModelSelection(zotero, "analysis", selection)
}

export function featureModelSelectionKey(selection: FeatureModelSelection) {
  if (selection.route === "byok") return `byok:${selection.modelId}`
  if (selection.route === "subscription") return `sub:${selection.provider}:${selection.modelId}`
  return selection.selection ? jadenseChatSelectionKey(selection.selection) : ""
}

export function featureModelSelectionFromKey(value: string): FeatureModelSelection {
  if (value.startsWith("byok:")) return { route: "byok", modelId: value.slice(5) }
  if (value.startsWith("sub:")) {
    const rest = value.slice(4)
    const separator = rest.indexOf(":")
    const provider = separator > 0 ? rest.slice(0, separator) : ""
    const modelId = separator > 0 ? rest.slice(separator + 1).trim() : ""
    if (isSubscriptionProviderId(provider) && modelId) {
      return { route: "subscription", provider, modelId }
    }
  }
  return { route: "jadense", selection: jadenseChatSelectionFromKey(value) }
}

/** 读取并校验当前订阅模型选择；仅保留模型支持的思考档位，过期档位局部回落至模型默认。 */
export function readSubscriptionConfigForSelection(
  zotero: ZoteroLike,
  selection: { provider: SubscriptionProviderId; modelId: string; thinkingEffort?: string },
): { config: SubscriptionModelConfig | null; issue: string } {
  const providerLabel = subscriptionProviderDescriptor(selection.provider).shortName()
  const pointer = subscriptionCredentialPointer(zotero, selection.provider)
  if (!pointer) {
    return {
      config: null,
      issue: uiText(`请先在「设置 → 订阅接入」中登录 ${providerLabel}。`, `Sign in to ${providerLabel} in Settings → Subscriptions first.`),
    }
  }
  const credential = readSubscriptionCredential(zotero, selection.provider)
  if (!credential) {
    return {
      config: null,
      issue: uiText(`无法读取已保存的 ${providerLabel} 凭据；请解锁 Zotero 密码管理器后在「设置 → 订阅接入」恢复。`, `Saved ${providerLabel} credentials are locked. Unlock the Zotero password manager and restore in Settings → Subscriptions.`),
    }
  }
  const stored = readSubscriptionProviderState(zotero, selection.provider)
  if (stored.authExpired) {
    return {
      config: null,
      issue: uiText(`${providerLabel} 授权已过期，请在「设置 → 订阅接入」中重新登录。`, `Your ${providerLabel} authorization expired. Sign in again in Settings → Subscriptions.`),
    }
  }
  const model = stored.models.find((item) => item.id === selection.modelId.trim())
  if (!model) {
    return {
      config: null,
      issue: uiText(`已选择的 ${providerLabel} 模型当前不可用；请在「设置 → 订阅接入」刷新模型列表，或在「设置 → 功能配置」重新选择。`, `The selected ${providerLabel} model is unavailable. Refresh models in Settings → Subscriptions or choose another in Settings → Feature settings.`),
    }
  }
  const efforts = model.thinkingEfforts ?? []
  const thinkingEffort = selection.thinkingEffort && efforts.includes(selection.thinkingEffort)
    ? selection.thinkingEffort
    : undefined
  return {
    config: {
      provider: selection.provider,
      model: model.id,
      modelName: model.name || model.id,
      ...(thinkingEffort ? { thinkingEffort } : {}),
    },
    issue: "",
  }
}

/** 所选模型失效只影响所属功能，不跨提供商回退；目录加载不参与运行时准入。 */
export function featureModelState(zotero: ZoteroLike, feature: AiFeature, invalidToken: string | null = null) {
  const selection = effectiveFeatureModelSelection(zotero, feature)
  const storage = settingsPrefs(zotero)
  const storageIssue = storage?.managed(AI_MODEL_SETTINGS_PREF_KEY) && !storage.writable(AI_MODEL_SETTINGS_PREF_KEY)
    ? uiText('本地模型设置暂不可用，请在设置中恢复后重试。', 'Local model settings are unavailable. Restore access in Settings and retry.') : ''
  if (selection.route === "jadense" && !selection.selection) {
    return { selection, route: selection.route, ready: false, label: uiText("未选择模型", "No model selected"), issue: storageIssue || uiText("请先连接攻玉、登录订阅或配置 BYOK，然后前往「设置 → 功能配置」选择模型。", "Connect Jadense, sign in to a subscription, or configure BYOK, then choose a model in Settings → Feature settings.") }
  }
  if (selection.route === "jadense") {
    const token = storageIssue ? '' : readConnection(zotero).token
    const invalid = Boolean(token && token === invalidToken)
    return { selection, route: selection.route, ready: Boolean(token) && !invalid, label: uiText("攻玉", "Jadense"), issue: storageIssue || (token
      ? invalid ? uiText("授权已失效，请在「连接攻玉」中重新连接账号。", "Your Jadense token is invalid or expired. Reconnect in Connect Jadense.") : ""
      : uiText("请先在「连接攻玉」中连接账号。", "Connect your account in Connect Jadense first.")) }
  }
  if (selection.route === "subscription") {
    const providerLabel = subscriptionProviderDescriptor(selection.provider).shortName()
    const resolved = storageIssue ? { config: null, issue: storageIssue } : readSubscriptionConfigForSelection(zotero, selection)
    return {
      selection,
      route: selection.route,
      ready: Boolean(resolved.config),
      label: resolved.config ? `${providerLabel} · ${resolved.config.modelName}` : `${providerLabel} · ${uiText("已失效模型", "Unavailable model")}`,
      issue: resolved.issue,
      ...(resolved.config ? { subscription: resolved.config } : {}),
    }
  }
  const config = storageIssue ? null : readByokConfigForSelection(zotero, selection)
  return { selection, route: selection.route, ready: Boolean(config), label: config ? `BYOK · ${config.model}` : uiText("BYOK · 已失效模型", "BYOK · Unavailable model"),
    issue: storageIssue || (config ? "" : uiText(`已选择的 BYOK 模型已删除或配置不完整；请在「设置 → 功能配置」中重新选择${AI_FEATURE_LABELS[feature]}模型，或前往 BYOK 修复。`, `The selected BYOK model was deleted or is incomplete. Select a ${AI_FEATURE_LABELS[feature]} model in Settings → Feature settings, or repair it in BYOK.`)),
    ...(config ? { config } : {}) }
}

function parseByokSettings(value: unknown): ByokSettings {
  let parsed: unknown
  try {
    if (typeof value !== 'string') return defaultByokSettings()
    parsed = JSON.parse(value)
  } catch {
    return defaultByokSettings()
  }
  if (!parsed || typeof parsed !== "object") return defaultByokSettings()
  const row = parsed as Record<string, unknown>
  return row.version === 2 ? normalizeV2(row) : migrateLegacy(row)
}

function legacyByokSettings(value: unknown) {
  if (value === '') return defaultByokSettings()
  if (typeof value !== 'string') throw new Error('BYOK_LEGACY_SETTINGS_INVALID')
  const row = JSON.parse(value)
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('BYOK_LEGACY_SETTINGS_INVALID')
  return parseByokSettings(value)
}

export function readByokSettings(zotero: ZoteroLike): ByokSettings {
  const settings = readByokMetadata(zotero)
  for (const provider of settings.providers) {
    if (provider.credentialRef) provider.apiKey = readByokCredential(zotero, provider.id, provider.credentialRef)
  }
  return settings
}

export function readByokMetadata(zotero: ZoteroLike) {
  return parseByokSettings(prefString(zotero, PREF_BYOK_CONFIG))
}

function serializeByokMetadata(settings: ByokSettings, includeCredentialReferences = true) {
  const canonical = normalizeV2(settings as unknown as Record<string, unknown>)
  return JSON.stringify({
    ...canonical,
    providers: canonical.providers.map(({ id, name, protocol, baseUrl, credentialRef }) => ({
      id, name, protocol, baseUrl, ...(includeCredentialReferences && credentialRef ? { credentialRef } : {}),
    })),
  })
}

export function byokSettingsMigration(host: ZoteroLike): SettingsMigration {
  return {
    key: PREF_BYOK_CONFIG,
    async import(value) {
      const settings = legacyByokSettings(value)
      for (const provider of settings.providers) {
        if (provider.apiKey) provider.credentialRef = await saveByokCredential(host, provider.id, provider.apiKey, true)
      }
      return serializeByokMetadata(settings)
    },
    valid(value) {
      if (typeof value !== 'string') return false
      try {
        const settings = JSON.parse(value)
        return settings.version === 2 && Array.isArray(settings.providers) && settings.providers.every((provider: Record<string, unknown>) =>
          provider && typeof provider.id === 'string' && !Object.hasOwn(provider, 'apiKey')
          && (!Object.hasOwn(provider, 'credentialRef') || validByokCredentialReference(provider.credentialRef)))
          && value === serializeByokMetadata(parseByokSettings(value))
      } catch { return false }
    },
    cleanupLegacy(value, stored) {
      if (stored === undefined) return false
      const legacy = legacyByokSettings(value)
      const replacement = serializeByokMetadata(legacy, false)
      if (replacement === value) return false
      const migrated = parseByokSettings(stored)
      for (const original of legacy.providers) {
        if (!original.apiKey) continue
        const current = migrated.providers.find(provider => provider.id === original.id)
        if (!current?.credentialRef || readByokCredential(host, current.id, current.credentialRef) !== original.apiKey) return false
      }
      return { replacement }
    },
  }
}

export function byokStorageNeedsMigration(host: ZoteroLike) {
  const storage = settingsPrefs(host)
  return settingsStorageStatus(host) === 'ready' && storage?.managed(PREF_BYOK_CONFIG) === true && !storage.writable(PREF_BYOK_CONFIG)
}

type StageByokCredential = (provider: ByokProvider) => Promise<void>
type ChangeByokSettings<T> = (settings: ByokSettings, stage?: StageByokCredential) => T | Promise<T>

function changeByokSettings<T>(zotero: ZoteroLike, change: ChangeByokSettings<T>, clear = false): T | Promise<T> {
  const storage = settingsPrefs(zotero)
  if (!storage?.managed(PREF_BYOK_CONFIG)) {
    // Zotero 的实际窗口必须走由 bootstrap 管理的持久化路径。
    if (geckoModules(zotero)) throw new Error(uiText('BYOK 设置存储暂不可用。', 'BYOK settings storage is unavailable.'))
    const settings = readByokSettings(zotero)
    initializeFeatureModelSelections(zotero)
    const result = change(settings)
    if (clear) zotero.Prefs?.clear(PREF_BYOK_CONFIG)
    else {
      const canonical = normalizeV2(settings as unknown as Record<string, unknown>)
      zotero.Prefs?.set(PREF_BYOK_CONFIG, JSON.stringify(canonical))
    }
    return result
  }
  return (async () => {
    if (!storage.writable(PREF_BYOK_CONFIG)) throw new Error(uiText('BYOK 设置尚未就绪。请解锁 Zotero 密码管理器并重试。', 'BYOK settings are unavailable. Unlock the Zotero login manager and retry.'))
    initializeFeatureModelSelections(zotero)
    let result!: T
    const staged = new Set<string>()
    const removed = new Set<string>()
    try {
      await storage.update(PREF_BYOK_CONFIG, async value => {
        const settings = parseByokSettings(value)
        const previous = new Set(settings.providers.map(provider => provider.credentialRef).filter(Boolean))
        result = await change(settings, async provider => {
          if (!provider.apiKey) return
          const currentKey = provider.credentialRef && readByokCredential(zotero, provider.id, provider.credentialRef)
          if (currentKey === provider.apiKey) return
          const reference = await saveByokCredential(zotero, provider.id, provider.apiKey)
          staged.add(reference)
          provider.credentialRef = reference
        })
        const retained = new Set(settings.providers.map(provider => provider.credentialRef))
        for (const reference of previous) if (reference && (clear || !retained.has(reference))) removed.add(reference)
        return clear ? undefined : serializeByokMetadata(settings)
      })
    } catch (error) {
      // SQLite 报告不可用时提交状态可能不明，保留已验证的密钥，避免切断可能已提交的引用。
      if (storage.writable(PREF_BYOK_CONFIG)) for (const reference of staged) forgetByokCredential(zotero, reference)
      throw error
    }
    for (const reference of removed) forgetByokCredential(zotero, reference)
    return result
  })()
}

function byokConfig(provider: ByokProvider, model?: ByokModel): ByokConfig {
  return {
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    model: model?.model ?? "",
    maxOutputTokens: model?.maxOutputTokens ?? DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
  }
}

/** 按稳定 modelId 解析完整 Provider + Model 配置；缺失时不回退到全局 active model。 */
export function readByokConfigForModel(zotero: ZoteroLike, modelId: string): ByokConfig | null {
  const storage = settingsPrefs(zotero)
  if (storage?.managed(PREF_BYOK_CONFIG) && !storage.writable(PREF_BYOK_CONFIG)) return null
  const settings = readByokMetadata(zotero)
  const model = settings.models.find((item) => item.id === modelId.trim())
  if (!model) return null
  const provider = settings.providers.find((item) => item.id === model.providerId)
  if (provider?.credentialRef) provider.apiKey = readByokCredential(zotero, provider.id, provider.credentialRef)
  const config = provider ? byokConfig(provider, model) : null
  return config && !byokConfigurationIssue(config) ? config : null
}

/** 只有仍属于模型可选枚举的显式档位进入真实请求；过期偏好局部退回 Provider 默认。 */
export function readByokConfigForSelection(zotero: ZoteroLike, selection: { modelId: string; thinkingEffort?: string }): ByokConfig | null {
  const config = readByokConfigForModel(zotero, selection.modelId)
  if (!config) return null
  const model = readByokMetadata(zotero).models.find(item => item.id === selection.modelId)
  const thinkingEffort = selection.thinkingEffort && byokModelThinkingEfforts(model).includes(selection.thinkingEffort) ? selection.thinkingEffort : undefined
  return { ...config, ...(thinkingEffort ? { thinkingEffort } : {}) }
}

export function readByokConfig(zotero: ZoteroLike): ByokConfig {
  const settings = readByokSettings(zotero)
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0]
  const model = settings.models.find((item) => item.id === settings.activeModelId && item.providerId === provider.id)
  return byokConfig(provider, model)
}

function updateByokProvider(settings: ByokSettings, input: ByokProvider) {
  const pristineDefault = settings.providers.length === 1
    && settings.providers[0].id === "default-provider"
    && !settings.providers[0].apiKey
    && !settings.providers[0].credentialRef
    && settings.models.length === 0
  if (pristineDefault && input.id !== "default-provider") settings.providers = []
  const existing = settings.providers.find((provider) => provider.id === input.id)
  const provider = normalizeProvider({ ...input, credentialRef: existing?.credentialRef, apiKey: input.apiKey.trim() || existing?.apiKey || "" })
  if (!provider) throw new Error(uiText("提供商 ID 不能为空。", "A provider ID is required."))
  const index = settings.providers.findIndex((item) => item.id === provider.id)
  if (index >= 0) settings.providers[index] = provider
  else settings.providers.push(provider)
  settings.activeProviderId = provider.id
  const activeModel = settings.models.find((model) => model.id === settings.activeModelId)
  if (activeModel?.providerId !== provider.id) {
    settings.activeModelId = settings.models.find((model) => model.providerId === provider.id)?.id ?? ""
  }
  return provider
}

export function saveByokProvider(zotero: ZoteroLike, input: ByokProvider) {
  return changeByokSettings(zotero, (settings, stage) => {
    const provider = updateByokProvider(settings, input)
    return stage ? stage(provider).then(() => provider) : provider
  })
}

function updateByokModel(settings: ByokSettings, input: ByokModel) {
  const model = normalizeModel(input, new Set(settings.providers.map((provider) => provider.id)))
  if (!model) throw new Error(uiText("模型必须关联已保存的提供商。", "A model must belong to a saved provider."))
  const index = settings.models.findIndex((item) => item.id === model.id)
  if (index >= 0) settings.models[index] = model
  else settings.models.push(model)
  settings.activeProviderId = model.providerId
  settings.activeModelId = model.id
  return model
}

function rememberFirstByokSelection(zotero: ZoteroLike, model: ByokModel) {
  // 只有首个完整 BYOK 模型才会成为新用户的初始目的地；后续模型不覆盖它。
  try {
    if (!prefString(zotero, AI_INITIAL_MODEL_PREF_KEY) && readByokConfigForModel(zotero, model.id)) {
      const storage = settingsPrefs(zotero)
      const value = JSON.stringify({ route: "byok", modelId: model.id })
      if (storage?.managed(AI_INITIAL_MODEL_PREF_KEY)) {
        return Promise.resolve(storage.update(AI_INITIAL_MODEL_PREF_KEY, current => current ?? value)).catch(() => {})
      }
      zotero.Prefs?.set(AI_INITIAL_MODEL_PREF_KEY, value)
    }
  } catch { /* 可选的默认选择记录失败时仍保留已保存的 BYOK 模型。 */ }
}

export function saveByokModel(zotero: ZoteroLike, input: ByokModel) {
  const model = changeByokSettings(zotero, settings => updateByokModel(settings, input))
  if (model instanceof Promise) return model.then(async saved => { await rememberFirstByokSelection(zotero, saved); return saved })
  rememberFirstByokSelection(zotero, model)
  return model
}

export function selectByokProvider(zotero: ZoteroLike, providerId: string) {
  return changeByokSettings(zotero, settings => {
    if (settings.providers.some(provider => provider.id === providerId)) {
      settings.activeProviderId = providerId
      settings.activeModelId = settings.models.find(model => model.providerId === providerId)?.id ?? ""
    }
    return settings
  })
}

export function selectByokModel(zotero: ZoteroLike, modelId: string) {
  return changeByokSettings(zotero, settings => {
    const model = settings.models.find(item => item.id === modelId)
    if (model) {
      settings.activeProviderId = model.providerId
      settings.activeModelId = model.id
    }
    return settings
  })
}

export function deleteByokProvider(zotero: ZoteroLike, providerId: string) {
  return changeByokSettings(zotero, settings => {
    settings.providers = settings.providers.filter(provider => provider.id !== providerId)
    settings.models = settings.models.filter(model => model.providerId !== providerId)
    if (settings.providers.length === 0) settings.providers.push(defaultProvider())
    if (!settings.providers.some(provider => provider.id === settings.activeProviderId)) {
      settings.activeProviderId = settings.providers[0].id
    }
    settings.activeModelId = settings.models.find(model => model.providerId === settings.activeProviderId)?.id ?? ""
    return settings
  })
}

export function deleteByokModel(zotero: ZoteroLike, modelId: string) {
  return changeByokSettings(zotero, settings => {
    settings.models = settings.models.filter(model => model.id !== modelId)
    if (settings.activeModelId === modelId) {
      settings.activeModelId = settings.models.find(model => model.providerId === settings.activeProviderId)?.id ?? ""
    }
    return settings
  })
}

/** 兼容旧调用：把扁平表单保存到当前 Provider / Model。 */
export function saveByokConfig(zotero: ZoteroLike, input: ByokConfig) {
  const model = changeByokSettings(zotero, (settings, stage) => {
    const provider = settings.providers.find(item => item.id === settings.activeProviderId) ?? settings.providers[0]
    const updated = updateByokProvider(settings, { ...provider, protocol: input.protocol, baseUrl: input.baseUrl, apiKey: input.apiKey })
    const existing = settings.models.find(item => item.id === settings.activeModelId)
    const model = updateByokModel(settings, {
      ...existing,
      id: existing?.id ?? "default-model",
      providerId: updated.id,
      name: existing?.name || input.model.trim() || "未命名模型",
      model: input.model,
      maxOutputTokens: positiveInteger(input.maxOutputTokens) ?? DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
    })
    return stage ? stage(updated).then(() => model) : model
  })
  if (model instanceof Promise) return model.then(async saved => { await rememberFirstByokSelection(zotero, saved); return readByokConfig(zotero) })
  rememberFirstByokSelection(zotero, model)
  return readByokConfig(zotero)
}

export function clearByokConfig(zotero: ZoteroLike) {
  return changeByokSettings(zotero, () => undefined, true)
}
