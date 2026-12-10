/** 提取策略回归：默认零 OCR、可选增强故障回退、取消隔离、PDF.js 兜底。 */
import { expect, it, vi } from 'vitest'
import { readDocument, DOCUMENT_OCR_PREF, MARKDOWN_OCR_PREF, ANALYSIS_OCR_PREF, documentOCREnabled, analysisOCREnabled, extractionOCREnabled } from './document-extraction'
import { ensureLocalOCR, readOCRDocument } from './local-ocr'
import { readPdfForAnalysis, saveAnalysisAnnotations } from './reader-tools'
import { OCR_ENGINE_PREF } from './cloud-ocr-config'
import { readPDFTextPage, shouldBreakLineRect, snapshotPDFChars, textPage } from './pdf-document'
vi.mock('./local-ocr', async original => ({ ...await original<typeof import('./local-ocr')>(), ensureLocalOCR: vi.fn(), readOCRDocument: vi.fn() }))

it.each([undefined, false, true])('inherits legacy OCR %s without writing preferences', legacy => {
  const set = vi.fn()
  const host = { Prefs: { get: (key: string) => key === DOCUMENT_OCR_PREF ? legacy : undefined, set } }
  expect(documentOCREnabled(host)).toBe(legacy === true)
  expect(analysisOCREnabled(host)).toBe(legacy === true)
  expect(set).not.toHaveBeenCalled()
})

it.each([false, true])('keeps Markdown OCR %s independent of the shared analysis/reference choice', markdown => {
  const prefs = new Map<string, unknown>([[DOCUMENT_OCR_PREF, true], [MARKDOWN_OCR_PREF, markdown], [ANALYSIS_OCR_PREF, !markdown]])
  const host = { Prefs: { get: (key: string) => prefs.get(key) } }
  expect(documentOCREnabled(host)).toBe(markdown)
  expect(analysisOCREnabled(host)).toBe(!markdown)
  expect(extractionOCREnabled(host, 'references')).toBe(!markdown)
  expect(extractionOCREnabled(host, 'extraction')).toBe(markdown)
  expect(extractionOCREnabled(host, 'references', markdown)).toBe(markdown)
  prefs.delete(ANALYSIS_OCR_PREF)
  expect(analysisOCREnabled(host)).toBe(true)
})

it.each([false, true])('routes actual analysis through analysis OCR %s despite the opposite Markdown preference', async analysis => {
  const { host, pdf } = fixture()
  const prefs = new Map<string, unknown>([[MARKDOWN_OCR_PREF, !analysis], [ANALYSIS_OCR_PREF, analysis]])
  host.Prefs.get = (key: string) => prefs.get(key) as boolean | undefined
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'ocr-1', text: 'OCR located passage.', pageIndex: 0, pageLabel: '1', rects: [[10, 20, 100, 40]], lineIDs: [] }] }] })
  const result = await readPdfForAnalysis(host, 1)
  expect(result.passages[0].text).toContain(analysis ? 'OCR located' : 'Traditional extraction')
  expect(readOCRDocument).toHaveBeenCalledTimes(analysis ? 1 : 0)
  expect(pdf.getPage).toHaveBeenCalledTimes(analysis ? 0 : 1)
})

function fixture(ocr = false) {
  vi.mocked(ensureLocalOCR).mockReset(); vi.mocked(readOCRDocument).mockReset()
  const pdf = { numPages: 1, getPage: vi.fn(async () => ({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [{ str: 'Traditional extraction preserves this sentence.', width: 240, height: 12, transform: [12, 0, 0, 12, 20, 100] }] }) })) }
  const host = { Prefs: { get: (key: string) => key === DOCUMENT_OCR_PREF ? ocr : undefined }, Items: { get: () => ({ id: 1, libraryID: 1, key: 'PDF1', isPDFAttachment: () => true, getField: () => 'Paper' }) }, Reader: { _readers: [{ itemID: 1, _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument: pdf } } } } }] } }
  return { host, pdf }
}
it('copies native glyphs through the Reader serializer without changing text or coordinates', () => {
  const chars = [{ c: 'Located text', rect: [1, 2, 30, 12], paragraphBreakAfter: true }]
  const stringify = vi.fn(JSON.stringify)
  const copied = snapshotPDFChars(chars, { JSON: { stringify } })
  expect(stringify).toHaveBeenCalledOnce()
  expect(copied).not.toBe(chars)
  expect(textPage(copied, 0, '1')).toEqual(textPage(chars, 0, '1'))
  expect(snapshotPDFChars(chars, { JSON: { stringify: () => { throw new Error('unavailable') } } })).toBe(chars)
})
it('splits PDF.js text items into baseline-corrected character boxes and keeps EOL on the last glyph', async () => {
  const result = await readPDFTextPage({ getPage: async page => {
    expect(page).toBe(1)
    return { view: [0, 0, 600, 800], getTextContent: async () => ({ items: [
      { str: 'A1', width: 20, height: 10, transform: [10, 0, 0, 10, 5, 100], hasEOL: true },
      { str: '中', width: 10, height: 10, transform: [10, 0, 0, 10, 5, 80] },
    ] }) }
  } }, 0)
  expect(result.chars.map(char => char.c)).toEqual(['A', '1', '中'])
  expect(result.chars.slice(0, 2).map(char => char.rect)).toEqual([[5, 98, 15, 108.5], [15, 98, 25, 108.5]])
  expect(result.chars[1]).toMatchObject({ lineBreakAfter: true, spaceAfter: false })
  expect(result.chars[2]).toMatchObject({ fontSize: 10, spaceAfter: true })
  expect(result.viewBox).toEqual([0, 0, 600, 800])
})
it('uses affine text directions for rotated PDF.js items', async () => {
  const result = await readPDFTextPage({ getPage: async () => ({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [
    { str: 'AB', width: 120, height: 12, transform: [0, 12, -12, 0, 100, 200] },
  ] }) }) }, 0)
  expect(result.chars.map(char => char.c)).toEqual(['A', 'B'])
  expect(result.chars[0].rect![0]).toBeCloseTo(89.8)
  expect(result.chars[0].rect![1]).toBeCloseTo(200)
  expect(result.chars[0].rect![2]).toBeCloseTo(102.4)
  expect(result.chars[0].rect![3]).toBeCloseTo(260)
  expect(result.chars[1].rect![1]).toBeCloseTo(260)
  expect(result.chars[1].rect![3]).toBeCloseTo(320)
})
it('breaks highlight rectangles at new lines, column resets and large horizontal gaps', () => {
  expect(shouldBreakLineRect([20, 180, 100, 190], [95, 180, 100, 190], [101, 180, 106, 190])).toBe(false)
  expect(shouldBreakLineRect([20, 180, 100, 190], [95, 180, 100, 190], [20, 160, 25, 170])).toBe(true)
  expect(shouldBreakLineRect([20, 100, 200, 110], [195, 100, 200, 110], [320, 700, 325, 710])).toBe(true)
  expect(shouldBreakLineRect([20, 180, 200, 190], [195, 180, 200, 190], [300, 180, 305, 190])).toBe(true)
  expect(shouldBreakLineRect([20, 180, 100, 190], [20, 180, 100, 190], [20, 160, 25, 160])).toBe(false)
  // 90° 旋转文本行逐字沿 Y 轴堆叠时保持同一行，但跳到相邻竖列时必须切分。
  expect(shouldBreakLineRect([90, 200, 102, 206], [90, 200, 102, 206], [90, 206, 102, 212])).toBe(false)
  expect(shouldBreakLineRect([90, 200, 102, 400], [90, 394, 102, 400], [110, 200, 122, 206])).toBe(true)
})
it('keeps EOL markers on empty PDF.js items even when width is positive', async () => {
  const result = await readPDFTextPage({ getPage: async () => ({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [
    { str: 'A', width: 8, height: 10, transform: [10, 0, 0, 10, 5, 100] },
    { str: '', width: 4, height: 10, transform: [10, 0, 0, 10, 13, 100], hasEOL: true },
    { str: 'B', width: 8, height: 10, transform: [10, 0, 0, 10, 5, 85] },
  ] }) }) }, 0)
  expect(result.chars[1]).toMatchObject({ c: '', lineBreakAfter: true })
})
it('separates geometry-only rows in the shared text page reader', () => {
  const result = textPage([
    { c: 'A', rect: [20, 180, 25, 190], spaceAfter: true },
    { c: 'B', rect: [25, 180, 30, 190], spaceAfter: true },
    { c: 'C', rect: [20, 160, 25, 170], spaceAfter: true },
    { c: 'D', rect: [25, 160, 30, 170], paragraphBreakAfter: true },
  ], 0, '1')
  expect(result.lines.map(line => line.text)).toEqual(['A B', 'C D'])
})
it('uses PDF.js without OCR when native chars are unavailable, for Markdown and analysis', async () => {
  const { host } = fixture()
  const raw = await readDocument(host, 1, new AbortController().signal)
  expect(raw.pages[0].paragraphs[0].text).toContain('Traditional extraction')
  const analysis = await readPdfForAnalysis(host, 1)
  expect(analysis.passages[0].position.rects).toEqual([[20, 97.6, 260, 110.2]])
  expect(ensureLocalOCR).not.toHaveBeenCalled(); expect(readOCRDocument).not.toHaveBeenCalled()
})
it.each(['check', 'read'])('falls back when OCR %s fails without losing text', async stage => {
  const { host } = fixture(true)
  vi.mocked(stage === 'check' ? ensureLocalOCR : readOCRDocument).mockRejectedValue(new Error('OCR unavailable'))
  const raw = await readDocument(host, 1, new AbortController().signal)
  expect(raw.pages[0].paragraphs).toHaveLength(1); expect(raw.pages[0].warning).toContain('OCR')
})
it('does not fall back after cancellation', async () => {
  const { host, pdf } = fixture(true), controller = new AbortController()
  vi.mocked(ensureLocalOCR).mockImplementation(async () => { controller.abort() })
  await expect(readDocument(host, 1, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(pdf.getPage).not.toHaveBeenCalled(); expect(readOCRDocument).not.toHaveBeenCalled()
})
it('marks scanned pages as needing OCR instead of a complete text extraction', async () => {
  const { host, pdf } = fixture()
  pdf.getPage.mockResolvedValue({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [] }) })
  const raw = await readDocument(host, 1, new AbortController().signal)
  expect(raw.pages[0].paragraphs).toHaveLength(0)
  expect(raw.pages[0].warning).toContain('OCR')
  expect(ensureLocalOCR).not.toHaveBeenCalled()
})
it('uses checked OCR text and real page coordinates for analysis when enabled', async () => {
  const { host, pdf } = fixture(true)
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'ocr-1', text: 'OCR extracted a scanned passage.', pageIndex: 0, pageLabel: '1', rects: [[10, 20, 100, 40]], lineIDs: [] }] }] })
  const result = await readPdfForAnalysis(host, 1)
  expect(ensureLocalOCR).toHaveBeenCalledOnce(); expect(pdf.getPage).not.toHaveBeenCalled()
  expect(result.passages[0]).toMatchObject({ text: 'OCR extracted a scanned passage.', position: { pageIndex: 0, rects: [[10, 20, 100, 40]] } })
})

it('falls back to located text when OCR has no coordinates and reports the reason', async () => {
  const { host } = fixture(true)
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'cloud-0', text: 'Cloud OCR passage without coordinates', pageIndex: 0, pageLabel: '1', rects: [], lineIDs: [] }] }] })
  const onNotice = vi.fn()
  const result = await readPdfForAnalysis(host, 1, { onNotice })
  expect(result.passages[0].text).toContain('Traditional extraction')
  expect(result.passages[0].position.rects).toEqual([[20, 97.6, 260, 110.2]])
  expect(result.coverage.warnings.length).toBeGreaterThan(0)
  expect(onNotice).toHaveBeenCalled()
})

it.each(['siliconflow', 'aliyun', 'custom'])('skips unlocatable %s OCR before dispatch for analysis', async engine => {
  const { host } = fixture(true)
  const get = host.Prefs.get
  const configured = { ...host, Prefs: { get: (key: string) => key === OCR_ENGINE_PREF ? engine : get(key) } }
  const result = await readPdfForAnalysis(configured, 1)
  expect(result.passages[0].text).toContain('Traditional extraction')
  expect(result.coverage.warnings.length).toBeGreaterThan(0)
  expect(readOCRDocument).not.toHaveBeenCalled()
})

it('explains failed traditional fallback on a scanned PDF without inventing coordinates', async () => {
  const { host, pdf } = fixture(true)
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'cloud-0', text: 'Scan text', pageIndex: 0, pageLabel: '1', rects: [], lineIDs: [] }] }] })
  pdf.getPage.mockResolvedValue({ view: [0, 0, 600, 800], getTextContent: async () => ({ items: [] }) })
  await expect(readPdfForAnalysis(host, 1)).rejects.toThrow()
})

it.each([false, true])('writes category tags from the actual %s extraction snapshot', async useOCR => {
  const { host } = fixture(useOCR)
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'ocr-1', text: 'Located OCR sentence.', pageIndex: 0, pageLabel: '1', rects: [[10, 20, 100, 40]], lineIDs: [] }] }] })
  const item = { ...host.Items.get(), isEditable: () => true, getAnnotations: () => [] }
  const saveFromJSON = vi.fn(async () => {})
  const writable = { ...host, Items: { get: () => item, getByLibraryAndKey: async () => null }, Annotations: { saveFromJSON }, DataObjectUtilities: { generateKey: () => 'NEWKEY01' } }
  const snapshot = await readPdfForAnalysis(writable, 1)
  const result = await saveAnalysisAnnotations(writable, snapshot, [{ passageId: snapshot.passages[0].id, category: 'claim', comment: 'Evidence' }])
  expect(result.created).toBe(1)
  expect(saveFromJSON).toHaveBeenCalledWith(item, expect.objectContaining({ position: snapshot.passages[0].position, tags: [{ name: 'Jadense AI/claim' }, { name: '核心论点' }] }))
})

it.each([true, false])('uses the per-extraction OCR choice (%s) instead of the global preference', async useOCR => {
  const { host, pdf } = fixture(!useOCR)
  vi.mocked(readOCRDocument).mockResolvedValue({ source: { itemID: 1, libraryID: 1, itemKey: 'PDF1', title: 'Paper' }, pages: [] })
  await readDocument(host, 1, new AbortController().signal, undefined, useOCR)
  expect(ensureLocalOCR).toHaveBeenCalledTimes(useOCR ? 1 : 0)
  expect(readOCRDocument).toHaveBeenCalledTimes(useOCR ? 1 : 0)
  expect(pdf.getPage).toHaveBeenCalledTimes(useOCR ? 0 : 1)
})
