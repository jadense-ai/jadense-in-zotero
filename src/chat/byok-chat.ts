import { reportProgress, requestError, requestIssue, type RequestProgressListener } from './request-feedback'
import { traceRequest, diagnosticFetch, type RequestDiagnostic } from "@/zotero/diagnostics"
import { uiText } from "@/zotero/ui-preferences"
/**
 * BYOK 文本生成客户端：把本地 Chat 投影为三种标准 HTTP/SSE 协议。
 * 上游只提供本地消息与来源，下游直接连接用户配置的 Provider，不经过攻玉服务器。
 */
import { localChatMessages, type TemporaryChatClientOptions, type TemporaryChatSendInput } from "./temporary-chat"
import { redactChatImageDataUrls, type ChatImageInput } from "./image-input"
import { responseFormatMessages, type ChatResponseFormat } from './response-format'

export type ByokProtocol = "openai-chat-completions" | "anthropic-messages" | "openai-responses"

/** 保留可信 HTTP 状态供调度区分明确拒绝与结果不确定；正文仍使用原脱敏逻辑。 */
export class ByokResponseError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter: string | null = null) { super(message); this.name = 'ByokResponseError' }
}

export type ByokConfig = {
  protocol: ByokProtocol
  baseUrl: string
  apiKey: string
  model: string
  maxOutputTokens: number
  thinkingEffort?: string
}

export type ByokSendInput = TemporaryChatSendInput & {
  /** 仅匹配升级前解析任务的执行指纹，不参与 Provider 请求。 */
  legacyMaxOutputTokens?: number
  /** 仅连接测试使用：已收到合法流但触发探针上限时仍证明连接可用。 */
  acceptTruncated?: boolean
}

export const DEFAULT_BYOK_PROTOCOL: ByokProtocol = "openai-chat-completions"
export const DEFAULT_BYOK_MAX_OUTPUT_TOKENS = 96_000
export const BYOK_TEST_MAX_OUTPUT_TOKENS = 3_000

const DEFAULT_BASE_URLS: Record<ByokProtocol, string> = {
  "openai-chat-completions": "https://api.openai.com/v1",
  "anthropic-messages": "https://api.anthropic.com/v1",
  "openai-responses": "https://api.openai.com/v1",
}

const ENDPOINT_PATHS: Record<ByokProtocol, string> = {
  "openai-chat-completions": "chat/completions",
  "anthropic-messages": "messages",
  "openai-responses": "responses",
}

export function defaultByokBaseUrl(protocol: ByokProtocol) {
  return DEFAULT_BASE_URLS[protocol]
}

export function defaultByokConfig(): ByokConfig {
  return {
    protocol: DEFAULT_BYOK_PROTOCOL,
    // 新配置不预设供应商地址；用户必须明确选择自己的 Provider。
    baseUrl: "",
    apiKey: "",
    model: "",
    maxOutputTokens: DEFAULT_BYOK_MAX_OUTPUT_TOKENS,
  }
}

export function isByokProtocol(value: unknown): value is ByokProtocol {
  return value === "openai-chat-completions" || value === "anthropic-messages" || value === "openai-responses"
}

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/g, "")
}

export function byokEndpoint(protocol: ByokProtocol, baseUrl: string) {
  return `${normalizeBaseUrl(baseUrl)}/${ENDPOINT_PATHS[protocol]}`
}

/** 只拒绝会改变凭据目标、授权或计费请求有效性的配置。 */
export function validateByokConfig(input: ByokConfig): ByokConfig {
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    throw new Error(uiText("请输入有效的 BYOK API 基础地址。", "Enter a valid BYOK API base URL."))
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(uiText("BYOK API 基础地址仅支持 HTTP 或 HTTPS。", "The BYOK API base URL must use HTTP or HTTPS."))
  }
  const apiKey = input.apiKey.trim()
  if (!apiKey) throw new Error(uiText("请填写 BYOK API 密钥。", "Enter a BYOK API key."))
  const model = input.model.trim()
  if (!model) throw new Error(uiText("请填写 BYOK 模型 ID。", "Enter a BYOK model ID."))
  if (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens <= 0) {
    throw new Error(uiText("最大输出量（词元） 必须是正整数。", "Maximum output tokens must be a positive integer."))
  }
  const thinkingEffort = input.thinkingEffort?.trim()
  return { protocol: input.protocol, baseUrl, apiKey, model, maxOutputTokens: input.maxOutputTokens,
    ...(thinkingEffort && thinkingEffort !== 'auto' ? { thinkingEffort } : {}) }
}

export function byokConfigurationIssue(input: ByokConfig) {
  try {
    validateByokConfig(input)
    return ""
  } catch (error) {
    return error instanceof Error ? error.message : uiText("BYOK 配置不完整。", "The BYOK configuration is incomplete.")
  }
}

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | null {
  return value && typeof value === "object" ? value as JsonObject : null
}

function providerErrorMessage(value: unknown) {
  const row = object(value)
  const error = object(row?.error)
  if (typeof error?.message === "string" && error.message.trim()) return error.message.trim()
  if (typeof row?.message === "string" && row.message.trim()) return row.message.trim()
  return ""
}

function redactedError(message: string, apiKey: string, fallback: string) {
  const safe = redactChatImageDataUrls((message || fallback).replaceAll(apiKey, "[REDACTED]")).slice(0, 800)
  return new Error(safe)
}

async function responseError(response: Response, apiKey: string) {
  let message = "", detail: unknown
  try {
    detail = JSON.parse(await response.text())
    message = providerErrorMessage(detail)
  } catch {
    // 不显示未知原始响应，避免 Provider 回显凭据或私有请求内容。
  }
  return Object.assign(new ByokResponseError(response.status, redactedError(message, apiKey, uiText(`BYOK 请求失败（${response.status}）。`, `BYOK request failed (${response.status}).`)).message, response.headers.get('Retry-After')), requestIssue(object(detail)?.error ?? detail, { code: 'BYOK_HTTP_ERROR', stage: 'http', requestId: response.headers.get('x-request-id') ?? undefined }))
}

export async function consumeByokStream(
  response: Response,
  protocol: ByokProtocol,
  apiKey: string,
  onTextDelta?: (delta: string, accumulatedText: string) => void,
  requireComplete = false,
  acceptTruncated = false,
  diagnostic?: RequestDiagnostic,
  onProgress?: RequestProgressListener,
) {
  if (!response.ok) throw await responseError(response, apiKey)
  if (!response.body) throw new Error(uiText("BYOK 响应缺少数据流。", "The BYOK response has no stream."))

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  let accumulatedText = ""
  let complete = false
  let reasoning = false
  reportProgress(onProgress, { stage: 'sent', thinking: { version: 1, thinkingSource: 'provider_default' } })

  const incompleteError = (kind: "truncated" | "eof") => requestError(requireComplete
    ? kind === "truncated"
      ? uiText("BYOK 输出未完整结束，未写入 PDF 批注。请重试。", "BYOK output was incomplete. No PDF annotations were written. Please retry.")
      : uiText("BYOK 连接意外结束，未写入 PDF 批注。请重试。", "The BYOK connection ended unexpectedly. No PDF annotations were written. Please retry.")
    : kind === "truncated"
      ? uiText("BYOK 输出因提供商限制被截断。请提高输出上限后重试。", "The provider truncated the BYOK output. Increase the output limit and retry.")
      : uiText("BYOK 连接在成功结束事件前意外中断。请重试。", "The BYOK connection ended before completion. Please retry."), {}, { code: kind === "truncated" ? "STREAM_INCOMPLETE" : "STREAM_EARLY_EOF", stage: "stream" })

  const append = (delta: unknown) => {
    if (typeof delta !== "string" || !delta) return
    accumulatedText += delta
    diagnostic?.text(delta.length)
    reportProgress(onProgress, { stage: 'receiving', receivedCharacters: accumulatedText.length })
    try { onTextDelta?.(delta, accumulatedText) } catch (error) { diagnostic?.fail(error, "callback_error"); throw error }
  }

  const consumeBlock = (block: string) => {
    const data = block
      .split(/\r?\n/g)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim()
    if (!data) return
    if (data === "[DONE]") diagnostic?.event("DONE")
    if (data === "[DONE]" && protocol === "openai-chat-completions") {
      complete = true
      return
    }

    let event: JsonObject
    try {
      const parsed = JSON.parse(data)
      if (!object(parsed)) return
      event = parsed as JsonObject
    } catch {
      throw requestError(uiText("BYOK 提供商返回了无法解析的流事件。", "The BYOK provider returned an unreadable stream event."), {}, { code: "STREAM_PARSE_FAILED", stage: "stream" })
    }

    if (["error", "response.failed", "response.completed", "response.incomplete", "message_stop"].includes(String(event.type))) diagnostic?.event(String(event.type))
    const choices = Array.isArray(event.choices) ? event.choices : []
    if (String(event.type).includes('reasoning') || object(event.delta)?.type === 'thinking_delta' || choices.some(c => typeof object(object(c)?.delta)?.reasoning_content === 'string')) {
      diagnostic?.reasoning()
      reasoning = true
      if (!accumulatedText) reportProgress(onProgress, { stage: 'reasoning', receivedCharacters: 0 })
    }
    const errorMessage = providerErrorMessage(event)
    if (protocol === "openai-chat-completions") {
      if (event.error) { complete = true; throw Object.assign(redactedError(errorMessage, apiKey, uiText("OpenAI Chat Completion 生成失败。", "OpenAI Chat Completion failed.")), requestIssue(event.error, { code: "BYOK_STREAM_ERROR", stage: "provider_stream" })) }
      const choices = Array.isArray(event.choices) ? event.choices : []
      for (const choiceValue of choices) {
        const choice = object(choiceValue)
        append(object(choice?.delta)?.content ?? (!accumulatedText ? object(choice?.message)?.content : undefined))
        if (typeof choice?.finish_reason === "string") {
          diagnostic?.event("finish")
          complete = true
          if (choice.finish_reason !== "stop" && !acceptTruncated) throw incompleteError("truncated")
        }
      }
      return
    }

    if (protocol === "anthropic-messages") {
      if (event.type === "error") { complete = true; throw Object.assign(redactedError(errorMessage, apiKey, uiText("Anthropic Messages 生成失败。", "Anthropic Messages failed.")), requestIssue(event.error, { code: "BYOK_STREAM_ERROR", stage: "provider_stream" })) }
      if (event.type === 'content_block_start') append(object(event.content_block)?.text)
      if (event.type === "content_block_delta") append(object(event.delta)?.text)
      if (event.type === "message_delta") {
        const stopReason = object(event.delta)?.stop_reason
        if (typeof stopReason === "string" && stopReason) {
          diagnostic?.event("finish")
          complete = true
          if (stopReason !== "end_turn" && stopReason !== "stop_sequence" && !acceptTruncated) throw incompleteError("truncated")
        }
      }
      if (event.type === "message_stop") complete = true
      return
    }

    if (event.type === "error" || event.type === "response.failed") {
      complete = true
      const nested = providerErrorMessage(event.response)
      throw Object.assign(redactedError(errorMessage || nested, apiKey, uiText("OpenAI Responses 生成失败。", "OpenAI Responses failed.")), requestIssue(event.error ?? object(event.response)?.error, { code: "BYOK_STREAM_ERROR", stage: "provider_stream" }))
    }
    if (event.type === "response.output_text.delta") append(event.delta)
    if (event.type === 'response.output_text.done' || event.type === 'response.completed' || event.type === 'response.done') {
      const snapshot = event.type === 'response.output_text.done' ? event.text
        : (Array.isArray(object(event.response)?.output) ? object(event.response)!.output as unknown[] : [])
          .flatMap(item => Array.isArray(object(item)?.content) ? object(item)!.content as unknown[] : [])
          .map(item => typeof object(item)?.text === 'string' ? object(item)!.text as string : '').join('')
      if (typeof snapshot === 'string' && snapshot.startsWith(accumulatedText)) append(snapshot.slice(accumulatedText.length))
    }
    if (event.type === "response.completed" || event.type === "response.done") complete = true
    if (event.type === "response.incomplete") {
      complete = true
      if (!acceptTruncated) throw incompleteError("truncated")
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      diagnostic?.data(value?.byteLength ?? 0)
      pending += decoder.decode(value, { stream: !done })
      let boundary = pending.search(/\r?\n\r?\n/)
      while (boundary >= 0) {
        const separator = pending.slice(boundary).match(/^\r?\n\r?\n/)?.[0] ?? "\n\n"
        consumeBlock(pending.slice(0, boundary))
        pending = pending.slice(boundary + separator.length)
        boundary = pending.search(/\r?\n\r?\n/)
      }
      if (complete) { void reader.cancel().catch(() => undefined); break }
      if (done) break
    }
    if (pending.trim()) consumeBlock(pending)
    if (!complete) diagnostic?.event("early_eof")
    if (!complete) throw incompleteError("eof")
    if (requireComplete && !accumulatedText.trim()) throw requestError(uiText('模型未返回译文。', 'The model returned no translation.'), {}, { code: reasoning ? 'REASONING_ONLY' : 'EMPTY_OUTPUT', stage: 'stream' })
    return accumulatedText
  } catch (error) {
    diagnostic?.fail(error, "stream_error")
    diagnostic?.event("cleanup_cancel", { source: "stream_cleanup" })
    void reader.cancel().catch(() => undefined)
    if (object(error)?.name === "AbortError") throw error
    throw Object.assign(redactedError(error instanceof Error ? error.message : "", apiKey, uiText("BYOK 数据流处理失败。", "Could not process the BYOK stream.")), requestIssue(error, { code: "NETWORK_ERROR", stage: "stream" }),
      { executionState: complete ? accumulatedText.trim() ? 'partial' : 'failed' : 'unknown', partialText: accumulatedText })
  } finally {
    reader.releaseLock()
  }
}

function providerMessages(
  protocol: ByokProtocol,
  messages: ReturnType<typeof localChatMessages>,
  images: readonly ChatImageInput[] = [],
) {
  if (!images.length) return messages
  const lastUser = messages.map((message) => message.role).lastIndexOf("user")
  return messages.map((message, index) => {
    if (index !== lastUser) return message
    if (protocol === "openai-chat-completions") {
      return {
        ...message,
        content: [
          { type: "text", text: message.content },
          ...images.map((image) => ({ type: "image_url", image_url: { url: image.dataUrl } })),
        ],
      }
    }
    if (protocol === "anthropic-messages") {
      return {
        ...message,
        content: [
          { type: "text", text: message.content },
          ...images.map((image) => ({
            type: "image",
            source: {
              type: "base64",
              media_type: image.mimeType,
              data: image.dataUrl.replace(/^data:[^,]*,/, ""),
            },
          })),
        ],
      }
    }
    return {
      ...message,
      content: [
        { type: "input_text", text: message.content },
        ...images.map((image) => ({ type: "input_image", image_url: image.dataUrl })),
      ],
    }
  })
}

function request(
  config: ByokConfig,
  messages: ReturnType<typeof localChatMessages>,
  images: readonly ChatImageInput[] = [],
  format?: ChatResponseFormat,
  formatMode: 'schema' | 'json' | 'text' = 'schema',
): {
  headers: Record<string, string>
  body: Record<string, unknown>
} {
  const projected = providerMessages(config.protocol, messages, images)
  if (config.protocol === "openai-chat-completions") {
    return {
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
      body: { model: config.model, messages: projected, stream: true, max_completion_tokens: config.maxOutputTokens,
        ...(config.thinkingEffort ? { reasoning_effort: config.thinkingEffort } : {}),
        ...(format && formatMode !== 'text' ? { response_format: formatMode === 'json' ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: format.name, strict: true, schema: format.schema } } } : {}) },
    }
  }
  if (config.protocol === "anthropic-messages") {
    return {
      headers: { "x-api-key": config.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: { model: config.model, messages: projected, stream: true, max_tokens: config.maxOutputTokens,
        ...(config.thinkingEffort ? { output_config: { effort: config.thinkingEffort, ...(format && formatMode === 'schema' ? { format: { type: 'json_schema', schema: format.schema } } : {}) } } : {}),
        ...(!config.thinkingEffort && format && formatMode === 'schema' ? { output_config: { format: { type: 'json_schema', schema: format.schema } } } : {}) },
    }
  }
  return {
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: { model: config.model, input: projected, stream: true, store: false, max_output_tokens: config.maxOutputTokens,
      ...(config.thinkingEffort ? { reasoning: { effort: config.thinkingEffort } } : {}),
      ...(format && formatMode !== 'text' ? { text: { format: formatMode === 'json' ? { type: 'json_object' } : { type: 'json_schema', name: format.name, strict: true, schema: format.schema } } } : {}) },
  }
}

/** 只有明确参数拒绝才可换格式；成功响应、未知错误、usage 或任何模型输出均不重派。 */
async function rejectedResponseFormat(response: Response, hasExplicitEffort: boolean) {
  if (![400, 422].includes(response.status)) return false
  try {
    const payload = object(await response.clone().json())
    const error = object(payload?.error)
    if (!error || [payload, error, object(payload?.response)].some(row => row?.usage || row?.choices || row?.output || row?.content)) return false
    const message = [error.param, error.code, error.message].filter(value => typeof value === 'string').join(' ')
    // output_config 同时承载 Anthropic 的 format 和 effort；档位拒绝不能触发格式降级重派。
    if (hasExplicitEffort && (/\beffort\b|reasoning_effort/i.test(message)
      || /output_config/i.test(message) && !/format|schema|json/i.test(message))) return false
    return /response_format|json_schema|json_object|output_config|text\.format/i.test(message)
      && /not supported|unsupported|not support|unknown (?:parameter|field)|unrecognized (?:parameter|field)|unexpected (?:keyword|field|parameter)|extra inputs are not permitted/i.test(message)
  } catch { return false }
}

export class ByokChatClient {
  private readonly config: ByokConfig
  private readonly fetchImpl: typeof fetch

  constructor(options: { config: ByokConfig; fetchImpl?: TemporaryChatClientOptions["fetchImpl"] }) {
    this.config = validateByokConfig(options.config)
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  async send(input: ByokSendInput): Promise<string> {
    return traceRequest(input, { provider: 'byok', protocol: this.config.protocol, model: this.config.model }, value => this.sendRecorded(value))
  }
  private async sendRecorded(input: ByokSendInput) {
    const messages = localChatMessages(responseFormatMessages(input.messages, input.responseFormat), input.sources)
    const modes: ('schema' | 'json' | 'text')[] = !input.responseFormat ? ['text']
      : this.config.protocol === 'anthropic-messages' ? ['schema'] : ['schema', 'json']
    if (input.responseFormat?.fallback === 'text') modes.push('text')
    let response!: Response
    for (const [index, mode] of modes.entries()) {
      input.signal?.throwIfAborted()
      const budget = typeof input.maxOutputTokens === 'number' && Number.isFinite(input.maxOutputTokens) && Math.floor(input.maxOutputTokens) > 0 ? Math.floor(input.maxOutputTokens) : this.config.maxOutputTokens
      const outbound = request({ ...this.config, maxOutputTokens: Math.min(this.config.maxOutputTokens, budget) }, messages, input.images, input.responseFormat, mode)
      try {
        response = await diagnosticFetch(input.diagnostic, this.fetchImpl, byokEndpoint(this.config.protocol, this.config.baseUrl), {
          method: 'POST', headers: outbound.headers, body: JSON.stringify(outbound.body), signal: input.signal,
        })
      } catch (error) {
        if (input.signal?.aborted || object(error)?.name === 'AbortError') throw error
        throw Object.assign(redactedError(error instanceof Error ? error.message : '', this.config.apiKey, uiText('BYOK 网络请求失败。', 'The BYOK network request failed.')), requestIssue(error, { code: 'NETWORK_ERROR', stage: 'dispatch' }))
      }
      if (index === modes.length - 1 || !await rejectedResponseFormat(response, Boolean(this.config.thinkingEffort))) break
      await response.body?.cancel().catch(() => undefined)
      input.diagnostic?.event('response_format_compatibility', { source: modes[index + 1] })
    }
    return consumeByokStream(
      response,
      this.config.protocol,
      this.config.apiKey,
      input.onTextDelta,
      input.requireComplete,
      input.acceptTruncated,
      input.diagnostic,
      input.onProgress,
    )
  }
}
