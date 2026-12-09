// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { LocalChatMessage } from '@/chat/local-chat-store'
import type { ChatMessagePart } from '@/chat/chat-timeline'
import type { ChatEvidence } from '@/chat/evidence'
import { renderMessage } from './chat-message-ui'
import { extractVisiblePlainText } from './chat-timeline-ui'

function fixture() {
  const messageList = document.createElement('div')
  document.body.append(messageList)
  const elements = { messageList, chatStatus: document.createElement('span'), chatLatest: document.createElement('button') }
  const host = { getMainWindow: () => window } as never
  const message: LocalChatMessage = { id: 'm', role: 'assistant', text: '', status: 'streaming', createdAt: '2026-12-09T00:00:00Z' }
  const update = (change: Partial<LocalChatMessage>, existing: HTMLElement) => renderMessage(elements, host, { ...message, ...change }, existing)
  const wrapper = renderMessage(elements, host, message)
  messageList.append(wrapper)
  return { elements, wrapper, update, message }
}

const reasoning: ChatMessagePart = { type: 'reasoning', id: 'reason', text: 'Private reasoning.', status: 'complete', durationMs: 4_000 }
const transition: ChatMessagePart = { type: 'text', id: 'transition', text: 'I will check the paper.', stepIndex: 0 }
const tool: ChatMessagePart = {
  type: 'tool', id: 'read', toolName: 'read_source', status: 'complete', label: '已读取《Synthetic paper》第 12 页',
  summary: '4 段证据', detail: { query: 'method', pages: ['12'], evidenceCount: 4 }, durationMs: 800,
}
const answer: ChatMessagePart = { type: 'text', id: 'answer', text: 'The final **answer** [[evidence:s1b1]].', stepIndex: 1 }
const evidence: ChatEvidence = { entries: [{
  id: 's1b1', sourceNumber: 1, source: { itemID: 2, libraryID: 1, itemKey: 'SYNTH01', title: 'Synthetic paper' },
  pageIndex: 11, pageLabel: '12', quote: 'Synthetic page evidence.', rects: [[1, 2, 3, 4]],
}] }

describe('chat timeline UI', () => {
  it('streams process details, preserves manual expansion and always keeps both visible texts', () => {
    const f = fixture()
    f.update({ parts: [reasoning] }, f.wrapper)
    const body = f.wrapper.querySelector<HTMLElement>('.jdx-chat-message-body')!
    const group = body.querySelector<HTMLElement>('.jdx-timeline-group')!
    const summary = group.querySelector<HTMLButtonElement>('.jdx-timeline-summary')!
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    expect(group.querySelector('.jdx-timeline-reasoning .jdx-timeline-marker svg')).not.toBeNull()
    summary.click()
    expect(summary.getAttribute('aria-expanded')).toBe('false')

    f.update({ parts: [reasoning, transition, tool, answer], text: 'I will check the paper.\n\nThe final **answer** [[evidence:s1b1]].' }, f.wrapper)
    expect(body.querySelector('.jdx-timeline-group')).toBe(group)
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    const visible = [...body.querySelectorAll<HTMLElement>('.jdx-chat-text-part')]
    expect(visible.map(node => node.textContent?.trim())).toEqual(['I will check the paper.', 'The final answer [[evidence:s1b1]].'])
    expect(visible.every(node => !node.hidden)).toBe(true)
    expect(extractVisiblePlainText(body)).not.toContain('Private reasoning.')

    summary.click()
    const expanded = summary.getAttribute('aria-expanded')
    const controls = summary.getAttribute('aria-controls')
    f.update({ parts: [reasoning, transition, tool, answer], text: 'I will check the paper.\n\nThe final **answer** [[evidence:s1b1]].', status: 'complete' }, f.wrapper)
    expect(summary.getAttribute('aria-expanded')).toBe(expanded)
    expect(summary.getAttribute('aria-controls')).toBe(controls)
    expect(document.getElementById(controls!)).toBe(group.querySelector('.jdx-timeline-steps'))
    f.wrapper.remove()
  })

  it('shows process-only interruption and adds clickable details when a running tool completes', () => {
    const f = fixture()
    const running: ChatMessagePart = { type: 'tool', id: 'read', toolName: 'read_source', status: 'running', label: '正在读取《Synthetic paper》第 12 页…' }
    f.update({ parts: [running], status: 'failed', interrupted: true }, f.wrapper)
    const body = f.wrapper.querySelector<HTMLElement>('.jdx-chat-message-body')!
    const heading = body.querySelector<HTMLButtonElement>('.jdx-timeline-tool-toggle')!
    expect(body.hidden).toBe(false)
    expect(heading.disabled).toBe(true)
    expect(body.querySelector('.jdx-timeline-detail')).toBeNull()

    const retained: ChatMessagePart = { type: 'text', id: 'retained', text: 'Keep this visible.' }
    f.update({ parts: [running, retained], text: 'Keep this visible.' }, f.wrapper)
    const text = body.querySelector<HTMLElement>('.jdx-chat-text-part')!
    expect(text.textContent?.trim()).toBe('Keep this visible.')
    f.update({ parts: [tool, answer], text: 'Keep this visible.\n\nThe final **answer** [[evidence:s1b1]].', status: 'complete' }, f.wrapper)
    const completed = body.querySelector<HTMLButtonElement>('.jdx-timeline-tool-toggle')!
    const detail = body.querySelector<HTMLElement>('.jdx-timeline-detail')!
    expect(body.querySelector('.jdx-timeline-tool .jdx-timeline-marker svg')).not.toBeNull()
    expect(completed.disabled).toBe(false)
    expect(completed.getAttribute('aria-expanded')).toBe('false')
    expect(detail.textContent).toContain('method')
    completed.click()
    expect(completed.getAttribute('aria-expanded')).toBe('true')
    expect(detail.hidden).toBe(false)
    expect(completed.querySelector('svg.jdx-timeline-chevron')).not.toBeNull()
    f.wrapper.remove()
  })

  it('refreshes live citations and copies only visible answer text', async () => {
    const f = fixture(), writeText = vi.fn(async () => {})
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText } })
    f.update({ parts: [reasoning, transition, answer], text: 'I will check the paper.\n\nThe final **answer** [[evidence:s1b1]].', status: 'complete' }, f.wrapper)
    expect(f.wrapper.querySelector('[data-evidence-id]')).toBeNull()
    f.update({ parts: [reasoning, transition, answer], text: 'I will check the paper.\n\nThe final **answer** [[evidence:s1b1]].', evidence, status: 'complete' }, f.wrapper)
    const citation = f.wrapper.querySelector<HTMLButtonElement>('[data-evidence-id="s1b1"]')!
    expect(citation).not.toBeNull()
    expect(citation.disabled).toBe(false)
    expect(extractVisiblePlainText(f.wrapper)).toBe('I will check the paper.\n\nThe final answer 1.')
    f.wrapper.querySelector<HTMLButtonElement>('[data-copy-message]')!.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('I will check the paper.\n\nThe final **answer** [[evidence:s1b1]].'))
    f.wrapper.querySelector<HTMLButtonElement>('[data-copy-plain]')!.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('I will check the paper.\n\nThe final answer 1.'))
    for (const button of f.wrapper.querySelectorAll<HTMLButtonElement>('.jdx-timeline-summary, .jdx-timeline-reasoning-toggle, .jdx-timeline-tool-toggle:not(:disabled)')) {
      expect(button.type).toBe('button')
      expect(button.hasAttribute('aria-controls')).toBe(true)
      expect(button.querySelector(':scope > svg.jdx-timeline-chevron')).not.toBeNull()
    }
    expect(f.wrapper.querySelector('.jdx-timeline-group')?.textContent).not.toMatch(/[>▸▾›]/)
    f.wrapper.remove()
  })

  it('creates real citation buttons after template sanitization and numbers citations across steps', () => {
    const f = fixture()
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!
    const sanitizer = vi.spyOn(Element.prototype, 'innerHTML', 'set').mockImplementation(function (this: Element, value: string) {
      descriptor.set!.call(this, this.localName === 'template' ? value.replace(/<\/?button(?:\s[^>]*)?>/giu, '') : value)
    })
    try {
      const secondEvidence = { ...evidence.entries[0], id: 's2b1', sourceNumber: 2 }
      const citations = { entries: [...evidence.entries, secondEvidence] }
      const first = { ...transition, text: 'First citation [[evidence:s1b1]]' }
      const second = { ...answer, text: 'Second [[evidence:s2b1]], repeated first [[evidence:s1b1]].' }
      const labels = () => [...f.wrapper.querySelectorAll('button[data-evidence-id]')].map(node => node.textContent)
      f.update({ parts: [first, tool, second], evidence: citations, status: 'complete' }, f.wrapper)
      expect(labels()).toEqual(['1', '2', '1'])
      f.update({ parts: [transition, tool, second], evidence: citations, status: 'complete' }, f.wrapper)
      expect(labels()).toEqual(['1', '2'])
    } finally { sanitizer.mockRestore(); f.wrapper.remove() }
  })

  it('gives timeline panels unique accessibility IDs across messages with common step IDs', () => {
    const a = fixture(), b = fixture()
    try {
      const frames = [a, b].map(f => {
        f.update({ parts: [reasoning, tool], status: 'complete' }, f.wrapper)
        return f.wrapper.querySelector<HTMLButtonElement>('.jdx-timeline-summary')!.getAttribute('aria-controls')!
      })
      expect(frames[0]).not.toBe(frames[1])
      expect(document.getElementById(frames[0])?.closest('.jdx-chat-message')).toBe(a.wrapper)
      expect(document.getElementById(frames[1])?.closest('.jdx-chat-message')).toBe(b.wrapper)
    } finally { a.wrapper.remove(); b.wrapper.remove() }
  })

  it('keeps old messages without parts on the single-Markdown rendering path', () => {
    const f = fixture()
    f.update({ text: 'Legacy **answer**', status: 'complete' }, f.wrapper)
    const body = f.wrapper.querySelector<HTMLElement>('.jdx-chat-message-body')!
    expect(f.wrapper.dataset.timeline).toBe('false')
    expect(body.querySelector('.jdx-chat-text-part')).toBeNull()
    expect(body.querySelector('strong')?.textContent).toBe('answer')
    expect(extractVisiblePlainText(f.wrapper)).toBe('')
    f.wrapper.remove()
  })
})
