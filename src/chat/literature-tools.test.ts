import { describe, expect, it } from 'vitest'
import type { ChatSource } from './research-context'
import {
  LiteratureTurnBudget,
  LITERATURE_MAX_EVIDENCE_TOKENS,
  buildLiteratureAgentPrompt,
  formatToolStatus,
  formatToolTraceLabel,
  literatureManifest,
  parseLiteratureToolCall,
  parseLiteratureCursor,
} from './literature-tools'

const sources: ChatSource[] = [{
  id: 'zotero:1/PAPER:item',
  kind: 'item',
  itemID: 1,
  libraryID: 1,
  itemKey: 'PAPER',
  title: 'Paper title',
  citation: 'Author. Paper.',
  text: 'SECRET ABSTRACT',
}, {
  id: 'zotero:1/PDF:quote',
  kind: 'quote',
  itemID: 2,
  libraryID: 1,
  itemKey: 'PDF',
  title: 'PDF title',
  citation: 'Author. Paper.',
  text: 'SECRET SELECTION',
  pageIndex: 4,
  pageLabel: 'v',
}]

describe('literature tool contract', () => {
  it('sends only opaque source IDs, titles, types and known page hints', () => {
    const manifest = literatureManifest(sources)
    expect(manifest).toEqual([
      { source_id: 'S1', title: 'Paper title', type: 'Zotero item' },
      { source_id: 'S2', title: 'PDF title', type: 'selection', current_page: 5, current_page_label: 'v' },
    ])
    const prompt = buildLiteratureAgentPrompt(manifest)
    expect(prompt).toContain('S1')
    expect(prompt).not.toContain('SECRET')
  })

  it('recognizes a legacy cached PDF source by its saved document metadata', () => {
    expect(literatureManifest([{
      ...sources[0]!,
      id: 'zotero:1/PDF:file',
      kind: 'file',
      itemID: 2,
      itemKey: 'PDF',
      title: 'Legacy PDF',
      contentType: undefined,
      pageCount: 100,
      document: { id: '11111111-1111-4111-8111-111111111111', version: 1, totalPages: 100, readablePages: 100, complete: true },
    }])[0]).toMatchObject({ type: 'PDF', page_count: 100 })
  })

  it('validates source IDs, pages and cursors before tool execution', () => {
    const visible = new Set(['S1'])
    expect(parseLiteratureToolCall('read_source', '{"source_id":"S2","page":1}', visible)).toMatchObject({ ok: false })
    expect(parseLiteratureToolCall('read_source', '{"source_id":"S1","page":1,"end_page":3}', visible)).toMatchObject({ ok: false })
    expect(parseLiteratureToolCall('render_pdf_page', { source_id: 'S1', page: 0 }, visible)).toMatchObject({ ok: false })
    expect(parseLiteratureToolCall('read_source', { source_id: 'S1', page: 1, path: 'C:\\private.pdf' }, visible)).toMatchObject({
      ok: false, error: 'Tool arguments contain unsupported fields.',
    })
    expect(parseLiteratureToolCall('read_source', { source_id: 'S1', page: 1, cursor: 'S1:1:2' }, visible)).toMatchObject({
      ok: false, error: 'cursor cannot be combined with page or end_page.',
    })
    expect(parseLiteratureToolCall('read_source', { source_id: 'S1', cursor: 'S1:12:4' }, visible)).toMatchObject({
      ok: true, args: { cursor: 'S1:12:4' },
    })
    expect(parseLiteratureCursor('S1:12:4')).toEqual({ sourceId: 'S1', pageNumber: 12, blockIndex: 4 })
  })

  it('counts repeated evidence, pages, searches and page images separately', () => {
    const budget = new LiteratureTurnBudget(10)
    expect(budget.spendEvidence('x'.repeat(40))).toBe(true)
    expect(budget.spendEvidence('x'.repeat(40))).toBe(false)
    expect(budget.exhausted).toBe(true)

    const pages = new LiteratureTurnBudget()
    const source = literatureManifest(sources)[0]!
    expect(pages.canReadPages(source, Array.from({ length: 12 }, (_, index) => index))).toBe(true)
    for (let index = 0; index < 12; index += 1) pages.markRead(source, { pageIndex: index, pageLabel: String(index + 1) }, false)
    expect(pages.canReadPages(source, [12])).toBe(false)
    expect(pages.markSearched(source, { pageIndex: 1, pageLabel: '2' })).toBe(true)
    expect(pages.markSearched(source, { pageIndex: 1, pageLabel: '2' })).toBe(false)
    expect(pages.canRender(source, 0)).toBe(true)
    pages.markImage(source, { pageIndex: 0, pageLabel: '1' })
    pages.markImage(source, { pageIndex: 1, pageLabel: '2' })
    expect(pages.canRender(source, 2)).toBe(false)
    expect(pages.coverage().readPages).toHaveLength(12)
    expect(pages.coverage().imagePages).toHaveLength(2)
  })

  it('reclaims space between batches without resetting cumulative costs or poisoning smaller reads', () => {
    const budget = new LiteratureTurnBudget(8000)
    const full = 'x'.repeat(8000 * 4)
    expect(budget.spendEvidence(full + 'x')).toBe(false)
    expect(budget.canContinueTools()).toBe(true)
    expect(budget.spendEvidence(full)).toBe(true)
    for (let i = 0; i < 3; i++) {
      budget.beginBatch()
      const available = budget.remainingEvidenceTokens
      expect(available).toBeGreaterThan(0)
      expect(available).toBeLessThan(8000)
      expect(budget.spendEvidence('x'.repeat(available * 4))).toBe(true)
    }
    budget.beginBatch()
    expect(budget.evidenceTokens).toBe(LITERATURE_MAX_EVIDENCE_TOKENS)
    expect(budget.remainingEvidenceTokens).toBe(0)
    expect(budget.canContinueTools()).toBe(false)
  })

  it('keeps printed page labels and reports unread physical pages without double-counting search', () => {
    const budget = new LiteratureTurnBudget()
    const pdf = {
      source_id: 'S1',
      title: 'Synthetic PDF',
      type: 'PDF' as const,
      page_count: 5,
    }
    budget.registerSources([pdf])
    budget.markImage(pdf, { pageIndex: 0, pageLabel: 'i' })
    budget.markRead(pdf, { pageIndex: 1, pageLabel: 'ii' }, true)
    budget.markSearched(pdf, { pageIndex: 2, pageLabel: 'iii' })
    budget.markSearched(pdf, { pageIndex: 1, pageLabel: 'ii' })
    const coverage = budget.coverage()
    expect(coverage.imagePages).toEqual([expect.objectContaining({ pageIndex: 0, pageLabel: 'i' })])
    expect(coverage.readPages).toEqual([expect.objectContaining({ pageIndex: 1, pageLabel: 'ii', status: 'partial' })])
    expect(coverage.searchedPages).toEqual([
      expect.objectContaining({ pageIndex: 1, pageLabel: 'ii' }),
      expect.objectContaining({ pageIndex: 2, pageLabel: 'iii' }),
    ])
    expect(coverage.notice).toContain('3 (iii)')
    expect(coverage.notice).toContain('4-5')
  })

  it('links selections and Zotero items to a matching PDF in the manifest and guides tools accurately', () => {
    const pdf: ChatSource = {
      id: 'zotero:1/PDF:file',
      kind: 'file',
      itemID: 2,
      libraryID: 1,
      itemKey: 'PDF',
      title: 'Full Text PDF',
      citation: 'Author. Paper.',
      text: '',
      contentType: 'application/pdf',
      parentItem: { itemID: 1, libraryID: 1, itemKey: 'PAPER', title: 'Paper title' },
    }
    const manifest = literatureManifest([sources[0]!, pdf, sources[1]!])
    expect(manifest).toEqual([
      { source_id: 'S1', title: 'Paper title', type: 'Zotero item', pdf_source_id: 'S2' },
      { source_id: 'S2', title: 'Paper title', type: 'PDF' },
      { source_id: 'S3', title: 'PDF title', type: 'selection', current_page: 5, current_page_label: 'v', pdf_source_id: 'S2' },
    ])
    const prompt = buildLiteratureAgentPrompt(manifest)
    expect(prompt).toContain('render_pdf_page')
  })

  it('reports quoted selections separately from full-page text and skips sources with empty coverage', () => {
    const budget = new LiteratureTurnBudget()
    const item = { source_id: 'S1', title: 'Paper title', type: 'Zotero item' as const }
    const selection = { source_id: 'S2', title: 'Paper title', type: 'selection' as const, current_page: 1, current_page_label: '8785' }
    budget.registerSources([item, selection])
    budget.markSelectionRead(selection, { pageIndex: 0, pageLabel: '8785' })
    const coverage = budget.coverage()
    expect(coverage.readPages).toEqual([expect.objectContaining({ sourceId: 'S2', pageIndex: 0, pageLabel: '8785', status: 'selection' })])
  })

  it('does not leak opaque cursors in formatted tool status and includes query text', () => {
    expect(formatToolStatus('read_source', 'Paper', { cursor: 'S1:5:3' })).not.toContain('S1:5:3')
    expect(formatToolTraceLabel('search_source', 'Paper', { query: 'ND-FCS' })).toContain('ND-FCS')
  })
})
