/** 完整 PDF 文字层适配：逐页保留原文、行与坐标，供全文翻译和参考文献使用，不执行抽样或句子过滤。 */
import { uiText } from "./ui-preferences"

export type PdfRect = [number, number, number, number]
export type PdfLine = { id: string; text: string; pageIndex: number; pageLabel: string; rects: PdfRect[]; paragraphEnd?: boolean; fontSize?: number }
export type PdfParagraph = PdfLine & { lineIDs: string[]; heading?: boolean; formulas?: Record<string, string>; sourceRange?: { start: number; end: number }; locations?: Array<{ pageIndex: number; pageLabel: string; rects: PdfRect[] }> }
export type DocumentIdentity = { itemID: number; libraryID: number; itemKey: string; title: string; modificationTime?: number; literature?: import('./document-identity').LiteratureIdentity }
export type DocumentPage = { pageIndex: number; pageLabel: string; paragraphs: PdfParagraph[]; lines: PdfLine[]; warning?: string; layoutWarning?: string; viewBox?: number[]; excludedLines?: PdfLine[]; continuationFrom?: number[] }
export type PdfTextDocument = { source: DocumentIdentity; pages: DocumentPage[]; ocrVersion?: number; ocr?: { engine: string; model: string; fingerprint: string; version: number } }
type Char = { c: string; rect?: number[]; inlineRect?: number[]; fontSize?: number; ignorable?: boolean; spaceAfter?: boolean; lineBreakAfter?: boolean; paragraphBreakAfter?: boolean }
type Item = { id: number; libraryID: number; key: string; deleted?: boolean; parentItem?: Item; getField?(key: string): unknown; isPDFAttachment?(): boolean; attachmentModificationTime?: number | Promise<number | null> }
type View = { initializedPromise?: Promise<unknown>; _ensureBasicPageData?(page: number): Promise<void>; _pdfPages?: Record<number, { chars: Char[]; viewBox?: number[] }>; _iframeWindow?: { JSON?: Pick<JSON, 'stringify'>; PDFViewerApplication?: { pdfDocument?: { numPages: number; getPageLabels?(): Promise<string[] | null> } } } }
type Reader = { itemID: number; _initPromise?: Promise<unknown>; _iframeWindow?: Window; navigate?(location: unknown): unknown; _internalReader?: { _primaryView?: View; navigate?(location: unknown, options?: unknown): unknown } }
export type TextLayerPDF = { getPage?(page: number): Promise<{ view?: number[]; getTextContent(): Promise<{ items: Array<{ str?: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean }> }> }> }

/** 在 Reader realm 一次序列化字形，避免逐字/矩形运算反复经过 Gecko 跨域包装；不可用时沿用原数组。 */
export function snapshotPDFChars<T extends Char>(chars: T[], win?: { JSON?: Pick<JSON, 'stringify'> }): T[] {
  try {
    if (win?.JSON) {
      const copy: T[] = JSON.parse(win.JSON.stringify(chars))
      if (Array.isArray(copy)) return copy
    }
  } catch { /* 快照优化不可用时不丢弃可读文字或阻断提取。 */ }
  return chars
}

/** 同一文本行的字符应共享基线；明显错行、跨栏回顶或水平大间隙时另起矩形。 */
export function shouldBreakLineRect(line: PdfRect, last: PdfRect, next: PdfRect): boolean {
  const lastHeight = last[3] - last[1], nextHeight = next[3] - next[1]
  const charMaxHeight = Math.max(lastHeight, nextHeight)
  const charMinHeight = Math.min(lastHeight, nextHeight)
  if (!(charMaxHeight > 0 && charMinHeight > 0)) return false
  const lastWidth = last[2] - last[0], nextWidth = next[2] - next[0]
  const charMaxWidth = Math.max(lastWidth, nextWidth)
  const charMinWidth = Math.min(lastWidth, nextWidth)
  const overlapY = Math.min(last[3], next[3]) - Math.max(last[1], next[1])
  const overlapX = Math.min(last[2], next[2]) - Math.max(last[0], next[0])
  const gapY = Math.max(0, Math.max(next[1] - last[3], last[1] - next[3]))
  // 竖排边注和 90°/270° 旋转文字沿 Y 轴连续堆叠且 X 轴高度重叠；不依赖累计行高，防止吞并相邻竖列。
  const verticalRun = charMinWidth > 0
    && overlapX >= charMinWidth * .5
    && Math.abs(next[0] - last[0]) <= charMaxWidth * .35
    && Math.abs(next[0] - line[0]) <= charMaxWidth * .35
    && line[2] - line[0] <= charMaxWidth * 2
    && gapY <= charMaxWidth * 1.5
  if (!verticalRun && Math.abs(next[1] - last[1]) > charMaxHeight * .7 && overlapY < charMinHeight * .25) return true
  if (!verticalRun && next[0] < last[0] - 2
    && next[0] < line[0] + Math.max(20, (line[2] - line[0]) / 2)
    && Math.abs(next[1] - last[1]) > charMaxHeight * .35) return true
  return next[0] - last[2] > Math.max(24, charMaxHeight * 2.5)
}

function textLayerCharWidth(char: string) {
  if (/\s/u.test(char)) return .35
  if (/[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\u3000-\u303f]/u.test(char)) return 1
  return .55
}

function textLayerRect(
  transform: number[], width: number, height: number, advanceStart: number, advanceWidth: number,
): PdfRect | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  const alongLength = Math.hypot(transform[0], transform[1])
  const upLength = Math.hypot(transform[2], transform[3])
  if (!(alongLength > 0 && upLength > 0)) return undefined
  const alongX = transform[0] / alongLength, alongY = transform[1] / alongLength
  const upX = transform[2] / upLength, upY = transform[3] / upLength
  const baseX = transform[4] + alongX * advanceStart
  const baseY = transform[5] + alongY * advanceStart
  const points = [
    [baseX - upX * height * .2, baseY - upY * height * .2],
    [baseX + upX * height * .85, baseY + upY * height * .85],
    [baseX + alongX * advanceWidth - upX * height * .2, baseY + alongY * advanceWidth - upY * height * .2],
    [baseX + alongX * advanceWidth + upX * height * .85, baseY + alongY * advanceWidth + upY * height * .85],
  ]
  return [
    Math.min(...points.map(point => point[0])),
    Math.min(...points.map(point => point[1])),
    Math.max(...points.map(point => point[0])),
    Math.max(...points.map(point => point[1])),
  ]
}

/** 原生 chars 不可用时直接读取 PDF.js 文字层；坐标来自原始文本块，不启动 OCR。 */
export async function readPDFTextPage(pdf: TextLayerPDF, pageIndex: number) {
  const page = await pdf.getPage?.(pageIndex + 1)
  if (!page) throw new Error('PDF text layer unavailable')
  const content = await page.getTextContent()
  const chars: Char[] = content.items.flatMap((item): Char[] => {
    if (typeof item.str !== 'string') return []
    const transform = item.transform, height = item.height ?? (transform ? Math.hypot(transform[2], transform[3]) : 0)
    const width = item.width ?? 0
    if (!transform?.length || transform.length < 6 || !(width > 0) || !(height > 0)) {
      return [{ c: item.str, spaceAfter: true, lineBreakAfter: item.hasEOL, fontSize: height }]
    }
    const glyphs = Array.from(item.str)
    if (!glyphs.length) {
      return [{ c: item.str, spaceAfter: true, lineBreakAfter: item.hasEOL, fontSize: height }]
    }
    const weights = glyphs.map(textLayerCharWidth)
    const totalWeight = weights.reduce((sum, value) => sum + value, 0)
    let advance = 0
    return glyphs.map((glyph, index) => {
      const advanceWidth = totalWeight > 0 ? width * weights[index] / totalWeight : width / glyphs.length
      const rect = textLayerRect(transform, width, height, advance, advanceWidth)
      advance += advanceWidth
      return {
        c: glyph,
        rect,
        spaceAfter: index === glyphs.length - 1 && !item.hasEOL && !/\s/u.test(glyph),
        lineBreakAfter: index === glyphs.length - 1 ? item.hasEOL : undefined,
        fontSize: height,
      }
    })
  })
  return { chars, viewBox: page.view }
}
export type DocumentHost = { Items?: { get?(id: number): unknown }; Reader?: { _readers?: Reader[]; open?(id: number, location?: unknown): Promise<Reader | undefined> } }

/** Zotero 关闭窗口后可能暂留 Reader/Xray 对象；一个失效窗口不能阻断其他附件。 */
export function isLiveDocumentReader(reader: { _iframeWindow?: { closed?: boolean }; _isTabClosed?: boolean }) {
  try { return !reader._isTabClosed && !reader._iframeWindow?.closed } catch { return false }
}

export function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException(uiText('pdf-document.task-paused'), "AbortError")
}

async function checkedItem(host: DocumentHost, identity: number | DocumentIdentity): Promise<Item> {
  const id = typeof identity === "number" ? identity : identity.itemID
  const item = await host.Items?.get?.(id) as Item | undefined
  if (!item || item.deleted || item.id !== id || !item.key || !Number.isInteger(item.libraryID) || !item.isPDFAttachment?.()) {
    throw new Error(uiText('pdf-document.the-pdf-attachment-is-unavailable'))
  }
  if (typeof identity !== "number" && (item.libraryID !== identity.libraryID || item.key !== identity.itemKey
    || (identity.modificationTime !== undefined && await item.attachmentModificationTime !== identity.modificationTime))) {
    throw new Error(uiText('pdf-document.the-pdf-identity-or-version-changed-extract'))
  }
  return item
}

export async function validateDocument(host: DocumentHost, source: DocumentIdentity) { await checkedItem(host, source) }

/** 仅在左右栏各有多行且垂直范围重叠时重排；跨栏标题分隔阅读区域，无坐标保持宿主顺序。 */
export function orderColumnLines(lines: PdfLine[]): PdfLine[] {
  const positioned = lines.filter(line => line.rects.length)
  if (positioned.length !== lines.length || lines.length < 4) return lines
  const leftEdge = Math.min(...positioned.map(line => line.rects[0][0]))
  const rightEdge = Math.max(...positioned.map(line => line.rects[0][2]))
  const middle = (leftEdge + rightEdge) / 2
  const left = positioned.filter(line => line.rects[0][2] < middle)
  const right = positioned.filter(line => line.rects[0][0] > middle)
  if (left.length < 2 || right.length < 2) return lines
  const y = (line: PdfLine) => line.rects[0][3]
  if (Math.min(...left.map(y)) > Math.max(...right.map(y)) || Math.min(...right.map(y)) > Math.max(...left.map(y))) return lines
  const columns = new Set([...left, ...right])
  const separators = positioned.filter(line => !columns.has(line)).sort((a, b) => y(b) - y(a))
  const result: PdfLine[] = []; let upper = Infinity
  for (const separator of [...separators, undefined]) {
    const lower = separator ? y(separator) : -Infinity
    for (const column of [left, right]) result.push(...column.filter(line => y(line) <= upper && y(line) > lower).sort((a, b) => y(b) - y(a)))
    if (separator) result.push(separator)
    upper = lower
  }
  return result
}

function rectangle(value?: number[]): value is PdfRect {
  return Boolean(value?.length === 4 && value.every(Number.isFinite) && value[2] > value[0] && value[3] > value[1])
}

/** 原生 chars 顺序优先；同一行的有效坐标合并，无坐标文字仍完整保留。 */
export function textPage(chars: Char[], pageIndex: number, pageLabel: string, options: { lineEvidence?: boolean } = {}): DocumentPage {
  const lines: PdfLine[] = []
  const incompleteLines: PdfLine[] = []
  let missingGlyph = false
  let text = "", start = 0
  let bounds: PdfRect | undefined
  let sizes: number[] = [], lastRect: PdfRect | undefined
  const flush = (end: boolean) => {
    sizes.sort((a, b) => a - b)
    if (text.trim()) {
      const line: PdfLine = { id: `p${pageIndex}-c${start}`, text: text.trim(), pageIndex, pageLabel, rects: bounds ? [bounds] : [], paragraphEnd: end, ...(sizes.length ? { fontSize: sizes[Math.floor(sizes.length / 2)] } : {}) }
      lines.push(line)
      if (missingGlyph) incompleteLines.push(line)
    }
    missingGlyph = false
    text = ""; bounds = undefined; sizes = []; lastRect = undefined
  }
  chars.forEach((char, index) => {
    if (typeof char.c !== "string") return
    const rect = rectangle(char.inlineRect) ? char.inlineRect : char.rect
    if (char.ignorable) {
      // PDF.js 会把行尾连字符标为 ignorable，但该字符仍可能携带唯一的换行标记。
      if (text && /[-‐\u00ad]/u.test(char.c)) {
        text += "\u00ad"
        if (options.lineEvidence && !rectangle(rect)) missingGlyph = true
      }
      if (char.lineBreakAfter || char.paragraphBreakAfter) flush(Boolean(char.paragraphBreakAfter))
      return
    }
    // 字符级几何补足缺失的换行标记，不让数行文字聚成一个“巨大字号”的框。
    if (bounds && lastRect && rectangle(rect) && shouldBreakLineRect(bounds, lastRect, rect)) flush(false)
    if (!text) start = index
    text += char.c
    if (rectangle(rect)) bounds = bounds ? [Math.min(bounds[0], rect[0]), Math.min(bounds[1], rect[1]), Math.max(bounds[2], rect[2]), Math.max(bounds[3], rect[3])] : [...rect]
    if (rectangle(rect)) { lastRect = rect; sizes.push(typeof char.fontSize === "number" && char.fontSize > 0 ? char.fontSize : rect[3] - rect[1]) }
    else if (options.lineEvidence && char.c.trim()) missingGlyph = true
    if (char.paragraphBreakAfter || char.lineBreakAfter || char.c.includes("\n")) flush(Boolean(char.paragraphBreakAfter))
    else if (char.spaceAfter) text += " "
  })
  flush(true)
  const paragraphs: PdfParagraph[] = []
  let group: PdfLine[] = []
  const paragraph = () => {
    if (!group.length) return
    paragraphs.push({ ...group[0], text: group.map(line => line.text).join("\n"), rects: group.flatMap(line => line.rects), lineIDs: group.map(line => line.id) })
    group = []
  }
  const ordered = orderColumnLines(lines)
  // 局部坐标可辅助分栏排序，但不能用来高亮一整行证据。
  for (const line of incompleteLines) line.rects = []
  for (const line of ordered) {
    const previous = group.at(-1)
    if (previous?.rects[0] && line.rects[0] && line.rects[0][3] > previous.rects[0][3] + 4) paragraph()
    group.push(line); if (line.paragraphEnd) paragraph()
  }
  paragraph()
  return { pageIndex, pageLabel, lines: ordered, paragraphs, ...(!lines.length ? { warning: uiText('pdf-document.no-extractable-text-blank-or-scanned-page') } : {}) }
}

export async function readTextDocument(host: DocumentHost, itemID: number, signal?: AbortSignal, onPage?: (page: DocumentPage, total: number) => void | Promise<void>, resumePages: readonly DocumentPage[] = []): Promise<PdfTextDocument> {
  checkCancelled(signal)
  const item = await checkedItem(host, itemID)
  const source: DocumentIdentity = { itemID, libraryID: item.libraryID, itemKey: item.key, title: String(item.parentItem?.getField?.("title") || item.getField?.("title") || "PDF") }
  try { const value = await item.attachmentModificationTime; if (typeof value === "number") source.modificationTime = value } catch { /* 文件版本不可用时仍允许提取。 */ }
  const reader = host.Reader?._readers?.find(row => isLiveDocumentReader(row) && row.itemID === itemID) ?? await host.Reader?.open?.(itemID)
  await reader?._initPromise
  const view = reader?._internalReader?._primaryView
  await view?.initializedPromise
  const pdf = view?._iframeWindow?.PDFViewerApplication?.pdfDocument
  if (!pdf || !view) throw new Error(uiText('pdf-document.open-the-pdf-reader-and-try-again'))
  let labels: string[] | null = null
  try { labels = await pdf.getPageLabels?.() ?? null } catch { /* 页标签只用于展示。 */ }
  const pages: DocumentPage[] = []
  const resumed = new Map(resumePages.filter(page => page.paragraphs.length && !page.warning).map(page => [page.pageIndex, page]))
  for (let pageIndex = 0; pageIndex < pdf.numPages; pageIndex++) {
    checkCancelled(signal)
    const pageLabel = labels?.[pageIndex] || String(pageIndex + 1)
    const cached = resumed.get(pageIndex)
    if (cached && cached.pageLabel === pageLabel) { pages.push(cached); await onPage?.(cached, pdf.numPages); continue }
    let page: DocumentPage
    try {
      let data
      try { await view._ensureBasicPageData?.(pageIndex); data = view._pdfPages?.[pageIndex] } catch { checkCancelled(signal) }
      if (!data?.chars?.length && (pdf as TextLayerPDF).getPage) data = await readPDFTextPage(pdf as TextLayerPDF, pageIndex)
      if (!Array.isArray(data?.chars)) throw new Error("missing page text")
      page = textPage(snapshotPDFChars(data.chars, view._iframeWindow), pageIndex, pageLabel)
      if (rectangle(data.viewBox)) page.viewBox = [...data.viewBox]
    } catch { page = { pageIndex, pageLabel, lines: [], paragraphs: [], warning: uiText('pdf-document.could-not-read-this-page') } }
    pages.push(page)
    checkCancelled(signal)
    await onPage?.(page, pdf.numPages)
  }
  checkCancelled(signal)
  await validateDocument(host, source)
  return { source, pages }
}

/** 导航权来自已复核附件与本地坐标；无矩形时仅按物理页定位。 */
export async function navigateDocument(host: DocumentHost, source: DocumentIdentity, location: { pageIndex: number; rects?: PdfRect[] }, readerDocument?: Document) {
  await validateDocument(host, source)
  const target = location.rects?.length ? { position: { pageIndex: location.pageIndex, rects: location.rects } } : { pageIndex: location.pageIndex }
  const reader = (readerDocument && host.Reader?._readers?.find(value => isLiveDocumentReader(value) && value.itemID === source.itemID && value._iframeWindow?.document === readerDocument))
    || await host.Reader?.open?.(source.itemID, { pageIndex: location.pageIndex })
  await reader?._initPromise
  const win = reader?._iframeWindow as (Window & typeof globalThis & { wrappedJSObject?: Window & typeof globalThis }) | undefined
  const scope = win?.wrappedJSObject ?? win
  if (reader?._internalReader?.navigate && scope?.JSON) {
    // 先确保物理页已载入，再在 Reader 自身 realm 创建嵌套坐标，避免 Xray 遮蔽对象字段。
    await reader._internalReader.navigate(scope.JSON.parse(JSON.stringify(target)), scope.JSON.parse('{"behavior":"instant"}'))
  } else if (reader?.navigate) await reader.navigate(target)
  else await reader?._internalReader?.navigate?.(target)
}
