import type { LocalChatMessageStatus } from './chat-history-model'

export type ChatReasoningPart = {
  type: 'reasoning'
  id: string
  text: string
  status: 'streaming' | 'complete' | 'interrupted'
  durationMs?: number
}

export type ChatTextPart = {
  type: 'text'
  id: string
  text: string
  stepIndex?: number
}

export type ChatToolPartDetail = {
  query?: string
  pages?: string[]
  pageCount?: number
  hitCount?: number
  evidenceCount?: number
  errorCode?: string
}

export type ChatToolPart = {
  type: 'tool'
  id: string
  toolName: string
  status: 'running' | 'complete' | 'error' | 'interrupted'
  label: string
  sourceTitle?: string
  sourceId?: string
  summary?: string
  detail?: ChatToolPartDetail
  durationMs?: number
}

export type ChatMessagePart = ChatReasoningPart | ChatTextPart | ChatToolPart

export type TimelineSegmentBase = {
  groupId: string
  partIds: string[]
  reasoningMs: number
  toolCount: number
  errorCount: number
  running: boolean
}

export type ChatProcessSegment = TimelineSegmentBase & {
  type: 'process'
  parts: Array<ChatReasoningPart | ChatToolPart>
}

export type ChatVisibleSegment = TimelineSegmentBase & {
  type: 'text'
  parts: ChatTextPart[]
}

export type ChatTimelineSegment = ChatProcessSegment | ChatVisibleSegment

export type TimelineStreamEvent = {
  type: string
  id?: string
  toolCallId?: string
  toolName?: string
  text?: string
  delta?: string
  input?: unknown
  output?: unknown
  error?: unknown
  stepIndex?: number
  detail?: ChatToolPartDetail
  summary?: string
  sourceTitle?: string
  sourceId?: string
  label?: string
  status?: ChatToolPart['status']
}

export type ChatActivity = {
  phase: 'preparing' | 'thinking' | 'tool' | 'text'
  text: string
}

const MAX_PARTS = 512
const MAX_PART_CHARACTERS = 160_000
const MAX_TOTAL_CHARACTERS = 400_000

function bounded(value: unknown, maximum: number): string {
  return typeof value === 'string' ? value.slice(0, maximum) : ''
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function baseSegment(groupId: string, parts: ChatTimelineSegment['parts']): TimelineSegmentBase {
  const reasoningMs = parts.reduce((total, part) => total + (part.type === 'reasoning' ? part.durationMs ?? 0 : 0), 0)
  const tools = parts.filter((part): part is ChatToolPart => part.type === 'tool')
  return {
    groupId,
    partIds: parts.map(part => part.id),
    reasoningMs,
    toolCount: tools.length,
    errorCount: tools.filter(part => part.status === 'error' || part.status === 'interrupted').length,
    running: tools.some(part => part.status === 'running'),
  }
}

/** 有序归约 SDK 与本地工具事件；只保存可见正文和可核对的过程，不保存原始 Provider 载荷。 */
export class TimelineAccumulator {
  private parts: ChatMessagePart[] = []
  private toolParts = new Map<string, ChatToolPart>()
  private activeReasoning = new Map<string, ChatReasoningPart>()
  private activeText = new Map<string, ChatTextPart>()
  private startedAt = new Map<string, number>()
  private sequence = 0
  private step = 0
  private characterCount = 0
  private readonly now: () => number

  constructor(now: () => number = () => Date.now()) {
    this.now = now
  }

  private nextId(prefix: string, id?: string) {
    const supplied = bounded(id, 120).trim()
    return supplied || `${prefix}-${++this.sequence}`
  }

  private uniqueId(prefix: string, id?: string) {
    const supplied = bounded(id, 120).trim()
    if (!supplied) return `${prefix}-${++this.sequence}`
    if (!this.parts.some(part => part.id === supplied)) return supplied
    let sequence = this.sequence
    let candidate = `${supplied}-${++sequence}`
    while (this.parts.some(part => part.id === candidate)) candidate = `${supplied}-${++sequence}`
    this.sequence = sequence
    return candidate
  }

  private append(part: ChatMessagePart) {
    if (this.parts.length >= MAX_PARTS) {
      const lastText = [...this.parts].reverse().find(part => part.type === 'text')
      if (!lastText || lastText.type !== 'text') return
      const remaining = Math.max(0, MAX_TOTAL_CHARACTERS - this.characterCount)
      const available = Math.min(MAX_PART_CHARACTERS - lastText.text.length, remaining)
      if (!available) return
      const addition = bounded(part.type === 'text' ? part.text : '', available)
      lastText.text += addition
      this.characterCount += addition.length
      return
    }
    this.parts.push(part)
    this.characterCount += part.type === 'tool' ? 0 : part.text.length
  }

  reasoningStart(id?: string) {
    const existing = id ? this.activeReasoning.get(id) : undefined
    if (existing) return existing
    const part: ChatReasoningPart = { type: 'reasoning', id: this.uniqueId('reasoning', id), text: '', status: 'streaming' }
    if (id) this.activeReasoning.set(id, part)
    this.startedAt.set(part.id, this.now())
    this.append(part)
    return part
  }

  reasoningDelta(id: string, delta: string) {
    const part = this.activeReasoning.get(id)
      ?? this.reasoningStart(id)
    if (part.type !== 'reasoning') return
    const available = Math.max(0, Math.min(MAX_PART_CHARACTERS - part.text.length, MAX_TOTAL_CHARACTERS - this.characterCount))
    const addition = bounded(delta, available)
    part.text += addition
    this.characterCount += addition.length
  }

  reasoningEnd(id: string) {
    const part = this.activeReasoning.get(id)
    if (part?.type !== 'reasoning' || part.status !== 'streaming') return
    part.status = 'complete'
    part.durationMs = Math.max(0, Math.round(this.now() - (this.startedAt.get(id) ?? this.now())))
    this.activeReasoning.delete(id)
  }

  textStart(id?: string, stepIndex = this.step): ChatTextPart {
    this.step = stepIndex
    const existing = id ? this.activeText.get(id) : undefined
    if (existing) return existing
    const part: ChatTextPart = { type: 'text', id: this.uniqueId('text', id), text: '', stepIndex }
    if (id) this.activeText.set(id, part)
    this.append(part)
    return part
  }

  textDelta(id: string | undefined, delta: string, stepIndex = this.step) {
    const part = id
      ? this.activeText.get(id)
      : [...this.parts].reverse().find((part): part is ChatTextPart => part.type === 'text' && part.stepIndex === stepIndex)
    const target: ChatTextPart = part ?? this.textStart(id, stepIndex)
    const available = Math.max(0, Math.min(MAX_PART_CHARACTERS - target.text.length, MAX_TOTAL_CHARACTERS - this.characterCount))
    const addition = bounded(delta, available)
    target.text += addition
    this.characterCount += addition.length
  }

  textEnd(id: string) {
    const part = this.activeText.get(id)
    if (part?.type === 'text' && !part.text.trim()) this.parts = this.parts.filter(candidate => candidate !== part)
    this.activeText.delete(id)
  }

  startStep(index = this.step) {
    if (index !== this.step) {
      this.activeReasoning.clear()
      this.activeText.clear()
    }
    this.step = index
  }

  toolStart(id: string, toolName: string, label?: string, startedAt?: number) {
    const existing = this.toolParts.get(id)
    if (existing) {
      if (label) existing.label = bounded(label, 600)
      return existing
    }
    const part: ChatToolPart = {
      type: 'tool', id: this.nextId('tool', id), toolName: bounded(toolName, 80) || 'tool',
      status: 'running', label: bounded(label, 600) || bounded(toolName, 80) || toolNameLabel('tool'),
      durationMs: 0,
    }
    this.toolParts.set(part.id, part)
    this.startedAt.set(part.id, startedAt ?? this.now())
    this.append(part)
    return part
  }

  toolArgs(id: string, input: unknown, label?: string, sourceTitle?: string, sourceId?: string) {
    const part = this.toolParts.get(id)
    if (!part) return
    if (label) part.label = bounded(label, 600)
    if (sourceTitle) part.sourceTitle = bounded(sourceTitle, 500)
    if (sourceId) part.sourceId = bounded(sourceId, 80)
    const args = object(input)
    if (args) {
      part.detail = { ...part.detail,
        ...(typeof args.query === 'string' ? { query: bounded(args.query, 500) } : {}),
        ...(typeof args.page === 'number' ? { pages: [String(args.page)] } : {}),
        ...(typeof args.end_page === 'number' ? { pages: Array.from(new Set([String(args.page ?? 1), String(args.end_page)])) } : {}),
      }
    }
  }

  toolResult(id: string, result: { status?: ChatToolPart['status']; summary?: string; detail?: ChatToolPartDetail; durationMs?: number }) {
    const part = this.toolParts.get(id)
    if (!part) return
    part.status = result.status === 'running' ? 'complete' : result.status ?? 'complete'
    part.summary = bounded(result.summary ?? part.summary, 1_000) || undefined
    part.detail = result.detail ? {
      ...part.detail,
      ...Object.fromEntries(Object.entries(result.detail).filter(([, value]) => value !== undefined)),
      ...(result.detail.pages ? { pages: result.detail.pages.slice(0, 512).map(page => bounded(page, 80)) } : {}),
    } : part.detail
    part.durationMs = positive(result.durationMs) ?? Math.max(0, Math.round(this.now() - (this.startedAt.get(id) ?? this.now())))
  }

  apply(event: TimelineStreamEvent) {
    switch (event.type) {
      case 'start-step':
      case 'step-start':
        this.startStep(event.stepIndex ?? this.step + (event.type === 'start-step' ? 1 : 0))
        break
      case 'reasoning-start':
        this.reasoningStart(event.id)
        break
      case 'reasoning-delta':
        if (event.id) this.reasoningDelta(event.id, event.delta ?? event.text ?? '')
        break
      case 'reasoning-end':
        if (event.id) this.reasoningEnd(event.id)
        break
      case 'text-start':
        this.textStart(event.id, event.stepIndex ?? this.step)
        break
      case 'text-delta':
        this.textDelta(event.id, event.delta ?? event.text ?? '', event.stepIndex ?? this.step)
        break
      case 'text-end':
        if (event.id) this.textEnd(event.id)
        break
      case 'tool-input-start':
      case 'tool-start': {
        const id = event.id ?? event.toolCallId
        if (!id) break
        this.toolStart(id, event.toolName ?? 'tool', event.label)
        if (event.type === 'tool-start' && event.stepIndex !== undefined) this.startStep(event.stepIndex)
        break
      }
      case 'tool-args':
      case 'tool-input-delta': {
        const id = event.id ?? event.toolCallId
        if (!id) break
        const part = this.toolParts.get(id)
        if (part) this.toolArgs(id, event.input, event.label, event.sourceTitle, event.sourceId)
        break
      }
      case 'tool-call': {
        const id = event.toolCallId ?? event.id
        if (!id) break
        const part = this.toolParts.get(id) ?? this.toolStart(id, event.toolName ?? 'tool')
        part.toolName = bounded(event.toolName, 80) || part.toolName
        this.toolArgs(id, event.input, event.label, event.sourceTitle, event.sourceId)
        break
      }
      case 'tool-result':
      case 'tool-error':
      case 'tool-complete': {
        const id = event.toolCallId ?? event.id
        if (!id) break
        this.toolResult(id, { ...event, status: event.status ?? (event.type === 'tool-error' ? 'error' : 'complete') })
        break
      }
    }
  }

  finalize(status: 'complete' | 'interrupted' = 'complete'): ChatMessagePart[] {
    for (const part of this.parts) {
      if (part.type === 'reasoning' && part.status === 'streaming') {
        part.status = status === 'interrupted' ? 'interrupted' : 'complete'
        part.durationMs = part.durationMs ?? Math.max(0, Math.round(this.now() - (this.startedAt.get(part.id) ?? this.now())))
      }
      if (part.type === 'tool' && part.status === 'running') {
        part.status = status === 'interrupted' ? 'interrupted' : 'complete'
        part.summary ??= status === 'interrupted' ? 'Interrupted' : 'Complete'
        part.durationMs = part.durationMs ?? Math.max(0, Math.round(this.now() - (this.startedAt.get(part.id) ?? this.now())))
      }
    }
    this.parts = this.parts.filter(part => part.type !== 'text' || Boolean(part.text.trim()))
    this.activeReasoning.clear()
    this.activeText.clear()
    this.characterCount = this.parts.reduce((total, part) => total + (part.type === 'tool' ? 0 : part.text.length), 0)
    return this.snapshot()
  }

  snapshot(): ChatMessagePart[] {
    return this.parts.slice()
  }

  activity(activeTool?: { label?: string; toolName?: string }): ChatActivity {
    const active = [...this.parts].reverse().find((part): part is ChatToolPart => part.type === 'tool' && part.status === 'running')
    const reasoning = [...this.parts].reverse().find(part => part.type === 'reasoning' && part.status === 'streaming')
    const text = [...this.parts].reverse().find(part => part.type === 'text' && part.text.trim())
    if (active || activeTool) {
      return { phase: 'tool', text: active?.label ?? activeTool?.label ?? (activeTool?.toolName ? toolNameLabel(activeTool.toolName, 'zh') : '') }
    }
    if (reasoning) return { phase: 'thinking', text: '' }
    if (text) return { phase: 'text', text: '' }
    return { phase: 'preparing', text: '' }
  }
}

export function toolNameLabel(toolName: string, language: 'zh' | 'en' = 'en') {
  if (toolName === 'inspect_source') return language === 'zh' ? '查看来源' : 'Inspect source'
  if (toolName === 'search_source') return language === 'zh' ? '检索文献' : 'Search literature'
  if (toolName === 'read_source') return language === 'zh' ? '读取正文' : 'Read text'
  if (toolName === 'render_pdf_page') return language === 'zh' ? '查看页图' : 'View page image'
  return language === 'zh' ? '调用工具' : 'Use tool'
}

export function visibleMessageText(parts: readonly ChatMessagePart[] | undefined): string {
  return (parts ?? []).flatMap(part => part.type === 'text' && part.text.trim() ? [part.text.trim()] : []).join('\n\n')
}

/** Storage keeps the exact safe answer when it differs only by edge whitespace.
 * A legacy sidecar preview can differ entirely, so retain the sole visible part verbatim.
 */
export function persistedVisibleMessageText(parts: readonly ChatMessagePart[] | undefined, body: string, hasLegacyReference = false) {
  if (!parts?.some(part => part.type === 'text')) return body
  const projected = visibleMessageText(parts)
  if (projected && body.trim() === projected) return body
  if (hasLegacyReference) {
    const visible = parts.filter(part => part.type === 'text' && part.text.trim())
    if (visible.length === 1 && visible[0].type === 'text') return visible[0].text
  }
  return projected
}


export function groupTimelineSegments(parts: readonly ChatMessagePart[] = []): ChatTimelineSegment[] {
  const segments: ChatTimelineSegment[] = []
  for (const part of parts) {
    const previous = segments.at(-1)
    const process = part.type === 'reasoning' || part.type === 'tool'
    if (previous && process && previous.type === 'process') {
      previous.parts.push(part as never)
      const metrics = baseSegment(previous.groupId, previous.parts)
      Object.assign(previous, metrics)
      continue
    }
    const groupId = `${process ? 'process' : 'text'}-${part.id}`
    const segment = process
      ? { type: 'process' as const, groupId, parts: [part as ChatReasoningPart | ChatToolPart] }
      : { type: 'text' as const, groupId, parts: [part as ChatTextPart] }
    segments.push({ ...segment, ...baseSegment(groupId, segment.parts) })
  }
  return segments
}

export function normalizeMessageParts(value: unknown, messageStatus: LocalChatMessageStatus = 'complete'): ChatMessagePart[] | undefined {
  if (!Array.isArray(value)) return undefined
  const parts: ChatMessagePart[] = []
  const ids = new Set<string>()
  let characters = 0
  for (const candidate of value.slice(0, MAX_PARTS)) {
    const row = object(candidate)
    if (!row || typeof row.id !== 'string' || !row.id.trim()) continue
    const supplied = row.id.slice(0, 120)
    let id = supplied, suffix = 1
    while (ids.has(id)) id = `${supplied}-${++suffix}`
    ids.add(id)
    if (row.type === 'text') {
      const text = bounded(row.text, MAX_PART_CHARACTERS)
      if (!text) continue
      const available = Math.min(text.length, MAX_TOTAL_CHARACTERS - characters)
      if (available <= 0) break
      const part: ChatTextPart = { type: 'text', id, text: text.slice(0, available) }
      if (Number.isSafeInteger(row.stepIndex) && (row.stepIndex as number) >= 0) part.stepIndex = row.stepIndex as number
      parts.push(part)
      characters += part.text.length
      continue
    }
    if (row.type === 'reasoning') {
      const text = bounded(row.text, MAX_PART_CHARACTERS)
      if (!text && messageStatus !== 'streaming') continue
      const available = Math.min(text.length, MAX_TOTAL_CHARACTERS - characters)
      if (available < 0) break
      const status = row.status === 'streaming' && messageStatus !== 'streaming' ? 'interrupted'
        : row.status === 'complete' || row.status === 'interrupted' ? row.status : 'streaming'
      parts.push({ type: 'reasoning', id, text: text.slice(0, available), status,
        ...(positive(row.durationMs) !== undefined ? { durationMs: positive(row.durationMs) } : {}) })
      characters += available
      continue
    }
    if (row.type !== 'tool' || typeof row.toolName !== 'string') continue
    const status = row.status === 'running' && messageStatus !== 'streaming' ? 'interrupted'
      : row.status === 'complete' || row.status === 'error' || row.status === 'interrupted' ? row.status : 'running'
    const detail = object(row.detail)
    const part: ChatToolPart = {
      type: 'tool', id, toolName: row.toolName.slice(0, 80), status,
      label: bounded(row.label, 600) || bounded(row.toolName, 80),
      ...(bounded(row.sourceTitle, 500) ? { sourceTitle: bounded(row.sourceTitle, 500) } : {}),
      ...(bounded(row.sourceId, 80) ? { sourceId: bounded(row.sourceId, 80) } : {}),
      ...(bounded(row.summary, 1_000) ? { summary: bounded(row.summary, 1_000) } : {}),
      ...(positive(row.durationMs) !== undefined ? { durationMs: positive(row.durationMs) } : {}),
    }
    if (detail) {
      part.detail = {
        ...(bounded(detail.query, 500) ? { query: bounded(detail.query, 500) } : {}),
        ...(Array.isArray(detail.pages) ? { pages: detail.pages.slice(0, 512).map(page => bounded(page, 80)).filter(Boolean) } : {}),
        ...(positive(detail.pageCount) !== undefined ? { pageCount: positive(detail.pageCount) } : {}),
        ...(positive(detail.hitCount) !== undefined ? { hitCount: positive(detail.hitCount) } : {}),
        ...(positive(detail.evidenceCount) !== undefined ? { evidenceCount: positive(detail.evidenceCount) } : {}),
        ...(bounded(detail.errorCode, 80) ? { errorCode: bounded(detail.errorCode, 80) } : {}),
      }
    }
    parts.push(part)
  }
  return parts.length ? parts : undefined
}
