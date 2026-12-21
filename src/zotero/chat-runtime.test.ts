/** 多视图共享运行时的行为回归；全部使用合成附件、Prefs 和本地模型 stub。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AI_LANGUAGE_PREF, answerInstruction } from './language-settings'
import { ChatRuntime } from './chat-runtime'
import { addLocalChatSources, appendLocalChatMessage, createLocalChatSession, readLocalChatState, selectLocalChatSession } from '@/chat/local-chat-store'
import { saveByokModel, saveByokProvider, saveFeatureModelSelection } from './ai-settings'
import type { ZoteroLike } from './runtime'
import { CHAT_EVIDENCE_PREF_KEY } from './chat-evidence-settings'
import { textTokenCost } from '@/chat/token-budget'
import { readAgentPDFPages, readerAgentPDFPageHint } from './agent-pdf'

vi.mock('./agent-pdf', () => ({
  AgentPDFError: class AgentPDFError extends Error {},
  inspectAgentPDF: vi.fn(),
  readAgentPDFPages: vi.fn(),
  renderAgentPDFPage: vi.fn(),
  searchAgentPDF: vi.fn(),
  readerAgentPDFPageHint: vi.fn(async () => null),
}))

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const sse = (events: unknown[]) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
const toolCall = (name: string, args: Record<string, unknown>) => sse([
  { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(args) } }] } }] },
  { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
])
const answer = (text = 'Answer') => sse([{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }])

function harness(idleTimeoutMs?: number) {
  const files = new Map<string, string>()
  vi.stubGlobal('PathUtils', { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/'), filename: (p: string) => p.split('/').at(-1) })
  vi.stubGlobal('IOUtils', { makeDirectory: async () => {}, getChildren: async (p: string) => [...files.keys()].filter(k => k.startsWith(p + '/')), readUTF8: async (p: string) => files.get(p), writeUTF8: async (p: string, t: string) => { files.set(p, t) } })
  const values = new Map<string, unknown>()
  const attachment = { id: 2, libraryID: 7, key: 'PDF2', attachmentModificationTime: 1, itemType: 'attachment', attachmentContentType: 'application/pdf', isAttachment: () => true, isPDFAttachment: () => true, getField: () => 'Synthetic PDF' }
  const get = vi.fn(() => attachment as typeof attachment | undefined)
  const extract = vi.fn(async () => ({ text: 'Synthetic evidence', extractedPages: 1, totalPages: 1 }))
  const host = {
    Prefs: { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v) }, clear: (k: string) => { values.delete(k) } },
    Items: { get },
    Reader: { open: async () => { const v = await extract(); return { itemID: 2, _internalReader: { _primaryView: { _pdfPages: { 0: { chars: [{ c: v.text, paragraphBreakAfter: true }] } }, _iframeWindow: { PDFViewerApplication: { pdfDocument: { numPages: 1 } } } } } } } },
  } as unknown as ZoteroLike
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => answer())
  const runtime = new ChatRuntime(host, fetch, idleTimeoutMs)
  saveByokProvider(host, { id: 'provider', name: 'Synthetic', protocol: 'openai-chat-completions', baseUrl: 'http://localhost:12345/v1', apiKey: 'synthetic' })
  saveByokModel(host, { id: 'model', providerId: 'provider', name: 'Synthetic', model: 'synthetic-model', contextWindow: 10000, maxOutputTokens: 1000 })
  saveFeatureModelSelection(host, 'chat', { route: 'byok', modelId: 'model' })
  return { host, runtime, fetch, extract, get, attachment }
}

describe('shared Reader Chat lifecycle', () => {
  it('routes language choices to chat and figures without rewriting history or isolated requests', async () => {
    const { host, runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    const prompt = 'Sample question ΔT'
    for (const [feature, language] of [['chat', 'ko'], ['figure', 'ja']] as const) {
      host.Prefs!.set(AI_LANGUAGE_PREF, language, true)
      await runtime.send({ sessionID: session.id, prompt, feature })
      const payload = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))
      expect(JSON.stringify(payload.messages)).toContain(answerInstruction(host, true))
      const messages = readLocalChatState(runtime.preferences).sessions[0].messages
      expect(messages.filter(message => message.role === 'user').at(-1)?.text).toBe(prompt)
    }
    await runtime.send({ sessionID: session.id, prompt, prepare: async () => ({ requestText: 'fixture-isolated', isolated: true }) })
    const payload = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))
    expect(payload.messages.at(-1).content).toBe('fixture-isolated')
  })

  it('sends manifest + Reader page hint first, saves cited evidence, and strips prior IDs on follow-up', async () => {
    const { host, runtime, fetch } = harness()
    host.Prefs!.set(CHAT_EVIDENCE_PREF_KEY, true)
    vi.mocked(readerAgentPDFPageHint).mockResolvedValueOnce({ pageIndex: 4, pageLabel: 'v', pageCount: 100 })
    vi.mocked(readAgentPDFPages).mockResolvedValue([{ pageIndex: 0, pageLabel: '1', textAvailable: true, paragraphs: [{ text: 'Synthetic evidence', rects: [[1, 2, 3, 4]] }] }])
    fetch.mockResolvedValueOnce(toolCall('read_source', { source_id: 'S1', page: 1 })).mockResolvedValueOnce(answer('Answer [[evidence:s1b1]]')).mockResolvedValueOnce(answer())
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Question about [[evidence:s9b9]]' })
    const message = readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)!
    expect(message).toMatchObject({ status: 'complete', evidence: { entries: [{ id: 's1b1', quote: 'Synthetic evidence', source: { itemID: 2, modificationTime: 1 } }] } })
    expect(message.literatureCoverage).toMatchObject({ modelRequests: 2, readPages: [expect.objectContaining({ pageIndex: 0, status: 'complete' })] })
    const manifestBody = String(fetch.mock.calls[0][1]?.body)
    expect(JSON.parse(manifestBody).messages[0].content).toContain('"current_page":5')
    expect(manifestBody).not.toContain('Synthetic evidence')
    expect(String(fetch.mock.calls[1][1]?.body)).toContain('Synthetic evidence')

    host.Prefs!.set(CHAT_EVIDENCE_PREF_KEY, false)
    await runtime.send({ sessionID: session.id, prompt: 'Follow-up' })
    const payload = JSON.parse(String(fetch.mock.calls[2][1]?.body))
    expect(payload.messages.find((row: { role: string }) => row.role === 'assistant').content).toBe('Answer ')
    expect(JSON.stringify(payload)).not.toContain('Synthetic evidence')
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)?.evidence).toBeUndefined()
  })

  it('keeps uploaded file bodies out of requests/history across paging and keeps figure interpretation single-request', async () => {
    const { runtime, fetch } = harness()
    const session = createLocalChatSession(runtime.preferences)
    const file = { name: 'evidence.docx', mimeType: 'application/test', size: 42, text: 'Unique file evidence', warning: 'Text only' }
    await runtime.send({ sessionID: session.id, prompt: '', image: file })
    expect(String(fetch.mock.calls[0]?.[1]?.body)).toContain(file.name)
    expect(String(fetch.mock.calls[0]?.[1]?.body)).not.toContain(file.text)
    expect(JSON.stringify(readLocalChatState(runtime.preferences).sessions[0].messages)).not.toContain(file.text)

    for (let i = 0; i < 60; i++) appendLocalChatMessage(runtime.preferences, session.id, { id: 'extra-' + i, role: 'user', text: 'newer', createdAt: new Date().toISOString() })
    const cached = runtime.history.cached(session.id)!
    cached.messages = cached.messages.slice(-50)
    await runtime.send({ sessionID: session.id, prompt: 'Recall my file' })
    const recallBody = String(fetch.mock.calls.at(-1)?.[1]?.body)
    expect(recallBody).toContain(file.name); expect(recallBody).not.toContain(file.text)

    const figSession = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: figSession.id, feature: 'figure', image: { name: 'fig.txt', mimeType: 'text/plain', size: 19, text: 'Figure context body' }, prompt: 'Explain' })
    const figBody = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))
    expect(figBody).not.toHaveProperty('tools'); expect(JSON.stringify(figBody)).toContain('Figure context body')
  })

  it.each([true, false])('compresses a paged conversation without replaying attachments or stale citations (PDF: %s)', async linked => {
    const { host, runtime, fetch } = harness()
    host.Prefs!.set(CHAT_EVIDENCE_PREF_KEY, true)
    const session = createLocalChatSession(runtime.preferences)
    const add = (id: string, role: 'user' | 'assistant', text: string, status: 'complete' | 'failed' = 'complete') =>
      appendLocalChatMessage(runtime.preferences, session.id, { id, role, text, status, createdAt: new Date().toISOString() })
    add('start', 'user', 'Use Hedges g for the effect size')
    const longAnswer = '模拟背景材料'.repeat(400) + ' [[evidence:s8b777]]'
    for (let i = 0; i < 40; i++) {
      add('q' + i, 'user', '再比较一组 ' + i)
      add('a' + i, 'assistant', longAnswer)
    }
    add('failed', 'assistant', 'DO_NOT_SEND_FAILED', 'failed')
    add('near', 'user', '解释最小样本量')
    add('last', 'assistant', 'n=137 [[evidence:s8b778]]')
    const prompt = '按起初的定义重新计算，并核实第 9 页表 2'
    if (linked) {
      vi.mocked(readAgentPDFPages).mockResolvedValueOnce([{ pageIndex: 8, pageLabel: '9', textAvailable: true,
        paragraphs: [{ text: 'Synthetic table 2: g=0.33.', rects: [] }] }])
      fetch.mockResolvedValueOnce(toolCall('read_source', { source_id: 'S1', page: 9 }))
        .mockResolvedValueOnce(answer('g=0.33 [[evidence:s1b1]]'))
    }
    await runtime.send({ sessionID: session.id, itemID: linked ? 2 : undefined, prompt })
    expect(runtime.statusKind).toBe('success')
    expect(fetch).toHaveBeenCalledTimes(linked ? 2 : 1)
    const first = String(fetch.mock.calls[0][1]?.body)
    expect(first).toContain('Hedges g')
    expect(first).toContain('n=137')
    expect(first).toContain(prompt)
    expect(first).not.toContain('s8b77')
    expect(first).not.toContain('DO_NOT_SEND_FAILED')
    expect(first).not.toContain('Synthetic table 2')
    for (const [, init] of fetch.mock.calls) expect(textTokenCost(String(init?.body))).toBeLessThan(8232)
    const history = runtime.history.cached(session.id)!.messages
    expect(history.find(row => row.id === 'a1')?.text).toBe(longAnswer)
    expect(history.at(-2)?.text).toBe(prompt)
    if (linked) {
      expect(String(fetch.mock.calls[1][1]?.body)).toContain('Synthetic table 2')
      expect(history.at(-1)?.evidence?.entries[0]).toMatchObject({ id: 's1b1', pageIndex: 8 })
    }
    fetch.mockResolvedValueOnce(answer('Independent answer'))
    await runtime.send({ sessionID: session.id, prompt: 'Isolated', prepare: async () => ({ isolated: true, requestText: 'Separate task' }) })
    const isolated = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))
    expect(isolated.messages).toEqual([{ role: 'user', content: 'Separate task' }])
    expect(isolated.tools).toBeUndefined()
  })

  it('creates/associates linked PDF and selection sessions cleanly, refreshes metadata, and guards missing attachments', async () => {
    const { runtime, fetch, extract, get } = harness()
    const old = createLocalChatSession(runtime.preferences)
    const quotedId = await runtime.create(2, { text: 'Quoted evidence', pageIndex: 2, pageLabel: 'iii' })
    const linkedId = await runtime.create(2)
    const state = readLocalChatState(runtime.preferences)
    expect(state.activeSessionId).toBe(old.id); expect(fetch).not.toHaveBeenCalled()
    expect(state.sessions.find(s => s.id === quotedId)?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'file', itemID: 2 }),
      expect.objectContaining({ kind: 'quote', text: 'Quoted evidence', pageIndex: 2, pageLabel: 'iii' }),
    ]))
    expect(state.sessions.find(s => s.id === linkedId)?.sources[0]).toMatchObject({ kind: 'file', itemID: 2, text: '', modificationTime: 1 })

    const s = createLocalChatSession(runtime.preferences)
    selectLocalChatSession(runtime.preferences, s.id)
    expect(readLocalChatState(runtime.preferences).sessions.find(x => x.id === s.id)?.sources).toEqual([])
    await runtime.send({ sessionID: s.id, itemID: 2, prompt: 'Question' })
    await runtime.send({ sessionID: s.id, itemID: 2, prompt: 'Follow-up' })
    expect(readLocalChatState(runtime.preferences).sessions.find(x => x.id === s.id)?.sources).toHaveLength(1)
    expect(extract).not.toHaveBeenCalled()

    const cachedSess = createLocalChatSession(runtime.preferences)
    addLocalChatSources(runtime.preferences, cachedSess.id, [{ id: 'zotero:7/PDF2:file', kind: 'file', itemID: 2, libraryID: 7, itemKey: 'PDF2', title: 'Synthetic PDF', citation: '', text: 'Legacy cached text' }])
    await runtime.send({ sessionID: cachedSess.id, itemID: 2, prompt: '你好' })
    expect(readLocalChatState(runtime.preferences).sessions.find(x => x.id === cachedSess.id)?.sources[0]).toMatchObject({ text: 'Legacy cached text', modificationTime: 1 })

    const missingSess = createLocalChatSession(runtime.preferences)
    get.mockReturnValue(undefined)
    expect(await runtime.send({ sessionID: missingSess.id, itemID: 2, prompt: 'Missing' })).toBe(false)
    expect(readLocalChatState(runtime.preferences).sessions.find(x => x.id === missingSess.id)).toMatchObject({ sources: [], messages: [] })
  })

  it('enforces a single generation lock while allowing view switching and subscriber teardown', async () => {
    const { runtime, fetch } = harness()
    let release!: () => void
    fetch.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(answer()) }))
    const closed = vi.fn(), open = vi.fn()
    runtime.subscribe(closed)(); runtime.subscribe(open)
    const first = createLocalChatSession(runtime.preferences), other = createLocalChatSession(runtime.preferences)
    const send = runtime.send({ sessionID: first.id, itemID: 2, prompt: 'First' })
    await vi.waitFor(() => expect(release).toBeDefined())
    selectLocalChatSession(runtime.preferences, other.id)
    expect(await runtime.send({ sessionID: other.id, prompt: 'Parallel' })).toBe(false)
    release(); await send
    const state = readLocalChatState(runtime.preferences)
    expect(state.activeSessionId).toBe(other.id)
    expect(state.sessions.find(s => s.id === first.id)?.messages.at(-1)).toMatchObject({ status: 'complete', text: 'Answer' })
    expect(closed).not.toHaveBeenCalled(); expect(open).toHaveBeenCalled()
  })

  it('records tool traces, reports PDF read errors to the model, and settles/ignores late tool reads on abort', async () => {
    const { runtime, fetch } = harness()
    vi.mocked(readAgentPDFPages)
      .mockResolvedValueOnce([{ pageIndex: 0, pageLabel: '1', textAvailable: true, paragraphs: [{ text: 'Page one evidence.', rects: [] }] }])
      .mockRejectedValueOnce(new Error('Synthetic PDF failure'))
    fetch
      .mockResolvedValueOnce(toolCall('read_source', { source_id: 'S1', page: 1 })).mockResolvedValueOnce(answer('Based on page 1.'))
      .mockResolvedValueOnce(toolCall('read_source', { source_id: 'S1', page: 12 })).mockResolvedValueOnce(answer('无法读取该页。'))
    const session = createLocalChatSession(runtime.preferences)
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Read page 1' })
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)?.parts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'call-1', type: 'tool', toolName: 'read_source', status: 'complete' })]))
    await runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Read page 12' })
    expect(String(fetch.mock.calls[3][1]?.body)).toContain('文献读取失败')

    let release!: (v: Array<{ pageIndex: number; pageLabel: string; textAvailable: boolean; paragraphs: Array<{ text: string; rects: number[][] }> }>) => void
    vi.mocked(readAgentPDFPages).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    fetch.mockResolvedValueOnce(toolCall('read_source', { source_id: 'S1', page: 2 }))
    const accepted = vi.fn()
    const sending = runtime.send({ sessionID: session.id, itemID: 2, prompt: 'Abort read', onAccepted: accepted })
    await vi.waitFor(() => expect(release).toBeDefined())
    expect(runtime.history.cached(session.id)?.messages.at(-1)?.parts).toEqual([expect.objectContaining({ type: 'tool', status: 'running' })])
    runtime.stop(); await sending
    release([{ pageIndex: 0, pageLabel: '1', textAvailable: true, paragraphs: [{ text: 'Late', rects: [] }] }]); await Promise.resolve()
    expect(accepted).toHaveBeenCalledOnce(); expect(runtime.busy).toBe(false)
    expect(readLocalChatState(runtime.preferences).sessions[0].messages.at(-1)).toMatchObject({ status: 'failed', interrupted: true, parts: [expect.objectContaining({ status: 'interrupted' })] })
  })

  it('stops hung providers, preserves archived partial replies until next turn, guards flush failures, and flushes on dispose', async () => {
    const h1 = harness()
    h1.fetch.mockImplementationOnce(() => new Promise(() => {}))
    const s1 = createLocalChatSession(h1.runtime.preferences)
    const sending = h1.runtime.send({ sessionID: s1.id, prompt: 'Hung' })
    await vi.waitFor(() => expect(h1.fetch).toHaveBeenCalledTimes(1))
    h1.runtime.stop()
    expect(await Promise.race([sending, new Promise<'hung'>(r => setTimeout(() => r('hung'), 100))])).not.toBe('hung')
    expect(h1.runtime.busy).toBe(false)

    const encoder = new TextEncoder()
    h1.fetch.mockImplementationOnce(async () => new Response(new ReadableStream({ start(c) { c.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"First paragraph"}}]}\n\n')) } }), { headers: { 'Content-Type': 'text/event-stream' } }))
    const s2 = createLocalChatSession(h1.runtime.preferences, { title: 'Paper discussion' })
    const gen = h1.runtime.send({ sessionID: s2.id, prompt: 'Q' })
    await vi.waitFor(() => expect(h1.runtime.history.cached(s2.id)?.messages.at(-1)?.text).toBe('First paragraph'))
    await h1.runtime.history.setPinned([s2.id], true); await h1.runtime.history.setArchived([s2.id], true)
    h1.runtime.stop(); await gen
    expect(h1.runtime.history.cached(s2.id)).toMatchObject({ archivedAt: expect.any(String), pinnedAt: null })
    await h1.runtime.send({ sessionID: s2.id, prompt: 'Continue' })
    expect(h1.runtime.history.cached(s2.id)?.archivedAt).toBeNull()

    const h2 = harness(), s3 = createLocalChatSession(h2.runtime.preferences), accepted = vi.fn()
    vi.spyOn(h2.runtime.history, 'flush').mockRejectedValueOnce(new Error('disk error'))
    expect(await h2.runtime.send({ sessionID: s3.id, prompt: 'Draft', onAccepted: accepted })).toBe(false)
    await h2.runtime.history.flush()
    expect(h2.fetch).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled()
    expect(h2.runtime.statusKind).toBe('error')

    const h3 = harness(), s4 = createLocalChatSession(h3.runtime.preferences)
    const prepare = vi.fn(() => new Promise<never>(() => {})), finalStates: string[] = []
    vi.spyOn(h3.runtime.history, 'close').mockImplementation(async () => { finalStates.push(h3.runtime.history.cached(s4.id)?.messages.at(-1)?.status ?? '') })
    const prepping = h3.runtime.send({ sessionID: s4.id, prompt: 'Q', prepare })
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    await h3.runtime.dispose(); await prepping
    expect(finalStates).toEqual(['failed'])
  })

  it('enforces idle timeout across ordinary and literature routes and extends only on streamed progress', async () => {
    vi.useFakeTimers()
    for (const itemID of [undefined, 2] as const) {
      const { runtime, fetch } = harness(2_500)
      fetch.mockImplementationOnce(() => new Promise(() => {}))
      const s1 = createLocalChatSession(runtime.preferences)
      const idleSend = runtime.send({ sessionID: s1.id, itemID, prompt: 'Idle' })
      await vi.advanceTimersByTimeAsync(2_490); expect(runtime.busy).toBe(true)
      await vi.advanceTimersByTimeAsync(20); expect(runtime.busy).toBe(false)
      await expect(idleSend).resolves.toBe(true); expect(runtime.statusKind).toBe('error'); expect(fetch).toHaveBeenCalledOnce()

      let stream!: ReadableStreamDefaultController<Uint8Array>
      fetch.mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({ start(c) { stream = c } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      const s2 = createLocalChatSession(runtime.preferences)
      const streamSend = runtime.send({ sessionID: s2.id, itemID, prompt: 'Stream' })
      await vi.advanceTimersByTimeAsync(2_100)
      stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Partial answer' } }] }) + '\n\n'))
      await vi.advanceTimersByTimeAsync(600); expect(runtime.busy).toBe(true)
      await vi.advanceTimersByTimeAsync(2_000); expect(runtime.busy).toBe(false)
      await expect(streamSend).resolves.toBe(true)
      expect(runtime.history.cached(s2.id)?.messages.at(-1)).toMatchObject({ status: 'failed', text: 'Partial answer' })
      await runtime.dispose()
    }
  })
})
