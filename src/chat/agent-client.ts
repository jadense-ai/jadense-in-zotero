/** 原生工具调用线路：Chat Completions、Anthropic Messages、Responses 与攻玉扩展。 */
import type { RequestDiagnostic } from '@/zotero/diagnostics'
import { diagnosticFetch } from '@/zotero/diagnostics'
import { uiText } from '@/zotero/ui-preferences'
import { version as clientVersion } from '../../package.json'
import { ByokResponseError, type ByokConfig, type ByokProtocol } from './byok-chat'
import { redactChatImageDataUrls, type ChatImageInput } from './image-input'
import type { LiteratureToolDefinition, LiteratureToolImage, LiteratureToolName } from './literature-tools'
import type { SubscriptionAuthResolver, SubscriptionChatConfig } from './subscription-chat'
import { OPENAI_CODEX_RESPONSES_URL } from './openai-subscription'
import { requestIssue, reportProgress, type RequestProgressListener } from './request-feedback'
import { localChatMessages, type TemporaryChatMessage } from './temporary-chat'
import { temporaryAccountCapability } from './temporary-account'
import type { ZoteroLike } from '@/zotero/runtime'

export type AgentToolCall = {
  id: string
  name: LiteratureToolName | string
  arguments: string
}

export type AgentToolResult = {
  callId: string
  name: LiteratureToolName
  content: string
  images: LiteratureToolImage[]
}

export type AgentStep = {
  text: string
  calls: AgentToolCall[]
  finishReason: string
}

export type AgentStepOptions = {
  allowTools: boolean
  signal: AbortSignal
  diagnostic?: RequestDiagnostic
  onProgress?: RequestProgressListener
}

export interface AgentProviderSession {
  readonly routeLabel: string
  next(results: readonly AgentToolResult[], options: AgentStepOptions): Promise<AgentStep>
}

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null
}

function providerErrorMessage(value: unknown) {
  const row = object(value)
  const error = object(row?.error)
  for (const candidate of [error?.message, row?.message, row?.detail]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return ''
}

function redacted(message: string, secret: string, fallback: string) {
  return redactChatImageDataUrls(message.replaceAll(secret, '[REDACTED]').slice(0, 800) || fallback)
}

async function responseError(response: Response, secret: string, provider: string) {
  let detail: unknown
  try { detail = JSON.parse(await response.text()) } catch { /* Provider errors may not be JSON. */ }
  const message = providerErrorMessage(detail)
  const fallback = uiText(`${provider} 请求失败（${response.status}）。`, `${provider} request failed (${response.status}).`)
  return Object.assign(new ByokResponseError(response.status, redacted(message, secret, fallback), response.headers.get('Retry-After')),
    requestIssue(object(detail)?.error ?? detail, { code: 'LITERATURE_TOOL_HTTP_ERROR', stage: 'http', requestId: response.headers.get('x-request-id') ?? undefined }))
}

type SSEEvent = JsonObject & { type?: unknown }

async function consumeSSE(
  response: Response,
  onEvent: (event: SSEEvent) => boolean | void,
  onDone: () => void,
  signal: AbortSignal,
  diagnostic?: RequestDiagnostic,
) {
  if (!response.body) throw new Error(uiText('模型响应缺少数据流。', 'The model response has no stream.'))
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let pending = '', done = false
  const consume = (block: string) => {
    const data = block.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim()
    if (!data) return
    if (data === '[DONE]') { done = true; onDone(); return }
    let value: unknown
    try { value = JSON.parse(data) } catch {
      throw Object.assign(new Error(uiText('模型返回了无法解析的流事件。', 'The model returned an unreadable stream event.')), { code: 'STREAM_PARSE_FAILED', stage: 'stream' })
    }
    const event = object(value)
    if (!event) return
    diagnostic?.data(data.length)
    if (onEvent(event as SSEEvent) === true) done = true
  }
  try {
    while (!done) {
      signal.throwIfAborted()
      const { done: ended, value } = await reader.read()
      if (value?.byteLength) diagnostic?.data(value.byteLength)
      pending += decoder.decode(value, { stream: !ended })
      let boundary = pending.search(/\r?\n\r?\n/u)
      while (boundary >= 0) {
        const separator = pending.slice(boundary).match(/^\r?\n\r?\n/u)?.[0] ?? '\n\n'
        consume(pending.slice(0, boundary))
        pending = pending.slice(boundary + separator.length)
        boundary = pending.search(/\r?\n\r?\n/u)
      }
      if (done) break
      if (ended) break
    }
    if (!done && pending.trim()) consume(pending)
    signal.throwIfAborted()
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    if ((error as { name?: string } | null)?.name === 'AbortError' || signal.aborted) throw error
    throw Object.assign(error instanceof Error ? error : new Error(uiText('模型数据流处理失败。', 'Could not process the model stream.')), { executionState: done ? 'partial' : 'unknown' })
  } finally {
    reader.releaseLock()
  }
}

function imageMimeType(protocol: ByokProtocol) {
  return protocol === 'anthropic-messages' ? 'anthropic' : protocol === 'openai-responses' ? 'responses' : 'chat'
}

function imagePart(protocol: ByokProtocol, image: ChatImageInput) {
  if (protocol === 'anthropic-messages') {
    return { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.dataUrl.replace(/^data:[^,]*,/u, '') } }
  }
  if (protocol === 'openai-responses') return { type: 'input_image', image_url: image.dataUrl }
  return { type: 'image_url', image_url: { url: image.dataUrl } }
}

function userContent(protocol: ByokProtocol, text: string, images: readonly ChatImageInput[] = []) {
  if (!images.length) return text
  if (protocol === 'anthropic-messages') return [{ type: 'text', text }, ...images.map(image => imagePart(protocol, image))]
  if (protocol === 'openai-responses') return [{ type: 'input_text', text }, ...images.map(image => imagePart(protocol, image))]
  return [{ type: 'text', text }, ...images.map(image => imagePart(protocol, image))]
}

function toolSchemaByProtocol(protocol: ByokProtocol, tools: readonly LiteratureToolDefinition[]) {
  if (protocol === 'openai-chat-completions') return tools.map(tool => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }))
  if (protocol === 'anthropic-messages') return tools.map(tool => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }))
  return tools.map(tool => ({
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    strict: true,
  }))
}

function responseItems(text: string, calls: readonly AgentToolCall[]) {
  return [
    ...(text ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] : []),
    ...calls.map(call => ({
      type: 'function_call',
      id: `fc_${call.id}`,
      call_id: call.id,
      name: call.name,
      arguments: call.arguments,
    })),
  ]
}

function appendToolImages(protocol: ByokProtocol, results: readonly AgentToolResult[]) {
  const images = results.flatMap(result => result.images)
  if (!images.length) return null
  const labels = images.map(image => `${image.name ?? 'page'}: source_id ${image.sourceId}, physical page ${image.pageIndex + 1}, label ${image.pageLabel}, evidence_id ${image.evidenceId}, call_id ${results.find(result => result.images.includes(image))?.callId ?? ''}`)
  return userContent(protocol, `${uiText('以下页图由本地文献工具按调用返回。', 'The following page images were returned by the local literature tools for the calls above.')}\n${labels.join('\n')}`, images)
}

class BaseSessionState {
  step = 0
  previousCalls: AgentToolCall[] = []
  previousText = ''
  previousItems: JsonObject[] = []
}

/** Chat Completions: 完整回传 assistant.tool_calls 和匹配的 tool 消息。 */
export class ChatCompletionsAgentSession implements AgentProviderSession {
  readonly routeLabel = 'openai-chat-completions'
  private readonly messages: JsonObject[]
  private readonly state = new BaseSessionState()

  constructor(
    private readonly options: { config: ByokConfig; messages: TemporaryChatMessage[]; images?: readonly ChatImageInput[]; tools: readonly LiteratureToolDefinition[]; fetchImpl: typeof fetch },
  ) {
    const base = localChatMessages(options.messages)
    this.messages = base.map((message, index) => ({
      role: message.role,
      content: index === base.length - 1 ? userContent('openai-chat-completions', message.content, options.images) : message.content,
    }))
  }

  async next(results: readonly AgentToolResult[], input: AgentStepOptions): Promise<AgentStep> {
    if (this.state.previousCalls.length) {
      this.messages.push({
        role: 'assistant',
        content: this.state.previousText || null,
        tool_calls: this.state.previousCalls.map(call => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments || '{}' },
        })),
      })
      for (const result of results) this.messages.push({ role: 'tool', tool_call_id: result.callId, content: result.content })
      const imageContent = appendToolImages('openai-chat-completions', results)
      if (imageContent) this.messages.push({ role: 'user', content: imageContent })
    }
    const body: JsonObject = {
      model: this.options.config.model,
      messages: this.messages,
      stream: true,
      max_completion_tokens: this.options.config.maxOutputTokens,
      ...(this.options.config.thinkingEffort ? { reasoning_effort: this.options.config.thinkingEffort } : {}),
      ...(input.allowTools ? { tools: toolSchemaByProtocol('openai-chat-completions', this.options.tools), tool_choice: 'auto' } : {}),
    }
    const response = await diagnosticFetch(input.diagnostic, this.options.fetchImpl, `${this.options.config.baseUrl.replace(/\/+$/u, '')}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.options.config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: input.signal,
    })
    if (!response.ok) throw await responseError(response, this.options.config.apiKey, 'OpenAI Chat Completion')
    const calls = new Map<number, { id: string; name: string; arguments: string }>()
    let text = '', finishReason = '', complete = false
    reportProgress(input.onProgress, { stage: 'sent' })
    await consumeSSE(response, event => {
      if (event.error) throw redacted(providerErrorMessage(event), this.options.config.apiKey, 'Chat Completion failed')
      const choices = Array.isArray(event.choices) ? event.choices : []
      for (const choiceValue of choices) {
        const choice = object(choiceValue)
        if (!choice) continue
        const delta = object(choice.delta)
        if (typeof delta?.content === 'string') {
          text += delta.content
          input.diagnostic?.text(delta.content.length)
          reportProgress(input.onProgress, { stage: 'receiving', receivedCharacters: text.length })
        }
        const toolCalls = Array.isArray(delta?.tool_calls) ? delta.tool_calls : []
        for (const callValue of toolCalls) {
          const call = object(callValue), fn = object(call?.function), index = typeof call?.index === 'number' ? call.index : calls.size
          const current = calls.get(index) ?? { id: '', name: '', arguments: '' }
          if (typeof call?.id === 'string') current.id += call.id
          if (typeof fn?.name === 'string') current.name += fn.name
          if (typeof fn?.arguments === 'string') current.arguments += fn.arguments
          calls.set(index, current)
        }
        if (typeof choice.finish_reason === 'string') {
          finishReason = choice.finish_reason
          complete = true
          return true
        }
      }
    }, () => { complete = true }, input.signal, input.diagnostic)
    if (!complete) throw Object.assign(new Error(uiText('模型连接在完成事件前中断。', 'The model stream ended before completion.')), { code: 'STREAM_EARLY_EOF', executionState: text ? 'partial' : 'unknown' })
    if (finishReason === 'length') throw Object.assign(new Error(uiText('模型输出因长度限制被截断。', 'The model output was truncated by its length limit.')), { code: 'STREAM_INCOMPLETE', executionState: text ? 'partial' : 'failed' })
    const normalized = [...calls.entries()].sort(([a], [b]) => a - b).map(([index, call]) => ({
      id: call.id || `call-${this.state.step}-${index}`,
      name: call.name,
      arguments: call.arguments || '{}',
    }))
    this.state.previousCalls = normalized
    this.state.previousText = text
    this.state.step += 1
    return { text, calls: normalized, finishReason: normalized.length ? 'tool_calls' : finishReason || 'stop' }
  }
}

/** Anthropic: assistant tool_use 与紧接的 user tool_result 保持原生内容块。 */
export class AnthropicAgentSession implements AgentProviderSession {
  readonly routeLabel = 'anthropic-messages'
  private readonly messages: JsonObject[]
  private readonly state = new BaseSessionState()

  constructor(
    private readonly options: { config: ByokConfig; messages: TemporaryChatMessage[]; images?: readonly ChatImageInput[]; tools: readonly LiteratureToolDefinition[]; fetchImpl: typeof fetch },
  ) {
    const base = localChatMessages(options.messages)
    this.messages = base.map((message, index) => ({
      role: message.role,
      content: index === base.length - 1 ? userContent('anthropic-messages', message.content, options.images) : message.content,
    }))
  }

  async next(results: readonly AgentToolResult[], input: AgentStepOptions): Promise<AgentStep> {
    if (this.state.previousCalls.length) {
      const content: JsonObject[] = [
        ...(this.state.previousText ? [{ type: 'text', text: this.state.previousText }] : []),
        ...this.state.previousCalls.map(call => {
          let value: unknown = {}
          try { value = call.arguments ? JSON.parse(call.arguments) : {} } catch { /* The error tool result explains malformed arguments. */ }
          return { type: 'tool_use', id: call.id, name: call.name, input: object(value) ?? {} }
        }),
      ]
      this.messages.push({ role: 'assistant', content })
      this.messages.push({
        role: 'user',
        content: results.map(result => ({
          type: 'tool_result',
          tool_use_id: result.callId,
          is_error: false,
          content: [
            { type: 'text', text: result.content },
            ...result.images.map(image => imagePart('anthropic-messages', image)),
          ],
        })),
      })
    }
    const body: JsonObject = {
      model: this.options.config.model,
      messages: this.messages,
      stream: true,
      max_tokens: this.options.config.maxOutputTokens,
      ...(this.options.config.thinkingEffort ? { output_config: { effort: this.options.config.thinkingEffort } } : {}),
      ...(input.allowTools ? { tools: toolSchemaByProtocol('anthropic-messages', this.options.tools), tool_choice: { type: 'auto' } } : {}),
    }
    const response = await diagnosticFetch(input.diagnostic, this.options.fetchImpl, `${this.options.config.baseUrl.replace(/\/+$/u, '')}/messages`, {
      method: 'POST',
      headers: { 'x-api-key': this.options.config.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: input.signal,
    })
    if (!response.ok) throw await responseError(response, this.options.config.apiKey, 'Anthropic Messages')
    const blocks = new Map<number, { id: string; name: string; arguments: string; text: string }>()
    let text = '', finishReason = '', complete = false
    reportProgress(input.onProgress, { stage: 'sent' })
    await consumeSSE(response, event => {
      if (event.type === 'error') throw redacted(providerErrorMessage(event), this.options.config.apiKey, 'Anthropic Messages failed')
      const index = typeof event.index === 'number' ? event.index : 0
      if (event.type === 'content_block_start') {
        const block = object(event.content_block)
        if (block?.type === 'tool_use') {
          blocks.set(index, { id: typeof block.id === 'string' ? block.id : '', name: typeof block.name === 'string' ? block.name : '', arguments: object(block.input) ? JSON.stringify(block.input) : '', text: '' })
        } else if (block?.type === 'text' && typeof block.text === 'string') {
          text += block.text
        }
      }
      if (event.type === 'content_block_delta') {
        const delta = object(event.delta)
        if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const block = blocks.get(index) ?? { id: '', name: '', arguments: '', text: '' }
          block.arguments += delta.partial_json
          blocks.set(index, block)
        } else if (typeof delta?.text === 'string') {
          text += delta.text
          input.diagnostic?.text(delta.text.length)
          reportProgress(input.onProgress, { stage: 'receiving', receivedCharacters: text.length })
        }
      }
      if (event.type === 'message_delta') {
        const stop = object(event.delta)?.stop_reason
        if (typeof stop === 'string') finishReason = stop
      }
      if (event.type === 'message_stop') {
        complete = true
        return true
      }
    }, () => { complete = true }, input.signal, input.diagnostic)
    if (!complete) throw Object.assign(new Error(uiText('模型连接在完成事件前中断。', 'The model stream ended before completion.')), { code: 'STREAM_EARLY_EOF', executionState: text ? 'partial' : 'unknown' })
    if (finishReason === 'max_tokens') throw Object.assign(new Error(uiText('模型输出因长度限制被截断。', 'The model output was truncated by its length limit.')), { code: 'STREAM_INCOMPLETE', executionState: text ? 'partial' : 'failed' })
    const calls = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => ({ id: block.id, name: block.name, arguments: block.arguments || '{}' }))
    this.state.previousCalls = calls
    this.state.previousText = text
    this.state.step += 1
    return { text, calls, finishReason: calls.length ? 'tool_use' : finishReason || 'end_turn' }
  }
}

/** OpenAI Responses: store:false，并在同一用户轮次回传 function_call/output 项。 */
export class ResponsesAgentSession implements AgentProviderSession {
  readonly routeLabel: string
  private readonly input: JsonObject[]
  private readonly state = new BaseSessionState()
  private requestNumber = 0

  constructor(
    private readonly options: {
      protocolLabel: 'openai-responses' | 'openai-codex-responses'
      model: string
      thinkingEffort?: string
      messages: TemporaryChatMessage[]
      images?: readonly ChatImageInput[]
      tools: readonly LiteratureToolDefinition[]
      dispatch(input: { body: JsonObject; signal: AbortSignal; diagnostic?: RequestDiagnostic }): Promise<Response>
      secret: string | (() => string)
    },
  ) {
    this.routeLabel = options.protocolLabel
    this.input = localChatMessages(options.messages).map(message => ({
      type: 'message',
      role: message.role,
      content: message.role === 'assistant'
        ? [{ type: 'output_text', text: message.content }]
        : message.content === '' && !options.images?.length ? [] : (Array.isArray(userContent('openai-responses', message.content)) ? userContent('openai-responses', message.content) : [{ type: 'input_text', text: message.content }]),
    }))
    if (options.images?.length && this.input.length) {
      const last = this.input[this.input.length - 1]
      if (last?.type === 'message' && last.role === 'user') last.content = userContent('openai-responses', String((last.content as JsonObject[])[0]?.text ?? ''), options.images)
    }
  }

  async next(results: readonly AgentToolResult[], input: AgentStepOptions): Promise<AgentStep> {
    if (this.state.previousCalls.length) {
      this.input.push(...(this.state.previousItems.length ? this.state.previousItems : responseItems(this.state.previousText, this.state.previousCalls).map(item => item as JsonObject)))
      for (const result of results) {
        const outputs = [
          { type: 'input_text', text: result.content },
          ...result.images.map(image => imagePart('openai-responses', image)),
        ]
        this.input.push({ type: 'function_call_output', call_id: result.callId, output: outputs })
      }
    }
    const body: JsonObject = {
      model: this.options.model,
      input: this.input,
      stream: true,
      store: false,
      ...(this.options.thinkingEffort ? { reasoning: { effort: this.options.thinkingEffort } } : {}),
      ...(input.allowTools ? { tools: toolSchemaByProtocol('openai-responses', this.options.tools), tool_choice: 'auto' } : {}),
    }
    this.requestNumber += 1
    const response = await this.options.dispatch({ body, signal: input.signal, diagnostic: input.diagnostic })
    const secret = typeof this.options.secret === 'function' ? this.options.secret() : this.options.secret
    if (!response.ok) throw await responseError(response, secret, this.options.protocolLabel)
    const calls = new Map<string, { id: string; itemId: string; name: string; arguments: string }>()
    const completedItems: JsonObject[] = []
    let text = '', finishReason = '', complete = false, incomplete = false
    reportProgress(input.onProgress, { stage: 'sent' })
    const syncCall = (item: JsonObject) => {
      if (item.type !== 'function_call') return
      const callId = typeof item.call_id === 'string' ? item.call_id : typeof item.id === 'string' ? item.id : ''
      if (!callId) return
      const itemId = typeof item.id === 'string' ? item.id : callId
      const current = calls.get(itemId) ?? { id: callId, itemId, name: '', arguments: '' }
      if (typeof item.name === 'string') current.name = item.name
      if (typeof item.arguments === 'string') current.arguments = item.arguments
      calls.set(itemId, current)
    }
    await consumeSSE(response, event => {
      if (event.type === 'error' || event.type === 'response.failed') {
        throw redacted(providerErrorMessage(event) || providerErrorMessage(object(event.response)), typeof this.options.secret === 'function' ? this.options.secret() : this.options.secret, 'Responses failed')
      }
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
        text += event.delta
        input.diagnostic?.text(event.delta.length)
        reportProgress(input.onProgress, { stage: 'receiving', receivedCharacters: text.length })
      }
      if (event.type === 'response.output_item.added' || event.type === 'response.output_item.done') {
        const item = object(event.item)
        if (item?.type === 'function_call') syncCall(item)
        if (event.type === 'response.output_item.done' && item && (item.type === 'message' || item.type === 'function_call')) {
          completedItems.push(item)
        }
      }
      if (event.type === 'response.function_call_arguments.delta' && typeof event.delta === 'string') {
        const itemId = typeof event.item_id === 'string' ? event.item_id : ''
        const call = calls.get(itemId)
        if (call) call.arguments += event.delta
      }
      if (event.type === 'response.function_call_arguments.done' && typeof event.arguments === 'string') {
        const itemId = typeof event.item_id === 'string' ? event.item_id : ''
        const call = calls.get(itemId)
        if (call) call.arguments = event.arguments
      }
      if (event.type === 'response.completed' || event.type === 'response.done') {
        complete = true
        const responseValue = object(event.response)
        if (Array.isArray(responseValue?.output)) {
          completedItems.length = 0
          for (const value of responseValue.output) {
            const item = object(value)
            if (!item) continue
            if (item.type === 'message' || item.type === 'function_call') completedItems.push(item)
            if (item.type === 'function_call') syncCall(item)
          }
        }
      }
      if (event.type === 'response.incomplete') {
        complete = true
        incomplete = true
        const reason = object(object(event.response)?.incomplete_details)?.reason
        if (typeof reason === 'string') finishReason = reason
        return true
      }
      if (event.type === 'response.completed' || event.type === 'response.done') return true
    }, () => { complete = true }, input.signal, input.diagnostic)
    if (!complete) throw Object.assign(new Error(uiText('模型连接在完成事件前中断。', 'The model stream ended before completion.')), { code: 'STREAM_EARLY_EOF', executionState: text ? 'partial' : 'unknown' })
    if (incomplete || finishReason === 'max_output_tokens') throw Object.assign(new Error(uiText('模型输出因长度限制被截断。', 'The model output was truncated by its length limit.')), { code: 'STREAM_INCOMPLETE', executionState: text ? 'partial' : 'failed' })
    const normalized = [...calls.values()].filter(call => call.name).map(call => ({
      id: call.id,
      name: call.name,
      arguments: call.arguments || '{}',
    }))
    this.state.previousItems = completedItems.length
      ? completedItems
      : (responseItems(text, normalized) as JsonObject[])
    this.state.previousCalls = normalized
    this.state.previousText = text
    this.state.step += 1
    return { text, calls: normalized, finishReason: normalized.length ? 'tool_calls' : finishReason || 'completed' }
  }
}

export function createByokAgentSession(options: {
  config: ByokConfig
  messages: TemporaryChatMessage[]
  images?: readonly ChatImageInput[]
  tools: readonly LiteratureToolDefinition[]
  fetchImpl: typeof fetch
}): AgentProviderSession {
  if (options.config.protocol === 'openai-chat-completions') return new ChatCompletionsAgentSession(options)
  if (options.config.protocol === 'anthropic-messages') return new AnthropicAgentSession(options)
  return new ResponsesAgentSession({
    protocolLabel: 'openai-responses',
    model: options.config.model,
    thinkingEffort: options.config.thinkingEffort,
    messages: options.messages,
    images: options.images,
    tools: options.tools,
    secret: options.config.apiKey,
    dispatch: ({ body, signal, diagnostic }) => diagnosticFetch(diagnostic, options.fetchImpl, `${options.config.baseUrl.replace(/\/+$/u, '')}/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    }),
  })
}

export function createSubscriptionAgentSession(options: {
  config: SubscriptionChatConfig
  resolveAuth: SubscriptionAuthResolver
  messages: TemporaryChatMessage[]
  images?: readonly ChatImageInput[]
  tools: readonly LiteratureToolDefinition[]
  fetchImpl: typeof fetch
}): AgentProviderSession {
  let token = '', accountId: string | undefined, refreshed = false
  const session = new ResponsesAgentSession({
    protocolLabel: 'openai-codex-responses',
    model: options.config.model,
    thinkingEffort: options.config.thinkingEffort,
    messages: options.messages,
    images: options.images,
    tools: options.tools,
    secret: () => token,
    dispatch: async ({ body, signal, diagnostic }) => {
      const auth = token ? { accessToken: token, accountId } : await options.resolveAuth({ signal })
      token = auth.accessToken; accountId = auth.accountId
      let response = await diagnosticFetch(diagnostic, options.fetchImpl, OPENAI_CODEX_RESPONSES_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'text/event-stream',
          'openai-beta': 'responses=experimental',
          originator: 'codex_cli_rs',
          'user-agent': 'codex_cli_rs/0.174.0',
          ...(accountId ? { 'chatgpt-account-id': accountId } : {}),
        },
        body: JSON.stringify(body),
        credentials: 'omit',
        signal,
      })
      if (response.status === 401 && !refreshed) {
        refreshed = true
        await response.body?.cancel().catch(() => undefined)
        const auth = await options.resolveAuth({ forceRefresh: true, signal })
        token = auth.accessToken; accountId = auth.accountId
        response = await diagnosticFetch(diagnostic, options.fetchImpl, OPENAI_CODEX_RESPONSES_URL, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            accept: 'text/event-stream',
            'openai-beta': 'responses=experimental',
            originator: 'codex_cli_rs',
            'user-agent': 'codex_cli_rs/0.174.0',
            ...(accountId ? { 'chatgpt-account-id': accountId } : {}),
          },
          body: JSON.stringify(body),
          credentials: 'omit',
          signal,
        })
      }
      Object.defineProperty(response, '__agentSecret', { value: token, configurable: true })
      return response
    },
  })
  return {
    routeLabel: session.routeLabel,
    async next(results, input) {
      const step = await session.next(results, input)
      return step
    },
  }
}

/** 攻玉网关扩展：能力版本确认后才发送原生工具声明和续接结果。 */
export class JadenseAgentSession implements AgentProviderSession {
  readonly routeLabel = 'jadense-temporary-tools-v1'
  private readonly messages: JsonObject[]
  private readonly state = new BaseSessionState()
  private readonly conversationId = crypto.randomUUID()
  constructor(
    private readonly options: {
      baseUrl: string
      token: string
      selection?: unknown
      host?: ZoteroLike
      fetchImpl: typeof fetch
      messages: TemporaryChatMessage[]
      images?: readonly ChatImageInput[]
      tools: readonly LiteratureToolDefinition[]
    },
  ) {
    const base = localChatMessages(options.messages)
    this.messages = base.map((message, index) => ({
      role: message.role,
      content: index === base.length - 1 ? userContent('openai-chat-completions', message.content, options.images) : message.content,
    }))
  }

  async next(results: readonly AgentToolResult[], input: AgentStepOptions): Promise<AgentStep> {
    if (this.state.previousCalls.length) {
      this.messages.push({
        role: 'assistant',
        content: this.state.previousText || null,
        tool_calls: this.state.previousCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments || '{}' } })),
      })
      for (const result of results) this.messages.push({ role: 'tool', tool_call_id: result.callId, content: result.content })
      const imageContent = appendToolImages('openai-chat-completions', results)
      if (imageContent) this.messages.push({ role: 'user', content: imageContent })
    }
    const base = this.options.baseUrl.replace(/\/+$/u, '')
    const response = await diagnosticFetch(input.diagnostic, this.options.fetchImpl, `${base}/api/chat`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.options.token}`, 'content-type': 'application/json', 'x-jadense-literature-tools': '1' },
      body: JSON.stringify({
        temporary: true,
        temporaryConversationId: this.conversationId,
        agentId: 'browser-extension',
        clientContext: { version: clientVersion, feature: 'chat', literatureTools: 1 },
        messages: this.messages,
        ...(input.allowTools ? { tools: this.options.tools, toolChoice: 'auto' } : {}),
      }),
      signal: input.signal,
    })
    if (!response.ok) throw await responseError(response, this.options.token, 'Jadense')
    const calls = new Map<number, { id: string; name: string; arguments: string }>()
    let text = '', finishReason = '', complete = false
    await consumeSSE(response, event => {
      if (event.type === 'error' || event.type === 'abort') throw new Error(providerErrorMessage(event) || uiText('攻玉对话失败。', 'Jadense chat failed.'))
      if (event.type === 'text-delta' && typeof event.delta === 'string') text += event.delta
      const call = object(event.toolCall ?? event.tool_call)
      if (call) {
        const index = typeof call.index === 'number' ? call.index : calls.size
        const current = calls.get(index) ?? { id: '', name: '', arguments: '' }
        if (typeof call.id === 'string') current.id = call.id
        if (typeof call.name === 'string') current.name = call.name
        const args = typeof call.arguments === 'string' ? call.arguments : object(call.arguments) ? JSON.stringify(call.arguments) : ''
        if (args) current.arguments = args
        calls.set(index, current)
      }
      if (event.type === 'finish') {
        complete = true
        if (typeof event.finishReason === 'string') finishReason = event.finishReason
        return true
      }
    }, () => { complete = true }, input.signal, input.diagnostic)
    if (!complete) throw Object.assign(new Error(uiText('攻玉连接在完成事件前中断。', 'The Jadense stream ended before completion.')), { code: 'STREAM_EARLY_EOF', executionState: text ? 'partial' : 'unknown' })
    const normalized = [...calls.values()].filter(call => call.name).map(call => ({ id: call.id, name: call.name, arguments: call.arguments || '{}' }))
    this.state.previousCalls = normalized
    this.state.previousText = text
    return { text, calls: normalized, finishReason: normalized.length ? 'tool_calls' : finishReason || 'stop' }
  }
}

export async function jadenseLiteratureToolsAvailable(options: {
  baseUrl: string
  token: string
  fetchImpl: typeof fetch
  host?: ZoteroLike
  signal: AbortSignal
}): Promise<boolean> {
  const capability = await temporaryAccountCapability({
    baseUrl: options.baseUrl,
    token: options.token,
    fetchImpl: options.fetchImpl,
    host: options.host,
    signal: options.signal,
  })
  return capability.headers.get('x-jadense-literature-tools') === '1'
}

export function isLiteratureToolProtocolRejection(error: unknown) {
  if (!(error instanceof ByokResponseError) || ![400, 404, 405, 422].includes(error.status)) return false
  return /tool|function[_ ]call|unsupported|not support|unknown (?:parameter|field)/iu.test(error.message)
}

export function literatureToolCompatibilityError(route: string) {
  return Object.assign(new Error(uiText(
    `当前${route}线路或网关不支持原生文献工具；本轮没有发送正文。请升级服务、切换线路或取消文献关联后继续。`,
    `The current ${route} route or gateway does not support native literature tools. No source text was sent. Upgrade it, switch routes, or unlink sources and continue.`,
  )), { code: 'LITERATURE_TOOL_PROTOCOL_UNSUPPORTED' })
}

export function toolImagesForProvider(results: readonly AgentToolResult[]) {
  return results.flatMap(result => result.images)
}

export function providerImageKind(protocol: ByokProtocol) {
  return imageMimeType(protocol)
}
