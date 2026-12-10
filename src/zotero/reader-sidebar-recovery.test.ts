/** 用最小宿主 DOM 驱动真实侧栏打开链路；只替换业务视图，不替换原生/停靠恢复逻辑。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ZoteroLike } from './runtime'

const mocks = vi.hoisted(() => ({ chat: vi.fn(), jobs: vi.fn(), pageChange: vi.fn<(listener: (page: string) => void) => void>(), bilingual: vi.fn(async () => {}) }))
vi.mock('./reader-chat', () => ({ mountReaderChat: mocks.chat }))
vi.mock('./document-jobs', () => ({ documentJobs: mocks.jobs }))
vi.mock('./document-results', () => ({ resultLabels: () => ({ source: 'Source', translation: 'Translation', selection: 'Selection' }), mountDocumentResults: vi.fn() }))
vi.mock('./translation-reader', () => ({ installTranslationReadingStyles: vi.fn() }))
vi.mock('./research-context', () => ({ collectSourceForItem: async () => null }))
vi.mock('./manager-window', () => ({ openManagerWindow: vi.fn() }))
vi.mock('./ui-preferences', () => ({ observeTheme: () => () => {}, uiText: (_cn: string, en: string) => en }))
vi.mock('./ui/select', () => ({ createJdxSelect: () => ({ setOptions() {}, setValue() {}, close() {}, destroy() {}, onChange: mocks.pageChange }) }))
vi.mock('./pdf-translation-reader', () => ({ openPDFTranslation: mocks.bilingual }))
vi.mock('./chat-message-ui', () => ({ messageAction: (doc: Document) => doc.createElement('button') }))
import { openAnalysisSidebar, openChatSidebar, openTranslationSidebar, removeReaderSidebars, renderNativeReaderSidebar } from './reader-sidebar'
import { mountDocumentResults } from './document-results'
import { openManagerWindow } from './manager-window'

class Node extends EventTarget {
  children: Node[] = []; parentElement: Node | null = null; dataset: Record<string, string> = {}; attributes = new Map<string, string>()
  style = { width: '', minWidth: '', height: '', setProperty: (k: string, v: string) => this.attributes.set(k, v) }
  className = ''; id = ''; textContent = ''; hidden = false; clientWidth = 1000; tabID = ''; pinnedPane = ''; scrollTop = 0
  classList = { add: (...names: string[]) => { this.className += ` ${names.join(' ')}` }, remove: (...names: string[]) => { this.className = this.className.split(' ').filter(n => !names.includes(n)).join(' ') }, contains: (name: string) => this.className.split(' ').includes(name) }
  constructor(readonly ownerDocument: Doc, readonly tagName: string) { super() }
  get isConnected(): boolean { return this === this.ownerDocument.documentElement || Boolean(this.parentElement?.isConnected) }
  append(...nodes: Node[]) { for (const n of nodes) { n.remove(); this.children.push(n); n.parentElement = this } }
  replaceChildren(...nodes: Node[]) { for (const c of [...this.children]) c.remove(); this.append(...nodes) }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(n => n !== this); this.parentElement = null }
  setAttribute(k: string, v: string) { this.attributes.set(k, v) }
  getAttribute(k: string) { return this.attributes.get(k) ?? null }
  removeAttribute(k: string) { this.attributes.delete(k) }
  matches(s: string) { return s.startsWith('.') ? this.classList.contains(s.slice(1)) : s.startsWith('#') ? this.id === s.slice(1) : s === '[data-type="body"]' ? this.dataset.type === 'body' : this.tagName === s }
  closest(s: string): Node | null { return this.matches(s) ? this : this.parentElement?.closest(s) ?? null }
  querySelectorAll(s: string): Node[] { if (s.includes('item-pane-custom-section[')) s = '[data-type="body"]'; return this.children.flatMap(n => [...(n.matches(s) ? [n] : []), ...n.querySelectorAll(s)]) }
  querySelector(s: string) { return this.querySelectorAll(s)[0] ?? null }
  getBoundingClientRect() { return { top: 0, width: this.clientWidth, height: 600 } }
  focus() {} setPointerCapture() {}
}
class Doc extends EventTarget {
  defaultView = Object.assign(new EventTarget(), { innerWidth: 1200, closed: false })
  documentElement = new Node(this, 'html'); head = new Node(this, 'head'); body = new Node(this, 'body')
  constructor() { super(); this.documentElement.append(this.head, this.body) }
  createElement(tag: string) { return new Node(this, tag) }
  createElementNS(_ns: string, tag: string) { return this.createElement(tag) }
  getElementById(id: string) { return this.querySelector(`#${id}`) }
  querySelectorAll(s: string) { return this.documentElement.querySelectorAll(s) }
  querySelector(s: string) { return this.querySelectorAll(s)[0] ?? null }
}
const hosts: ZoteroLike[] = []
function fixture(native = false) {
  const doc = new Doc(), pdf = new Doc(), parent = doc.createElement('div'), browser = doc.createElement('browser')
  doc.body.append(parent); parent.append(browser)
  const detail = Object.assign(doc.createElement('item-details'), { tabID: 'tab-1', render: vi.fn(async () => {}), scrollToPane: vi.fn(async () => {}) })
  detail.classList.add('deck-selected')
  const contextPane = doc.createElement('context-pane'); contextPane.id = 'zotero-context-pane'
  Object.defineProperty(contextPane, 'collapsed', { get: () => contextPane.getAttribute('collapsed') === 'true', set: (v: boolean) => contextPane.setAttribute('collapsed', String(v)) })
  doc.body.append(contextPane); contextPane.append(detail)
  const body = doc.createElement('div'); body.dataset.type = 'body'
  if (native) { const section = doc.createElement('item-pane-custom-section'); section.dataset.pane = 'jadense-in-zotero-sync-panel'; section.append(body); detail.append(section) }
  const reader = { itemID: 1, tabID: 'tab-1', _window: { document: doc }, _iframeWindow: Object.assign(pdf.defaultView, { document: pdf }), _iframe: browser }
  const host = { Reader: { _readers: [reader] }, Prefs: { get: () => undefined, set: vi.fn() } } as unknown as ZoteroLike
  hosts.push(host)
  return { host, doc, pdf, reader, detail, body, parent, contextPane, open: () => openChatSidebar(host, pdf as unknown as Document, 1, reader as never) }
}
beforeEach(() => { vi.useFakeTimers(); mocks.chat.mockReset().mockImplementation(() => ({ refresh() {}, closeMenus() {}, newSession: vi.fn(async () => {}), remove: vi.fn() })); mocks.jobs.mockReset().mockImplementation(() => { throw new Error('synthetic document runtime failure') }) })
afterEach(() => { for (const h of hosts.splice(0)) removeReaderSidebars(h); vi.useRealTimers() })

it('falls back to dock on native render/scroll failures, deduplicates opens, and resizes zero-width docks', async () => {
  const f1 = fixture(); f1.detail.render.mockRejectedValue(new Error('native render'))
  await f1.open()
  expect(f1.parent.querySelector('.jdx-reader-workspace')).not.toBeNull(); expect(mocks.jobs).not.toHaveBeenCalled()

  const f2 = fixture(true); f2.detail.pinnedPane = 'original'; f2.detail.scrollToPane.mockRejectedValue(new Error('scroll'))
  await f2.open()
  expect(f2.detail.pinnedPane).toBe('original'); expect(f2.detail.getAttribute('data-jdx-reading-active')).toBeNull()
  expect(f2.parent.querySelector('.jdx-reader-workspace')).not.toBeNull()

  const f3 = fixture(); let resolve!: () => void
  f3.detail.render.mockImplementation(() => new Promise<void>(r => { resolve = r }))
  const first = f3.open(), second = openTranslationSidebar(f3.host, f3.pdf as unknown as Document, 1, () => {}, f3.reader as never)
  await Promise.resolve(); resolve(); await Promise.all([first, second])
  expect(f3.doc.querySelector('.jdx-reader-workspace')?.dataset.page).toBe('translation')

  const f4 = fixture(); f4.parent.clientWidth = 0; await f4.open()
  expect(f4.host.Prefs?.set).not.toHaveBeenCalled()
  f4.parent.clientWidth = 1000; f4.doc.defaultView.dispatchEvent(new Event('resize'))
  expect(f4.parent.querySelector('.jdx-reader-workspace')!.attributes.get('--jdx-dock-width')).toBe('480px')
})

it('shows recovery on content failure or 10s pending results and recovers cleanly on retry without duplicate nodes', async () => {
  const f1 = fixture(true); mocks.chat.mockImplementationOnce(() => { throw new Error('content fail') })
  await f1.open(); expect(f1.doc.querySelector('.jdx-sidebar-recovery')).not.toBeNull()
  await f1.open(); expect(f1.doc.querySelectorAll('.jdx-reader-workspace')).toHaveLength(1); expect(f1.doc.querySelector('.jdx-sidebar-recovery')).toBeNull()

  const f2 = fixture(); f2.detail.render.mockRejectedValue(new Error('native failed'))
  mocks.chat.mockImplementationOnce(() => { throw new Error('content failed') })
  await f2.open(); expect(f2.pdf.querySelectorAll('.jdx-sidebar-recovery')).toHaveLength(1)
  await f2.open(); expect(f2.pdf.querySelector('.jdx-sidebar-recovery')).toBeNull(); expect(f2.parent.querySelector('.jdx-reader-workspace')).not.toBeNull()

  const f3 = fixture(true); mocks.jobs.mockReturnValue({ ready: new Promise(() => {}), list: () => [] })
  const pending = openTranslationSidebar(f3.host, f3.pdf as unknown as Document, 1, () => {}, f3.reader as never)
  await vi.advanceTimersByTimeAsync(1); expect(f3.doc.querySelector('.jdx-sidebar-loading')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(10001); expect(f3.doc.querySelector('.jdx-sidebar-recovery')).not.toBeNull()
  removeReaderSidebars(f3.host); await pending
})

it('cancels pending opens on shutdown, pagehide, or tab switch and cleans mounted content on shutdown', async () => {
  const f1 = fixture(); let r1!: () => void
  f1.detail.render.mockImplementation(() => new Promise<void>(r => { r1 = r }))
  const o1 = f1.open(); await Promise.resolve(); removeReaderSidebars(f1.host); r1(); await o1
  expect(mocks.chat).not.toHaveBeenCalled()

  const f2 = fixture(); let r2!: () => void
  f2.detail.render.mockImplementation(() => new Promise<void>(r => { r2 = r }))
  const o2 = f2.open(); f2.pdf.defaultView.dispatchEvent(new Event('pagehide')); await o2; r2(); await Promise.resolve()
  expect(mocks.chat).not.toHaveBeenCalled()

  const f3 = fixture(), tabs = { selectedID: f3.reader.tabID }; Object.assign(f3.reader._window, { Zotero_Tabs: tabs })
  let r3!: () => void
  f3.detail.render.mockImplementation(() => new Promise<void>(r => { r3 = r }))
  const o3 = f3.open(); tabs.selectedID = 'other'; r3(); await o3
  expect(mocks.chat).not.toHaveBeenCalled()

  const f4 = fixture(true)
  renderNativeReaderSidebar(f4.body as unknown as HTMLElement, f4.host)
  renderNativeReaderSidebar(f4.body as unknown as HTMLElement, f4.host)
  await f4.open(); expect(mocks.chat).toHaveBeenCalledTimes(1)
  const view = mocks.chat.mock.results[0].value
  removeReaderSidebars(f4.host); expect(view.remove).toHaveBeenCalledTimes(1); expect(f4.doc.querySelector('.jdx-reader-workspace')).toBeNull()
})

it('matches exact native Readers across waits, retries, attachment/tab swaps, detached bodies, and Gecko wrappers', async () => {
  const f1 = fixture(true), rows1 = (f1.host.Reader as unknown as { _readers: unknown[] })._readers
  rows1.length = 0; renderNativeReaderSidebar(f1.body as unknown as HTMLElement, f1.host)
  await vi.advanceTimersByTimeAsync(3000)
  expect(f1.body.querySelectorAll('.jdx-sidebar-recovery')).toHaveLength(1)
  rows1.push(f1.reader)
  ;(f1.body.querySelector('button') as unknown as HTMLButtonElement).onclick?.(new Event('click') as MouseEvent)
  await vi.advanceTimersByTimeAsync(1); expect(f1.body.querySelector('.jdx-reader-workspace')).not.toBeNull()

  f1.reader.itemID = 2; renderNativeReaderSidebar(f1.body as unknown as HTMLElement, f1.host)
  expect(f1.body.querySelector('.jdx-reader-workspace')?.dataset.readerItem).toBe('2')

  const f2 = fixture(), other = fixture(); (f2.host.Reader as unknown as { _readers: unknown[] })._readers = [other.reader]
  const isolated = openChatSidebar(f2.host, f2.pdf as unknown as Document, 1)
  await vi.advanceTimersByTimeAsync(3000); await isolated
  expect(f2.pdf.querySelector('.jdx-sidebar-recovery')).not.toBeNull()

  const f3 = fixture(true), rows3 = (f3.host.Reader as unknown as { _readers: unknown[] })._readers
  rows3.length = 0; renderNativeReaderSidebar(f3.body as unknown as HTMLElement, f3.host)
  f3.detail.tabID = 'tab-2'; f3.reader.tabID = 'tab-2'; f3.reader.itemID = 2
  renderNativeReaderSidebar(f3.body as unknown as HTMLElement, f3.host)
  rows3.push(f3.reader); await vi.advanceTimersByTimeAsync(100)
  expect(f3.body.querySelector('.jdx-reader-workspace')?.dataset.readerItem).toBe('2')

  const f4 = fixture(true); f4.detail.remove()
  renderNativeReaderSidebar(f4.body as unknown as HTMLElement, f4.host); f4.doc.body.append(f4.detail)
  expect(f4.body.querySelector('.jdx-reader-workspace')).not.toBeNull()

  const f5 = fixture(); f5.reader._iframeWindow.document = Object.assign(new Doc(), { isSameNode: (v: unknown) => v === f5.pdf })
  await f5.open(); expect(f5.parent.querySelector('.jdx-reader-workspace')).not.toBeNull()
})

it('respects host context pane collapse/reopen and recovers invisible active native bodies but not background tabs', async () => {
  const f1 = fixture(true); await f1.open()
  f1.contextPane.collapsed = true; f1.doc.defaultView.dispatchEvent(new Event('resize')); await vi.advanceTimersByTimeAsync(1100)
  expect(f1.contextPane.collapsed).toBe(true); expect(f1.detail.getAttribute('data-jdx-reading-active')).toBeNull()
  await f1.open(); expect(f1.contextPane.collapsed).toBe(false)

  const f2 = fixture(true); f2.contextPane.classList.add('stacked'); await f2.open()
  expect(f2.parent.querySelector('.jdx-reader-dock')).not.toBeNull(); expect(f2.contextPane.collapsed).toBe(true)
  f2.contextPane.collapsed = false; f2.doc.defaultView.dispatchEvent(new Event('resize'))
  expect(f2.parent.querySelector('.jdx-reader-dock')).toBeNull()

  const f3 = fixture(true); Object.assign(f3.doc, { visibilityState: 'hidden' })
  f3.doc.defaultView = Object.assign(f3.doc.defaultView, { getComputedStyle: (n: Node) => ({ display: n.closest('[data-type="body"]') ? 'none' : 'flex', visibility: 'visible' }) })
  mocks.chat.mockClear(); await f3.open(); await vi.advanceTimersByTimeAsync(1100)
  expect(f3.parent.querySelector('.jdx-reader-workspace')).not.toBeNull()
  expect(mocks.chat).toHaveBeenCalledTimes(1); expect(mocks.chat.mock.results[0].value.newSession).toHaveBeenCalledTimes(1)

  const f4 = fixture(true); Object.assign(f4.reader._window, { Zotero_Tabs: { selectedID: 'another-tab' } })
  f4.doc.defaultView = Object.assign(f4.doc.defaultView, { getComputedStyle: () => ({ display: 'none' }) })
  await f4.open(); await vi.advanceTimersByTimeAsync(1100)
  expect(f4.parent.querySelector('.jdx-reader-workspace')).toBeNull()
})

it('shares selected analysis version with workbench and scopes bilingual translation to the owning Reader', async () => {
  const f = fixture(true), selectedRecordID = vi.fn(() => 'latest-analysis'), setAnalysisTab = vi.fn()
  mocks.jobs.mockReturnValue({ ready: Promise.resolve(), list: () => [{ source: { itemID: 1, title: 'Synthetic PDF' } }] })
  vi.mocked(mountDocumentResults).mockClear().mockReturnValueOnce({ refresh: vi.fn(), selectedRecordID, setAnalysisTab, setRun: vi.fn(), remove: vi.fn() })
  await openAnalysisSidebar(f.host, f.pdf as unknown as Document, 1, f.reader as never)
  const workbench = f.doc.querySelector('.jdx-reader-header-right')!.children[1] as unknown as HTMLButtonElement
  expect(workbench.hidden).toBe(false)
  workbench.onclick?.(new Event('click') as MouseEvent)
  expect(openManagerWindow).toHaveBeenLastCalledWith(expect.objectContaining({ action: { kind: 'fullTranslate', itemID: 1, taskID: 'latest-analysis', resultMode: 'summary' } }))
  selectedRecordID.mockReturnValue('older-analysis')
  const navigate = mocks.pageChange.mock.lastCall![0]
  for (const page of ['notes', 'references', 'summary']) {
    navigate(page); workbench.onclick?.(new Event('click') as MouseEvent)
    expect(setAnalysisTab).toHaveBeenLastCalledWith(page)
    expect(openManagerWindow).toHaveBeenLastCalledWith(expect.objectContaining({ action: { kind: 'fullTranslate', itemID: 1, taskID: 'older-analysis', resultMode: page } }))
  }
  await f.open(); expect(workbench.hidden).toBe(true)

  const f2 = fixture(true); mocks.bilingual.mockClear()
  vi.mocked(mountDocumentResults).mockReturnValueOnce({ refresh: vi.fn(), selectedRecordID: () => undefined, setAnalysisTab: vi.fn(), setRun: vi.fn(), remove: vi.fn() })
  await openTranslationSidebar(f2.host, f2.pdf as unknown as Document, 1, () => {}, f2.reader as never)
  const open = vi.mocked(mountDocumentResults).mock.lastCall![4]!.onOpenBilingual!
  expect(mocks.bilingual).not.toHaveBeenCalled()
  await open(); expect(mocks.bilingual).toHaveBeenCalledWith(f2.host, f2.reader, 'compare')
  f2.reader.itemID = 2; await expect(open()).rejects.toThrow()
})
