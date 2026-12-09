import type { ChatEvidence, ChatEvidenceEntry } from '@/chat/evidence'
import type { ChatImageInput } from '@/chat/image-input'
import type { ChatSource } from '@/chat/research-context'
import type { TextChatMessage } from '@/chat/text-chat'
import type { ModelMessage } from 'ai'
import {
  TimelineAccumulator,
  toolNameLabel,
  visibleMessageText,
  type ChatActivity,
  type ChatMessagePart,
  type ChatToolPartDetail,
} from '@/chat/chat-timeline'
import {
  chatProviderOptions,
  chatStepCountIs,
  chatStreamText,
  createLiteratureSdkTools,
  literatureToolModelOutput,
  normalizeChatSdkError,
  streamIncompleteError,
  toSdkModelMessages,
  type ChatSdkModel,
} from '@/chat/chat-sdk'
import {
  LiteratureTurnBudget,
  LITERATURE_MAX_MODEL_REQUESTS,
  LITERATURE_IMAGE_TOKEN_ESTIMATE,
  buildLiteratureAgentPrompt,
  evidenceId,
  formatToolStatus,
  formatToolTraceLabel,
  literatureCursor,
  literatureManifest,
  parseLiteratureCursor,
  parseLiteratureToolCall,
  type LiteratureCoverage,
  type LiteratureEvidence,
  type LiteratureSourceManifest,
  type LiteratureToolImage,
  type LiteratureToolResult,
} from '@/chat/literature-tools'
import type { ZoteroLike } from './runtime'
import { collectSourceForItem, type ResearchZotero } from './research-context'
import {
  AgentPDFError,
  inspectAgentPDF,
  readAgentPDFPages,
  renderAgentPDFPage,
  searchAgentPDF,
  type AgentPDFTarget,
} from './agent-pdf'
import { uiText } from './ui-preferences'
import { diagnostics } from './diagnostics'

export type LiteratureUploadSource = {
  id: string
  name: string
  mimeType: string
  text: string
  bytes?: Uint8Array
}

type SourceRecord = {
  manifest: LiteratureSourceManifest
  source?: ChatSource
  upload?: LiteratureUploadSource
}

export type LiteratureAgentRun = {
  text: string
  parts: ChatMessagePart[]
  evidence: ChatEvidence
  coverage: LiteratureCoverage
}

export type LiteratureAgentInput = {
  host: ZoteroLike
  model: ChatSdkModel
  sources: readonly ChatSource[]
  upload?: LiteratureUploadSource
  messages: readonly TextChatMessage[]
  image?: ChatImageInput
  evidenceEnabled: boolean
  budget: LiteratureTurnBudget
  signal: AbortSignal
  status(text: string): void
  onUpdate?(update: LiteratureAgentUpdate): void
  onActivity?(): void
  onActivityTick?(): void
}

export type LiteratureAgentUpdate = {
  parts: ChatMessagePart[]
  text: string
  evidence: ChatEvidence
  activity: ChatActivity
}

type ExecutedToolResult = LiteratureToolResult & {
  detail?: string
}

export type AgentToolCall = {
  id: string
  name: string
  arguments: string
}

function abortableTool<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    work.then(value => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) abort()
      else resolve(value)
    }, error => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })
}

function uploadManifest(upload: LiteratureUploadSource): LiteratureSourceManifest {
  return {
    source_id: '',
    title: upload.name.slice(0, 500),
    type: upload.mimeType === 'application/pdf' ? 'PDF' : 'file',
  }
}

export function literatureAgentSources(sources: readonly ChatSource[], upload?: LiteratureUploadSource) {
  const manifests = literatureManifest(sources)
  const records: SourceRecord[] = sources.map((source, index) => ({ manifest: manifests[index]!, source }))
  if (upload) {
    const manifest = { ...uploadManifest(upload), source_id: `S${records.length + 1}` }
    records.push({ manifest, upload })
  }
  return { manifests: records.map(record => record.manifest), records }
}

export function literatureAgentMessages(
  messages: readonly TextChatMessage[],
  prompt: string,
  manifests: readonly LiteratureSourceManifest[],
  evidenceEnabled: boolean,
) {
  const copy = messages.map(message => ({ ...message }))
  const last = copy.at(-1)
  if (last?.role === 'user') last.text = `${prompt}\n\n${buildLiteratureAgentPrompt(manifests, evidenceEnabled)}`
  return copy
}

function sourceNumber(sourceId: string) {
  return Math.max(1, Number(sourceId.slice(1)) || 1)
}

function pdfTarget(record: SourceRecord): AgentPDFTarget | null {
  if (record.upload) {
    return record.upload.mimeType === 'application/pdf' && record.upload.bytes?.byteLength
      ? { kind: 'upload', name: record.upload.name, bytes: record.upload.bytes }
      : null
  }
  const source = record.source
  return source && source.kind === 'file' && (source.contentType === 'application/pdf' || Boolean(source.document))
    ? { kind: 'zotero', itemID: source.itemID, libraryID: source.libraryID, itemKey: source.itemKey, title: source.title,
        ...(source.modificationTime !== undefined ? { modificationTime: source.modificationTime } : {}) }
    : null
}

function uploadId(record: SourceRecord) {
  return record.upload?.id
}

function sourceTitle(record: SourceRecord) {
  return record.upload?.name || record.source?.parentItem?.title || record.source?.title
    || uiText('未命名来源', 'Untitled source')
}

function errorResult(call: AgentToolCall, message: string, code?: string): ExecutedToolResult {
  return {
    callId: call.id,
    name: call.name,
    content: JSON.stringify({ ok: false, tool: call.name, error: message, ...(code ? { code } : {}) }),
    images: [],
    evidence: [],
    error: true,
    detail: message,
  }
}

function safeToolError(error: unknown) {
  if (error instanceof AgentPDFError) return { message: error.message, code: error.code }
  const candidate = error as { name?: unknown; message?: unknown; code?: unknown } | null
  if (candidate?.name === 'AgentPDFError' && typeof candidate.message === 'string' && typeof candidate.code === 'string') {
    return { message: candidate.message, code: candidate.code }
  }
  return {
    message: uiText('文献读取失败；原文件可能已变化、缺失或无法解析。',
      'Literature reading failed; the original file may have changed, be missing, or be unreadable.'),
    code: 'PDF_UNAVAILABLE',
  }
}

type TextPage = { pageIndex: number; pageLabel: string; paragraphs: string[] }

function textPageHint(record: SourceRecord): Pick<TextPage, 'pageIndex' | 'pageLabel'> | undefined {
  const source = record.source
  if (source?.pageIndex === undefined || source.pageIndex < 0) return undefined
  return {
    pageIndex: source.pageIndex,
    pageLabel: source.pageLabel || String(source.pageIndex + 1),
  }
}

function textPages(text: string, hint?: Pick<TextPage, 'pageIndex' | 'pageLabel'>): TextPage[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const pages: TextPage[] = []
  let current: TextPage = {
    pageIndex: hint?.pageIndex ?? 0,
    pageLabel: hint?.pageLabel || uiText('文本', 'Text'),
    paragraphs: [],
  }
  const append = (value: string) => {
    const rows = value.split(/\n{2,}/u).map(row => row.trim()).filter(Boolean)
    for (const row of rows) {
      for (let start = 0; start < row.length; start += 2_400) current.paragraphs.push(row.slice(start, start + 2_400))
    }
  }
  // Older uploads wrote a page marker immediately before its text with a single newline.
  const markers = [...normalized.matchAll(/^\[(?:第\s*(\d+)\s*页|Page\s*(\d+))\s*\][ \t]*$/gimu)]
  if (!markers.length) {
    append(normalized)
    if (current.paragraphs.length) pages.push(current)
    return pages
  }
  let cursor = 0
  for (const marker of markers) {
    append(normalized.slice(cursor, marker.index))
    if (current.paragraphs.length) pages.push(current)
    const number = Number(marker[1] ?? marker[2])
    current = { pageIndex: Math.max(0, number - 1), pageLabel: String(number), paragraphs: [] }
    cursor = (marker.index ?? 0) + marker[0].length
  }
  append(normalized.slice(cursor))
  if (current.paragraphs.length) pages.push(current)
  return pages
}

const TEXT_SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'as', 'is', 'are', 'be', 'it', 'we', 'no', 'so', 'if', 'up', 'do', 'my', 'from', 'with', 'that', 'this',
])

function textSearchTerms(query: string) {
  const exact = query.normalize('NFKC').toLocaleLowerCase().trim()
  const rawWords = exact.match(/[\p{L}\p{N}_-]{2,}/gu) ?? []
  const significant = [...new Set(rawWords.filter(word => !TEXT_SEARCH_STOP_WORDS.has(word)))].slice(0, 24)
  const terms = significant.length ? significant : [...new Set([exact, ...rawWords].filter(value => value.length >= 2))].slice(0, 24)
  return { exact, terms: terms.length ? terms : exact ? [exact] : [] }
}

function excerpt(text: string, query: string, terms: readonly string[] = [], length = 320) {
  const normalized = text.normalize('NFKC').toLocaleLowerCase()
  const exact = query.normalize('NFKC').toLocaleLowerCase().trim()
  let index = exact ? normalized.indexOf(exact) : -1
  let matchLength = exact.length
  if (index < 0) {
    for (const term of terms) {
      const hit = normalized.indexOf(term)
      if (hit >= 0) { index = hit; matchLength = term.length; break }
    }
  }
  if (index < 0) return text.slice(0, length)
  const start = Math.max(0, index - 100)
  return `${start ? '…' : ''}${text.slice(start, Math.min(text.length, index + matchLength + 180))}${index + matchLength + 180 < text.length ? '…' : ''}`
}

function toolContent(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
}

function evidenceEntry(record: SourceRecord, evidence: LiteratureEvidence): ChatEvidenceEntry {
  const source = record.source
  return {
    id: evidence.id,
    sourceNumber: evidence.sourceNumber,
    source: uploadId(record)
      ? { itemID: 0, libraryID: 0, itemKey: `upload-${uploadId(record)}`, title: record.upload!.name.slice(0, 500) }
      : {
          itemID: source!.itemID,
          libraryID: source!.libraryID,
          itemKey: source!.itemKey,
          title: source!.parentItem?.title ?? source!.title,
          ...(source!.modificationTime !== undefined ? { modificationTime: source!.modificationTime } : {}),
        },
    pageIndex: evidence.pageIndex,
    pageLabel: evidence.pageLabel,
    quote: evidence.quote.slice(0, 1600),
    rects: evidence.rects,
    kind: evidence.kind,
    navigation: evidence.navigation === 'item' || evidence.navigation === 'upload' ? evidence.navigation : undefined,
    uploadId: uploadId(record),
  }
}

function chatEvidence(values: readonly LiteratureEvidence[], records: readonly SourceRecord[]): ChatEvidence {
  const seen = new Set<string>()
  return {
    entries: values.flatMap(value => {
      const record = records.find(row => row.manifest.source_id === value.sourceId)
      if (!record || seen.has(value.id)) return []
      seen.add(value.id)
      const entry = evidenceEntry(record, value)
      if (!record.upload) entry.kind = value.kind
      if (value.navigation === 'item') entry.navigation = 'item'
      return [entry]
    }),
  }
}

class LiteratureExecutor {
  private readonly sequences = new Map<string, number>()
  private readonly evidence: LiteratureEvidence[] = []
  private readonly texts = new Map<string, string>()

  constructor(
    private readonly input: LiteratureAgentInput,
    private readonly records: readonly SourceRecord[],
    private readonly visible: ReadonlySet<string>,
  ) {}

  get allEvidence() { return this.evidence }

  private record(sourceId: string) {
    return this.records.find(row => row.manifest.source_id === sourceId)
  }

  private linkedPdfRecord(record: SourceRecord) {
    const source = record.source
    if (!source) return undefined
    if (source.kind === 'quote') {
      return this.records.find(candidate => pdfTarget(candidate) !== null
        && candidate.source?.libraryID === source.libraryID && candidate.source?.itemKey === source.itemKey)
    }
    if (source.kind === 'item') {
      return this.records.find(candidate => pdfTarget(candidate) !== null
        && candidate.source?.parentItem?.libraryID === source.libraryID && candidate.source?.parentItem?.itemKey === source.itemKey)
    }
    return undefined
  }

  describeCall(call: AgentToolCall): { id: string; tool: string; sourceId?: string; sourceTitle?: string; label: string } {
    const parsed = parseLiteratureToolCall(call.name, call.arguments, this.visible)
    if (!parsed.ok) {
      return {
        id: call.id,
        tool: call.name,
        ...(parsed.sourceId ? { sourceId: parsed.sourceId } : {}),
        label: formatToolTraceLabel(call.name, '', {}),
      }
    }
    const record = this.record(parsed.sourceId)
    const title = record ? sourceTitle(record) : parsed.sourceId
    return {
      id: call.id,
      tool: parsed.name,
      sourceId: parsed.sourceId,
      sourceTitle: title,
      label: formatToolTraceLabel(parsed.name, title, parsed.args),
    }
  }

  private nextEvidence(record: SourceRecord, pageIndex: number, pageLabel: string, quote: string,
    rects: Array<[number, number, number, number]>, navigation: LiteratureEvidence['navigation'] = 'page') {
    const sequence = (this.sequences.get(record.manifest.source_id) ?? 0) + 1
    this.sequences.set(record.manifest.source_id, sequence)
    const value: LiteratureEvidence = {
      id: evidenceId(record.manifest.source_id, sequence),
      sourceNumber: sourceNumber(record.manifest.source_id),
      sourceId: record.manifest.source_id,
      kind: 'text',
      pageIndex,
      pageLabel,
      quote,
      rects,
      navigation,
    }
    this.evidence.push(value)
    return value
  }

  private async textSource(record: SourceRecord) {
    if (record.upload) return record.upload.text
    const cached = this.texts.get(record.manifest.source_id)
    if (cached !== undefined) return cached
    const source = record.source
    if (!source) return ''
    if (source.kind === 'quote' || source.text) return source.text
    if (source.kind === 'file' && source.contentType !== 'application/pdf') {
      const fresh = await collectSourceForItem(this.input.host as ResearchZotero, source.itemID, { includeText: true })
      this.input.signal.throwIfAborted()
      if (!fresh || fresh.libraryID !== source.libraryID || fresh.itemKey !== source.itemKey
        || (source.modificationTime !== undefined && fresh.modificationTime !== source.modificationTime)) {
        throw new AgentPDFError(uiText('附件已变化，请重新关联。', 'The attachment changed. Link it again.'), 'PDF_VERSION_CHANGED')
      }
      this.texts.set(record.manifest.source_id, fresh.text)
      return fresh.text
    }
    return ''
  }

  private spend(content: string, images = 0) {
    if (!this.input.budget.spendEvidence(content, images)) return false
    return true
  }

  private async inspect(call: AgentToolCall, record: SourceRecord): Promise<ExecutedToolResult> {
    const target = pdfTarget(record)
    if (target) {
      const inspection = await inspectAgentPDF(this.input.host, target, this.input.signal)
      this.input.budget.setPageCount(record.manifest, inspection.pageCount)
      const labels = inspection.pageLabels.slice(0, 240)
      const content = toolContent({
        ok: true,
        source_id: record.manifest.source_id,
        title: sourceTitle(record),
        type: 'PDF',
        page_count: inspection.pageCount,
        page_labels: labels,
        ...(inspection.pageLabels.length > labels.length ? { page_labels_truncated: true } : {}),
        outline: inspection.outline,
        ...(record.manifest.current_page !== undefined ? { current_page: record.manifest.current_page } : {}),
        ...(record.manifest.current_page_label ? { current_page_label: record.manifest.current_page_label } : {}),
      })
      if (!this.spend(content)) return errorResult(call, uiText('本轮文献证据预算不足。',
        'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
      const detail = uiText(
        `共 ${inspection.pageCount} 页${inspection.outline.length ? ` · ${inspection.outline.length} 条目录` : ''}`,
        `${inspection.pageCount} pages${inspection.outline.length ? ` · ${inspection.outline.length} outline entries` : ''}`,
      )
      return { callId: call.id, name: 'inspect_source', content, images: [], evidence: [], detail }
    }
    const source = record.source
    const linkedPdf = this.linkedPdfRecord(record)
    if (source?.kind === 'item') {
      let fresh: ChatSource | null
      try {
        fresh = await collectSourceForItem(this.input.host as ResearchZotero, source.itemID, { includeText: false })
      } catch {
        this.input.signal.throwIfAborted()
        fresh = null
      }
      this.input.signal.throwIfAborted()
      if (!fresh) {
        return errorResult(call, uiText('这条 Zotero 条目已删除或不可用，请重新关联。',
          'This Zotero item was deleted or is unavailable. Link it again.'), 'SOURCE_UNAVAILABLE')
      }
      if (fresh.libraryID !== source.libraryID || fresh.itemKey !== source.itemKey) {
        return errorResult(call, uiText('条目身份已变化，请重新关联。', 'The item identity changed. Link it again.'), 'SOURCE_VERSION_CHANGED')
      }
      const summary = fresh.text.replace(/^摘要[:：]\s*/u, '').trim()
      const values: LiteratureEvidence[] = []
      if (summary) {
        const evidence = this.nextEvidence(record, 0, uiText('摘要', 'Abstract'), summary, [], 'item')
        evidence.kind = 'metadata'
        values.push(evidence)
      }
      const content = toolContent({
        ok: true,
        source_id: record.manifest.source_id,
        title: fresh.title,
        type: 'Zotero item',
        metadata_only: true,
        full_pdf_available: Boolean(linkedPdf),
        ...(linkedPdf ? { full_pdf_source_id: linkedPdf.manifest.source_id } : {}),
        citation: fresh.citation,
        abstract_available: Boolean(summary),
        summary,
        ...(values[0] ? { evidence_id: values[0].id } : {}),
      })
      if (!this.spend(content)) {
        for (const value of values) {
          const index = this.evidence.findIndex(entry => entry.id === value.id)
          if (index >= 0) this.evidence.splice(index, 1)
        }
        return errorResult(call, uiText('本轮文献证据预算不足。', 'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
      }
      const detail = summary
        ? uiText('已读取条目元数据与摘要', 'Read item metadata and abstract')
        : uiText('已读取条目元数据（无摘要）', 'Read item metadata (no abstract)')
      return { callId: call.id, name: 'inspect_source', content, images: [], evidence: values, detail }
    }
    const text = await this.textSource(record)
    const pages = textPages(text, textPageHint(record))
    const paragraphs = pages.flatMap(page => page.paragraphs)
    if (source?.kind === 'quote') {
      const charCount = text.trim().length
      const content = toolContent({
        ok: true,
        source_id: record.manifest.source_id,
        title: sourceTitle(record),
        type: 'selection',
        selection_only: true,
        full_pdf_available: Boolean(linkedPdf),
        ...(linkedPdf ? { full_pdf_source_id: linkedPdf.manifest.source_id } : {}),
        text_available: Boolean(text.trim()),
        character_count: charCount,
        block_count: paragraphs.length,
        ...(source.pageIndex !== undefined ? { current_page: source.pageIndex + 1 } : {}),
        ...(source.pageLabel ? { current_page_label: source.pageLabel } : {}),
        read_tool: 'read_source',
        note: linkedPdf
          ? `This source is only a user-selected passage, not the full PDF. Use ${linkedPdf.manifest.source_id} with inspect_source, search_source, read_source, or render_pdf_page to read the full PDF.`
          : 'This source is only a user-selected passage from the paper, not a full PDF. Do not assume the original PDF has only one page or only this text; if full-paper evidence is needed, explain that the full PDF is not linked.',
      })
      if (!this.spend(content)) {
        return errorResult(call, uiText('本轮文献证据预算不足。', 'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
      }
      const detail = linkedPdf
        ? uiText(`仅选中片段（${charCount} 字符，可改读原 PDF ${linkedPdf.manifest.source_id}）`, `Excerpt only (${charCount} chars; full PDF is ${linkedPdf.manifest.source_id})`)
        : uiText(`仅选中片段（${charCount} 字符，未关联原 PDF）`, `Excerpt only (${charCount} chars; full PDF not linked)`)
      return { callId: call.id, name: 'inspect_source', content, images: [], evidence: [], detail }
    }
    const labels = pages.slice(0, 240).map(page => page.pageLabel)
    const content = toolContent({
      ok: true,
      source_id: record.manifest.source_id,
      title: sourceTitle(record),
      type: record.manifest.type === 'PDF' ? 'PDF' : 'file',
      text_available: Boolean(text.trim()),
      character_count: text.trim().length,
      page_count: pages.length,
      page_labels: labels,
      ...(pages.length > labels.length ? { page_labels_truncated: true } : {}),
      block_count: paragraphs.length,
      ...(record.manifest.type === 'PDF' ? { page_image_available: false } : {}),
      ...(source?.pageIndex !== undefined ? { current_page: source.pageIndex + 1 } : {}),
      ...(source?.pageLabel ? { current_page_label: source.pageLabel } : {}),
      read_tool: 'read_source',
    })
    if (!this.spend(content)) {
      return errorResult(call, uiText('本轮文献证据预算不足。', 'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
    }
    const detail = uiText(`共 ${pages.length} 页 · ${text.trim().length} 字符`, `${pages.length} pages · ${text.trim().length} chars`)
    return { callId: call.id, name: 'inspect_source', content, images: [], evidence: [], detail }
  }

  private async search(call: AgentToolCall, record: SourceRecord, query: string): Promise<ExecutedToolResult> {
    const linkedPdf = this.linkedPdfRecord(record)
    if (record.source?.kind === 'item') {
      return errorResult(call, linkedPdf
        ? uiText(`该来源仅为条目元数据与摘要；请改在已关联的 PDF（${linkedPdf.manifest.source_id}）中检索，或用 inspect_source 查看摘要。`,
          `This source contains only item metadata and abstract. Search the linked PDF (${linkedPdf.manifest.source_id}) instead, or use inspect_source for the abstract.`)
        : uiText('该来源仅为条目元数据与摘要，不支持正文检索；请用 inspect_source 查看摘要，或关联原 PDF。',
          'This source contains only item metadata and abstract. Use inspect_source for the abstract, or link the PDF file to search full text.'),
      'UNSUPPORTED_SOURCE_TYPE')
    }
    const target = pdfTarget(record)
    if (target) {
      const maxPages = this.input.budget.searchAllowance()
      if (!maxPages) {
        this.input.budget.markExhausted()
        return errorResult(call, uiText('本轮本地检索页数已达上限。', 'The local search page limit for this turn is exhausted.'), 'SEARCH_PAGE_LIMIT')
      }
      const current = record.source?.pageIndex
      const result = await searchAgentPDF(this.input.host, target, query, {
        ...(current !== undefined && current >= 0 ? { preferredPage: current } : {}),
        maxPages,
      }, this.input.signal)
      this.input.budget.setPageCount(record.manifest, result.totalPages)
      for (const [index, pageNumber] of result.scannedPages.entries()) {
        this.input.budget.markSearched(record.manifest, {
          pageIndex: pageNumber - 1,
          pageLabel: result.scannedPageLabels[index] || String(pageNumber),
        })
      }
      const content = toolContent({ ok: true, source_id: record.manifest.source_id, query,
        hits: result.hits.map(hit => ({ page: hit.pageIndex + 1, page_label: hit.pageLabel, excerpt: hit.text })),
        scanned_pages: result.scannedPages.length,
        page_count: result.totalPages,
        total_scanned: result.totalScanned,
        scanned_page_numbers: result.scannedPages,
        no_text_pages: result.textUnavailablePages,
        no_text_page_count: result.textUnavailableTotal,
        truncated: result.totalScanned >= maxPages && maxPages < result.totalPages,
      })
      if (!this.spend(content)) return errorResult(call, uiText('本轮文献证据预算不足。',
        'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
      const detail = result.hits.length
        ? uiText(`命中 ${result.hits.length} 处（扫描 ${result.totalScanned}/${result.totalPages} 页）`, `${result.hits.length} hits (scanned ${result.totalScanned}/${result.totalPages} pages)`)
        : uiText(`未命中（扫描 ${result.totalScanned}/${result.totalPages} 页）`, `No hits (scanned ${result.totalScanned}/${result.totalPages} pages)`)
      return { callId: call.id, name: 'search_source', content, images: [], evidence: [], detail }
    }
    const pages = textPages(await this.textSource(record), textPageHint(record))
    if (!pages.length) return errorResult(call, uiText('这个来源没有可检索文字。',
      'This source has no searchable text.'), 'NO_SEARCHABLE_TEXT')
    if (!this.input.budget.searchAllowance()) {
      this.input.budget.markExhausted()
      return errorResult(call, uiText('本轮本地检索页数已达上限。',
        'The local search page limit for this turn is exhausted.'), 'SEARCH_PAGE_LIMIT')
    }
    const { exact, terms } = textSearchTerms(query)
    const strongHits: Array<{ page: number; page_label: string; excerpt: string }> = []
    const fallbackHits: Array<{ page: number; page_label: string; excerpt: string }> = []
    let scanned = 0
    const scannedNumbers: number[] = [], scannedLabels: string[] = []
    for (const [index, page] of pages.slice(0, this.input.budget.searchAllowance()).entries()) {
      scanned += 1
      scannedNumbers.push(page.pageIndex + 1)
      scannedLabels.push(page.pageLabel)
      if (record.source?.kind !== 'quote') {
        this.input.budget.markSearched(record.manifest, { pageIndex: page.pageIndex, pageLabel: page.pageLabel })
      }
      for (const paragraph of page.paragraphs) {
        const normalized = paragraph.normalize('NFKC').toLocaleLowerCase()
        const strong = (exact.length >= 2 && normalized.includes(exact))
          || (terms.length > 0 && terms.every(term => normalized.includes(term)))
        if (strong) {
          strongHits.push({ page: page.pageIndex + 1, page_label: page.pageLabel, excerpt: excerpt(paragraph, query, terms) })
          if (strongHits.length === 8) break
        } else if (terms.length > 1 && fallbackHits.length < 8 && terms.some(term => normalized.includes(term))) {
          fallbackHits.push({ page: page.pageIndex + 1, page_label: page.pageLabel, excerpt: excerpt(paragraph, query, terms) })
        }
      }
      if (strongHits.length === 8) break
      if (index + 1 < pages.length && this.input.budget.searchAllowance() <= 0) break
    }
    const hits = [...strongHits, ...fallbackHits].slice(0, 8)
    const noTextPages = pages.slice(0, scanned).filter(page => !page.paragraphs.length)
    const isQuote = record.source?.kind === 'quote'
    const content = toolContent({ ok: true, source_id: record.manifest.source_id, query, hits,
      ...(isQuote ? {
        selection_only: true,
        full_pdf_available: Boolean(linkedPdf),
        ...(linkedPdf ? { full_pdf_source_id: linkedPdf.manifest.source_id } : {}),
      } : {
        scanned_pages: scanned, scanned_page_numbers: scannedNumbers, scanned_page_labels: scannedLabels,
        page_count: pages.length, truncated: scanned < pages.length,
        no_text_pages: noTextPages.map(page => page.pageIndex + 1), no_text_page_count: noTextPages.length,
      }) })
    if (!this.spend(content)) return errorResult(call, uiText('本轮文献证据预算不足。',
      'The literature evidence budget for this turn is exhausted.'), 'EVIDENCE_BUDGET_EXHAUSTED')
    const detail = hits.length
      ? uiText(`命中 ${hits.length} 处`, `${hits.length} hits`)
      : uiText('未命中', 'No hits')
    return { callId: call.id, name: 'search_source', content, images: [], evidence: [], detail }
  }

  private async readPages(call: AgentToolCall, record: SourceRecord, page: number, endPage: number, cursor: string | null): Promise<ExecutedToolResult> {
    const linkedPdf = this.linkedPdfRecord(record)
    if (record.source?.kind === 'item') {
      return errorResult(call, linkedPdf
        ? uiText(`该来源仅为条目元数据与摘要；请改用 read_source 读取已关联的 PDF（${linkedPdf.manifest.source_id}），或用 inspect_source 查看摘要。`,
          `This source contains only item metadata and abstract. Use read_source on the linked PDF (${linkedPdf.manifest.source_id}) instead, or inspect_source for the abstract.`)
        : uiText('该来源仅为条目元数据与摘要；请用 inspect_source 查看摘要，或关联原 PDF 后读取正文。',
          'This source contains only item metadata and abstract. Use inspect_source for the abstract, or link the PDF file to read full text.'),
      'UNSUPPORTED_SOURCE_TYPE')
    }
    const target = pdfTarget(record)
    if (!target) {
      const isQuote = record.source?.kind === 'quote'
      const pages = textPages(await this.textSource(record), textPageHint(record))
      let selected = cursor
        ? pages.filter(item => item.pageIndex + 1 === page)
        : pages.filter(item => item.pageIndex + 1 >= page && item.pageIndex + 1 <= endPage)
      if (!selected.length && isQuote && !cursor && page === 1 && pages.length === 1) {
        selected = pages
      }
      if (!selected.length) return errorResult(call, uiText('这个来源没有可读取正文。',
        'This source has no readable body text.'), 'NO_READABLE_TEXT')
      if (!isQuote && !this.input.budget.canReadPages(record.manifest, selected.map(item => item.pageIndex))) {
        this.input.budget.markExhausted()
        return errorResult(call, uiText('本轮读取的不同物理页已达 12 页上限。',
          'This turn has reached the 12 distinct physical page limit.'), 'READ_PAGE_LIMIT')
      }
      const values: LiteratureEvidence[] = []
      const blocks = selected.flatMap(item => item.paragraphs.map((text, blockIndex) => ({
        pageIndex: item.pageIndex, pageLabel: item.pageLabel, blockIndex, text,
      })))
      const cursorIndex = cursor ? blocks.findIndex(block =>
        block.pageIndex + 1 === page && block.blockIndex >= (parseLiteratureCursor(cursor)?.blockIndex ?? 0)) : 0
      if (cursor && cursorIndex < 0 || cursorIndex >= blocks.length) {
        return errorResult(call, uiText('续读位置已失效，请从该页重新读取。',
          'This continuation position is no longer valid. Read the page again.'), 'INVALID_CURSOR')
      }
      const start = cursorIndex
      let nextCursor: string | null = null
      const delivered = new Set<string>()
      const navigation: LiteratureEvidence['navigation'] = isQuote || record.manifest.type === 'PDF'
        ? record.upload?.mimeType === 'application/pdf' ? 'upload' : 'page'
        : record.upload ? undefined : 'item'
      for (const [offset, row] of blocks.slice(start, start + 24).entries()) {
        const evidence = this.nextEvidence(record, row.pageIndex, row.pageLabel, row.text, [], navigation)
        const next = blocks[start + offset + 1]
        const content = toolContent({ ok: true, source_id: record.manifest.source_id, page: row.pageIndex + 1,
          page_label: row.pageLabel, text: row.text, evidence_id: evidence.id,
          ...(next ? { next_cursor: literatureCursor(record.manifest.source_id, next.pageIndex + 1, next.blockIndex) } : {}) })
        if (!this.spend(content)) {
          this.evidence.pop()
          break
        }
        values.push(evidence)
        delivered.add(`${row.pageIndex}:${row.blockIndex}`)
        nextCursor = next ? literatureCursor(record.manifest.source_id, next.pageIndex + 1, next.blockIndex) : null
      }
      for (const pageRow of selected) {
        const pageBlocks = blocks.filter(block => block.pageIndex === pageRow.pageIndex)
        if (!pageBlocks.length) continue
        const deliveredCount = pageBlocks.filter(block => delivered.has(`${block.pageIndex}:${block.blockIndex}`)).length
        if (deliveredCount) {
          if (isQuote) {
            this.input.budget.markSelectionRead(record.manifest, { pageIndex: pageRow.pageIndex, pageLabel: pageRow.pageLabel })
          } else {
            this.input.budget.markRead(record.manifest,
              { pageIndex: pageRow.pageIndex, pageLabel: pageRow.pageLabel }, deliveredCount < pageBlocks.length)
          }
        }
      }
      const content = toolContent({ ok: true, source_id: record.manifest.source_id,
        ...(isQuote ? {
          selection_only: true,
          full_pdf_available: Boolean(linkedPdf),
          ...(linkedPdf ? { full_pdf_source_id: linkedPdf.manifest.source_id } : {}),
        } : {}),
        text: values.map(value => ({
          page: value.pageIndex + 1, page_label: value.pageLabel, text: value.quote, evidence_id: value.id })),
        pages: selected.map(pageRow => ({ page: pageRow.pageIndex + 1, page_label: pageRow.pageLabel, text_available: true, ...(isQuote ? { selection_only: true } : {}) })),
        ...(nextCursor ? { next_cursor: nextCursor } : {}),
        ...(values.length ? {} : { error: uiText('证据预算不足，未返回正文。', 'The evidence budget did not allow body text.') }) })
      const detail = isQuote
        ? uiText(`已读选中片段（第 ${selected[0]!.pageLabel} 页，非整页正文）`, `Read quoted passage (p. ${selected[0]!.pageLabel}, excerpt only)`)
        : values.length
          ? uiText(`返回 ${values.length} 段正文${nextCursor ? '（未完，可续读）' : ''}`, `${values.length} passages${nextCursor ? ' (more available)' : ''}`)
          : uiText('证据预算不足，未返回正文', 'Evidence budget exhausted')
      return { callId: call.id, name: 'read_source', content, images: [], evidence: values, detail }
    }

    if (!this.input.budget.canReadPages(record.manifest, Array.from({ length: endPage - page + 1 }, (_, index) => page - 1 + index))) {
      this.input.budget.markExhausted()
      return errorResult(call, uiText('本轮读取的不同物理页已达 12 页上限。',
        'This turn has reached the 12 distinct physical page limit.'), 'READ_PAGE_LIMIT')
    }
    const parsedCursor = cursor ? parseLiteratureCursor(cursor) : null
    const requested = parsedCursor ? [parsedCursor.pageNumber] : Array.from({ length: endPage - page + 1 }, (_, index) => page + index)
    const pages = await readAgentPDFPages(this.input.host, target, requested, this.input.signal)
    const totalPages = (pages as { totalPages?: number }).totalPages
    if (typeof totalPages === 'number' && Number.isSafeInteger(totalPages) && totalPages > 0) {
      this.input.budget.setPageCount(record.manifest, totalPages)
    }
    const values: LiteratureEvidence[] = []
    const blocks: Array<{ pageIndex: number; pageLabel: string; blockIndex: number; text: string; rects: Array<[number, number, number, number]> }> = []
    for (const pageRow of pages) {
      for (const [blockIndex, paragraph] of pageRow.paragraphs.entries()) {
        if (parsedCursor && pageRow.pageIndex + 1 === parsedCursor.pageNumber && blockIndex < parsedCursor.blockIndex) continue
        blocks.push({ pageIndex: pageRow.pageIndex, pageLabel: pageRow.pageLabel, blockIndex, text: paragraph.text, rects: paragraph.rects })
      }
    }
    let nextCursor: string | null = null, delivered = false
    const deliveredBlocks = new Set<string>()
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index]!
      const evidence = this.nextEvidence(record, block.pageIndex, block.pageLabel, block.text, block.rects)
      const next = blocks[index + 1]
      const payload = toolContent({ ok: true, source_id: record.manifest.source_id, page: block.pageIndex + 1,
        page_label: block.pageLabel, text: block.text, evidence_id: evidence.id,
        ...(next ? { next_cursor: literatureCursor(record.manifest.source_id, next.pageIndex + 1, next.blockIndex) } : {}) })
      if (!this.spend(payload)) {
        this.evidence.pop()
        this.input.budget.markExhausted()
        break
      }
      values.push(evidence)
      delivered = true
      deliveredBlocks.add(`${block.pageIndex}:${block.blockIndex}`)
      nextCursor = next ? literatureCursor(record.manifest.source_id, next.pageIndex + 1, next.blockIndex) : null
    }
    for (const pageRow of pages) {
      const pageBlocks = blocks.filter(block => block.pageIndex === pageRow.pageIndex)
      if (!pageBlocks.length) continue
      const deliveredCount = pageBlocks.filter(block => deliveredBlocks.has(`${block.pageIndex}:${block.blockIndex}`)).length
      if (deliveredCount) this.input.budget.markRead(record.manifest,
        { pageIndex: pageRow.pageIndex, pageLabel: pageRow.pageLabel }, deliveredCount < pageBlocks.length)
    }
    const noBodyError = blocks.length
      ? uiText('证据预算不足，未返回正文。', 'The evidence budget did not allow body text.')
      : uiText('本页没有可用文字；请考虑读取页图。', 'This page has no usable text layer; consider rendering the page image.')
    const content = toolContent({ ok: true, source_id: record.manifest.source_id,
      ...(typeof totalPages === 'number' && totalPages > 0 ? { page_count: totalPages } : {}),
      pages: pages.map(pageRow => ({ page: pageRow.pageIndex + 1, page_label: pageRow.pageLabel,
        text_available: pageRow.textAvailable, ...(pageRow.warning ? { warning: pageRow.warning } : {}) })),
      text: values.map(value => ({ page: value.pageIndex + 1, page_label: value.pageLabel, text: value.quote, evidence_id: value.id })),
      ...(delivered ? {} : { error: noBodyError }),
      ...(nextCursor ? { next_cursor: nextCursor } : {}) })
    const detail = delivered
      ? uiText(`返回 ${values.length} 段正文${nextCursor ? '（未完，可续读）' : ''}`, `${values.length} passages${nextCursor ? ' (more available)' : ''}`)
      : blocks.length
        ? uiText('证据预算不足，未返回正文', 'Evidence budget exhausted')
        : uiText('本页无可用文字层，可改读页图', 'No text layer; try page image')
    return { callId: call.id, name: 'read_source', content, images: [], evidence: values, detail }
  }

  private async read(call: AgentToolCall, record: SourceRecord, args: Record<string, unknown>): Promise<ExecutedToolResult> {
    const cursor = typeof args.cursor === 'string' ? args.cursor : null
    const page = typeof args.page === 'number' ? args.page : cursor ? parseLiteratureCursor(cursor)?.pageNumber ?? 1 : 1
    const endPage = cursor ? page : typeof args.end_page === 'number' ? args.end_page : page
    return this.readPages(call, record, page, endPage, cursor)
  }

  private async render(call: AgentToolCall, record: SourceRecord, page: number): Promise<ExecutedToolResult> {
    const target = pdfTarget(record)
    if (!target) {
      const linkedPdf = this.linkedPdfRecord(record)
      if (linkedPdf) {
        return errorResult(call, uiText(
          `当前来源不是原 PDF；请改对已关联的 PDF 来源（${linkedPdf.manifest.source_id}）调用 render_pdf_page。`,
          `This source is not the PDF file; call render_pdf_page on the linked PDF source (${linkedPdf.manifest.source_id}) instead.`,
        ), 'UNSUPPORTED_SOURCE_TYPE')
      }
      if (record.source?.kind === 'quote' || record.source?.kind === 'item') {
        return errorResult(call, uiText(
          '当前对话仅关联了选文或条目元数据，未关联原 PDF 文件，无法读取页图。',
          'Only the quoted passage or item metadata is linked in this conversation; the PDF file is not linked, so page images cannot be rendered.',
        ), 'UNSUPPORTED_SOURCE_TYPE')
      }
      return errorResult(call, record.upload && record.upload.mimeType === 'application/pdf'
        ? uiText('旧上传记录没有原 PDF；请重新添加原文件后再读取页图。', 'This older upload has no original PDF. Add the original file again to read a page image.')
        : uiText('只有 PDF 来源可以读取页图。', 'Only PDF sources can be rendered as page images.'),
        record.upload && record.upload.mimeType === 'application/pdf' ? 'ORIGINAL_FILE_REQUIRED' : 'UNSUPPORTED_SOURCE_TYPE')
    }
    if (!this.input.budget.canRender(record.manifest, page - 1)) {
      this.input.budget.markExhausted()
      return errorResult(call, uiText('本轮发送的不同页图已达 2 张上限。',
        'This turn has reached the two page image limit.'), 'IMAGE_LIMIT')
    }
    if (this.input.budget.remainingEvidenceTokens < LITERATURE_IMAGE_TOKEN_ESTIMATE + 256) {
      this.input.budget.markExhausted()
      return errorResult(call, uiText('本轮文献证据预算不足，无法发送页图。',
        'The literature evidence budget cannot send another page image this turn.'), 'EVIDENCE_BUDGET_EXHAUSTED')
    }
    const image = await renderAgentPDFPage(this.input.host, target, page, String(page), this.input.signal)
    const totalPages = (image as { totalPages?: number }).totalPages
    if (typeof totalPages === 'number' && Number.isSafeInteger(totalPages) && totalPages > 0) {
      this.input.budget.setPageCount(record.manifest, totalPages)
    }
    const evidence = this.nextEvidence(record, page - 1, image.pageLabel,
      uiText(`第 ${image.pageLabel} 页图像`, `Page ${image.pageLabel} image`), [], record.upload ? 'upload' : 'page')
    evidence.kind = 'image'
    const payload = toolContent({ ok: true, source_id: record.manifest.source_id, page,
      page_label: image.pageLabel,
      ...(typeof totalPages === 'number' && totalPages > 0 ? { page_count: totalPages } : {}),
      evidence_id: evidence.id, image: true })
    if (!this.spend(payload, 1)) {
      this.evidence.pop()
      return errorResult(call, uiText('本轮文献证据预算不足，无法发送页图。',
        'The literature evidence budget cannot send another page image this turn.'), 'EVIDENCE_BUDGET_EXHAUSTED')
    }
    this.input.budget.markImage(record.manifest, { pageIndex: page - 1, pageLabel: image.pageLabel })
    const value: LiteratureToolImage = {
      dataUrl: image.dataUrl,
      mimeType: image.mimeType,
      name: `${sourceTitle(record)} — ${image.pageLabel}`,
      sourceId: record.manifest.source_id,
      pageIndex: page - 1,
      pageLabel: image.pageLabel,
      evidenceId: evidence.id,
    }
    const detail = uiText(
      `已发送第 ${page} 页图像${image.pageLabel !== String(page) ? `（${image.pageLabel}）` : ''}`,
      `Sent page ${page} image${image.pageLabel !== String(page) ? ` (${image.pageLabel})` : ''}`,
    )
    return { callId: call.id, name: 'render_pdf_page', content: payload, images: [value], evidence: [evidence], detail }
  }

  async execute(call: AgentToolCall): Promise<ExecutedToolResult> {
    const parsed = parseLiteratureToolCall(call.name, call.arguments, this.visible)
    if (!parsed.ok) return errorResult(call, parsed.error, 'INVALID_TOOL_ARGUMENTS')
    const record = this.record(parsed.sourceId)
    if (!record) return errorResult(call, 'source_id is not visible in this turn.', 'SOURCE_NOT_VISIBLE')
    this.input.status(formatToolStatus(parsed.name, sourceTitle(record), parsed.args))
    try {
      if (parsed.name === 'inspect_source') return await this.inspect(call, record)
      if (parsed.name === 'search_source') return await this.search(call, record, String(parsed.args.query))
      if (parsed.name === 'read_source') return await this.read(call, record, parsed.args)
      return await this.render(call, record, Number(parsed.args.page))
    } catch (error) {
      this.input.signal.throwIfAborted()
      const safe = safeToolError(error)
      return errorResult(call, safe.message, safe.code)
    }
  }
}

function toolArgs(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export async function runLiteratureAgent(input: LiteratureAgentInput): Promise<LiteratureAgentRun> {
  input.signal.throwIfAborted()
  const { manifests, records } = literatureAgentSources(input.sources, input.upload)
  if (!manifests.length) throw new Error(uiText('本轮没有可供模型读取的来源。', 'This turn has no sources for the model to inspect.'))
  input.budget.registerSources(manifests)
  const executor = new LiteratureExecutor(input, records, new Set(manifests.map(manifest => manifest.source_id)))
  const timeline = new TimelineAccumulator()
  const outputs = new Map<string, ExecutedToolResult>()
  const rawArgs = new Map<string, string>()
  const pageImages: ChatImageInput[] = []
  let stepTrace: import('./diagnostics').RequestDiagnostic | undefined
  let queue = Promise.resolve()
  let stepIndex = 0
  let toolsThisStep = 0
  let lastActivity = ''
  let lastActivityAt = performance.now()
  let truncated = false
  let interrupted = false
  let completed = false
  let timer: ReturnType<typeof setInterval> | undefined
  const markActivity = () => {
    lastActivityAt = performance.now()
    input.onActivity?.()
  }
  const emit = () => {
    if (input.signal.aborted) {
      timeline.finalize('interrupted')
    }
    const update: LiteratureAgentUpdate = {
      parts: timeline.snapshot(),
      text: visibleMessageText(timeline.snapshot()),
      evidence: chatEvidence(executor.allEvidence, records),
      activity: timeline.activity(),
    }
    input.onUpdate?.(update)
    return update
  }
  const activity = (phase: ChatActivity['phase']) => {
    markActivity()
    const current = timeline.activity()
    const text = phase === 'tool' || current.phase === 'tool' ? current.text
      : phase === 'thinking' || current.phase === 'thinking' ? uiText('正在思考…', 'Thinking…')
        : phase === 'text' || current.phase === 'text' ? uiText('正在生成回答…', 'Generating answer…')
          : uiText('正在准备文献请求…', 'Preparing the literature request…')
    if (lastActivity !== text) { lastActivity = text; input.status(text) }
  }
  const tick = () => {
    if (input.signal.aborted) return
    if (performance.now() - lastActivityAt >= 1_000) input.onActivityTick?.()
    emit()
  }
  const execute = (name: string, args: unknown, options: { toolCallId: string; abortSignal: AbortSignal }) => {
    const work = queue.catch(() => undefined).then(async () => {
      input.signal.throwIfAborted()
      const call: AgentToolCall = { id: options.toolCallId, name, arguments: JSON.stringify(args ?? {}) }
      const described = executor.describeCall(call)
      timeline.apply({ type: 'tool-args', toolCallId: call.id, toolName: name, input: args,
        label: described.label, sourceTitle: described.sourceTitle, sourceId: described.sourceId })
      activity('tool')
      emit()
      let result: ExecutedToolResult
      const callIndex = toolsThisStep++
      if (callIndex >= 8) {
        result = errorResult(call, uiText('单个模型步骤最多执行 8 次文献工具调用。', 'At most eight literature tool calls may run in one model step.'), 'TOOL_CALL_LIMIT')
        input.budget.markExhausted()
      } else if (input.budget.exhausted && callIndex > 0) {
        result = errorResult(call, uiText('本轮文献证据预算已用完，未执行这次读取。',
          'The literature evidence budget is exhausted, so this read was not executed.'), 'EVIDENCE_BUDGET_EXHAUSTED')
      } else {
        result = await abortableTool(executor.execute(call), input.signal)
      }
      outputs.set(call.id, result)
      if (result.images.length) pageImages.push(...result.images)
      const parsed = toolArgs(args)
      const payload = toolArgs(JSON.parse(result.content.replace(/</g, '<').replace(/>/g, '>')))
      const detail: ChatToolPartDetail = {
        ...(typeof parsed?.query === 'string' ? { query: parsed.query } : {}),
        ...(result.evidence.length ? { evidenceCount: result.evidence.length } : {}),
        ...(typeof payload?.query === 'string' ? { query: payload.query } : {}),
        ...(typeof payload?.page_count === 'number' ? { pageCount: payload.page_count } : {}),
        ...(Array.isArray(payload?.hits) ? { hitCount: payload.hits.length } : {}),
        ...(typeof payload?.code === 'string' ? { errorCode: payload.code } : {}),
        ...(Array.isArray(payload?.pages) ? { pages: payload.pages.slice(0, 512).flatMap((page: unknown) => {
          const row = toolArgs(page)
          return row && (typeof row.page === 'number' || typeof row.page === 'string') ? [String(row.page)] : []
        }) } : {}),
      }
      timeline.apply({ type: result.error ? 'tool-error' : 'tool-result', toolCallId: call.id,
        summary: result.detail, status: result.error ? 'error' : 'complete', detail })
      emit()
      return { content: result.content, images: input.model.protocol === 'openai-chat-completions' ? [] : result.images }
    })
    queue = work.then(() => undefined, () => undefined)
    return work
  }
  const tools = createLiteratureSdkTools(execute, output => input.model.protocol === 'openai-chat-completions'
    ? { type: 'text', value: output.content }
    : literatureToolModelOutput(output))
  const messages = toSdkModelMessages(input.messages, { images: input.image ? [input.image] : [] })
  try {
    timer = setInterval(tick, 1_000)
    const result = chatStreamText({
      model: input.model.model,
      messages,
      abortSignal: input.signal,
      tools,
      ...(input.model.instructions ? { instructions: input.model.instructions } : {}),
      ...(input.model.maxOutputTokens ? { maxOutputTokens: input.model.maxOutputTokens } : {}),
      providerOptions: chatProviderOptions(input.model),
      stopWhen: chatStepCountIs(LITERATURE_MAX_MODEL_REQUESTS),
      prepareStep: async ({ stepNumber, messages: stepMessages }) => {
        stepIndex = stepNumber
        toolsThisStep = 0
        const requestId = `literature-${crypto.randomUUID()}`
        stepTrace?.end()
        stepTrace = diagnostics(input.host)?.start({ feature: 'chat', operation: 'literature_agent_step',
          clientRequestId: requestId, operationId: requestId, provider: input.model.provider,
          protocol: input.model.protocol, model: input.model.model.modelId,
          ...(input.model.thinkingEffort ? { requestedThinkingEffort: input.model.thinkingEffort } : {}),
        }, input.signal)
        stepTrace?.event('request_payload', { requestCharacters: JSON.stringify(stepMessages).length })
        const forceFinal = stepNumber > 0 && (input.budget.exhausted || !input.budget.canContinueTools())
        input.budget.requestStarted()
        if (forceFinal) input.budget.markExhausted()
        const imageMessages: ModelMessage[] = []
        if (input.model.protocol === 'openai-chat-completions' && pageImages.length) {
          const images = pageImages.splice(0)
          imageMessages.push({ role: 'user', content: [
            { type: 'text', text: uiText('以下页图由本地文献工具按调用返回，仅用于理解对应页。', 'These page images were returned by the local literature tools for the calls above.') },
            ...images.map(image => ({ type: 'file' as const, data: image.dataUrl, mediaType: image.mimeType })),
          ] })
        }
        activity(forceFinal ? 'text' : 'preparing')
        return {
          ...(forceFinal ? { activeTools: [], toolChoice: 'none' as const } : {}),
          ...(imageMessages.length ? { messages: [...stepMessages, ...imageMessages] } : {}),
        }
      },
      onStepFinish: ({ finishReason }) => {
        if (finishReason === 'error') return
        stepTrace?.event('finish')
        stepTrace?.end()
        stepTrace = undefined
      },
    })
    let finalFinishReason: string | undefined
    for await (const event of result.fullStream) {
      activity(event.type.startsWith('reasoning') ? 'thinking' : event.type.startsWith('tool') ? 'tool' : event.type.startsWith('text') ? 'text' : 'preparing')
      timeline.apply(event)
      if (event.type === 'reasoning-start' || event.type === 'reasoning-delta' || event.type === 'reasoning-end') {
        if (event.type === 'reasoning-delta') stepTrace?.reasoning()
      } else if (event.type === 'text-start' || event.type === 'text-delta' || event.type === 'text-end') {
        if (event.type === 'text-delta') stepTrace?.text(event.text.length)
      } else if (event.type === 'tool-input-start') {
        rawArgs.set(event.id, '')
        timeline.apply({ type: 'tool-start', id: event.id, toolName: event.toolName,
          label: `${uiText('正在', 'Running')} ${toolNameLabel(event.toolName, 'zh')}` })
      } else if (event.type === 'tool-input-delta') {
        rawArgs.set(event.id, (rawArgs.get(event.id) ?? '') + event.delta)
      } else if (event.type === 'tool-call') {
        const args = toolArgs(event.input)
        timeline.startStep(stepIndex)
        const described = executor.describeCall({ id: event.toolCallId, name: event.toolName, arguments: rawArgs.get(event.toolCallId) ?? JSON.stringify(args ?? {}) })
        timeline.apply({ type: 'tool-args', toolCallId: event.toolCallId, toolName: event.toolName, input: args,
          label: described.label, sourceTitle: described.sourceTitle, sourceId: described.sourceId })
      } else if (event.type === 'tool-result') {
        const output = outputs.get(event.toolCallId)
        timeline.startStep(stepIndex)
        timeline.apply({ type: 'tool-result', toolCallId: event.toolCallId,
          status: output?.error ? 'error' : 'complete', summary: output?.detail })
      } else if (event.type === 'tool-error') {
        timeline.apply({ type: 'tool-error', toolCallId: event.toolCallId,
          status: input.signal.aborted ? 'interrupted' : 'error', summary: uiText('工具执行失败', 'Tool execution failed') })
      } else if (event.type === 'error') {
        throw event.error
      }
      if (event.type === 'finish') {
        completed = true
        finalFinishReason = event.finishReason
        if (event.finishReason === 'interrupted') interrupted = true
        if (event.finishReason === 'length') truncated = true
        if (!['stop', 'length', 'interrupted'].includes(event.finishReason)) interrupted = true
      }
      emit()
    }
    input.signal.throwIfAborted()
    if (interrupted || !completed || finalFinishReason !== 'stop') {
      const parts = timeline.finalize('interrupted')
      const text = visibleMessageText(parts).trim()
      throw Object.assign(new Error(uiText('模型数据流在完成前中断，已保留收到的内容。', 'The model stream ended before completion. Received content was kept.')), {
        code: 'STREAM_EARLY_EOF', executionState: text ? 'partial' as const : 'failed' as const,
      })
    }
    if (truncated) {
      timeline.finalize('interrupted')
      throw streamIncompleteError(true)
    }
    if (!visibleMessageText(timeline.snapshot()).trim()) {
      timeline.finalize('interrupted')
      throw Object.assign(new Error(uiText('模型未在文献预算内生成回答。', 'The model did not produce an answer within the literature budget.')), { code: 'LITERATURE_AGENT_NO_ANSWER' })
    }
    const parts = timeline.finalize('complete')
    const text = visibleMessageText(parts).trim()
    const final = emit()
    return { text, parts: final.parts, evidence: final.evidence, coverage: input.budget.coverage() }
  } catch (error) {
    stepTrace?.fail(error)
    input.model.diagnostic?.fail(error)
    timeline.finalize('interrupted')
    emit()
    throw normalizeChatSdkError(error, input.model)
  } finally {
    stepTrace?.end()
    input.model.diagnostic?.end()
    if (timer) clearInterval(timer)
  }
}
