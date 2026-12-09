// @vitest-environment jsdom
/** 合成数千条消息与迟到查询，验证滚动窗口、搜索定位以及流式刷新。 */
import { beforeEach, expect, it, vi } from 'vitest'
import type { LocalChatMessage, LocalChatSession } from '@/chat/local-chat-store'
import { ChatTranscriptWindow, QuickChatHistory } from './chat-history-view'

vi.mock('./chat-message-ui', () => ({
  renderMessage: (_elements: unknown, _host: unknown, message: LocalChatMessage, old?: HTMLElement) => {
    const node = old ?? document.createElement('article')
    node.dataset.messageId = message.id; node.textContent = message.text
    if (message.id === 'large') {
      node.append(...Array.from({ length: 100 }, () => document.createElement('span')))
      node.getBoundingClientRect = () => ({ height: 320 }) as DOMRect
    }
    return node
  },
}))
beforeEach(() => { document.body.replaceChildren() })

it('uses bounded pages for a long transcript, keeps the overlap node and opens an exact search hit', async () => {
  const rows: LocalChatMessage[] = Array.from({ length: 2000 }, (_, index) => ({ id: String(index), text: `line ${index}`, role: 'user', status: 'complete', createdAt: '2026-01-01' }))
  const messages = vi.fn(async (_id: string, query: { before?: string; after?: string; around?: string }) => {
    const start = query.before ? Number(query.before) - 50 : query.after ? Number(query.after) + 1 : Number(query.around) - 25
    const items = rows.slice(start, start + 50)
    return { items, before: start > 0 ? items[0].id : null, after: start + 50 < rows.length ? items.at(-1)!.id : null }
  })
  const session: LocalChatSession = { id: 'a', title: 'a', createdAt: '', updatedAt: '', sources: [], messages: rows.slice(-50) }
  const messageList = document.createElement('div')
  document.body.append(messageList)
  const pager = new ChatTranscriptWindow({ messages } as never, {}, { messageList, chatLatest: document.createElement('button'), chatStatus: document.createElement('span') }, () => { pager.render(session) }, error => { throw error })
  pager.render(session)
  const count = () => messageList.querySelectorAll('[data-message-id]').length
  expect(count()).toBe(50)
  const last = messageList.querySelector('[data-message-id="1999"]')
  async function earlier() { messageList.querySelector<HTMLButtonElement>('[data-chat-page="earlier"]')!.click(); await Promise.resolve() }
  await earlier()
  expect(count()).toBe(100)
  expect(messageList.querySelector('[data-message-id="1999"]')).toBe(last)
  await earlier(); await earlier()
  expect(count()).toBe(150)
  expect(pager.awayFromLatest).toBe(true)
  expect(messageList.querySelector('[data-message-id="1999"]')).toBeNull()
  const scroll = vi.fn()
  const original = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = scroll
  try {
    await pager.reveal('a', '719')
    expect(count()).toBe(50)
    expect((document.activeElement as HTMLElement).dataset.messageId).toBe('719')
    expect(scroll).toHaveBeenCalledOnce()
    session.messages = session.messages.map(row => row.id === '1999' ? { ...row, text: 'new text' } : row)
    pager.render(session)
    expect(messageList.querySelector('[data-message-id="1999"]')).toBeNull()
    pager.reset('a'); pager.render(session)
    expect(messageList.querySelector('[data-message-id="1999"]')?.textContent).toBe('new text')
    pager.render({ ...session, id: 'empty', messages: [] })
    expect(messageList.querySelector('[data-chat-page]')).toBeNull()
    expect(count()).toBe(0)
  } finally { HTMLElement.prototype.scrollIntoView = original }
})

it('limits quick title searches, ignores superseded results and reuses the same page for text updates', async () => {
  const pending: Array<(page: unknown) => void> = []
  const list = vi.fn(() => new Promise(resolve => pending.push(resolve)))
  const store = { listRevision: 0, list }
  const refresh = vi.fn()
  const quick = new QuickChatHistory(store as never, refresh, error => { throw error })
  quick.read('x'); quick.read('xy'); quick.read('xy')
  expect(list).toHaveBeenCalledTimes(2)
  expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'active', query: 'xy', titleOnly: true, limit: 20 }))
  pending[1]({ items: [{ id: 'correct' }], nextCursor: 'next' }); pending[0]({ items: [{ id: 'stale' }] })
  await Promise.resolve()
  expect(quick.read('xy')).toEqual([{ id: 'correct' }])
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(quick.hasMore).toBe(true)
  store.listRevision++; quick.read('xy'); expect(list).toHaveBeenCalledTimes(3)
  quick.close()
})

it('releases heavy offscreen descendants with measured height and restores on visibility or keyboard focus', () => {
  let notify!: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void
  const observe = vi.fn()
  const unobserve = vi.fn()
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback }
    observe = observe; unobserve = unobserve; disconnect = disconnect
  })
  try {
    const row: LocalChatMessage = { id: 'large', text: 'x'.repeat(160), role: 'assistant', status: 'complete', createdAt: '' }
    const session: LocalChatSession = { id: 'test', title: 'test', createdAt: '', updatedAt: '', sources: [], messages: [row] }
    const messageList = document.createElement('div')
    document.body.append(messageList)
    const pager = new ChatTranscriptWindow({} as never, {}, { messageList, chatLatest: document.createElement('button'), chatStatus: document.createElement('span') }, () => undefined, error => { throw error })
    pager.render(session)
    const node = messageList.firstElementChild as HTMLElement
    expect(observe).toHaveBeenCalledWith(node)
    const control = document.createElement('button')
    node.append(control)
    control.focus()
    notify([{ target: node, isIntersecting: false }])
    expect(node.contains(control)).toBe(true)
    control.blur()
    notify([{ target: node, isIntersecting: false }])
    expect(node.childNodes.length).toBe(0)
    expect(node.style.minHeight).toBe('320px')
    pager.render(session)
    expect(messageList.firstElementChild).toBe(node)
    notify([{ target: node, isIntersecting: true }])
    const restored = messageList.firstElementChild as HTMLElement
    expect(restored).toBe(node)
    expect(restored.textContent).toBe(row.text)
    notify([{ target: restored, isIntersecting: false }])
    restored.focus()
    expect(document.activeElement).toBe(messageList.firstElementChild)
    expect(document.activeElement?.textContent).toBe(row.text)
    pager.reset('')
    expect(disconnect).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})
