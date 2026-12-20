/** Zotero 本地历史模型与 v1 解析器；迁移保留所有有效会话和消息。 */
import { normalizeChatSources, type ChatSource } from './research-context'
import { normalizeLocalChatImage, type LocalChatImage } from './image-input'
import { normalizeLocalChatFile, type LocalChatFile } from './file-input'
import { normalizeResearchMessageContext, type ResearchMessageContext } from './research-presentation'
import type { DocumentReading } from './long-document-context'
import { normalizeChatEvidence, type ChatEvidence } from './evidence'
import { localMessageBodies } from './local-message-bodies'
import type { LiteratureCoverage, LiteratureToolTraceEntry } from './literature-tools'
import { normalizeMessageParts, persistedVisibleMessageText, type ChatMessagePart, type ChatToolPart } from './chat-timeline'

export const LOCAL_CHAT_PREF_KEY = 'extensions.jadenseInZotero.localChatState'

const LOCAL_CHAT_VERSION = 1 as const

export type HistoryScope = 'active' | 'pinned' | 'archived' | 'all'
export type HistoryQuery = {
  scope?: HistoryScope
  query?: string
  titleOnly?: boolean
  limit?: number
  cursor?: string | null
  libraryID?: number
  itemKey?: string
  signal?: AbortSignal
}
export type ChatSessionSummary = Pick<LocalChatSession, 'id' | 'title' | 'createdAt' | 'updatedAt'> & {
  pinnedAt: string | null
  archivedAt: string | null
  messageCount: number
  snippet: string
  matchedMessageId: string | null
}
export type MessageQuery = { before?: string; after?: string; around?: string; first?: boolean; limit?: number }
export type MessagePage = { items: LocalChatMessage[]; before: string | null; after: string | null }
export type ChatReferences = { sources: ChatSource[]; images: LocalChatImage[]; files: LocalChatFile[] }
export type LocalChatMessageStatus = 'complete' | 'streaming' | 'failed'

export type LocalChatMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  textRef?: string
  createdAt: string
  status: LocalChatMessageStatus
  interrupted?: boolean
  research?: ResearchMessageContext
  image?: LocalChatImage
  file?: LocalChatFile
  reading?: DocumentReading
  literatureCoverage?: LiteratureCoverage
  toolCalls?: LiteratureToolTraceEntry[]
  parts?: ChatMessagePart[]
  evidence?: ChatEvidence
  cloudAttachment?: 'image' | 'file'
  cloudCitations?: { key: string; page: number; label: string; marker: string }[]
}

export type LocalChatSession = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  pinnedAt?: string | null
  archivedAt?: string | null
  lastAttachment?: Pick<LocalChatMessage, 'image' | 'file'>
  cloudMissing?: string[]
  messages: LocalChatMessage[]
  sources: ChatSource[]
}

export type LocalChatState = {
  version: typeof LOCAL_CHAT_VERSION
  activeSessionId: string | null
  sessions: LocalChatSession[]
}

export type LocalChatPreferenceStore = {
  get(key: string): unknown
  set(key: string, value: unknown): void
  clear(key: string): void
}

export type NewSessionInput = {
  id?: string
  activate?: boolean
  now?: string
  title?: string
}

export type NewMessageInput = Omit<LocalChatMessage, 'status'> & {
  status?: LocalChatMessageStatus
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function text(value: unknown, maxLength = 20_000) {
  return typeof value === 'string' ? value.slice(0, maxLength) : ''
}

/** 接受旧偏好中的完整正文。 */
function messageText(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export function nonEmptyText(value: unknown, maxLength = 200) {
  return text(value, maxLength).trim()
}

function timestamp(value: unknown) {
  const candidate = nonEmptyText(value, 64)
  return candidate && Number.isFinite(Date.parse(candidate)) ? candidate : null
}

function status(value: unknown): LocalChatMessageStatus {
  return value === 'streaming' || value === 'failed' ? value : 'complete'
}

/** 只采用本地来源身份和页码，附加字段不参与导航；坏条目局部丢弃。 */
function normalizeDocumentReading(value: unknown): DocumentReading | undefined {
  const row = record(value)
  if (!row || !Array.isArray(row.sources)) return undefined
  const sources: DocumentReading['sources'] = []
  for (const candidate of row.sources) {
    const entry = record(candidate),
      source = record(entry?.source)
    const identity = normalizeResearchMessageContext({ source, pages: [] })?.source
    if (!identity || !Array.isArray(entry?.pages)) continue
    const pages = entry.pages.flatMap((value) => {
      const page = record(value)
      return page &&
        Number.isSafeInteger(page.pageIndex) &&
        (page.pageIndex as number) >= 0 &&
        typeof page.pageLabel === 'string'
        ? [{ pageIndex: page.pageIndex as number, pageLabel: page.pageLabel.slice(0, 80) }]
        : []
    })
    sources.push({
      source: {
        ...identity,
        ...(typeof source?.modificationTime === 'number' && Number.isFinite(source.modificationTime)
          ? { modificationTime: source.modificationTime }
          : {}),
      },
      pages,
    })
  }
  return { notice: nonEmptyText(row.notice, 1000), sources }
}

function normalizeLiteratureCoverage(value: unknown): LiteratureCoverage | undefined {
  const row = record(value)
  if (!row || !Array.isArray(row.searchedPages) || !Array.isArray(row.readPages) || !Array.isArray(row.imagePages)) return undefined
  const coordinate = (candidate: unknown) => {
    const page = record(candidate)
    return page && Number.isSafeInteger(page.pageIndex) && (page.pageIndex as number) >= 0
      && typeof page.pageLabel === 'string' ? { pageIndex: page.pageIndex as number, pageLabel: page.pageLabel.slice(0, 80) } : null
  }
  const searchedPages: LiteratureCoverage['searchedPages'] = []
  const readPages: LiteratureCoverage['readPages'] = []
  const imagePages: LiteratureCoverage['imagePages'] = []
  for (const candidate of row.searchedPages.slice(0, 512)) {
    const page = record(candidate), place = coordinate(candidate)
    if (!page || !place || typeof page.sourceId !== 'string' || !/^S\d{1,3}$/u.test(page.sourceId) || typeof page.title !== 'string') continue
    searchedPages.push({ ...place, sourceId: page.sourceId, title: page.title.slice(0, 500) })
  }
  const readPage = (candidate: unknown, statuses: readonly LiteratureCoverage['readPages'][number]['status'][]) => {
    const page = record(candidate), place = coordinate(candidate)
    if (!page || !place || typeof page.sourceId !== 'string' || !/^S\d{1,3}$/u.test(page.sourceId)
      || !Number.isSafeInteger(page.sourceNumber) || (page.sourceNumber as number) < 1
      || typeof page.title !== 'string' || !statuses.includes(page.status as never)) return null
    return { ...place, sourceId: page.sourceId, sourceNumber: page.sourceNumber as number, title: page.title.slice(0, 500),
      status: page.status as LiteratureCoverage['readPages'][number]['status'] }
  }
  for (const candidate of row.readPages.slice(0, 256)) {
    const page = readPage(candidate, ['complete', 'partial', 'selection'])
    if (page) readPages.push(page)
  }
  for (const candidate of row.imagePages.slice(0, 64)) {
    const page = readPage(candidate, ['image'])
    if (page) imagePages.push(page)
  }
  return {
    notice: nonEmptyText(row.notice, 2_000),
    searchedPages,
    readPages,
    imagePages,
    evidenceTokens: typeof row.evidenceTokens === 'number' && Number.isFinite(row.evidenceTokens) && row.evidenceTokens >= 0 ? Math.round(row.evidenceTokens) : 0,
    modelRequests: Number.isSafeInteger(row.modelRequests) && (row.modelRequests as number) >= 0 ? row.modelRequests as number : 0,
    exhausted: row.exhausted === true,
  }
}

function normalizeLiteratureToolCalls(value: unknown): LiteratureToolTraceEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries: LiteratureToolTraceEntry[] = []
  for (const candidate of value.slice(0, 64)) {
    const row = record(candidate)
    if (!row) continue
    const id = nonEmptyText(row.id, 120)
    const tool = nonEmptyText(row.tool, 80)
    const label = nonEmptyText(row.label, 400)
    const state = row.status === 'running' || row.status === 'complete' || row.status === 'error' ? row.status : null
    if (!id || !tool || !label || !state) continue
    const sourceId = typeof row.sourceId === 'string' && /^S\d{1,3}$/u.test(row.sourceId) ? row.sourceId : undefined
    const sourceTitle = nonEmptyText(row.sourceTitle, 500)
    const detail = nonEmptyText(row.detail, 400)
    entries.push({
      id,
      tool,
      status: state,
      label,
      ...(sourceId ? { sourceId } : {}),
      ...(sourceTitle ? { sourceTitle } : {}),
      ...(detail ? { detail } : {}),
    })
  }
  return entries.length ? entries : undefined
}

function legacyToolParts(value: LiteratureToolTraceEntry[] | undefined, status: LocalChatMessageStatus, text: string): ChatMessagePart[] | undefined {
  if (!value?.length) return undefined
  const parts: ChatMessagePart[] = value.map((entry, index): ChatToolPart => ({
    type: 'tool', id: entry.id || `legacy-tool-${index}`, toolName: entry.tool,
    status: entry.status === 'running' ? (status === 'streaming' ? 'running' : 'interrupted')
      : entry.status === 'error' ? 'error' : 'complete',
    label: entry.label,
    ...(entry.sourceTitle ? { sourceTitle: entry.sourceTitle } : {}),
    ...(entry.sourceId ? { sourceId: entry.sourceId } : {}),
    ...(entry.detail ? { summary: entry.detail } : {}),
  }))
  if (text.trim()) parts.push({ type: 'text', id: 'legacy-text', text })
  return parts
}

export function normalizeMessage(value: unknown): LocalChatMessage | null {
  const row = record(value)
  if (!row) return null
  const id = typeof row.id === 'string' ? row.id.trim() : ''
  const role = row.role === 'user' || row.role === 'assistant' ? row.role : null
  const createdAt = timestamp(row.createdAt)
  if (!id || !role || !createdAt) return null
  const research = normalizeResearchMessageContext(row.research)
  const image = normalizeLocalChatImage(row.image)
  const file = normalizeLocalChatFile(row.file)
  const reading = normalizeDocumentReading(row.reading)
  const literatureCoverage = normalizeLiteratureCoverage(row.literatureCoverage)
  const toolCalls = normalizeLiteratureToolCalls(row.toolCalls)
  const evidence = normalizeChatEvidence(row.evidence)
  const resolvedStatus = status(row.status)
  const restored = localMessageBodies.restore({
    text: messageText(row.text),
    ...(typeof row.textRef === 'string' ? { textRef: row.textRef } : {}),
  })
  const parts = normalizeMessageParts(row.parts, resolvedStatus)
    ?? legacyToolParts(toolCalls, resolvedStatus, restored.text)
  const visibleText = persistedVisibleMessageText(parts, restored.text, Boolean(restored.textRef))
  return {
    id,
    role,
    ...restored,
    text: visibleText,
    createdAt,
    status: resolvedStatus,
    ...(row.interrupted === true ? { interrupted: true } : {}),
    ...(research ? { research } : {}),
    ...(image ? { image } : {}),
    ...(file ? { file } : {}),
    ...(reading ? { reading } : {}),
    ...(literatureCoverage ? { literatureCoverage } : {}),
    ...(toolCalls ? { toolCalls } : {}),
    ...(parts ? { parts } : {}),
    ...(evidence ? { evidence } : {}),
    ...(row.cloudAttachment === 'image' || row.cloudAttachment === 'file' ? { cloudAttachment: row.cloudAttachment as 'image' | 'file' } : {}),
    ...(Array.isArray(row.cloudCitations) ? { cloudCitations: row.cloudCitations.slice(0, 256).filter(c =>
      c && typeof c.key === 'string' && /^[A-Z0-9]{8}$/.test(c.key) && Number.isSafeInteger(c.page)
      && c.page >= 0 && typeof c.label === 'string' && typeof c.marker === 'string') } : {}),
  }
}

export type MigrationLoss = { sessions: number; messages: number; sources: number }

/** 导入可识别的条目、按本地 ID 合并重复记录，并单独计数无法解析的条目。 */
export function inspectLegacyState(raw: string): { state: LocalChatState; skipped: MigrationLoss } {
  const row = record(JSON.parse(raw))
  if (!row || row.version !== LOCAL_CHAT_VERSION || !Array.isArray(row.sessions))
    throw new Error('Unrecognized legacy chat history')
  const skipped: MigrationLoss = { sessions: 0, messages: 0, sources: 0 }
  const sessions = new Map<string, LocalChatSession>()
  const seenMessages = new Map<string, Map<string, LocalChatMessage>>()
  for (const candidate of row.sessions) {
    const value = record(candidate),
      messages = Array.isArray(value?.messages) ? value.messages : []
    const sources = Array.isArray(value?.sources) ? value.sources : []
    const id = typeof value?.id === 'string' ? value.id.trim() : '',
      createdAt = timestamp(value?.createdAt) ?? timestamp(value?.updatedAt)
    if (!value || !id || !createdAt) {
      skipped.sessions++
      skipped.messages += messages.length
      skipped.sources += sources.length
      continue
    }
    let session = sessions.get(id)
    if (!session) {
      session = {
        id,
        title: nonEmptyText(value.title, 80) || '新对话',
        createdAt,
        updatedAt: timestamp(value.updatedAt) ?? createdAt,
        pinnedAt: timestamp(value.pinnedAt),
        archivedAt: timestamp(value.archivedAt),
        messages: [],
        sources: [],
      }
      sessions.set(id, session)
      seenMessages.set(id, new Map())
    }
    const known = seenMessages.get(id)!
    for (const item of messages) {
      const message = normalizeMessage(item)
      if (!message) {
        skipped.messages++
        continue
      }
      const existing = known.get(message.id)
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(message)) skipped.messages++
      } else {
        session.messages.push(message)
        known.set(message.id, message)
      }
    }
    const savedSources = new Set(session.sources.map((s) => s.id))
    for (const item of sources) {
      const [source] = normalizeChatSources([item])
      if (!source) {
        skipped.sources++
        continue
      }
      if (!savedSources.has(source.id)) {
        session.sources.push(source)
        savedSources.add(source.id)
      }
    }
  }
  if (row.sessions.length && !sessions.size) throw new Error('No readable sessions in legacy chat history')
  const all = Array.from(sessions.values()),
    active = typeof row.activeSessionId === 'string' ? row.activeSessionId.trim() : null
  const activeSessionId =
    row.activeSessionId === null ? null : active && sessions.has(active) ? active : (all[0]?.id ?? null)
  return { state: { version: LOCAL_CHAT_VERSION, activeSessionId, sessions: all }, skipped }
}
