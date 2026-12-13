import { settingsPrefs } from "./settings-store"
import { assertZoteroAnnotation, ZoteroSyncLimitError, ZOTERO_SYNC_LIMITS } from './sync-limits'
import { createJadenseBrandIcon as brandIcon } from './jadense-brand'
import { requestStageLabel, type RequestProgress, type RequestProgressListener } from '@/chat/request-feedback'
import { lifecycleTrace } from './lifecycle-diagnostics'
import { show as showToast, type ToastHandle } from './ui/toast'
import { analysisRuntime } from './analysis-runtime'
import { analysisOCREnabled, readDocument } from './document-extraction'
import type { AnalysisMode } from './analysis-settings'
import { ocrEngine } from './cloud-ocr-config'
import { readPDFTextPage, shouldBreakLineRect, snapshotPDFChars, type PdfRect, type TextLayerPDF } from './pdf-document'
import { openAnalysisSidebar } from './reader-sidebar'
import { markDiagnosticAbort } from "./diagnostics"
import { openLineageWindow } from './lineage-window'
import { closePdfBookmarkEditors, openPdfBookmarksEditor } from './reader-pdf-bookmarks'
import { createActionIcon } from './ui/controls'
import { silentlyCheckForUpdates } from './update-notification'
import { enhanceSelection } from './selection-ocr'
import type { OCRSelectionRegion } from './local-ocr'
import { openChatSidebar } from "./reader-sidebar"
import {
  SELECTION_ANNOTATION_COLORS,
  SELECTION_PREF,
  readSelectionAnnotationStyle,
  readSelectionPreferences,
  saveSelectionAnnotationStyle,
  saveSelectionPreferences,
  type SelectionAnnotationColor,
  type SelectionAnnotationStyle,
  type SelectionAnnotationType,
} from './selection-preferences'
// Zotero 阅读器适配层：本地 PDF 字符坐标 -> 可引用原句 -> 原生批注；AI 只返回原句 ID。
// 私有读取接口核对自 Zotero 9.0.5 的 reader 子模块 9643fac7a4e86c8d7ff9548af0191e9df63aa998。
import {
  ANALYSIS_CATEGORIES,
  type AnalysisPassage,
  type PaperAnalysisAnnotation,
} from "@/chat/paper-analysis"
import type { ChatImageInput } from "@/chat/image-input"
import { updateChatMarkdown } from "@/chat/markdown"
import {
  DEFAULT_TRANSLATION_LANGUAGES,
  TRANSLATION_LANGUAGES,
  normalizeTranslationLanguages,
  translationLanguageDisplayLabel,
  type TranslationLanguages,
} from "@/chat/translation-languages"
import { matchesReaderShortcut, readReaderShortcut } from "./reader-shortcuts"
import { initializeUiLocale, observeTheme, uiText, type UiPreferenceHost } from "./ui-preferences"
import { makeTranslationWindowInteractive, translationAppearanceControl, removeDocumentSurfaces } from "./document-ui"
import { selectionTranslationAppearance } from './selection-translation-appearance'
import type { ZoteroLike } from "./runtime"
import { READER_UI_THEME_CSS } from "./reader-ui-theme"
import { bindReaderActionMenu } from "./reader-toolbar-menu"
import { readArticleTranslationLanguages } from "./translation-settings"
import { openPDFTranslation, stopPDFTranslationReaders } from './pdf-translation-reader'
import { stopPDFTranslationJobs } from './pdf-translation-jobs'
import { openSimpleReading, stopSimpleReadingReaders } from './simple-reading'
import { stopSimpleReadingJobs } from './simple-reading-jobs'
import { createChevron } from './ui/chevron'

type Rect = [number, number, number, number]
type PdfPosition = { pageIndex: number; rects: Rect[] }
type PdfChar = {
  c: string
  rect?: number[]
  inlineRect?: number[]
  fontSize?: number
  baseline?: number
  rotation?: number
  ignorable?: boolean
  spaceAfter?: boolean
  lineBreakAfter?: boolean
  paragraphBreakAfter?: boolean
}
type PdfPage = { chars: PdfChar[]; viewBox?: number[] }
type PdfDocument = {
  numPages: number
  getPageLabels?(): Promise<string[] | null>
}
type SelectionAnnotation = {
  text?: string
  pageLabel?: string
  position?: { pageIndex?: number; rects?: number[][] }
}
type PdfSelectionRange = {
  anchorOffset?: number
  headOffset?: number
  text?: string
  position?: { pageIndex?: number; rects?: number[][] }
}
type ReaderPdfView = {
  initializedPromise?: Promise<unknown>
  _ensureBasicPageData?: (pageIndex: number) => Promise<void>
  _selectionRanges?: PdfSelectionRange[]
  _pdfPages?: Record<number, PdfPage>
  _iframeWindow?: {
    JSON?: Pick<JSON, 'stringify'>
    document?: Document
    addEventListener?: Window["addEventListener"]
    removeEventListener?: Window["removeEventListener"]
    PDFViewerApplication?: { pdfDocument?: PdfDocument; pdfViewer?: { getPageView(index: number): { div: HTMLElement; viewport: { convertToViewportRectangle(rect: number[]): number[] } } } }
  }
}
type ReaderInstance = {
  itemID: number
  type?: string
  _initPromise?: Promise<unknown>
  _internalReader?: {
    _lastViewPrimary?: boolean
    _state?: {
      primaryViewSelectionPopup?: { annotation?: SelectionAnnotation } | null
      secondaryViewSelectionPopup?: { annotation?: SelectionAnnotation } | null
    }
    _primaryView?: ReaderPdfView
    _secondaryView?: ReaderPdfView
  }
}
type ReaderEvent = {
  reader: ReaderInstance
  doc: Document
  params?: { annotation?: SelectionAnnotation }
  append: (element: HTMLElement) => void
}
type ReaderEventType = "renderToolbar" | "renderTextSelectionPopup"
type ReaderHandler = (event: ReaderEvent) => void

/** 保存原生选区的 PDF 坐标，显示时转换到外层 Reader 坐标；不依赖 popup 的存活。 */
export function selectionAnchor(reader: ReaderInstance, fallback: HTMLElement, annotation?: SelectionAnnotation, primary = reader._internalReader?._lastViewPrimary !== false) {
  const internal = reader._internalReader
  const view = primary ? internal?._primaryView : internal?._secondaryView
  const position = (annotation ?? (primary ? internal?._state?.primaryViewSelectionPopup : internal?._state?.secondaryViewSelectionPopup)?.annotation)?.position
  let last: { left: number; top: number; bottom: number } | undefined
  return () => {
    try {
      const page = position?.pageIndex !== undefined ? view?._iframeWindow?.PDFViewerApplication?.pdfViewer?.getPageView(position.pageIndex) : undefined
      const frameElement = (view?._iframeWindow as Window | undefined)?.frameElement as (HTMLElement & { getBoundingClientRect(): DOMRect }) | undefined
      const frame = frameElement?.getBoundingClientRect()
      if (page && frame && position?.rects?.length) {
        const rects = position.rects.map(rect => page.viewport.convertToViewportRectangle(rect)).filter(rect => rect.length === 4 && rect.every(Number.isFinite))
        if (rects.length) {
          const bounds = page.div.getBoundingClientRect()
          const offsetLeft = (frameElement?.clientLeft || 0) + (page.div.clientLeft || 0)
          const offsetTop = (frameElement?.clientTop || 0) + (page.div.clientTop || 0)
          // Gecko 跨 compartment 的 flatMap 不保证展开回调创建的数组；只跨边界传递数值。
          return {
            left: frame.left + offsetLeft + bounds.left + Math.min(...rects.map(rect => Math.min(rect[0], rect[2]))),
            top: frame.top + offsetTop + bounds.top + Math.min(...rects.map(rect => Math.min(rect[1], rect[3]))),
            bottom: frame.top + offsetTop + bounds.top + Math.max(...rects.map(rect => Math.max(rect[1], rect[3]))),
          }
        }
      }
    } catch { /* 旧宿主退回原生 popup 的最后位置。 */ }
    if (fallback.isConnected) { const rect = fallback.getBoundingClientRect(); last = { left: rect.left, top: rect.top, bottom: rect.bottom } }
    return last
  }
}
type AnnotationItem = {
  parentItemID?: number
  annotationText?: string
  annotationPosition?: string
  getTags?: () => Array<{ tag: string }>
}
type PdfMetadataItem = {
  getField?: (field: string) => unknown
  getCreators?: () => unknown
}
type PdfItem = PdfMetadataItem & {
  id: number
  key: string
  libraryID: number
  deleted?: boolean
  parentItem?: PdfMetadataItem
  attachmentModificationTime?: Promise<number | null> | number | null
  isPDFAttachment?: () => boolean
  isEditable?: () => boolean
  getAnnotations?: () => AnnotationItem[]
}

// 与上传、普通 Chat 的 Zotero 投影分开：阅读器失效不得成为它们的启动依赖。
export type ZoteroReaderHost = UiPreferenceHost & {
  Prefs?: { get: (key: string, global?: boolean) => unknown; set?: (key: string, value: unknown, global?: boolean) => void }
  Items?: {
    get?: (id: number) => unknown | Promise<unknown>
    getByLibraryAndKey?: (libraryID: number, key: string) => unknown | Promise<unknown>
  }
  Reader?: {
    _readers?: ReaderInstance[]
    open?: (itemID: number) => Promise<ReaderInstance | undefined>
    registerEventListener?: (type: ReaderEventType, handler: ReaderHandler, pluginID: string) => void
    unregisterEventListener?: (type: ReaderEventType, handler: ReaderHandler) => void
  }
  Annotations?: {
    saveFromJSON?: (attachment: unknown, json: Record<string, unknown>) => Promise<unknown>
  }
  DataObjectUtilities?: { generateKey?: () => string }
}

type ReaderToolbarAction = {
  kind: "attach" | "quote" | "translate" | "analyze" | "fullTranslate" | "references"
  taskID?: string
  resultMode?: import('./document-results').DocumentResultMode | import('./analysis-workspace').AnalysisDetailTab
  itemID: number
  text?: string
  pageIndex?: number
  pageLabel?: string
  languages?: TranslationLanguages
}

export type FigureInterpretationAction = {
  kind: "interpretFigure"
  conversationTarget: "new" | "current"
  itemID: number
  pageIndex: number
  pageLabel?: string
  paperTitle?: string
  caption?: string
  image: ChatImageInput
  text?: never
}

export type ReaderAction = ReaderToolbarAction | FigureInterpretationAction

export type ReaderActionResult = {
  translation?: string
}

export type ReaderActionHooks = {
  signal?: AbortSignal
  onTranslationProgress?: RequestProgressListener
  onTranslationText?: (text: string) => void
}

export type PdfAnalysisPassage = AnalysisPassage & { position: PdfPosition; sortIndex: string }
export type PaperAnalysisMetadata = {
  title: string
  authors: string[]
  date?: string
  year?: string
  publicationTitle?: string
  doi?: string
}
export type PdfAnalysisSnapshot = {
  itemID: number
  libraryID: number
  itemKey: string
  title: string
  metadata: PaperAnalysisMetadata
  attachmentModificationTime?: number
  passages: PdfAnalysisPassage[]
  coverage: {
    pagesRead: number
    totalPages: number
    limited: boolean
    pageNumbers: number[]
    warnings: string[]
  }
}
export type SavedAnalysisAnnotations = { created: number; skipped: number; failed: number; unprocessed: number; warnings: string[]; issueCode?: string }

const AI_TAG = "Jadense AI"
export const SAMPLED_ANALYSIS_MAX_PAGES = 80
const writes = new WeakMap<ZoteroReaderHost, Map<number, Promise<SavedAnalysisAnnotations>>>()
const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: "sentence" })
const EXTRACTION_YIELD_BUDGET_MS = 12
const EXTRACTION_YIELD_MAX_PAGES = 2

/** 均匀抽取包含首尾的索引，供可选“抽样截断”解析模式复用。 */
export function sampleAnalysisIndexes(total: number, count: number): number[] {
  if (total <= 0 || count <= 0) return []
  if (count >= total) return Array.from({ length: total }, (_, index) => index)
  if (count === 1) return [0]
  return Array.from({ length: count }, (_, index) => Math.round(index * (total - 1) / (count - 1)))
}
const ANNOTATION_CHECKPOINT_BATCH_SIZE = 8
const ANNOTATION_YIELD_EVERY = 5

const STANDALONE_HEADING_PATTERN = /^(?:(?:chapter|section|part)\s+\w+[:.\s-]*|(?:[ivxlcdm]+|\d+(?:\.\d+){0,3})[.)\s]+\S+|第[一二三四五六七八九十百\d]+[章节部分篇][\s：:、.]*\S*|abstract|introduction|background|related\s+work|literature\s+review|preliminaries|materials?\s+and\s+methods?|methodology|methods?|experimental\s+(?:setup|design|results?)|experiments?|results?(?:\s+and\s+discussion)?|discussion|conclusions?|limitations?|future\s+work|acknowledg(?:e)?ments?|references|bibliography|works\s+cited|literature\s+cited|appendix(?:\s+[a-z\d]{1,4}(?:\b.*)?|\s*[:.-]\s*.*)?|appendices(?:\s*[:.-]\s*.*|\s+\S.*)?|supplementary(?:\s+(?:materials?|information|notes?|data|appendix|appendices|text|figures?|tables?|methods?|results?|proofs?))?(?:\b.*)?|supporting\s+information(?:\b.*)?|摘要|引言|绪论|研究背景|相关工作|文献综述|材料与方法|研究方法|实验设计|实验结果|结果与讨论|研究结论|结论与展望|局限性|未来工作|参考文献|引用文献|致谢|鸣谢|附录(?:\s*[a-zA-Z\d一二三四五六七八九十]+)?.*)$/iu

function abortIfNeeded(signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error(uiText("已停止文献解析。", "Literature analysis stopped."))
    error.name = "AbortError"
    throw error
  }
}

/** 主动让出主线程宏任务，保持长文献提取与大批量写批注期间 Zotero 滚动与交互流畅。 */
async function yieldToMainThread(signal?: AbortSignal): Promise<void> {
  abortIfNeeded(signal)
  await new Promise<void>((resolve, reject) => {
    let onAbort: (() => void) | undefined
    const timer = setTimeout(() => {
      if (onAbort) signal?.removeEventListener("abort", onAbort)
      resolve()
    }, 0)
    if (signal) {
      onAbort = () => {
        clearTimeout(timer)
        const error = new Error(uiText("已停止文献解析。", "Literature analysis stopped."))
        error.name = "AbortError"
        reject(error)
      }
      signal.addEventListener("abort", onAbort, { once: true })
    }
  })
  abortIfNeeded(signal)
}

/** 等待 Zotero 自身的加载 Promise，同时允许用户立即停止。 */
async function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  abortIfNeeded(signal)
  if (!signal) return promise
  let listener: () => void = () => undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        listener = () => {
          const error = new Error(uiText("已停止文献解析。", "Literature analysis stopped."))
          error.name = "AbortError"
          reject(error)
        }
        signal.addEventListener("abort", listener, { once: true })
      }),
    ])
  } finally {
    signal.removeEventListener("abort", listener)
  }
}

async function getPdfItem(zotero: ZoteroReaderHost, itemID: number): Promise<PdfItem> {
  const item = await zotero.Items?.get?.(itemID) as PdfItem | undefined
  if (!item || item.id !== itemID || !item.key || !Number.isInteger(item.libraryID)
    || item.deleted || !item.isPDFAttachment?.()) {
    throw new Error(uiText("请先选择或打开一个有效的 Zotero PDF 附件。", "Select or open a valid Zotero PDF attachment first."))
  }
  return item
}

function validRect(value: number[] | undefined): value is Rect {
  return Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
    && value[2] > value[0] && value[3] > value[1]
}

/** 使用 PDF 原始坐标和行边界，不把屏幕像素或模型输出当作批注位置。 */
function rangeRects(chars: PdfChar[], first: number, last: number): Rect[] {
  const rects: Rect[] = []
  let line: Rect | undefined
  let lastRect: Rect | undefined
  for (let index = first; index <= last; index++) {
    const char = chars[index]
    if (!char.ignorable && typeof char.c === "string" && char.c.trim()) {
      const rect = validRect(char.inlineRect) ? char.inlineRect : char.rect
      // 真实字形缺少坐标时舍弃该句，不能补造高亮位置。
      if (!validRect(rect)) return []
      if (line && lastRect && shouldBreakLineRect(line, lastRect, rect as PdfRect)) {
        rects.push(line.map((value) => Math.round(value * 1000) / 1000) as Rect)
        line = undefined
        lastRect = undefined
      }
      line = line
        ? [Math.min(line[0], rect[0]), Math.min(line[1], rect[1]), Math.max(line[2], rect[2]), Math.max(line[3], rect[3])]
        : [...rect]
      lastRect = [...rect]
    }
    if (line && (char.lineBreakAfter || char.paragraphBreakAfter || index === last)) {
      rects.push(line.map((value) => Math.round(value * 1000) / 1000) as Rect)
      line = undefined
      lastRect = undefined
    }
  }
  return rects
}

function charEffectiveFontSize(char: PdfChar): number | undefined {
  if (typeof char.fontSize === "number" && Number.isFinite(char.fontSize) && char.fontSize > 0) return char.fontSize
  const rect = validRect(char.inlineRect) ? char.inlineRect : char.rect
  return validRect(rect) ? rect[3] - rect[1] : undefined
}

function isLikelyAcademicHeading(content: string, segmentFontSize?: number, pageBodyFontSize?: number): boolean {
  if (content.length < 2 || content.length > 140 || !/\p{L}/u.test(content)) return false
  if (/[.!?;,。！？；，]$/u.test(content)) return false
  if (STANDALONE_HEADING_PATTERN.test(content)) return true
  return Boolean(
    segmentFontSize !== undefined
    && pageBodyFontSize !== undefined
    && pageBodyFontSize > 0
    && content.length <= 96
    && segmentFontSize >= pageBodyFontSize * 1.14,
  )
}

/** 保留多字节字形、连字和换行空格到 PDF chars 的对应关系，再按原句切分。 */
function pagePassages(page: PdfPage, pageIndex: number, pageLabel: string): PdfAnalysisPassage[] {
  const chars = page.chars
  const offsets: number[] = []
  const pageFontSizes: number[] = []
  let text = ""
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index]
    if (typeof char.c !== "string") continue
    if (char.ignorable) {
      // PDF.js 的软连字符等可忽略字形仍可能携带唯一的行尾/段落标记。
      if (char.paragraphBreakAfter) { text += "\n"; offsets.push(index) }
      else if (char.lineBreakAfter || char.spaceAfter) { text += " "; offsets.push(index) }
      continue
    }
    if (char.c.trim()) {
      const size = charEffectiveFontSize(char)
      if (size !== undefined) pageFontSizes.push(size)
    }
    text += char.c
    for (let offset = 0; offset < char.c.length; offset++) offsets.push(index)
    if (char.spaceAfter || char.lineBreakAfter || char.paragraphBreakAfter) {
      text += char.paragraphBreakAfter ? "\n" : " "
      offsets.push(index)
    }
  }
  const pageBodyFontSize = percentile(pageFontSizes, 0.5)
  const passages: PdfAnalysisPassage[] = []
  let pendingShortHeading: string | undefined
  for (const segment of sentenceSegmenter.segment(text)) {
    const content = segment.segment.trim()
    if (!content || content.length > 2000 || !/\p{L}/u.test(content)) continue
    if (content.length < 10) {
      if (STANDALONE_HEADING_PATTERN.test(content) && !/[.!?;,。！？；，]$/u.test(content)) {
        pendingShortHeading = content
      }
      continue
    }
    // ponytail: 只标注 10–2000 字符的完整句子；公式/无标点长段留给人工阅读，勿伪造句界。
    const start = segment.index + segment.segment.indexOf(content)
    const first = offsets[start]
    const last = offsets[start + content.length - 1]
    if (first === undefined || last === undefined) continue
    const rects = rangeRects(chars, first, last)
    if (!rects.length) continue
    const segmentSizes: number[] = []
    for (let charIdx = first; charIdx <= last; charIdx++) {
      const c = chars[charIdx]
      if (!c?.ignorable && c?.c?.trim()) {
        const size = charEffectiveFontSize(c)
        if (size !== undefined) segmentSizes.push(size)
      }
    }
    const segmentFontSize = percentile(segmentSizes, 0.5)
    const ownHeading = isLikelyAcademicHeading(content, segmentFontSize, pageBodyFontSize)
    const heading = ownHeading || Boolean(pendingShortHeading)
    const sectionTitle = pendingShortHeading ?? (ownHeading ? content : undefined)
    pendingShortHeading = undefined
    const height = page.viewBox ? page.viewBox[3] - page.viewBox[1] : 0
    const top = Math.max(0, Math.floor(height - Math.max(...rects.map((rect) => rect[3]))))
    passages.push({
      id: `p${pageIndex + 1}-c${first}`,
      text: content,
      pageIndex,
      pageLabel,
      ...(heading ? { heading: true } : {}),
      ...(sectionTitle ? { sectionTitle } : {}),
      position: { pageIndex, rects },
      sortIndex: [String(pageIndex).padStart(5, "0"), String(first).padStart(6, "0"), String(top).padStart(5, "0")].join("|"),
    })
  }
  return passages
}

function metadataField(item: PdfMetadataItem, field: string, maxLength: number) {
  try {
    const value = item.getField?.(field)
    return typeof value === "string" ? value.trim().slice(0, maxLength) : ""
  } catch {
    return ""
  }
}

/** 从真实父文献读取展示元数据；任一可选字段损坏都只丢弃自身。 */
function paperMetadata(item: PdfItem): PaperAnalysisMetadata {
  let source: PdfMetadataItem = item
  try { source = item.parentItem ?? item } catch { /* 父文献不可用时退回附件本身。 */ }
  const title = metadataField(source, "title", 500) || metadataField(item, "title", 500) || uiText("PDF 文献", "PDF document")
  const authors: string[] = []
  try {
    const creators = source.getCreators?.()
    if (Array.isArray(creators)) {
      for (const creator of creators.slice(0, 8)) {
        if (!creator || typeof creator !== "object" || Array.isArray(creator)) continue
        const row = creator as Record<string, unknown>
        const name = (typeof row.name === "string" ? row.name : [row.firstName, row.lastName]
          .filter((part) => typeof part === "string").join(" ")).trim().slice(0, 160)
        if (name) authors.push(name)
      }
    }
  } catch { /* 作者只用于历史展示。 */ }
  const date = metadataField(source, "date", 80)
  const year = metadataField(source, "year", 20) || date.match(/\b(?:1[5-9]\d{2}|20\d{2}|21\d{2})\b/)?.[0] || ""
  const publicationTitle = metadataField(source, "publicationTitle", 500)
  const doi = metadataField(source, "DOI", 300)
  return {
    title,
    authors,
    ...(date ? { date } : {}),
    ...(year ? { year } : {}),
    ...(publicationTitle ? { publicationTitle } : {}),
    ...(doi ? { doi } : {}),
  }
}

/** 读取当前附件的文字层，给 AI 的每条原句都保留对应的本地真实高亮坐标。 */
export async function readPdfForAnalysis(
  zotero: ZoteroReaderHost,
  itemID: number,
  options: { signal?: AbortSignal; mode?: AnalysisMode; onProgress?: (progress: { pagesRead: number; totalPages: number }) => void; onNotice?: (message: string) => void; onActivity?: () => void } = {},
): Promise<PdfAnalysisSnapshot> {
  const { signal, onProgress, mode = 'chunked' } = options
  abortIfNeeded(signal)
  const item = await getPdfItem(zotero, itemID)
  let modificationTime: number | null | undefined
  try { modificationTime = await item.attachmentModificationTime } catch { /* 只使用实际可用的文件版本信息。 */ }
  const warnings: string[] = []
  const useOCR = analysisOCREnabled(zotero as unknown as ZoteroLike)
  // 纯文字 OCR 适配不提供定位能力，解析无需先上传整篇再丢弃结果。
  const supportsLocations = ['local', 'mineru', 'glm'].includes(ocrEngine(zotero as unknown as ZoteroLike))
  if (useOCR && supportsLocations) {
    const document = await readDocument(zotero as unknown as ZoteroLike, itemID, signal ?? new AbortController().signal, message => {
      // OCR 页进展必须送达外层空闲计时器；安装/识别仍受读取总时限约束。
      options.onActivity?.()
      options.onNotice?.(message)
    }, useOCR)
    const ocrPageIndexes = mode === 'sampled' && document.pages.length > SAMPLED_ANALYSIS_MAX_PAGES
      ? sampleAnalysisIndexes(document.pages.length, SAMPLED_ANALYSIS_MAX_PAGES)
      : document.pages.map((_, index) => index)
    const selectedOcrPages = ocrPageIndexes.map(index => document.pages[index])
    const candidates: PdfAnalysisPassage[] = selectedOcrPages.flatMap(page => page.paragraphs.flatMap((paragraph, index) => {
      const rects = paragraph.rects.filter(validRect)
      if (!paragraph.text.trim()) return []
      return [{ id: paragraph.id, text: paragraph.text, pageIndex: page.pageIndex, pageLabel: page.pageLabel,
        position: { pageIndex: page.pageIndex, rects }, sortIndex: `${String(page.pageIndex).padStart(5, '0')}|${String(index).padStart(6, '0')}|00000` }]
    }))
    if (candidates.some(passage => passage.position.rects.length)) {
      const passages = candidates, metadata = paperMetadata(item)
      const ocrWarnings = selectedOcrPages.flatMap(page => page.warning ? [page.warning] : [])
      if (selectedOcrPages.length < document.pages.length) {
        ocrWarnings.push(uiText(
          `长文献均匀抽取 ${selectedOcrPages.length}/${document.pages.length} 页（包括末页），未读取全部正文。`,
          `This long document was sampled evenly across ${selectedOcrPages.length}/${document.pages.length} pages, including the last page. Not all text was read.`,
        ))
      }
      return { itemID: item.id, libraryID: item.libraryID, itemKey: item.key, title: metadata.title, metadata,
        ...(typeof document.source.modificationTime === 'number' ? { attachmentModificationTime: document.source.modificationTime } : {}), passages,
        coverage: { pagesRead: selectedOcrPages.length, totalPages: document.pages.length, pageNumbers: selectedOcrPages.map(page => page.pageIndex + 1),
          limited: selectedOcrPages.length < document.pages.length || passages.length < candidates.length || selectedOcrPages.some(page => Boolean(page.warning)), warnings: ocrWarnings } }
    }
  }
  if (useOCR) {
    const warning = uiText('当前 OCR 未提供有效位置，全文解析已回退到传统文字提取；扫描页若无文字层则无法生成 PDF 批注。', 'The current OCR provides no usable positions. Analysis has fallen back to text-layer extraction; scanned pages without a text layer cannot produce PDF annotations.')
    warnings.push(warning)
    try { options.onNotice?.(warning) } catch { /* 提示失败不影响文字层回退。 */ }
  }
  let reader = zotero.Reader?._readers?.find((candidate) => candidate.itemID === itemID)
  if (!reader && zotero.Reader?.open) reader = await withAbort(zotero.Reader.open(itemID), signal)
  reader ??= zotero.Reader?._readers?.find((candidate) => candidate.itemID === itemID)
  if (!reader) throw new Error(uiText("PDF 阅读器尚未就绪，请打开该 PDF 后重试解析。", "The PDF reader is not ready. Open this PDF and try analysis again."))
  if (reader._initPromise) await withAbort(reader._initPromise, signal)
  const view = reader._internalReader?._primaryView
  if (view?.initializedPromise) await withAbort(view.initializedPromise, signal)
  const pdf = view?._iframeWindow?.PDFViewerApplication?.pdfDocument
  if (!view || !pdf || !Number.isInteger(pdf.numPages) || pdf.numPages < 1) {
    throw new Error(uiText("当前阅读器无法提供 PDF 文字坐标，仍可使用普通对话。", "This reader cannot provide PDF text coordinates. Regular chat is still available."))
  }
  let labels: string[] | null = null
  try { labels = pdf.getPageLabels ? await withAbort(pdf.getPageLabels(), signal) : null } catch { abortIfNeeded(signal) }
  // 默认全量提取可读页；仅当用户显式选择“抽样截断”且超过 80 页时均匀抽页（含首尾页）。
  const pageIndexes = mode === 'sampled' && pdf.numPages > SAMPLED_ANALYSIS_MAX_PAGES
    ? sampleAnalysisIndexes(pdf.numPages, SAMPLED_ANALYSIS_MAX_PAGES)
    : Array.from({ length: pdf.numPages }, (_, index) => index)
  const pageNumbers: number[] = []
  const emptyPages: number[] = []
  const candidates: PdfAnalysisPassage[] = []
  const nowMs = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now())
  let lastYieldAt = nowMs()
  let pagesSinceYield = 0
  for (let i = 0; i < pageIndexes.length; i++) {
    const pageIndex = pageIndexes[i]
    abortIfNeeded(signal)
    try {
      // 传入 primitive，让阅读器自己构造 worker 参数；跨 Gecko compartment 传对象会 DataCloneError。
      let page
      try { await withAbort(Promise.resolve(view._ensureBasicPageData?.(pageIndex)), signal); page = view._pdfPages?.[pageIndex] } catch { abortIfNeeded(signal) }
      if (!page?.chars?.length && (pdf as TextLayerPDF).getPage) page = await withAbort(readPDFTextPage(pdf as TextLayerPDF, pageIndex), signal)
      if (!Array.isArray(page?.chars)) throw new Error("missing text layer")
      const passages = pagePassages({ chars: snapshotPDFChars(page.chars, view._iframeWindow), viewBox: page.viewBox }, pageIndex, labels?.[pageIndex] || String(pageIndex + 1))
      candidates.push(...passages)
      if (!passages.length) emptyPages.push(pageIndex + 1)
      pageNumbers.push(pageIndex + 1)
    } catch {
      abortIfNeeded(signal)
      warnings.push(uiText(`第 ${pageIndex + 1} 页的文字坐标读取失败，未纳入解析。`, `Text coordinates on page ${pageIndex + 1} could not be read; the page was omitted from analysis.`))
    }
    try { onProgress?.({ pagesRead: pageNumbers.length, totalPages: pdf.numPages }) } catch { /* 进度展示不得阻止正文解析。 */ }
    pagesSinceYield++
    if (i < pageIndexes.length - 1 && (pagesSinceYield >= EXTRACTION_YIELD_MAX_PAGES || nowMs() - lastYieldAt >= EXTRACTION_YIELD_BUDGET_MS)) {
      pagesSinceYield = 0
      await yieldToMainThread(signal)
      lastYieldAt = nowMs()
    }
  }
  abortIfNeeded(signal)
  if (!candidates.length) {
    throw new Error([...warnings, uiText("未找到可定位的 PDF 原句。扫描件请先完成 OCR；本次没有生成高亮或批注。", "No PDF passages with usable coordinates were found. Run OCR for scanned documents first. No highlights or annotations were created.")].join('\n'))
  }
  const passages = candidates
  const limited = passages.length < candidates.length || pageNumbers.length < pdf.numPages || emptyPages.length > 0
  if (emptyPages.length) warnings.push(uiText(`第 ${emptyPages.join("、")} 页无可定位原句，可能是图像、空白页或缺少文字层，未纳入句子解析。`, `Pages ${emptyPages.join(", ")} contain no passages with usable coordinates and were omitted. They may be images, blank, or lack a text layer.`))
  if (pageIndexes.length < pdf.numPages) warnings.push(uiText(`长文献均匀抽取 ${pageIndexes.length}/${pdf.numPages} 页（包括末页），未读取全部正文。`, `This long document was sampled evenly across ${pageIndexes.length}/${pdf.numPages} pages, including the last page. Not all text was read.`))
  if (passages.length < candidates.length) warnings.push(uiText(`为控制解析长度，均匀选取 ${passages.length}/${candidates.length} 个可定位原句；结论仅基于这些原句。`, `Analysis uses an evenly sampled ${passages.length}/${candidates.length} passages with usable coordinates; conclusions are limited to these passages.`))
  if (modificationTime !== undefined && modificationTime !== null
    && await item.attachmentModificationTime !== modificationTime) {
    throw new Error(uiText("PDF 文件在读取期间已更改，请重新打开后再解析。", "The PDF changed while being read. Reopen it before running analysis again."))
  }
  abortIfNeeded(signal)
  const metadata = paperMetadata(item)
  return {
    itemID: item.id,
    libraryID: item.libraryID,
    itemKey: item.key,
    title: metadata.title,
    metadata,
    ...(typeof modificationTime === "number" ? { attachmentModificationTime: modificationTime } : {}),
    passages,
    coverage: { pagesRead: pageNumbers.length, totalPages: pdf.numPages, limited, pageNumbers, warnings },
  }
}

function annotationIdentity(text: string, pageIndex: number, category: string): string {
  const savedText = text.length <= ZOTERO_SYNC_LIMITS.annotationTextCharacters ? text : Array.from(text).slice(0, ZOTERO_SYNC_LIMITS.annotationTextCharacters).join('')
  return JSON.stringify([pageIndex, category, savedText.normalize("NFC").replace(/\s+/g, " ").trim()])
}

function escapeComment(text: string): string {
  // Zotero annotationComment 支持内联富文本；AI/原文里的标签必须作为字面文字保存。
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function existingIdentities(annotations: AnnotationItem[]): Set<string> {
  const identities = new Set<string>()
  for (const annotation of annotations) {
    try {
      const tags = annotation.getTags?.().map((tag) => tag.tag) ?? []
      if (!annotation.annotationText) continue
      const position = JSON.parse(annotation.annotationPosition || "{}") as { pageIndex?: number }
      if (!Number.isInteger(position.pageIndex)) continue
      for (const category of ANALYSIS_CATEGORIES) {
        if (tags.includes(`${AI_TAG}/${category.id}`)) {
          identities.add(annotationIdentity(annotation.annotationText, position.pageIndex!, category.id))
        }
      }
    } catch { /* 单条历史批注损坏时保留原样，不修改或删除。 */ }
  }
  return identities
}

/** 写入前重读权威附件；不能把旧文件坐标写到另一份文献或无编辑权限的文库。 */
async function checkWritable(zotero: ZoteroReaderHost, snapshot: PdfAnalysisSnapshot): Promise<PdfItem> {
  const item = await validateAnalysisSource(zotero, snapshot)
  if (!item.isEditable?.()) throw Object.assign(new Error(uiText("当前文库不可编辑，已停止写入批注。", "The library is not editable. Annotation saving stopped.")), { code: 'ANALYSIS_PERMISSION' })
  return item
}

/** 恢复时重读附件身份/文件版本；读取不要求文库可编辑，写入另行核对权限。 */
export async function validateAnalysisSource(zotero: ZoteroReaderHost, snapshot: PdfAnalysisSnapshot): Promise<PdfItem> {
  let item: PdfItem
  try { item = await getPdfItem(zotero, snapshot.itemID) } catch {
    throw Object.assign(new Error(uiText('原 PDF 不可用；已保存解析仍可阅读。', 'The source PDF is unavailable; saved analysis remains readable.')), { code: 'ANALYSIS_SOURCE_CHANGED' })
  }
  if (item.key !== snapshot.itemKey || item.libraryID !== snapshot.libraryID) {
    throw Object.assign(new Error(uiText("PDF 身份已变更，已停止继续任务。", "The PDF identity changed. Continuation stopped.")), { code: 'ANALYSIS_SOURCE_CHANGED' })
  }
  if (snapshot.attachmentModificationTime !== undefined
    && await item.attachmentModificationTime !== snapshot.attachmentModificationTime) {
    throw Object.assign(new Error(uiText("PDF 文件在解析期间已更改，请重新打开并解析后再保存批注。", "The PDF changed during analysis. Reopen and analyze it again before saving annotations.")), { code: 'ANALYSIS_SOURCE_CHANGED' })
  }
  return item
}

export type AnalysisAnnotationLedger = Record<string, { key: string; status: 'pending' | 'saved' }>
/** 只新增本地原句对应的高亮；同一附件串行化，8 条一批持久 key 预登记围栏允许安全补写且大幅降低 I/O。 */
export async function saveAnalysisAnnotations(
  zotero: ZoteroReaderHost,
  snapshot: PdfAnalysisSnapshot,
  annotations: ReadonlyArray<Pick<PaperAnalysisAnnotation, "passageId" | "category" | "comment">>,
  options: { signal?: AbortSignal; ledger?: AnalysisAnnotationLedger; checkpoint?: () => Promise<void>; onProgress?: (completed: number, total: number) => void } = {},
): Promise<SavedAnalysisAnnotations> {
  abortIfNeeded(options.signal)
  let locks = writes.get(zotero)
  if (!locks) { locks = new Map(); writes.set(zotero, locks) }
  const previous = locks.get(snapshot.itemID)
  const operation = (async () => {
    await previous?.catch(() => undefined)
    abortIfNeeded(options.signal)
    if (!zotero.Annotations?.saveFromJSON || !zotero.DataObjectUtilities?.generateKey || !zotero.Items?.getByLibraryAndKey) {
      throw new Error(uiText("当前 Zotero 无法保存原生批注；解析结果仍可在解析记录中阅读。", "Zotero cannot save native annotations right now. The analysis remains readable in analysis history."))
    }
    const attachment = await checkWritable(zotero, snapshot)
    if (!attachment.getAnnotations) throw new Error(uiText("无法读取现有批注，已暂停写入以避免重复。", "Existing annotations could not be read. Saving paused to avoid duplicates."))
    const existing = existingIdentities(attachment.getAnnotations())
    const passages = new Map(snapshot.passages.map((passage) => [passage.id, passage]))
    const total = annotations.length
    const result: SavedAnalysisAnnotations = { created: 0, skipped: 0, failed: 0, unprocessed: total, warnings: [] }
    let invalid = 0
    let cursor = 0
    let stopped = false
    let writtenSinceYield = 0
    const reportAnnotationProgress = () => {
      try { options.onProgress?.(total - result.unprocessed, total) } catch { /* 进度心跳回调异常不影响原生批注写入。 */ }
    }
    type ValidCandidate = {
      passage: PdfAnalysisPassage
      comment: string
      category: typeof ANALYSIS_CATEGORIES[number]
      identity: string
    }
    type VerifiedWrite = ValidCandidate & { key: string }

    while (cursor < annotations.length && !stopped) {
      const batch: ValidCandidate[] = []
      const batchIdentities = new Set<string>()
      while (cursor < annotations.length && batch.length < ANNOTATION_CHECKPOINT_BATCH_SIZE) {
        if (options.signal?.aborted) {
          result.warnings.push(uiText("已停止；此前成功保存的批注予以保留。", "Stopped. Previously saved annotations are retained."))
          stopped = true
          break
        }
        const suggestion = annotations[cursor++]
        const passage = passages.get(suggestion?.passageId)
        const comment = typeof suggestion?.comment === "string" ? suggestion.comment.trim() : ""
        const category = ANALYSIS_CATEGORIES.find((entry) => entry.id === suggestion?.category)
          ?? ANALYSIS_CATEGORIES.find((entry) => entry.id === "additional")!
        if (!passage || !comment || typeof passage.text !== "string" || !passage.text.trim()
          || !Number.isInteger(passage.pageIndex) || passage.pageIndex < 0
          || !Array.isArray(passage.position?.rects) || !passage.position.rects.length
          || passage.position.pageIndex !== passage.pageIndex || !passage.position.rects.every(validRect)) {
          invalid++
          result.skipped++
          result.unprocessed--
          reportAnnotationProgress()
          continue
        }
        const identity = annotationIdentity(passage.text, passage.pageIndex, category.id)
        if (existing.has(identity) || batchIdentities.has(identity)) {
          result.skipped++
          result.unprocessed--
          reportAnnotationProgress()
          continue
        }
        batchIdentities.add(identity)
        batch.push({ passage, comment, category, identity })
      }
      if (!batch.length) break

      // 第一步：为本批（最多 8 条）预生成并校验 Zotero key，统一写入一次轻量 pending 检查点围栏。
      const readyToWrite: VerifiedWrite[] = []
      let ledgerDirty = false
      for (const candidate of batch) {
        try {
          const pending = options.ledger?.[candidate.identity]
          const key = pending?.key ?? zotero.DataObjectUtilities.generateKey()
          // saveFromJSON 会按库内 key 更新旧条目；碰撞或无法核对时不写入，不能覆盖任何旧内容。
          const found = await zotero.Items.getByLibraryAndKey(snapshot.libraryID, key) as AnnotationItem | undefined
          if (found) {
            if (pending && found.parentItemID === snapshot.itemID && existingIdentities([found]).has(candidate.identity)) {
              if (pending.status !== "saved") {
                pending.status = "saved"
                ledgerDirty = true
              }
              existing.add(candidate.identity)
              result.skipped++
              result.unprocessed--
              reportAnnotationProgress()
              continue
            }
            result.skipped++
            result.unprocessed--
            result.issueCode = "ANALYSIS_ANNOTATION_CONFLICT"
            result.warnings.push(uiText("批注标识发生冲突，已跳过该条，请重试。", "An annotation identifier conflicted. This annotation was skipped; please try again."))
            reportAnnotationProgress()
            continue
          }
          if (options.ledger) {
            if (!pending) options.ledger[candidate.identity] = { key, status: "pending" }
            ledgerDirty = true
          }
          readyToWrite.push({ ...candidate, key })
        } catch {
          result.failed++
          result.unprocessed--
          result.warnings.push(uiText(`第 ${candidate.passage.pageIndex + 1} 页的「${candidate.category.label}」批注未能核对新标识，未开始写入；其余批注继续保存。`, `The new identifier for a “${candidate.category.id}” annotation on page ${candidate.passage.pageIndex + 1} could not be verified. It was not saved; other annotations continue.`))
          reportAnnotationProgress()
        }
      }

      if (ledgerDirty && options.checkpoint) {
        try {
          // 新 key 必须在副作用前确认落盘；失败不执行任何 saveFromJSON。
          await options.checkpoint()
        } catch {
          for (const item of readyToWrite) {
            result.failed++
            result.unprocessed--
            result.warnings.push(uiText(`第 ${item.passage.pageIndex + 1} 页的「${item.category.label}」批注未能核对新标识，未开始写入；其余批注继续保存。`, `The new identifier for a “${item.category.id}” annotation on page ${item.passage.pageIndex + 1} could not be verified. It was not saved; other annotations continue.`))
            reportAnnotationProgress()
          }
          continue
        }
      }

      // 第二步：逐条写入原生批注，逐条上报进度心跳，每 5 条让出主线程，本批结束统一落盘 saved 状态。
      let savedDirty = false
      try {
        for (let i = 0; i < readyToWrite.length; i++) {
          const item = readyToWrite[i]
          // 异步标识核对后再验证附件，避免期间更换文件或文库权限后仍使用旧坐标。
          let current: PdfItem
          try { current = await checkWritable(zotero, snapshot) } catch (error) {
            result.issueCode = (error as { code?: string }).code
            result.warnings.push(error instanceof Error ? error.message : uiText("附件状态改变，已停止写入。", "The attachment changed. Saving stopped."))
            stopped = true
            break
          }
          if (options.signal?.aborted) {
            result.warnings.push(uiText("已停止；此前成功保存的批注予以保留。", "Stopped. Previously saved annotations are retained."))
            stopped = true
            break
          }
          try {
            const annotation = {
              text: item.passage.text,
              pageLabel: item.passage.pageLabel || String(item.passage.pageIndex + 1),
              position: { pageIndex: item.passage.pageIndex, rects: item.passage.position.rects.map(rect => [...rect]) },
              tags: [{ name: `${AI_TAG}/${item.category.id}` }, { name: item.category.label }],
            }
            const textCharacters = Array.from(annotation.text)
            const clippedText = textCharacters.length > ZOTERO_SYNC_LIMITS.annotationTextCharacters
            if (clippedText) {
              annotation.text = textCharacters.slice(0, ZOTERO_SYNC_LIMITS.annotationTextCharacters).join('')
            }
            assertZoteroAnnotation(annotation)
            // 已发起保存的同一原句/分类在本轮不重试：抛错也可能已经持久化，不能盲目新增副本。
            existing.add(item.identity)
            await zotero.Annotations.saveFromJSON(current, {
              ...annotation,
              key: item.key,
              type: "highlight",
              comment: escapeComment(`【${item.category.label}】\n${item.comment}`),
              color: item.category.color,
              sortIndex: item.passage.sortIndex,
            })
            result.created++
            if (clippedText) result.warnings.push(uiText(`第 ${item.passage.pageIndex + 1} 页批注的选中原文超过 7,500 字符，仅将前 7,500 字符保存到原生批注；完整原文保留在解析来源中。`, `The annotation source on page ${item.passage.pageIndex + 1} exceeds 7,500 characters. Only the first 7,500 characters were saved in the native annotation; the full source remains in the analysis input.`))
            if (options.ledger?.[item.identity]) {
              options.ledger[item.identity].status = "saved"
              savedDirty = true
            }
          } catch (error) {
            result.failed++
            result.warnings.push(error instanceof ZoteroSyncLimitError ? error.message : uiText(`第 ${item.passage.pageIndex + 1} 页的「${item.category.label}」批注未确认保存；请先检查 PDF 中的批注再重试。`, `A “${item.category.id}” annotation on page ${item.passage.pageIndex + 1} could not be confirmed as saved. Check the PDF annotations before retrying.`))
          }
          result.unprocessed--
          writtenSinceYield++
          reportAnnotationProgress()
          const moreRemaining = i < readyToWrite.length - 1 || cursor < annotations.length
          if (moreRemaining && writtenSinceYield >= ANNOTATION_YIELD_EVERY) {
            writtenSinceYield = 0
            try {
              await yieldToMainThread(options.signal)
            } catch {
              result.warnings.push(uiText("已停止；此前成功保存的批注予以保留。", "Stopped. Previously saved annotations are retained."))
              stopped = true
              break
            }
          }
        }
      } finally {
        if (savedDirty && options.checkpoint) {
          try { await options.checkpoint() } catch { /* 若最终状态刷盘失败，已落盘的 pending key 仍可在下次恢复时通过 getByLibraryAndKey 安全对账去重。 */ }
        }
      }
    }
    if (invalid) result.warnings.push(uiText(`${invalid} 条建议缺少有效笔记或本地原句坐标，已跳过；其余正确批注予以保留。`, `${invalid} suggestions lacked valid notes or local passage coordinates and were skipped. Other valid annotations are retained.`))
    if (result.unprocessed) result.warnings.push(uiText(`另有 ${result.unprocessed} 条建议尚未处理，没有为它们确认新增批注。`, `${result.unprocessed} additional suggestions remain unprocessed; no new annotations were confirmed for them.`))
    return result
  })()
  locks.set(snapshot.itemID, operation)
  try { return await operation } finally {
    if (locks.get(snapshot.itemID) === operation) locks.delete(snapshot.itemID)
  }
}

const SUBSCRIPT_GLYPHS: Readonly<Record<string, string>> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ",
  m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", x: "ₓ",
}
const SUPERSCRIPT_GLYPHS: Readonly<Record<string, string>> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ",
  i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ",
  r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ",
}

function percentile(values: number[], ratio: number): number | undefined {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.round((sorted.length - 1) * ratio)]
}

function normalizeSelectedText(text: string): string {
  return text.replace(/\s+/gu, " ").trim()
}

/** 仅展开 Unicode 标准拉丁连字；不能对整段做 NFKC，否则会抹掉上下标等数学语义。 */
function normalizeSelectionLigatures(text: string): string {
  return text.replace(/[\uFB00-\uFB06]/gu, glyph => glyph.normalize('NFKD'))
}

function charRect(char: PdfChar): number[] | undefined {
  const rect = char.rect
  return rect?.length === 4 && rect.every(Number.isFinite) && rect[2] > rect[0] && rect[3] > rect[1]
    ? rect
    : undefined
}

function selectedCharsText(chars: readonly PdfChar[], replacements?: ReadonlyMap<PdfChar, string>): string {
  const text: string[] = []
  for (const char of chars) {
    if (!char.ignorable) {
      text.push(replacements?.get(char) ?? char.c)
      if (char.spaceAfter || char.lineBreakAfter) text.push(" ")
    }
    if (!char.ignorable && char.paragraphBreakAfter) text.push(" ")
  }
  return text.join("").trim()
}

/** Zotero 不同版本对 headOffset 使用右开或右闭区间；仅在闭合切片能精确匹配文本时兼容。 */
export function sliceSelectionChars(
  pageChars: readonly PdfChar[], anchor: number, head: number, expectedText?: string,
): { chars: PdfChar[]; start: number; end: number } | undefined {
  if (!Number.isInteger(anchor) || !Number.isInteger(head) || anchor === head) return undefined
  const start = Math.min(anchor, head), end = Math.max(anchor, head)
  if (start < 0 || end > pageChars.length) return undefined
  const initial = pageChars.slice(start, end)
  if (!expectedText || normalizeSelectedText(selectedCharsText(initial)) === normalizeSelectedText(expectedText)) {
    return { chars: initial, start, end }
  }
  if (end >= pageChars.length) return undefined
  const inclusive = pageChars.slice(start, end + 1)
  return normalizeSelectedText(selectedCharsText(inclusive)) === normalizeSelectedText(expectedText)
    ? { chars: inclusive, start, end: end + 1 }
    : undefined
}

/**
 * PDF 弹窗文本会丢掉字号和基线；只在活动 range 与弹窗文本完全对应时，
 * 用仍在 reader 页缓存中的字形几何恢复 Unicode 上下标及剔除精确重复叠印。证据不足时保留原文。
 */
function enrichSelectionScripts(annotationText: string, view?: ReaderPdfView): string {
  const ranges = view?._selectionRanges
  if (!ranges?.length || !view?._pdfPages) return annotationText
  const plainRanges: string[] = []
  const enrichedRanges: string[] = []
  for (const range of ranges) {
    const pageIndex = range.position?.pageIndex
    const anchor = range.anchorOffset
    const head = range.headOffset
    if (!Number.isInteger(pageIndex) || !Number.isInteger(anchor) || !Number.isInteger(head) || anchor === head) {
      return annotationText
    }
    const pageChars = view._pdfPages[pageIndex!]?.chars
    if (!pageChars) return annotationText
    const start = Math.min(anchor!, head!)
    const end = Math.max(anchor!, head!)
    if (start < 0 || end > pageChars.length) return annotationText
    const sliced = sliceSelectionChars(pageChars, anchor!, head!, range.text)
    if (!sliced) return annotationText
    const chars = sliced.chars
    const plainText = selectedCharsText(chars)

    const replacements = new Map<PdfChar, string>()
    const seenGlyphs = new Set<string>()
    let line: PdfChar[] = []
    const recoverLine = () => {
      const measured = line.flatMap((char) => {
        const rect = charRect(char)
        if (!rect || char.ignorable || (char.rotation !== undefined && char.rotation !== 0)) return []
        const fontSize = typeof char.fontSize === "number" && Number.isFinite(char.fontSize) && char.fontSize > 0
          ? char.fontSize
          : rect[3] - rect[1]
        const vertical = typeof char.baseline === "number" && Number.isFinite(char.baseline)
          ? char.baseline
          : (rect[1] + rect[3]) / 2
        return [{ char, fontSize, vertical }]
      })
      const bodySize = percentile(measured.map(({ fontSize }) => fontSize), 0.75)
      if (!bodySize) return
      const body = measured.filter(({ fontSize }) => fontSize >= bodySize * 0.9)
      const bodyVertical = percentile(body.map(({ vertical }) => vertical), 0.5)
      if (bodyVertical === undefined) return
      for (const metric of measured) {
        if (metric.fontSize > bodySize * 0.82) continue
        const shift = metric.vertical - bodyVertical
        if (Math.abs(shift) < bodySize * 0.16) continue
        const replacement = shift < 0
          ? SUBSCRIPT_GLYPHS[metric.char.c]
          : SUPERSCRIPT_GLYPHS[metric.char.c]
        if (replacement) replacements.set(metric.char, replacement)
      }
    }
    for (const char of chars) {
      // 只合并同页、同字、同矩形和同字号/基线的叠印；不同位置的 ff、1111 或公式字符不删。
      const rect = charRect(char)
      const key = rect && !char.ignorable && (char.rotation === undefined || char.rotation === 0)
        ? JSON.stringify([char.c, rect, char.fontSize, char.baseline]) : undefined
      if (key && seenGlyphs.has(key)) replacements.set(char, '')
      else { if (key) seenGlyphs.add(key); line.push(char) }
      if (char.lineBreakAfter || char.paragraphBreakAfter) { recoverLine(); line = [] }
    }
    if (line.length) recoverLine()
    plainRanges.push(plainText)
    enrichedRanges.push(selectedCharsText(chars, replacements))
  }
  if (normalizeSelectedText(plainRanges.join(" ")) !== normalizeSelectedText(annotationText)) return annotationText
  return enrichedRanges.join(" ").trim()
}

function selectedAction(kind: ReaderToolbarAction["kind"], reader: ReaderInstance, annotation?: SelectionAnnotation, primary?: boolean): ReaderToolbarAction {
  const action: ReaderToolbarAction = { kind, itemID: reader.itemID }
  if (kind !== "quote" && kind !== "translate") return action
  const internal = reader._internalReader
  primary ??= internal?._lastViewPrimary !== false
  if (!annotation) {
    annotation = (primary ? internal?._state?.primaryViewSelectionPopup : internal?._state?.secondaryViewSelectionPopup)?.annotation
  }
  if (typeof annotation?.text === "string" && annotation.text.trim()) {
    const text = annotation.text.trim()
    const activeView = primary ? internal?._primaryView : internal?._secondaryView
    action.text = normalizeSelectionLigatures(enrichSelectionScripts(text, activeView))
    // 异步 OCR 前保存副本；只在 range 文本与当前 popup 一致时使用多页坐标。
    const regions: OCRSelectionRegion[] = []
    const rangeTexts: string[] = []
    for (const range of activeView?._selectionRanges ?? []) {
      const pageIndex = range.position?.pageIndex
      const start = Math.min(range.anchorOffset ?? -1, range.headOffset ?? -1)
      const end = Math.max(range.anchorOffset ?? -1, range.headOffset ?? -1)
      const page = pageIndex === undefined ? undefined : activeView?._pdfPages?.[pageIndex]
      if (!page || !Number.isInteger(pageIndex) || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > page.chars.length) { regions.length = 0; break }
      const sliced = sliceSelectionChars(page.chars, range.anchorOffset!, range.headOffset!, range.text)
      if (!sliced) { regions.length = 0; break }
      const chars = sliced.chars
      const plain = selectedCharsText(chars)
      const rects = range.position?.rects?.length && range.position.rects.every(validRect)
        ? range.position.rects : chars.filter(char => !char.ignorable).map(charRect)
      if (rects.some(rect => !rect)) { regions.length = 0; break }
      regions.push({ pageIndex: pageIndex!, rects: rects.map(rect => [...rect!]) }); rangeTexts.push(plain)
    }
    if (regions.length && normalizeSelectedText(rangeTexts.join(' ')) === normalizeSelectedText(text)) selectionRegions.set(action, regions)
    else if (!activeView?._selectionRanges?.length && Number.isInteger(annotation.position?.pageIndex)
      && annotation.position?.rects?.length && annotation.position.rects.every(validRect)) {
      selectionRegions.set(action, [{ pageIndex: annotation.position.pageIndex!, rects: annotation.position.rects.map(rect => [...rect]) }])
    }
  }
  if (Number.isInteger(annotation?.position?.pageIndex)) action.pageIndex = annotation!.position!.pageIndex
  if (typeof annotation?.pageLabel === "string") action.pageLabel = annotation.pageLabel
  return action
}

const selectionRegions = new WeakMap<ReaderToolbarAction, OCRSelectionRegion[]>()

// 样式只命中自有节点；自有主题变量支持显式浅深色和跟随 Zotero，不覆盖 PDF。
const READER_TOOLS_CSS = `${READER_UI_THEME_CSS}

[data-jadense-reader-tools] {
  display:inline-flex;align-items:center;gap:2px;flex:none;box-sizing:border-box;
  padding:2px;border:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));border-radius:7px;
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-surface,transparent);
  font:inherit;-moz-window-dragging:no-drag;
}
[data-jadense-reader-tools] .jadense-reader-brand {
  display:flex;align-items:center;justify-content:center;flex:none;padding:0 6px 0 4px;margin-inline-end:2px;
  border-inline-end:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));
}
:is([data-jadense-reader-tools], .jadense-reader-actions) > button {
  appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;
  gap:5px;min-width:28px;height:28px;margin:0;padding:0 6px;border:0;border-radius:5px;
  background:transparent;color:inherit;font:inherit;font-size:calc(12px * var(--jdx-font-scale,1));font-weight:500;line-height:1;
  white-space:nowrap;cursor:pointer;-moz-window-dragging:no-drag;
}
:is([data-jadense-reader-tools], .jadense-reader-actions) > button:hover {
  background:var(--jdx-reader-hover,rgba(24,24,27,.06));
}
:is([data-jadense-reader-tools], .jadense-reader-actions) > button:active {
  background:var(--jdx-reader-active,rgba(24,24,27,.11));
}
:is([data-jadense-reader-tools], .jadense-reader-actions) > button:focus-visible,
:is([data-jadense-reader-tools], .jadense-reader-actions) > button:-moz-focusring {
  outline:2px solid var(--jdx-reader-accent,#0e7a55);outline-offset:1px;box-shadow:none!important;
}
:is([data-jadense-reader-tools], .jadense-reader-actions) svg {width:16px;height:16px;flex:none;pointer-events:none;}
[data-jadense-reader-tools] .jadense-reader-brand svg {width:20px;height:20px;}
/* 空闲时只排列图标，两侧边框等宽，让图标在整个按钮内居中。 */
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="idle"] {padding:0;border-inline-start:1px solid transparent;}
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime]:not([data-runtime="idle"]) {width:180px;max-width:32vw;gap:6px;overflow:hidden;}
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="running"] svg {transform-box:fill-box;transform-origin:center;animation:jdx-analysis-logo-spin 1.4s linear infinite;}
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="complete"] {color:var(--jdx-reader-text,CanvasText);box-shadow:inset 0 -2px var(--jdx-reader-accent,#0e7a55);}
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="error"] {box-shadow:inset 0 0 0 2px var(--jdx-reader-error,#b92b22);}
[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="retrying"],[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="paused"] {box-shadow:inset 0 0 0 1px var(--jdx-reader-warning,#b4690e);}
[data-jadense-reader-tools][data-compact="true"] .jadense-reader-brand[data-runtime]:not([data-runtime="idle"]) {width:auto;max-width:100px;padding:0 4px;gap:0;overflow:hidden;}
[data-jadense-reader-tools] .jadense-reader-runtime-stop[hidden] {display:none!important;}
.jadense-reader-runtime-label {overflow:hidden;text-overflow:ellipsis;}
.jadense-reader-runtime-label:empty {display:none;}
@keyframes jdx-analysis-logo-spin {to {transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce) {[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="running"] svg {animation:none;}}
/* 默认原生样式保持 Zotero 原本弹窗结构；单行工具条仅保留原生定位与自定义插槽。 */
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="native"] {
  display:flex;flex-wrap:wrap;width:100%;max-width:100%;min-width:0;
  margin-top:4px;padding:3px;background:var(--jdx-reader-surface,transparent);
}
/* 选文插槽受宿主弹窗宽度限制；大字号或长标签换行，不撑宽原生颜色/批注工具。 */
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="native"] > button {
  flex:1 1 auto;max-width:100%;height:auto;min-height:28px;padding:5px 6px;
  white-space:normal;line-height:1.3;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="native"] .jadense-reader-label {min-width:0;overflow-wrap:anywhere;}
[data-jadense-selection-popup] {
  max-width:none!important;padding:0!important;gap:0!important;
  background:transparent!important;border-radius:0!important;box-shadow:none!important;
}
[data-jadense-selection-popup]::before,
[data-jadense-selection-popup]::after {display:none!important;}
[data-jadense-selection-popup] > .colors,
[data-jadense-selection-popup] > .tool-toggle,
[data-jadense-selection-popup] > .wide-button {display:none!important;}
[data-jadense-selection-popup] > .custom-sections {display:block!important;padding:0!important;}
[data-jadense-selection-popup] > .custom-sections > .section {padding:0!important;border:0!important;}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] {
  position:relative;display:inline-flex;flex-wrap:nowrap;align-items:center;gap:2px;box-sizing:border-box;
  width:max-content;max-width:calc(100vw - 16px);min-width:0;height:38px;margin:0;padding:3px;overflow:visible;
  border:1px solid var(--jdx-reader-selection-border,var(--jdx-reader-border));border-radius:9px;
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-selection-surface,var(--jdx-reader-surface));
  box-shadow:0 4px 16px var(--jdx-reader-selection-shadow,rgba(18,18,22,.12)),0 1px 3px var(--jdx-reader-selection-shadow-sm,rgba(18,18,22,.06));
  -moz-user-select:none;user-select:none;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-action {
  flex:none;width:30px;height:30px;min-width:30px;padding:0;gap:0;border-radius:6px;
  transition:background-color 140ms ease,color 140ms ease;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-action:hover {
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-hover,rgba(24,24,27,.06));
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-action:active {
  color:var(--jdx-reader-accent,#0e7a55);background:var(--jdx-reader-accent-soft,rgba(14,122,85,.10));
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] .jadense-selection-action svg {
  width:17px;height:17px;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] .jadense-selection-highlight-icon {
  position:relative;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:18px;height:20px;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] .jadense-selection-highlight-icon svg {
  width:15px;height:15px;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] .jadense-selection-color-cue {
  display:block;width:14px;height:2.5px;border-radius:999px;
  box-shadow:0 0 0 .5px var(--jdx-reader-swatch-border,rgba(24,24,27,.16));
}
[data-jadense-reader-tools="renderTextSelectionPopup"] .jadense-selection-divider,
[data-jadense-selection-style-panel] .jadense-selection-divider {
  flex:none;width:1px;height:18px;margin:0 3px;background:var(--jdx-reader-line,rgba(24,24,27,.11));
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-style-trigger {
  flex:none;width:22px;height:30px;min-width:22px;padding:0;border-radius:6px;color:var(--jdx-reader-muted,currentColor);
  transition:background-color 140ms ease,color 140ms ease;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-style-trigger:hover {
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-hover,rgba(24,24,27,.06));
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-style-trigger[aria-expanded="true"] {
  color:var(--jdx-reader-accent,#0e7a55);background:var(--jdx-reader-accent-soft,rgba(14,122,85,.10));
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-style-trigger svg {
  width:13px;height:13px;transition:transform 140ms ease-out;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"][data-selection-style-side="left"] > .jadense-selection-style-trigger svg {
  transform:rotate(180deg);
}
[data-jadense-reader-tools="renderTextSelectionPopup"] button:focus-visible,
[data-jadense-reader-tools="renderTextSelectionPopup"] button:-moz-focusring,
[data-jadense-selection-style-panel] button:focus-visible,
[data-jadense-selection-style-panel] button:-moz-focusring {
  box-shadow:none!important;border-color:transparent!important;
  outline:2px solid var(--jdx-reader-accent,#0e7a55)!important;outline-offset:1px!important;
}
[data-jadense-reader-tools="renderTextSelectionPopup"][data-busy="true"] button {cursor:progress;}
[data-jadense-selection-style-panel] {
  position:absolute;z-index:10002;box-sizing:border-box;display:flex;align-items:center;
  width:max-content;max-width:calc(100vw - 16px);height:38px;padding:3px 5px;
  border:1px solid var(--jdx-reader-selection-border,var(--jdx-reader-border));border-radius:9px;
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-selection-surface,var(--jdx-reader-surface));
  box-shadow:0 4px 16px var(--jdx-reader-selection-shadow,rgba(18,18,22,.12)),0 1px 3px var(--jdx-reader-selection-shadow-sm,rgba(18,18,22,.06));
}
[data-jadense-selection-style-panel][hidden] {display:none!important;}
[data-jadense-selection-style-panel] .jadense-selection-colors {
  display:flex;align-items:center;gap:4px;margin:0;padding:0 2px;flex:none;
}
[data-jadense-selection-style-panel] .jadense-selection-color {
  appearance:none;box-sizing:border-box;display:grid;place-items:center;
  width:24px;height:24px;min-width:24px;margin:0;padding:0;
  border:0;border-radius:999px;background:transparent;box-shadow:none;cursor:pointer;
  transition:background-color 140ms ease;
}
[data-jadense-selection-style-panel] .jadense-selection-color:hover {background:var(--jdx-reader-hover,rgba(24,24,27,.06));}
[data-jadense-selection-style-panel] .jadense-selection-color:active {background:var(--jdx-reader-active,rgba(24,24,27,.11));}
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"],
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:hover,
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:active {
  background:transparent;box-shadow:none;
}
[data-jadense-selection-style-panel] .jadense-selection-color:focus-visible,
[data-jadense-selection-style-panel] .jadense-selection-color:-moz-focusring {
  outline-offset:0!important;
}
[data-jadense-selection-style-panel] .jadense-selection-color-dot {
  display:block;width:16px;height:16px;border-radius:50%;
  box-shadow:inset 0 0 0 1px var(--jdx-reader-swatch-border,rgba(24,24,27,.16));
  transition:transform 140ms cubic-bezier(.2,.8,.2,1),width 140ms ease,height 140ms ease,box-shadow 140ms ease;
}
[data-jadense-selection-style-panel] .jadense-selection-color:hover .jadense-selection-color-dot {transform:scale(1.12);}
[data-jadense-selection-style-panel] .jadense-selection-color:active .jadense-selection-color-dot {transform:scale(.92);}
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"] .jadense-selection-color-dot {
  width:14px;height:14px;
  box-shadow:0 0 0 1.5px var(--jdx-reader-selection-surface,var(--jdx-reader-surface)),0 0 0 3px var(--jdx-reader-text,CanvasText),inset 0 0 0 1px var(--jdx-reader-swatch-border,rgba(24,24,27,.16));
}
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:focus-visible .jadense-selection-color-dot,
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:-moz-focusring .jadense-selection-color-dot {
  box-shadow:inset 0 0 0 1px var(--jdx-reader-swatch-border,rgba(24,24,27,.16));
}
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:hover .jadense-selection-color-dot {transform:scale(1.06);}
[data-jadense-selection-style-panel] .jadense-selection-color[aria-pressed="true"]:active .jadense-selection-color-dot {transform:scale(.94);}
[data-jadense-selection-style-panel] .jadense-selection-modes {
  display:inline-flex;align-items:center;gap:2px;margin:0;padding:2px;
  border-radius:7px;background:var(--jdx-reader-mode-track,rgba(24,24,27,.06));flex:none;
}
[data-jadense-selection-style-panel] .jadense-selection-mode {
  appearance:none;box-sizing:border-box;display:inline-grid;place-items:center;
  width:28px;height:24px;min-width:28px;margin:0;padding:0;
  border:1px solid transparent;border-radius:5px;color:var(--jdx-reader-muted,currentColor);
  background:transparent;cursor:pointer;
  transition:color 140ms ease,background-color 140ms ease,box-shadow 140ms ease;
}
[data-jadense-selection-style-panel] .jadense-selection-mode:hover {color:var(--jdx-reader-text,CanvasText);}
[data-jadense-selection-style-panel] .jadense-selection-mode[aria-pressed="true"] {
  border-color:var(--jdx-reader-line,rgba(24,24,27,.11));
  color:var(--jdx-reader-accent,#0e7a55);background:var(--jdx-reader-mode-active,var(--jdx-reader-background,Canvas));
  box-shadow:0 1px 2px var(--jdx-reader-selection-shadow-sm,rgba(18,18,22,.08));
}
[data-jadense-selection-style-panel] .jadense-selection-mode svg {width:15px;height:15px;}
@media(prefers-reduced-motion:reduce) {
  [data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > button,
  [data-jadense-reader-tools="renderTextSelectionPopup"][data-jadense-selection-toolbar="single-row"] > .jadense-selection-style-trigger svg,
  [data-jadense-selection-style-panel] .jadense-selection-color,
  [data-jadense-selection-style-panel] .jadense-selection-color-dot,
  [data-jadense-selection-style-panel] .jadense-selection-mode {transition:none;}
}
[data-jadense-translation-panel] {
  position:fixed;z-index:10000;top:56px;right:16px;display:grid;grid-template-rows:auto minmax(0,1fr) auto;
  box-sizing:border-box;width:min(430px,calc(100vw - 16px));min-width:min(300px,calc(100vw - 16px));min-height:min(200px,calc(100vh - 16px));max-width:calc(100vw - 16px);max-height:min(560px,calc(100vh - 16px));overflow:hidden;
  border:1px solid var(--jdx-reader-border,rgba(24,24,27,.16));border-radius:8px;
  color:var(--jdx-reader-text,CanvasText);background:var(--jdx-reader-background,Canvas);
  box-shadow:0 8px 24px rgba(0,0,0,.14);font:calc(13px * var(--jdx-font-scale,1))/1.65 system-ui,sans-serif;
}
[data-jadense-translation-panel][hidden] {display:none;}
[data-jadense-translation-panel] header {display:grid;gap:6px;padding:8px 10px 9px;border-bottom:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));}
[data-jadense-translation-panel] header strong {font-size:calc(13px * var(--jdx-font-scale,1));}
[data-jadense-translation-panel] button {appearance:none;border:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));border-radius:5px;padding:5px 9px;color:inherit;background:transparent;font:inherit;cursor:pointer;}
[data-jadense-translation-panel] button:hover:not(:disabled) {background:var(--jdx-reader-hover,rgba(24,24,27,.06));}
[data-jadense-translation-panel] button:focus-visible {outline:2px solid var(--jdx-reader-text,CanvasText);outline-offset:1px;}
[data-jadense-translation-panel] button:disabled {cursor:default;opacity:.5;}
.jadense-translation-heading {display:flex;align-items:center;gap:8px;min-width:0;}
.jadense-translation-heading strong {flex:none;line-height:1.4;}
.jadense-translation-progress {flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--jdx-reader-muted,currentColor);font-size:calc(11px * var(--jdx-font-scale,1));font-variant-numeric:tabular-nums;}
.jadense-translation-progress[hidden] {display:none!important;}
.jadense-translation-header-actions {display:flex;align-items:center;gap:4px;margin-inline-start:auto;}
[data-jadense-translation-panel] .jadense-translation-pin {display:inline-grid;place-items:center;width:28px;height:28px;padding:0;border-color:transparent;color:var(--jdx-reader-muted,currentColor);}
.jadense-translation-pin svg {width:16px;height:16px;}
[data-jadense-translation-panel] .jadense-translation-pin:hover:not(:disabled) {color:var(--jdx-reader-text,CanvasText);}
[data-jadense-translation-panel] .jadense-translation-pin[aria-pressed="true"] {color:var(--jdx-reader-accent,#0e7a55);background:var(--jdx-reader-accent-soft,rgba(14,122,85,.10));border-color:var(--jdx-reader-accent,#0e7a55);}
[data-jadense-translation-panel] .jadense-translation-pin[aria-pressed="true"]:hover:not(:disabled) {color:var(--jdx-reader-accent,#0e7a55);}
[data-jadense-translation-panel] .jadense-translation-pin:focus-visible {outline:2px solid var(--jdx-reader-text,CanvasText);outline-offset:1px;}
[data-jadense-translation-panel] .jadense-translation-close {display:inline-grid;place-items:center;width:28px;height:28px;padding:0;border-color:transparent;color:var(--jdx-reader-muted,currentColor);}
[data-jadense-translation-panel] .jadense-translation-close:hover:not(:disabled) {color:var(--jdx-reader-text,CanvasText);}
[data-jadense-translation-panel] .jadense-translation-close:focus-visible {outline:2px solid var(--jdx-reader-text,CanvasText);outline-offset:1px;}
.jadense-translation-close svg {width:16px;height:16px;}
.jadense-translation-controls {display:flex;align-items:center;gap:6px;min-width:0;}
.jadense-translation-sr-only {position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip:rect(0 0 0 0)!important;clip-path:inset(50%)!important;white-space:nowrap!important;}
.jadense-translation-content {min-height:0;overflow-y:auto;padding:10px 12px 8px;overscroll-behavior:contain;}
.jadense-translation-label {margin:0 0 4px;color:var(--jdx-reader-muted,currentColor);font-size:calc(11px * var(--jdx-font-scale,1));font-weight:650;letter-spacing:.02em;}
.jadense-translation-text {margin:0 0 14px;white-space:pre-wrap;overflow-wrap:anywhere;}
/* 覆盖阅读器宿主的禁选样式，原文和 Markdown 译文均允许原生拖选复制。 */
[data-jadense-translation-panel] .jadense-translation-text,
[data-jadense-translation-panel] .jadense-translation-text * {-moz-user-select:text;user-select:text;}
.jadense-translation-result {margin-bottom:0;padding:0;border-radius:0;background:transparent;}
.jadense-translation-source {margin-top:6px;border-top:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));}
.jadense-translation-source summary {cursor:pointer;padding:7px 0 3px;color:var(--jdx-reader-muted,currentColor);font-size:calc(11px * var(--jdx-font-scale,1));font-weight:650;}
.jadense-translation-source .jadense-translation-text {margin:0 0 4px;}
.jadense-translation-result[data-error="true"] {color:var(--jdx-reader-error,#b92b22);}
.jadense-translation-markdown:not([data-error="true"]) {white-space:normal;}
.jadense-translation-markdown:not([data-error="true"]) > :first-child {margin-top:0;}
.jadense-translation-markdown:not([data-error="true"]) > :last-child {margin-bottom:0;}
.jadense-translation-markdown p,.jadense-translation-markdown ul,.jadense-translation-markdown ol,.jadense-translation-markdown blockquote,.jadense-translation-markdown pre,.jadense-translation-markdown table {margin:0 0 10px;}
.jadense-translation-markdown ul,.jadense-translation-markdown ol {padding-inline-start:22px;}
.jadense-translation-markdown blockquote {border-inline-start:3px solid var(--jdx-reader-border,rgba(24,24,27,.18));padding-inline-start:10px;color:var(--jdx-reader-muted,currentColor);}
.jadense-translation-markdown code {border-radius:3px;padding:1px 4px;background:var(--jdx-reader-hover,rgba(24,24,27,.07));font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em;}
.jadense-translation-markdown pre {max-width:100%;overflow:auto;border-radius:5px;padding:9px;background:var(--jdx-reader-hover,rgba(24,24,27,.07));}
.jadense-translation-markdown pre code {padding:0;background:transparent;white-space:pre;}
.jadense-translation-markdown table {display:block;max-width:100%;overflow:auto;border-collapse:collapse;}
.jadense-translation-markdown th,.jadense-translation-markdown td {border:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));padding:4px 6px;text-align:start;}
.jadense-translation-markdown a {color:inherit;text-decoration:underline;text-underline-offset:2px;}
.jadense-translation-markdown .katex {font-size:1.04em;}
.jadense-translation-markdown .katex-display {display:block;max-width:100%;overflow-x:auto;overflow-y:hidden;margin:10px 0;padding-block:2px;}
.jadense-translation-markdown .jdx-math-error {color:var(--jdx-reader-error,#b92b22);}
.jadense-translation-actions {display:flex;align-items:center;gap:8px;justify-content:flex-end;padding:5px 10px;border-top:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));}
.jadense-translation-languages {display:flex;flex:0 1 auto;align-items:center;gap:4px;min-width:0;max-width:calc(100% - 5.5em);}
.jadense-translation-languages select {box-sizing:border-box;flex:0 1 auto;width:auto;min-width:0;max-width:9em;height:28px;padding:2px 4px;border:1px solid var(--jdx-reader-line,rgba(24,24,27,.11));border-radius:5px;color:inherit;background:var(--jdx-reader-background,Canvas);font:calc(12px * var(--jdx-font-scale,1)) system-ui,sans-serif;}
.jadense-translation-languages select:focus-visible {outline:2px solid var(--jdx-reader-text,CanvasText);outline-offset:1px;}
.jadense-translation-run {flex:none;margin-inline-start:auto;min-height:28px;padding:0 9px!important;border-color:transparent!important;background:var(--jdx-reader-accent-soft,rgba(14,122,85,.10))!important;color:var(--jdx-reader-accent,#0e7a55)!important;font-size:calc(12px * var(--jdx-font-scale,1))!important;font-weight:650;white-space:nowrap;}
.jadense-translation-run:hover:not(:disabled) {border-color:var(--jdx-reader-accent,#0e7a55)!important;}
.jadense-translation-run[data-mode="stop"] {background:var(--jdx-reader-hover,rgba(24,24,27,.06))!important;color:var(--jdx-reader-text,CanvasText)!important;}
[data-jadense-reader-tools] select {box-sizing:border-box;max-width:100%;min-width:0;padding:4px 6px;border:1px solid var(--jdx-reader-line);border-radius:5px;background:var(--jdx-reader-background,Canvas);color:inherit;font:inherit;}
[data-jadense-reader-tools="renderTextSelectionPopup"] > select {flex:1 1 100%;width:100%;}
.jadense-translation-language-hint {margin:0;color:var(--jdx-reader-muted,currentColor);font-size:calc(11px * var(--jdx-font-scale,1));}
[data-jadense-reader-tools] .jadense-reader-actions-toggle {display:none;width:28px;padding:0;font-size:14px;letter-spacing:1px;}
.jadense-reader-actions {display:inline-flex;align-items:center;gap:2px;color:var(--jdx-reader-text,CanvasText);}
[data-jadense-reader-tools][data-compact=true] > .jadense-reader-actions {display:none;}
[data-jadense-reader-tools][data-compact=true] > .jadense-reader-actions-toggle {display:inline-flex;}
[data-jadense-action-menu] {position:fixed;z-index:10003;display:flex;flex-direction:column;align-items:stretch;gap:3px;box-sizing:border-box;width:max-content;min-width:170px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow-y:auto;padding:6px;border:1px solid var(--jdx-reader-line);border-radius:9px;background:var(--jdx-reader-background,Canvas);box-shadow:0 8px 28px rgba(0,0,0,.18);}
[data-jadense-action-menu] > button {justify-content:flex-start;min-height:34px;height:auto;padding:9px 10px;white-space:normal;text-align:start;}

`

const READER_ACTION_ICONS: Record<ReaderToolbarAction["kind"], string> = {
  fullTranslate: "M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h6",
  references: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h6",
  attach: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 9h8 M8 13h5",
  analyze: "M11 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v3 M14 2v6h6 M8 12h2 M8 16h1 M20 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M19 19l3 3",
  translate: "M3 5h12 M9 3v2 M5 5c0 5 6 9 8 9 M13 5c0 5-6 9-8 9 M14 21l4-10 4 10 M15.5 17h5",
  quote: "M4 6h6v7H6c0 3-1 5-3 6 M4 6v7 M14 6h6v7h-4c0 3-1 5-3 6 M14 6v7",
}

/** 简阅入口沿用工作台「阅读」的书本图形，同一语义在插件各处保持同一图标。 */
const SIMPLE_READING_ICON = "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15"

/** 对照翻译使用常见的 Languages 图标，路径与提供的 languages.svg 一致。 */
const LANGUAGES_ICON = [
  "m5 8 6 6",
  "m4 14 6-6 2-3",
  "M2 5h12",
  "M7 2h1",
  "m22 22-5-10-5 10",
  "M14 18h6",
] as const

let translationPanelSequence = 0
let selectionStylePanelSequence = 0

/** 统一线性图标仅作装饰；完整动作名仍由原生 button 的 aria-label/title 承担。 */
function lineIcon(doc: Document, d: string | readonly string[], strokeWidth = "1.7"): SVGSVGElement {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": strokeWidth,
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false",
  })) svg.setAttribute(name, value)
  for (const pathData of typeof d === "string" ? [d] : d) {
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path")
    path.setAttribute("d", pathData)
    svg.append(path)
  }
  return svg
}

function actionIcon(doc: Document, kind: ReaderToolbarAction["kind"]): SVGSVGElement {
  return lineIcon(doc, READER_ACTION_ICONS[kind])
}

const SELECTION_HIGHLIGHT_ICON = [
  "M14.5 5.5l4 4",
  "M12.5 7.5l4 4",
  "M4 20l4.5-1 9.5-9.5a2.83 2.83 0 0 0-4-4L4.5 15z",
] as const

const SELECTION_UNDERLINE_ICON = [
  "M6 4v6a6 6 0 0 0 12 0V4",
  "M5 20h14",
] as const

const SELECTION_ANNOTATION_COLOR_LABELS: Record<SelectionAnnotationColor, { zh: string; en: string }> = {
  '#ffd400': { zh: '黄色', en: 'Yellow' },
  '#ff6666': { zh: '红色', en: 'Red' },
  '#5fb236': { zh: '绿色', en: 'Green' },
  '#2ea8e5': { zh: '蓝色', en: 'Blue' },
  '#a28ae5': { zh: '紫色', en: 'Purple' },
  '#e56eee': { zh: '品红', en: 'Magenta' },
  '#f19837': { zh: '橙色', en: 'Orange' },
  '#aaaaaa': { zh: '灰色', en: 'Gray' },
}

function selectionAnnotationColorLabel(color: SelectionAnnotationColor): string {
  const label = SELECTION_ANNOTATION_COLOR_LABELS[color]
  return uiText(label.zh, label.en)
}

function selectionAnnotationModeLabel(type: SelectionAnnotationType): string {
  return type === 'highlight' ? uiText('高亮', 'Highlight') : uiText('下划线', 'Underline')
}

function normalizedCSSColor(value: string | null | undefined): string | undefined {
  const text = value?.trim().toLowerCase()
  if (!text) return undefined
  const hex = text.match(/^#([\da-f]{3}|[\da-f]{6})$/iu)?.[1]
  if (hex) return `#${hex.length === 3 ? [...hex].map(char => char + char).join('') : hex}`
  const rgb = text.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/iu)
  if (!rgb) return undefined
  if (rgb[4] !== undefined) {
    const alpha = Number(rgb[4])
    if (!Number.isFinite(alpha) || alpha <= 0) return undefined
  }
  const channels = rgb.slice(1, 4).map(Number)
  if (channels.some(channel => channel < 0 || channel > 255)) return undefined
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('')}`
}

const SELECTION_ANNOTATION_COLOR_SET = new Set<string>(SELECTION_ANNOTATION_COLORS)

function elementCSSColors(node: HTMLElement): string[] {
  const style = node.style
  const raw: Array<string | null | undefined> = [
    node.getAttribute('data-color'),
    node.getAttribute('fill'),
    style.backgroundColor,
    style.fill,
    style.color,
    style.getPropertyValue?.('background-color'),
    style.getPropertyValue?.('fill'),
    style.getPropertyValue?.('color'),
  ]
  try {
    const computed = node.ownerDocument?.defaultView?.getComputedStyle?.(node)
    if (computed) {
      raw.push(
        computed.fill,
        computed.backgroundColor,
        computed.color,
        computed.getPropertyValue?.('fill'),
        computed.getPropertyValue?.('background-color'),
        computed.getPropertyValue?.('color'),
      )
    }
  } catch { /* 测试桩或已卸载窗口可能没有可用的 getComputedStyle。 */ }
  const colors: string[] = []
  for (const candidate of raw) {
    const color = normalizedCSSColor(candidate)
    if (color && !colors.includes(color)) colors.push(color)
  }
  return colors
}

function nativeButtonColors(button: HTMLElement): string[] {
  const colors: string[] = []
  const add = (value: string | null | undefined) => {
    const color = normalizedCSSColor(value)
    if (color && !colors.includes(color)) colors.push(color)
  }
  // 优先读取显式 data-color，其次优先于按钮外壳色读取内部色块/SVG 颜色，避免中性背景色抢占。
  add(button.getAttribute('data-color'))
  const descendants = Array.from(button.querySelectorAll<HTMLElement>('*'))
  for (const node of descendants) add(node.getAttribute('data-color'))
  for (const node of descendants) {
    for (const color of elementCSSColors(node)) add(color)
  }
  for (const color of elementCSSColors(button)) add(color)
  return colors
}

/** 优先按颜色属性匹配；只有宿主暴露了有效调色板元数据时才禁止下标回退，避免中性外壳色误阻断。 */
export function findNativeColorButton(popup: HTMLElement, color: SelectionAnnotationColor): HTMLButtonElement | undefined {
  const buttons = Array.from(popup.querySelector<HTMLElement>('.colors')?.querySelectorAll<HTMLButtonElement>('.color-button') ?? [])
  let hasPaletteMetadata = false
  for (const button of buttons) {
    const colors = nativeButtonColors(button)
    if (colors.includes(color)) return button
    if (colors.some(value => SELECTION_ANNOTATION_COLOR_SET.has(value))) hasPaletteMetadata = true
  }
  if (hasPaletteMetadata) return undefined
  const index = SELECTION_ANNOTATION_COLORS.indexOf(color)
  return index >= 0 ? buttons[index] : undefined
}

/** React 可能替换原生模式按钮；变更观察和超时共同等待新节点进入 active 状态。 */
function waitForNativeSelectionMode(popup: HTMLElement, type: SelectionAnnotationType, timeout = 300): Promise<boolean> {
  const active = () => popup.querySelector<HTMLElement>('.tool-toggle')?.querySelector<HTMLElement>(`.${type}`)?.classList.contains('active') === true
  if (active()) return Promise.resolve(true)
  return new Promise(resolve => {
    let settled = false, observer: MutationObserver | undefined, pollTimer: ReturnType<typeof setTimeout> | undefined
    const deadline = { timer: undefined as ReturnType<typeof setTimeout> | undefined }
    const finish = (value: boolean) => {
      if (settled) return
      settled = true
      observer?.disconnect()
      if (pollTimer !== undefined) clearTimeout(pollTimer)
      if (deadline.timer !== undefined) clearTimeout(deadline.timer)
      resolve(value)
    }
    const inspect = () => {
      if (!popup.isConnected) finish(false)
      else if (active()) finish(true)
    }
    const win = popup.ownerDocument.defaultView as (Window & {
      MutationObserver?: typeof MutationObserver
      Object?: ObjectConstructor
      Array?: ArrayConstructor
    }) | null
    const Observer = win?.MutationObserver
    if (Observer) {
      try {
        observer = new Observer(inspect)
        // Gecko 的 Observer 字典与嵌套数组必须属于被观察文档的 realm，否则跨 compartment 会抛错。
        const options = (win?.Object ? new win.Object() : {}) as {
          attributes: boolean
          attributeFilter: string[]
          childList: boolean
          subtree: boolean
        }
        options.attributes = true
        options.attributeFilter = win?.Array?.of ? win.Array.of('class') : ['class']
        options.childList = true
        options.subtree = true
        observer.observe(popup, options)
      } catch { observer = undefined }
    }
    const poll = () => {
      if (settled) return
      inspect()
      if (!settled) pollTimer = setTimeout(poll, 20)
    }
    deadline.timer = setTimeout(() => finish(active()), timeout)
    poll()
  })
}

/**
 * Zotero 的原生颜色按钮没有稳定的事件 API；通过仍然挂载但视觉隐藏的按钮完成批注。
 * React 更新模式时会重建插件自定义分区，因此异步阶段必须只持有 popup 根节点。
 */
async function addNativeSelectionAnnotation(popup: HTMLElement, style: SelectionAnnotationStyle): Promise<boolean> {
  const toggle = popup.querySelector<HTMLElement>('.tool-toggle')
  const initialMode = toggle?.querySelector<HTMLButtonElement>(`.${style.type}`)
  if (!initialMode) return false
  if (!initialMode.classList.contains('active')) {
    initialMode.click()
  }
  if (!await waitForNativeSelectionMode(popup, style.type) || !popup.isConnected) return false
  const colorButton = findNativeColorButton(popup, style.color)
  if (!colorButton?.isConnected) return false
  colorButton.click()
  return true
}

export function readerTranslationIcon(doc: Document): SVGSVGElement {
  return actionIcon(doc, "translate")
}

/** 文章与本句使用相同的原生语言选择框；仅源语言提供自动识别。 */
function translationLanguageControls(doc: Document, scope: "文章" | "本句") {
  const element = doc.createElement("span")
  element.className = "jadense-translation-languages"
  element.setAttribute(scope === "文章" ? "data-jadense-article-languages" : "data-jadense-sentence-languages", "")
  element.setAttribute("role", "group")
  const scopeLabel = uiText(scope, scope === "文章" ? "Document " : "Selection ")
  element.setAttribute("aria-label", uiText(`${scope}翻译语言`, `${scopeLabel}translation languages`))
  const select = (label: string, source: boolean) => {
    const control = doc.createElement("select")
    control.setAttribute("aria-label", `${scopeLabel}${label}`)
    control.title = `${scopeLabel}${label}`
    for (const language of source ? [{ value: "auto", label: "自动识别" }, ...TRANSLATION_LANGUAGES] : TRANSLATION_LANGUAGES) {
      const option = doc.createElement("option")
      option.value = language.value
      option.textContent = translationLanguageDisplayLabel(language.value)
      control.append(option)
    }
    return control
  }
  const source = select(uiText("源语言", "source language"), true)
  const target = select(uiText("目标语言", "target language"), false)
  const arrow = doc.createElement("span")
  arrow.textContent = "→"
  arrow.setAttribute("aria-hidden", "true")
  element.append(source, arrow, target)
  const set = (languages: TranslationLanguages) => {
    source.value = languages.sourceLanguage
    target.value = languages.targetLanguage
  }
  set(DEFAULT_TRANSLATION_LANGUAGES)
  return {
    element, source, target, set,
    get: () => normalizeTranslationLanguages({ sourceLanguage: source.value, targetLanguage: target.value }),
    disable: (disabled: boolean) => { source.disabled = disabled; target.disabled = disabled },
  }
}

/** 在原生扩展插槽内追加小型按钮；不重排 Zotero 自有控件，卸载时移除监听与 DOM。 */
export function registerReaderTools(
  zotero: ZoteroReaderHost,
  pluginID: string,
  onAction: (action: ReaderAction, hooks?: ReaderActionHooks) => void | ReaderActionResult | Promise<void | ReaderActionResult>,
  onOpenManager?: (section?: 'settings-connection') => void,
): () => void {
  initializeUiLocale(zotero)
  const themeCleanups = new Map<HTMLElement, () => void>()
  const themeRoot = (root: HTMLElement) => {
    root.setAttribute("data-jadense-reader-theme", "")
    themeCleanups.set(root, observeTheme(zotero, root))
  }
  const nodes = new Set<HTMLElement>()
  const handlers = new Map<ReaderEventType, ReaderHandler>()
  const viewCleanups = new Map<Document, () => void>()
  const analysisCleanups = new Map<HTMLElement, () => void>()
  const toolbarMenus = new Map<HTMLElement, ReturnType<typeof bindReaderActionMenu>>()
  const selectionAnchors = new Map<Document, () => { left: number; top: number; bottom: number } | undefined>()
  const automaticSelections = new Map<Document, { key: string; group: HTMLElement; timer: ReturnType<typeof setTimeout> }>()
  const selectionJobs = new Map<Document, AbortController>()
  const preparedSelections = new WeakSet<ReaderToolbarAction>()
  const selectionPopupRoots = new WeakMap<HTMLElement, HTMLElement>()
  const selectionPopupCleanups = new WeakMap<HTMLElement, () => void>()
  const selectionPopupObservers = new WeakMap<HTMLElement, MutationObserver>()
  const busySelectionPopups = new WeakSet<HTMLElement>()
  const scheduledPopupAttributeCleanup = new WeakSet<HTMLElement>()
  let closeOpenSelectionStylePanel: (() => void) | undefined
  let selectionAnnotationStyle = readSelectionAnnotationStyle(zotero)
  const setPopupBusy = (popup: HTMLElement, busy: boolean) => {
    if (busy) busySelectionPopups.add(popup)
    else busySelectionPopups.delete(popup)
    for (const node of nodes) {
      if (selectionPopupRoots.get(node) !== popup) continue
      if (busy) node.dataset.busy = "true"
      else delete node.dataset.busy
    }
  }
  const clearPopupAttributeLater = (popup: HTMLElement, immediate = false) => {
    if (scheduledPopupAttributeCleanup.has(popup)) return
    scheduledPopupAttributeCleanup.add(popup)
    const clear = () => {
      scheduledPopupAttributeCleanup.delete(popup)
      if (![...nodes].some(node => selectionPopupRoots.get(node) === popup)) popup.removeAttribute("data-jadense-selection-popup")
    }
    if (immediate) { clear(); return }
    const win = popup.ownerDocument.defaultView
    if (win?.requestAnimationFrame) win.requestAnimationFrame(clear)
    else setTimeout(clear, 0)
  }
  const removeSelectionPopupArtifacts = (group: HTMLElement, immediatePopupAttribute = false) => {
    selectionPopupCleanups.get(group)?.()
    selectionPopupCleanups.delete(group)
    selectionPopupObservers.get(group)?.disconnect()
    selectionPopupObservers.delete(group)
    const popup = selectionPopupRoots.get(group)
    selectionPopupRoots.delete(group)
    if (popup && ![...nodes].some(node => node !== group && selectionPopupRoots.get(node) === popup)) {
      clearPopupAttributeLater(popup, immediatePopupAttribute)
    }
  }
  const documents = new Map<Document, {
    show: (anchor: HTMLElement, text: string) => void
    hide: () => void
    dismiss: () => boolean
    dismissOnOutsideClick: (event: MouseEvent) => void
    beginTranslation: (selection: ReaderToolbarAction) => number
    setTranslationLanguages: (requestID: number, languages: TranslationLanguages) => boolean
    setTranslationSource: (requestID: number, selection: ReaderToolbarAction) => boolean
    updateTranslation: (requestID: number, text: string) => void
    updateProgress: (requestID: number, progress: RequestProgress) => void
    finishTranslation: (requestID: number, text: string, error?: boolean) => void
    announceSelectionAnnotationStyle: (message: string) => void
    remove: () => void
    reposition: () => void
    refreshSettings: () => void
  }>()
  let active = true
  const refreshSettings = () => {
    for (const entry of documents.values()) entry.refreshSettings()
  }
  let settingsObserver: unknown
  try { settingsObserver = settingsPrefs(zotero)?.registerObserver?.(SELECTION_PREF, refreshSettings, true) } catch { /* 无观察器时仍在每次调用读取偏好。 */ }
  // 每个 reader document 共享一份 CSS 和就地提示，避免选区弹出层反复创建样式。
  const documentTools = (doc: Document) => {
    const existing = documents.get(doc)
    if (existing) return existing
    const style = doc.createElement("style")
    style.setAttribute("data-jadense-reader-style", "")
    style.textContent = READER_TOOLS_CSS
    const styleHost = doc.head || doc.documentElement
    styleHost.append(style)
    const noticeHost = doc.body || doc.documentElement
    const translationPanel = doc.createElement("aside")
    translationPanel.setAttribute("data-jadense-translation-panel", "")
    translationPanel.setAttribute("role", "region")
    translationPanel.setAttribute("aria-label", uiText("智能翻译结果", "AI translation result"))
    translationPanel.hidden = true
    const annotationStatus = doc.createElement("span")
    annotationStatus.className = "jadense-translation-sr-only"
    annotationStatus.setAttribute("data-jadense-selection-annotation-status", "")
    annotationStatus.setAttribute("role", "status")
    annotationStatus.setAttribute("aria-live", "polite")
    annotationStatus.setAttribute("aria-atomic", "true")
    let annotationStatusTimer: ReturnType<typeof setTimeout> | undefined
    const translationHeader = doc.createElement("header")
    const translationTitle = doc.createElement("strong")
    translationTitle.textContent = uiText("智能翻译", "AI translation")
    const headerActions = doc.createElement("div")
    headerActions.className = "jadense-translation-header-actions"
    const progressText = doc.createElement("span")
    progressText.className = "jadense-translation-progress"
    progressText.setAttribute("role", "status")
    progressText.setAttribute("aria-live", "polite")
    progressText.setAttribute("aria-atomic", "true")
    progressText.hidden = true
    const translationPin = doc.createElement("button")
    translationPin.type = "button"
    translationPin.className = "jadense-translation-pin"
    const pinLabel = uiText("钉住浮窗", "Pin translation panel")
    translationPin.setAttribute("aria-label", pinLabel)
    translationPin.append(lineIcon(doc, [
      "M12 17v5",
      "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
    ]))
    const translationClose = doc.createElement("button")
    translationClose.type = "button"
    translationClose.className = "jadense-translation-close"
    translationClose.setAttribute("aria-label", uiText("关闭翻译浮窗", "Close translation panel"))
    translationClose.title = uiText("关闭", "Close")
    translationClose.append(lineIcon(doc, ["M6 6l12 12", "M18 6 6 18"]))
    headerActions.append(translationPin, translationClose)
    const translationHeading = doc.createElement("div")
    translationHeading.className = "jadense-translation-heading"
    translationHeading.append(translationTitle, progressText, headerActions)
    const sentenceLanguages = translationLanguageControls(doc, "本句")
    const retranslate = doc.createElement("button")
    retranslate.type = "button"
    retranslate.className = "jadense-translation-run"
    retranslate.dataset.mode = "retry"
    retranslate.textContent = uiText("重新翻译", "Translate again")
    retranslate.title = uiText("使用当前语言重新翻译", "Translate again with these languages")
    retranslate.disabled = true
    const languageHint = doc.createElement("p")
    languageHint.className = "jadense-translation-language-hint jadense-translation-sr-only"
    languageHint.id = `jadense-selection-language-hint-${++translationPanelSequence}`
    languageHint.textContent = uiText("语言修改仅用于当前选文。", "Language changes apply to this selection only.")
    sentenceLanguages.element.setAttribute("aria-describedby", languageHint.id)
    retranslate.setAttribute("aria-describedby", languageHint.id)
    const translationControls = doc.createElement("div")
    translationControls.className = "jadense-translation-controls"
    translationControls.append(sentenceLanguages.element, retranslate)
    translationHeader.append(translationHeading, translationControls, languageHint)
    const translationContent = doc.createElement("div")
    translationContent.className = "jadense-translation-content"
    const resultLabel = doc.createElement("p")
    resultLabel.className = "jadense-translation-label jadense-translation-sr-only"
    resultLabel.textContent = uiText("译文", "Translation")
    const resultText = doc.createElement("div")
    resultText.className = "jadense-translation-text jadense-translation-result jadense-translation-markdown"
    resultText.setAttribute("aria-live", "polite")
    const sourceSection = doc.createElement("details")
    sourceSection.className = "jadense-translation-source"
    const sourceLabel = doc.createElement("summary")
    sourceLabel.textContent = uiText("原文", "Original")
    const sourceText = doc.createElement("div")
    sourceText.className = "jadense-translation-text jadense-translation-markdown"
    sourceSection.append(sourceLabel, sourceText)
    translationContent.append(resultLabel, resultText, sourceSection)
    const translationActions = doc.createElement("footer")
    translationActions.className = "jadense-translation-actions"
    const copyTranslation = doc.createElement("button")
    copyTranslation.type = "button"
    copyTranslation.textContent = uiText("复制译文", "Copy translation")
    copyTranslation.disabled = true
    const appearance = translationAppearanceControl(zotero as unknown as ZoteroLike, doc)
    const textAppearance = selectionTranslationAppearance(zotero, doc, resultText)
    appearance.element.querySelector('.jdx-window-appearance-menu')?.append(textAppearance.element)
    translationActions.append(appearance.element, copyTranslation)
    translationPanel.append(translationHeader, translationContent, translationActions)
    noticeHost.append(translationPanel, annotationStatus)
    const interaction = makeTranslationWindowInteractive(translationPanel, translationHeader, {
      read: () => readSelectionPreferences(zotero),
      save: (geometry, moved, heightMode) => {
        void Promise.resolve(saveSelectionPreferences(zotero, { geometry, heightMode, ...(moved ? { placement: 'remember' as const } : {}) })).catch(() => {})
        if (moved) placement.value = 'remember'
      },
    })
    const placement = doc.createElement('select')
    placement.setAttribute('aria-label', uiText('浮窗位置', 'Panel position'))
    for (const [value, label] of [['remember', uiText('记住窗口位置', 'Remember position')], ['selection', uiText('跟随选中文本', 'Near selection')]]) {
      const option = doc.createElement('option'); option.value = value; option.textContent = label; placement.append(option)
    }
    placement.addEventListener('change', () => { void Promise.resolve(saveSelectionPreferences(zotero, { placement: placement.value === 'selection' ? 'selection' : 'remember' })).catch(() => {}); interaction.clamp() })
    const placementLabel = doc.createElement('label')
    placementLabel.textContent = uiText('浮窗位置', 'Panel position')
    placementLabel.append(placement)
    appearance.element.querySelector('.jdx-window-appearance-menu')?.append(placementLabel)
    let pinned = readSelectionPreferences(zotero).pinned
    const renderPin = () => {
      translationPin.setAttribute("aria-pressed", String(pinned))
      translationPin.title = pinned ? uiText("取消钉住浮窗", "Unpin translation panel") : pinLabel
    }
    const syncSettings = () => {
      const preferences = readSelectionPreferences(zotero)
      const { placement: position } = preferences
      placement.value = position
      pinned = preferences.pinned
      renderPin()
    }
    translationPin.addEventListener("click", () => {
      const previous = pinned
      const next = !previous
      // 设置库写入是异步的；先更新浮窗语义，避免外部点击在提交前仍按旧状态处理。
      pinned = next
      renderPin()
      void Promise.resolve(saveSelectionPreferences(zotero, { pinned: next })).catch(() => {
        if (pinned !== next) return
        pinned = previous
        renderPin()
      })
    })
    syncSettings()
    themeRoot(translationPanel)
    let latestProgress: (RequestProgress & { startedAt: number }) | undefined
    const refreshProgress = () => {
      if (!latestProgress || progressText.hidden) return
      const received = latestProgress.receivedCharacters === undefined ? '' : ` · ${latestProgress.receivedCharacters} ${uiText('字', 'chars')}`
      progressText.textContent = `${requestStageLabel(latestProgress.stage)} · ${Math.max(0, Math.floor((Date.now() - latestProgress.startedAt) / 1000))}s${received}`
    }
    const progressTimer = doc.defaultView?.setInterval?.(refreshProgress, 1000)
    let translationRequestID = 0
    let translationComplete = false
    let translationMarkdown = ""
    let translationSelection: ReaderToolbarAction | undefined
    let translationBusy = false
    let stopAvailableAt = 0
    let noticeHandle: ToastHandle | undefined
    let noticeVisible = false
    const renderTranslationAction = () => {
      retranslate.dataset.mode = translationBusy ? "stop" : "retry"
      retranslate.textContent = translationBusy ? uiText("停止", "Stop") : uiText("重新翻译", "Translate again")
      retranslate.title = translationBusy ? uiText("停止翻译", "Stop translation") : uiText("使用当前语言重新翻译", "Translate again with these languages")
      retranslate.disabled = !translationBusy && !translationSelection
    }
    const renderTranslationMarkdown = (text: string, target = resultText) => {
      try { updateChatMarkdown(target, text) } catch { target.textContent = text }
    }
    const hide = () => {
      noticeHandle?.close()
      noticeHandle = undefined
      noticeVisible = false
    }
    const hideTranslation = () => {
      translationRequestID += 1
      appearance.close()
      translationPanel.hidden = true
    }
    const closeTranslation = () => {
      const controller = selectionJobs.get(doc)
      hideTranslation()
      markDiagnosticAbort(controller?.signal, "user_stop")
      controller?.abort()
    }
    const dismissOnOutsideClick = (event: MouseEvent) => {
      if (event.button !== 0 || translationPanel.hidden) return
      const target = event.target as Node | null
      if (target && translationPanel.contains(target)) return
      if (pinned) return
      closeTranslation()
    }
    const dismiss = () => {
      if (appearance.close()) return true
      for (const [node, menu] of toolbarMenus) if (node.ownerDocument === doc && menu.close()) return true
      if (!translationPanel.hidden) { closeTranslation(); return true }
      if (noticeVisible) { hide(); return true }
      return false
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      dismiss()
    }
    translationClose.addEventListener("click", closeTranslation)
    const changeSentenceLanguages = () => {
      if (!translationSelection) return
      // 语言一经改变，旧请求的增量和结束事件均失效，下一次发送仍引用原选文快照。
      translationRequestID += 1
      const controller = selectionJobs.get(doc)
      markDiagnosticAbort(controller?.signal, "selection_language_changed")
      controller?.abort()
      translationBusy = false
      latestProgress = undefined
      progressText.textContent = ""
      progressText.hidden = true
      translationMarkdown = ""
      translationComplete = false
      resultText.textContent = uiText("语言已修改，点击「重新翻译」。", "Languages changed. Click “Translate again”.")
      resultText.setAttribute("data-error", "false")
      copyTranslation.disabled = true
      renderTranslationAction()
    }
    sentenceLanguages.source.addEventListener("change", changeSentenceLanguages)
    sentenceLanguages.target.addEventListener("change", changeSentenceLanguages)
    retranslate.addEventListener("click", () => {
      if (translationBusy) {
        // 翻译开始与按钮改为“停止”发生在同一次点击中；短暂忽略回弹双击，避免误停新请求。
        if (Date.now() < stopAvailableAt) return
        const controller = selectionJobs.get(doc)
        markDiagnosticAbort(controller?.signal, "user_stop")
        controller?.abort()
        return
      }
      if (!translationSelection || retranslate.disabled) return
      const next = { ...translationSelection, languages: sentenceLanguages.get() }
      if (preparedSelections.has(translationSelection)) preparedSelections.add(next)
      const regions = selectionRegions.get(translationSelection)
      if (regions) selectionRegions.set(next, regions)
      translate(doc, retranslate, next)
    })
    copyTranslation.addEventListener("click", () => {
      if (!translationComplete) return
      void doc.defaultView?.navigator.clipboard?.writeText(translationMarkdown.trim())
    })
    const remove = () => {
      markDiagnosticAbort(selectionJobs.get(doc)?.signal, "reader_selection_changed"); selectionJobs.get(doc)?.abort(); selectionJobs.delete(doc)
      clearTimeout(automaticSelections.get(doc)?.timer); automaticSelections.delete(doc); selectionAnchors.delete(doc)
      hide()
      for (const [root, stop] of themeCleanups) if (root.ownerDocument === doc) { stop(); themeCleanups.delete(root) }
      viewCleanups.get(doc)?.()
      doc.removeEventListener("keydown", onKeyDown)
      doc.removeEventListener("click", dismissOnOutsideClick, true)
      doc.defaultView?.removeEventListener("pagehide", remove)
      style.remove()
      textAppearance.remove()
      appearance.remove()
      interaction.remove()
      doc.defaultView?.clearInterval?.(progressTimer)
      clearTimeout(annotationStatusTimer)
      annotationStatus.remove()
      translationPanel.remove()
      removeDocumentSurfaces(doc)
      for (const node of nodes) if (node.ownerDocument === doc) {
        toolbarMenus.get(node)?.remove(); analysisCleanups.get(node)?.(); analysisCleanups.delete(node)
        removeSelectionPopupArtifacts(node, true)
        node.remove(); nodes.delete(node); toolbarMenus.delete(node)
      }
      documents.delete(doc)
    }
    const entry = {
      reposition: interaction.clamp,
      refreshSettings: () => { syncSettings(); interaction.clamp() },
      hide,
      dismiss,
      dismissOnOutsideClick,
      remove,
      beginTranslation: (selection: ReaderToolbarAction) => {
        translationRequestID += 1
        translationBusy = true
        stopAvailableAt = Date.now() + 350
        latestProgress = { stage: 'queued', startedAt: Date.now(), receivedCharacters: 0 }
        progressText.hidden = false
        refreshProgress()
        translationSelection = selection
        sourceSection.open = false
        renderTranslationMarkdown(selection.text ?? "", sourceText)
        sentenceLanguages.set(selection.languages ?? DEFAULT_TRANSLATION_LANGUAGES)
        sentenceLanguages.disable(true)
        renderTranslationAction()
        translationMarkdown = ""
        resultText.textContent = uiText("正在翻译…", "Translating…")
        translationComplete = false
        resultText.setAttribute("data-error", "false")
        copyTranslation.disabled = true
        translationPanel.hidden = false
        syncSettings()
        interaction.open(selectionAnchors.get(doc))
        return translationRequestID
      },
      setTranslationLanguages: (requestID: number, languages: TranslationLanguages) => {
        if (requestID !== translationRequestID || translationPanel.hidden) return false
        sentenceLanguages.set(languages)
        sentenceLanguages.disable(false)
        renderTranslationAction()
        return true
      },
      setTranslationSource: (requestID: number, selection: ReaderToolbarAction) => {
        if (requestID !== translationRequestID || translationPanel.hidden) return false
        translationSelection = selection
        renderTranslationMarkdown(selection.text ?? '', sourceText)
        return true
      },
      updateTranslation: (requestID: number, text: string) => {
        if (requestID !== translationRequestID || translationPanel.hidden || !text) return
        translationMarkdown = text
        renderTranslationMarkdown(text)
      },
      updateProgress: (requestID: number, progress: RequestProgress) => { if (requestID !== translationRequestID) return; latestProgress = { ...latestProgress, ...progress, startedAt: latestProgress?.stage === progress.stage ? latestProgress.startedAt : Date.now() }; refreshProgress() },
      finishTranslation: (requestID: number, text: string, error = false) => {
        if (requestID !== translationRequestID) return
        translationBusy = false
        latestProgress = undefined
        progressText.textContent = ""
        progressText.hidden = true
        translationMarkdown = error ? translationMarkdown : text
        const displayText = text || (error ? uiText("翻译未完成。", "Translation did not complete.") : uiText("AI 没有返回可显示的译文。", "The AI did not return a translation."))
        if (error && translationMarkdown) renderTranslationMarkdown(translationMarkdown)
        else if (error || !text) resultText.textContent = displayText
        else renderTranslationMarkdown(displayText)
        translationComplete = !error && Boolean(translationMarkdown.trim())
        resultText.setAttribute("data-error", String(error))
        copyTranslation.disabled = !translationComplete
        renderTranslationAction()
      },
      announceSelectionAnnotationStyle: (message: string) => {
        clearTimeout(annotationStatusTimer)
        annotationStatus.textContent = message
        annotationStatusTimer = setTimeout(() => {
          if (annotationStatus.textContent === message) annotationStatus.textContent = ""
        }, 5000)
      },
      show: (anchor: HTMLElement, message: string) => {
        hide()
        const rect = anchor.getBoundingClientRect()
        noticeHandle = showToast({ document: doc, themeRoot: translationPanel, message, duration: 5000, anchor: { left: rect.left, top: rect.top, height: rect.height }, onClose: () => { noticeVisible = false; noticeHandle = undefined } })
        noticeVisible = true
      },
    }
    documents.set(doc, entry)
    doc.addEventListener("keydown", onKeyDown)
    doc.addEventListener("click", dismissOnOutsideClick, true)
    doc.defaultView?.addEventListener("pagehide", remove, { once: true })
    return entry
  }
  /** 点击与快捷键共用翻译请求、流式浮窗与本地错误，避免产生第二条对话入口。 */
  const translate = (doc: Document, anchor: HTMLElement, selection: ReaderToolbarAction) => {
    if (!active) return
    const feedback = documentTools(doc)
    if (!selection.text) {
      feedback.show(anchor, uiText("请先选中文献中的文字，再使用翻译。", "Select text in the document before translating."))
      return
    }
    feedback.hide()
    markDiagnosticAbort(selectionJobs.get(doc)?.signal, "reader_selection_changed")
    selectionJobs.get(doc)?.abort()
    const controller = new AbortController(); selectionJobs.set(doc, controller)
    const requestID = feedback.beginTranslation(selection)
    controller.signal.addEventListener('abort', () => {
      if (active && documents.has(doc)) feedback.finishTranslation(requestID, uiText('选文提取已取消；可重新翻译或选择新文本。', 'Selection extraction cancelled. Translate again or select new text.'), true)
    }, { once: true })
    void Promise.resolve().then(async () => {
      const prepared = preparedSelections.has(selection) ? selection : await enhanceSelection(zotero as unknown as ZoteroLike, selection,
        selectionRegions.get(selection), controller.signal, text => feedback.updateTranslation(requestID, text), text => feedback.show(anchor, text))
      if (controller.signal.aborted || !active || !documents.has(doc) || !feedback.setTranslationSource(requestID, prepared)) return undefined
      if (prepared !== selection) preparedSelections.add(prepared)
      const regions = selectionRegions.get(selection)
      if (regions) selectionRegions.set(prepared, regions)
      const languages = selection.languages
        ? normalizeTranslationLanguages(selection.languages)
        : await readArticleTranslationLanguages(zotero, selection.itemID)
      if (controller.signal.aborted || !active || !documents.has(doc)) return undefined
      if (!feedback.setTranslationLanguages(requestID, languages)) return undefined
      return onAction({ ...prepared, languages }, { signal: controller.signal, onTranslationProgress: progress => feedback.updateProgress(requestID, progress), onTranslationText: (text) => feedback.updateTranslation(requestID, text) })
    }).then((result) => {
      if (controller.signal.aborted || !active || !documents.has(doc)) return
      feedback.finishTranslation(requestID, result && typeof result === "object" ? result.translation?.trim() ?? "" : "")
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (!active || !documents.has(doc)) return
      feedback.finishTranslation(requestID, error instanceof Error ? error.message : uiText("翻译未完成，请稍后重试。", "Translation did not complete. Please try again."), true)
    }).finally(() => {
      if (selectionJobs.get(doc) === controller) selectionJobs.delete(doc)
    })
  }
  /** 手动引用和自动引用共享 OCR 准备，旧选区或已关闭 Reader 的结果不得继续打开对话。 */
  const quote = (doc: Document, anchor: HTMLElement, selection: ReaderToolbarAction, send: (value: ReaderToolbarAction) => unknown) => {
    markDiagnosticAbort(selectionJobs.get(doc)?.signal, "reader_selection_changed")
    selectionJobs.get(doc)?.abort()
    const controller = new AbortController(); selectionJobs.set(doc, controller)
    const feedback = documentTools(doc)
    void enhanceSelection(zotero as unknown as ZoteroLike, selection, selectionRegions.get(selection), controller.signal,
      text => feedback.show(anchor, text), text => feedback.show(anchor, text)).then(value => {
      if (!active || controller.signal.aborted || !documents.has(doc)) return
      if (selectionJobs.get(doc) === controller) selectionJobs.delete(doc)
      if (value !== selection) feedback.hide()
      return send(value)
    }).catch(error => {
      if (active && !controller.signal.aborted && documents.has(doc)) feedback.show(anchor, error instanceof Error ? error.message : String(error))
    })
  }
  /** PDF iframe 的键盘和点击事件不经过外层文档，随主视图和分屏绑定及清理。 */
  const bindReaderViewEvents = (event: ReaderEvent) => {
    const { doc, reader } = event
    if (viewCleanups.has(doc)) return
    const bindings = new Map<NonNullable<ReaderPdfView["_iframeWindow"]>, () => void>()
    const reposition = () => documents.get(doc)?.reposition()
    const clearSelection = () => { markDiagnosticAbort(selectionJobs.get(doc)?.signal, "reader_selection_changed"); selectionJobs.get(doc)?.abort(); clearTimeout(automaticSelections.get(doc)?.timer); automaticSelections.delete(doc) }
    const onOutsideClick = (event: MouseEvent) => documents.get(doc)?.dismissOnOutsideClick(event)
    let disposed = false
    const bind = (win: ReaderPdfView["_iframeWindow"], primary?: boolean) => {
      if (!win?.addEventListener || bindings.has(win)) return
      const handler: EventListener = (raw) => {
        const key = raw as KeyboardEvent
        if (disposed || !active) return
        // 快捷键翻译保持 PDF 焦点，Escape 需转交外层浮窗，同时允许图片层自行取消。
        if (primary !== undefined && key.key === "Escape" && documents.get(doc)?.dismiss()) {
          key.preventDefault()
          key.stopPropagation()
          return
        }
        if (!matchesReaderShortcut(key, readReaderShortcut(zotero, "translate"))) return
        key.preventDefault()
        key.stopImmediatePropagation()
        selectionAnchors.set(doc, selectionAnchor(reader, doc.body || doc.documentElement, undefined, primary))
        translate(doc, doc.body || doc.documentElement, selectedAction("translate", reader, undefined, primary))
      }
      win.addEventListener("keydown", handler, true)
      win.addEventListener('scroll', reposition, true)
      win.addEventListener('resize', reposition)
      if (primary !== undefined) {
        win.addEventListener('pointerdown', clearSelection, true)
        win.addEventListener('click', onOutsideClick, true)
      }
      bindings.set(win, () => {
        win.removeEventListener?.('keydown', handler, true)
        win.removeEventListener?.('scroll', reposition, true)
        win.removeEventListener?.('resize', reposition)
        if (primary !== undefined) {
          win.removeEventListener?.('pointerdown', clearSelection, true)
          win.removeEventListener?.('click', onOutsideClick, true)
        }
      })
    }
    const refresh = async () => {
      try {
        await reader._initPromise
        const internal = reader._internalReader
        const views = [internal?._primaryView, internal?._secondaryView]
        if (disposed || !active) return
        for (const [win, unbind] of bindings) {
          if (win !== doc.defaultView && !views.some((view) => view?._iframeWindow === win)) {
            unbind()
            bindings.delete(win)
          }
        }
        await Promise.all(views.map(async (view, index) => {
          try {
            await view?.initializedPromise
            const current = index === 0 ? reader._internalReader?._primaryView : reader._internalReader?._secondaryView
            if (!disposed && active && view && view === current) bind(view._iframeWindow, index === 0)
          } catch { /* 一个分屏初始化失败不影响另一视图的快捷键。 */ }
        }))
      } catch { /* 私有阅读器不可用时仅缺少快捷键，普通按钮仍可工作。 */ }
    }
    const onLoad = () => { void refresh() }
    const Observer = doc.defaultView?.MutationObserver
    let observer: MutationObserver | undefined
    try {
      if (Observer && doc.body) {
        // Reader 外层 document 来自原生 customEvent，字典也必须属于它的 Window realm。
        const options = new doc.defaultView!.Object() as MutationObserverInit
        options.childList = true
        options.subtree = true
        observer = new Observer(onLoad)
        observer.observe(doc.body, options)
      }
    } catch {
      observer?.disconnect()
      observer = undefined
      // 分屏观察是可选增强；不能阻止 renderToolbar 回调追加已有阅读工具。
    }
    doc.addEventListener("load", onLoad, true)
    bind(doc.defaultView ?? undefined)
    viewCleanups.set(doc, () => {
      disposed = true
      observer?.disconnect()
      doc.removeEventListener("load", onLoad, true)
      for (const unbind of bindings.values()) unbind()
      bindings.clear()
      viewCleanups.delete(doc)
    })
    void refresh()
  }
  const cleanup = () => {
    active = false
    closePdfBookmarkEditors(zotero as unknown as ZoteroLike)
    stopPDFTranslationReaders()
    stopSimpleReadingReaders()
    stopSimpleReadingJobs(zotero as unknown as ZoteroLike)
    stopPDFTranslationJobs(zotero as unknown as ZoteroLike)
    try { if (settingsObserver !== undefined) settingsPrefs(zotero)?.unregisterObserver?.(settingsObserver) } catch { /* 清理其他资源。 */ }
    for (const [type, handler] of handlers) {
      try { zotero.Reader?.unregisterEventListener?.(type, handler) } catch { /* 继续清理其他监听。 */ }
    }
    handlers.clear()
    for (const entry of documents.values()) { try { entry.remove() } catch { /* 已销毁窗口不阻止其他 reader 清理。 */ } }
    documents.clear()
    for (const node of nodes) {
      try {
        removeSelectionPopupArtifacts(node, true)
        node.remove()
      } catch { /* 阅读器窗口可能已经关闭。 */ }
    }
    nodes.clear()
    for (const stop of analysisCleanups.values()) { try { stop() } catch { /* 已关闭窗口不阻断其余清理。 */ } }
    analysisCleanups.clear()
    for (const stop of themeCleanups.values()) { try { stop() } catch { /* 已关闭窗口不阻断其余清理。 */ } }
    themeCleanups.clear()
  }
  if (!zotero.Reader?.registerEventListener) { const trace = lifecycleTrace(zotero, 'initialization', 'reader_tools'); trace.fail(new Error('Reader API unavailable'), 'reader_api_missing', 'READER_API_UNAVAILABLE'); trace.end('error'); return cleanup }
  const actions = [
    { kind: "attach", label: uiText("发起新对话，向 AI 提问（当前文献）", "Start a new AI chat about this document"), short: uiText("提问", "Ask") },
    { kind: "analyze", label: uiText("解析文献", "Analyze document"), short: uiText("解析", "Analyze") },
    { kind: "translate", label: uiText("智能翻译", "AI translation"), short: uiText("翻译", "Translate") },
    { kind: "quote", label: uiText("引用选文", "Quote selection"), short: uiText("引用", "Quote") },
  ] as const
  const buildSelectionPopupControls = (
    event: ReaderEvent,
    group: HTMLElement,
    feedback: ReturnType<typeof documentTools>,
    toolbarStyle: 'native' | 'single-row',
  ): (() => void) => {
    const doc = event.doc
    group.setAttribute("data-jadense-selection-toolbar", toolbarStyle)
    const protectSelection = (control: HTMLElement) => control.addEventListener("mousedown", mouseEvent => mouseEvent.preventDefault())
    const selection = (kind: "translate" | "quote") => selectedAction(kind, event.reader, event.params?.annotation)

    if (toolbarStyle === "native") {
      for (const action of actions) {
        if (action.kind !== "translate" && action.kind !== "quote") continue
        const button = doc.createElement("button")
        button.type = "button"
        const label = doc.createElement("span")
        label.className = "jadense-reader-label"
        label.textContent = action.label
        button.append(actionIcon(doc, action.kind), label)
        button.title = `Jadense · ${action.label}`
        button.setAttribute("aria-label", action.label)
        button.setAttribute("data-jadense-action", action.kind)
        protectSelection(button)
        button.addEventListener("click", () => {
          if (!active) return
          clearTimeout(automaticSelections.get(doc)?.timer)
          const value = selection(action.kind)
          if (!value.text) {
            feedback.show(button, uiText(`请先选中文献中的文字，再点击「${action.short}」。`, `Select text in the document before clicking “${action.short}”.`))
            return
          }
          feedback.hide()
          if (action.kind === "translate") translate(doc, button, value)
          else quote(doc, button, value, item => onAction(item))
        })
        group.append(button)
      }
      return () => {}
    }

    const isBusy = () => {
      const popup = selectionPopupRoots.get(group)
      return Boolean(popup && busySelectionPopups.has(popup))
    }
    let style = { ...selectionAnnotationStyle }
    let panelClose: (() => void) | undefined = undefined
    let outsidePointerDown: ((event: Event) => void) | undefined
    let outsideKeyDown: ((event: KeyboardEvent) => void) | undefined
    const persistStyle = () => {
      if (saveSelectionAnnotationStyle(zotero, style)) return
      feedback.announceSelectionAnnotationStyle(uiText(
        "划重点样式已在本次会话生效，但无法保存；重启 Zotero 后可能恢复默认样式。",
        "The annotation style is active for this session but could not be saved. It may reset when Zotero restarts.",
      ))
    }

    const translateButton = doc.createElement("button")
    translateButton.type = "button"
    translateButton.className = "jadense-selection-action"
    translateButton.title = uiText("翻译", "Translate")
    translateButton.setAttribute("aria-label", translateButton.title)
    translateButton.setAttribute("data-jadense-action", "translate")
    translateButton.append(actionIcon(doc, "translate"))
    protectSelection(translateButton)
    translateButton.addEventListener("click", () => {
      if (!active || isBusy()) return
      panelClose?.()
      clearTimeout(automaticSelections.get(doc)?.timer)
      const value = selection("translate")
      if (!value.text) {
        feedback.show(translateButton, uiText("请先选中文献中的文字，再点击「翻译」。", "Select text in the document before clicking “Translate”."))
        return
      }
      feedback.hide()
      translate(doc, translateButton, value)
    })

    const quoteButton = doc.createElement("button")
    quoteButton.type = "button"
    quoteButton.className = "jadense-selection-action"
    quoteButton.title = uiText("引用", "Quote")
    quoteButton.setAttribute("aria-label", quoteButton.title)
    quoteButton.setAttribute("data-jadense-action", "quote")
    quoteButton.append(actionIcon(doc, "quote"))
    protectSelection(quoteButton)
    quoteButton.addEventListener("click", () => {
      if (!active || isBusy()) return
      panelClose?.()
      clearTimeout(automaticSelections.get(doc)?.timer)
      const value = selection("quote")
      if (!value.text) {
        feedback.show(quoteButton, uiText("请先选中文献中的文字，再点击「引用」。", "Select text in the document before clicking “Quote”."))
        return
      }
      feedback.hide()
      quote(doc, quoteButton, value, action => onAction(action))
    })

    const highlightButton = doc.createElement("button")
    highlightButton.type = "button"
    highlightButton.className = "jadense-selection-action"
    highlightButton.title = uiText("划重点", "Annotate selection")
    highlightButton.setAttribute("aria-label", highlightButton.title)
    highlightButton.setAttribute("data-jadense-selection-action", "highlight")
    const highlightIcon = doc.createElement("span")
    highlightIcon.className = "jadense-selection-highlight-icon"
    const colorCue = doc.createElement("span")
    colorCue.className = "jadense-selection-color-cue"
    highlightIcon.append(lineIcon(doc, SELECTION_HIGHLIGHT_ICON), colorCue)
    highlightButton.append(highlightIcon)
    protectSelection(highlightButton)

    const divider = () => {
      const line = doc.createElement("span")
      line.className = "jadense-selection-divider"
      line.setAttribute("aria-hidden", "true")
      return line
    }

    const trigger = doc.createElement("button")
    trigger.type = "button"
    trigger.className = "jadense-selection-style-trigger"
    trigger.title = uiText("划重点样式", "Annotation style")
    trigger.setAttribute("aria-label", trigger.title)
    trigger.setAttribute("aria-haspopup", "dialog")
    trigger.setAttribute("aria-expanded", "false")
    trigger.setAttribute("data-jadense-selection-style-trigger", "")
    trigger.append(createChevron(doc, "jadense-selection-style-chevron", "right", 14))
    protectSelection(trigger)

    const panel = doc.createElement("div")
    const panelID = `jadense-selection-style-panel-${++selectionStylePanelSequence}`
    panel.id = panelID
    panel.className = "jadense-selection-style-panel"
    panel.setAttribute("data-jadense-selection-style-panel", "")
    panel.setAttribute("role", "dialog")
    panel.setAttribute("aria-label", trigger.title)
    panel.hidden = true
    trigger.setAttribute("aria-controls", panelID)
    const colors = doc.createElement("div")
    colors.className = "jadense-selection-colors"
    colors.setAttribute("role", "group")
    colors.setAttribute("aria-label", uiText("划重点颜色", "Annotation colors"))
    const colorButtons = SELECTION_ANNOTATION_COLORS.map(color => {
      const button = doc.createElement("button")
      button.type = "button"
      button.className = "jadense-selection-color"
      button.title = selectionAnnotationColorLabel(color)
      button.setAttribute("aria-label", button.title)
      button.setAttribute("aria-pressed", String(style.color === color))
      button.setAttribute("data-color", color)
      const dot = doc.createElement("span")
      dot.className = "jadense-selection-color-dot"
      dot.style.background = color
      button.append(dot)
      protectSelection(button)
      colors.append(button)
      return button
    })
    for (const [index, button] of colorButtons.entries()) {
      button.addEventListener("keydown", keyboardEvent => {
        const key = (keyboardEvent as KeyboardEvent).key
        let next = -1
        if (key === "ArrowLeft") next = (index - 1 + colorButtons.length) % colorButtons.length
        if (key === "ArrowRight") next = (index + 1) % colorButtons.length
        if (key === "Home") next = 0
        if (key === "End") next = colorButtons.length - 1
        if (next < 0) return
        keyboardEvent.preventDefault()
        for (const button of colorButtons) button.tabIndex = -1
        colorButtons[next].tabIndex = 0
        colorButtons[next].focus()
      })
    }

    const modes = doc.createElement("div")
    modes.className = "jadense-selection-modes"
    modes.setAttribute("role", "group")
    modes.setAttribute("aria-label", uiText("标注类型", "Annotation type"))
    const modeButtons = (["highlight", "underline"] as const).map(type => {
      const button = doc.createElement("button")
      button.type = "button"
      button.className = "jadense-selection-mode"
      button.title = selectionAnnotationModeLabel(type)
      button.setAttribute("aria-label", button.title)
      button.setAttribute("aria-pressed", String(style.type === type))
      button.setAttribute("data-annotation-type", type)
      button.append(lineIcon(doc, type === "highlight" ? SELECTION_HIGHLIGHT_ICON : SELECTION_UNDERLINE_ICON))
      protectSelection(button)
      modes.append(button)
      return button
    })
    panel.append(colors, divider(), modes)
    themeRoot(panel)
    group.append(panel)
    const syncControls = () => {
      colorCue.style.background = style.color
      for (const button of colorButtons) button.setAttribute("aria-pressed", String(button.getAttribute("data-color") === style.color))
      for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.getAttribute("data-annotation-type") === style.type))
      for (const button of colorButtons) button.tabIndex = button.getAttribute("data-color") === style.color ? 0 : -1
    }
    syncControls()

    modeButtons.forEach((button, index) => button.addEventListener("click", () => {
      if (!active || isBusy()) return
      style = { ...style, type: index === 0 ? "highlight" : "underline" }
      selectionAnnotationStyle = { ...style }
      syncControls()
      persistStyle()
    }))

    const unavailable = () => feedback.show(
      selectionPopupRoots.get(group)?.isConnected ? selectionPopupRoots.get(group)! : group,
      uiText(
        "当前 Zotero 版本的划重点控件不可用，请重启或更新 Zotero 后重试。",
        "Selection annotations are unavailable in this Zotero version. Restart or update Zotero and try again.",
      ),
    )
    const applyAnnotation = () => {
      if (!active || isBusy()) return
      const popup = selectionPopupRoots.get(group)
      if (!popup) {
        unavailable()
        return
      }
      setPopupBusy(popup, true)
      void addNativeSelectionAnnotation(popup, style).then(applied => {
        if (!active || applied) return
        unavailable()
      }).catch(() => {
        if (active) unavailable()
      }).finally(() => {
        setPopupBusy(popup, false)
      })
    }

    highlightButton.addEventListener("click", () => {
      if (!active || isBusy()) return
      panelClose?.()
      applyAnnotation()
    })
    for (const button of colorButtons) button.addEventListener("click", () => {
      if (!active || isBusy()) return
      style = { ...style, color: button.getAttribute("data-color") as SelectionAnnotationColor }
      selectionAnnotationStyle = { ...style }
      syncControls()
      persistStyle()
      panelClose?.()
      applyAnnotation()
    })

    const removeOutsideListeners = () => {
      if (outsidePointerDown) doc.removeEventListener("pointerdown", outsidePointerDown, true)
      if (outsideKeyDown) doc.removeEventListener("keydown", outsideKeyDown, true)
      outsidePointerDown = undefined
      outsideKeyDown = undefined
    }
    const closePanel = (restoreFocus = false) => {
      if (panel.hidden) {
        if (restoreFocus && trigger.isConnected) trigger.focus()
        return
      }
      panel.hidden = true
      trigger.setAttribute("aria-expanded", "false")
      delete group.dataset.selectionStyleSide
      removeOutsideListeners()
      if (panelClose === closeOpenSelectionStylePanel) closeOpenSelectionStylePanel = undefined
      if (restoreFocus && trigger.isConnected) trigger.focus()
    }
    const closeWithoutFocus = () => closePanel(false)
    panelClose = closeWithoutFocus
    const positionPanel = () => {
      const toolbarRect = group.getBoundingClientRect()
      const panelRect = panel.getBoundingClientRect()
      const win = doc.defaultView
      const viewportWidth = win?.innerWidth || doc.documentElement.clientWidth || 0
      const viewportHeight = win?.innerHeight || doc.documentElement.clientHeight || 0
      const inset = 8
      const gap = 6
      const fitsRight = toolbarRect.right + gap + panelRect.width <= viewportWidth - inset
      const side = fitsRight ? "right" : "left"
      const adjacent = side === "right"
        ? toolbarRect.right + gap
        : toolbarRect.left - gap - panelRect.width
      const left = Math.max(inset, Math.min(adjacent, viewportWidth - panelRect.width - inset))
      const top = Math.max(inset, Math.min(
        toolbarRect.top + (toolbarRect.height - panelRect.height) / 2,
        viewportHeight - panelRect.height - inset,
      ))
      panel.dataset.side = side
      group.dataset.selectionStyleSide = side
      // view-popup 使用 transform 定位，fixed 子节点会相对其祖先偏移；absolute 能保持与工具条同一坐标系。
      const groupOriginLeft = toolbarRect.left + (group.clientLeft || 0)
      const groupOriginTop = toolbarRect.top + (group.clientTop || 0)
      panel.style.left = `${left - groupOriginLeft}px`
      panel.style.top = `${top - groupOriginTop}px`
    }
    const openPanel = (focus: boolean) => {
      if (!active) return
      closeOpenSelectionStylePanel?.()
      panel.style.visibility = "hidden"
      panel.hidden = false
      trigger.setAttribute("aria-expanded", "true")
      positionPanel()
      panel.style.visibility = "visible"
      const selected = colorButtons.find(button => button.getAttribute("data-color") === style.color) ?? colorButtons[0]
      selected.tabIndex = 0
      if (focus) selected.focus()
      closeOpenSelectionStylePanel = closeWithoutFocus
      outsidePointerDown = event => {
        const target = event.target as Node | null
        if (!target || !group.contains(target) && !panel.contains(target)) closePanel(false)
      }
      outsideKeyDown = keyboardEvent => {
        if (keyboardEvent.key !== "Escape") return
        keyboardEvent.preventDefault()
        keyboardEvent.stopPropagation()
        closePanel(true)
      }
      doc.addEventListener("pointerdown", outsidePointerDown, true)
      doc.addEventListener("keydown", outsideKeyDown, true)
    }
    trigger.addEventListener("click", clickEvent => {
      if (!active || isBusy()) return
      if (panel.hidden) openPanel(clickEvent.detail === 0)
      else closePanel(false)
    })

    group.append(translateButton, quoteButton, divider(), highlightButton, trigger)
    return () => {
      closePanel(false)
      themeCleanups.get(panel)?.()
      themeCleanups.delete(panel)
      panel.remove()
    }
  }
  for (const type of ["renderToolbar", "renderTextSelectionPopup"] as const) {
    const handler: ReaderHandler = (event) => {
      if (!active || !Number.isInteger(event.reader.itemID)) return
      if (type === 'renderToolbar') void silentlyCheckForUpdates(event.doc, zotero, pluginID)
      for (const node of nodes) if (!node.isConnected) {
        toolbarMenus.get(node)?.remove(); analysisCleanups.get(node)?.(); analysisCleanups.delete(node)
        removeSelectionPopupArtifacts(node)
        for (const [root, stop] of themeCleanups) if (root === node || node.contains?.(root)) { stop(); themeCleanups.delete(root) }
        nodes.delete(node); toolbarMenus.delete(node)
      }
      const feedback = documentTools(event.doc)
      if (type === "renderToolbar") bindReaderViewEvents(event)
      const group = event.doc.createElement("span")
      group.setAttribute("data-jadense-reader-tools", type)
      themeRoot(group)
      group.setAttribute("role", "group")
      group.setAttribute("aria-label", type === "renderTextSelectionPopup"
        ? uiText("Jadense 选文工具", "Jadense selection tools")
        : uiText("Jadense 阅读工具", "Jadense reading tools"))
      if (type === "renderToolbar") {
        const brand = event.doc.createElement("button")
        brand.type = "button"
        brand.className = "jadense-reader-brand"
        brand.title = uiText("打开攻玉工作台", "Open Jadense workspace")
        brand.setAttribute("aria-label", brand.title)
        const icon = brandIcon(event.doc), stateLabel = event.doc.createElement('span')
        stateLabel.className = 'jadense-reader-runtime-label'
        stateLabel.setAttribute('role', 'status')
        brand.append(icon, stateLabel)
        const runtime = analysisRuntime(zotero as unknown as ZoteroLike)
        const stop = event.doc.createElement('button')
        stop.type = 'button'; stop.className = 'jadense-reader-runtime-stop'; stop.textContent = '■'
        stop.title = uiText('停止本次解析', 'Stop analysis'); stop.setAttribute('aria-label', stop.title)
        stop.addEventListener('click', () => runtime.stop(event.reader.itemID))
        const update = (progressItemID?: number) => {
          if (progressItemID !== undefined && progressItemID !== event.reader.itemID) return
          const run = runtime.get(event.reader.itemID)
          brand.dataset.runtime = run ? run.retrying ? 'retrying' : run.busy ? 'running' : run.error ? 'error' : run.resumable ? 'paused' : 'complete' : 'idle'
          brand.setAttribute('aria-busy', String(Boolean(run?.busy)))
          stateLabel.textContent = run ? run.busy ? run.message.replace('已收到 ', '').replace(' 字符', ' 字').replace('characters received', 'chars')
            : run.retrying ? uiText('等待恢复 · 查看详情', 'Waiting to resume · Details')
              : run.error ? uiText('解析异常 · 查看详情', 'Analysis issue · Details')
                : run.resumable ? uiText('解析已暂停 · 继续', 'Analysis paused · Continue') : uiText('查看解析', 'View analysis') : ''
          brand.title = run ? `${run.message} · ${uiText('点击查看', 'Click to view')}` : uiText('打开攻玉工作台', 'Open Jadense workspace')
          brand.setAttribute('aria-label', brand.title)
          stop.hidden = !(run?.busy || run?.retrying)
        }
        analysisCleanups.set(group, runtime.subscribe(update)); update()
        // 仅打开或聚焦工作台，不触发阅读器提问，也不附加当前文献。
        brand.addEventListener("click", () => {
          if (!active) return
          toolbarMenus.get(group)?.close()
          feedback.hide()
          if (runtime.get(event.reader.itemID)) {
            void openAnalysisSidebar(zotero as unknown as ZoteroLike, event.doc, event.reader.itemID, event.reader as unknown as import('./reader-sidebar').ReaderSidebarSource)
              .catch(error => feedback.show(brand, error instanceof Error ? error.message : String(error)))
            return
          }
          try { onOpenManager?.() } catch {
            feedback.show(brand, uiText("无法打开攻玉工作台，请稍后重试。", "The Jadense workspace could not be opened. Please try again."))
          }
        })
        group.append(brand, stop)
      }
      const actionList = type === "renderToolbar" ? event.doc.createElement("span") : group
      if (actionList !== group) {
        actionList.className = "jadense-reader-actions jadense-reader-action-menu"
        themeRoot(actionList)
        const toggle = event.doc.createElement("button")
        toggle.type = "button"
        toggle.className = "jadense-reader-actions-toggle"
        toggle.textContent = "•••"
        group.append(toggle, actionList)
      }
      if (type === "renderToolbar") for (const action of actions) {
        if (type === "renderToolbar" && action.kind === "translate") continue
        const button = event.doc.createElement("button")
        button.type = "button"
        const label = event.doc.createElement("span")
        label.className = "jadense-reader-label"
        label.textContent = action.short
        button.append(actionIcon(event.doc, action.kind), label)
        button.title = `Jadense · ${action.label}`
        button.setAttribute("aria-label", action.label)
        button.setAttribute("data-jadense-action", action.kind)
        if (action.kind === 'analyze') {
          const runtime = analysisRuntime(zotero as unknown as ZoteroLike)
          const updateLabel = () => {
            const continuing = Boolean(runtime.get(event.reader.itemID)?.resumable)
            const text = continuing ? uiText('继续解析', 'Continue analysis') : action.label
            label.textContent = continuing ? text : type === 'renderToolbar' ? action.short : text
            button.title = `Jadense · ${text}`; button.setAttribute('aria-label', text)
          }
          const previous = analysisCleanups.get(group), unsubscribe = runtime.subscribe(progressItemID => {
            if (progressItemID === undefined) updateLabel()
          })
          analysisCleanups.set(group, () => { previous?.(); unsubscribe() }); updateLabel()
        }
        button.addEventListener("mousedown", (mouseEvent) => mouseEvent.preventDefault())
        button.addEventListener("click", () => {
          if (!active) return
          clearTimeout(automaticSelections.get(event.doc)?.timer)
          const selection = selectedAction(action.kind, event.reader, event.params?.annotation)
          toolbarMenus.get(group)?.close()
          const anchor = group.getAttribute("data-compact") === "true"
            ? group.querySelector<HTMLButtonElement>(".jadense-reader-actions-toggle") || button : button
          if ((action.kind === "translate" || action.kind === "quote") && !selection.text) {
            feedback.show(anchor, uiText(`请先选中文献中的文字，再点击「${action.short}」。`, `Select text in the document before clicking “${action.short}”.`))
            return
          }
          feedback.hide()
          if (selection.kind === 'analyze') {
            void analysisRuntime(zotero as unknown as ZoteroLike).start(selection.itemID)
            return
          }
          if (selection.kind === 'attach') {
            void openChatSidebar(zotero as unknown as ZoteroLike, event.doc, selection.itemID, event.reader as unknown as import('./reader-sidebar').ReaderSidebarSource)
              .catch(error => feedback.show(anchor, error instanceof Error ? error.message : String(error)))
            return
          }
          // 在原生点击同步阶段保留选区；让焦点变化或 popup 关闭发生后仍引用同一段文字。
          if (selection.kind === "translate") {
            translate(event.doc, anchor, selection)
            return
          }
          if (selection.kind === 'quote') { quote(event.doc, anchor, selection, value => onAction(value)); return }
          void Promise.resolve().then(() => { if (active) return onAction(selection) })
            .catch(() => {
              if (active && documents.has(event.doc)) feedback.show(anchor, uiText("操作未完成，请稍后重试，或打开 Jadense 对话查看。", "The action did not complete. Try again or open Jadense Chat for details."))
            })
        })
        actionList.append(button)
      }
      if (type === 'renderToolbar') {
        const simple = event.doc.createElement('button'), simpleCaption = event.doc.createElement('span')
        simple.type = 'button'; simple.dataset.jadenseSimpleReading = ''; simple.title = uiText('简阅模式', 'Reading mode'); simple.setAttribute('aria-label', simple.title)
        simpleCaption.className = 'jadense-reader-label'; simpleCaption.textContent = simple.title; simple.append(lineIcon(event.doc, SIMPLE_READING_ICON), simpleCaption)
        simple.addEventListener('click', () => {
          if (!active) return
          toolbarMenus.get(group)?.close()
          const anchor = group.getAttribute('data-compact') === 'true' ? group.querySelector<HTMLButtonElement>('.jadense-reader-actions-toggle') || simple : simple
          void openSimpleReading(zotero as unknown as ZoteroLike, event.reader as unknown as Parameters<typeof openSimpleReading>[1])
            .catch(error => feedback.show(anchor, error instanceof Error ? error.message : String(error)))
        })
        actionList.append(simple)
        const label = uiText('对照翻译', 'Bilingual PDF')
        const button = event.doc.createElement('button'), caption = event.doc.createElement('span')
        button.type = 'button'; button.title = label; button.setAttribute('aria-label', label); button.dataset.jadensePdfMode = 'compare'
        caption.className = 'jadense-reader-label'; caption.textContent = label
        button.append(lineIcon(event.doc, LANGUAGES_ICON, "2"), caption)
        button.addEventListener('click', () => {
          if (!active) return
          toolbarMenus.get(group)?.close()
          const anchor = group.getAttribute('data-compact') === 'true'
            ? group.querySelector<HTMLButtonElement>('.jadense-reader-actions-toggle') || button : button
          void openPDFTranslation(zotero as unknown as ZoteroLike, event.reader as unknown as Parameters<typeof openPDFTranslation>[1], 'compare')
            .catch(error => feedback.show(anchor, error instanceof Error ? error.message : String(error)))
        })
        actionList.append(button)
        if (event.reader.type === 'pdf') {
          const bookmarks = event.doc.createElement('button')
          const caption = event.doc.createElement('span')
          const label = uiText('PDF 大纲', 'PDF bookmarks')
          bookmarks.type = 'button'
          bookmarks.dataset.jadensePdfBookmarks = ''
          bookmarks.title = label
          bookmarks.setAttribute('aria-label', label)
          bookmarks.setAttribute('aria-haspopup', 'dialog')
          caption.className = 'jadense-reader-label'
          caption.textContent = label
          bookmarks.append(createActionIcon(event.doc, 'bookmark'), caption)
          bookmarks.addEventListener('click', () => {
            if (!active) return
            toolbarMenus.get(group)?.close()
            try {
              if (openPdfBookmarksEditor(zotero as unknown as ZoteroLike, event.reader.itemID, event.doc.defaultView?.top)) return
            } catch { /* Use the Reader's inline feedback. */ }
            const anchor = group.getAttribute('data-compact') === 'true'
              ? group.querySelector<HTMLButtonElement>('.jadense-reader-actions-toggle') || bookmarks : bookmarks
            feedback.show(anchor, uiText('无法打开 PDF 大纲窗口。', 'The PDF bookmarks window could not be opened.'))
          })
          actionList.append(bookmarks)
          const lineage = event.doc.createElement('button')
          const lineageLabel = uiText('引用脉络', 'Citation Lineage')
          lineage.type = 'button'
          lineage.dataset.jadenseLineage = ''
          lineage.setAttribute('aria-label', lineageLabel)
          const lineageCaption = event.doc.createElement('span')
          lineageCaption.className = 'jadense-reader-label'
          lineageCaption.textContent = lineageLabel
          lineage.append(createActionIcon(event.doc, 'search'), lineageCaption)
          lineage.addEventListener('click', () => {
            if (!active) return
            toolbarMenus.get(group)?.close()
            const host = zotero as unknown as ZoteroLike
            if (!openLineageWindow(host, host.getMainWindow?.() ?? null, [event.reader.itemID])) {
              feedback.show(lineage, uiText('无法打开引用脉络。', 'Could not open Citation Lineage.'))
            }
          })
          actionList.append(lineage)
        }
      }
      const selectionToolbarStyle = type === "renderTextSelectionPopup"
        ? readSelectionPreferences(zotero).toolbarStyle
        : "native"
      if (type === "renderTextSelectionPopup") {
        closeOpenSelectionStylePanel?.()
        selectionPopupCleanups.set(group, buildSelectionPopupControls(event, group, feedback, selectionToolbarStyle))
      }
      nodes.add(group)
      event.append(group)
      if (type === "renderTextSelectionPopup") {
        const popup = group.closest(".selection-popup") as HTMLElement | null
        if (popup) {
          if (selectionToolbarStyle === "single-row") {
            popup.setAttribute("data-jadense-selection-popup", "")
            if (busySelectionPopups.has(popup)) group.dataset.busy = "true"
            selectionPopupRoots.set(group, popup)
            const Observer = event.doc.defaultView?.MutationObserver
            const ObjectConstructor = (event.doc.defaultView as unknown as { Object?: ObjectConstructor } | undefined)?.Object
            if (Observer && ObjectConstructor) {
              let cleanupHandle: ReturnType<typeof setTimeout> | number | undefined
              const scheduleCleanup = () => {
                if (cleanupHandle !== undefined) return
                const cleanup = () => {
                  cleanupHandle = undefined
                  if (group.isConnected) return
                  removeSelectionPopupArtifacts(group)
                  nodes.delete(group)
                }
                const view = event.doc.defaultView
                cleanupHandle = view?.requestAnimationFrame ? view.requestAnimationFrame(cleanup) : setTimeout(cleanup, 0)
              }
              const observer = new Observer(() => {
                if (!group.isConnected) scheduleCleanup()
              })
              const options = new ObjectConstructor() as { childList: boolean; subtree: boolean }
              options.childList = true
              options.subtree = true
              observer.observe(popup, options)
              if (popup.parentNode && popup.parentNode !== popup) observer.observe(popup.parentNode, options)
              selectionPopupObservers.set(group, observer)
            }
          } else {
            popup.removeAttribute("data-jadense-selection-popup")
          }
        }
      }
      // 原生选区 popup 在用户完成选择后渲染；短暂合并重复渲染，避免同一选区重复请求。
      if (type === 'renderTextSelectionPopup') {
        const selection = selectedAction('translate', event.reader, event.params?.annotation)
        const position = event.params?.annotation?.position
        selectionAnchors.set(event.doc, selectionAnchor(event.reader, group, event.params?.annotation))
        const key = JSON.stringify([selection.itemID, selection.pageIndex, selection.text, position, event.reader._internalReader?._lastViewPrimary])
        const previous = automaticSelections.get(event.doc)
        if (previous?.key === key) previous.group = group
        if (previous?.key !== key) {
          markDiagnosticAbort(selectionJobs.get(event.doc)?.signal, "reader_selection_changed"); selectionJobs.get(event.doc)?.abort()
          clearTimeout(previous?.timer)
          const timer = setTimeout(() => {
            const currentGroup = automaticSelections.get(event.doc)?.group
            if (!active || !currentGroup?.isConnected || !selection.text) return
            const behavior = readSelectionPreferences(zotero).behavior
            if (behavior === 'translate') translate(event.doc, group, selection)
            if (behavior === 'quote') quote(event.doc, group, selection, value => openChatSidebar(zotero as unknown as ZoteroLike, event.doc, value.itemID, event.reader as unknown as import('./reader-sidebar').ReaderSidebarSource, { text: value.text!, pageIndex: value.pageIndex, pageLabel: value.pageLabel }))
          }, 350)
          automaticSelections.set(event.doc, { key, group, timer })
        }
      }
      if (actionList !== group) toolbarMenus.set(group, bindReaderActionMenu(group, actionList, group.querySelector<HTMLButtonElement>(".jadense-reader-actions-toggle")!))
    }
    handlers.set(type, handler)
    try { zotero.Reader.registerEventListener(type, handler, pluginID) } catch (error) { const trace = lifecycleTrace(zotero, 'initialization', 'reader_tools'); trace.fail(error, 'reader_registration_failed'); trace.end('error'); cleanup(); break }
  }
  return cleanup
}
