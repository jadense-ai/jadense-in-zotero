import { describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from './runtime'
import { readAgentPDFPages, readerAgentPDFPageHint, searchAgentPDF, type AgentPDFTarget } from './agent-pdf'

const target: AgentPDFTarget = {
  kind: 'zotero',
  itemID: 2,
  libraryID: 1,
  itemKey: 'FILE1',
  title: 'Synthetic PDF',
  modificationTime: 10,
}

function fixture() {
  const getPage = vi.fn(() => { throw new Error('PDF.js page API should not be used for live Reader data') })
  const pdf = {
    numPages: 3,
    getPage,
    getPageLabels: async () => ['i', 'ii', 'iii'],
  }
  const frame = {
    document: {} as Document,
    PDFViewerApplication: {
      pdfDocument: pdf,
      pdfViewer: { currentPageNumber: 2 },
    },
  }
  const view = {
    _ensureBasicPageData: vi.fn(async () => undefined),
    _pdfPages: {
      0: { chars: [{ c: 'Reader page body', paragraphBreakAfter: true }] },
      1: { chars: [{ c: 'Current reader page', paragraphBreakAfter: true }] },
      2: { chars: [] },
    },
    _iframeWindow: frame,
  }
  const reader = {
    itemID: 2,
    _internalReader: {
      _primaryView: view,
      _secondaryView: undefined as Record<string, unknown> | undefined,
      _lastViewPrimary: true as boolean | undefined,
    },
  }
  const item = {
    id: 2,
    key: 'FILE1',
    libraryID: 1,
    deleted: false,
    isPDFAttachment: () => true,
    attachmentModificationTime: 10,
  }
  const host = {
    Items: { get: () => item },
    Reader: { _readers: [reader] },
  } as unknown as ZoteroLike
  return { host, getPage, view, item, reader }
}

describe('on-demand Reader PDF bridge', () => {
  it('reuses live Reader page data instead of extracting through the PDF.js page API', async () => {
    const { host, getPage, view } = fixture()
    const pages = await readAgentPDFPages(host, target, [1], new AbortController().signal)
    expect(getPage).not.toHaveBeenCalled()
    expect(view._ensureBasicPageData).toHaveBeenCalledWith(0)
    expect(pages).toEqual([{
      pageIndex: 0,
      pageLabel: 'i',
      paragraphs: [{ text: 'Reader page body', rects: [] }],
      textAvailable: true,
    }])
  })

  it('returns the current Reader page and its printed label without opening a background copy', async () => {
    const { host } = fixture()
    await expect(readerAgentPDFPageHint(host, target, new AbortController().signal)).resolves.toEqual({
      pageIndex: 1,
      pageLabel: 'ii',
      pageCount: 3,
    })
  })

  it('keeps ordinary coordinates but requires every non-whitespace glyph for line evidence', async () => {
    const { host, view } = fixture()
    Object.assign(view._pdfPages[0], { chars: [
      { c: 'Reduction', rect: [20, 700, 72, 710], spaceAfter: true },
      { c: '35%', rect: [72, 700, 72, 710], paragraphBreakAfter: true },
      { c: ' ', spaceAfter: true },
      { c: 'Control', rect: [20, 680, 65, 690], paragraphBreakAfter: true },
      { c: 'Missing', spaceAfter: true },
      { c: 'baseline', rect: [60, 660, 95, 670], paragraphBreakAfter: true },
    ] })
    const signal = new AbortController().signal
    const [normal] = await readAgentPDFPages(host, target, [1], signal)
    expect(normal.paragraphs[0]).toEqual({ text: 'Reduction 35%', rects: [[20, 700, 72, 710]] })
    const [evidence] = await readAgentPDFPages(host, target, [1], signal, { lineEvidence: true })
    expect(evidence.paragraphs).toEqual([
      { text: 'Reduction 35%', rects: [] },
      { text: 'Control', rects: [[20, 680, 65, 690]] },
      { text: 'Missing baseline', rects: [] },
    ])
  })

  it('uses the active secondary view in a split Reader', async () => {
    const { host, reader } = fixture()
    const pdf = {
      numPages: 3,
      getPageLabels: async () => ['i', 'ii', 'iii'],
    }
    reader._internalReader._secondaryView = {
      _pdfPages: { 2: { chars: [{ c: 'Secondary view page', paragraphBreakAfter: true }] } },
      _iframeWindow: {
        document: {} as Document,
        PDFViewerApplication: { pdfDocument: pdf, pdfViewer: { currentPageNumber: 3 } },
      },
    }
    reader._internalReader._lastViewPrimary = false
    await expect(readerAgentPDFPageHint(host, target, new AbortController().signal)).resolves.toEqual({
      pageIndex: 2,
      pageLabel: 'iii',
      pageCount: 3,
    })
  })

  it('rejects a page result when the attachment identity changes during the read', async () => {
    const { host, item, view } = fixture()
    view._ensureBasicPageData.mockImplementationOnce(async () => { item.key = 'REPLACED' })
    await expect(readAgentPDFPages(host, target, [1], new AbortController().signal))
      .rejects.toMatchObject({ code: 'PDF_VERSION_CHANGED' })
  })

  it('reports a deleted attachment as unavailable before reading its pages', async () => {
    const { host, item } = fixture()
    item.deleted = true
    await expect(readAgentPDFPages(host, target, [1], new AbortController().signal))
      .rejects.toMatchObject({ code: 'PDF_UNAVAILABLE' })
  })

  it('searches the current Reader page first and reports the actual scanned pages', async () => {
    const { host, view } = fixture()
    view._pdfPages[2] = { chars: [{ c: 'Needle on the current page', paragraphBreakAfter: true }] }
    const result = await searchAgentPDF(host, target, 'needle', { preferredPage: 2, maxPages: 3 }, new AbortController().signal)
    expect(result.scannedPages).toEqual([3, 1, 2])
    expect(result.scannedPageLabels).toEqual(['iii', 'i', 'ii'])
    expect(result.totalPages).toBe(3)
    expect(result.hits[0]).toMatchObject({ pageIndex: 2, pageLabel: 'iii' })
  })

  it('prioritizes meaningful multi-word matches over stop-word hits and records totalPages on read results', async () => {
    const { host, view, item } = fixture()
    view._pdfPages[0] = { chars: Array.from({ length: 10 }, () => ({ c: 'Background text in introduction.', paragraphBreakAfter: true })) }
    view._pdfPages[1] = { chars: [{ c: 'Experimental details in method section.', paragraphBreakAfter: true }] }
    view._pdfPages[2] = { chars: [{ c: 'Summary shown in Table 2 with 99% accuracy.', paragraphBreakAfter: true }] }
    host.Items = { getAsync: vi.fn(async () => item) } as never
    const result = await searchAgentPDF(host, target, 'in Table 2', { preferredPage: 0, maxPages: 3 }, new AbortController().signal)
    expect(result.hits[0]).toMatchObject({ pageIndex: 2, pageLabel: 'iii', text: expect.stringContaining('Table 2') })
    const pages = await readAgentPDFPages(host, target, [1], new AbortController().signal)
    expect((pages as { totalPages?: number }).totalPages).toBe(3)
    expect(host.Items?.getAsync).toHaveBeenCalled()
  })
})
