import { NoOutputGeneratedError, jsonSchema, stepCountIs, streamText, tool, type ModelMessage, type ToolSet } from 'ai'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import type { ProviderOptions, ToolResultOutput } from '@ai-sdk/provider-utils'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { RequestDiagnostic } from '@/zotero/diagnostics'
import { diagnosticFetch } from '@/zotero/diagnostics'
import { uiText } from '@/zotero/ui-preferences'
import { ByokResponseError, type ByokProviderLabel, type ByokProtocol } from './byok-chat'
import { redactChatImageDataUrls, type ChatImageInput } from './image-input'
import { localChatMessages, type TextChatMessage } from './text-chat'
import type { ChatSource } from './research-context'
import { requestIssue } from './request-feedback'
import { OPENAI_CODEX_BASE_URL, OPENAI_CODEX_DEFAULT_INSTRUCTIONS, OPENAI_CODEX_ORIGINATOR, OPENAI_CODEX_USER_AGENT } from './openai-subscription'
import type { SubscriptionAuthResolver, SubscriptionChatConfig } from './subscription-chat'
import { literatureToolDefinitions } from './literature-tools'
import { TimelineAccumulator, visibleMessageText, type ChatActivity, type ChatMessagePart } from './chat-timeline'

export const CHAT_SDK_MAX_RETRIES = 0

export type ChatSdkProtocol = ByokProtocol | 'openai-codex-responses'

export type ChatSdkModel = {
  model: LanguageModelV4
  routeLabel: string
  protocol: ChatSdkProtocol
  provider: ByokProviderLabel | 'subscription'
  maxOutputTokens?: number
  thinkingEffort?: string
  secret: () => string
  instructions?: string
  diagnostic?: RequestDiagnostic
}

export type ChatSdkConfig = {
  protocol: ByokProtocol
  baseUrl: string
  apiKey: string
  model: string
  maxOutputTokens?: number
  thinkingEffort?: string
  provider?: ByokProviderLabel
  name?: string
  fetchImpl: typeof fetch
  diagnostic?: RequestDiagnostic
}

export type CodexSdkConfig = {
  config: SubscriptionChatConfig
  resolveAuth: SubscriptionAuthResolver
  fetchImpl: typeof fetch
  diagnostic?: RequestDiagnostic
  onToken?(token: string): void
}

export type ChatStreamUpdate = {
  parts: ChatMessagePart[]
  text: string
  activity: ChatActivity
}

export type ChatStreamActivity = {
  onActivity?(): void
  onActivityTick?(): void
}

type SdkFetch = typeof fetch
type JsonObject = Record<string, unknown>

export const CHAT_ANTHROPIC_ALLOWED_HEADERS = new Set(['content-type', 'x-api-key', 'anthropic-version'])

const CODEX_ALLOWED_BODY_FIELDS = new Set([
  'model', 'instructions', 'input', 'tools', 'tool_choice', 'parallel_tool_calls',
  'reasoning', 'stream', 'store', 'text', 'include', 'previous_response_id',
  'prompt_cache_key', 'safety_identifier', 'service_tier', 'truncation', 'metadata',
])

function headersObject(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {}
  headers.forEach((value, key) => { result[key] = value })
  return result
}

function object(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null
}

function baseUrl(value: string) {
  return value.trim().replace(/\/+$/g, '')
}

function requestBody(init: RequestInit | undefined): JsonObject | null {
  if (typeof init?.body !== 'string') return null
  try { return object(JSON.parse(init.body)) } catch { return null }
}

export function normalizeCodexRequestBody(body: JsonObject | null): JsonObject {
  const normalized = body
    ? Object.fromEntries(Object.entries(body).filter(([key]) => CODEX_ALLOWED_BODY_FIELDS.has(key)))
    : {}
  normalized.instructions = typeof normalized.instructions === 'string' && normalized.instructions.trim()
    ? normalized.instructions : OPENAI_CODEX_DEFAULT_INSTRUCTIONS
  normalized.store = false
  normalized.stream = true
  return normalized
}

function protocolFetch(protocol: ChatSdkProtocol, fetchImpl: SdkFetch): SdkFetch {
  if (protocol !== 'anthropic-messages') return fetchImpl
  return (input, init) => {
    const headers = new Headers(init?.headers)
    const keys: string[] = []
    headers.forEach((_value, key) => keys.push(key))
    for (const key of keys) {
      if (!CHAT_ANTHROPIC_ALLOWED_HEADERS.has(key.toLowerCase())) headers.delete(key)
    }
    return fetchImpl(input, { ...init, headers: headersObject(headers) })
  }
}

function errorMessage(value: unknown): string {
  const row = object(value)
  const error = object(row?.error)
  for (const candidate of [error?.message, row?.message, row?.detail]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return ''
}

function errorCode(value: unknown): string | null {
  const row = object(value), error = object(row?.error)
  const code = error?.code ?? row?.code
  return typeof code === 'string' && code.trim() ? code.trim() : null
}

export function redactChatSdkText(value: string, secret = ''): string {
  const redacted = secret ? value.replaceAll(secret, '[REDACTED]') : value
  return redactChatImageDataUrls(redacted).slice(0, 800)
}

function providerFailure(provider: ByokProviderLabel, status: number, code: string | null, secret: string, raw: string): string {
  if (provider === 'jadense' && (status === 401 || code === 'API_KEY_INVALID')) {
    return uiText('攻玉授权已失效，请在「连接攻玉」中重新连接账号。', 'Your Jadense authorization expired. Reconnect in Connect Jadense.')
  }
  if (provider === 'jadense' && (status === 402 || code === 'POINTS_INSUFFICIENT')) {
    return uiText('攻玉余额不足。充值后可直接点击「重试」或「继续解析」，无需重新发送已完成内容。', 'Jadense balance is insufficient. Top up and retry or resume analysis without resending completed content.')
  }
  if (provider === 'jadense' && (status === 403 || code === 'insufficient_scope' || code === 'AI_MODEL_SELECTION_PLAN_REQUIRED')) {
    return uiText('当前攻玉账号无权使用所选模型。请在「设置 → 功能配置」更换可用模型，或升级订阅后重试。充值积分不会解除此限制。', 'This Jadense account cannot use the selected model. Choose an available model in Settings, or upgrade and retry. Adding points does not remove this restriction.')
  }
  const fallback = provider === 'jadense'
    ? uiText(`攻玉请求失败（${status}）。`, `Jadense request failed (${status}).`)
    : uiText(`BYOK 请求失败（${status}）。`, `BYOK request failed (${status}).`)
  return redactChatSdkText(raw || fallback, secret)
}

function codexFailure(status: number, secret: string): string {
  const actionable = status === 401
    ? uiText('GPT 订阅授权已失效，请在「设置 → 订阅接入」中重新登录。', 'Your GPT subscription authorization expired. Sign in again in Settings → Subscriptions.')
    : status === 403
      ? uiText('当前 GPT 订阅账号无权访问该模型或接口，请检查订阅计划。', 'Your GPT subscription account cannot access this model. Check your subscription plan.')
      : status === 429
        ? uiText('当前 GPT 订阅已触发频控或额度上限，请稍后再试。', 'Your GPT subscription hit a rate or usage limit. Try again later.')
        : uiText(`订阅模型请求失败（${status}）。`, `Subscription model request failed (${status}).`)
  return redactChatSdkText(actionable, secret)
}

export async function readSdkResponseError(response: Response, secret: string, provider: ByokProviderLabel | 'subscription', diagnostic?: RequestDiagnostic): Promise<ByokResponseError> {
  let detail: unknown
  try { detail = JSON.parse(await response.text()) } catch { /* Unknown response bodies are never persisted. */ }
  const code = errorCode(detail)
  const issue = requestIssue(object(detail)?.error ?? detail, {
    code: provider === 'subscription' ? 'SUBSCRIPTION_HTTP_ERROR' : 'BYOK_HTTP_ERROR',
    stage: 'http', requestId: response.headers.get('x-request-id') ?? undefined,
  })
  const requestId = response.headers.get('x-request-id') || issue.requestId || null
  const raw = errorMessage(detail)
  diagnostic?.identify({ rejectedParameter: object(object(detail)?.error ?? detail)?.param, requestId, diagnosticId: response.headers.get('x-diagnostic-id'), executionId: response.headers.get('x-execution-id') })
  const message = provider === 'subscription'
    ? codexFailure(response.status, secret)
    : providerFailure(provider, response.status, code, secret, raw)
  return Object.assign(new ByokResponseError(response.status, message, response.headers.get('Retry-After'), code, requestId), issue, {
    code, requestId, status: response.status,
    ...([400, 401, 402, 403, 404, 422].includes(response.status) ? { executionState: 'failed' as const } : {}),
  })
}

/** Wrap fetch once per provider. It records headers, redacts failures and preserves explicit no-retry semantics. */
export function createDiagnosticSdkFetch(options: {
  fetchImpl: typeof fetch
  secret: () => string
  provider: ByokProviderLabel | 'subscription'
  diagnostic?: RequestDiagnostic
}): SdkFetch {
  const { fetchImpl, secret, provider, diagnostic } = options
  return async (input, init) => {
    diagnostic?.event('dispatch', { source: init?.method ?? 'GET' })
    try {
      const response = await diagnosticFetch(diagnostic, fetchImpl, input, init)
      diagnostic?.identify({
        requestId: response.headers.get('x-request-id'), diagnosticId: response.headers.get('x-diagnostic-id'),
        executionId: response.headers.get('x-execution-id'),
      })
      if (!response.ok) throw await readSdkResponseError(response, secret(), provider, diagnostic)
      return response
    } catch (error) {
      if (error instanceof ByokResponseError) throw error
      if ((error as { name?: string } | null)?.name === 'AbortError' || init?.signal?.aborted) throw error
      const safe = redactChatSdkText(error instanceof Error ? error.message : '', secret())
      throw Object.assign(new Error(safe || uiText('模型网络请求失败。', 'The model network request failed.')), requestIssue(error, { code: 'NETWORK_ERROR', stage: 'dispatch' }))
    }
  }
}

function codexFetch(options: CodexSdkConfig) {
  let authPromise: Promise<{ accessToken: string; accountId?: string }> | undefined
  let refreshed = false
  let token = ''
  const auth = (signal?: AbortSignal) => authPromise ??= options.resolveAuth({ signal }).finally(() => { authPromise = undefined })
  const request = async (input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.throwIfAborted()
    const current = await auth(init?.signal ?? undefined)
    token = current.accessToken
    options.onToken?.(token)
    init?.signal?.throwIfAborted()
    const body = requestBody(init)
    const headers = new Headers(init?.headers)
    headers.set('authorization', `Bearer ${token}`)
    headers.set('accept', 'text/event-stream')
    headers.set('openai-beta', 'responses=experimental')
    headers.set('originator', OPENAI_CODEX_ORIGINATOR)
    headers.set('user-agent', OPENAI_CODEX_USER_AGENT)
    if (current.accountId) headers.set('chatgpt-account-id', current.accountId)
    else headers.delete('chatgpt-account-id')
    const normalized = normalizeCodexRequestBody(body)
    const outbound = { ...init, headers: headersObject(headers), ...(body ? { body: JSON.stringify(normalized) } : {}), credentials: 'omit' as const }
    const response = await diagnosticFetch(options.diagnostic, options.fetchImpl, input, outbound)
    if (response.status !== 401 || refreshed) return response
    refreshed = true
    await response.body?.cancel().catch(() => undefined)
    init?.signal?.throwIfAborted()
    const signal = init?.signal ?? undefined
    const fresh = await options.resolveAuth({ forceRefresh: true, signal })
    token = fresh.accessToken
    options.onToken?.(token)
    init?.signal?.throwIfAborted()
    headers.set('authorization', `Bearer ${token}`)
    if (fresh.accountId) headers.set('chatgpt-account-id', fresh.accountId)
    else headers.delete('chatgpt-account-id')
    return diagnosticFetch(options.diagnostic, options.fetchImpl, input, { ...outbound, headers: headersObject(headers) })
  }
  return createDiagnosticSdkFetch({ fetchImpl: request, secret: () => token, provider: 'subscription', diagnostic: options.diagnostic })
}

function providerOptionsFor(config: { protocol: ChatSdkProtocol; thinkingEffort?: string }): ProviderOptions {
  if (config.protocol === 'openai-chat-completions') {
    return config.thinkingEffort ? { openaiCompatible: { reasoningEffort: config.thinkingEffort } } : {}
  }
  if (config.protocol === 'openai-responses' || config.protocol === 'openai-codex-responses') {
    return { openai: { store: false, ...(config.thinkingEffort ? { forceReasoning: true, reasoningEffort: config.thinkingEffort, ...(config.thinkingEffort === 'none' ? {} : { reasoningSummary: 'auto' }) } : {}) } }
  }
  return config.thinkingEffort ? { anthropic: { effort: config.thinkingEffort } } : {}
}

export function chatProviderOptions(model: ChatSdkModel): ProviderOptions {
  return providerOptionsFor({ protocol: model.protocol, thinkingEffort: model.thinkingEffort })
}

export function createChatSdkModelFromConfig(input: ChatSdkConfig): ChatSdkModel {
  const fetchImpl = protocolFetch(input.protocol, createDiagnosticSdkFetch({ fetchImpl: input.fetchImpl, secret: () => input.apiKey, provider: input.provider ?? 'byok', diagnostic: input.diagnostic }))
  const common = { baseURL: baseUrl(input.baseUrl), apiKey: input.apiKey, fetch: fetchImpl }
  let model: LanguageModelV4
  if (input.protocol === 'openai-chat-completions') {
    model = createOpenAICompatible({
      ...common, name: input.name ?? (input.provider === 'jadense' ? 'jadense' : 'byok'),
      transformRequestBody: args => {
        const transformed = { ...args }
        if (input.maxOutputTokens) transformed.max_tokens = input.maxOutputTokens
        if (input.thinkingEffort) transformed.reasoning_effort = input.thinkingEffort
        return transformed
      },
    })(input.model)
  } else if (input.protocol === 'openai-responses') {
    model = createOpenAI(common).responses(input.model)
  } else {
    model = createAnthropic({
      ...common,
    }).messages(input.model)
  }
  return {
    model, routeLabel: input.provider === 'jadense' ? '攻玉' : input.protocol, protocol: input.protocol,
    provider: input.provider ?? 'byok', maxOutputTokens: input.maxOutputTokens,
    thinkingEffort: input.thinkingEffort, secret: () => input.apiKey, diagnostic: input.diagnostic,
  }
}

export function createCodexSdkModel(input: CodexSdkConfig): ChatSdkModel {
  let token = ''
  const fetchImpl = protocolFetch('openai-codex-responses', codexFetch({ ...input, onToken: value => { token = value } }))
  const model = createOpenAI({ baseURL: OPENAI_CODEX_BASE_URL, apiKey: 'subscription', fetch: fetchImpl }).responses(input.config.model)
  return {
    model, routeLabel: 'ChatGPT 订阅', protocol: 'openai-codex-responses', provider: 'subscription',
    thinkingEffort: input.config.thinkingEffort, secret: () => token, instructions: OPENAI_CODEX_DEFAULT_INSTRUCTIONS,
    diagnostic: input.diagnostic,
  }
}

export function normalizeChatSdkError(error: unknown, model: Pick<ChatSdkModel, 'secret' | 'provider'>): Error {
  if (error instanceof ByokResponseError) return error
  if ((error as { name?: string } | null)?.name === 'AbortError') return error as Error
  const value = error as { status?: unknown; statusCode?: unknown } | null
  const status = typeof value?.status === 'number' ? value.status : typeof value?.statusCode === 'number' ? value.statusCode : undefined
  const raw = redactChatSdkText(error instanceof Error ? error.message : '', model.secret())
  const fallback = uiText('模型生成失败。', 'The model could not generate a response.')
  const message = status === 401 && model.provider === 'jadense'
    ? uiText('攻玉授权已失效，请在「连接攻玉」中重新连接账号。', 'Your Jadense authorization expired. Reconnect in Connect Jadense.')
    : status === 402 && model.provider === 'jadense'
      ? uiText('攻玉余额不足，请充值后重试。', 'The Jadense balance is insufficient. Top up and retry.')
      : status === 403 && model.provider === 'jadense'
        ? uiText('当前攻玉账号无权使用所选模型，请更换可用模型或升级订阅。', 'This Jadense account cannot use the selected model. Choose an available model or upgrade.')
        : status === 401 && model.provider === 'subscription'
          ? uiText('GPT 订阅授权已失效，请重新登录。', 'Your GPT subscription authorization expired. Sign in again.')
          : status === 403 && model.provider === 'subscription'
            ? uiText('当前 GPT 订阅账号无权访问该模型，请检查订阅计划。', 'Your GPT subscription account cannot access this model. Check your plan.')
            : status === 429 && model.provider === 'subscription'
              ? uiText('GPT 订阅已触发频控或额度上限，请稍后再试。', 'The GPT subscription hit a rate or usage limit. Try again later.')
              : raw || fallback
  const normalized = Object.assign(new Error(message), requestIssue(error, { code: 'CHAT_SDK_ERROR', stage: 'stream' }), {
    ...(status ? { status } : {}),
    executionState: (error as { executionState?: 'failed' | 'partial' | 'unknown' } | null)?.executionState,
  })
  if (error instanceof NoOutputGeneratedError) Object.assign(normalized, { code: 'EMPTY_OUTPUT' })
  return normalized
}

export function isLiteratureToolProtocolRejection(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const value = error as { status?: unknown; statusCode?: unknown; message?: unknown }
  const status = typeof value.status === 'number' ? value.status : value.statusCode
  if (typeof status !== 'number' || ![400, 404, 405, 422].includes(status) || typeof value.message !== 'string') return false
  return /tool|function[_ ]call|unsupported|not support|unknown (?:parameter|field)/iu.test(value.message)
}

export function literatureToolCompatibilityError(route: string) {
  return Object.assign(new Error(uiText(
    `当前${route}线路或网关不支持原生文献工具续接；本轮已停止，未自动切换线路或重复发送。请升级服务、切换线路或取消文献关联后继续。`,
    `The current ${route} route or gateway does not support native literature tool continuation. This turn stopped without switching routes or resending. Upgrade it, switch routes, or unlink sources and continue.`,
  )), { code: 'LITERATURE_TOOL_PROTOCOL_UNSUPPORTED' })
}

export function toSdkModelMessages(messages: readonly TextChatMessage[], options: { images?: readonly ChatImageInput[]; sources?: readonly ChatSource[] } = {}): ModelMessage[] {
  const projected = localChatMessages([...messages], options.sources ?? [])
  const lastUser = projected.map(message => message.role).lastIndexOf('user')
  return projected.map((message, index) => {
    const images = index === lastUser ? options.images ?? [] : []
    if (!images.length) return { role: message.role, content: message.content }
    const content = [
      { type: 'text' as const, text: message.content },
      ...images.map(image => ({ type: 'file' as const, data: image.dataUrl, mediaType: image.mimeType })),
    ]
    return { role: 'user' as const, content }
  })
}

export function streamIncompleteError(hasText: boolean) {
  return Object.assign(new Error(uiText('模型输出因长度限制被截断。', 'The model output was truncated by its length limit.')), {
    code: 'STREAM_INCOMPLETE', executionState: hasText ? 'partial' as const : 'failed' as const,
  })
}

/** 普通对话与图片解读共用单步流；每个 SDK 事件都刷新宿主空闲计时器。 */
export async function runChatSdkStream(input: {
  model: ChatSdkModel
  messages: ModelMessage[]
  signal: AbortSignal
  onUpdate?(update: ChatStreamUpdate): void
} & ChatStreamActivity): Promise<{ parts: ChatMessagePart[]; text: string }> {
  return consumeChatStream(input)
}

async function consumeChatStream(input: {
  model: ChatSdkModel
  messages: ModelMessage[]
  signal: AbortSignal
  onUpdate?(update: ChatStreamUpdate): void
  onActivity?(): void
  onActivityTick?(): void
  singleStep?: boolean
}): Promise<{ parts: ChatMessagePart[]; text: string }> {
  const timeline = new TimelineAccumulator()
  let truncated = false
  let interrupted = false
  let completed = false
  let lastActivity = performance.now()
  let timer: ReturnType<typeof setInterval> | undefined
  const activity = () => {
    lastActivity = performance.now()
    input.onActivity?.()
  }
  const emit = () => {
    const parts = timeline.snapshot()
    const update = { parts, text: visibleMessageText(parts), activity: timeline.activity() }
    input.onUpdate?.(update)
    return update
  }
  try {
    const result = chatStreamText({
      model: input.model.model,
      messages: input.messages,
      abortSignal: input.signal,
      ...(input.model.instructions ? { instructions: input.model.instructions } : {}),
      ...(input.model.maxOutputTokens ? { maxOutputTokens: input.model.maxOutputTokens } : {}),
      providerOptions: chatProviderOptions(input.model),
      ...(input.singleStep ? { stopWhen: chatStepCountIs(1) } : {}),
    })
    timer = setInterval(() => {
      if (performance.now() - lastActivity >= 1_000) input.onActivityTick?.()
      emit()
    }, 1_000)
    for await (const event of result.fullStream) {
      activity()
      if (event.type === 'error') throw event.error
      if (event.type === 'finish') {
        completed = true
        if (event.finishReason === 'length') truncated = true
        if (event.finishReason === 'interrupted') interrupted = true
        if (!['stop', 'length', 'interrupted'].includes(event.finishReason)) interrupted = true
      }
      timeline.apply(event)
      if (event.type === 'reasoning-delta') input.model.diagnostic?.reasoning()
      if (event.type === 'text-delta') input.model.diagnostic?.text(event.text.length)
      emit()
    }
    const receivedText = visibleMessageText(timeline.snapshot()).trim()
    input.signal.throwIfAborted()
    if (interrupted || !completed) {
      throw Object.assign(new Error(uiText('模型数据流在完成前中断，已保留收到的内容。', 'The model stream ended before completion. Received content was kept.')), {
        code: 'STREAM_EARLY_EOF', executionState: receivedText ? 'partial' as const : 'failed' as const,
      })
    }
    if (truncated) {
      throw streamIncompleteError(Boolean(receivedText))
    }
    if (!receivedText) {
      throw Object.assign(new Error(uiText('模型未返回可显示的正文。', 'The model returned no displayable text.')), { code: 'EMPTY_OUTPUT' })
    }
    const parts = timeline.finalize('complete')
    const text = visibleMessageText(parts).trim()
    const final = emit()
    return { parts: final.parts, text }
  } catch (error) {
    activity()
    input.model.diagnostic?.fail(error)
    timeline.finalize('interrupted')
    emit()
    throw normalizeChatSdkError(error, input.model)
  } finally {
    if (timer) clearInterval(timer)
    input.model.diagnostic?.end()
  }
}

export function chatStreamText(options: Parameters<typeof streamText>[0]) {
  return streamText({ ...options, maxRetries: CHAT_SDK_MAX_RETRIES, streamRetries: 0 })
}

export function chatStepCountIs(count: number) {
  return stepCountIs(count)
}

export function createLiteratureSdkTools(
  execute: (name: string, args: unknown, options: { toolCallId: string; abortSignal: AbortSignal }) => Promise<{ content: string; images: ChatImageInput[] }>,
  toModelOutput: (output: { content: string; images: ChatImageInput[] }) => ToolResultOutput = literatureToolModelOutput,
): ToolSet {
  return Object.fromEntries(literatureToolDefinitions().map(definition => [definition.name, tool({
    description: definition.description,
    inputSchema: jsonSchema<Record<string, unknown>>(definition.parameters as never),
    execute: (input, options) => execute(definition.name, input, { ...options, abortSignal: options.abortSignal ?? new AbortController().signal }),
    toModelOutput: ({ output }) => toModelOutput(output),
  })]))
}

export function literatureToolModelOutput(output: { content: string; images: ChatImageInput[] }): ToolResultOutput {
  return {
    type: 'content',
    value: [
      { type: 'text', text: output.content },
      ...output.images.map(image => ({ type: 'file' as const, data: { type: 'data' as const, data: image.dataUrl.replace(/^data:[^,]*,/u, '') }, mediaType: image.mimeType })),
    ],
  }
}
