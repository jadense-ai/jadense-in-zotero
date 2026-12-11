import { reportProgress, requestError, requestIssue, type RequestProgressListener } from './request-feedback'
import { traceRequest, diagnosticFetch, type DiagnosticStreamFrame, type DiagnosticStreamFrameShape, type RequestDiagnostic } from "@/zotero/diagnostics"
import { uiText } from "@/zotero/ui-preferences"
/**
 * 无状态文本生成客户端：把本地消息投影为三种标准 HTTP/SSE 协议。
 * 攻玉与 BYOK 共用此实现。provider 只改变诊断标签和错误文案，不改变 URL、请求头、请求体或 SSE 解析。
 */
import { localChatMessages, type TextChatSendInput } from "./text-chat"
import { redactChatImageDataUrls, type ChatImageInput } from "./image-input"
import { responseFormatMessages, type ChatResponseFormat } from './response-format'

export type ByokProtocol = "openai-chat-completions" | "anthropic-messages" | "openai-responses"

/** 保留可信 HTTP 状态供调度区分明确拒绝与结果不确定；正文仍使用原脱敏逻辑。 */
export type ByokProviderLabel = "byok" | "jadense"

/** 保留可信 HTTP 状态、错误码与请求号；正文仍使用原脱敏逻辑。明确的 4xx 是已确认失败，不是未知执行。 */
export class ByokResponseError extends Error {
  readonly code: string | null
  readonly requestId: string | null
  constructor(readonly status: number, message: string, readonly retryAfter: string | null = null, code: string | null = null, requestId: string | null = null) {
    super(message)
    this.name = "ByokResponseError"
    this.code = code
    this.requestId = requestId
  }
}

export type ByokConfig = {
  protocol: ByokProtocol
  baseUrl: string
  apiKey: string
  model: string
  maxOutputTokens: number
  thinkingEffort?: string
}

export type ByokSendInput = TextChatSendInput & {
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

function providerErrorCode(value: unknown) {
  const row = object(value)
  const error = object(row?.error)
  const code = error?.code ?? row?.code
  return typeof code === "string" && code.trim() ? code.trim() : null
}

function failureMessage(provider: ByokProviderLabel, status: number, code: string | null, apiKey: string, raw: string) {
  if (provider === "jadense" && (status === 401 || code === "API_KEY_INVALID")) {
    return uiText("攻玉授权已失效，请在「连接攻玉」中重新连接账号。", "Your Jadense authorization expired. Reconnect in Connect Jadense.")
  }
  if (provider === "jadense" && (status === 402 || code === "POINTS_INSUFFICIENT")) {
    return uiText("攻玉余额不足。充值后可直接点击「补译/重试」或「继续解析」，无需重新翻译全文。", "Jadense balance is insufficient. After topping up, click Resume/Retry or Continue analysis. You do not need to translate the whole document again.")
  }
  if (provider === "jadense" && (status === 403 || code === "insufficient_scope" || code === "AI_MODEL_SELECTION_PLAN_REQUIRED")) {
    return uiText("当前攻玉账号无权使用所选模型。请在「设置 → 功能配置」更换可用模型，或升级订阅后重试。充值积分不会解除此限制。", "This Jadense account cannot use the selected model. Choose an available model in Settings, or upgrade and retry. Adding points does not remove this restriction.")
  }
  const fallback = provider === "jadense"
    ? uiText(`攻玉请求失败（${status}）。`, `Jadense request failed (${status}).`)
    : uiText(`BYOK 请求失败（${status}）。`, `BYOK request failed (${status}).`)
  return redactedError(raw, apiKey, fallback).message
}

function redactedError(message: string, apiKey: string, fallback: string) {
  const safe = redactChatImageDataUrls((message || fallback).replaceAll(apiKey, "[REDACTED]")).slice(0, 800)
  return new Error(safe)
}

async function responseError(response: Response, apiKey: string, provider: ByokProviderLabel = "byok") {
  let message = "", detail: unknown
  try {
    detail = JSON.parse(await response.text())
    message = providerErrorMessage(detail)
  } catch {
    // 不显示未知原始响应，避免 Provider 回显凭据或私有请求内容。
  }
  const issue = requestIssue(object(detail)?.error ?? detail, { code: "BYOK_HTTP_ERROR", stage: "http", requestId: response.headers.get("x-request-id") ?? undefined })
  const code = providerErrorCode(detail) ?? issue.code ?? null
  const requestId = response.headers.get("x-request-id") || issue.requestId || null
  const confirmed = [400, 401, 402, 403, 404, 422].includes(response.status)
  return Object.assign(new ByokResponseError(response.status, failureMessage(provider, response.status, code, apiKey, message), response.headers.get("Retry-After"), code, requestId), issue, {
    code, requestId, status: response.status, ...(confirmed ? { executionState: "failed" as const } : {}),
  })
}

const STREAM_SIGNATURE_WORDS = new Set([
  "data", "event", "id", "retry", "error", "message", "code", "type",
  "choices", "delta", "usage", "finish_reason", "stop_reason", "content",
  "response", "done", "ping", "keepalive", "heartbeat", "ok", "html",
  "body", "head", "title", "doctype", "null", "true", "false",
])

function fnv1a64Hex(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (const byte of bytes) {
    hash ^= BigInt(byte)
    hash = (hash * prime) & mask
  }
  return `fnv64:${hash.toString(16).padStart(16, "0")}`
}

/** 仅保留 JSON/SSE 结构标点与固定协议词，所有自由文本、数值与非 ASCII 内容一律脱敏占位。 */
function sanitizeStreamSignature(raw: string): string | undefined {
  const sample = raw.slice(0, 256)
  let out = ""
  const push = (token: string) => {
    if (out.length >= 64) return
    out += token.slice(0, 64 - out.length)
  }
  for (let i = 0; i < sample.length && out.length < 64;) {
    const char = sample[i]
    if (char === '"') {
      let end = i + 1
      let escaped = false
      while (end < sample.length) {
        const next = sample[end]
        if (escaped) escaped = false
        else if (next === "\\") escaped = true
        else if (next === '"') break
        end += 1
      }
      const closed = end < sample.length && sample[end] === '"'
      const inner = sample.slice(i + 1, end)
      let look = closed ? end + 1 : end
      while (look < sample.length && (sample[look] === " " || sample[look] === "\t")) look += 1
      const isKey = closed && sample[look] === ":"
      const lower = inner.toLowerCase()
      if (isKey && /^[a-z_]+$/.test(lower) && STREAM_SIGNATURE_WORDS.has(lower)) push(`"${lower}"`)
      else push(closed ? '"<str>"' : '"<str>')
      i = closed ? end + 1 : end
      continue
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = i + 1
      while (end < sample.length && /[A-Za-z0-9_]/.test(sample[end])) end += 1
      const word = sample.slice(i, end)
      const lower = word.toLowerCase()
      push(STREAM_SIGNATURE_WORDS.has(lower) ? (word === "DONE" ? "DONE" : lower) : "<tok>")
      i = end
      continue
    }
    if (/[0-9]/.test(char)) {
      let end = i + 1
      while (end < sample.length && /[0-9.]/.test(sample[end])) end += 1
      push("<num>")
      i = end
      continue
    }
    if (char === "\n") {
      if (!out.endsWith("\n")) push("\n")
      i += 1
      continue
    }
    if (char === "\r" || char === "\t" || char === " ") {
      if (out && !out.endsWith(" ") && !out.endsWith("\n")) push(" ")
      i += 1
      continue
    }
    if (/^[{}[\]:,<>/=+\-!?.]$/.test(char)) {
      push(char)
      i += 1
      continue
    }
    let end = i + 1
    while (end < sample.length && !/[\x20-\x7e\r\n]/.test(sample[end])) end += 1
    if (!out.endsWith("<tok>")) push("<tok>")
    i = end
  }
  const trimmed = out.trim()
  return trimmed ? trimmed.slice(0, 64) : undefined
}

function inspectStreamFrame(
  block: string,
  data: string,
  apiKey: string,
  afterComplete: boolean,
  receivedCharacters: number,
): DiagnosticStreamFrame {
  const safeData = apiKey ? data.replaceAll(apiKey, "[REDACTED]") : data
  const lines = block.split(/\r?\n/g)
  const dataLines = lines.filter((line) => line.startsWith("data:")).length
  const unprefixedLines = lines.filter((line) => {
    const trimmed = line.trim()
    return Boolean(trimmed) && !/^(?:data:|event:|id:|retry:|:)/.test(trimmed)
  }).length
  let shape: DiagnosticStreamFrameShape = "plain_text"
  if (!safeData) shape = "empty"
  else if (/^\[?done\]?$/i.test(safeData)) shape = "done_sentinel"
  else if (/^<(?:!doctype|html|head|body|title|pre|p|h1)\b/i.test(safeData)) shape = "html"
  else if (/^(?:event:|id:|retry:|:|ping|keepalive|heartbeat)/i.test(safeData)) shape = "sse_control"
  else if (safeData.startsWith("{") || safeData.startsWith("[")) {
    shape = /\}\s*\{/.test(safeData) || (dataLines > 1 && lines.filter((line) => line.startsWith("data:") && line.slice(5).trimStart().startsWith("{")).length > 1)
      ? "json_concatenated"
      : "json_fragment"
  }
  const signature = sanitizeStreamSignature(safeData)
  return {
    length: data.length,
    blockLength: block.length,
    dataLines,
    unprefixedLines,
    afterComplete,
    receivedCharacters,
    shape,
    digest: fnv1a64Hex(safeData),
    ...(signature ? { signature } : {}),
  }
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
  provider: ByokProviderLabel = "byok",
) {
  if (!response.ok) throw await responseError(response, apiKey, provider)
  if (!response.body) throw new Error(provider === "jadense" ? uiText("攻玉响应缺少数据流。", "The Jadense response has no stream.") : uiText("BYOK 响应缺少数据流。", "The BYOK response has no stream."))

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  let accumulatedText = ""
  let complete = false
  let reasoning = false
  reportProgress(onProgress, { stage: 'sent', thinking: { version: 1, thinkingSource: 'provider_default' } })

  const label = provider === "jadense" ? "攻玉" : "BYOK"
  const incompleteError = (kind: "truncated" | "eof") => requestError(requireComplete
    ? kind === "truncated"
      ? uiText(`${label} 输出未完整结束，未写入 PDF 批注。请重试。`, `${label} output was incomplete. No PDF annotations were written. Please retry.`)
      : uiText(`${label} 连接意外结束，未写入 PDF 批注。请重试。`, `The ${label} connection ended unexpectedly. No PDF annotations were written. Please retry.`)
    : kind === "truncated"
      ? uiText(`${label} 输出因提供商限制被截断。请提高输出上限后重试。`, `The provider truncated the ${label} output. Increase the output limit and retry.`)
      : uiText(`${label} 连接在成功结束事件前意外中断。请重试。`, `The ${label} connection ended before completion. Please retry.`), {}, { code: kind === "truncated" ? "STREAM_INCOMPLETE" : "STREAM_EARLY_EOF", stage: "stream" })

  const append = (delta: unknown) => {
    if (typeof delta !== "string" || !delta) return
    accumulatedText += delta
    diagnostic?.text(delta.length)
    reportProgress(onProgress, { stage: 'receiving', receivedCharacters: accumulatedText.length })
    try { onTextDelta?.(delta, accumulatedText) } catch (error) { diagnostic?.fail(error, "callback_error"); throw error }
  }

  const consumeEventObject = (event: JsonObject) => {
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
      for (const choiceValue of choices) {
        const choice = object(choiceValue)
        append(object(choice?.delta)?.content ?? (!accumulatedText ? object(choice?.message)?.content : undefined))
        const finishReason = typeof choice?.finish_reason === "string" ? choice.finish_reason.trim() : ""
        if (finishReason) {
          diagnostic?.event("finish")
          complete = true
          const normalizedFinish = finishReason.toLowerCase()
          if (normalizedFinish !== "stop" && normalizedFinish !== "end_turn" && normalizedFinish !== "stop_sequence" && !acceptTruncated) throw incompleteError("truncated")
        }
      }
      return
    }

    if (protocol === "anthropic-messages") {
      if (event.type === "error") { complete = true; throw Object.assign(redactedError(errorMessage, apiKey, uiText("Anthropic Messages 生成失败。", "Anthropic Messages failed.")), requestIssue(event.error, { code: "BYOK_STREAM_ERROR", stage: "provider_stream" })) }
      if (event.type === 'content_block_start') append(object(event.content_block)?.text)
      if (event.type === "content_block_delta") append(object(event.delta)?.text)
      if (event.type === "message_delta") {
        const stopReason = typeof object(event.delta)?.stop_reason === "string" ? String(object(event.delta)!.stop_reason).trim() : ""
        if (stopReason) {
          diagnostic?.event("finish")
          complete = true
          const normalizedStop = stopReason.toLowerCase()
          if (normalizedStop !== "end_turn" && normalizedStop !== "stop_sequence" && normalizedStop !== "stop" && !acceptTruncated) throw incompleteError("truncated")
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

  const consumePayload = (data: string, block: string, allowLineSplit = true) => {
    if (!data) return
    if (data === "[DONE]") {
      diagnostic?.event("DONE")
      if (protocol === "openai-chat-completions") complete = true
      return
    }

    let event: JsonObject
    try {
      const parsed = JSON.parse(data)
      if (!object(parsed)) return
      event = parsed as JsonObject
    } catch {
      if (allowLineSplit) {
        const dataLines = block
          .split(/\r?\n/g)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart().trim())
          .filter(Boolean)
        if (dataLines.length > 1) {
          let firstLineValid = dataLines[0] === "[DONE]"
          if (!firstLineValid) {
            try { firstLineValid = Boolean(object(JSON.parse(dataLines[0]))) } catch { firstLineValid = false }
          }
          if (firstLineValid) {
            for (const line of dataLines) {
              if (complete) {
                if (line === "[DONE]") { diagnostic?.event("DONE"); continue }
                try { JSON.parse(line) } catch {
                  diagnostic?.event("trailing_stream_data", { streamFrame: inspectStreamFrame(`data: ${line}`, line, apiKey, true, accumulatedText.length) })
                }
                break
              }
              consumePayload(line, `data: ${line}`, false)
            }
            return
          }
        }
      }
      diagnostic?.event("stream_parse_failed", { streamFrame: inspectStreamFrame(block, data, apiKey, false, accumulatedText.length) })
      throw requestError(uiText(`${label} 提供商返回了无法解析的流事件。`, `The ${label} provider returned an unreadable stream event.`), {}, { code: "STREAM_PARSE_FAILED", stage: "stream" })
    }

    consumeEventObject(event)
  }

  const consumeBlock = (block: string) => {
    const data = block
      .split(/\r?\n/g)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
      .trim()
    consumePayload(data, block, true)
  }

  const recordTrailingBuffer = (remaining: string) => {
    if (!diagnostic || !remaining.trim()) return
    for (const rawBlock of remaining.split(/\r?\n\r?\n/)) {
      const trimmedBlock = rawBlock.trim()
      if (!trimmedBlock) continue
      const data = rawBlock
        .split(/\r?\n/g)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n")
        .trim()
      if (data === "[DONE]") {
        diagnostic.event("DONE")
        continue
      }
      if (!data) {
        const hasUnexpected = rawBlock.split(/\r?\n/g).some((line) => {
          const t = line.trim()
          return Boolean(t) && !/^(?:data:|event:|id:|retry:|:)/.test(t)
        })
        if (!hasUnexpected) continue
        diagnostic.event("trailing_stream_data", { streamFrame: inspectStreamFrame(rawBlock, trimmedBlock, apiKey, true, accumulatedText.length) })
        return
      }
      try {
        JSON.parse(data)
      } catch {
        diagnostic.event("trailing_stream_data", { streamFrame: inspectStreamFrame(rawBlock, data, apiKey, true, accumulatedText.length) })
        return
      }
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      diagnostic?.data(value?.byteLength ?? 0)
      pending += decoder.decode(value, { stream: !done })
      let boundary = pending.search(/\r?\n\r?\n/)
      while (boundary >= 0 && !complete) {
        const separator = pending.slice(boundary).match(/^\r?\n\r?\n/)?.[0] ?? "\n\n"
        consumeBlock(pending.slice(0, boundary))
        pending = pending.slice(boundary + separator.length)
        boundary = pending.search(/\r?\n\r?\n/)
      }
      if (complete) {
        recordTrailingBuffer(pending)
        void reader.cancel().catch(() => undefined)
        break
      }
      if (done) break
    }
    if (!complete && pending.trim()) consumeBlock(pending)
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
    const schemaRejected = /invalid[_ ]json[_ ]schema/i.test(message)
      || /invalid schema for (?:response_format|output_config|text\.format)|(?:response_format|output_config|text\.format).*(?:schema|json).*(?:invalid|not permitted|unsupported)/i.test(message)
    return schemaRejected || /response_format|json_schema|json_object|output_config|text\.format/i.test(message)
      && /not supported|unsupported|not support|unknown (?:parameter|field)|unrecognized (?:parameter|field)|unexpected (?:keyword|field|parameter)|extra inputs are not permitted/i.test(message)
  } catch { return false }
}

export class ByokChatClient {
  private readonly config: ByokConfig
  private readonly fetchImpl: typeof fetch
  private readonly provider: ByokProviderLabel

  constructor(options: { config: ByokConfig; fetchImpl?: typeof fetch; provider?: ByokProviderLabel }) {
    this.config = validateByokConfig(options.config)
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.provider = options.provider ?? "byok"
  }

  async send(input: ByokSendInput): Promise<string> {
    return traceRequest(input, { provider: this.provider, protocol: this.config.protocol, model: this.config.model }, value => this.sendRecorded(value))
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
        const detail = error instanceof Error ? error.message.trim() : ''
        const fallback = uiText(this.provider === "jadense" ? "攻玉网络请求失败。" : "BYOK 网络请求失败。", this.provider === "jadense" ? "The Jadense network request failed." : "The BYOK network request failed.")
        const rawMessage = this.provider === "jadense" && detail ? `${uiText("攻玉网络请求失败", "Jadense network request failed")}：${detail}` : detail
        throw Object.assign(redactedError(rawMessage, this.config.apiKey, fallback), requestIssue(error, { code: 'NETWORK_ERROR', stage: 'dispatch' }))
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
      this.provider,
    )
  }
}
