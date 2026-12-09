import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { simulateReadableStream } from 'ai'
import type { LanguageModelV4CallOptions, LanguageModelV4Prompt, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import type { ChatSdkModel } from '@/chat/chat-sdk'
import { LiteratureTurnBudget, literatureManifest } from '@/chat/literature-tools'
import { textTokenCost } from '@/chat/token-budget'
import type { ChatSource } from '@/chat/research-context'
import { AgentPDFError, inspectAgentPDF, readAgentPDFPages, renderAgentPDFPage, searchAgentPDF } from './agent-pdf'
import { collectSourceForItem } from './research-context'
import { literatureAgentMessages, literatureAgentSources, runLiteratureAgent, type LiteratureAgentUpdate, type LiteratureUploadSource } from './literature-agent'

vi.mock('./agent-pdf', () => ({
  AgentPDFError: class AgentPDFError extends Error {
    constructor(message: string, readonly code: string) {
      super(message)
      this.name = 'AgentPDFError'
    }
  },
  inspectAgentPDF: vi.fn(),
  readAgentPDFPages: vi.fn(),
  renderAgentPDFPage: vi.fn(),
  searchAgentPDF: vi.fn(),
}))

vi.mock('./research-context', () => ({
  collectSourceForItem: vi.fn(),
}))

const source: ChatSource = {
  id: 'zotero:1/FILE1:file', kind: 'file', itemID: 2, libraryID: 1, itemKey: 'FILE1',
  title: 'Synthetic paper', citation: 'Synthetic author. Synthetic paper.', text: '',
  contentType: 'application/pdf', modificationTime: 10,
}

const selection: ChatSource = {
  id: 'zotero:1/FILE1:quote:abc', kind: 'quote', itemID: 2, libraryID: 1, itemKey: 'FILE1',
  title: 'Full Text PDF', citation: 'Synthetic author. Synthetic paper.', text: 'The selected evidence.',
  pageIndex: 4, pageLabel: 'v',
  parentItem: { itemID: 1, libraryID: 1, itemKey: 'ITEM1', title: 'Synthetic paper title' },
}

const upload: LiteratureUploadSource = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Uploaded.pdf', mimeType: 'application/pdf',
  text: '', bytes: new Uint8Array([1, 2, 3]),
}

type SyntheticStep = {
  text?: string | string[]
  calls?: Array<{ id: string; name: string; arguments: string }>
}

function sdk(steps: SyntheticStep[]) {
  const requests: LanguageModelV4CallOptions[] = []
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: 1, reasoning: undefined },
  }
  const model = new MockLanguageModelV4({
    provider: 'synthetic', modelId: 'synthetic-model',
    doStream: async options => {
      requests.push(options)
      const step = steps.shift()
      if (!step) throw new Error('No synthetic step')
      const chunks: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }]
      if (step.text) {
        const values = Array.isArray(step.text) ? step.text : [step.text]
        const id = `answer-${requests.length}`
        chunks.push({ type: 'text-start', id })
        values.forEach(delta => chunks.push({ type: 'text-delta', id, delta }))
        chunks.push({ type: 'text-end', id })
      }
      for (const call of step.calls ?? []) {
        chunks.push(
          { type: 'tool-input-start', id: call.id, toolName: call.name },
          { type: 'tool-input-delta', id: call.id, delta: call.arguments },
          { type: 'tool-input-end', id: call.id },
          { type: 'tool-call', toolCallId: call.id, toolName: call.name, input: call.arguments },
        )
      }
      chunks.push({ type: 'finish', finishReason: { unified: step.calls?.length ? 'tool-calls' : 'stop', raw: 'stop' }, usage })
      return { stream: simulateReadableStream({ chunks, initialDelayInMs: null, chunkDelayInMs: null }) }
    },
  })
  const value: ChatSdkModel = {
    model, protocol: 'openai-chat-completions', routeLabel: 'synthetic', provider: 'byok', secret: () => 'fixture-secret',
  }
  return { model: value, requests }
}

function toolResults(prompt: LanguageModelV4Prompt) {
  return prompt.flatMap(message => message.role === 'tool' ? message.content : [])
    .filter(part => part.type === 'tool-result')
}

function resultContent(prompt: LanguageModelV4Prompt, index: number) {
  const output = toolResults(prompt)[index]!.output
  if (output.type === 'text') return output.value
  if (output.type === 'content') return output.value.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
  return JSON.stringify(output.value)
}

function run(
  model: ChatSdkModel,
  budget = new LiteratureTurnBudget(24_000),
  sources: readonly ChatSource[] = [],
  uploaded: LiteratureUploadSource | null = upload,
  onUpdate?: (update: LiteratureAgentUpdate) => void,
) {
  return runLiteratureAgent({
    host: {} as never, model, sources, ...(uploaded ? { upload: uploaded } : {}),
    messages: [{ id: 'user', role: 'user', text: 'What does the paper say?' }],
    evidenceEnabled: true, budget, signal: new AbortController().signal, status: () => undefined, onUpdate,
  })
}

describe('literature agent', () => {
  beforeEach(() => vi.resetAllMocks())

  it('keeps the initial request to a source manifest with no PDF body', () => {
    const messages = literatureAgentMessages([{ id: 'user', role: 'user', text: '你好' }], '你好',
      literatureAgentSources([source, selection], upload).manifests, true)
    expect(messages).toHaveLength(1)
    expect(messages[0]!.text).toContain('Synthetic paper')
    expect(messages[0]!.text).toContain('Uploaded.pdf')
    expect(messages[0]!.text).toContain('Synthetic paper title')
    expect(messages[0]!.text).not.toContain('page body')
  })

  it('uses one request and sends no pages or images for a direct greeting answer', async () => {
    const synthetic = sdk([{ text: '你好！有什么可以帮你？' }])
    const result = await run(synthetic.model)
    expect(synthetic.requests).toHaveLength(1)
    expect(result.coverage.modelRequests).toBe(1)
    expect(result.coverage.readPages).toEqual([])
    expect(result.coverage.imagePages).toEqual([])
    expect(result.evidence.entries).toEqual([])
  })

  it('executes validated tools, returns local evidence IDs and calculates coverage', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({
      pageCount: 100, pageLabels: Array.from({ length: 100 }, (_, index) => String(index + 1)),
      outline: [{ title: 'Results', pageIndex: 11, items: [] }],
    })
    vi.mocked(readAgentPDFPages).mockResolvedValue([{
      pageIndex: 11, pageLabel: '12', textAvailable: true,
      paragraphs: [{ text: 'Table 2 shows the largest improvement.', rects: [[1, 2, 3, 4]] }],
    }])
    const synthetic = sdk([
      { calls: [
        { id: 'call-1', name: 'inspect_source', arguments: '{"source_id":"S1"}' },
        { id: 'call-2', name: 'read_source', arguments: '{"source_id":"S1","page":12}' },
      ] },
      { text: 'The largest improvement is in Table 2 [[evidence:s1b1]].' },
    ])
    const result = await run(synthetic.model)
    expect(inspectAgentPDF).toHaveBeenCalledTimes(1)
    expect(readAgentPDFPages).toHaveBeenCalledWith(expect.anything(), expect.anything(), [12], expect.anything())
    expect(result.evidence.entries).toHaveLength(1)
    expect(result.evidence.entries[0]).toMatchObject({
      id: 's1b1', sourceNumber: 1, pageIndex: 11, pageLabel: '12', uploadId: upload.id,
    })
    expect(result.coverage.readPages).toContainEqual(expect.objectContaining({ pageIndex: 11, pageLabel: '12', status: 'complete' }))
    expect(result.coverage.modelRequests).toBe(2)
    expect(toolResults(synthetic.requests[1]!.prompt).map(result => result.toolName)).toEqual(['inspect_source', 'read_source'])
  })

  it('returns a tool error for an invisible source instead of reading another file', async () => {
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'read_source', arguments: '{"source_id":"S9","page":1}' }] },
      { text: '无法读取该来源。' },
    ])
    await run(synthetic.model)
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({ ok: false, error: 'source_id is not visible in this turn.' })
    expect(readAgentPDFPages).not.toHaveBeenCalled()
  })

  it('keeps printed page labels in search coverage', async () => {
    vi.mocked(searchAgentPDF).mockResolvedValue({
      hits: [], scannedPages: [1, 2], scannedPageLabels: ['i', 'ii'], textUnavailablePages: [],
      totalScanned: 2, totalPages: 2, textUnavailableTotal: 0,
    })
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'search_source', arguments: '{"source_id":"S1","query":"table"}' }] },
      { text: 'No matching table was found.' },
    ])
    const result = await run(synthetic.model)
    expect(searchAgentPDF).toHaveBeenCalledOnce()
    expect(result.coverage.searchedPages).toEqual([
      expect.objectContaining({ pageIndex: 0, pageLabel: 'i' }),
      expect.objectContaining({ pageIndex: 1, pageLabel: 'ii' }),
    ])
  })

  it('stops after two distinct page images and preserves both image citations', async () => {
    vi.mocked(renderAgentPDFPage).mockImplementation(async (_host, _target, page) => ({
      dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png', pageLabel: String(page),
    }))
    const synthetic = sdk([
      { calls: [1, 2, 3].map(page => ({
        id: `call-${page}`, name: 'render_pdf_page', arguments: JSON.stringify({ source_id: 'S1', page }),
      })) },
      { text: 'Only the first two page images were available.' },
    ])
    const result = await run(synthetic.model)
    expect(renderAgentPDFPage).toHaveBeenCalledTimes(2)
    expect(result.coverage.imagePages).toHaveLength(2)
    expect(result.evidence.entries.map(entry => entry.kind)).toEqual(['image', 'image'])
    expect(synthetic.requests[1]!.tools ?? []).toEqual([])
    expect(synthetic.requests[1]!.toolChoice).toEqual({ type: 'none' })
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 2))).toMatchObject({ ok: false, code: 'IMAGE_LIMIT' })
  })

  it('marks item abstracts as metadata evidence instead of body text', async () => {
    vi.mocked(collectSourceForItem).mockResolvedValue({
      ...source, id: 'zotero:1/PAPER:item', kind: 'item', itemID: 1, itemKey: 'PAPER',
      contentType: undefined, text: '摘要：Synthetic abstract',
    })
    const item = { ...source, id: 'zotero:1/PAPER:item', kind: 'item' as const, itemID: 1, itemKey: 'PAPER', contentType: undefined }
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] },
      { text: 'Abstract answer [[evidence:s1b1]].' },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [item])
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({ ok: true, abstract_available: true, summary: 'Synthetic abstract' })
    expect(result.evidence.entries[0]).toMatchObject({ id: 's1b1', kind: 'metadata', navigation: 'item' })
  })

  it('reports a deleted item instead of falling back to saved metadata', async () => {
    vi.mocked(collectSourceForItem).mockResolvedValue(null)
    const item = { ...source, id: 'zotero:1/PAPER:item', kind: 'item' as const, itemID: 1, itemKey: 'PAPER', text: 'Saved abstract' }
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] },
      { text: '无法读取该条目。' },
    ])
    await run(synthetic.model, new LiteratureTurnBudget(), [item])
    const content = resultContent(synthetic.requests[1]!.prompt, 0)
    expect(content).toContain('已删除或不可用')
    expect(content).not.toContain('Saved abstract')
  })

  it('inspects a text file without sending its body', async () => {
    const text = { ...source, id: 'zotero:1/FILE1:file', contentType: 'text/plain', text: 'SECRET BODY' }
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] },
      { text: 'I will read the relevant block.' },
    ])
    await run(synthetic.model, new LiteratureTurnBudget(), [text])
    const content = resultContent(synthetic.requests[1]!.prompt, 0)
    expect(JSON.parse(content)).toMatchObject({ ok: true, text_available: true, block_count: 1 })
    expect(content).not.toContain('SECRET BODY')
  })

  it('keeps a historical text-only PDF upload searchable and asks for the original before rendering', async () => {
    const legacy = { ...upload, text: 'Legacy uploaded PDF text', bytes: undefined }
    const synthetic = sdk([
      { calls: [
        { id: 'inspect', name: 'inspect_source', arguments: '{"source_id":"S1"}' },
        { id: 'read', name: 'read_source', arguments: '{"source_id":"S1","page":1}' },
        { id: 'render', name: 'render_pdf_page', arguments: '{"source_id":"S1","page":1}' },
      ] },
      { text: 'The saved text was available, but the page image was not.' },
    ])
    await run(synthetic.model, new LiteratureTurnBudget(), [], legacy)
    const prompt = synthetic.requests[1]!.prompt
    expect(JSON.parse(resultContent(prompt, 0))).toMatchObject({ ok: true, type: 'PDF', page_image_available: false })
    expect(resultContent(prompt, 0)).not.toContain('Legacy uploaded PDF text')
    expect(resultContent(prompt, 1)).toContain('Legacy uploaded PDF text')
    expect(resultContent(prompt, 2)).toContain('重新添加原文件')
  })

  it('reads old page-marked upload text by its original physical pages', async () => {
    const legacy = { ...upload, text: '[第 1 页]\nFirst page text.\n\n[Page 2 ]\nSecond page text.', bytes: undefined }
    const synthetic = sdk([
      { calls: [{ id: 'read', name: 'read_source', arguments: '{"source_id":"S1","page":2}' }] },
      { text: 'Second page evidence [[evidence:s1b1]]' },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [], legacy)
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({ ok: true, pages: [{ page: 2, page_label: '2' }] })
    expect(result.coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 1, pageLabel: '2', status: 'complete' })])
    expect(result.evidence.entries[0]).toMatchObject({ id: 's1b1', pageIndex: 1, pageLabel: '2' })
  })

  it('keeps a selected passage on its physical PDF page', async () => {
    const synthetic = sdk([
      { calls: [{ id: 'read', name: 'read_source', arguments: '{"source_id":"S1","page":5}' }] },
      { text: 'Selected evidence [[evidence:s1b1]]' },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [selection], null)
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({
      ok: true, text: [{ page: 5, page_label: 'v', text: 'The selected evidence.', evidence_id: 's1b1' }],
    })
    expect(result.evidence.entries[0]).toMatchObject({ pageIndex: 4, pageLabel: 'v', quote: 'The selected evidence.' })
  })

  it('counts page-marked text sources against the distinct page limit', async () => {
    const text = Array.from({ length: 13 }, (_, index) => `[Page ${index + 1}]\nEvidence for page ${index + 1}.`).join('\n\n')
    const legacy = { ...upload, text, bytes: undefined }
    const calls = Array.from({ length: 7 }, (_, index) => {
      const page = index * 2 + 1
      return { id: `read-${page}`, name: 'read_source', arguments: JSON.stringify({ source_id: 'S1', page, ...(page < 13 ? { end_page: page + 1 } : {}) }) }
    })
    const synthetic = sdk([{ calls }, { text: 'Read the twelve available pages.' }])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [], legacy)
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 6))).toMatchObject({ ok: false, code: 'READ_PAGE_LIMIT' })
    expect(result.coverage).toMatchObject({ exhausted: true, modelRequests: 2 })
    expect(result.coverage.readPages).toHaveLength(12)
  })

  it('executes at most eight tools in one step and then reserves the final answer', async () => {
    const calls = Array.from({ length: 9 }, (_, index) => ({
      id: `inspect-${index}`, name: 'inspect_source', arguments: '{"source_id":"S1"}',
    }))
    const synthetic = sdk([{ calls }, { text: 'Used the first eight inspections.' }])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [], { ...upload, text: 'Searchable text.', bytes: undefined })
    const contents = toolResults(synthetic.requests[1]!.prompt).map((_result, index) => JSON.parse(resultContent(synthetic.requests[1]!.prompt, index)))
    expect(contents).toHaveLength(9)
    expect(contents.slice(0, 8).every(resultRow => resultRow.ok === true)).toBe(true)
    expect(contents[8]).toMatchObject({ ok: false, code: 'TOOL_CALL_LIMIT' })
    expect(result.coverage).toMatchObject({ exhausted: true, modelRequests: 2 })
  })

  it('keeps already-delivered evidence when a later evidence block exceeds the budget', async () => {
    const payload = JSON.stringify({
      ok: true, source_id: 'S1', page: 1, page_label: '1', text: 'First block.',
      evidence_id: 's1b1', next_cursor: 'S1:1:1',
    })
    vi.mocked(readAgentPDFPages).mockResolvedValue([{
      pageIndex: 0, pageLabel: '1', textAvailable: true,
      paragraphs: [{ text: 'First block.', rects: [] }, { text: 'Second block. '.repeat(80), rects: [] }],
    }])
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] },
      { text: 'Only the first block was available.' },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(textTokenCost(payload)))
    expect(resultContent(synthetic.requests[1]!.prompt, 0)).toContain('First block.')
    expect(result.evidence.entries.map(entry => entry.id)).toEqual(['s1b1'])
  })

  it('marks each fully delivered page complete when two pages are read together', async () => {
    vi.mocked(readAgentPDFPages).mockResolvedValue([
      { pageIndex: 10, pageLabel: '11', textAvailable: true, paragraphs: [{ text: 'Page eleven, first block.', rects: [] }, { text: 'Page eleven, second block.', rects: [] }] },
      { pageIndex: 11, pageLabel: '12', textAvailable: true, paragraphs: [{ text: 'Page twelve.', rects: [] }] },
    ])
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'read_source', arguments: '{"source_id":"S1","page":11,"end_page":12}' }] },
      { text: 'Both pages.' },
    ])
    const result = await run(synthetic.model)
    expect(result.coverage.readPages).toEqual([
      expect.objectContaining({ pageIndex: 10, pageLabel: '11', status: 'complete' }),
      expect.objectContaining({ pageIndex: 11, pageLabel: '12', status: 'complete' }),
    ])
  })

  it('reserves the sixth request for a final answer after tool-heavy steps', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 10, pageLabels: [], outline: [] })
    const synthetic = sdk(Array.from({ length: 5 }, (_value, index) => ({
      calls: [{ id: `inspect-${index}`, name: 'inspect_source', arguments: '{"source_id":"S1"}' }],
    })).concat([{ text: 'Final answer from the actual coverage.' }]))
    const result = await run(synthetic.model)
    expect(synthetic.requests).toHaveLength(6)
    expect(synthetic.requests[5]!.tools ?? []).toEqual([])
    expect(synthetic.requests[5]!.toolChoice).toEqual({ type: 'none' })
    expect(result.text).toContain('Final answer')
    expect(result.coverage.modelRequests).toBe(6)
    expect(result.coverage.exhausted).toBe(true)
  })

  it('forces the reserved final request when a new physical page exceeds the read limit', async () => {
    const budget = new LiteratureTurnBudget()
    const manifest = literatureManifest([source])[0]!
    budget.registerSources([manifest])
    for (let pageIndex = 0; pageIndex < 12; pageIndex += 1) budget.markRead(manifest, { pageIndex, pageLabel: String(pageIndex + 1) }, false)
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'read_source', arguments: '{"source_id":"S1","page":13}' }] },
      { text: 'Only the pages already read can support this answer.' },
    ])
    const result = await run(synthetic.model, budget)
    expect(readAgentPDFPages).not.toHaveBeenCalled()
    expect(result.coverage.exhausted).toBe(true)
    expect(synthetic.requests).toHaveLength(2)
    expect(synthetic.requests[1]!.tools ?? []).toEqual([])
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({ ok: false, code: 'READ_PAGE_LIMIT' })
  })

  it('returns a stable PDF error code without exposing the original file path', async () => {
    vi.mocked(readAgentPDFPages).mockRejectedValueOnce(new AgentPDFError('PDF 已加密，无法读取。', 'PDF_ENCRYPTED'))
    const synthetic = sdk([
      { calls: [{ id: 'call-1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] },
      { text: '该页已加密，无法读取。' },
    ])
    await run(synthetic.model)
    const content = JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))
    expect(content).toMatchObject({ ok: false, code: 'PDF_ENCRYPTED', error: 'PDF 已加密，无法读取。' })
    expect(JSON.stringify(content)).not.toContain('C:\\')
  })

  it('does not execute a source tool after cancellation', async () => {
    const controller = new AbortController()
    const synthetic = sdk([{ calls: [{ id: 'call-1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }])
    controller.abort()
    await expect(runLiteratureAgent({
      host: {} as never, model: synthetic.model, sources: [], upload,
      messages: [{ id: 'user', role: 'user', text: 'Read it' }], evidenceEnabled: true,
      budget: new LiteratureTurnBudget(), signal: controller.signal, status: () => undefined,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(inspectAgentPDF).not.toHaveBeenCalled()
  })

  it('never reports page_count: 1 for a standalone selection and marks selection coverage instead of body text', async () => {
    const synthetic = sdk([
      { calls: [
        { id: 'inspect', name: 'inspect_source', arguments: '{"source_id":"S1"}' },
        { id: 'read', name: 'read_source', arguments: '{"source_id":"S1","page":1}' },
        { id: 'render', name: 'render_pdf_page', arguments: '{"source_id":"S1","page":1}' },
      ] },
      { text: 'Only the selected excerpt is linked [[evidence:s1b1]].' },
    ])
    const updates: LiteratureAgentUpdate[] = []
    let runningSeen = false
    const result = await runLiteratureAgent({
      host: {} as never, model: synthetic.model, sources: [selection],
      messages: [{ id: 'user', role: 'user', text: 'Explain this paper' }], evidenceEnabled: true,
      budget: new LiteratureTurnBudget(), signal: new AbortController().signal, status: () => undefined,
      onUpdate: update => {
        runningSeen ||= update.parts.some(part => part.id === 'inspect' && part.status === 'running')
        updates.push(update)
      },
    })
    const prompt = synthetic.requests[1]!.prompt
    const inspected = JSON.parse(resultContent(prompt, 0))
    expect(inspected).toMatchObject({ ok: true, type: 'selection', selection_only: true, full_pdf_available: false })
    expect(inspected).not.toHaveProperty('page_count')
    expect(JSON.parse(resultContent(prompt, 1))).toMatchObject({
      ok: true, selection_only: true, text: [{ page: 5, page_label: 'v', text: 'The selected evidence.' }],
    })
    expect(JSON.parse(resultContent(prompt, 2))).toMatchObject({ ok: false, code: 'UNSUPPORTED_SOURCE_TYPE' })
    expect(result.coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 4, pageLabel: 'v', status: 'selection' })])
    expect(result.coverage.notice).toContain('选文 5 (v)')
    expect(result.coverage.notice).not.toContain('正文 5 (v)')
    expect(result.parts.filter(part => part.type === 'tool').map(part => part.status)).toEqual(['complete', 'complete', 'error'])
    expect(runningSeen).toBe(true)
  })

  it('directs selection and item tool calls to the linked PDF source when present', async () => {
    const item: ChatSource = { ...source, id: 'zotero:1/ITEM1:item', kind: 'item', itemID: 1, itemKey: 'ITEM1', contentType: undefined, text: '摘要：Item abstract' }
    const pdf: ChatSource = { ...source, parentItem: { itemID: 1, libraryID: 1, itemKey: 'ITEM1', title: 'Synthetic paper title' } }
    vi.mocked(collectSourceForItem).mockResolvedValue(item)
    const synthetic = sdk([
      { calls: [
        { id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S3"}' },
        { id: 'c2', name: 'read_source', arguments: '{"source_id":"S1","page":1}' },
        { id: 'c3', name: 'render_pdf_page', arguments: '{"source_id":"S3","page":1}' },
      ] },
      { text: 'Checked sources.' },
    ])
    await run(synthetic.model, new LiteratureTurnBudget(), [item, pdf, selection], null)
    const prompt = synthetic.requests[1]!.prompt
    expect(JSON.parse(resultContent(prompt, 0))).toMatchObject({ selection_only: true, full_pdf_available: true, full_pdf_source_id: 'S2' })
    expect(JSON.parse(resultContent(prompt, 1))).toMatchObject({ ok: false, code: 'UNSUPPORTED_SOURCE_TYPE', error: expect.stringContaining('S2') })
    expect(JSON.parse(resultContent(prompt, 2))).toMatchObject({ ok: false, code: 'UNSUPPORTED_SOURCE_TYPE', error: expect.stringContaining('S2') })
  })

  it('reports budget exhaustion instead of no-text-layer when the first PDF block exceeds the budget', async () => {
    const pages = [{
      pageIndex: 0, pageLabel: '1', textAvailable: true,
      paragraphs: [{ text: 'Very long text '.repeat(40), rects: [] }],
    }]
    Object.defineProperty(pages, 'totalPages', { value: 9, enumerable: false })
    vi.mocked(readAgentPDFPages).mockResolvedValue(pages)
    const synthetic = sdk([
      { calls: [{ id: 'read-1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] },
      { text: 'Budget exhausted.' },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(5))
    expect(JSON.parse(resultContent(synthetic.requests[1]!.prompt, 0))).toMatchObject({ ok: true, page_count: 9, error: expect.stringContaining('预算') })
    expect(result.coverage.notice).toContain('未读正文 1-9')
  })

  it('keeps the intermediate preamble and streams the final answer', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 4, pageLabels: ['1', '2', '3', '4'], outline: [] })
    const updates: LiteratureAgentUpdate[] = []
    const synthetic = sdk([
      { text: ['Checking...'], calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] },
      { text: ['Final ', 'answer.'] },
    ])
    const result = await run(synthetic.model, new LiteratureTurnBudget(), [], upload, update => updates.push(update))
    expect(result.text).toBe('Checking...\n\nFinal answer.')
    expect(updates.some(update => update.text === 'Checking...')).toBe(true)
    expect(updates.some(update => update.text.startsWith('Checking...\n\nFinal'))).toBe(true)
    expect(updates.at(-1)?.text).toBe('Checking...\n\nFinal answer.')
  })
})
