/** Manager 与 Reader 共用的有序消息时间轴；过程可核对，正文始终优先。 */
import type { ChatEvidence } from '@/chat/evidence'
import type { LocalChatMessage } from '@/chat/chat-history-model'
import {
  groupTimelineSegments,
  type ChatProcessSegment,
  type ChatReasoningPart,
  type ChatTimelineSegment,
  type ChatToolPart,
} from '@/chat/chat-timeline'
import { updateChatMarkdown } from '@/chat/markdown'
import { uiText } from './ui-preferences'
import { createActionIcon } from './ui/controls'
import { createChevron } from './ui/chevron'

const manualExpansion = new WeakMap<HTMLElement, Map<string, boolean>>()
const renderedText = new WeakMap<HTMLElement, { text: string; evidence: string; preceding: string; added: string[] }>()
const panelIds = new WeakMap<HTMLElement, Map<string, string>>()
const reasoningStarted = new WeakMap<HTMLElement, Map<string, number>>()
const timelineSequence = new WeakMap<HTMLElement, number>()
const timelineBodyIds = new WeakMap<HTMLElement, number>()
let nextTimelineBodyId = 0

function create<K extends keyof HTMLElementTagNameMap>(document: Document, tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function expansion(body: HTMLElement) {
  let states = manualExpansion.get(body)
  if (!states) {
    states = new Map()
    manualExpansion.set(body, states)
  }
  return states
}

function panelId(body: HTMLElement, key: string) {
  let ids = panelIds.get(body)
  if (!ids) {
    ids = new Map()
    panelIds.set(body, ids)
  }
  let id = ids.get(key)
  if (!id) {
    const index = (timelineSequence.get(body) ?? 0) + 1
    timelineSequence.set(body, index)
    const bodyId = timelineBodyIds.get(body) ?? ++nextTimelineBodyId
    timelineBodyIds.set(body, bodyId)
    id = `jdx-timeline-${bodyId}-${index}-${key.replace(/[^a-zA-Z0-9_-]/gu, '-').slice(0, 80)}`
    ids.set(key, id)
  }
  return id
}

function seconds(milliseconds: number) {
  return Math.max(0, Math.round(milliseconds / 1000))
}

function reasoningDuration(body: HTMLElement, part: ChatReasoningPart) {
  if (part.status !== 'streaming') return part.durationMs ?? 0
  let starts = reasoningStarted.get(body)
  if (!starts) {
    starts = new Map()
    reasoningStarted.set(body, starts)
  }
  const start = starts.get(part.id) ?? Date.now()
  starts.set(part.id, start)
  return Date.now() - start
}

function reasoningLabel(body: HTMLElement, part: ChatReasoningPart) {
  const duration = seconds(reasoningDuration(body, part))
  if (part.status === 'streaming') return uiText('chat-timeline-ui.thinking-s', { duration })
  if (part.status === 'interrupted') return uiText('chat-timeline-ui.thinking-interrupted-s', { duration })
  return uiText('chat-timeline-ui.thought-for-s', { duration })
}

function processSummary(body: HTMLElement, segment: ChatProcessSegment, streaming: boolean) {
  const reasoningMs = segment.reasoningMs + segment.parts.reduce((total, part) =>
    total + (part.type === 'reasoning' && part.status === 'streaming' ? reasoningDuration(body, part) : 0), 0)
  const hasReasoning = segment.parts.some(part => part.type === 'reasoning')
  const tools = segment.toolCount
  if (streaming && segment.running) {
    return tools
      ? uiText(tools === 1 ? 'chat-timeline-ui.running-literature-step' : 'chat-timeline-ui.running-literature-steps', { tools })
      : uiText('chat-timeline-ui.thinking')
  }
  if (hasReasoning && tools) {
    return uiText(tools === 1 ? 'chat-timeline-ui.thought-for-s-literature-step' : 'chat-timeline-ui.thought-for-s-literature-steps', { seconds: seconds(reasoningMs), tools })
  }
  if (hasReasoning) return uiText('chat-timeline-ui.thought-for-s-2', { value: seconds(reasoningMs) })
  return uiText(tools === 1 ? 'chat-timeline-ui.literature-step' : 'chat-timeline-ui.literature-steps', { tools })
}

function setExpanded(button: HTMLButtonElement, panel: HTMLElement, expanded: boolean) {
  button.setAttribute('aria-expanded', String(expanded))
  panel.hidden = !expanded
}

function setToggleLabel(button: HTMLButtonElement, expanded: boolean, reasoning = false) {
  button.setAttribute('aria-label', reasoning
    ? uiText('chat-timeline-ui.reasoning', { value: expanded ? uiText('chat-timeline-ui.collapse') : uiText('chat-timeline-ui.expand') })
    : uiText('chat-timeline-ui.literature-step-details', { value: expanded ? uiText('chat-timeline-ui.collapse') : uiText('chat-timeline-ui.expand') }))
}

function renderTextSegment(body: HTMLElement, segment: ChatTimelineSegment, evidence: ChatEvidence | undefined, evidenceKey: string, numbers: Map<string, number>) {
  if (segment.type !== 'text') throw new Error('Expected a text timeline segment')
  const part = segment.parts[0]!
  const document = body.ownerDocument
  let node = Array.from(body.children).find(child => (child as HTMLElement).dataset.timelineGroupId === segment.groupId) as HTMLElement | undefined
  if (!node) {
    node = create(document, 'div', 'jdx-chat-text-part jdx-markdown')
    node.dataset.timelineGroupId = segment.groupId
    node.dataset.partId = part.id
  }
  const previous = renderedText.get(node)
  // Number citations once across the whole timeline, not once per text block.
  const preceding = [...numbers.keys()].join(',')
  if (!previous || previous.text !== part.text || previous.evidence !== evidenceKey || previous.preceding !== preceding) {
    const count = numbers.size
    updateChatMarkdown(node, part.text, undefined, evidence, numbers)
    renderedText.set(node, { text: part.text, evidence: evidenceKey, preceding, added: [...numbers.keys()].slice(count) })
  } else {
    for (const id of previous.added) numbers.set(id, numbers.size + 1)
  }
  return node
}

function reasoningDefaultExpanded(segment: ChatProcessSegment, part: ChatReasoningPart, streaming: boolean, followedByText: boolean) {
  if (!streaming || part.status !== 'streaming') return false
  if (followedByText) return false
  const index = segment.parts.indexOf(part)
  return !segment.parts.slice(index + 1).some(candidate => candidate.type === 'tool' || candidate.type === 'reasoning')
}

function createReasoning(body: HTMLElement, part: ChatReasoningPart) {
  const document = body.ownerDocument
  const item = create(document, 'li', 'jdx-timeline-step jdx-timeline-reasoning')
  item.dataset.partId = part.id
  const marker = create(document, 'span', 'jdx-timeline-marker')
  marker.setAttribute('aria-hidden', 'true')
  marker.append(createActionIcon(document, 'thinking'))
  const main = create(document, 'div', 'jdx-timeline-step-main')
  const toggle = create(document, 'button', 'jdx-timeline-reasoning-toggle') as HTMLButtonElement
  toggle.type = 'button'
  toggle.setAttribute('aria-controls', panelId(body, part.id))
  const label = create(document, 'span', 'jdx-timeline-step-label')
  const content = create(document, 'div', 'jdx-timeline-reasoning-content jdx-markdown')
  content.id = panelId(body, part.id)
  toggle.append(label, createChevron(document, 'jdx-timeline-chevron', 'right', 14))
  main.append(toggle, content)
  item.append(marker, main)
  return item
}

function updateReasoning(body: HTMLElement, item: HTMLElement, segment: ChatProcessSegment, part: ChatReasoningPart, streaming: boolean, followedByText: boolean) {
  item.dataset.state = part.status
  const toggle = item.querySelector<HTMLButtonElement>('.jdx-timeline-reasoning-toggle')!
  const label = item.querySelector<HTMLElement>('.jdx-timeline-step-label')!
  const content = item.querySelector<HTMLElement>('.jdx-timeline-reasoning-content')!
  label.textContent = reasoningLabel(body, part)
  if (part.text) updateChatMarkdown(content, part.text)
  const expanded = expansion(body).get(part.id) ?? reasoningDefaultExpanded(segment, part, streaming, followedByText)
  setExpanded(toggle, content, expanded)
  setToggleLabel(toggle, expanded, true)
  if (toggle.dataset.bound !== 'true') {
    toggle.dataset.bound = 'true'
    toggle.addEventListener('click', () => {
      const next = toggle.getAttribute('aria-expanded') !== 'true'
      expansion(body).set(part.id, next)
      setExpanded(toggle, content, next)
      setToggleLabel(toggle, next, true)
    })
  }
}

function toolDetail(part: ChatToolPart) {
  const rows: Array<[string, string]> = []
  if (part.detail?.query) rows.push([uiText('chat-timeline-ui.query'), part.detail.query])
  if (part.detail?.pages?.length) rows.push([uiText('chat-timeline-ui.pages'), part.detail.pages.join(', ')])
  if (part.detail?.hitCount !== undefined) rows.push([uiText('chat-timeline-ui.hits'), String(part.detail.hitCount)])
  if (part.detail?.evidenceCount !== undefined) rows.push([uiText('chat-timeline-ui.evidence'), String(part.detail.evidenceCount)])
  if (part.detail?.pageCount !== undefined) rows.push([uiText('chat-timeline-ui.pages-total'), String(part.detail.pageCount)])
  if (part.detail?.errorCode) rows.push([uiText('chat-timeline-ui.error-code'), part.detail.errorCode])
  return rows
}

function createTool(body: HTMLElement, part: ChatToolPart) {
  const document = body.ownerDocument
  const item = create(document, 'li', 'jdx-timeline-step jdx-timeline-tool')
  item.dataset.partId = part.id
  const marker = create(document, 'span', 'jdx-timeline-marker')
  marker.setAttribute('aria-hidden', 'true')
  const main = create(document, 'div', 'jdx-timeline-step-main')
  const heading = create(document, 'button', 'jdx-timeline-tool-toggle') as HTMLButtonElement
  heading.type = 'button'
  const label = create(document, 'span', 'jdx-timeline-step-label')
  heading.append(label)
  main.append(heading)
  item.append(marker, main)
  return item
}

function updateTool(body: HTMLElement, item: HTMLElement, part: ChatToolPart) {
  const document = body.ownerDocument
  item.dataset.state = part.status
  item.dataset.tool = part.toolName
  const marker = item.querySelector<HTMLElement>('.jdx-timeline-marker')!
  const main = item.querySelector<HTMLElement>('.jdx-timeline-step-main')!
  const heading = item.querySelector<HTMLButtonElement>('.jdx-timeline-tool-toggle')!
  heading.querySelector('.jdx-timeline-step-label')!.textContent = part.label
  if (marker.dataset.tool !== part.toolName) {
    marker.replaceChildren(createActionIcon(document, part.toolName === 'search_source' ? 'search' : 'read'))
    marker.dataset.tool = part.toolName
  }
  const rows = toolDetail(part)
  let detail = item.querySelector<HTMLElement>('.jdx-timeline-detail')
  const expanded = expansion(body).get(part.id) ?? false
  if (rows.length) {
    if (!detail) {
      detail = create(document, 'dl', 'jdx-timeline-detail')
      detail.id = panelId(body, part.id)
      main.append(detail)
    }
    const key = JSON.stringify(rows)
    if (detail.dataset.rows !== key) {
      detail.replaceChildren(...rows.flatMap(([term, value]) => [create(document, 'dt', '', term), create(document, 'dd', '', value)]))
      detail.dataset.rows = key
    }
    heading.disabled = false
    heading.setAttribute('aria-controls', detail.id)
    if (!heading.querySelector('svg.jdx-timeline-chevron')) heading.append(createChevron(document, 'jdx-timeline-chevron', 'right', 14))
    setExpanded(heading, detail, expanded)
    setToggleLabel(heading, expanded)
  } else {
    detail?.remove()
    heading.removeAttribute('aria-controls')
    heading.querySelector('svg.jdx-timeline-chevron')?.remove()
    heading.disabled = true
    heading.removeAttribute('aria-expanded')
    heading.removeAttribute('aria-label')
  }
  if (heading.dataset.bound !== 'true') {
    heading.dataset.bound = 'true'
    heading.addEventListener('click', () => {
      const current = item.querySelector<HTMLElement>('.jdx-timeline-detail')
      if (!current?.isConnected || heading.disabled) return
      const next = heading.getAttribute('aria-expanded') !== 'true'
      expansion(body).set(part.id, next)
      setExpanded(heading, current, next)
      setToggleLabel(heading, next)
    })
  }
  let summary = item.querySelector<HTMLElement>('.jdx-timeline-step-summary')
  if (part.summary) {
    if (!summary) {
      summary = create(document, 'span', 'jdx-timeline-step-summary')
      main.insertBefore(summary, detail ?? null)
    }
    summary.textContent = part.summary
  } else summary?.remove()
  let duration = item.querySelector<HTMLElement>('.jdx-timeline-step-duration')
  if (part.durationMs) {
    if (!duration) {
      duration = create(document, 'span', 'jdx-timeline-step-duration')
      duration.setAttribute('aria-hidden', 'true')
      main.append(duration)
    }
    duration.textContent = uiText('chat-timeline-ui.s', { value: seconds(part.durationMs) })
  } else duration?.remove()
}

function createProcess(body: HTMLElement, segment: ChatProcessSegment) {
  const document = body.ownerDocument
  const group = create(document, 'section', 'jdx-timeline-group')
  group.dataset.timelineGroupId = segment.groupId
  const summary = create(document, 'button', 'jdx-timeline-summary') as HTMLButtonElement
  summary.type = 'button'
  summary.setAttribute('aria-controls', panelId(body, segment.groupId))
  const icon = create(document, 'span', 'jdx-timeline-summary-icon')
  icon.setAttribute('aria-hidden', 'true')
  const label = create(document, 'span', 'jdx-timeline-summary-label')
  summary.append(icon, label, createChevron(document, 'jdx-timeline-chevron', 'right', 14))
  const steps = create(document, 'div', 'jdx-timeline-steps')
  steps.id = panelId(body, segment.groupId)
  const rail = create(document, 'div', 'jdx-timeline-rail')
  rail.setAttribute('aria-hidden', 'true')
  const list = create(document, 'ol', 'jdx-timeline-step-list')
  steps.append(rail, list)
  group.append(summary, steps)
  summary.addEventListener('click', () => {
    const next = summary.getAttribute('aria-expanded') !== 'true'
    expansion(body).set(segment.groupId, next)
    setExpanded(summary, steps, next)
  })
  return group
}

function updateProcess(body: HTMLElement, group: HTMLElement, segment: ChatProcessSegment, streaming: boolean, followedByText: boolean) {
  group.dataset.running = String(segment.running)
  group.dataset.hasError = String(segment.errorCount > 0)
  const summary = group.querySelector<HTMLButtonElement>('.jdx-timeline-summary')!
  const steps = group.querySelector<HTMLElement>('.jdx-timeline-steps')!
  const list = group.querySelector<HTMLOListElement>('.jdx-timeline-step-list')!
  summary.querySelector('.jdx-timeline-summary-label')!.textContent = processSummary(body, segment, streaming)
  const iconName = segment.errorCount && !segment.running ? 'close' : 'activity'
  const icon = summary.querySelector<HTMLElement>('.jdx-timeline-summary-icon')!
  if (icon.dataset.icon !== iconName) {
    icon.replaceChildren(createActionIcon(body.ownerDocument, iconName))
    icon.dataset.icon = iconName
  }
  const expanded = expansion(body).get(segment.groupId) ?? streaming
  setExpanded(summary, steps, expanded)
  const existing = new Map(Array.from(list.children).map(node => [(node as HTMLElement).dataset.partId!, node as HTMLElement]))
  const keep = new Set(segment.partIds)
  for (const [id, node] of existing) if (!keep.has(id)) node.remove()
  segment.parts.forEach((part, index) => {
    let node = existing.get(part.id)
    if (!node || node.tagName.toLowerCase() !== 'li') {
      node = part.type === 'reasoning' ? createReasoning(body, part) : createTool(body, part)
    }
    if (part.type === 'reasoning') updateReasoning(body, node, segment, part, streaming, followedByText)
    else updateTool(body, node, part)
    const current = list.children[index]
    if (current !== node) list.insertBefore(node, current ?? null)
  })
}

/** 按稳定 group/part ID 协调节点；流式更新不重建过程段或正文容器。 */
export function renderMessageTimeline(body: HTMLElement, message: LocalChatMessage, evidence?: ChatEvidence) {
  const segments = groupTimelineSegments(message.parts)
  const streaming = message.status === 'streaming'
  const existing = new Map(Array.from(body.children).flatMap(node => {
    const groupId = (node as HTMLElement).dataset.timelineGroupId
    return groupId ? [[groupId, node as HTMLElement] as const] : []
  }))
  const keep = new Set(segments.map(segment => segment.groupId))
  for (const [groupId, node] of existing) if (!keep.has(groupId)) node.remove()
  let previous: HTMLElement | undefined
  const evidenceKey = JSON.stringify(evidence)
  const numbers = new Map<string, number>()
  for (const [index, segment] of segments.entries()) {
    const previousNode = existing.get(segment.groupId)
    const node = segment.type === 'text'
      ? renderTextSegment(body, segment, evidence, evidenceKey, numbers)
      : previousNode?.classList.contains('jdx-timeline-group')
        ? previousNode
        : createProcess(body, segment)
    if (segment.type === 'process') updateProcess(body, node, segment, streaming, segments[index + 1]?.type === 'text')
    if (node.parentNode !== body) body.append(node)
    else if (previous && previous.nextSibling !== node) body.insertBefore(node, previous.nextSibling)
    previous = node
  }
  body.dataset.timeline = 'true'
}

/** 复制纯文本只读取可见正文，不混入思考、工具标签或错误日志。 */
export function extractVisiblePlainText(wrapper: HTMLElement) {
  return Array.from(wrapper.querySelectorAll<HTMLElement>('.jdx-chat-text-part'))
    .map(node => node.textContent?.trim() ?? '')
    .filter(Boolean)
    .join('\n\n')
}
