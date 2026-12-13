/* global smokeChatSnapshot */

export function serveChatFileFixture(response, payload, requests, sentences) {
  const messages = payload.messages ?? []
  const userIndex = messages.findLastIndex(message => message.role === 'user')
  const prompt = messages[userIndex]?.content
  if (typeof prompt !== 'string') return false
  const upload = prompt.includes('SYNTHETIC_CHAT_FILE_QUESTION')
  const followup = prompt.includes('SYNTHETIC_CHAT_FILE_QUESTION_FOLLOWUP')
  const evidence = prompt.includes('SYNTHETIC_EVIDENCE_QUESTION') && prompt.includes('Visible sources:')
  if (!upload && !evidence) return false
  const finish = (delta, reason) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    response.end([delta, {}].map((part, index) =>
      `data: ${JSON.stringify({ id:'synthetic-file-response', object:'chat.completion.chunk', choices:[{index:0, delta:part, finish_reason:index ? reason : null}] })}\n\n`).join('') + 'data: [DONE]\n\n')
  }
  const line = /Visible sources: (\[[^\r\n]+\])/u.exec(prompt)?.[1]
  const sources = (line ? JSON.parse(line) : []).filter(row => row.type === 'PDF' && (followup || !upload || row.title === 'research.pdf')).slice(0,upload && !followup ? 1 : 2)
  if (!sources.length) throw new Error('PDF source missing from manifest')
  const readers = messages.slice(userIndex+1).filter(message => message.role==='tool' && /^smoke-pdf-read-\d+$/u.test(message.tool_call_id))
  if (!readers.length) {
    if (followup) {
      const history = JSON.stringify(messages.slice(0, userIndex))
      if (!history.includes('SYNTHETIC_CHAT_FILE_QUESTION') || !history.includes('COHORT_137')
        || history.includes('s8b777') || history.length >= 20000) {
        throw new Error('Long PDF follow-up did not retain the initial question and recent cohort in bounded context')
      }
    }
    if (!payload.tools?.some(tool => tool.function?.name === 'read_source')) throw new Error('PDF attachment offers no native read_source tool')
    if (sentences.flat().some(sentence => prompt.includes(sentence))) throw new Error('PDF attachment body was already in the initial request')
    requests.push({kind:upload?'chat-file-read-source':'evidence-read-source',requestedPage:1,count:sources.length})
    finish({tool_calls:sources.map((source,index)=>({index,id:'smoke-pdf-read-'+index,type:'function',function:{
      name:'read_source',arguments:JSON.stringify({source_id:source.source_id,page:1}),
    }}))},'tool_calls')
    return true
  }
  if (readers.length!==sources.length) throw new Error('Missing native PDF tool results')
  const resolved=readers.map(message=>{
    const result = JSON.parse(message.content)
    const passage = Array.isArray(result.text) ? result.text.find(row => row.page === 1 && row.text.includes(sentences[0][0])) : result
    if (!result.ok || passage?.page !== 1 || !passage.text?.includes(sentences[0][0]) || sentences[1].some(sentence=>message.content.includes(sentence))) {
      throw new Error('Native PDF read_source did not return the exact requested page only')
    }
    return passage.evidence_id
  })
  if (upload) {
    requests.push({ kind:'chat-file', temporary:true, evidenceVerified:true, requestedPage:1 })
    finish({content:followup ? resolved.map(id => `[[evidence:${id}]]`).join(' ') : 'SYNTHETIC_FILE_UPLOAD_VERIFIED'},'stop')
  } else {
    if (resolved.some(id=>!/^s\d+b\d+$/u.test(id))) throw new Error('Native PDF tool returned no stable citation')
    requests.push({kind:'evidence',localPassage:resolved[0],sources:resolved.length})
    finish({content:`## Systematic evidence\n\nThe observation was verified.[来源1，第 999 页][[evidence:${resolved[0]}]]\n\nA further explanation keeps source markers with their original text.[[evidence:${resolved[1]??resolved[0]}]]\n\nThe data apply to the tested conditions.[[evidence:${resolved[0]}]]`},'stop')
  }
  return true
}
/** 隔离 Zotero profile 验证发行 XPI 文件读取、持久化和 Reader 共用入口。 */
/* global Components, IOUtils, PathUtils */
export async function verifyChatFiles({ Zotero, manager, reader, config, waitFor, assert, screenshot, report }) {
  const doc = manager.document
  doc.getElementById('jadense-quick-start-close')?.click()
  doc.getElementById('jadense-manager-nav-chat').click()
  const upload = (win, input, bytes, name, type) => {
    const file = new win.File(win.Array.of(Components.utils.cloneInto(bytes, win)), name, Components.utils.cloneInto({ type }, win))
    const transfer = new win.DataTransfer(); transfer.items.add(file); input.files = transfer.files
    input.dispatchEvent(new win.Event('change', Components.utils.cloneInto({ bubbles: true }, win)))
  }
  const state = () => smokeChatSnapshot(Zotero)
  const ready = async () => {
    await waitFor(() => doc.getElementById('jadense-chat-stop').hidden, 'file read finished')
    assert(!doc.getElementById('jadense-chat-image-preview').hidden, `File read failed: ${doc.getElementById('jadense-chat-status').textContent}`)
  }
  upload(manager, doc.getElementById('jadense-chat-image-input'), new TextEncoder().encode('Synthetic text evidence'), 'research.md', 'text/markdown')
  await ready()
  assert(doc.querySelector('.jdx-chat-file-name')?.textContent === 'research.md', 'Text file card missing')
  doc.querySelector('.jdx-chat-file-remove').click()
  assert(doc.getElementById('jadense-chat-image-preview').hidden, 'Removal did not clear the draft')
  upload(manager, doc.getElementById('jadense-chat-image-input'), new Uint8Array(config.wordBytes), 'research.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  await ready()
  assert(doc.querySelector('.jdx-chat-file-name')?.textContent === 'research.docx', 'Word file card missing')
  upload(manager, doc.getElementById('jadense-chat-image-input'), await IOUtils.read(config.pdfPath), 'research.pdf', 'application/pdf')
  await ready()
  const input = doc.getElementById('jadense-chat-input')
  input.value = 'SYNTHETIC_CHAT_FILE_QUESTION'
  input.dispatchEvent(new manager.Event('input', Components.utils.cloneInto({ bubbles: true }, manager)))
  doc.getElementById('jadense-chat-send').click()
  await waitFor(async () => (await state()).sessions?.some(session => session.messages.some(message => message.file)), 'file reference persisted')
  await waitFor(() => !Zotero.__jadenseChatRuntime.busy, 'file response')
  const messages = (await state()).sessions.flatMap(session => session.messages)
  const message = messages.find(message => message.file?.name === 'research.pdf')
  assert(messages.some(message => message.role === 'assistant' && message.status === 'complete' && message.text.includes('SYNTHETIC_FILE_UPLOAD_VERIFIED')), `PDF tool round trip did not complete: ${doc.getElementById('jadense-chat-status').textContent}`)
  const base = PathUtils.join(PathUtils.profileDir, 'jadense-chat-files', message.file.id)
  const stored = JSON.parse(await IOUtils.readUTF8(`${base}.json`))
  const actual = await IOUtils.read(`${base}.bin`), expected = await IOUtils.read(config.pdfPath)
  assert(actual.byteLength === expected.byteLength && actual.every((byte, i) => byte === expected[i]), 'Original PDF bytes were not persisted intact')
  assert(stored.text === '', 'PDF attachment metadata must not retain an eager body copy')
  assert(!JSON.stringify((await state())).includes(config.sentences[0][0]), 'Extracted file text was embedded in the chat record')
  const old = manager.document; manager.location.reload()
  await waitFor(() => manager.document !== old && manager.document.querySelector('.jdx-chat-file-message summary'), 'file history reload')
  manager.document.querySelector('.jdx-chat-file-message summary').click()
  await waitFor(() => {
    const text = manager.document.querySelector('.jdx-chat-file-text')?.textContent?.trim() ?? ''
    return Boolean(text) && !text.includes(config.sentences[0][0])
  }, 'PDF on-demand preview restored')
  await screenshot('chat-file-history', manager)
  reader._iframeWindow.document.querySelector('[data-jadense-action="attach"]').click()
  const main = Zotero.getMainWindow()
  const chat = await waitFor(() => main.document.querySelector('.jdx-reader-chat'), 'Reader chat')
  upload(main, chat.querySelector('input[type="file"]'), await IOUtils.read(config.pdfPath), 'reader.pdf', 'application/pdf')
  await waitFor(() => {
    const status = chat.querySelector('[id$="-chat-status"]')
    if (status?.dataset.state === 'error') throw new Error(`Reader upload failed: ${status.textContent}`)
    return chat.querySelector('.jdx-chat-image-preview .jdx-chat-file-name')?.textContent === 'reader.pdf'
  }, 'Reader PDF draft')
  assert(!chat.querySelector('[id$="-send"]').disabled, 'Reader file send disabled')
  upload(main, chat.querySelector('input[type="file"]'), new Uint8Array(config.wordBytes), 'reader.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  await waitFor(() => {
    const status = chat.querySelector('[id$="-chat-status"]')
    if (status?.dataset.state === 'error') throw new Error(`Reader Word failed: ${status.textContent}`)
    return chat.querySelector('.jdx-chat-image-preview .jdx-chat-file-name')?.textContent === 'reader.docx'
  }, 'Reader Word draft')
  for (const theme of ['light', 'dark']) {
    if (manager.document.documentElement.dataset.theme !== theme) manager.document.getElementById('jadense-manager-theme-toggle').click()
    manager.resizeTo(760, 650)
    await Zotero.Promise.delay(300)
    for (const id of ['jadense-chat-details-toggle', 'jadense-manager-sidebar-toggle']) {
      const toggle = manager.document.getElementById(id)
      if (toggle?.getAttribute('aria-expanded') === 'true') toggle.click()
    }
    assert(manager.document.documentElement.scrollWidth <= manager.innerWidth + 2, 'File cards overflow the compact window')
    await screenshot(`chat-file-${theme}`, manager)
  }
  report.checks.push('chat-file-text-read-remove', 'chat-file-native-word', 'chat-file-native-pdf', 'chat-file-persisted-reference', 'chat-file-reload-preview', 'chat-file-reader-pdf', 'chat-file-reader-word')
  const runtime = Zotero.__jadenseChatRuntime
  const sessionID = (await state()).sessions.find(session => session.messages.some(m => m.id === message.id)).id
  const longAnswer = '研究对象与排除条件。'.repeat(200) + ' [[evidence:s8b777]]'
  for (let index = 0; index < 56; index++) {
    runtime.history.append(sessionID, {
      id: 'context-' + index, createdAt: new Date().toISOString(), status: 'complete',
      role: index % 2 ? 'assistant' : 'user',
      text: index === 55 ? 'COHORT_137' : index % 2 ? longAnswer : 'Synthetic cohort ' + index,
    })
  }
  await runtime.history.flush()
  const toggle = chat.querySelector('[data-chat-evidence-toggle]')
  if (toggle.getAttribute('aria-pressed') !== 'true') toggle.click()
  await waitFor(() => toggle.getAttribute('aria-pressed') === 'true', 'Evidence enabled for compressed comparison')
  await runtime.send({ sessionID, itemID: reader.itemID, prompt: 'SYNTHETIC_CHAT_FILE_QUESTION_FOLLOWUP' })
  const persisted = (await state()).sessions.find(session => session.id === sessionID).messages
  const last = persisted.at(-1)
  const entries = last.evidence?.entries ?? []
  assert(last.status === 'complete' && entries.some(row => row.source.itemID === reader.itemID)
    && entries.some(row => row.uploadId === message.file.id) && entries.every(row => row.rects.length && row.pageIndex === 0)
    && last.literatureCoverage?.readPages.length === 2, 'Compressed follow-up lost access to either PDF or original coordinates')
  assert(persisted.find(m => m.id === 'context-1').text === longAnswer, 'Request compression changed stored history')
  report.checks.push('chat-file-compressed-followup', 'chat-file-history-original-retained')
}
