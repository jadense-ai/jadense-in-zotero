/** 用 SDK V4 模拟流验证多步文献 Agent；不依赖网络或真实文献。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { simulateReadableStream } from 'ai'
import type { ChatSdkModel } from '@/chat/chat-sdk'
import type { ChatMessagePart } from '@/chat/chat-timeline'
import { LiteratureTurnBudget } from '@/chat/literature-tools'
import { textTokenCost } from '@/chat/token-budget'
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

type SyntheticStep = LanguageModelV4StreamPart[] | ((options: LanguageModelV4CallOptions) => LanguageModelV4StreamPart[])
function sdkModel(steps: SyntheticStep[], protocol: ChatSdkModel['protocol'] = 'openai-chat-completions') {
  const requests: LanguageModelV4CallOptions[] = []
  const model = new MockLanguageModelV4({
    provider: 'synthetic', modelId: 'synthetic-model',
    doStream: async options => {
      requests.push(options)
      const step = steps[requests.length - 1] ?? text('Missing synthetic answer.')
      const configured = typeof step === 'function' ? step(options) : step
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
  continuationLimit?: number
  question?: string
  signal?: AbortSignal
  source?: boolean
} = {}) {
  return runLiteratureAgent({
    host: {} as never, model, sources: [], upload,
    messages: [{ id: 'user', role: 'user', text: options.question ?? 'What does the paper say?' }],
    question: options.question,
    continuationLimit: options.continuationLimit,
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

  it.each(['openai-chat-completions', 'openai-responses', 'anthropic-messages'] as const)(
    'condenses earlier tool exchanges while preserving citations and the newest call pair on %s', async protocol => {
      vi.mocked(readAgentPDFPages).mockImplementation(async (_host, _target, [page]) => [{
        pageIndex: page - 1, pageLabel: String(page), textAvailable: true,
        paragraphs: [{ text: (page === 1 ? 'paper baseline 47.3% ' : `experiment-${page} `) + '实验组与对照组。'.repeat(97), rects: [] }],
      }])
      const steps = [1, 4, 8, 12].map(page => [...call('page' + page, 'read_source', { source_id: 'S1', page }), finish('tool-calls')])
      const synthetic = sdkModel([...steps, text('Based on [[evidence:s1b1]].')], protocol)
      const result = await run(synthetic.model, { budget: new LiteratureTurnBudget(2300), continuationLimit: 2600 })
      expect(result.coverage.readPages.map(row => row.pageIndex)).toEqual([0, 3, 7, 11])
      expect(result.coverage.evidenceTokens).toBeGreaterThan(2300)
      const prompt = synthetic.requests.at(-1)!.prompt
      const projected = JSON.stringify(prompt)
      expect(projected).toContain('47.3%')
      expect(projected).toContain('s1b1')
      expect(projected).toContain('experiment-12')
      expect(textTokenCost(projected)).toBeLessThan(2700)
      const calls = prompt.flatMap(row => row.role === 'assistant' ? row.content.filter(p => p.type === 'tool-call').map(p => p.toolCallId) : [])
      const results = prompt.flatMap(row => row.role === 'tool' ? row.content.filter(p => p.type === 'tool-result').map(p => p.toolCallId) : [])
      expect(calls).toContain('page12')
      expect(calls).toEqual(results)
      expect(calls.length).toBeLessThan(4)
      expect(result.evidence.entries[0]).toMatchObject({ id: 's1b1', pageIndex: 0 })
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

  it('retrieves a result at the end of a dense page and continues at the earliest gap with no repeated evidence', async () => {
    const paragraphs = [...Array.from({ length: 7 }, (_, index) => `背景${index} ` + '背景'.repeat(66)), '消融实验显示误差下降 18.7%。']
    vi.mocked(readAgentPDFPages).mockResolvedValue([{
      pageIndex: 7, pageLabel: 'vi', textAvailable: true, paragraphs: paragraphs.map(text => ({ text, rects: [] })),
    }])
    let firstGap = -1
    const synthetic = sdkModel([
      [...call('tail', 'read_source', { source_id: 'S1', page: 8 }), finish('tool-calls')],
      ({ prompt }) => {
        const tool = prompt.find(row => row.role === 'tool')?.content[0]
        if (tool?.type !== 'tool-result' || tool.output.type !== 'text') throw new Error('No page payload')
        const stored = JSON.parse(tool.output.value)
        expect(stored.text[0].text).toContain('18.7%')
        firstGap = paragraphs.findIndex(text => !stored.text.some((row: { text: string }) => row.text === text))
        expect(stored.next_cursor).toBe(`S1:8:${firstGap}`)
        return [...call('gap', 'read_source', { source_id: 'S1', cursor: stored.next_cursor }), finish('tool-calls')]
      },
      text('18.7% [[evidence:s1b1]]'),
    ])
    const result = await run(synthetic.model, { budget: new LiteratureTurnBudget(900),
      continuationLimit: 1200, question: '消融实验的误差变化是多少？' })
    expect(result.coverage.readPages[0]).toMatchObject({ status: 'partial', pageLabel: 'vi' })
    expect(result.evidence.entries.some(entry => entry.quote === paragraphs[firstGap])).toBe(true)
    expect(new Set(result.evidence.entries.map(row => row.quote)).size).toBe(result.evidence.entries.length)
  })

  it('preserves freshly read evidence even when the assistant preamble exceeds the continuation window', async () => {
    vi.mocked(readAgentPDFPages).mockResolvedValue([{ pageIndex: 0, pageLabel: '1', textAvailable: true,
      paragraphs: [{ text: 'Table 3 reports a 0.57 effect.', rects: [[1, 2, 3, 4]] }] }])
    const synthetic = sdkModel([
      [...text('Checking. '.repeat(1000)), ...call('read', 'read_source', { source_id: 'S1', page: 1 }), finish('tool-calls')],
      text('0.57 [[evidence:s1b1]]'),
    ])
    const result = await run(synthetic.model, { budget: new LiteratureTurnBudget(700), continuationLimit: 900 })
    const serialized = JSON.stringify(synthetic.requests[1].prompt)
    expect(serialized).toContain('0.57')
    expect(serialized).toContain('s1b1')
    expect(textTokenCost(serialized)).toBeLessThan(950)
    expect(result.evidence.entries[0]).toMatchObject({ id: 's1b1', rects: [[1, 2, 3, 4]] })
  })

  it('reports partial coverage if an oversized first result must itself be excerpted', async () => {
    vi.mocked(readAgentPDFPages).mockResolvedValue([{ pageIndex: 0, pageLabel: '1', textAvailable: true,
      paragraphs: [{ text: 'Measurements show 0.57. ' + '背景。'.repeat(200), rects: [] }] }])
    const synthetic = sdkModel([
      [...call('read', 'read_source', { source_id: 'S1', page: 1 }), finish('tool-calls')],
      text('0.57 [[evidence:s1b1]]'),
    ])
    const result = await run(synthetic.model, { budget: new LiteratureTurnBudget(5000), continuationLimit: 380, question: 'Measurements?' })
    expect(result.coverage.readPages[0].status).toBe('partial')
    expect(JSON.stringify(synthetic.requests[1].prompt)).toContain('0.57')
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
