import { describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { simulateReadableStream } from 'ai'
import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import type { ByokProtocol } from './byok-chat'
import {
  CHAT_SDK_MAX_RETRIES,
  chatProviderOptions,
  chatStepCountIs,
  chatStreamText,
  createLiteratureSdkTools,
  createChatSdkModelFromConfig,
  createCodexSdkModel,
  isLiteratureToolProtocolRejection,
  literatureToolCompatibilityError,
  literatureToolModelOutput,
  normalizeChatSdkError,
  normalizeCodexRequestBody,
  redactChatSdkText,
  runChatSdkStream,
  toSdkModelMessages,
  type ChatSdkModel,
} from './chat-sdk'
import { OPENAI_CODEX_DEFAULT_INSTRUCTIONS, OPENAI_CODEX_ORIGINATOR, OPENAI_CODEX_USER_AGENT } from './openai-subscription'

function stream(events: unknown[], headers: Record<string, string> = {}) {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    status: 200, headers: { 'content-type': 'text/event-stream', ...headers },
  })
}

function chatEvents(content: string, finishReason = 'stop') {
  return [
    { choices: [{ delta: { content }, finish_reason: '' }] },
    { choices: [{ delta: {}, finish_reason: finishReason }] },
  ]
}

function responsesEvents(content: string) {
  return [
    { type: 'response.created', response: { id: 'resp_1', created_at: 1, model: 'synthetic' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_1' } },
    { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, delta: content },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg_1' } },
    { type: 'response.completed', response: {} },
  ]
}

function responsesToolEvents(_content: string) {
  return [
    { type: 'response.created', response: { id: 'resp_tools', created_at: 1, model: 'synthetic' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'reason_1' } },
    { type: 'response.reasoning_summary_part.added', item_id: 'reason_1', output_index: 0, summary_index: 0 },
    { type: 'response.reasoning_summary_text.delta', item_id: 'reason_1', output_index: 0, summary_index: 0, delta: 'Check the source.' },
    { type: 'response.reasoning_summary_text.done', item_id: 'reason_1', output_index: 0, summary_index: 0, text: 'Check the source.' },
    { type: 'response.reasoning_summary_part.done', item_id: 'reason_1', output_index: 0, summary_index: 0 },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'reason_1', summary: [{ type: 'summary_text', text: 'Check the source.' }], encrypted_content: 'synthetic-encrypted-reasoning' } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', id: 'call_1', call_id: 'call-1', name: 'render_pdf_page', arguments: '' } },
    { type: 'response.function_call_arguments.delta', item_id: 'call_1', output_index: 1, delta: '{"source_id":"S1","page":12}' },
    { type: 'response.function_call_arguments.done', item_id: 'call_1', output_index: 1, arguments: '{"source_id":"S1","page":12}' },
    { type: 'response.output_item.done', output_index: 1, item: { type: 'function_call', id: 'call_1', call_id: 'call-1', name: 'render_pdf_page', arguments: '{"source_id":"S1","page":12}', status: 'completed' } },
    { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
  ]
}

function anthropicEvents(content: string) {
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'synthetic', content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: content } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
}

function anthropicToolEvents(_content: string) {
  return [
    { type: 'message_start', message: { id: 'msg_tools', type: 'message', role: 'assistant', model: 'synthetic', content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Check the source.' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'synthetic-signature' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call-1', name: 'render_pdf_page', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"source_id":"S1","page":12}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
}

function config(protocol: ByokProtocol, fetchImpl: typeof fetch, provider: 'jadense' | 'byok' = 'byok') {
  return createChatSdkModelFromConfig({
    protocol, baseUrl: 'https://synthetic.invalid/v1', apiKey: 'synthetic-key', model: 'synthetic-model',
    maxOutputTokens: 512, thinkingEffort: 'high', provider, fetchImpl,
  })
}

async function collect(model: ChatSdkModel) {
  const updates: string[] = []
  const result = await runChatSdkStream({
    model, messages: [{ role: 'user', content: 'Synthetic prompt' }], signal: new AbortController().signal,
    onUpdate: update => updates.push(update.text),
  })
  return { result, updates }
}

describe('chat SDK transport', () => {
  it('maps Chat Completions reasoning, text and tool input with no automatic retries', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => stream([
      { choices: [{ delta: { reasoning_content: 'Check source.' }, finish_reason: null }] },
      { choices: [{ delta: { content: 'Preamble.' }, finish_reason: null }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'inspect_source', arguments: '{"source_id":"S1"}' } }] }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ], { 'x-request-id': 'request-1', 'x-diagnostic-id': 'diag-1', 'x-execution-id': 'exec-1' }))
    const model = config('openai-chat-completions', fetchImpl)
    const execute = vi.fn(async () => ({ content: '{"ok":true}', images: [] }))
    const tools = createLiteratureSdkTools(execute)
    const result = chatStreamText({
      model: model.model,
      messages: [{ role: 'user', content: 'Synthetic prompt' }],
      tools,
      stopWhen: chatStepCountIs(1),
      providerOptions: { openaiCompatible: { reasoningEffort: 'high' } },
    })
    const parts: string[] = []
    for await (const event of result.fullStream) parts.push(event.type)
    expect(parts).toEqual(expect.arrayContaining(['reasoning-delta', 'text-delta', 'tool-input-start', 'tool-call', 'tool-result', 'finish']))
    expect(execute).toHaveBeenCalledOnce()
    expect(fetchImpl).toHaveBeenCalledOnce()
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body))
    expect(body).toMatchObject({ model: 'synthetic-model', max_tokens: 512, reasoning_effort: 'high' })
    expect(model.diagnostic).toBeUndefined()
  })

  it.each([
    ['openai-chat-completions', chatEvents('Synthetic answer')],
    ['openai-responses', responsesEvents('Synthetic answer')],
    ['anthropic-messages', anthropicEvents('Synthetic answer')],
  ] as const)('projects text through %s', async (protocol, events) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => stream([...events]))
    const { result, updates } = await collect(config(protocol, fetchImpl))
    expect(result.text).toBe('Synthetic answer')
    expect(result.parts).toEqual([expect.objectContaining({ type: 'text', text: 'Synthetic answer' })])
    expect(updates.length).toBeGreaterThan(1)
    expect(fetchImpl).toHaveBeenCalledOnce()
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body))
    expect(body.stream).toBe(true)
    if (protocol === 'anthropic-messages') {
      expect(Object.keys(body)).toContain('max_tokens')
      expect(body.output_config).toEqual({ effort: 'high' })
      const headers = new Headers(fetchImpl.mock.calls[0]![1]!.headers)
      expect([...headers.keys()].sort()).toEqual(['anthropic-version', 'content-type', 'x-api-key'])
    }
  })

  it('streams Codex responses and normalizes the request whitelist', async () => {
    const resolveAuth = vi.fn()
      .mockResolvedValueOnce({ accessToken: 'first-token', accountId: 'account-1' })
      .mockResolvedValueOnce({ accessToken: 'refreshed-token', accountId: 'account-2' })
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('expired', { status: 401 }))
      .mockResolvedValueOnce(stream(responsesEvents('Synthetic subscription answer')))
    const model = createCodexSdkModel({ config: { provider: 'openai', model: 'synthetic-model' }, resolveAuth, fetchImpl })
    const { result } = await collect(model)
    expect(result.text).toBe('Synthetic subscription answer')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(resolveAuth.mock.calls).toEqual([
      [{ signal: expect.any(AbortSignal) }],
      [{ forceRefresh: true, signal: expect.any(AbortSignal) }],
    ])
    for (const [index, call] of fetchImpl.mock.calls.entries()) {
      const init = call[1]!
      const headers = new Headers(init.headers)
      expect(headers.get('authorization')).toBe(`Bearer ${index ? 'refreshed-token' : 'first-token'}`)
      expect(headers.get('chatgpt-account-id')).toBe(index ? 'account-2' : 'account-1')
      expect(headers.get('openai-beta')).toBe('responses=experimental')
      expect(headers.get('originator')).toBe(OPENAI_CODEX_ORIGINATOR)
      expect(headers.get('user-agent')).toBe(OPENAI_CODEX_USER_AGENT)
      expect(init.credentials).toBe('omit')
      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({ instructions: OPENAI_CODEX_DEFAULT_INSTRUCTIONS, store: false, stream: true })
      expect(body).not.toHaveProperty('max_output_tokens')
      expect(body).not.toHaveProperty('temperature')
    }
    expect(normalizeCodexRequestBody({ instructions: ' ', max_output_tokens: 5, unexpected: true, store: true })).toEqual({
      instructions: OPENAI_CODEX_DEFAULT_INSTRUCTIONS, store: false, stream: true,
    })
  })

  it('maps Jadense and subscription failures without preferring raw provider messages', () => {
    const mapped = [
      normalizeChatSdkError(Object.assign(new Error('provider raw'), { status: 401 }), { provider: 'jadense', secret: () => 'synthetic-key' }),
      normalizeChatSdkError(Object.assign(new Error('provider raw'), { statusCode: 402 }), { provider: 'jadense', secret: () => 'synthetic-key' }),
      normalizeChatSdkError(Object.assign(new Error('provider raw'), { status: 403 }), { provider: 'jadense', secret: () => 'synthetic-key' }),
      normalizeChatSdkError(Object.assign(new Error('provider raw'), { status: 429 }), { provider: 'subscription', secret: () => '' }),
    ]
    for (const error of mapped) {
      expect(error.message).toBeTruthy()
      expect(error.message).not.toContain('provider raw')
    }
    expect(new Set(mapped.map(error => error.message)).size).toBe(4)
  })

  it('redacts secrets and inline image bytes, including short fixtures', () => {
    expect(redactChatSdkText('synthetic-key data:image/png;base64,AQID', 'synthetic-key')).not.toMatch(/synthetic-key|AQID/u)
    expect(normalizeChatSdkError(new Error('synthetic-key failed'), { provider: 'byok', secret: () => 'synthetic-key' }).message).not.toContain('synthetic-key')
    expect(isLiteratureToolProtocolRejection(Object.assign(new Error('Unknown parameter: tools'), { statusCode: 400 }))).toBe(true)
    expect(isLiteratureToolProtocolRejection(Object.assign(new Error('function calling unsupported'), { status: 422 }))).toBe(true)
    expect(isLiteratureToolProtocolRejection(Object.assign(new Error('invalid token'), { status: 401 }))).toBe(false)
    expect(literatureToolCompatibilityError('synthetic')).toMatchObject({ code: 'LITERATURE_TOOL_PROTOCOL_UNSUPPORTED' })
  })

  it('projects messages and page images, and retains native tool-output images', async () => {
    const messages = toSdkModelMessages([
      { id: 'u1', role: 'user', text: 'Earlier' },
      { id: 'a1', role: 'assistant', text: 'Earlier answer' },
      { id: 'u2', role: 'user', text: 'Explain this' },
    ], { images: [{ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png' }] })
    expect(messages[0]).toEqual({ role: 'user', content: 'Earlier' })
    expect(messages[2]).toMatchObject({ role: 'user', content: [
      { type: 'text', text: 'Explain this' },
      { type: 'file', data: 'data:image/png;base64,AQID', mediaType: 'image/png' },
    ] })
    expect(literatureToolModelOutput({ content: '{"ok":true}', images: [{ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png' }] })).toEqual({
      type: 'content', value: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'file', data: { type: 'data', data: 'AQID' }, mediaType: 'image/png' },
      ],
    })
  })

  it.each([
    ['openai-responses', responsesToolEvents],
    ['anthropic-messages', anthropicToolEvents],
  ] as const)('streams reasoning and carries native page images through %s tool continuation', async (protocol, events) => {
    const calls: Array<{ body: Record<string, unknown>; headers: Headers }> = []
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      calls.push({ body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) })
      if (calls.length > 1) return stream(protocol === 'openai-responses' ? responsesEvents('Final synthetic answer') : anthropicEvents('Final synthetic answer'))
      return stream(events('First tool step'))
    })
    const model = config(protocol, fetchImpl)
    const result = chatStreamText({
      model: model.model,
      messages: [{ role: 'user', content: 'Synthetic prompt' }],
      tools: createLiteratureSdkTools(async () => ({
        content: '{"ok":true}', images: [{ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png' }],
      })),
      stopWhen: chatStepCountIs(2),
      providerOptions: chatProviderOptions(model),
    })
    const types: string[] = [], reasoning: string[] = []
    let answer = ''
    for await (const event of result.fullStream) {
      types.push(event.type)
      if (event.type === 'reasoning-delta') reasoning.push(event.text)
      if (event.type === 'text-delta') answer += event.text
    }
    expect(types).toEqual(expect.arrayContaining(['reasoning-delta', 'tool-call', 'tool-result', 'finish']))
    expect(reasoning.join('')).toBe('Check the source.')
    expect(answer).toBe('Final synthetic answer')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const serialized = JSON.stringify(calls[1]!.body)
    expect(serialized).toContain('AQID')
    if (protocol === 'openai-responses') {
      const inputs = calls[1]!.body.input as Array<Record<string, unknown>>
      expect(inputs).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'reasoning', encrypted_content: 'synthetic-encrypted-reasoning' }),
        expect.objectContaining({ type: 'function_call_output', call_id: 'call-1' }),
      ]))
      expect(serialized).toContain('data:image/png;base64,AQID')
      expect(calls[0]!.body).toMatchObject({ model: 'synthetic-model', store: false, reasoning: { effort: 'high', summary: 'auto' } })
      expect(calls[1]!.body).toMatchObject({ model: 'synthetic-model', store: false, reasoning: { effort: 'high', summary: 'auto' } })
    } else {
      expect(serialized).not.toContain('data:image')
      const messages = calls[1]!.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>
      expect(messages.flatMap(message => message.content)).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'tool_result', tool_use_id: 'call-1' }),
      ]))
      expect(calls[0]!.body).toMatchObject({ output_config: { effort: 'high' } })
    }
  })

  it('keeps partial text on interrupted or length-limited streams without retrying', async () => {
    for (const finishReason of ['interrupted', 'length']) {
      const fetchImpl = vi.fn<typeof fetch>(async () => stream(chatEvents('Partial answer', finishReason)))
      const updates: string[] = []
      await expect(runChatSdkStream({
        model: config('openai-chat-completions', fetchImpl), messages: [{ role: 'user', content: 'Synthetic prompt' }],
        signal: new AbortController().signal, onUpdate: update => updates.push(update.text),
      })).rejects.toMatchObject({ code: finishReason === 'length' ? 'STREAM_INCOMPLETE' : 'STREAM_EARLY_EOF' })
      expect(updates).toContain('Partial answer')
      expect(fetchImpl).toHaveBeenCalledOnce()
    }
  })

  it('returns a safe empty-output error', async () => {
    const model = new MockLanguageModelV4({
      provider: 'synthetic', modelId: 'synthetic',
      doStream: async () => ({ stream: simulateReadableStream({ chunks: [
        { type: 'stream-start', warnings: [] },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 0, text: 0 } } },
      ] satisfies LanguageModelV4StreamPart[], initialDelayInMs: null, chunkDelayInMs: null }) }),
    })
    const sdkModel: ChatSdkModel = { model, protocol: 'openai-chat-completions', routeLabel: 'synthetic', provider: 'byok', secret: () => '' }
    await expect(collect(sdkModel)).rejects.toMatchObject({ code: 'EMPTY_OUTPUT' })
    expect(CHAT_SDK_MAX_RETRIES).toBe(0)
  })
})
