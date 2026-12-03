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
  constructor(private history: History, private host: ZoteroLike, private elements: ChatMessageElements, private refresh: () => void, private report: (error: unknown) => void) {}

  reset(id: string) {
    ++this.generation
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
    if (this.before) control('before')
    let newAnalysis: HTMLElement | undefined
    for (const message of this.page) {
      const previous = nodes.get(message.id)
      const wasAnalysis = previous?.dataset.research === 'true'
      const node = previous && this.previous.get(previous) === message ? previous : renderMessage(this.elements, this.host, message, previous)
      this.previous.set(node, message)
      if (!wasAnalysis && node.dataset.research === 'true') newAnalysis = node
      place(node)
    }
    if (this.after) control('after')
    while (list.children.length > offset) list.lastElementChild?.remove()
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
