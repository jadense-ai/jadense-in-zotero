import { chromeContentUrl } from './chrome-registration'
import type { OutlineTitle } from './pdf-outline-translation'
import type { ZoteroLike } from './runtime'

type PDFModule = Pick<typeof import('pdfjs-dist'), 'getDocument'> & {
  PDFWorker: new(options: { port: Worker }) => import('pdfjs-dist').PDFWorker
}
type LoadPDF = (native: boolean) => Promise<PDFModule>
type OutlineWindow = Window & typeof globalThis & {
  wrappedJSObject?: OutlineWindow
  __jadenseLoadOutlinePDF?: LoadPDF
}
type FilePlatform = { IOUtils?: { read(path: string): Promise<Uint8Array> } }
type LocalPDF = Awaited<ReturnType<PDFModule['getDocument']>['promise']> & {
  getOutline2?(): Promise<unknown>
}
type RawOutline = { title?: unknown; items?: unknown }
export type PDFOutlineEntry = {
  title: string
  pageIndex?: number
  items: PDFOutlineEntry[]
}

const NATIVE_PDF = 'resource://zotero/reader/pdf/'
const bridges = new WeakMap<Document, Promise<LoadPDF>>()

/** PDF.js and its DOM/worker APIs live in the main window realm. */
function outlineLoader(win: OutlineWindow): Promise<LoadPDF> {
  const doc = win.document
  const cached = bridges.get(doc)
  if (cached) return cached
  const loaded = new Promise<LoadPDF>((resolve, reject) => {
    const script = doc.createElementNS('http://www.w3.org/1999/xhtml', 'script') as HTMLScriptElement
    const unavailable = () => settle()
    const settle = (loader?: LoadPDF) => {
      win.removeEventListener('unload', unavailable)
      script.remove()
      if (loader) resolve(loader)
      else reject(new Error('PDF outline parser unavailable'))
    }
    script.type = 'module'
    script.src = chromeContentUrl('pdf-outline-loader.mjs')
    script.onload = () => settle((win.wrappedJSObject ?? win).__jadenseLoadOutlinePDF)
    script.onerror = unavailable
    win.addEventListener('unload', unavailable, { once: true })
    doc.documentElement.append(script)
  }).catch(error => { bridges.delete(doc); throw error })
  bridges.set(doc, loaded)
  return loaded
}

function interruption() {
  let reject!: (reason: unknown) => void
  const promise = new Promise<never>((_, fail) => { reject = fail })
  return { promise, reject }
}

function untilAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const stop = interruption()
  const abort = () => stop.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  return Promise.race([promise, stop.promise]).finally(() => signal.removeEventListener('abort', abort))
}

/** Copy only titles and hierarchy. Paths, links, destinations and PDF bytes stay local. */
function outlineTitles(raw: unknown): OutlineTitle[] {
  if (!Array.isArray(raw)) return []
  const result: OutlineTitle[] = []
  const groups = [{ rows: raw as RawOutline[], output: result }]
  for (const { rows, output } of groups) {
    for (const row of rows) {
      if (!row || typeof row.title !== 'string') continue
      const items: OutlineTitle[] = []
      output.push({ title: row.title, items })
      if (Array.isArray(row.items)) groups.push({ rows: row.items, output: items })
    }
  }
  return result
}

async function withLocalPDF<T>(win: OutlineWindow, pdfjs: PDFModule, native: boolean, bytes: Uint8Array, signal: AbortSignal,
  inspect: (pdf: LocalPDF, native: boolean) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const winRealm = win.wrappedJSObject ?? win
  const workerBase = native ? `${NATIVE_PDF}build/` : chromeContentUrl('pdfjs/')
  const dataBase = native ? `${NATIVE_PDF}web/` : workerBase
  const port = new winRealm.Worker(`${workerBase}pdf.worker.mjs`, { type: 'module' })
  const interrupted = interruption()
  const abort = () => interrupted.reject(signal.reason)
  const unavailable = () => interrupted.reject(new Error('Local PDF worker unavailable'))
  signal.addEventListener('abort', abort, { once: true })
  win.addEventListener('unload', unavailable, { once: true })
  port.addEventListener('error', unavailable, { once: true })
  let worker: InstanceType<PDFModule['PDFWorker']> | undefined
  let task: ReturnType<PDFModule['getDocument']> | undefined
  try {
    worker = new pdfjs.PDFWorker({ port })
    task = pdfjs.getDocument({
      data: new winRealm.Uint8Array(bytes),
      worker,
      isEvalSupported: false,
      useSystemFonts: true,
      cMapUrl: `${dataBase}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${dataBase}standard_fonts/`,
      ...(native ? { wasmUrl: `${dataBase}wasm/` } : {}),
    })
    const pdf = await Promise.race([task.promise, interrupted.promise]) as LocalPDF
    return await Promise.race([inspect(pdf, native), interrupted.promise])
  } finally {
    try {
      if (task) await Promise.race([task.destroy(), interrupted.promise])
    } catch { /* The worker may already have exited or the task may have been cancelled. */ }
    finally {
      signal.removeEventListener('abort', abort)
      win.removeEventListener('unload', unavailable)
      port.removeEventListener('error', unavailable)
      try { worker?.destroy() } finally { port.terminate() }
    }
    signal.throwIfAborted()
  }
}

/** Reads a local PDF in a worker without opening a Zotero reader. */
export async function inspectLocalPDF<T>(host: ZoteroLike, path: string, signal: AbortSignal, inspect: (pdf: LocalPDF, native: boolean) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const win = host.getMainWindow?.() as OutlineWindow | null | undefined
  const io = (globalThis as FilePlatform).IOUtils ?? (win as FilePlatform | undefined)?.IOUtils
  if (!win || win.closed || !io) throw new Error('PDF outline parser unavailable')
  const loader = await untilAbort(outlineLoader(win), signal)
  const bytes = await untilAbort(io.read(path), signal)
  try {
    const pdfjs = await untilAbort(loader(true), signal)
    return await withLocalPDF(win, pdfjs, true, bytes, signal, inspect)
  } catch (error) {
    signal.throwIfAborted()
    if (win.closed || (error as { name?: string } | null)?.name === 'PasswordException') throw error
    const pdfjs = await untilAbort(loader(false), signal)
    return withLocalPDF(win, pdfjs, false, bytes, signal, inspect)
  }
}

/** Parse in-memory bytes from a chat upload without writing a path or opening a Reader. */
export async function inspectPDFData<T>(host: ZoteroLike, bytes: Uint8Array, signal: AbortSignal, inspect: (pdf: LocalPDF, native: boolean) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const win = host.getMainWindow?.() as OutlineWindow | null | undefined
  if (!win || win.closed) throw new Error('PDF parser unavailable')
  const loader = await untilAbort(outlineLoader(win), signal)
  const copy = new Uint8Array(bytes)
  try {
    const pdfjs = await untilAbort(loader(true), signal)
    return await withLocalPDF(win, pdfjs, true, copy, signal, inspect)
  } catch (error) {
    signal.throwIfAborted()
    if (win.closed || (error as { name?: string } | null)?.name === 'PasswordException') throw error
    const pdfjs = await untilAbort(loader(false), signal)
    return withLocalPDF(win, pdfjs, false, copy, signal, inspect)
  }
}

export async function readPDFOutline(host: ZoteroLike, path: string, signal: AbortSignal): Promise<OutlineTitle[]> {
  return inspectLocalPDF(host, path, signal, async (pdf, native) => {
    // Zotero desktop's parser also recognizes section headings in PDFs without bookmarks.
    if (native && pdf.getOutline2) {
      const outline = await pdf.getOutline2()
      if (Array.isArray(outline)) return outlineTitles(outline)
    }
    const titles = outlineTitles(await pdf.getOutline())
    // Match the desktop reader's handling of a single bookmark wrapping the outline.
    return titles.length === 1 && titles[0].items.length > 1 ? titles[0].items : titles
  })
}

async function resolveOutlinePage(pdf: LocalPDF, destination: unknown): Promise<number | undefined> {
  let value = destination
  try {
    if (typeof value === 'string') value = await pdf.getDestination(value)
    if (!Array.isArray(value) || !value.length) return undefined
    const reference = value[0]
    if (typeof reference === 'number' && Number.isSafeInteger(reference) && reference >= 0) return reference
    if (typeof reference !== 'object' || reference === null) return undefined
    const index = await pdf.getPageIndex(reference)
    return Number.isSafeInteger(index) && index >= 0 ? index : undefined
  } catch {
    return undefined
  }
}

/** Outline titles and physical destinations only; URLs and file paths remain local and unused. */
export async function readPDFOutlineWithPages(pdf: LocalPDF): Promise<PDFOutlineEntry[]> {
  let raw: unknown = null
  try { raw = await pdf.getOutline() } catch { /* Native parser may expose only getOutline2. */ }
  if (!Array.isArray(raw)) {
    try { raw = await pdf.getOutline2?.() } catch { return [] }
  }
  if (!Array.isArray(raw)) return []

  const read = async (rows: unknown[], depth: number): Promise<PDFOutlineEntry[]> => {
    const result: PDFOutlineEntry[] = []
    for (const candidate of rows.slice(0, 120)) {
      if (!candidate || typeof candidate !== 'object' || result.length >= 120) continue
      const row = candidate as RawOutline & { dest?: unknown }
      if (typeof row.title !== 'string' || !row.title.trim()) continue
      const pageIndex = await resolveOutlinePage(pdf, row.dest)
      const items = depth < 7 && Array.isArray(row.items) ? await read(row.items, depth + 1) : []
      result.push({ title: row.title.trim().slice(0, 240), ...(pageIndex !== undefined ? { pageIndex } : {}), items })
    }
    return result
  }
  const outline = await read(raw, 0)
  return outline.length === 1 && outline[0].items.length > 1 ? outline[0].items : outline
}

export async function readPDFPageLabels(pdf: LocalPDF): Promise<string[]> {
  try {
    const labels = await pdf.getPageLabels?.()
    return Array.isArray(labels)
      ? labels.map((value, index) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : String(index + 1))
      : []
  } catch {
    return []
  }
}
