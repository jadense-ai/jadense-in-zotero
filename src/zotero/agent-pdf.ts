/** 按需 PDF 后台读取：复用同身份 Reader，否则使用打包 PDF.js；只返回请求页。 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ZoteroLike } from './runtime'
import { checkCancelled, readPDFTextPage, snapshotPDFChars, textPage, type DocumentIdentity, type PdfParagraph, type PdfRect } from './pdf-document'
import { inspectLocalPDF, inspectPDFData, readPDFOutlineWithPages, readPDFPageLabels, type PDFOutlineEntry } from './pdf-outline-source'
import { uiText } from './ui-preferences'

export type AgentPDFTarget =
  | ({ kind: 'zotero' } & DocumentIdentity)
  | { kind: 'upload'; name: string; bytes: Uint8Array }

export type AgentPDFInspection = {
  pageCount: number
  pageLabels: string[]
  hasPageLabels?: boolean
  outline: PDFOutlineEntry[]
}

export type AgentPDFParagraph = {
  text: string
  rects: PdfRect[]
}

export type AgentPDFPage = {
  pageIndex: number
  pageLabel: string
  hasPageLabel?: boolean
  paragraphs: AgentPDFParagraph[]
  textAvailable: boolean
  warning?: string
}

export type AgentPDFSearchHit = {
  pageIndex: number
  pageLabel: string
  text: string
  rects: PdfRect[]
}

export type AgentPDFSearchResult = {
  hits: AgentPDFSearchHit[]
  scannedPages: number[]
  scannedPageLabels: string[]
  textUnavailablePages: number[]
  totalScanned: number
  totalPages: number
  textUnavailableTotal: number
}

type ReaderFrame = {
  closed?: boolean
  document?: Document
  JSON?: Pick<JSON, 'stringify'>
  PDFViewerApplication?: {
    pdfDocument?: PDFDocumentProxy
    pdfViewer?: { currentPageNumber?: number }
  }
}

type ReaderView = {
  initializedPromise?: Promise<unknown>
  _ensureBasicPageData?(pageIndex: number): Promise<void>
  _pdfPages?: Record<number, { chars?: unknown[]; viewBox?: number[] }>
  _iframeWindow?: ReaderFrame
}

type ReaderPDF = {
  itemID: number
  _isTabClosed?: boolean
  _iframeWindow?: ReaderFrame
  _internalReader?: {
    _primaryView?: ReaderView
    _secondaryView?: ReaderView
    _lastViewPrimary?: boolean
  }
}

type PDFHost = ZoteroLike & {
  Reader?: {
    _readers?: ReaderPDF[]
    open?(itemID: number, location?: unknown): Promise<unknown>
  }
  Items?: {
    get?(id: number): unknown
    getAsync?(id: number): Promise<unknown>
  }
}

export class AgentPDFError extends Error {
  constructor(message: string, readonly code: 'PDF_UNAVAILABLE' | 'PDF_VERSION_CHANGED' | 'PDF_ENCRYPTED' | 'PDF_RENDER_UNAVAILABLE' | 'PDF_IMAGE_TOO_LARGE') {
    super(message)
    this.name = 'AgentPDFError'
  }
}

type AgentPDFContext = { source: 'reader' | 'background'; view?: ReaderView }
type AgentPdfChar = Parameters<typeof textPage>[0][number]
type AttachmentItem = {
  id?: number
  key?: string
  libraryID?: number
  deleted?: boolean
  isPDFAttachment?(): boolean
  getFilePathAsync?(): Promise<string | false>
  getFilePath?(): string | false
  attachmentModificationTime?: number | Promise<number | null>
}

function mainDocument(host: ZoteroLike) {
  const doc = host.getMainWindow?.()?.document
  if (!doc) throw new AgentPDFError(uiText('agent-pdf.background-pdf-reading-is-unavailable'), 'PDF_RENDER_UNAVAILABLE')
  return doc
}

function liveReader(host: PDFHost, target: Extract<AgentPDFTarget, { kind: 'zotero' }>) {
  const reader = host.Reader?._readers?.find(value => value.itemID === target.itemID
    && !value._isTabClosed && !value._iframeWindow?.closed)
  if (!reader) return null
  const internal = reader._internalReader
  const views = internal?._lastViewPrimary === false
    ? [internal?._secondaryView, internal?._primaryView]
    : [internal?._primaryView, internal?._secondaryView]
  for (const view of views) {
    const frame = view?._iframeWindow ?? reader._iframeWindow
    const source = frame?.PDFViewerApplication?.pdfDocument
    const pdf = source
      ? ((source as PDFDocumentProxy & { wrappedJSObject?: PDFDocumentProxy }).wrappedJSObject ?? source)
      : undefined
    if (pdf && frame?.document) return { pdf, doc: frame.document, frame, view }
  }
  return null
}

async function currentAttachment(host: PDFHost, target: Extract<AgentPDFTarget, { kind: 'zotero' }>): Promise<AttachmentItem> {
  let item: AttachmentItem | undefined
  try {
    item = (host.Items?.getAsync
      ? await host.Items.getAsync(target.itemID)
      : await host.Items?.get?.(target.itemID)) as AttachmentItem | undefined
  } catch {
    throw new AgentPDFError(uiText('agent-pdf.the-pdf-attachment-is-unavailable-it-may'), 'PDF_UNAVAILABLE')
  }
  if (!item || item.deleted || item.id !== target.itemID) {
    throw new AgentPDFError(uiText('agent-pdf.the-pdf-attachment-was-deleted-or-is'), 'PDF_UNAVAILABLE')
  }
  if (item.key !== target.itemKey || item.libraryID !== target.libraryID || (item.isPDFAttachment && !item.isPDFAttachment())) {
    throw new AgentPDFError(uiText('agent-pdf.the-pdf-attachment-identity-changed-link-it'), 'PDF_VERSION_CHANGED')
  }
  if (target.modificationTime !== undefined) {
    let modified: number | null | undefined
    try {
      modified = await item.attachmentModificationTime
    } catch {
      throw new AgentPDFError(uiText('agent-pdf.the-pdf-file-version-could-not-be'), 'PDF_VERSION_CHANGED')
    }
    if (typeof modified === 'number' && modified !== target.modificationTime) {
      throw new AgentPDFError(uiText('agent-pdf.the-pdf-file-version-changed-link-it'), 'PDF_VERSION_CHANGED')
    }
  }
  return item
}

async function attachmentPath(host: PDFHost, target: Extract<AgentPDFTarget, { kind: 'zotero' }>) {
  const item = await currentAttachment(host, target)
  try {
    const path = typeof item.getFilePathAsync === 'function'
      ? await item.getFilePathAsync()
      : typeof item.getFilePath === 'function'
        ? item.getFilePath()
        : false
    if (!path) throw new AgentPDFError(uiText('agent-pdf.the-original-pdf-is-missing-check-that'), 'PDF_UNAVAILABLE')
    return path
  } catch (error) {
    if (error instanceof AgentPDFError) throw error
    throw new AgentPDFError(uiText('agent-pdf.the-original-pdf-is-unavailable-it-may'), 'PDF_UNAVAILABLE')
  }
}

async function withAgentPDF<T>(
  host: ZoteroLike,
  target: AgentPDFTarget,
  signal: AbortSignal,
  use: (pdf: PDFDocumentProxy, doc: Document, context: AgentPDFContext) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted()
  if (target.kind === 'upload') {
    return inspectPDFData(host, target.bytes, signal, async pdf =>
      use(pdf as PDFDocumentProxy, mainDocument(host), { source: 'background' }))
  }
  const pdfHost = host as PDFHost
  const validateCurrent = async () => {
    signal.throwIfAborted()
    await currentAttachment(pdfHost, target)
    signal.throwIfAborted()
  }
  await validateCurrent()
  const reader = liveReader(pdfHost, target)
  if (reader) {
    try {
      await validateCurrent()
      const value = await use(reader.pdf, reader.doc, { source: 'reader', ...(reader.view ? { view: reader.view } : {}) })
      await validateCurrent()
      return value
    } catch (error) {
      if (error instanceof AgentPDFError || signal.aborted) throw error
      // A stale Reader realm can fail while the file itself remains valid; fall back to a background copy.
    }
  }
  const path = await attachmentPath(pdfHost, target)
  return inspectLocalPDF(host, path, signal, async (pdf, native) => {
    try {
      const value = await use(pdf as PDFDocumentProxy, mainDocument(host), { source: 'background' })
      await validateCurrent()
      return value
    } catch (error) {
      if (native && !signal.aborted && (error as { name?: string } | null)?.name !== 'PasswordException') {
        throw Object.assign(error as object, { pdfNativeFailure: true })
      }
      throw error
    }
  })
}

function pageError(error: unknown): never {
  if ((error as { name?: string } | null)?.name === 'PasswordException') {
    throw new AgentPDFError(uiText('agent-pdf.the-pdf-is-encrypted-and-cannot-be'), 'PDF_ENCRYPTED')
  }
  throw error
}

export async function inspectAgentPDF(host: ZoteroLike, target: AgentPDFTarget, signal: AbortSignal): Promise<AgentPDFInspection> {
  try {
    return await withAgentPDF(host, target, signal, async pdf => {
      const pageLabels = await readPDFPageLabels(pdf as never)
      const outline = await readPDFOutlineWithPages(pdf as never)
      return {
        pageCount: pdf.numPages,
        hasPageLabels: pageLabels.length === pdf.numPages,
        pageLabels: pageLabels.length === pdf.numPages ? pageLabels : Array.from({ length: pdf.numPages }, (_, index) => String(index + 1)),
        outline,
      }
    })
  } catch (error) {
    return pageError(error)
  }
}

function paragraphBlocks(paragraph: PdfParagraph): AgentPDFParagraph[] {
  const text = paragraph.text.trim()
  if (!text) return []
  if (text.length <= 2_400) return [{ text, rects: paragraph.rects }]
  const result: AgentPDFParagraph[] = []
  for (let start = 0; start < text.length; start += 2_400) {
    result.push({ text: text.slice(start, start + 2_400), rects: paragraph.rects })
  }
  return result
}

async function pageText(pdf: PDFDocumentProxy, pageNumber: number, label: string, view?: ReaderView, lineEvidence = false): Promise<AgentPDFPage> {
  try {
    let raw: { chars?: unknown[]; viewBox?: number[] } | undefined
    try {
      if (view?._ensureBasicPageData) {
        await view._ensureBasicPageData(pageNumber - 1)
        raw = view._pdfPages?.[pageNumber - 1]
      }
    } catch { /* Fall back to the PDF.js page API when Reader page data is unavailable. */ }
    if (!raw?.chars?.length) raw = await readPDFTextPage(pdf as never, pageNumber - 1)
    const chars = snapshotPDFChars((raw.chars ?? []) as AgentPdfChar[], view?._iframeWindow)
    const parsed = textPage(chars, pageNumber - 1, label, { lineEvidence })
    // Evidence must never inherit a whole paragraph's coordinates for a short
    // excerpt. Retain column order, but address only complete physical lines.
    const paragraphs = lineEvidence
      ? parsed.lines.flatMap(line => {
        if (line.text.length <= 2400) return [{ text: line.text, rects: line.rects }]
        const fragments: AgentPDFParagraph[] = []
        for (let i = 0; i < line.text.length; i += 2400) fragments.push({ text: line.text.slice(i, i + 2400), rects: [] })
        return fragments
      })
      : parsed.paragraphs.flatMap(paragraphBlocks)
    return {
      pageIndex: pageNumber - 1,
      pageLabel: label,
      paragraphs,
      textAvailable: paragraphs.length > 0,
      ...(parsed.warning ? { warning: parsed.warning } : {}),
    }
  } catch {
    return { pageIndex: pageNumber - 1, pageLabel: label, paragraphs: [], textAvailable: false, warning: uiText('agent-pdf.this-page-text-could-not-be-read') }
  }
}

export async function readAgentPDFPages(
  host: ZoteroLike,
  target: AgentPDFTarget,
  pages: readonly number[],
  signal: AbortSignal,
  options: { lineEvidence?: boolean; clip?: boolean; includeLast?: number } = {},
): Promise<AgentPDFPage[]> {
  try {
    return await withAgentPDF(host, target, signal, async (pdf, _doc, context) => {
      const labels = await readPDFPageLabels(pdf as never)
      const result: AgentPDFPage[] = []
      const requested = new Set(pages)
      if (options.includeLast) {
        for (let n = Math.max(1, pdf.numPages - options.includeLast + 1); n <= pdf.numPages; n++) requested.add(n)
      }
      for (const pageNumber of requested) {
        checkCancelled(signal)
        if (options.clip && pageNumber > pdf.numPages) continue
        if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
          throw new AgentPDFError(uiText('agent-pdf.the-requested-page-is-outside-this-pdf'), 'PDF_UNAVAILABLE')
        }
        const label = labels[pageNumber - 1] || String(pageNumber)
        const page = await pageText(pdf, pageNumber, label, context.view, options.lineEvidence)
        if (options.lineEvidence) page.hasPageLabel = Boolean(labels[pageNumber - 1])
        result.push(page)
      }
      Object.defineProperty(result, 'totalPages', { value: pdf.numPages, enumerable: false })
      return result
    })
  } catch (error) {
    return pageError(error)
  }
}

const SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'as', 'is', 'are', 'be', 'it', 'we', 'no', 'so', 'if', 'up', 'do', 'my', 'from', 'with', 'that', 'this',
])

function searchTerms(query: string) {
  const exact = query.normalize('NFKC').toLocaleLowerCase().trim()
  const rawWords = exact.match(/[\p{L}\p{N}_-]{2,}/gu) ?? []
  const significant = [...new Set(rawWords.filter(word => !SEARCH_STOP_WORDS.has(word)))].slice(0, 24)
  const terms = significant.length
    ? significant
    : [...new Set([exact, ...rawWords].filter(value => value.length >= 2))].slice(0, 24)
  return { exact, terms: terms.length ? terms : exact ? [exact] : [] }
}

function excerpt(text: string, query: string, terms: readonly string[] = []) {
  const normalized = text.normalize('NFKC').toLocaleLowerCase()
  const value = query.normalize('NFKC').toLocaleLowerCase().trim()
  let index = value ? normalized.indexOf(value) : -1
  let length = value.length
  if (index < 0) {
    for (const term of terms) {
      const hit = normalized.indexOf(term)
      if (hit >= 0) { index = hit; length = term.length; break }
    }
  }
  if (index < 0) return text.slice(0, 260)
  const start = Math.max(0, index - 100)
  return `${start ? '…' : ''}${text.slice(start, Math.min(text.length, index + length + 140))}${index + length + 140 < text.length ? '…' : ''}`.trim()
}

/** 先看当前页与目录命中页，再分批扫描本地文字层；空白页明确计入不可检索范围。 */
export async function searchAgentPDF(
  host: ZoteroLike,
  target: AgentPDFTarget,
  query: string,
  options: { preferredPage?: number; maxPages: number },
  signal: AbortSignal,
): Promise<AgentPDFSearchResult> {
  try {
    return await withAgentPDF(host, target, signal, async (pdf, _doc, context) => {
      const labels = await readPDFPageLabels(pdf as never)
      const label = (pageIndex: number) => labels[pageIndex] || String(pageIndex + 1)
      const outline = await readPDFOutlineWithPages(pdf as never)
      const { exact, terms } = searchTerms(query)
      const matchingOutlinePages: number[] = []
      const outlinePages: number[] = []
      const walk = (entries: PDFOutlineEntry[]) => {
        for (const entry of entries) {
          if (entry.pageIndex !== undefined) {
            outlinePages.push(entry.pageIndex)
            const heading = entry.title.normalize('NFKC').toLocaleLowerCase()
            if ((exact.length >= 2 && heading.includes(exact)) || terms.some(term => heading.includes(term))) {
              matchingOutlinePages.push(entry.pageIndex)
            }
          }
          walk(entry.items)
        }
      }
      walk(outline)
      const preferred = [
        ...(options.preferredPage !== undefined ? [options.preferredPage] : []),
        ...matchingOutlinePages,
        ...outlinePages,
      ].filter(index => index >= 0 && index < pdf.numPages)
      const ordered = [...new Set([...preferred, ...Array.from({ length: pdf.numPages }, (_, index) => index)])]
        .filter(index => index >= 0 && index < pdf.numPages)
        .slice(0, Math.max(0, options.maxPages))
      const strongHits: AgentPDFSearchHit[] = []
      const fallbackHits: AgentPDFSearchHit[] = []
      const scannedPages: number[] = []
      const scannedPageLabels: string[] = []
      const textUnavailablePages: number[] = []
      const seen = new Set<number>()
      for (const pageIndex of ordered) {
        checkCancelled(signal)
        if (seen.has(pageIndex)) continue
        seen.add(pageIndex)
        scannedPages.push(pageIndex + 1)
        const page = await pageText(pdf, pageIndex + 1, label(pageIndex), context.view)
        scannedPageLabels.push(page.pageLabel)
        if (!page.paragraphs.length) textUnavailablePages.push(pageIndex + 1)
        for (const paragraph of page.paragraphs) {
          const normalized = paragraph.text.normalize('NFKC').toLocaleLowerCase()
          const strong = (exact.length >= 2 && normalized.includes(exact))
            || (terms.length > 0 && terms.every(term => normalized.includes(term)))
          if (strong) {
            strongHits.push({ pageIndex, pageLabel: page.pageLabel, text: excerpt(paragraph.text, query, terms), rects: paragraph.rects })
            if (strongHits.length >= 8) break
          } else if (terms.length > 1 && fallbackHits.length < 8 && terms.some(term => normalized.includes(term))) {
            fallbackHits.push({ pageIndex, pageLabel: page.pageLabel, text: excerpt(paragraph.text, query, terms), rects: paragraph.rects })
          }
        }
        if (strongHits.length >= 8) break
      }
      const hits = [...strongHits, ...fallbackHits].slice(0, 8)
      return {
        hits,
        scannedPages,
        scannedPageLabels,
        textUnavailablePages: textUnavailablePages.slice(0, 40),
        totalScanned: scannedPages.length,
        totalPages: pdf.numPages,
        textUnavailableTotal: textUnavailablePages.length,
      }
    })
  } catch (error) {
    return pageError(error)
  }
}

function readerOptions<T extends object>(doc: Document, value: T): T {
  const win = doc.defaultView as (Window & { Object?: new () => object; wrappedJSObject?: { Object: new () => object } }) | null
  const scope = win?.wrappedJSObject ?? win
  if (!scope?.Object) return value
  const options = new scope.Object() as T
  for (const [key, item] of Object.entries(value)) (options as Record<string, unknown>)[key] = item
  return options
}

function dataUrlBytes(value: string) {
  const payload = value.replace(/^data:image\/(?:png|jpeg);base64,/u, '')
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0
  return Math.floor(payload.length * 3 / 4) - padding
}

/** 后台画布保留页面旋转，长边最多 2400，单图最多 2 MiB。 */
async function renderPageImage(page: PDFPageProxy, doc: Document, signal: AbortSignal) {
  page = (page as PDFPageProxy & { wrappedJSObject?: PDFPageProxy }).wrappedJSObject ?? page
  const base = page.getViewport(readerOptions(doc, { scale: 1 }))
  if (!(base.width > 0) || !(base.height > 0)) throw new AgentPDFError('PDF page is empty', 'PDF_RENDER_UNAVAILABLE')
  const viewport = page.getViewport(readerOptions(doc, { scale: Math.min(3, 2_400 / Math.max(base.width, base.height)) }))
  const canvas = doc.createElementNS('http://www.w3.org/1999/xhtml', 'canvas') as HTMLCanvasElement
  const context = canvas.getContext('2d')
  if (!context) throw new AgentPDFError('Canvas unavailable', 'PDF_RENDER_UNAVAILABLE')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const task = page.render(readerOptions(doc, { canvasContext: context, viewport, background: 'white' }))
  const abort = () => task.cancel()
  signal.addEventListener('abort', abort, { once: true })
  try {
    checkCancelled(signal)
    await task.promise
    checkCancelled(signal)
    const png = canvas.toDataURL('image/png')
    if (dataUrlBytes(png) <= 2 * 1024 * 1024) return { dataUrl: png, mimeType: 'image/png' as const }
    for (const quality of [.9, .8, .7, .6, .5]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality)
      if (dataUrlBytes(jpeg) <= 2 * 1024 * 1024) return { dataUrl: jpeg, mimeType: 'image/jpeg' as const }
    }
    throw new AgentPDFError(uiText('agent-pdf.the-page-image-exceeds-2-mib-and'), 'PDF_IMAGE_TOO_LARGE')
  } finally {
    signal.removeEventListener('abort', abort)
    canvas.width = canvas.height = 0
  }
}

export async function renderAgentPDFPage(
  host: ZoteroLike,
  target: AgentPDFTarget,
  pageNumber: number,
  pageLabel: string,
  signal: AbortSignal,
): Promise<{ dataUrl: string; mimeType: 'image/png' | 'image/jpeg'; pageLabel: string }> {
  try {
    return await withAgentPDF(host, target, signal, async (pdf, doc) => {
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
        throw new AgentPDFError(uiText('agent-pdf.the-requested-page-is-outside-this-pdf'), 'PDF_UNAVAILABLE')
      }
      const labels = await readPDFPageLabels(pdf as never)
      const page = await pdf.getPage(pageNumber)
      const image = await renderPageImage(page, doc, signal)
      const rendered = { ...image, pageLabel: labels[pageNumber - 1] || pageLabel || String(pageNumber) }
      Object.defineProperty(rendered, 'totalPages', { value: pdf.numPages, enumerable: false })
      return rendered
    })
  } catch (error) {
    return pageError(error)
  }
}

/** 当前 Reader 的可选页提示；Reader 未打开时保持 undefined，不发起后台加载。 */
export async function readerAgentPDFPageHint(
  host: ZoteroLike,
  target: AgentPDFTarget,
  signal: AbortSignal,
): Promise<{ pageIndex: number; pageLabel: string; pageCount: number } | null> {
  if (target.kind !== 'zotero') return null
  try {
    signal.throwIfAborted()
    await currentAttachment(host as PDFHost, target)
    const reader = liveReader(host as PDFHost, target)
    const viewer = reader?.frame.PDFViewerApplication?.pdfViewer
    const pageNumber = viewer?.currentPageNumber
    if (!reader || !Number.isSafeInteger(pageNumber) || pageNumber! < 1 || pageNumber! > reader.pdf.numPages) return null
    const labels = await new Promise<string[]>(resolve => {
      let settled = false
      const finish = (value: string[]) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        resolve(value)
      }
      const abort = () => finish([])
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) {
        abort()
        return
      }
      void readPDFPageLabels(reader.pdf as never).then(
        value => finish(value),
        () => finish([]),
      )
    })
    signal.throwIfAborted()
    return {
      pageIndex: pageNumber! - 1,
      pageLabel: labels[pageNumber! - 1] || String(pageNumber),
      pageCount: reader.pdf.numPages,
    }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof AgentPDFError) return null
    return null
  }
}
