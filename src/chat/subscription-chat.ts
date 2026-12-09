/**
 * 订阅 AI 文本生成客户端：通过 OAuth 订阅凭据直连上游订阅接口（初期支持 ChatGPT Codex Responses SSE）。
 * 自动携带账号隔离头、按上游白名单构造载荷，并在 401 时执行单次令牌刷新重试。
 */
import { traceRequest, diagnosticFetch, type RequestDiagnostic } from "@/zotero/diagnostics"
import { uiText } from "@/zotero/ui-preferences"
import { ByokResponseError, consumeByokStream } from "./byok-chat"
import { redactChatImageDataUrls, type ChatImageInput } from "./image-input"
import { requestIssue } from "./request-feedback"
import { responseFormatMessages, type ChatResponseFormat } from "./response-format"
import { localChatMessages, type TextChatSendInput } from "./text-chat"
import {
  OPENAI_CODEX_DEFAULT_INSTRUCTIONS,
  OPENAI_CODEX_ORIGINATOR,
  OPENAI_CODEX_RESPONSES_URL,
  OPENAI_CODEX_USER_AGENT,
  type SubscriptionProviderId,
} from "./openai-subscription"

export type SubscriptionChatConfig = {
  provider: SubscriptionProviderId
  model: string
  thinkingEffort?: string
}

export type SubscriptionAuthToken = {
  accessToken: string
  accountId?: string
}

export type SubscriptionAuthResolver = (options?: {
  forceRefresh?: boolean
  signal?: AbortSignal
}) => Promise<SubscriptionAuthToken>

export type SubscriptionSendInput = TextChatSendInput & {
  /** 仅连接测试使用：已收到合法流但触发探针上限时仍证明连接可用。 */
  acceptTruncated?: boolean
}

type JsonObject = Record<string, unknown>
const DIAGNOSTIC_THINKING_EFFORTS = new Set(["auto", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"])

function object(value: unknown): JsonObject | null {
  return value && typeof value === "object" ? value as JsonObject : null
}

function providerErrorMessage(value: unknown): string {
  const row = object(value)
  const error = object(row?.error)
  if (typeof error?.message === "string" && error.message.trim()) return error.message.trim()
  if (typeof row?.detail === "string" && row.detail.trim()) return row.detail.trim()
  if (typeof row?.message === "string" && row.message.trim()) return row.message.trim()
  return ""
}

function redactedError(message: string, token: string, fallback: string) {
  const safe = redactChatImageDataUrls((message || fallback).replaceAll(token, "[REDACTED]")).slice(0, 800)
  return new Error(safe)
}

async function subscriptionResponseError(response: Response, token: string, diagnostic?: RequestDiagnostic) {
  let message = ""
  let detail: unknown
  try {
    detail = JSON.parse(await response.text())
    message = providerErrorMessage(detail)
  } catch {
    // 忽略非 JSON 正文，避免泄露上游原始调试信息。
  }
  const providerError = object(detail)?.error
  diagnostic?.identify({ rejectedParameter: object(providerError ?? detail)?.param })
  const confirmed = [400, 401, 402, 403, 404, 422].includes(response.status)
  const fallback = response.status === 401
    ? uiText("GPT 订阅授权已失效，请在「设置 → 订阅接入」中重新登录。", "Your GPT subscription authorization expired. Sign in again in Settings → Subscriptions.")
    : response.status === 403
      ? uiText("当前 GPT 订阅账号无权访问该模型或接口，请检查订阅计划。", "Your GPT subscription account cannot access this model. Check your subscription plan.")
      : response.status === 429
        ? uiText("当前 GPT 订阅已触发频控或额度上限，请稍后再试。", "Your GPT subscription hit a rate or usage limit. Try again later.")
        : uiText(`订阅模型请求失败（${response.status}）。`, `Subscription model request failed (${response.status}).`)
  return Object.assign(
    new ByokResponseError(
      response.status,
      redactedError(message, token, fallback).message,
      response.headers.get("Retry-After"),
    ),
    requestIssue(providerError ?? detail, {
      code: "SUBSCRIPTION_HTTP_ERROR",
      stage: "http",
      requestId: response.headers.get("x-request-id") ?? undefined,
    }),
    confirmed ? { executionState: "failed" as const } : {},
  )
}

/** 构造 ChatGPT Codex Responses 端点载荷；严格遵守端点参数白名单，避免发送 max_output_tokens 等被拒字段。 */
export function buildOpenAiCodexRequest(
  config: SubscriptionChatConfig,
  auth: SubscriptionAuthToken,
  messages: ReturnType<typeof localChatMessages>,
  images: readonly ChatImageInput[] = [],
  format?: ChatResponseFormat,
  formatMode: "schema" | "json" | "text" = "schema",
): {
  headers: Record<string, string>
  body: Record<string, unknown>
} {
  const systemParts: string[] = []
  const dialogue: Array<{ role: "user" | "assistant"; content: string }> = []
  for (const message of messages) {
    const role = message.role as string
    if (role === "system") {
      if (message.content.trim()) systemParts.push(message.content.trim())
    } else {
      dialogue.push(message)
    }
  }
  const instructions = systemParts.join("\n\n") || OPENAI_CODEX_DEFAULT_INSTRUCTIONS
  const lastUser = dialogue.map((message) => message.role).lastIndexOf("user")
  const input = dialogue.map((message, index) => {
    if (message.role === "assistant") {
      return {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: message.content }],
      }
    }
    const content: Array<Record<string, unknown>> = [{ type: "input_text", text: message.content }]
    if (images.length && index === lastUser) {
      for (const image of images) {
        content.push({ type: "input_image", image_url: image.dataUrl })
      }
    }
    return {
      type: "message",
      role: "user",
      content,
    }
  })
  const thinkingEffort = config.thinkingEffort?.trim()
  const body: Record<string, unknown> = {
    model: config.model.trim(),
    instructions,
    input,
    stream: true,
    store: false,
    ...(thinkingEffort && thinkingEffort !== "auto" ? { reasoning: { effort: thinkingEffort } } : {}),
    ...(format && formatMode !== "text"
      ? {
          text: {
            format: formatMode === "json"
              ? { type: "json_object" }
              : { type: "json_schema", name: format.name, strict: true, schema: format.schema },
          },
        }
      : {}),
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${auth.accessToken}`,
    "content-type": "application/json",
    accept: "text/event-stream",
    "openai-beta": "responses=experimental",
    originator: OPENAI_CODEX_ORIGINATOR,
    "user-agent": OPENAI_CODEX_USER_AGENT,
    ...(auth.accountId ? { "chatgpt-account-id": auth.accountId } : {}),
  }
  return { headers, body }
}

/** 只有上游明确拒绝 text.format 时才降级格式；思考档位拒绝或已有输出时不得降级重派。 */
async function rejectedResponseFormat(response: Response, hasExplicitEffort: boolean) {
  if (![400, 422].includes(response.status)) return false
  try {
    const payload = object(await response.clone().json())
    const error = object(payload?.error)
    if (!error || [payload, error, object(payload?.response)].some((row) => row?.usage || row?.choices || row?.output || row?.content)) return false
    const message = [error.param, error.code, error.message].filter((value) => typeof value === "string").join(" ")
    if (hasExplicitEffort && /\beffort\b|reasoning/i.test(message)) return false
    const schemaRejected = /invalid[_ ]json[_ ]schema/i.test(message)
      || /invalid schema for (?:response_format|text\.format)|(?:response_format|text\.format).*(?:schema|json).*(?:invalid|not permitted|unsupported)/i.test(message)
    return schemaRejected || /response_format|json_schema|json_object|text\.format/i.test(message)
      && /not supported|unsupported|not support|unknown (?:parameter|field)|unrecognized (?:parameter|field)|unexpected (?:keyword|field|parameter)|extra inputs are not permitted/i.test(message)
  } catch {
    return false
  }
}

export class SubscriptionChatClient {
  private readonly config: SubscriptionChatConfig
  private readonly resolveAuth: SubscriptionAuthResolver
  private readonly fetchImpl: typeof fetch

  constructor(options: {
    config: SubscriptionChatConfig
    resolveAuth: SubscriptionAuthResolver
    fetchImpl?: typeof fetch
  }) {
    const model = options.config.model.trim()
    if (!model) {
      throw new Error(uiText("订阅模型 ID 不能为空。", "A subscription model ID is required."))
    }
    const thinkingEffort = options.config.thinkingEffort?.trim()
    this.config = {
      provider: options.config.provider,
      model,
      ...(thinkingEffort && thinkingEffort !== "auto" ? { thinkingEffort } : {}),
    }
    this.resolveAuth = options.resolveAuth
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  async send(input: SubscriptionSendInput): Promise<string> {
    return traceRequest(
      input,
      { provider: "subscription", subscriptionProvider: this.config.provider, protocol: "openai-codex-responses", model: this.config.model },
      (value) => this.sendRecorded(value),
    )
  }

  private async sendRecorded(input: SubscriptionSendInput): Promise<string> {
    const messages = localChatMessages(responseFormatMessages(input.messages, input.responseFormat), input.sources)
    const modes: Array<"schema" | "json" | "text"> = !input.responseFormat ? ["text"] : ["schema", "json"]
    if (input.responseFormat?.fallback === "text") modes.push("text")

    let auth = await this.resolveAuth({ signal: input.signal })
    let refreshedOnUnauthorized = false
    let response!: Response

    for (let index = 0; index < modes.length; index += 1) {
      const mode = modes[index]
      input.signal?.throwIfAborted()
      const outbound = buildOpenAiCodexRequest(this.config, auth, messages, input.images, input.responseFormat, mode)
      try {
        const body = JSON.stringify(outbound.body)
        const effort = this.config.thinkingEffort ?? "auto"
        if (DIAGNOSTIC_THINKING_EFFORTS.has(effort)) input.diagnostic?.identify({ requestedThinkingEffort: effort })
        input.diagnostic?.event("request_payload", { requestCharacters: body.length })
        response = await diagnosticFetch(input.diagnostic, this.fetchImpl, OPENAI_CODEX_RESPONSES_URL, {
          method: "POST",
          headers: outbound.headers,
          body,
          credentials: "omit",
          signal: input.signal,
        })
      } catch (error) {
        if (input.signal?.aborted || object(error)?.name === "AbortError") throw error
        throw Object.assign(
          redactedError(error instanceof Error ? error.message : "", auth.accessToken, uiText("订阅模型网络请求失败。", "The subscription model network request failed.")),
          requestIssue(error, { code: "NETWORK_ERROR", stage: "dispatch" }),
        )
      }

      if (response.status === 401 && !refreshedOnUnauthorized) {
        refreshedOnUnauthorized = true
        await response.body?.cancel().catch(() => undefined)
        auth = await this.resolveAuth({ forceRefresh: true, signal: input.signal })
        index -= 1
        continue
      }

      if (index === modes.length - 1 || !await rejectedResponseFormat(response, Boolean(this.config.thinkingEffort))) break
      await response.body?.cancel().catch(() => undefined)
      input.diagnostic?.event("response_format_compatibility", { source: modes[index + 1] })
    }

    if (!response.ok) {
      throw await subscriptionResponseError(response, auth.accessToken, input.diagnostic)
    }

    return consumeByokStream(
      response,
      "openai-responses",
      auth.accessToken,
      input.onTextDelta,
      input.requireComplete,
      input.acceptTruncated,
      input.diagnostic,
      input.onProgress,
    )
  }
}
