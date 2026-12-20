/** 工作台、Reader 各自持有列表查询与消息分页窗口，异步结果只投递给发起查询的视图。 */
import type { chatHistory, LocalChatMessage, LocalChatSession, ChatSessionSummary } from '@/chat/local-chat-store'
import { element } from './ui/controls'
import { uiText } from './ui-preferences'
import { renderMessage, type ChatMessageElements } from './chat-message-ui'
import type { ZoteroLike } from './runtime'

type History = ReturnType<typeof chatHistory>
const PAGE_SIZE = 50
const WINDOW_SIZE = 150

/** 按已提交的列表修订号更新；流式文字与布局刷新直接复用摘要。 */
export class QuickChatHistory {
  items: ChatSessionSummary[] = []
  private key = ''
  loading = false
  hasMore = false
  failed = false
  private query = ''
  private request?: AbortController
  constructor(private history: History, private refresh: () => void, private report: (error: unknown) => void) {}
  read(query = '') {
    const key = JSON.stringify([this.history.listRevision, query])
    if (key !== this.key) {
      this.key = key
      if (this.query !== query) { this.items = []; this.hasMore = false }
      this.query = query; this.loading = true; this.failed = false
      this.request?.abort()
      const request = new AbortController()
      this.request = request
      void this.history.list({ scope: 'active', query, titleOnly: true, limit: 20, signal: request.signal }).then(page => {
        if (request.signal.aborted) return
        this.items = page.items; this.hasMore = !!page.nextCursor; this.loading = false
        this.refresh()
      }, error => {
        if (!request.signal.aborted) {
          this.loading = false; this.failed = true
          this.refresh(); this.report(error)
        }
      })
    }
    return this.items
  }
  retry() { this.key = ''; this.refresh() }
  close() { this.request?.abort() }
}

export class ChatTranscriptWindow {
  private id = ''
  private page: LocalChatMessage[] = []
  private before: string | null = null
  private after: string | null = null
  private historical = false
  private exhaustedFirst = ''
  private generation = 0
  private loading = false
  private previous = new WeakMap<HTMLElement, LocalChatMessage>()
  private observer?: IntersectionObserver
  private dormant = new WeakSet<HTMLElement>()
  private heavy = new WeakSet<HTMLElement>()
  private stopViewport?: () => void
  private queueViewport?: () => void

  private ensureViewportCheck() {
    if (this.queueViewport) { this.queueViewport(); return }
    const list = this.elements.messageList, view = list.ownerDocument.defaultView
    if (!view) return
    let frame = 0, timer = 0
    const check = (visibleOnly: boolean) => {
      const viewport = list.getBoundingClientRect()
      if (viewport.height <= 0) return
      const margin = visibleOnly ? 0 : 800
      const top = viewport.top - margin, bottom = viewport.bottom + margin
      const work: Array<{ node: HTMLElement; message: LocalChatMessage; nearby: boolean; height: number }> = []
      for (const node of Array.from(list.children) as HTMLElement[]) {
        const dormant = this.dormant.has(node)
        if (!this.heavy.has(node) || (visibleOnly && !dormant)) continue
        const message = this.previous.get(node)
        if (!message) continue
        const bounds = node.getBoundingClientRect()
        const nearby = bounds.bottom > top && bounds.top < bottom
        if (nearby === dormant) work.push({ node, message, nearby, height: bounds.height })
      }
      for (const entry of work) {
        if (entry.nearby) this.restore(entry.node, entry.message)
        else if (!visibleOnly) this.release(entry.node, entry.message, entry.height)
      }
    }
    const run = () => { frame = timer = 0; check(false) }
    const schedule = () => {
      if (frame || timer) return
      if (list.ownerDocument.hidden || !view.requestAnimationFrame) timer = view.setTimeout(run, 30)
      else frame = view.requestAnimationFrame(run)
    }
    const scroll = () => { check(true); schedule() }
    list.addEventListener('scroll', scroll, { passive: true })
    const resize = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(schedule) : undefined
    resize?.observe(list)
    view.addEventListener('resize', schedule)
    this.stopViewport = () => {
      if (frame) view.cancelAnimationFrame(frame)
      if (timer) view.clearTimeout(timer)
      resize?.disconnect()
      list.removeEventListener('scroll', scroll)
      view.removeEventListener('resize', schedule)
    }
    this.queueViewport = schedule
    schedule()
  }

  private observeHeavy(node: HTMLElement, message: LocalChatMessage) {
    const view = this.elements.messageList.ownerDocument.defaultView
    this.heavy.delete(node)
    this.observer?.unobserve(node)
    if (message.status !== 'complete' || message.role !== 'assistant'
      || message.image || message.file) return
    const descendants = node.ownerDocument.createTreeWalker(node, 1)
    for (let count = 0; count < 96; count += 1) if (!descendants.nextNode()) return
    this.heavy.add(node)
    this.ensureViewportCheck()
    if (!view?.IntersectionObserver) return
    this.observer ??= new view.IntersectionObserver(entries => {
      const list = this.elements.messageList
      for (const entry of entries) {
        const node = entry.target as HTMLElement
        const message = this.previous.get(node)
        if (node.parentElement !== list || !message) continue
        if (entry.isIntersecting && this.dormant.has(node)) this.restore(node, message)
        else if (!entry.isIntersecting && !this.dormant.has(node)) this.release(node, message)
      }
    }, { root: this.elements.messageList, rootMargin: '800px 0px' })
    this.observer.observe(node)
  }

  private release(node: HTMLElement, message: LocalChatMessage, height = node.getBoundingClientRect().height) {
    const document = node.ownerDocument
    if (node.contains(document.activeElement) || node.querySelector('[aria-expanded="true"]')) return
    const selection = document.getSelection()
    if (selection?.rangeCount && selection.getRangeAt(0).intersectsNode(node)) return
    if (height < 240) return
    // Keep a measured scroll slot and a keyboard entry, not a detached DOM tree.
    this.dormant.add(node)
    node.style.minHeight = `${height}px`
    node.replaceChildren()
    node.tabIndex = 0
    node.onfocus = () => { this.restore(node, message) }
  }

  private restore(slot: HTMLElement, message: LocalChatMessage) {
    this.dormant.delete(slot)
    slot.style.removeProperty('min-height')
    slot.onfocus = null
    if (slot.ownerDocument.activeElement === slot) slot.tabIndex = -1
    else slot.removeAttribute('tabindex')
    renderMessage(this.elements, this.host, message, slot)
    this.previous.set(slot, message)
  }

  constructor(private history: History, private host: ZoteroLike, private elements: ChatMessageElements, private refresh: () => void, private report: (error: unknown) => void) {}

  reset(id: string) {
    ++this.generation
    this.observer?.disconnect(); this.observer = undefined
    this.stopViewport?.(); this.stopViewport = this.queueViewport = undefined
    this.previous = new WeakMap()
    this.id = id; this.navigating = false; this.loading = false; this.historical = false; this.page = []
    this.before = this.after = null; this.exhaustedFirst = ''
    this.elements.messageList.dataset.pagedAway = 'false'
  }
  navigating = false
  get awayFromLatest() { return this.after !== null }
  render(session: LocalChatSession) {
    if (this.id !== session.id) this.reset(session.id)
    const tail = session.messages.slice(-PAGE_SIZE)
    if (!this.historical) {
      this.page = tail
      this.before = tail.length === PAGE_SIZE && tail[0].id !== this.exhaustedFirst ? tail[0].id : null
    } else if (!this.after) {
      // 到达最新一页时合并现场的流式更新，保留向上翻阅时的重叠消息。
      const first = tail[0]?.id
      const overlap = this.page.findIndex(row => row.id === first)
      if (overlap >= 0) {
        const joined = [...this.page.slice(0, overlap), ...tail]
        this.page = joined.slice(-WINDOW_SIZE)
        if (joined.length > WINDOW_SIZE) this.before = this.page[0].id
      }
    }
    const list = this.elements.messageList
    list.dataset.pagedAway = String(this.awayFromLatest)
    const nodes = new Map(Array.from(list.children).map(node => [(node as HTMLElement).dataset.messageId, node as HTMLElement] as const))
    let offset = 0
    const place = (node: HTMLElement) => {
      const old = list.children[offset++]
      if (old !== node) list.insertBefore(node, old ?? null)
    }
    const control = (direction: 'before' | 'after') => {
      const key = direction === 'before' ? 'earlier' : 'later'
      const button = list.querySelector<HTMLButtonElement>(`[data-chat-page="${key}"]`) ?? element(list.ownerDocument, 'button', 'jdx-chat-page-button')
      button.type = 'button'; button.dataset.chatPage = key; button.disabled = this.loading
      button.textContent = direction === 'before' ? uiText('加载更早消息', 'Load earlier messages') : uiText('加载后续消息', 'Load later messages')
      button.onclick = () => { void this.move(direction).catch(this.report) }
      place(button)
    }
    if (session.cloudMissing?.length) {
      const notice = list.querySelector<HTMLElement>('[data-cloud-missing]') ?? element(list.ownerDocument, 'p', 'jdx-chat-message-coverage')
      notice.dataset.cloudMissing = 'true'
      notice.textContent = uiText('以下来源暂不可用。请同步 Zotero 文献或重新添加选文。', 'Sync Zotero items or reattach excerpts to use these missing sources. ') + session.cloudMissing.join(', ')
      place(notice)
    }
    if (this.before) control('before')
    let newAnalysis: HTMLElement | undefined
    for (const message of this.page) {
      const previous = nodes.get(message.id)
      const wasAnalysis = previous?.dataset.research === 'true'
      const unchanged = previous && this.previous.get(previous) === message
      const node = unchanged ? previous : renderMessage(this.elements, this.host, message, previous && !this.dormant.has(previous) ? previous : undefined)
      if (previous && node !== previous) this.observer?.unobserve(previous)
      if (!unchanged) this.observeHeavy(node, message)
      this.previous.set(node, message)
      if (!wasAnalysis && node.dataset.research === 'true') newAnalysis = node
      place(node)
    }
    if (this.after) control('after')
    while (list.children.length > offset) {
      const last = list.lastElementChild!
      this.observer?.unobserve(last)
      last.remove()
    }
    return newAnalysis
  }
  private async move(direction: 'before' | 'after') {
    const cursor = this[direction]
    if (!cursor || this.loading) return
    const list = this.elements.messageList, generation = ++this.generation
    this.loading = true; this.navigating = true; this.refresh()
    try {
      const page = await this.history.messages(this.id, { [direction]: cursor, limit: PAGE_SIZE })
      if (generation !== this.generation) return
      const anchor = Array.from(list.querySelectorAll<HTMLElement>('[data-message-id]')).find(node => node.dataset.messageId === cursor)
      const top = anchor?.getBoundingClientRect().top
      this.historical = true
      if (direction === 'before') {
        this.page = [...page.items, ...this.page]
        this.before = page.before
        if (this.page.length > WINDOW_SIZE) {
          this.page = this.page.slice(0, WINDOW_SIZE)
          this.after = this.page[this.page.length - 1].id
        }
        if (!page.items.length) this.exhaustedFirst = cursor
      } else {
        this.page = [...this.page, ...page.items]
        this.after = page.after
        if (this.page.length > WINDOW_SIZE) {
          this.page = this.page.slice(-WINDOW_SIZE)
          this.before = this.page[0].id
        }
      }
      this.loading = false; this.refresh()
      if (anchor?.isConnected && top !== undefined) list.scrollTop += anchor.getBoundingClientRect().top - top
    } finally {
      if (generation === this.generation) {
        if (this.loading) { this.loading = false; this.refresh() }
        this.navigating = false
      }
    }
  }
  async reveal(sessionID: string, messageID: string) {
    this.reset(sessionID)
    const generation = this.generation
    const page = await this.history.messages(sessionID, { around: messageID, limit: PAGE_SIZE })
    if (generation !== this.generation) return
    this.historical = true; this.page = page.items; this.before = page.before; this.after = page.after
    this.navigating = true
    try { this.refresh() } finally { this.navigating = false }
    const target = Array.from(this.elements.messageList.querySelectorAll<HTMLElement>('[data-message-id]')).find(row => row.dataset.messageId === messageID)
    if (target) {
      target.tabIndex = -1
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'center' })
    }
  }
}
