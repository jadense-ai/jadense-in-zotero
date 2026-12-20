/* global smokeChatSnapshot, writeSmokeChatMessage, Services */
/** 隔离 profile 的真实 Reader 对话验收；仅点击发行 UI，合成模型请求不访问真实账号。 */
export async function verifyReaderChat({ Zotero, reader, manager, assert, waitFor, screenshot, report }) {
  const main = Zotero.getMainWindow(), doc = main.document, runtime = Zotero.__jadenseChatRuntime
  const state = () => smokeChatSnapshot(Zotero)
  const initialState = (await state())
  if (!initialState.sessions.some(s => s.id === initialState.activeSessionId)) {
    const managerInput = manager.document.getElementById('jadense-chat-input')
    managerInput.value = 'SYNTHETIC_SIDEBAR_QUESTION manager history'
    managerInput.dispatchEvent(new manager.Event('input', { bubbles: true }))
    manager.document.getElementById('jadense-chat-form').requestSubmit()
    await waitFor(async () => {
      const current = await smokeChatSnapshot(Zotero)
      return !runtime.busy && current.sessions.some(s => s.id === current.activeSessionId && s.messages.at(-1)?.status === 'complete')
    }, 'saved Manager conversation')
  }
  const previous = (await state()).activeSessionId
  const initialCount = (await state()).sessions.length
  reader._iframeWindow.document.querySelector('[data-jadense-action="attach"]').click()
  const root = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${reader.itemID}"]`), 'Reader Chat shell')
  const chat = root.querySelector('.jdx-reader-chat')
  await waitFor(() => chat.dataset.chatSession === '' && doc.activeElement === chat.querySelector('textarea'), 'focused Reader draft')
  assert((await state()).sessions.length === initialCount && (await state()).activeSessionId === previous, 'Opening a draft changed saved conversations')
  const pick = async (host, value) => {
    host.querySelector('.jdx-select-trigger').click()
    const owner = host.ownerDocument
    const option = await waitFor(() => [...owner.querySelectorAll('.jdx-select-portal [role="option"]')].find(row => row.textContent.trim() === value), `option ${value}`)
    option.click()
  }
  const input = chat.querySelector('textarea'), sessions = root.querySelector('.jdx-reader-header-center .jdx-select')
  const newChat = root.querySelector('.jdx-reader-header-right button:not([hidden])')
  input.value = 'Sidebar draft'; input.dispatchEvent(new main.Event('input', { bubbles: true }))
  newChat.click()
  assert(input.value === 'Sidebar draft' && doc.activeElement === input, 'New discarded the first draft or lost input focus')
  await pick(sessions, (await state()).sessions.find(s => s.id === previous).title)
  assert(chat.dataset.chatSession === previous && (await state()).sessions.find(s => s.id === previous).sources.length === 0, 'Switching associated the PDF')
  input.value = 'SYNTHETIC_SIDEBAR_QUESTION'; input.dispatchEvent(new main.Event('input', { bubbles: true }))
  chat.querySelector('form').requestSubmit()
  await waitFor(() => runtime.busy, 'shared Chat started')
  newChat.click()
  assert(input.value === 'Sidebar draft', 'Switching lost the first draft')
  const other = chat.querySelector('.jdx-reader-other-generation'), stop = chat.querySelector('[id$="-chat-stop"]')
  assert(!other.hidden && stop.hidden, 'Draft exposes controls for another conversation')
  other.querySelector('button').click()
  assert(chat.dataset.chatSession === previous && !stop.hidden, 'Return did not surface Stop in the owning conversation')
  newChat.click()
  await waitFor(async () => !runtime.busy && (await state()).sessions.find(s => s.id === previous)?.messages.some(m => m.role === 'assistant' && m.status === 'complete'), 'original conversation completion')
  assert((await state()).sessions.find(s => s.id === previous).sources.some(s => s.itemID === reader.itemID), 'Send did not associate current PDF')
  assert(chat.dataset.chatSession === '' && (await state()).sessions.length === initialCount, 'Reply followed the unsent draft')
  await waitFor(() => manager.document.querySelector('.jdx-chat-message[data-role="assistant"]'), 'shared Manager history render')
  // 将命中放在最近 50 条以外，从 Reader 管理窗打开时仍应留在同一 PDF、保留新对话草稿。
  const archiveID = 'synthetic-dialog-search', anchor = 'synthetic-archived-hit', stamp = new Date().toISOString()
  const store = runtime.history, startingTab = main.Zotero_Tabs.selectedID
  store.create({ id: archiveID, title: 'Synthetic archived notes', createdAt: stamp, updatedAt: stamp, pinnedAt: null, archivedAt: null, messages: [], sources: [] }, false)
  for (let i = 0; i < 55; i++) {
    store.append(archiveID, { id: i === 1 ? anchor : 'synthetic-note-' + i, role: 'user', status: 'complete', createdAt: stamp, text: i === 1 ? 'Reader 历史命中特征' : 'Synthetic reading note ' + i })
  }
  await store.flush()
  root.querySelector('.jdx-chat-history-link').click()
  const findHistoryWindow = () => {
    const windows = Services.wm.getEnumerator(null)
    while (windows.hasMoreElements()) {
      const candidate = windows.getNext()
      if (String(candidate.location?.href).startsWith('chrome://jadense-in-zotero/content/chat-history.xhtml')) return candidate
    }
    return null
  }
  const historyWindow = await waitFor(findHistoryWindow, 'Reader conversation manager', 8000)
  const historyDoc = historyWindow.document, query = historyDoc.getElementById('jdx-history-search')
  await waitFor(() => historyWindow.receiveChatHistory && historyDoc.querySelector('#jdx-history-list li'), 'loaded conversation rows in Reader manager', 8000)
  assert(historyDoc.getElementById('jdx-history-all').getAttribute('aria-selected') === 'true', 'Wrong history scope')
  const archiveBtn = historyDoc.querySelector('[data-session-id="synthetic-dialog-search"] [data-action="archive"]')
  archiveBtn.click()
  await waitFor(async () => (await store.load(archiveID))?.archivedAt, 'archive persisted')
  historyDoc.getElementById('jdx-history-archived').click()
  await waitFor(() => historyDoc.querySelectorAll('#jdx-history-list li').length === 1 && historyDoc.getElementById('jdx-history-results').getAttribute('aria-busy') === 'false', 'single archived row in Archived')
  const managerSearch = manager.document.getElementById('jadense-chat-session-search')
  managerSearch.value = 'Synthetic archived notes'
  manager.document.getElementById('jadense-chat-manage').click()
  await waitFor(() => query.value === 'Synthetic archived notes', 'Manager reuses Reader conversation window', 8000)
  managerSearch.value = ''
  root.querySelector('.jdx-chat-history-link').click()
  await waitFor(() => !query.value && findHistoryWindow() === historyWindow, 'Reader reclaims existing conversation window', 8000)
  query.value = '命中特征'; query.dispatchEvent(new historyWindow.Event('input', { bubbles: true }))
  const result = await waitFor(() => historyDoc.querySelector('[data-session-id="synthetic-dialog-search"] [data-action="open"]'), 'archived message full-text hit')
  await screenshot('reader-chat-history-body-match', historyWindow)
  result.click()
  await waitFor(() => historyWindow.closed && chat.dataset.chatSession === archiveID && doc.activeElement?.dataset.messageId === anchor, 'Reader focus on matching older message')
  assert(chat.querySelector('[data-chat-page="later"]') && root.dataset.readerItem === String(reader.itemID) && main.Zotero_Tabs.selectedID === startingTab, 'Opening the result changed the PDF or jumped to the latest message')
  assert((await store.load(archiveID)).sources.length === 0 && (await store.load(archiveID)).archivedAt, 'Viewing an archived match changed its file association or archive status')
  newChat.click()
  assert(input.value === 'Sidebar draft' && chat.dataset.chatSession === '', 'Reading an archived search result discarded the original draft')
  await store.remove([archiveID])
  report.checks.push('reader-native-history-modal-default-all', 'manager-reader-reuse-native-history-window', 'reader-archived-body-hit-exact-older-message', 'reader-history-preserves-pdf-tab-and-draft')
  const pickIndex = async (host, index) => {
    host.querySelector('.jdx-select-trigger').click()
    const owner = host.ownerDocument
    const option = await waitFor(() => owner.querySelectorAll('.jdx-select-portal [role="option"]')[index], `option #${index}`)
    option.click()
  }
  const taskCount = Zotero.__jadenseDocumentJobs.list('translation').length
  await pickIndex(root.querySelector('.jdx-reader-header-left .jdx-select'), 1)
  await waitFor(() => root.dataset.page === 'translation' && root.querySelector('[data-result-mode="translation"] .jdx-result-empty button'), 'saved translations with bilingual PDF action')
  assert(Zotero.__jadenseDocumentJobs.list('translation').length === taskCount, 'Page switch started a translation')
  await pickIndex(root.querySelector('.jdx-reader-header-left .jdx-select'), 0)
  assert(input.value === 'Sidebar draft', 'Page switch lost draft')
  await pick(sessions, (await state()).sessions.find(s => s.id === previous).title)
  await waitFor(() => chat.querySelector('.jdx-chat-message-body h2'), 'shared Markdown rendering')
  // 回放带真实本地页码身份的旧解析回答，覆盖共享消息样式而不调用模型或写批注。
  const attachment = Zotero.Items.get(reader.itemID)
  await writeSmokeChatMessage(Zotero, previous, {
    id: 'synthetic-analysis-style', role: 'assistant', status: 'complete', createdAt: new Date().toISOString(),
    text: '文献解析（AI 辅助，请核对原文）\n\n【关键证据】第 1 页\n原句：The gas cell has a length of 5 cm.\nAI 批注：该句给出测量对象的关键参数。\n\n【关键证据】第 unknown 页\n原句：Unmapped evidence.\nAI 批注：保留无法定位的备注。',
    research: { source: { itemID: attachment.id, libraryID: attachment.libraryID, itemKey: attachment.key, title: 'Synthetic PDF' }, pages: [{ pageIndex: 0, pageLabel: '1' }] },
  }, true)
  newChat.click()
  await pick(sessions, (await state()).sessions.find(s => s.id === previous).title)
  const analysisPage = await waitFor(() => chat.querySelector('button.jdx-analysis-page'), 'analysis page button')
  assert(!analysisPage.disabled, 'Analysis source navigation unavailable')
  const sendBounds = chat.querySelector('[id$="-chat-send"]').getBoundingClientRect()
  const bounds = root.getBoundingClientRect()
  assert(sendBounds.width > 0 && sendBounds.right <= bounds.right + 2 && sendBounds.bottom <= bounds.bottom + 2, 'Reader send control clipped')
  await screenshot('reader-chat', main)
  report.checks.push('reader-chat-analysis-page', 'reader-chat-send-reachable')
  const standalone = await Zotero.Reader.open(reader.itemID, undefined, { openInWindow: true, allowDuplicate: true })
  await waitFor(() => standalone._iframeWindow?.document.querySelector('[data-jadense-action="attach"]'), 'standalone Reader tools')
  standalone._iframeWindow.document.querySelector('[data-jadense-action="attach"]').click()
  const second = await waitFor(() => standalone._window.document.querySelector('.jdx-reader-chat[data-chat-session=""]'), 'standalone draft')
  assert((await state()).sessions.length === initialCount && chat.dataset.chatSession === previous, 'Opening the standalone draft changed saved conversations or another view')
  const secondInput = second.querySelector('textarea')
  secondInput.value = 'SYNTHETIC_SIDEBAR_QUESTION standalone'
  secondInput.dispatchEvent(new standalone._window.Event('input', { bubbles: true }))
  second.querySelector('form').requestSubmit()
  const secondID = await waitFor(() => runtime.busy && second.dataset.chatSession && runtime.activeSessionID === second.dataset.chatSession && second.dataset.chatSession, 'standalone generation')
  assert(secondID !== previous && (await state()).sessions.length === initialCount + 1, 'First standalone send did not create its own conversation')
  await screenshot('reader-chat-standalone-stream', standalone._window)
  standalone._window.close()
  await waitFor(() => !runtime.busy, 'generation survives Reader close')
  assert((await state()).sessions.find(s => s.id === secondID)?.messages.at(-1)?.status === 'complete', 'Closing Reader stopped generation')
  assert(chat.dataset.chatSession === previous && (await state()).activeSessionId === previous, 'Standalone changed other view selections')
  report.checks.push('reader-chat-standalone-dock', 'reader-chat-generation-survives-close', 'reader-chat-new-pdf-association', 'reader-chat-all-local-sessions', 'reader-chat-send-time-association', 'reader-chat-switch-during-stream', 'reader-chat-shared-manager-history', 'reader-chat-page-draft-retention', 'reader-chat-light-dark-small-layout')
}
