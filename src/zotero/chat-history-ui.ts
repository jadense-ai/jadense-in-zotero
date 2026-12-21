/** 管理窗只查询当前页的会话摘要；选中状态跟随会话 ID，正文命中位置交给原视图。 */
import type { ChatHistoryContext, ChatHistoryScope } from './chat-history-window'
import { getUiLocale, uiText } from './ui-preferences'

type Summary = Awaited<ReturnType<ChatHistoryContext['history']['list']>>['items'][number]
type RowAction = 'pin' | 'archive' | 'rename' | 'remove'
const PAGE_SIZE = 50
const icons: Record<RowAction, string> = {
  pin: 'm16 3 5 5-2 1-4 5v3l-2 2-4-4-5 5 5-5-4-4 2-2h3l5-4z',
  archive: 'M3 4h18v5H3z M5 9v11h14V9 M9 13h6',
  rename: 'm4 16 11-11 4 4L8 20l-5 1z M13 7l4 4',
  remove: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
}
const restoreIcon = 'M3 4h18v5H3z M5 9v11h14V9 M12 17v-6m-3 3 3-3 3 3'

export function mountChatHistory(doc: Document, initialContext: ChatHistoryContext) {
  const el = <T extends HTMLElement = HTMLElement>(id: string) => doc.getElementById(id) as T
  const create = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.className = className
    return node
  }
  const root = el('jadense-chat-history'), search = el<HTMLInputElement>('jdx-history-search')
  const list = el('jdx-history-list'), empty = el('jdx-history-empty'), status = el('jdx-history-status')
  const scroll = el('jdx-history-scroll'), panel = el('jdx-history-results')
  const previous = el<HTMLButtonElement>('jdx-history-prev'), next = el<HTMLButtonElement>('jdx-history-next')
  const pageChoice = el<HTMLInputElement>('jdx-history-select-page'), bulk = el('jdx-history-bulk')
  const archive = el<HTMLButtonElement>('jdx-history-bulk-archive'), restore = el<HTMLButtonElement>('jdx-history-bulk-restore')
  const retry = el<HTMLButtonElement>('jdx-history-retry'), editor = el<HTMLDialogElement>('jdx-history-edit')
  const titleInput = el<HTMLInputElement>('jdx-history-title-input'), confirmButton = el<HTMLButtonElement>('jdx-history-confirm')
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-scope]'))
  const selected = new Map<string, boolean>()
  let context = initialContext, scope: ChatHistoryScope = 'all'
  let cursors: (string | null)[] = [null], nextCursor: string | null = null
  let items: Summary[] = [], request: AbortController | undefined, searchTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false, loading = false, mutating = false, revision = -1
  let editing: { id: string; title: string; action: 'remove' | 'rename' } | undefined
  const date = new Intl.DateTimeFormat(getUiLocale(), { year: 'numeric', month: 'short', day: 'numeric' })
  function feedback(message = '', failed = false, retriable = false) {
    status.textContent = message
    status.dataset.kind = failed ? 'error' : 'info'
    retry.hidden = !retriable
  }
  function updateControls() {
    const blocked = loading || mutating
    panel.setAttribute('aria-busy', String(blocked))
    previous.disabled = blocked || cursors.length <= 1
    next.disabled = blocked || !nextCursor
    el('jdx-history-page').textContent = uiText('chat-history-ui.page', { length: cursors.length })
    const count = items.filter(item => selected.has(item.id)).length
    pageChoice.checked = count > 0 && count === items.length
    pageChoice.indeterminate = count > 0 && count < items.length
    pageChoice.disabled = blocked || items.length === 0
    bulk.hidden = selected.size === 0
    el('jdx-history-selected').textContent = uiText('chat-history-ui.selected', { size: selected.size })
    const states = [...selected.values()]
    archive.disabled = blocked || !states.includes(false)
    restore.disabled = blocked || !states.includes(true)
  }
  function updateTabs() {
    for (const tab of tabs) {
      const active = tab.dataset.scope === scope
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
      if (active) panel.setAttribute('aria-labelledby', tab.id)
    }
  }
  function actionButton(action: RowAction, label: string, pathData = icons[action]) {
    const button = create('button')
    button.type = 'button'
    button.dataset.action = action
    button.setAttribute('aria-label', label)
    button.title = label
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) icon.setAttribute(key, value)
    const path = doc.createElementNS(icon.namespaceURI, 'path')
    path.setAttribute('d', pathData)
    icon.append(path)
    button.append(icon)
    return button
  }
  function row(item: Summary) {
    const li = create('li', 'jdx-history-row')
    li.dataset.sessionId = item.id
    const check = create('input')
    check.type = 'checkbox'
    check.checked = selected.has(item.id)
    check.setAttribute('aria-label', uiText('chat-history-ui.select', { title: item.title }))
    const open = create('button', 'jdx-history-open'), title = create('span', 'jdx-history-row-title')
    open.type = 'button'
    open.dataset.action = 'open'
    open.title = title.textContent = item.title
    open.append(title)
    if (item.snippet && search.value.trim()) {
      const snippet = create('span', 'jdx-history-snippet')
      snippet.textContent = item.snippet
      open.append(snippet)
    }
    const meta = create('span', 'jdx-history-meta')
    const updatedAt = new Date(item.updatedAt)
    const labels = [!Number.isNaN(updatedAt.valueOf()) ? date.format(updatedAt) : '',
      uiText(item.messageCount === 1 ? 'chat-history-ui.message' : 'chat-history-ui.messages', { messageCount: item.messageCount }),
      item.archivedAt ? uiText('chat-history-ui.archived') : item.pinnedAt ? uiText('chat-history-ui.pinned') : '']
    for (const label of labels.filter(Boolean)) { const span = create('span'); span.textContent = label; meta.append(span) }
    open.append(meta)
    const actions = create('div', 'jdx-history-actions')
    if (!item.archivedAt) {
      const pin = actionButton('pin', item.pinnedAt ? uiText('chat-history-ui.unpin') : uiText('chat-history-ui.pin'))
      pin.setAttribute('aria-pressed', String(Boolean(item.pinnedAt)))
      actions.append(pin)
    }
    const remove = actionButton('remove', uiText('chat-history-ui.delete-conversation'))
    remove.disabled = item.id === context.generatingSession()
    actions.append(actionButton('archive', item.archivedAt ? uiText('chat-history-ui.restore') : uiText('chat-history-ui.archive'), item.archivedAt ? restoreIcon : icons.archive),
      actionButton('rename', uiText('chat-history-ui.edit-title')), remove)
    li.append(check, open, actions)
    return li
  }
  function renderRows() {
    const focused = doc.activeElement as HTMLElement | null
    const focusID = focused?.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId
    const focusAction = focused?.dataset.action
    list.replaceChildren(...items.map(row))
    if (focusID) {
      const same = Array.from(list.children).find(li => (li as HTMLElement).dataset.sessionId === focusID)
      const target = same?.querySelector<HTMLElement>(focusAction ? `[data-action="${focusAction}"]` : 'input')
      ;(target ?? list.querySelector<HTMLElement>('[data-action="open"]') ?? search).focus({ preventScroll: true })
    }
    empty.hidden = items.length > 0
    empty.textContent = search.value.trim() ? uiText('chat-history-ui.no-matching-conversations')
      : scope === 'archived' ? uiText('chat-history-ui.no-archived-conversations')
        : scope === 'pinned' ? uiText('chat-history-ui.no-pinned-conversations') : uiText('chat-history-ui.no-conversations-yet')
  }
  async function refresh(resetScroll = false) {
    request?.abort()
    const current = new AbortController()
    request = current
    loading = true
    list.setAttribute('aria-busy', 'true')
    updateControls()
    try {
      const history = context.history
      await history.ready()
      if (current.signal.aborted || disposed) return
      const page = await history.list({ scope, query: search.value.trim(), limit: PAGE_SIZE, cursor: cursors.at(-1), signal: current.signal })
      if (current.signal.aborted || disposed) return
      if (!page.items.length && cursors.length > 1) { cursors.pop(); void refresh(true); return }
      items = page.items
      nextCursor = page.nextCursor
      revision = history.listRevision
      for (const item of items) if (selected.has(item.id)) selected.set(item.id, Boolean(item.archivedAt))
      renderRows()
      if (history.error) feedback(history.error, true, true)
      else if (history.warning) feedback(history.warning)
      else if (!retry.hidden) feedback()
      if (resetScroll) scroll.scrollTop = 0
    } catch {
      if (!current.signal.aborted && !disposed) {
        items = []; nextCursor = null; list.replaceChildren(); empty.hidden = true
        feedback(uiText('chat-history-ui.could-not-read-local-conversations-please-retry'), true, true)
      }
    } finally {
      if (!disposed && request === current) { loading = false; list.setAttribute('aria-busy', 'false'); updateControls() }
    }
  }
  function resetResults() {
    selected.clear()
    cursors = [null]
    nextCursor = null
    feedback()
    void refresh(true)
  }
  async function change(operation: () => Promise<unknown>, success: string, clearSelection = false) {
    if (mutating) return
    mutating = true
    updateControls()
    try {
      await operation()
      if (disposed) return
      if (clearSelection) selected.clear()
      feedback(success)
      await refresh()
    } catch {
      if (!disposed) feedback(uiText('chat-history-ui.could-not-save-the-change-please-try'), true)
    } finally {
      if (!disposed) { mutating = false; updateControls() }
    }
  }
  function batch(value: boolean) {
    const ids = [...selected].filter(([, archived]) => archived !== value).map(([id]) => id)
    if (!ids.length || loading) return
    void change(() => context.history.setArchived(ids, value), value
      ? uiText('chat-history-ui.archived-conversations', { length: ids.length })
      : uiText('chat-history-ui.restored-conversations', { length: ids.length }), true)
  }
  function checkGenerating(id: string) {
    if (id !== context.generatingSession()) return false
    feedback(uiText('chat-history-ui.this-conversation-can-be-deleted-when-its'), true)
    return true
  }
  function beginEdit(item: Summary, action: 'remove' | 'rename') {
    if (action === 'remove' && checkGenerating(item.id)) return
    editing = { id: item.id, title: item.title, action }
    const deleting = action === 'remove', note = el('jdx-history-edit-note')
    el('jdx-history-edit-title').textContent = deleting ? uiText('chat-history-ui.delete-local-conversation') : uiText('chat-history-ui.edit-title')
    note.hidden = !deleting
    note.textContent = deleting ? uiText('chat-history-ui.and-its-messages-will-be-permanently-deleted', { title: item.title }) : ''
    titleInput.hidden = deleting
    titleInput.value = item.title
    confirmButton.dataset.danger = String(deleting)
    confirmButton.disabled = false
    confirmButton.textContent = deleting ? uiText('chat-history-ui.delete') : uiText('chat-history-ui.save')
    editor.showModal()
    if (deleting) el('jdx-history-cancel').focus()
    else { titleInput.focus(); titleInput.select() }
  }
  editor.addEventListener('close', () => { editing = undefined })
  el('jdx-history-cancel').onclick = () => editor.close()
  titleInput.oninput = () => { confirmButton.disabled = !titleInput.value.trim() }
  editor.querySelector('form')!.onsubmit = event => {
    event.preventDefault()
    if (!editing || mutating) return
    const { id, action } = editing, title = titleInput.value.trim()
    if (action === 'rename' && !title) return
    editor.close()
    if (action === 'remove') {
      if (!checkGenerating(id)) void change(async () => { await context.history.remove([id]); selected.delete(id) }, uiText('chat-history-ui.conversation-deleted'))
    } else void change(() => context.history.rename(id, title), uiText('chat-history-ui.title-updated'))
  }
  list.addEventListener('click', event => {
    const target = (event.target as Element).closest<HTMLElement>('button, input')
    const sessionID = target?.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId
    const item = items.find(item => item.id === sessionID)
    if (!target || !item || loading || mutating) return
    const action = target.dataset.action
    if (target.localName === 'input') {
      if ((target as HTMLInputElement).checked) selected.set(item.id, Boolean(item.archivedAt))
      else selected.delete(item.id)
      updateControls()
    } else if (action === 'open') {
      const invoking = context
      void Promise.resolve().then(() => invoking.onOpen(item.id, item.matchedMessageId ?? undefined))
        .then(() => { if (!disposed && invoking === context) doc.defaultView?.close() })
        .catch(() => { if (!disposed && invoking === context) feedback(uiText('chat-history-ui.could-not-open-this-conversation-reopen-the'), true) })
    } else if (action === 'rename' || action === 'remove') beginEdit(item, action)
    else if (action === 'pin') void change(() => context.history.setPinned([item.id], !item.pinnedAt), item.pinnedAt ? uiText('chat-history-ui.unpinned') : uiText('chat-history-ui.pinned'))
    else if (action === 'archive') void change(() => context.history.setArchived([item.id], !item.archivedAt), item.archivedAt ? uiText('chat-history-ui.conversation-restored') : uiText('chat-history-ui.conversation-archived'))
  })
  pageChoice.onchange = () => {
    for (const item of items) {
      if (pageChoice.checked) selected.set(item.id, Boolean(item.archivedAt))
      else selected.delete(item.id)
    }
    renderRows(); updateControls()
  }
  archive.onclick = () => batch(true)
  restore.onclick = () => batch(false)
  el('jdx-history-clear').onclick = () => { selected.clear(); renderRows(); updateControls() }
  retry.onclick = () => { void refresh() }
  previous.onclick = () => { if (!loading && cursors.length > 1) { cursors.pop(); void refresh(true) } }
  next.onclick = () => { if (!loading && nextCursor) { cursors.push(nextCursor); void refresh(true) } }
  search.oninput = () => {
    clearTimeout(searchTimer)
    request?.abort()
    selected.clear(); cursors = [null]; nextCursor = null; loading = true; updateControls()
    list.replaceChildren(); empty.hidden = true; feedback(uiText('chat-history-ui.searching'))
    searchTimer = setTimeout(() => { feedback(); void refresh(true) }, 150)
  }
  tabs.forEach((tab, index) => {
    tab.onclick = () => {
      if (tab.dataset.scope === scope) return
      clearTimeout(searchTimer)
      scope = tab.dataset.scope as ChatHistoryScope
      updateTabs(); resetResults()
    }
    tab.onkeydown = event => {
      const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
      if (target < 0) return
      event.preventDefault(); tabs[target].focus(); tabs[target].click()
    }
  })
  function keydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !editor.open) { event.preventDefault(); search.focus(); search.select() }
    if (event.key === 'Escape' && !editor.open && !event.defaultPrevented) { event.preventDefault(); doc.defaultView?.close() }
  }
  doc.addEventListener('keydown', keydown)
  const unsubscribe = context.history.subscribe(() => {
    if (!disposed && !mutating && context.history.listRevision !== revision) void refresh()
  })
  function receive(nextContext: ChatHistoryContext) {
    context = nextContext
    if (editor.open) editor.close()
    scope = nextContext.options.scope === 'active' ? 'all' : nextContext.options.scope ?? 'all'
    search.value = nextContext.options.query ?? ''
    clearTimeout(searchTimer)
    updateTabs(); resetResults(); search.focus()
  }
  receive(initialContext)
  return { receive, dispose() { disposed = true; request?.abort(); clearTimeout(searchTimer); unsubscribe(); doc.removeEventListener('keydown', keydown) } }
}
