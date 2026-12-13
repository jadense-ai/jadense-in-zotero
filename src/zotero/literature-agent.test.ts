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
    constructor(message: string, readonly code: string) { super(message); this.name = 'AgentPDFError' }
  },
  inspectAgentPDF: vi.fn(),
  readAgentPDFPages: vi.fn(),
  renderAgentPDFPage: vi.fn(),
  searchAgentPDF: vi.fn(),
}))
vi.mock('./research-context', () => ({ collectSourceForItem: vi.fn() }))

const source: ChatSource = { id: 'zotero:1/FILE1:file', kind: 'file', itemID: 2, libraryID: 1, itemKey: 'FILE1', title: 'Synthetic paper', citation: 'Synthetic author. Synthetic paper.', text: '', contentType: 'application/pdf', modificationTime: 10 }
const selection: ChatSource = { id: 'zotero:1/FILE1:quote:abc', kind: 'quote', itemID: 2, libraryID: 1, itemKey: 'FILE1', title: 'Full Text PDF', citation: 'Synthetic author. Synthetic paper.', text: 'The selected evidence.', pageIndex: 4, pageLabel: 'v', parentItem: { itemID: 1, libraryID: 1, itemKey: 'ITEM1', title: 'Synthetic paper title' } }
const upload: LiteratureUploadSource = { id: '11111111-1111-4111-8111-111111111111', name: 'Uploaded.pdf', mimeType: 'application/pdf', text: '', bytes: new Uint8Array([1, 2, 3]) }

type SyntheticStep = { text?: string | string[]; calls?: Array<{ id: string; name: string; arguments: string }> }
function sdk(steps: SyntheticStep[]) {
  const requests: LanguageModelV4CallOptions[] = []
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } }
  const model = new MockLanguageModelV4({
    provider: 'synthetic', modelId: 'synthetic-model',
    doStream: async options => {
      requests.push(options)
      const step = steps.shift()
      if (!step) throw new Error('No synthetic step')
      const chunks: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings: [] }]
      if (step.text) {
        const id = `answer-${requests.length}`
        chunks.push({ type: 'text-start', id })
        ;(Array.isArray(step.text) ? step.text : [step.text]).forEach(delta => chunks.push({ type: 'text-delta', id, delta }))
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
  return { model: { model, protocol: 'openai-chat-completions', routeLabel: 'synthetic', provider: 'byok', secret: () => 'fixture-secret' } as ChatSdkModel, requests }
}

const toolResults = (prompt: LanguageModelV4Prompt) => prompt.flatMap(m => m.role === 'tool' ? m.content : []).filter(p => p.type === 'tool-result')
function resultContent(prompt: LanguageModelV4Prompt, index: number) {
  const output = toolResults(prompt)[index]!.output
  if (output.type === 'text') return output.value
  if (output.type === 'content') return output.value.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n')
  return JSON.stringify(output.value)
}
const run = (model: ChatSdkModel, budget = new LiteratureTurnBudget(24_000), sources: readonly ChatSource[] = [], uploaded: LiteratureUploadSource | null = upload, onUpdate?: (u: LiteratureAgentUpdate) => void) =>
  runLiteratureAgent({ host: {} as never, model, sources, ...(uploaded ? { upload: uploaded } : {}), messages: [{ id: 'user', role: 'user', text: 'What does the paper say?' }], evidenceEnabled: true, budget, signal: new AbortController().signal, status: () => undefined, onUpdate })

describe('literature agent', () => {
  beforeEach(() => vi.resetAllMocks())

  it('builds manifest-only prompts, answers greetings in one step, and streams preamble + final answer', async () => {
    const msgs = literatureAgentMessages([{ id: 'user', role: 'user', text: '你好' }], '你好', literatureAgentSources([source, selection], upload).manifests, true)
    expect(msgs[0]!.text).toContain('Synthetic paper'); expect(msgs[0]!.text).toContain('Uploaded.pdf'); expect(msgs[0]!.text).not.toContain('page body')

    const direct = sdk([{ text: '你好！有什么可以帮你？' }])
    const directRes = await run(direct.model)
    expect(direct.requests).toHaveLength(1); expect(directRes.coverage).toMatchObject({ modelRequests: 1, readPages: [], imagePages: [] })

    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 4, pageLabels: ['1', '2', '3', '4'], outline: [] })
    const updates: LiteratureAgentUpdate[] = []
    const streamed = sdk([{ text: ['Checking...'], calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }, { text: ['Final ', 'answer.'] }])
    const streamRes = await run(streamed.model, new LiteratureTurnBudget(), [], upload, u => updates.push(u))
    expect(streamRes.text).toBe('Checking...\n\nFinal answer.')
    expect(updates.some(u => u.text === 'Checking...')).toBe(true)
  })

  it('executes inspect/read/search tools with evidence IDs, coverage labels, and invisible/encrypted guards', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 100, pageLabels: Array.from({ length: 100 }, (_, i) => String(i + 1)), outline: [{ title: 'Results', pageIndex: 11, items: [] }] })
    vi.mocked(readAgentPDFPages).mockResolvedValue([
      { pageIndex: 10, pageLabel: '11', textAvailable: true, paragraphs: [{ text: 'Page eleven.', rects: [] }] },
      { pageIndex: 11, pageLabel: '12', textAvailable: true, paragraphs: [{ text: 'Table 2 improvement.', rects: [[1, 2, 3, 4]] }] },
    ])
    vi.mocked(searchAgentPDF).mockResolvedValue({ hits: [], scannedPages: [1, 2], scannedPageLabels: ['i', 'ii'], textUnavailablePages: [], totalScanned: 2, totalPages: 2, textUnavailableTotal: 0 })
    const s1 = sdk([
      { calls: [
        { id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' },
        { id: 'c2', name: 'read_source', arguments: '{"source_id":"S1","page":11,"end_page":12}' },
        { id: 'c3', name: 'search_source', arguments: '{"source_id":"S1","query":"table"}' },
        { id: 'c4', name: 'read_source', arguments: '{"source_id":"S9","page":1}' },
      ] },
      { text: 'Table 2 [[evidence:s1b2]].' },
    ])
    const res = await run(s1.model)
    expect(res.evidence.entries).toContainEqual(expect.objectContaining({ id: 's1b2', pageIndex: 11, pageLabel: '12', uploadId: upload.id }))
    expect(res.coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 10, status: 'complete' }), expect.objectContaining({ pageIndex: 11, status: 'complete' })])
    expect(res.coverage.searchedPages.map(p => p.pageLabel)).toEqual(['i', 'ii'])
    expect(JSON.parse(resultContent(s1.requests[1]!.prompt, 3))).toMatchObject({ ok: false })

    vi.mocked(readAgentPDFPages).mockRejectedValueOnce(new AgentPDFError('PDF 已加密，无法读取。', 'PDF_ENCRYPTED'))
    const s2 = sdk([{ calls: [{ id: 'c1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] }, { text: '加密。' }])
    await run(s2.model)
    const errContent = JSON.parse(resultContent(s2.requests[1]!.prompt, 0))
    expect(errContent).toMatchObject({ ok: false, code: 'PDF_ENCRYPTED' }); expect(JSON.stringify(errContent)).not.toContain('C:\\')
  })

  it('caps rendered page images at two and aborts cancelled runs before calling tools', async () => {
    vi.mocked(renderAgentPDFPage).mockImplementation(async (_h, _t, page) => ({ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png', pageLabel: String(page) }))
    const s1 = sdk([{ calls: [1, 2, 3].map(page => ({ id: `call-${page}`, name: 'render_pdf_page', arguments: JSON.stringify({ source_id: 'S1', page }) })) }, { text: 'Two images.' }])
    const res = await run(s1.model)
    expect(renderAgentPDFPage).toHaveBeenCalledTimes(2)
    expect(res.evidence.entries.map(e => e.kind)).toEqual(['image', 'image'])
    const available = s1.requests[1]!.tools?.map(tool => tool.name)
    expect(available).toContain('read_source')
    expect(available).not.toContain('render_pdf_page')
    expect(JSON.parse(resultContent(s1.requests[1]!.prompt, 2))).toMatchObject({ ok: false, code: 'IMAGE_LIMIT' })

    const controller = new AbortController(); controller.abort()
    await expect(runLiteratureAgent({ host: {} as never, model: sdk([{ calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }]).model, sources: [], upload, messages: [{ id: 'u', role: 'user', text: 'Read' }], evidenceEnabled: true, budget: new LiteratureTurnBudget(), signal: controller.signal, status: () => undefined })).rejects.toMatchObject({ name: 'AbortError' })
    expect(inspectAgentPDF).not.toHaveBeenCalled()
  })

  it('keeps reading after a search or image limit and reuses the same cited passage within a turn', async () => {
    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 400, pageLabels: [],
      outline: Array.from({ length: 400 }, (_, pageIndex) => ({ pageIndex, title: '研究方法'.repeat(50), items: [] })) })
    const scannedPages = Array.from({ length: 256 }, (_, i) => i + 1)
    vi.mocked(searchAgentPDF).mockResolvedValue({
      scannedPages, scannedPageLabels: scannedPages.map(String), textUnavailablePages: [], textUnavailableTotal: 0,
      totalScanned: 256, totalPages: 400, hits: [{ pageIndex: 80, pageLabel: '81', text: 'Table 4', rects: [] }],
    })
    vi.mocked(renderAgentPDFPage).mockImplementation(async (_host, _target, page) =>
      ({ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png', pageLabel: String(page) }))
    vi.mocked(readAgentPDFPages).mockResolvedValue([{ pageIndex: 80, pageLabel: '81', textAvailable: true,
      paragraphs: [{ text: 'Table 4 reports improvement of 15%.', rects: [[1, 2, 3, 4]] }] }])
    const generated = sdk([{ calls: [
      { id: 'outline', name: 'inspect_source', arguments: '{"source_id":"S1"}' },
      { id: 'first', name: 'search_source', arguments: '{"source_id":"S1","query":"Table 4"}' },
      { id: 'second', name: 'search_source', arguments: '{"source_id":"S1","query":"Appendix"}' },
      ...[2, 3, 4].map(page => ({ id: 'image' + page, name: 'render_pdf_page', arguments: JSON.stringify({ source_id: 'S1', page }) })),
      ...['read', 'again'].map(id => ({ id, name: 'read_source', arguments: '{"source_id":"S1","page":81}' })),
    ] }, { text: '15% [[evidence:s1b3]]' }])
    const result = await run(generated.model)
    const prompt = generated.requests[1].prompt
    expect(JSON.parse(resultContent(prompt, 0))).toMatchObject({ page_count: 400, truncated: true })
    expect(JSON.parse(resultContent(prompt, 2))).toMatchObject({ code: 'SEARCH_PAGE_LIMIT' })
    expect(JSON.parse(resultContent(prompt, 5))).toMatchObject({ code: 'IMAGE_LIMIT' })
    expect(JSON.parse(resultContent(prompt, 6)).text[0].text).toContain('15%')
    expect(JSON.parse(resultContent(prompt, 7))).toMatchObject({ reused: true, evidence_ids: ['s1b3'] })
    expect(readAgentPDFPages).toHaveBeenCalledOnce()
    expect(result.evidence.entries.at(-1)).toMatchObject({ id: 's1b3', pageIndex: 80, rects: [[1, 2, 3, 4]] })
    expect(result.coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 80, status: 'complete' })])
    expect(result.coverage.searchedPages).toHaveLength(256)
    expect(result.coverage.imagePages).toHaveLength(2)
  })

  it('marks coverage complete only after all distinct blocks are delivered for a page', async () => {
    vi.mocked(readAgentPDFPages).mockResolvedValue([{ pageIndex: 0, pageLabel: 'i', textAvailable: true,
      paragraphs: ['Methods', 'Control group', 'Findings'].map(text => ({ text, rects: [] })) }])
    const last = { id: 'last', name: 'read_source', arguments: '{"source_id":"S1","cursor":"S1:1:2"}' }
    const partial = await run(sdk([{ calls: [last] }, { text: 'Findings only.' }]).model)
    expect(partial.coverage.readPages[0].status).toBe('partial')
    const generated = sdk([{ calls: [last] }, { calls: [{ id: 'rest', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] }, { text: 'All.' }])
    const complete = await run(generated.model)
    expect(complete.coverage.readPages[0].status).toBe('complete')
    expect(complete.evidence.entries.map(row => row.quote)).toEqual(['Findings', 'Methods', 'Control group'])
  })

  it('handles item abstracts, deleted items, text files, and legacy page-marked PDF uploads', async () => {
    const item: ChatSource = { ...source, id: 'zotero:1/PAPER:item', kind: 'item', itemID: 1, itemKey: 'PAPER', contentType: undefined, text: 'Saved abstract' }
    vi.mocked(collectSourceForItem).mockResolvedValueOnce({ ...item, text: '摘要：Synthetic abstract' }).mockResolvedValueOnce(null)
    const sItem = sdk([{ calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }, { text: 'Abstract [[evidence:s1b1]].' }])
    const rItem = await run(sItem.model, new LiteratureTurnBudget(), [item])
    expect(rItem.evidence.entries[0]).toMatchObject({ id: 's1b1', kind: 'metadata', navigation: 'item' })
    const sDel = sdk([{ calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }, { text: 'Deleted.' }])
    await run(sDel.model, new LiteratureTurnBudget(), [item])
    expect(resultContent(sDel.requests[1]!.prompt, 0)).not.toContain('Saved abstract')

    const textSrc = { ...source, contentType: 'text/plain', text: 'SECRET BODY' }
    const sTxt = sdk([{ calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S1"}' }] }, { text: 'OK' }])
    await run(sTxt.model, new LiteratureTurnBudget(), [textSrc])
    expect(resultContent(sTxt.requests[1]!.prompt, 0)).not.toContain('SECRET BODY')

    const legacy = { ...upload, text: '[第 1 页]\nFirst page.\n\n[Page 2 ]\nSecond page.', bytes: undefined }
    const sLeg = sdk([{ calls: [{ id: 'i', name: 'inspect_source', arguments: '{"source_id":"S1"}' }, { id: 'r', name: 'read_source', arguments: '{"source_id":"S1","page":2}' }, { id: 'img', name: 'render_pdf_page', arguments: '{"source_id":"S1","page":1}' }] }, { text: 'Second [[evidence:s1b1]]' }])
    const rLeg = await run(sLeg.model, new LiteratureTurnBudget(), [], legacy)
    expect(JSON.parse(resultContent(sLeg.requests[1]!.prompt, 0))).toMatchObject({ ok: true, page_image_available: false })
    expect(JSON.parse(resultContent(sLeg.requests[1]!.prompt, 2))).toMatchObject({ ok: false })
    expect(rLeg.evidence.entries[0]).toMatchObject({ pageIndex: 1, pageLabel: '2' })
  })

  it('tracks standalone selection coverage and redirects item/selection calls to linked PDFs when present', async () => {
    let runningSeen = false
    const s1 = sdk([{ calls: [{ id: 'inspect', name: 'inspect_source', arguments: '{"source_id":"S1"}' }, { id: 'read', name: 'read_source', arguments: '{"source_id":"S1","page":5}' }, { id: 'render', name: 'render_pdf_page', arguments: '{"source_id":"S1","page":1}' }] }, { text: 'Excerpt [[evidence:s1b1]].' }])
    const r1 = await run(s1.model, new LiteratureTurnBudget(), [selection], null, u => { runningSeen ||= u.parts.some(p => p.id === 'inspect' && p.status === 'running') })
    const inspected = JSON.parse(resultContent(s1.requests[1]!.prompt, 0))
    expect(inspected).toMatchObject({ ok: true, type: 'selection', selection_only: true, full_pdf_available: false })
    expect(inspected).not.toHaveProperty('page_count')
    expect(r1.coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 4, pageLabel: 'v', status: 'selection' })])
    expect(runningSeen).toBe(true)

    const item: ChatSource = { ...source, id: 'zotero:1/ITEM1:item', kind: 'item', itemID: 1, itemKey: 'ITEM1', contentType: undefined, text: '摘要：Item abstract' }
    const pdf: ChatSource = { ...source, parentItem: { itemID: 1, libraryID: 1, itemKey: 'ITEM1', title: 'Synthetic paper title' } }
    vi.mocked(collectSourceForItem).mockResolvedValue(item)
    const s2 = sdk([{ calls: [{ id: 'c1', name: 'inspect_source', arguments: '{"source_id":"S3"}' }, { id: 'c2', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }, { id: 'c3', name: 'render_pdf_page', arguments: '{"source_id":"S3","page":1}' }] }, { text: 'Done.' }])
    await run(s2.model, new LiteratureTurnBudget(), [item, pdf, selection], null)
    expect(JSON.parse(resultContent(s2.requests[1]!.prompt, 0))).toMatchObject({ full_pdf_available: true, full_pdf_source_id: 'S2' })
    expect(JSON.parse(resultContent(s2.requests[1]!.prompt, 1))).toMatchObject({ ok: false, code: 'UNSUPPORTED_SOURCE_TYPE', error: expect.stringContaining('S2') })
  })

  it('enforces page, tool-call, step, and token budgets while keeping delivered evidence and reserving final answer', async () => {
    const pages13 = Array.from({ length: 13 }, (_, i) => `[Page ${i + 1}]\nEvidence ${i + 1}.`).join('\n\n')
    const sPage = sdk([{ calls: Array.from({ length: 7 }, (_, i) => ({ id: `r-${i}`, name: 'read_source', arguments: JSON.stringify({ source_id: 'S1', page: i * 2 + 1, ...(i < 6 ? { end_page: i * 2 + 2 } : {}) }) })) }, { text: '12 pages.' }])
    const rPage = await run(sPage.model, new LiteratureTurnBudget(), [], { ...upload, text: pages13, bytes: undefined })
    expect(JSON.parse(resultContent(sPage.requests[1]!.prompt, 6))).toMatchObject({ ok: false, code: 'READ_PAGE_LIMIT' })
    expect(rPage.coverage.readPages).toHaveLength(12)

    const preBudget = new LiteratureTurnBudget(), manifest = literatureManifest([source])[0]!
    preBudget.registerSources([manifest])
    for (let i = 0; i < 12; i++) preBudget.markRead(manifest, { pageIndex: i, pageLabel: String(i + 1) }, false)
    const sPre = sdk([{ calls: [{ id: 'c1', name: 'read_source', arguments: '{"source_id":"S1","page":13}' }] }, { text: 'Limit.' }])
    await run(sPre.model, preBudget)
    expect(sPre.requests[1]!.tools?.map(tool => tool.name)).not.toContain('read_source')
    expect(sPre.requests[1]!.tools?.map(tool => tool.name)).toContain('render_pdf_page')

    const sCap = sdk([{ calls: Array.from({ length: 9 }, (_, i) => ({ id: `i-${i}`, name: 'inspect_source', arguments: '{"source_id":"S1"}' })) }, { text: '8 calls.' }])
    await run(sCap.model, new LiteratureTurnBudget(), [], { ...upload, text: 'Text.', bytes: undefined })
    expect(JSON.parse(resultContent(sCap.requests[1]!.prompt, 8))).toMatchObject({ ok: false, code: 'TOOL_CALL_LIMIT' })

    vi.mocked(inspectAgentPDF).mockResolvedValue({ pageCount: 10, pageLabels: [], outline: [] })
    const sStep = sdk(Array.from({ length: 5 }, (_, i) => ({ calls: [{ id: `s-${i}`, name: 'inspect_source', arguments: '{"source_id":"S1"}' }] })).concat([{ text: 'Final.' }]))
    const rStep = await run(sStep.model)
    expect(sStep.requests).toHaveLength(6); expect(sStep.requests[5]!.toolChoice).toEqual({ type: 'none' }); expect(rStep.coverage.exhausted).toBe(true)

    const payload = JSON.stringify({ ok: true, source_id: 'S1', pages: [{ page: 1, page_label: '1', text_available: true }],
      text: [{ page: 1, page_label: '1', text: 'First block.', evidence_id: 's1b1' }], next_cursor: 'S1:1:1' })
    vi.mocked(readAgentPDFPages).mockResolvedValueOnce([{ pageIndex: 0, pageLabel: '1', textAvailable: true, paragraphs: [{ text: 'First block.', rects: [] }, { text: 'Second. '.repeat(80), rects: [] }] }])
    const rPartial = await run(sdk([{ calls: [{ id: 'c1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] }, { text: 'First.' }]).model, new LiteratureTurnBudget(textTokenCost(payload)))
    expect(rPartial.evidence.entries.map(e => e.id)).toEqual(['s1b1'])
    expect(rPartial.coverage.evidenceTokens).toBe(textTokenCost(payload))

    const tinyPages = [{ pageIndex: 0, pageLabel: '1', textAvailable: true, paragraphs: [{ text: 'Very long text '.repeat(40), rects: [] }] }]
    Object.defineProperty(tinyPages, 'totalPages', { value: 9, enumerable: false })
    vi.mocked(readAgentPDFPages).mockResolvedValueOnce(tinyPages)
    const sTiny = sdk([{ calls: [{ id: 'c1', name: 'read_source', arguments: '{"source_id":"S1","page":1}' }] }, { text: 'Exhausted.' }])
    const rTiny = await run(sTiny.model, new LiteratureTurnBudget(5))
    expect(JSON.parse(resultContent(sTiny.requests[1]!.prompt, 0))).toMatchObject({ ok: true, page_count: 9, error: expect.any(String) })
    expect(rTiny.coverage.readPages).toEqual([])
  })
})
