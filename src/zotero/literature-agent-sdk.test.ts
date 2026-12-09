/** 用 SDK V4 模拟流验证多步文献 Agent；不依赖网络或真实文献。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import type { ChatSdkModel } from '@/chat/chat-sdk'
import type { ChatMessagePart } from '@/chat/chat-timeline'
import { LiteratureTurnBudget } from '@/chat/literature-tools'
import type { LiteratureAgentUpdate } from './literature-agent'
import { runLiteratureAgent } from './literature-agent'
import { AgentPDFError, inspectAgentPDF, readAgentPDFPages, renderAgentPDFPage, searchAgentPDF } from './agent-pdf'

vi.mock('./agent-pdf', () => ({
  AgentPDFError: class AgentPDFError extends Error {
    constructor(message: string, readonly code: string) { super(message); this.name = 'AgentPDFError' }
  },
  inspectAgentPDF: vi.fn(),
  readAgentPDFPages: vi.fn(),
  renderAgentPDFPage: vi.fn(),
  searchAgentPDF: vi.fn(),
}))
vi.mock('./research-context', () => ({ collectSourceForItem: vi.fn() }))

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}
const finish = (reason: 'stop' | 'tool-calls' = 'stop'): LanguageModelV4StreamPart => ({
  type: 'finish', usage, finishReason: { unified: reason, raw: reason },
})
const text = (value: string): LanguageModelV4StreamPart[] => [
  { type: 'text-start', id: 'answer' }, { type: 'text-delta', id: 'answer', delta: value }, { type: 'text-end', id: 'answer' },
]
const reasoning = (): LanguageModelV4StreamPart[] => [
  { type: 'reasoning-start', id: 'reason' },
  { type: 'reasoning-delta', id: 'reason', delta: 'Checking the linked source.' },
  { type: 'reasoning-end', id: 'reason' },
]
const call = (id: string, name: string, input: Record<string, unknown>): LanguageModelV4StreamPart[] => [
  { type: 'tool-input-start', id, toolName: name },
  { type: 'tool-input-delta', id, delta: JSON.stringify(input) },
  { type: 'tool-input-end', id },
  { type: 'tool-call', toolCallId: id, toolName: name, input: JSON.stringify(input) },
]

function sdkModel(steps: LanguageModelV4StreamPart[][], protocol: ChatSdkModel['protocol'] = 'openai-chat-completions') {
  const requests: LanguageModelV4CallOptions[] = []
  const model = new MockLanguageModelV4({
    provider: 'synthetic', modelId: 'synthetic-model',
    doStream: async options => {
      requests.push(options)
      const configured = steps[requests.length - 1] ?? text('Missing synthetic answer.')
      const chunks = [
        { type: 'stream-start' as const, warnings: [] },
        ...configured,
        ...(configured.some(event => event.type === 'finish') ? [] : [finish()]),
      ]
      return { stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }) }
    },
  })
  return { model: { model, protocol, routeLabel: protocol, provider: 'byok' as const, secret: () => 'synthetic' } satisfies ChatSdkModel, requests }
}

const upload = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Synthetic.pdf', mimeType: 'application/pdf',
  text: '', bytes: new Uint8Array([1, 2, 3]),
}

function run(model: ChatSdkModel, options: {
  updates?: LiteratureAgentUpdate[]
  onUpdate?: (update: LiteratureAgentUpdate) => void
  activity?: ReturnType<typeof vi.fn>
  status?: ReturnType<typeof vi.fn>
  budget?: LiteratureTurnBudget
  signal?: AbortSignal
  source?: boolean
} = {}) {
  return runLiteratureAgent({
    host: {} as never, model, sources: [], upload,
    messages: [{ id: 'user', role: 'user', text: 'What does the paper say?' }],
    evidenceEnabled: true, budget: options.budget ?? new LiteratureTurnBudget(), signal: options.signal ?? new AbortController().signal,
    status: options.status ?? (() => undefined), onUpdate: update => {
      options.onUpdate?.(update)
      options.updates?.push(update)
    }, onActivity: options.activity,
  })
}

describe('SDK literature agent', () => {
  beforeEach(() => vi.resetAllMocks())

  it('streams one direct answer without invoking literature tools', async () => {
    const synthetic = sdkModel([text('Hello from the synthetic model.'), finish()])
    const activity = vi.fn()
    const result = await run(synthetic.model, { activity })
    expect(synthetic.requests).toHaveLength(1)
    expect(activity.mock.calls.length).toBeGreaterThan(1)
    expect(result).toMatchObject({ text: 'Hello from the synthetic model.', evidence: { entries: [] } })
    expect(result.coverage.modelRequests).toBe(1)
    expect(result.coverage.readPages).toEqual([])
  })

  it('keeps the preamble, tool timeline, live evidence and final answer in order', async () => {
    vi.mocked(readAgentPDFPages).mockResolvedValue([{
      pageIndex: 0, pageLabel: '1', textAvailable: true,
      paragraphs: [{ text: 'Synthetic page evidence.', rects: [[1, 2, 3, 4]] }],
    }])
    const synthetic = sdkModel([
      [...reasoning(), ...text('I will read page one.'), ...call('read-1', 'read_source', { source_id: 'S1', page: 1 }), finish('tool-calls')],
      [...text('Page one contains the result [[evidence:s1b1]].'), finish()],
    ])
    const updates: LiteratureAgentUpdate[] = []
    let runningSeen = false
    const result = await run(synthetic.model, {
      updates,
      onUpdate: update => {
        runningSeen ||= update.parts.some(part => part.type === 'tool' && part.status === 'running')
      },
    })
    expect(result.text).toBe('I will read page one.\n\nPage one contains the result [[evidence:s1b1]].')
    expect(result.parts.map(part => part.type)).toEqual(['reasoning', 'text', 'tool', 'text'])
    expect(result.parts[2]).toMatchObject({ id: 'read-1', status: 'complete', detail: { evidenceCount: 1 } })
    expect(updates.some(update => update.text === 'I will read page one.')).toBe(true)
    expect(runningSeen).toBe(true)
    expect(updates.some(update => update.evidence.entries.length === 1 && update.text === 'I will read page one.')).toBe(true)
    expect(result.coverage.modelRequests).toBe(2)
  })

  it('uses the sixth request for a tool-free final answer', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 10, pageLabels: [], outline: [] })
    const steps = Array.from({ length: 5 }, (_value, index) => [
      ...call(`inspect-${index}`, 'inspect_source', { source_id: 'S1' }), finish('tool-calls'),
    ])
    steps.push([...text('Final answer from six requests.'), finish()])
    const synthetic = sdkModel(steps)
    const result = await run(synthetic.model)
    expect(synthetic.requests).toHaveLength(6)
    expect(result.text).toBe('Final answer from six requests.')
    expect(result.coverage).toMatchObject({ modelRequests: 6, exhausted: true })
    const last = synthetic.requests[5]!
    expect(last.tools ?? []).toEqual([])
    expect(last.toolChoice).toEqual({ type: 'none' })
  })

  it('keeps partial text and closes running steps after cancellation', async () => {
    const controller = new AbortController()
    const synthetic = sdkModel([[
      ...text('Partial answer'), ...call('read-1', 'read_source', { source_id: 'S1', page: 1 }), finish('tool-calls'),
    ]])
    let release!: () => void
    vi.mocked(readAgentPDFPages).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([]) }))
    const updates: LiteratureAgentUpdate[] = []
    const pending = run(synthetic.model, { updates, signal: controller.signal })
    await vi.waitFor(() => expect(release).toBeDefined(), { timeout: 1500 })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    release()
    const final = updates.at(-1)!
    expect(final.text).toBe('Partial answer')
    expect(final.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'text', text: 'Partial answer' }),
      expect.objectContaining({ type: 'tool', id: 'read-1', status: 'interrupted' }),
    ]))
  })

  it('adds page images as a user message on compatible routes', async () => {
    vi.mocked(renderAgentPDFPage).mockResolvedValue({ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png', pageLabel: '2' })
    const synthetic = sdkModel([
      [...call('image-1', 'render_pdf_page', { source_id: 'S1', page: 2 }), finish('tool-calls')],
      [...text('Page two is a diagram.'), finish()],
    ])
    const result = await run(synthetic.model)
    expect(result.evidence.entries[0]).toMatchObject({ kind: 'image', pageIndex: 1 })
    const next = synthetic.requests[1]!
    expect(next.prompt.at(-1)).toMatchObject({ role: 'user', content: expect.arrayContaining([
      expect.objectContaining({ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'AQID' } }),
    ]) })
  })

  it('returns stable tool errors without invoking a PDF read', async () => {
    vi.mocked(readAgentPDFPages).mockRejectedValueOnce(new AgentPDFError('Synthetic encrypted PDF.', 'PDF_ENCRYPTED'))
    const synthetic = sdkModel([
      [...call('read-1', 'read_source', { source_id: 'S1', page: 1 }), finish('tool-calls')],
      [...text('The PDF is encrypted.'), finish()],
    ])
    const result = await run(synthetic.model)
    expect(result.parts.find(part => part.type === 'tool')).toMatchObject({ status: 'error', detail: { errorCode: 'PDF_ENCRYPTED' } })
    expect(vi.mocked(readAgentPDFPages)).toHaveBeenCalledOnce()
  })

  it('keeps search coverage and reported printed page labels', async () => {
    vi.mocked(searchAgentPDF).mockResolvedValue({
      hits: [], scannedPages: [1, 2], scannedPageLabels: ['i', 'ii'], textUnavailablePages: [],
      totalScanned: 2, totalPages: 2, textUnavailableTotal: 0,
    })
    const synthetic = sdkModel([
      [...call('search-1', 'search_source', { source_id: 'S1', query: 'method' }), finish('tool-calls')],
      [...text('No matching method was found.'), finish()],
    ])
    const result = await run(synthetic.model)
    expect(result.coverage.searchedPages).toEqual([
      expect.objectContaining({ pageIndex: 0, pageLabel: 'i' }),
      expect.objectContaining({ pageIndex: 1, pageLabel: 'ii' }),
    ])
  })

  it('bounds tool execution to eight calls in a step and forces the answer step', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 10, pageLabels: [], outline: [] })
    const synthetic = sdkModel([[
      ...Array.from({ length: 9 }, (_value, index) => call(`inspect-${index}`, 'inspect_source', { source_id: 'S1' })).flat(),
      finish('tool-calls'),
    ], [...text('Eight inspections completed.'), finish()]])
    const result = await run(synthetic.model)
    expect(result.parts.filter((part): part is Extract<ChatMessagePart, { type: 'tool' }> => part.type === 'tool')).toHaveLength(9)
    expect(result.coverage).toMatchObject({ exhausted: true, modelRequests: 2 })
  })

  it('rejects a final tool-call finish instead of reporting a successful partial answer', async () => {
    vi.mocked(inspectAgentPDF).mockRejectedValue(new AgentPDFError('Synthetic unavailable PDF.', 'PDF_UNAVAILABLE'))
    const steps = Array.from({ length: 6 }, (_value, index) => [
      ...(index === 0 ? text('Partial preamble') : []),
      ...call(`inspect-${index + 1}`, 'inspect_source', { source_id: 'S1' }), finish('tool-calls'),
    ])
    const synthetic = sdkModel(steps)
    const updates: LiteratureAgentUpdate[] = []
    await expect(run(synthetic.model, { updates })).rejects.toThrow()
    expect(synthetic.requests).toHaveLength(6)
    expect(updates.at(-1)?.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'text', text: 'Partial preamble' }),
      expect.objectContaining({ type: 'tool', id: 'inspect-5', status: 'error' }),
    ]))
  })
})
