// @vitest-environment jsdom
/** 通过 XHTML 控件核对跨页勾选、筛选、迟到搜索、命中定位与单条破坏性操作。 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mountChatHistory } from './chat-history-ui'
import type { ChatHistoryContext } from './chat-history-window'
import { initializeUiLocale } from './ui-preferences'
import { localizeManagerStaticContent } from './manager-localization'

const markup = readFileSync('content/chat-history.xhtml', 'utf8')
const field = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById('jdx-history-' + id) as T
const rows = () => [...Array.from(document.querySelectorAll<HTMLLIElement>('.jdx-history-row'))]
const check = (index: number) => rows()[index].querySelector<HTMLInputElement>('input')!.click()
const clickRow = (index: number, action: string) => rows()[index].querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click()
const fixture = (i: number) => ({
  id: 'id-' + i, title: 'Paper ' + i, updatedAt: '2026-01-01T12:00:00Z', createdAt: '2026-01-01T12:00:00Z',
  archivedAt: null as string | null, pinnedAt: null as string | null, messageCount: 20, matchedMessageId: null as string | null, snippet: '',
})
function setup(total: number) {
  const sessions = Array.from({ length: total }, (_, i) => fixture(i))
  const listeners = new Set<() => void>()
  const history = {
    async ready() {}, error: null, listRevision: 0,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    list: vi.fn(async (input: { cursor: string | null; limit: number; scope: string; query: string }) => {
      const start = Number(input.cursor ?? 0)
      const filtered = sessions.filter(row => (!input.query || row.title.includes(input.query) || row.snippet.includes(input.query))
        && (input.scope === 'archived' ? !!row.archivedAt : input.scope === 'pinned' ? !!row.pinnedAt : true))
      return { items: filtered.slice(start, start + input.limit), nextCursor: filtered.length > start + input.limit ? String(start + input.limit) : null }
    }),
    setArchived: vi.fn(async (ids: string[], value: boolean) => { for (const row of sessions) if (ids.includes(row.id)) row.archivedAt = value ? '2026-01-02' : null }),
    rename: vi.fn(async () => {}), remove: vi.fn(async () => {}), setPinned: vi.fn(async () => {}),
  }
  const context = { history, options: {}, onOpen: vi.fn(), generatingSession: vi.fn(() => '') }
  const view = mountChatHistory(document, context as unknown as ChatHistoryContext)
  cleanup = view.dispose
  return { sessions, history, context, view, listeners }
}
let cleanup = () => {}
beforeEach(() => {
  const parser = new DOMParser()
  const template = parser.parseFromString(markup, 'application/xhtml+xml')
  expect(template.querySelector('parsererror')).toBeNull()
  document.body.replaceChildren(document.importNode(template.querySelector('main')!, true))
  initializeUiLocale({ locale: 'en-US' })
  localizeManagerStaticContent(document)
  const dialog = field<HTMLDialogElement>('edit')
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')) }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('renders at most 50 rows, keeps explicit selections across pages and archives or restores only their IDs', async () => {
  const { history } = setup(510)
  await vi.waitFor(() => expect(rows()).toHaveLength(50))
  check(0); check(2); field('next').click()
  await vi.waitFor(() => expect(rows()[0].dataset.sessionId).toBe('id-50'))
  check(2)
  expect(field('selected').textContent).toBe('3 selected')
  field('prev').click()
  await vi.waitFor(() => expect(rows()[0].dataset.sessionId).toBe('id-0'))
  expect(rows()[0].querySelector('input')?.checked).toBe(true)
  field('bulk-archive').click()
  await vi.waitFor(() => expect(history.setArchived).toHaveBeenCalledWith(['id-0', 'id-2', 'id-52'], true))
  field('archived').click()
  await vi.waitFor(() => expect(rows()).toHaveLength(3))
  field('select-page').click()
  field('bulk-restore').click()
  await vi.waitFor(() => expect(history.setArchived).toHaveBeenLastCalledWith(['id-0', 'id-2', 'id-52'], false))
  expect(history.remove).not.toHaveBeenCalled()
})

it('resets selection on scope changes, follows keyboard tabs and opens the matching message in the invoking view', async () => {
  const { sessions, context } = setup(2)
  sessions[1].snippet = '命中的正文样例'
  sessions[1].matchedMessageId = 'message-199'
  await vi.waitFor(() => expect(rows()).toHaveLength(2))
  check(0)
  field('all').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
  expect(document.activeElement).toBe(field('archived'))
  expect(field('bulk').hidden).toBe(true)
  field('all').click()
  const search = field<HTMLInputElement>('search')
  search.value = '命中'; search.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
  expect(rows()[0].textContent).toContain('命中的正文样例')
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  clickRow(0, 'open')
  await vi.waitFor(() => expect(close).toHaveBeenCalled())
  expect(context.onOpen).toHaveBeenCalledWith('id-1', 'message-199')
})

it('awaits explicit deletion, rechecks generation at confirm and edits a single title', async () => {
  const { history, context } = setup(1)
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
  clickRow(0, 'remove')
  expect(document.activeElement).toBe(field('cancel'))
  expect(history.remove).not.toHaveBeenCalled()
  field('cancel').click()
  clickRow(0, 'remove')
  context.generatingSession.mockReturnValue('id-0')
  field('confirm').click()
  expect(history.remove).not.toHaveBeenCalled()
  context.generatingSession.mockReturnValue('')
  clickRow(0, 'rename')
  field<HTMLInputElement>('title-input').value = 'Revised paper'
  field('confirm').click()
  await vi.waitFor(() => expect(history.rename).toHaveBeenCalledWith('id-0', 'Revised paper'))
  await vi.waitFor(() => expect(field('results').getAttribute('aria-busy')).toBe('false'))
  clickRow(0, 'remove')
  field('confirm').click()
  await vi.waitFor(() => expect(history.remove).toHaveBeenCalledWith(['id-0']))
})

it('discards an older search result and ignores streaming updates with unchanged list revision', async () => {
  const { history, listeners } = setup(1)
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
  listeners.forEach(fn => fn())
  expect(history.list).toHaveBeenCalledTimes(1)
  let resolveOld!: (page: { items: ReturnType<typeof fixture>[]; nextCursor: string | null }) => void
  history.list.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
  const search = field<HTMLInputElement>('search')
  search.value = 'old'; search.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(history.list).toHaveBeenCalledTimes(2))
  search.value = 'Paper'; search.dispatchEvent(new Event('input'))
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
  resolveOld({ items: [fixture(900)], nextCursor: null })
  await Promise.resolve()
  expect(rows()[0].dataset.sessionId).toBe('id-0')
})
