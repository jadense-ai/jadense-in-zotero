/** 分层阅读契约：尾页召回、全文覆盖、输入预算与稳定中间请求。 */
import { describe, expect, it, vi } from 'vitest'
import { buildLongDocumentContext, documentChunks, documentTokenCost, type LongDocumentInput } from './long-document-context'
import type { ChatDocument } from '@/zotero/chat-documents'
import { ByokResponseError } from './byok-chat'

function fixture(count = 81, budget = 7000) {
  const source = { itemID: 2, libraryID: 7, itemKey: 'PDF2', title: 'Long paper', modificationTime: 1 }
  const document: ChatDocument = { source: { ...source, id: 'pdf', kind: 'file', citation: '', text: '' },
    state: { version: 1, id: crypto.randomUUID(), source, extractionVersion: 1, totalPages: count, pageIndexes: Array.from({ length: count }, (_, i) => i), complete: true, summaries: {} },
    pages: Array.from({ length: count }, (_, i) => ({ pageIndex: i, pageLabel: String(i + 1), lines: [], paragraphs: [{ id: `p${i}`, pageIndex: i, pageLabel: String(i + 1), rects: [], lineIDs: [], text: i === count - 1 ? 'TAIL_UNIQUE_FACT = 7391. Appendix conclusion.' : `page-${i + 1}: ` + 'Ordinary method and evidence. '.repeat(70) }] })) }
  const generate = vi.fn(async (prompt: string, _requestId: string, _conversationId: string) => {
    if (prompt.includes('只返回 JSON')) return '{"all":false,"ids":["evil-id"]}'
    return '概括 [来源 1，第 81 页]：方法与限制。'
  })
  const input: LongDocumentInput = { documents: [document], sourceNumbers: [1], question: `第 ${count} 页的 TAIL_UNIQUE_FACT 是多少？`, recent: '', budget,
    modelKey: 'synthetic-model', signal: new AbortController().signal, progress: vi.fn(), save: vi.fn(async () => {}), generate }
  return { document, input, generate }
}

describe('long PDF context', () => {
  it('sends full text when it fits and locates last-page facts within budget across 26 to 300 pages', async () => {
    const fit = fixture(26, 100000)
    const direct = await buildLongDocumentContext(fit.input)
    expect(direct.context).toContain('TAIL_UNIQUE_FACT = 7391'); expect(fit.generate).not.toHaveBeenCalled()
    for (const count of [26, 81, 300]) {
      const f = fixture(count), result = await buildLongDocumentContext(f.input)
      expect(result.context).toContain('TAIL_UNIQUE_FACT = 7391')
      expect(result.reading.sources[0].pages).toContainEqual({ pageIndex: count - 1, pageLabel: String(count) })
      expect(documentTokenCost(result.context)).toBeLessThanOrEqual(f.input.budget)
      expect(f.generate).not.toHaveBeenCalled()
    }
  })
  it('summarizes all chunks including appendix, packs headings and merges 300-page summaries within budget', async () => {
    const para = fixture(1), text = '科学 αβ test. '.repeat(9000)
    para.document.pages[0].paragraphs[0].text = text
    expect(documentChunks([para.document], [1], 1000).map(chunk => chunk.text.replace(/^\[第 .*?\]\n/u, '')).join('')).toBe(text)

    const headed = fixture(26)
    for (const page of headed.document.pages) page.paragraphs[0].heading = true
    expect(documentChunks([headed.document], [1], 7000, false).length).toBeLessThan(documentChunks([headed.document], [1], 7000).length)

    const f = fixture(300)
    f.input.mode = 'summarize'; f.input.question = '请全面总结这篇长文'
    f.generate.mockImplementation(async () => 'Method, evidence, and limitations. '.repeat(28))
    const result = await buildLongDocumentContext(f.input)
    const prompts = f.generate.mock.calls.map(row => row[0])
    expect(prompts.some(prompt => prompt.includes('TAIL_UNIQUE_FACT'))).toBe(true)
    expect(prompts.filter(prompt => prompt.includes('Method, evidence, and limitations.')).length).toBeGreaterThan(0)
    expect(documentTokenCost(result.context)).toBeLessThanOrEqual(f.input.budget)
  })
  it('contains generation failures, stops on cancellation, rotates IDs only after definite rejection, and survives cache rebuild', async () => {
    const uncertain = fixture(81); uncertain.input.mode = 'summarize'; uncertain.input.question = '请全面总结第 81 页的 TAIL_UNIQUE_FACT'
    uncertain.generate.mockRejectedValueOnce(new Error('network uncertain'))
    expect((await buildLongDocumentContext(uncertain.input)).context).toContain('7391')
    const firstID = uncertain.generate.mock.calls[0][1]
    await buildLongDocumentContext(uncertain.input)
    expect(uncertain.generate.mock.calls[1][1]).toBe(firstID)

    const cancelled = fixture(81), controller = new AbortController()
    cancelled.input.mode = 'summarize'; cancelled.input.signal = controller.signal
    cancelled.generate.mockImplementationOnce(async () => 'first').mockImplementationOnce(async () => { controller.abort(); return 'late' })
    await expect(buildLongDocumentContext(cancelled.input)).rejects.toMatchObject({ name: 'AbortError' })
    expect(Object.values(cancelled.document.state.summaries).filter(row => row.text)).toHaveLength(1)

    const rejected = fixture(26); rejected.input.mode = 'summarize'
    rejected.generate.mockRejectedValueOnce(new ByokResponseError(429, 'rate limited'))
    await buildLongDocumentContext(rejected.input)
    const rejectedID = rejected.generate.mock.calls[0][1]
    await buildLongDocumentContext(rejected.input)
    expect(rejected.generate.mock.calls[1][1]).not.toBe(rejectedID)

    const rebuilt = fixture(26); rebuilt.input.mode = 'summarize'
    await buildLongDocumentContext(rebuilt.input)
    const [, reqId, convId] = rebuilt.generate.mock.calls[0]
    rebuilt.document.state.summaries = {}; rebuilt.document.state.id = crypto.randomUUID(); rebuilt.generate.mockClear()
    await buildLongDocumentContext(rebuilt.input)
    expect(rebuilt.generate.mock.calls[0].slice(1)).toEqual([reqId, convId])
  })
  it('uses indexed evidence markers and enforces exact serialized budgets across updates', async () => {
    const traced = fixture(26, 2500); traced.generate.mockResolvedValue('Summary of the supplied material.')
    const summarized = await buildLongDocumentContext({ ...traced.input, mode: 'summarize', evidenceEnabled: true })
    expect(summarized.context).toContain('[[evidence:段落id]]')
    expect(summarized.context).not.toContain('[来源 N，第 P 页]')

    const f = fixture(81, 8000); f.input.evidenceEnabled = true
    for (const page of f.document.pages) page.paragraphs[0].text += '\n"Quoted evidence" \\ 科学 😀 \0 \ud800'
    const first = await buildLongDocumentContext(f.input)
    const exactBudget = documentTokenCost(first.context)
    expect((await buildLongDocumentContext({ ...f.input, budget: exactBudget })).context).toBe(first.context)
    const smaller = await buildLongDocumentContext({ ...f.input, budget: exactBudget - 1 })
    expect(documentTokenCost(smaller.context)).toBeLessThanOrEqual(exactBudget - 1)
    f.document.pages[80].paragraphs[0].text = 'TAIL_UNIQUE_FACT = 8402. Updated evidence.'
    const updated = await buildLongDocumentContext(f.input)
    expect(updated.context).toContain('8402'); expect(updated.context).not.toContain('7391')
  })
})
