/** 订阅 AI 客户端工厂：供所有功能运行时共享同一凭据解析、单飞刷新与调度地址。 */
import { OPENAI_CODEX_BASE_URL, type SubscriptionProviderId } from "@/chat/openai-subscription"
import { ReliableSubscriptionChatClient } from "@/chat/reliable-subscription-chat"
import type { TemporaryRequestStore } from "@/chat/temporary-request-store"
import type { SubscriptionModelConfig } from "./ai-settings"
import type { ZoteroLike } from "./runtime"
import { ensureSubscriptionAccessToken } from "./subscription-auth"
import { readSubscriptionProviderState } from "./subscription-credential"

export function subscriptionServiceAddress(provider: SubscriptionProviderId): string {
  return provider === "openai" ? OPENAI_CODEX_BASE_URL : OPENAI_CODEX_BASE_URL
}

export function createReliableSubscriptionChatClient(
  host: ZoteroLike,
  config: SubscriptionModelConfig,
  fetchImpl?: typeof fetch,
  store?: TemporaryRequestStore,
): ReliableSubscriptionChatClient {
  const account = readSubscriptionProviderState(host, config.provider).account
  const accountScope = account?.accountId || account?.userId || account?.email || "default"
  return new ReliableSubscriptionChatClient(
    {
      config: {
        provider: config.provider,
        model: config.model,
        ...(config.thinkingEffort ? { thinkingEffort: config.thinkingEffort } : {}),
      },
      accountScope,
      resolveAuth: (options) => ensureSubscriptionAccessToken(host, config.provider, {
        forceRefresh: options?.forceRefresh,
        fetchImpl,
        signal: options?.signal,
      }),
      fetchImpl,
    },
    store,
  )
}
