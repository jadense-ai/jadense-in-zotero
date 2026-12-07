/** 全插件唯一的文本模型客户端工厂。攻玉运行时投影为标准 BYOK 配置，不走临时对话端口。 */
import {
  ByokChatClient,
  DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
  validateByokConfig,
  type ByokConfig,
  type ByokProtocol,
} from "@/chat/byok-chat"
import { createByokAgentSession, createSubscriptionAgentSession, type AgentProviderSession } from "@/chat/agent-client"
import type { ChatImageInput } from "@/chat/image-input"
import type { TextChatMessage } from "@/chat/text-chat"
import type { LiteratureToolDefinition } from "@/chat/literature-tools"
import { OPENAI_CODEX_BASE_URL, type SubscriptionProviderId } from "@/chat/openai-subscription"
import { SubscriptionChatClient, type SubscriptionChatConfig } from "@/chat/subscription-chat"
import type { JadenseChatModelCatalog, JadenseChatModelOption, JadenseChatSelection } from "@/jadense/api"
import {
  normalizeJadenseChatSelection,
  type AiRoute,
  type FeatureModelSelection,
  type SubscriptionModelConfig,
} from "./ai-settings"
import { cachedModelCatalog } from "./model-catalog"
import { readConnection, type ZoteroLike } from "./runtime"
import { ensureSubscriptionAccessToken } from "./subscription-auth"
import { uiText } from "./ui-preferences"

export type TextModelTarget = {
  route: AiRoute
  selection: FeatureModelSelection
  config?: ByokConfig
  subscription?: SubscriptionModelConfig
}

export type TextModelClientOptions = {
  fetchImpl?: typeof fetch
  maxOutputTokens?: number
}

export function subscriptionServiceAddress(provider: SubscriptionProviderId): string {
  return provider === "openai" ? OPENAI_CODEX_BASE_URL : OPENAI_CODEX_BASE_URL
}

function normalizeOrigin(value: string) {
  return value.trim().replace(/\/+$/g, "")
}

function positiveTokens(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function jadenseProtocol(option: JadenseChatModelOption | undefined): ByokProtocol {
  const supported = new Set(option?.kind === "model" ? option.supportedProtocols ?? [] : [])
  if (supported.has("chat_completions")) return "openai-chat-completions"
  if (supported.has("responses")) return "openai-responses"
  if (supported.has("messages")) return "anthropic-messages"
  return "openai-chat-completions"
}

function chatSelection(selection: JadenseChatSelection | FeatureModelSelection | undefined) {
  if (selection && "route" in selection) return selection.route === "jadense" ? selection.selection : undefined
  return selection
}

/** 把已连接的攻玉具体模型投影成 /v1 标准配置。目录缺失时默认 Chat Completions。 */
export function resolveJadenseByokConfig(
  host: ZoteroLike,
  selection: JadenseChatSelection | FeatureModelSelection | undefined,
  options?: { maxOutputTokens?: number },
): ByokConfig {
  const connection = readConnection(host)
  const origin = normalizeOrigin(connection.baseUrl)
  if (!origin) throw new Error(uiText("请先在「连接攻玉」中连接账号。", "Connect your account in Connect Jadense first."))
  if (!connection.token.trim()) throw new Error(uiText("请先在「连接攻玉」中连接账号。", "Connect your account in Connect Jadense first."))
  const catalog = cachedModelCatalog(host)
  const concrete = normalizeJadenseChatSelection(chatSelection(selection) ?? { kind: "auto" }, catalog)
  const option = catalog?.options.find(item => item.kind === "model" && item.modelId === concrete.modelId)
  const thinking = concrete.thinkingEffort?.trim()
  const maxOutputTokens = positiveTokens(options?.maxOutputTokens)
    ?? positiveTokens(option?.maxOutputTokens)
    ?? DEFAULT_BYOK_MAX_OUTPUT_TOKENS
  return validateByokConfig({
    protocol: jadenseProtocol(option),
    baseUrl: `${origin}/v1`,
    apiKey: connection.token,
    model: concrete.modelId,
    maxOutputTokens,
    ...(thinking && thinking !== "auto" ? { thinkingEffort: thinking } : {}),
  })
}

function adjustedConfig(config: ByokConfig, maxOutputTokens?: number): ByokConfig {
  const cap = positiveTokens(maxOutputTokens)
  if (!cap) return config
  return { ...config, maxOutputTokens: Math.min(config.maxOutputTokens, cap) }
}

function subscriptionConfig(config: SubscriptionModelConfig): SubscriptionChatConfig {
  return {
    provider: config.provider,
    model: config.model,
    ...(config.thinkingEffort ? { thinkingEffort: config.thinkingEffort } : {}),
  }
}

function subscriptionClient(host: ZoteroLike, config: SubscriptionModelConfig, fetchImpl?: typeof fetch) {
  return new SubscriptionChatClient({
    config: subscriptionConfig(config),
    resolveAuth: (auth) => ensureSubscriptionAccessToken(host, config.provider, {
      forceRefresh: auth?.forceRefresh,
      fetchImpl,
      signal: auth?.signal,
    }),
    fetchImpl,
  })
}

/** 攻玉、BYOK 与订阅的唯一文本发送入口。 */
export function createTextModelClient(host: ZoteroLike, model: TextModelTarget, options: TextModelClientOptions = {}) {
  if (model.route === "byok") {
    if (!model.config) throw new Error(uiText("BYOK 模型配置不完整。", "The BYOK model configuration is incomplete."))
    return new ByokChatClient({ config: adjustedConfig(model.config, options.maxOutputTokens), fetchImpl: options.fetchImpl, provider: "byok" })
  }
  if (model.route === "subscription") {
    if (!model.subscription) throw new Error(uiText("订阅模型配置不完整。", "The subscription model configuration is incomplete."))
    return subscriptionClient(host, model.subscription, options.fetchImpl)
  }
  return new ByokChatClient({
    config: resolveJadenseByokConfig(host, model.selection, options),
    fetchImpl: options.fetchImpl,
    provider: "jadense",
  })
}

/** 攻玉与 BYOK 共用原生函数工具会话；订阅仍走订阅 Responses。 */
export function createAgentModelSession(host: ZoteroLike, model: TextModelTarget, options: {
  messages: TextChatMessage[]
  images?: readonly ChatImageInput[]
  tools: readonly LiteratureToolDefinition[]
  fetchImpl: typeof fetch
  maxOutputTokens?: number
}): AgentProviderSession {
  if (model.route === "subscription") {
    if (!model.subscription) throw new Error(uiText("订阅模型配置不完整。", "The subscription model configuration is incomplete."))
    return createSubscriptionAgentSession({
      config: subscriptionConfig(model.subscription),
      resolveAuth: (auth) => ensureSubscriptionAccessToken(host, model.subscription!.provider, {
        forceRefresh: auth?.forceRefresh,
        fetchImpl: options.fetchImpl,
        signal: auth?.signal,
      }),
      messages: options.messages,
      images: options.images,
      tools: options.tools,
      fetchImpl: options.fetchImpl,
    })
  }
  if (model.route === "byok" && !model.config) throw new Error(uiText("BYOK 模型配置不完整。", "The BYOK model configuration is incomplete."))
  const config = model.route === "byok"
    ? adjustedConfig(model.config!, options.maxOutputTokens)
    : resolveJadenseByokConfig(host, model.selection, options)
  return createByokAgentSession({
    config,
    messages: options.messages,
    images: options.images,
    tools: options.tools,
    fetchImpl: options.fetchImpl,
  })
}

/** 限流调度键：不含令牌或 API Key。 */
export function modelServiceAddress(host: ZoteroLike, model: TextModelTarget) {
  if (model.route === "byok") return model.config?.baseUrl ?? ""
  if (model.route === "subscription") return model.subscription ? subscriptionServiceAddress(model.subscription.provider) : OPENAI_CODEX_BASE_URL
  return resolveJadenseByokConfig(host, model.selection).baseUrl
}

/** 译文与任务身份只比较语义字段，重连账号或轮换密钥不改变。 */
export function textModelSemanticIdentity(host: ZoteroLike, model: TextModelTarget) {
  if (model.route === "byok") {
    if (!model.config) return { route: "byok" as const, baseUrl: "", protocol: "openai-chat-completions" as const, model: "", maxOutputTokens: 0 }
    return {
      route: model.route,
      baseUrl: model.config.baseUrl,
      protocol: model.config.protocol,
      model: model.config.model,
      maxOutputTokens: model.config.maxOutputTokens,
      ...(model.config.thinkingEffort ? { thinkingEffort: model.config.thinkingEffort } : {}),
    }
  }
  if (model.route === "subscription") {
    if (!model.subscription) return { route: "subscription" as const, baseUrl: OPENAI_CODEX_BASE_URL, protocol: "openai-codex-responses" as const, model: "" }
    return {
      route: model.route,
      baseUrl: subscriptionServiceAddress(model.subscription.provider),
      protocol: "openai-codex-responses",
      model: model.subscription.model,
      ...(model.subscription.thinkingEffort ? { thinkingEffort: model.subscription.thinkingEffort } : {}),
    }
  }
  try {
    const config = resolveJadenseByokConfig(host, model.selection)
    return {
      route: "jadense" as const,
      baseUrl: config.baseUrl,
      protocol: config.protocol,
      model: config.model,
      maxOutputTokens: config.maxOutputTokens,
      ...(config.thinkingEffort ? { thinkingEffort: config.thinkingEffort } : {}),
    }
  } catch {
    return { route: "jadense" as const, baseUrl: `${normalizeOrigin(readConnection(host).baseUrl)}/v1`, protocol: "openai-chat-completions" as const, model: "" }
  }
}

export type { JadenseChatModelCatalog }
