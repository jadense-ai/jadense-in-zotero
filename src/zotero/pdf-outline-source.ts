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
type RawOutline = { title?: unknown; items?: unknown }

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

async function extractOutline(win: OutlineWindow, pdfjs: PDFModule, native: boolean, bytes: Uint8Array, signal: AbortSignal): Promise<OutlineTitle[]> {
  signal.throwIfAborted()
  const winRealm = win.wrappedJSObject ?? win
  const workerBase = native ? `${NATIVE_PDF}build/` : chromeContentUrl('pdfjs/')
  const dataBase = native ? `${NATIVE_PDF}web/` : workerBase
  const port = new winRealm.Worker(`${workerBase}pdf.worker.mjs`, { type: 'module' })
  const interrupted = interruption()
  const abort = () => interrupted.reject(signal.reason)
  const unavailable = () => interrupted.reject(new Error('PDF outline worker unavailable'))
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
    const pdf = await Promise.race([task.promise, interrupted.promise]) as Awaited<typeof task.promise> & {
      getOutline2?(): Promise<unknown>
    }
    // Zotero desktop's parser also recognizes section headings in PDFs without bookmarks.
    if (native && pdf.getOutline2) {
      const outline = await Promise.race([pdf.getOutline2(), interrupted.promise])
      if (Array.isArray(outline)) return outlineTitles(outline)
    }
    const titles = outlineTitles(await Promise.race([pdf.getOutline(), interrupted.promise]))
    // Match the desktop reader's handling of a single bookmark wrapping the outline.
    return titles.length === 1 && titles[0].items.length > 1 ? titles[0].items : titles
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

/** Reads the local attachment without opening any Zotero reader. */
export async function readPDFOutline(host: ZoteroLike, path: string, signal: AbortSignal): Promise<OutlineTitle[]> {
  signal.throwIfAborted()
  const win = host.getMainWindow?.() as OutlineWindow | null | undefined
  const io = (globalThis as FilePlatform).IOUtils ?? (win as FilePlatform | undefined)?.IOUtils
  if (!win || win.closed || !io) throw new Error('PDF outline parser unavailable')
  const loader = await untilAbort(outlineLoader(win), signal)
  const bytes = await untilAbort(io.read(path), signal)
  try {
    const pdfjs = await untilAbort(loader(true), signal)
    return await extractOutline(win, pdfjs, true, bytes, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (win.closed || (error as { name?: string } | null)?.name === 'PasswordException') throw error
    const pdfjs = await untilAbort(loader(false), signal)
    return extractOutline(win, pdfjs, false, bytes, signal)
  }
}
