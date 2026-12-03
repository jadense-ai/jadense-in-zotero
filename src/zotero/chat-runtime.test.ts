/** 多视图共享运行时的行为回归；全部使用合成附件、Prefs 和本地模型 stub。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatRuntime } from './chat-runtime'
import { appendLocalChatMessage, createLocalChatSession, readLocalChatState, selectLocalChatSession } from '@/chat/local-chat-store'
import { saveByokModel, saveByokProvider, saveFeatureModelSelection } from './ai-settings'
import type { ZoteroLike } from './runtime'
import { CHAT_EVIDENCE_PREF_KEY } from './chat-evidence-settings'

afterEach(() => vi.unstubAllGlobals())
function harness(idleTimeoutMs?: number) {
  const files = new Map<string, string>()
  vi.stubGlobal('PathUtils', { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1) })
  vi.stubGlobal('IOUtils', { makeDirectory: async () => {}, getChildren: async (path: string) => [...files.keys()].filter(key => key.startsWith(path + '/')), readUTF8: async (path: string) => files.get(path), writeUTF8: async (path: string, text: string) => { files.set(path, text) } })
  const values = new Map<string, unknown>()
  const attachment = { id: 2, libraryID: 7, key: 'PDF2', attachmentModificationTime: 1, itemType: 'attachment', attachmentContentType: 'application/pdf', isAttachment: () => true, isPDFAttachment: () => true, getField: () => 'Synthetic PDF' }
  const get = vi.fn(() => attachment as typeof attachment | undefined)
  const extract = vi.fn(async () => ({ text: 'Synthetic evidence', extractedPages: 1, totalPages: 1 }))
  const host = { Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value) }, clear: (key: string) => { values.delete(key) } }, Items: { get }, Reader: { open: async () => {
    const value = await extract()
    return { itemID: 2, _internalReader: { _primaryView: { _pdfPages: { 0: { chars: [{ c: value.text, paragraphBreakAfter: true }] } }, _iframeWindow: { PDFViewerApplication: { pdfDocument: { numPages: 1 } } } } } }
  } } } as unknown as ZoteroLike
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('data: {"choices":[{"delta":{"content":"Answer"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
  const runtime = new ChatRuntime(host, fetch, idleTimeoutMs)
  saveByokProvider(host, { id: 'provider', name: 'Synthetic', protocol: 'openai-chat-completions', baseUrl: 'http://localhost:12345/v1', apiKey: 'synthetic' })
  saveByokModel(host, { id: 'model', providerId: 'provider', name: 'Synthetic', model: 'synthetic-model', contextWindow: 10000, maxOutputTokens: 1000 })
  saveFeatureModelSelection(host, 'chat', { route: 'byok', modelId: 'model' })
  return { host, runtime, fetch, extract, get, attachment }
}

describe('shared Reader Chat lifecycle', () => {
  it('saves only cited native passages and removes previous turn IDs from subsequent provider history', async () => {
    const { host, runtime, fetch } = harness()
    host.Prefs!.set(CHAT_EVIDENCE_PREF_KEY, true)
    fetch.mockImplementation(async () => new Response('data: {"choices":[{"delta":{"content":"Answer [[evidence:s1b1]]"}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question about literal syntax [[evidence:s9b9]]' })
    const message = readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)!
    expect(message).toMatchObject({ status: 'complete', evidence: { entries: [{ id: 's1b1', quote: 'Synthetic evidence', source: { itemID: 2, modificationTime: 1 } }] } })
    const tracedBody = String(fetch.mock.calls[0][1]?.body)
    expect(tracedBody).toContain('证据溯源已开启')
    expect(tracedBody).not.toMatch(/\[来源 (?:1\]|N，第 P 页\])/u)
    host.Prefs!.set(CHAT_EVIDENCE_PREF_KEY, false)
    await runtime.send({ sessionID: session.id, prompt: 'Follow-up' })
    const payload = JSON.parse(String(fetch.mock.calls[1][1]?.body))
    expect(payload.messages.find((row: { role: string }) => row.role === 'assistant').content).toBe('Answer ')
    expect(payload.messages.some((row: { role: string; content: string }) => row.role === 'user' && row.content.includes('[[evidence:s9b9]]'))).toBe(true)
    expect(JSON.stringify(payload)).not.toContain('证据溯源已开启')
    expect(payload.messages.at(-1).content).toContain('[来源 N，第 P 页]')
    expect(payload.messages.at(-1).content).toContain('[来源 1]')
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)?.evidence).toBeUndefined()
  })
  it('sends extracted file text on upload and follow-up without persisting contents in messages', async () => {
    const { runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    const file = { name: 'evidence.docx', mimeType: 'application/test', size: 42, text: 'Unique file evidence', warning: 'Text only' }
    await runtime.send({ sessionID: session.id, prompt: '', image: file })
    expect(String(fetch.mock.calls[0]?.[1]?.body)).toContain(file.text)
    const messages = readLocalChatState(runtime.preferences).sessions[0].messages
    expect(messages[0].file?.name).toBe(file.name)
    expect(JSON.stringify(messages)).not.toContain(file.text)
    await runtime.send({ sessionID: session.id, prompt: 'Follow-up' })
    expect(String(fetch.mock.calls[1]?.[1]?.body)).toContain(file.text)
    expect(String(fetch.mock.calls[1]?.[1]?.body)).not.toContain('image_url')
  })
  it('associates selection text and physical page with a fresh PDF conversation without sending', async () => {
    const { runtime, fetch } = harness()
    const old = createLocalChatSession(runtime.preferences)
    const id = await runtime.create(2, { text: 'Quoted evidence', pageIndex: 2, pageLabel: 'iii' })
    const state = readLocalChatState(runtime.preferences), session = state.sessions.find(value => value.id === id)!
    expect(state.activeSessionId).toBe(old.id)
    expect(session.sources).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'file', itemID: 2 }), expect.objectContaining({ kind: 'quote', text: 'Quoted evidence', pageIndex: 2, pageLabel: 'iii', itemID: 2 })]))
    expect(session.messages).toEqual([]); expect(fetch).not.toHaveBeenCalled()
  })
  it('creates a linked PDF conversation without changing another view selection', async () => {
    const { runtime } = harness()
    const old = createLocalChatSession(runtime.preferences)
    const id = await runtime.create(2)
    const state = readLocalChatState(runtime.preferences)
    expect(state.activeSessionId).toBe(old.id)
    expect(state.sessions.find(session => session.id === id)?.sources[0]).toMatchObject({ kind: 'file', itemID: 2, text: '', document: { totalPages: 1, readablePages: 1 } })
  })
  it('does not associate merely by selecting; sending associates before dispatch and deduplicates', async () => {
    const { runtime, fetch, extract } = harness()
    const session = createLocalChatSession(runtime.preferences)
    selectLocalChatSession(runtime.preferences, session.id)
    expect(readLocalChatState(runtime.preferences).sessions[0].sources).toEqual([])
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'user' })]))
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Follow-up' })
    expect(readLocalChatState(runtime.preferences).sessions[0].sources).toHaveLength(1)
    expect(extract).toHaveBeenCalledTimes(1)
  })
  it('pins the session while extracting, shares one generation lock, and permits view selection', async () => {
    const { runtime, extract, fetch } = harness()
    let release!: (value: { text: string; extractedPages: number; totalPages: number }) => void
    extract.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const first = createLocalChatSession(runtime.preferences), other = createLocalChatSession(runtime.preferences)
    const send = runtime.send({ sessionID: first.id, itemID: 2, prompt: 'First question' })
    await vi.waitFor(() => expect(release).toBeDefined())
    selectLocalChatSession(runtime.preferences, other.id)
    expect(await runtime.send({ sessionID: other.id, prompt: 'Parallel' })).toBe(false)
    release({ text: 'Evidence', extractedPages: 1, totalPages: 1 }); await send
    const state = readLocalChatState(runtime.preferences)
    expect(state.activeSessionId).toBe(other.id)
    expect(state.sessions.find(s => s.id === other.id)?.messages).toEqual([])
    expect(state.sessions.find(s => s.id === first.id)?.messages.at(-1)?.text).toBe('Answer')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects a changed attachment without association, accepting a message, or dispatch', async () => {
    const { runtime, extract, attachment, fetch } = harness()
    extract.mockImplementationOnce(async () => { attachment.key = 'REUSED'; return { text: 'Other file', extractedPages: 1, totalPages: 1 } })
    const session = createLocalChatSession(runtime.preferences), accepted = vi.fn()
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question', onAccepted: accepted })
    expect(fetch).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled()
    expect(readLocalChatState(runtime.preferences).sessions[0]).toMatchObject({ sources: [], messages: [] })
  })
  it('keeps source metadata when optional PDF text extraction fails', async () => {
    const { runtime, extract, fetch } = harness()
    extract.mockRejectedValueOnce(new Error('No text layer'))
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(readLocalChatState(runtime.preferences).sessions[0].sources[0].warning).toBeTruthy()
  })
  it('continues using the most recent attachment even after fifty newer messages leave it outside the display page', async () => {
    const { runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, prompt: 'Read my file', image: { name: 'source.txt', size: 12, mimeType: 'text/plain', text: 'attachment-marker-4219' } })
    for (let i = 0; i < 60; i++) appendLocalChatMessage(runtime.preferences, session.id, { id: 'extra-' + i, role: 'user', text: 'newer', createdAt: new Date().toISOString() })
    const cached = runtime.history.cached(session.id)!
    cached.messages = cached.messages.slice(-50)
    expect(cached.messages.some(row => row.file)).toBe(false)
    await runtime.send({ sessionID: session.id, prompt: 'Recall my file' })
    expect(String(fetch.mock.calls.at(-1)?.[1]?.body)).toContain('attachment-marker-4219')
  })
  it('unsubscribing a closed view does not stop a request or another view updates', async () => {
    const { runtime } = harness()
    const closed = vi.fn(), open = vi.fn()
    runtime.subscribe(closed)(); runtime.subscribe(open)
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, prompt: 'Question' })
    expect(closed).not.toHaveBeenCalled(); expect(open).toHaveBeenCalled()
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)?.status).toBe('complete')
  })
  it('stops an unresponsive PDF read immediately and ignores late results without clearing drafts', async () => {
    const { runtime, extract, fetch } = harness()
    let release!: (value: { text: string; extractedPages: number; totalPages: number }) => void
    extract.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const session = createLocalChatSession(runtime.preferences), accepted = vi.fn()
    const sending = runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Keep draft', onAccepted: accepted })
    await vi.waitFor(() => expect(release).toBeDefined())
    runtime.stop(); expect(await sending).toBe(false); expect(runtime.busy).toBe(false)
    release({ text: 'Late result', extractedPages: 1, totalPages: 1 }); await Promise.resolve()
    expect(accepted).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled()
    expect(readLocalChatState(runtime.preferences).sessions[0]).toMatchObject({ sources: [], messages: [] })
  })
  it('releases the generating state when a provider ignores request cancellation', async () => {
    const { runtime, fetch } = harness()
    fetch.mockImplementationOnce(() => new Promise(() => {}))
    const session = createLocalChatSession(runtime.preferences)
    const sending = runtime.send({ sessionID: session.id, prompt: 'Question' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    runtime.stop()
    const result = await Promise.race([sending, new Promise<'hung'>(resolve => setTimeout(() => resolve('hung'), 100))])
    expect(result).not.toBe('hung')
    expect(runtime.busy).toBe(false)
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)).toMatchObject({ status: 'failed', text: '', interrupted: true })
  })
  it('keeps a partial reply archived when the user stops generation, and restores it only on a new user turn', async () => {
    const { runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences, { title: 'Paper discussion' })
    const encoder = new TextEncoder()
    fetch.mockImplementationOnce(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"First paragraph"}}]}\n\n')) },
    }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const generating = runtime.send({ sessionID: session.id, prompt: 'Question' })
    await vi.waitFor(() => expect(runtime.history.cached(session.id)?.messages.at(-1)?.text).toBe('First paragraph'))
    await runtime.history.setPinned([session.id], true)
    await runtime.history.setArchived([session.id], true)
    runtime.stop(); await generating
    expect(runtime.history.cached(session.id)).toMatchObject({ archivedAt: expect.any(String), pinnedAt: null })
    expect(runtime.history.cached(session.id)?.messages.at(-1)).toMatchObject({ status: 'failed', interrupted: true, text: 'First paragraph' })
    expect(runtime.history.activeSessionId).toBe(session.id)
    await runtime.send({ sessionID: session.id, prompt: 'Continue' })
    expect(runtime.history.cached(session.id)?.archivedAt).toBeNull()
  })
  it('keeps a draft and closes the pending message if the first disk commit fails, without dispatching a request', async () => {
    const { runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    const accepted = vi.fn()
    vi.spyOn(runtime.history, 'flush').mockRejectedValueOnce(new Error('Synthetic disk error'))
    expect(await runtime.send({ sessionID: session.id, prompt: 'Keep my draft', onAccepted: accepted })).toBe(false)
    await runtime.history.flush()
    expect(fetch).not.toHaveBeenCalled()
    expect(accepted).not.toHaveBeenCalled()
    expect(runtime.history.cached(session.id)?.messages.at(-1)).toMatchObject({ status: 'failed', text: expect.stringContaining('未发送') })
    expect(runtime.history.cached(session.id)?.messages.some(row => row.status === 'streaming')).toBe(false)
    expect(runtime.statusKind).toBe('error')
  })
  it('closes the store only after an interrupted preparation has flushed its transcript', async () => {
    const { runtime } = harness()
    const session = createLocalChatSession(runtime.preferences)
    const prepare = vi.fn(() => new Promise<never>(() => {}))
    const finalStates: string[] = []
    vi.spyOn(runtime.history, 'close').mockImplementation(async () => {
      finalStates.push(runtime.history.cached(session.id)?.messages.at(-1)?.status ?? '')
    })
    const generating = runtime.send({ sessionID: session.id, prompt: 'Question', prepare })
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    await runtime.dispose()
    expect(await generating).toBe(true)
    expect(finalStates).toEqual(['failed'])
  })
  it('ends an idle provider request without automatically sending it again', async () => {
    const { runtime, fetch } = harness(20)
    fetch.mockImplementationOnce(() => new Promise(() => {}))
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, prompt: 'Question' })
    expect(runtime.busy).toBe(false)
    expect(runtime.statusKind).toBe('error')
    expect(runtime.status).toContain('没有返回新内容')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('an unavailable attachment leaves an existing session unchanged', async () => {
    const { runtime, get, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    get.mockReturnValue(undefined)
    expect(await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question' })).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(readLocalChatState(runtime.preferences).sessions[0]).toMatchObject({ sources: [], messages: [] })
  })
})
