/** 按需 PDF 后台读取：复用同身份 Reader，否则使用打包 PDF.js；只返回请求页。 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { ZoteroLike } from './runtime'
import { checkCancelled, readPDFTextPage, textPage, validateDocument, type DocumentHost, type DocumentIdentity, type PdfParagraph, type PdfRect } from './pdf-document'
import { inspectLocalPDF, inspectPDFData, readPDFOutlineWithPages, readPDFPageLabels, type PDFOutlineEntry } from './pdf-outline-source'
import { uiText } from './ui-preferences'

export type AgentPDFTarget =
  | ({ kind: 'zotero' } & DocumentIdentity)
  | { kind: 'upload'; name: string; bytes: Uint8Array }

export type AgentPDFInspection = {
  pageCount: number
  pageLabels: string[]
  outline: PDFOutlineEntry[]
}

export type AgentPDFParagraph = {
  text: string
  rects: PdfRect[]
}

export type AgentPDFPage = {
  pageIndex: number
  pageLabel: string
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
  textUnavailablePages: number[]
  totalScanned: number
}

type ReaderPDF = {
  itemID: number
  _iframeWindow?: { closed?: boolean; document?: Document; PDFViewerApplication?: { pdfDocument?: PDFDocumentProxy } }
}

type PDFHost = ZoteroLike & {
  Reader?: {
    _readers?: ReaderPDF[]
    open?(itemID: number, location?: unknown): Promise<unknown>
  }
  Items?: { get?(id: number): unknown }
}

export class AgentPDFError extends Error {
  constructor(message: string, readonly code: 'PDF_UNAVAILABLE' | 'PDF_VERSION_CHANGED' | 'PDF_ENCRYPTED' | 'PDF_RENDER_UNAVAILABLE' | 'PDF_IMAGE_TOO_LARGE') {
    super(message)
    this.name = 'AgentPDFError'
  }
}

function mainDocument(host: ZoteroLike) {
  const doc = host.getMainWindow?.()?.document
  if (!doc) throw new AgentPDFError(uiText('PDF 后台读取不可用。', 'Background PDF reading is unavailable.'), 'PDF_RENDER_UNAVAILABLE')
  return doc
}

function liveReader(host: PDFHost, target: Extract<AgentPDFTarget, { kind: 'zotero' }>) {
  const reader = host.Reader?._readers?.find(value => value.itemID === target.itemID && !value._iframeWindow?.closed)
  const pdf = reader?._iframeWindow?.PDFViewerApplication?.pdfDocument
  const doc = reader?._iframeWindow?.document
  return pdf && doc ? { pdf: ((pdf as PDFDocumentProxy & { wrappedJSObject?: PDFDocumentProxy }).wrappedJSObject ?? pdf), doc } : null
}

async function attachmentPath(host: PDFHost, target: Extract<AgentPDFTarget, { kind: 'zotero' }>) {
  try {
    const item = await host.Items?.get?.(target.itemID) as {
      id?: number
      key?: string
      libraryID?: number
      deleted?: boolean
      getFilePathAsync?(): Promise<string | false>
      getFilePath?(): string | false
      attachmentModificationTime?: number | Promise<number | null>
    } | undefined
    if (!item || item.deleted || item.id !== target.itemID || item.key !== target.itemKey || item.libraryID !== target.libraryID) {
      throw new AgentPDFError(uiText('PDF 附件身份已变化，请重新关联。', 'The PDF attachment identity changed. Link it again.'), 'PDF_VERSION_CHANGED')
    }
    if (target.modificationTime !== undefined) {
      const modified = await item.attachmentModificationTime
      if (typeof modified === 'number' && modified !== target.modificationTime) {
        throw new AgentPDFError(uiText('PDF 文件版本已变化，请重新关联。', 'The PDF file version changed. Link it again.'), 'PDF_VERSION_CHANGED')
      }
    }
    const path = typeof item.getFilePathAsync === 'function'
      ? await item.getFilePathAsync()
      : typeof item.getFilePath === 'function'
        ? item.getFilePath()
        : false
    if (!path) throw new AgentPDFError(uiText('PDF 原文件缺失，请确认附件已下载。', 'The original PDF is missing. Check that the attachment is downloaded.'), 'PDF_UNAVAILABLE')
    return path
  } catch (error) {
    if (error instanceof AgentPDFError) throw error
    throw new AgentPDFError(uiText('PDF 原文件不可用；文件可能缺失、加密或未下载。', 'The original PDF is unavailable. It may be missing, encrypted or not downloaded.'), 'PDF_UNAVAILABLE')
  }
}

async function withAgentPDF<T>(
  host: ZoteroLike,
  target: AgentPDFTarget,
  signal: AbortSignal,
  use: (pdf: PDFDocumentProxy, doc: Document, source: 'reader' | 'background') => Promise<T>,
): Promise<T> {
  signal.throwIfAborted()
  if (target.kind === 'upload') {
    return inspectPDFData(host, target.bytes, signal, async pdf => use(pdf as PDFDocumentProxy, mainDocument(host), 'background'))
  }
  await validateDocument(host as unknown as DocumentHost, target)
  const pdfHost = host as PDFHost
  const reader = liveReader(pdfHost, target)
  if (reader) {
    try {
      await validateDocument(host as unknown as DocumentHost, target)
      return await use(reader.pdf, reader.doc, 'reader')
    } catch (error) {
      if (error instanceof AgentPDFError || signal.aborted) throw error
      // A stale Reader realm can fail while the file itself remains valid; fall back to a background copy.
    }
  }
  const path = await attachmentPath(pdfHost, target)
  return inspectLocalPDF(host, path, signal, async (pdf, native) => {
    try {
      return await use(pdf as PDFDocumentProxy, mainDocument(host), 'background')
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
    throw new AgentPDFError(uiText('PDF 已加密，无法读取。', 'The PDF is encrypted and cannot be read.'), 'PDF_ENCRYPTED')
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

async function pageText(pdf: PDFDocumentProxy, pageNumber: number, label: string): Promise<AgentPDFPage> {
  try {
    const raw = await readPDFTextPage(pdf as never, pageNumber - 1)
    const parsed = textPage(raw.chars, pageNumber - 1, label)
    const paragraphs = parsed.paragraphs.flatMap(paragraphBlocks)
    return {
      pageIndex: pageNumber - 1,
      pageLabel: label,
      paragraphs,
      textAvailable: paragraphs.length > 0,
      ...(parsed.warning ? { warning: parsed.warning } : {}),
    }
  } catch {
    return { pageIndex: pageNumber - 1, pageLabel: label, paragraphs: [], textAvailable: false, warning: uiText('本页文字无法读取。', 'This page text could not be read.') }
  }
}

export async function readAgentPDFPages(
  host: ZoteroLike,
  target: AgentPDFTarget,
  pages: readonly number[],
  signal: AbortSignal,
): Promise<AgentPDFPage[]> {
  try {
    return await withAgentPDF(host, target, signal, async (pdf, _doc) => {
      const labels = await readPDFPageLabels(pdf as never)
      const result: AgentPDFPage[] = []
      for (const pageNumber of [...new Set(pages)]) {
        checkCancelled(signal)
        if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
          throw new AgentPDFError(uiText('请求的页码超出 PDF 范围。', 'The requested page is outside this PDF.'), 'PDF_UNAVAILABLE')
        }
        const label = labels[pageNumber - 1] || String(pageNumber)
        result.push(await pageText(pdf, pageNumber, label))
      }
      return result
    })
  } catch (error) {
    return pageError(error)
  }
}

function searchTerms(query: string) {
  const normalized = query.normalize('NFKC').toLocaleLowerCase()
  const words = normalized.match(/[\p{L}\p{N}_-]{2,}/gu) ?? []
  return [...new Set([normalized.trim(), ...words].filter(value => value.length >= 2))].slice(0, 24)
}

function excerpt(text: string, query: string) {
  const normalized = text.toLocaleLowerCase()
  const value = query.toLocaleLowerCase()
  const index = value ? normalized.indexOf(value) : -1
  if (index < 0) return text.slice(0, 260)
  const start = Math.max(0, index - 100)
  return `${start ? '…' : ''}${text.slice(start, Math.min(text.length, index + value.length + 140))}${index + value.length + 140 < text.length ? '…' : ''}`.trim()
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
    return await withAgentPDF(host, target, signal, async (pdf, _doc) => {
      const labels = await readPDFPageLabels(pdf as never)
      const label = (pageIndex: number) => labels[pageIndex] || String(pageIndex + 1)
      const outline = await readPDFOutlineWithPages(pdf as never)
      const terms = searchTerms(query)
      const outlinePages: number[] = []
      const walk = (entries: PDFOutlineEntry[]) => {
        for (const entry of entries) {
          if (entry.pageIndex !== undefined && terms.some(term => entry.title.normalize('NFKC').toLocaleLowerCase().includes(term))) outlinePages.push(entry.pageIndex)
          walk(entry.items)
        }
      }
      walk(outline)
      const preferred = [
        ...(options.preferredPage !== undefined ? [options.preferredPage] : []),
        ...outlinePages,
      ].filter(index => index >= 0 && index < pdf.numPages)
      const ordered = [...new Set([...preferred, ...Array.from({ length: pdf.numPages }, (_, index) => index)])]
        .slice(0, Math.max(0, options.maxPages))
      const hits: AgentPDFSearchHit[] = []
      const scannedPages: number[] = []
      const textUnavailablePages: number[] = []
      const seen = new Set<number>()
      for (const pageIndex of ordered) {
        checkCancelled(signal)
        if (seen.has(pageIndex)) continue
        seen.add(pageIndex)
        scannedPages.push(pageIndex + 1)
        const page = await pageText(pdf, pageIndex + 1, label(pageIndex))
        if (!page.paragraphs.length) textUnavailablePages.push(pageIndex + 1)
        for (const paragraph of page.paragraphs) {
          const normalized = paragraph.text.normalize('NFKC').toLocaleLowerCase()
          if (!terms.some(term => normalized.includes(term))) continue
          hits.push({ pageIndex, pageLabel: page.pageLabel, text: excerpt(paragraph.text, query), rects: paragraph.rects })
          if (hits.length >= 8) break
        }
        if (hits.length >= 8) break
      }
      return { hits, scannedPages, textUnavailablePages: textUnavailablePages.slice(0, 40), totalScanned: scannedPages.length }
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
    throw new AgentPDFError(uiText('页图超过 2 MiB，无法发送。', 'The page image exceeds 2 MiB and cannot be sent.'), 'PDF_IMAGE_TOO_LARGE')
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
        throw new AgentPDFError(uiText('请求的页码超出 PDF 范围。', 'The requested page is outside this PDF.'), 'PDF_UNAVAILABLE')
      }
      const page = await pdf.getPage(pageNumber)
      const image = await renderPageImage(page, doc, signal)
      return { ...image, pageLabel }
    })
  } catch (error) {
    return pageError(error)
  }
}
