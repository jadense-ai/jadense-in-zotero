import { browserAccount } from "../../test/browser-account"
/** 真实运行时/runner/磁盘格式的故障注入；模型、PDF 和 Zotero 原生写入使用合成边界。 */
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))
import { AI_LANGUAGE_PREF } from './language-settings'
import { modelLanguageName } from '@/chat/translation-languages'
import { AnalysisRuntime } from './analysis-runtime'
import { AnalysisTaskStore, newAnalysisTask, type AnalysisTask } from './analysis-task-store'
import { runIndependentPaperAnalysis } from './paper-analysis-runner'
import { AUTO_FOLLOW_CHAT_MODEL_PREF_KEY } from './ai-settings'
import { RequestExecutionError } from '@/chat/request-feedback'
import type { TextChatSendInput } from '@/chat/text-chat'
import type { PdfAnalysisSnapshot, SavedAnalysisAnnotations } from './reader-tools'

vi.mock('./research-context', () => ({ collectSourceForItem: async (_host: unknown, itemID: number) => ({ kind: 'file', itemID, libraryID: 1, itemKey: `PDF${itemID}`, title: 'Fixture' }) }))
vi.mock('./document-jobs', () => ({ documentJobs: () => ({ start: async () => { throw new Error('Optional fixture unavailable') }, pause: vi.fn() }) }))
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const pdf: PdfAnalysisSnapshot = {
  itemID: 42, libraryID: 1, itemKey: 'PDF42', title: 'Fixture', metadata: { title: 'Fixture', authors: [] },
  passages: [
    { id: 'p0', text: 'First evidence', pageIndex: 0, pageLabel: '1', position: { pageIndex: 0, rects: [[1, 2, 3, 4]] }, sortIndex: '00000|00000|00000' },
    { id: 'p1', text: 'Second evidence', pageIndex: 0, pageLabel: '1', position: { pageIndex: 0, rects: [[2, 3, 4, 5]] }, sortIndex: '00000|00001|00000' },
  ],
  coverage: { pagesRead: 1, totalPages: 1, limited: false, pageNumbers: [1], warnings: [] },
}
const complete = JSON.stringify({ summary: 'Retained synthetic summary', sections: [{ category: 'claim', summary: 'Retained claim' }], annotations: [{ passageId: 'p0', category: 'claim', comment: 'Retained note' }] })
const written = (): SavedAnalysisAnnotations => ({ created: 1, skipped: 0, failed: 0, unprocessed: 0, warnings: [] })

function fixture() {
  const prefs = new Map<string, unknown>([
    [AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false],
    ['extensions.jadenseInZotero.token', browserAccount('synthetic')],
    ['extensions.jadenseInZotero.paperAnalysisModel', JSON.stringify({ route: 'jadense', selection: { kind: 'model', modelId: 'fixture' } })],
  ])
  const host = { Prefs: { get: (k: string) => prefs.get(k), set: (k: string, v: unknown) => { prefs.set(k, v) } } }
  const files = new Map<string, string>()
  let fail = (_task: AnalysisTask) => false
  const io = {
    makeDirectory: async () => {},
    getChildren: async () => [...files.keys()],
    readUTF8: async (p: string) => files.get(p)!,
    writeUTF8: async (p: string, text: string) => { if (fail(JSON.parse(text))) throw new Error('Synthetic full disk'); files.set(p, text) },
  }
  const paths = { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/'), filename: (p: string) => p.split('/').at(-1)! }
  const store = () => new AnalysisTaskStore(io, paths)
  const context = vi.fn(async () => ({ account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense' as const }))
  return { host, files, store, context, fail: (v: typeof fail) => { fail = v } }
}
const services = () => ({ readPdf: vi.fn(async () => structuredClone(pdf)), validateSource: vi.fn(async () => ({}) as never), send: vi.fn<(i: TextChatSendInput) => Promise<string>>(async () => complete), saveAnnotations: vi.fn(async () => written()) })

it('bounds empty batches, recovers section-only summaries without extra requests, and projects local summary recovery', async () => {
  const f1 = fixture(), s1 = services(), t1 = newAnalysisTask(42), st1 = f1.store()
  s1.send.mockResolvedValue('{"summary":"","sections":[],"annotations":[]}')
  const run1 = () => runIndependentPaperAnalysis({ zotero: f1.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t1, checkpoint: v => st1.save(v), services: s1 })
  expect((await run1()).continuation).toBe('waiting')
  expect((await run1()).continuation).toBe('waiting')
  expect((await run1()).continuation).toBe('needs_action')
  expect(s1.send).toHaveBeenCalledTimes(3); expect(s1.saveAnnotations).not.toHaveBeenCalled()

  const f2 = fixture(), s2 = services(), t2 = newAnalysisTask(42), st2 = f2.store()
  s2.send.mockResolvedValueOnce(JSON.stringify({ sections: [{ category: 'claim', summary: 'Retained claim' }], annotations: [] }))
  const r2 = await runIndependentPaperAnalysis({ zotero: f2.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t2, checkpoint: v => st2.save(v), services: s2 })
  expect(r2.continuation).toBeUndefined(); expect(r2.record.summary).toBe('Retained claim'); expect(s2.send).toHaveBeenCalledOnce()

  const f3 = fixture(), s3 = services(), t3 = newAnalysisTask(42), st3 = f3.store()
  const batch = (i: number) => JSON.stringify({ summary: `Finding ${i}`, sections: [{ category: 'evidence', summary: `Evidence ${i}` }], annotations: [{ passageId: `p${i}`, category: 'evidence', comment: `Note ${i}` }] })
  Object.assign(t3, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', status: 'needs_action', generation: 'terminal', snapshot: pdf, response: batch(0), inputPlan: { version: 1, inputTokens: 64, outputTokens: 2048, prompts: ['a', 'b'], results: [batch(0), batch(1)], level: 0, incomplete: true } })
  await st3.save(t3)
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: s3 })
  const rt = new AnalysisRuntime(f3.host, runner, { store: st3, context: f3.context })
  await rt.start(42)
  expect(rt.get(42)).toMatchObject({ busy: false, error: false, resumable: false })
  expect(rt.records()[0].notes).toContain('Finding 1'); expect(s3.send).not.toHaveBeenCalled()
  await rt.dispose()
  const restored = new AnalysisRuntime(f3.host, runner, { store: f3.store(), context: f3.context })
  await restored.ready; expect(restored.get(42)).toMatchObject({ error: false, resumable: false }); await restored.dispose()
})

it('accepts an explicit nothing-missing reply only after a finished repair with usable retained evidence', async () => {
  const f = fixture(), svc = services(), store = f.store(), task = newAnalysisTask(42)
  const confirmation = JSON.stringify({ summary: '', sections: [], annotations: [] })
  const sse = (content: string, finish_reason: string) => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
  const fetchImpl = vi.fn().mockResolvedValueOnce(sse(complete, 'length')).mockResolvedValueOnce(sse(confirmation, 'stop'))
  const run = (current: AnalysisTask) => runIndependentPaperAnalysis({
    zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl,
    task: current, checkpoint: value => store.save(value),
    services: { readPdf: svc.readPdf, validateSource: svc.validateSource, saveAnnotations: svc.saveAnnotations },
  })
  expect((await run(task)).continuation).toBe('waiting')
  expect(task.issue?.code).toBe('STREAM_INCOMPLETE')
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
  const [restored] = await f.store().list()
  const repaired = await run(restored)
  expect(repaired.continuation).toBeUndefined()
  expect(repaired.record.summary).toBe(JSON.parse(complete).summary)
  expect(restored.generation).toBe('complete')
  expect(restored.issue).toBeUndefined()
  expect(restored.repair).toBeUndefined()
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  expect(svc.readPdf).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledWith(expect.anything(), expect.anything(),
    [expect.objectContaining({ passageId: 'p0', text: pdf.passages[0].text })], expect.anything())
})

it('does not treat malformed, ambiguous or unfinished repairs as confirmation', async () => {
  const confirmation = JSON.stringify({ summary: '', sections: [], annotations: [] })
  for (const reply of ['{}', '{"summary":""}', confirmation.slice(0, -1), '{"summary":"","sections":[],"annotations":[],"error":true}', null]) {
    const f = fixture(), svc = services(), task = newAnalysisTask(42)
    svc.send.mockRejectedValueOnce(new RequestExecutionError('Output limit', 'partial', complete))
    if (reply === null) svc.send.mockRejectedValueOnce(new RequestExecutionError('Interrupted again', 'partial', confirmation))
    else svc.send.mockResolvedValueOnce(reply)
    const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, services: svc })
    await run()
    const result = await run()
    expect(result.continuation).toBeDefined()
    expect(result.record.summary).toBe(JSON.parse(complete).summary)
    expect(svc.saveAnnotations).not.toHaveBeenCalled()
  }
})

it('resumes annotation-only and post-generation checkpoint retries locally, and blocks dispatch on initial save failure', async () => {
  const f1 = fixture(), s1 = services()
  s1.saveAnnotations.mockRejectedValueOnce(new Error('Synthetic native failure'))
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: s1 })
  const first = new AnalysisRuntime(f1.host, runner, { store: f1.store(), context: f1.context, retryDelay: 25 })
  await first.start(42); expect(first.get(42)).toMatchObject({ resumable: true, retrying: true }); await first.dispose()
  const next = new AnalysisRuntime(f1.host, runner, { store: f1.store(), context: f1.context })
  await next.restore()
  await vi.waitFor(() => expect(next.get(42)).toMatchObject({ busy: false, resumable: false }))
  expect(s1.send).toHaveBeenCalledOnce(); expect(s1.readPdf).toHaveBeenCalledOnce(); expect(s1.saveAnnotations).toHaveBeenCalledTimes(2)
  await next.dispose()

  const f2 = fixture(), s2 = services()
  f2.fail(task => task.generation === 'complete')
  const rt2 = new AnalysisRuntime(f2.host, input => runIndependentPaperAnalysis({ ...input, services: s2 }), { store: f2.store(), context: f2.context, retryDelay: 60_000 })
  await rt2.start(42); expect(s2.send).toHaveBeenCalledOnce(); expect(s2.saveAnnotations).not.toHaveBeenCalled()
  f2.fail(() => false); await rt2.start(42)
  expect(s2.send).toHaveBeenCalledOnce(); expect(s2.saveAnnotations).toHaveBeenCalledOnce(); await rt2.dispose()

  const f3 = fixture(), s3 = services()
  f3.fail(() => true)
  const rt3 = new AnalysisRuntime(f3.host, input => runIndependentPaperAnalysis({ ...input, services: s3 }), { store: f3.store(), context: f3.context, retryDelay: 60_000 })
  await rt3.start(42); expect(s3.send).not.toHaveBeenCalled(); expect(rt3.get(42)).toMatchObject({ retrying: true, resumable: true }); await rt3.dispose()
})

it('preserves streaming checkpoints on user pause, continues acknowledged cancellation cleanly, and reuses pending operation identity', async () => {
  const f1 = fixture(), s1 = services()
  const inputs: TextChatSendInput[] = []
  s1.send.mockImplementation(async input => {
    inputs.push(input)
    if (inputs.length === 1) {
      input.onTextDelta?.(complete, complete)
      return await new Promise((_res, rej) => input.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true }))
    }
    if (inputs.length === 2) throw new RequestExecutionError('Cancelled', 'cancelled', complete, { code: 'CANCELLED', stage: 'recovery' })
    return JSON.stringify({ summary: '', sections: [{ category: 'method', summary: 'Continued method' }], annotations: [{ passageId: 'p1', category: 'claim', comment: 'Continued note' }] })
  })
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: s1 })
  const first = new AnalysisRuntime(f1.host, runner, { store: f1.store(), context: f1.context, retryDelay: 60_000 })
  const running = first.start(42)
  await vi.waitFor(() => expect([...f1.files.values()].map(t => JSON.parse(t)).some(row => row.response === complete)).toBe(true))
  first.stop(42); await running; await first.dispose()

  const next = new AnalysisRuntime(f1.host, runner, { store: f1.store(), context: f1.context, retryDelay: 60_000 })
  await next.restore()
  expect(next.get(42)).toMatchObject({ busy: false, resumable: true })
  expect(next.records()[0]?.summary).toBe('Retained synthetic summary')
  await next.start(42)
  expect(inputs[1].clientRequestId).toBe(inputs[0].clientRequestId)
  await next.start(42)
  expect(inputs[2].operationId).toBe(`${inputs[0].conversationId}:repair:1`)
  expect(inputs[2].messages[0].text).toContain('Second evidence')
  expect(inputs[2].messages[0].text).not.toContain('First evidence')
  expect(next.records()[0].notes).toContain('Continued note')
  expect(s1.saveAnnotations).toHaveBeenCalledOnce(); await next.dispose()

  const f2 = fixture(), task = newAnalysisTask(42), s2 = services()
  Object.assign(task, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf })
  await f2.store().save(task)
  const rt2 = new AnalysisRuntime(f2.host, input => runIndependentPaperAnalysis({ ...input, services: s2 }), { store: f2.store(), context: f2.context })
  await rt2.start(42)
  expect(s2.send.mock.calls[0][0]).toMatchObject({ clientRequestId: task.requestID, operationId: task.id })
  await rt2.dispose()
  const other = newAnalysisTask(42)
  Object.assign(other, { ...task, id: other.id, requestID: other.requestID, route: 'byok', createdAt: '2099-01-01T00:00:00.000Z' })
  await f2.store().save(other)
  const diffAcc = new AnalysisRuntime(f2.host, input => runIndependentPaperAnalysis({ ...input, services: s2 }), { store: f2.store(), context: async () => ({ account: 'different-owner', configuration: 'synthetic-model', route: 'byok' }) })
  await diffAcc.start(42)
  expect(s2.send.mock.calls[1][0].clientRequestId).not.toBe(s2.send.mock.calls[0][0].clientRequestId)
  await diffAcc.dispose()
})

it('repairs missing partial fields with bounded attempts and guards unknown or terminal cancelled/402 executions', async () => {
  const f1 = fixture(), s1 = services(), t1 = newAnalysisTask(42), st1 = f1.store()
  s1.send.mockRejectedValueOnce(new RequestExecutionError('Partial', 'partial', complete, { code: 'OUTPUT_PARTIAL' }))
    .mockResolvedValueOnce(JSON.stringify({ summary: '', sections: [{ category: 'method', summary: 'New method' }], annotations: [{ passageId: 'p1', category: 'claim', comment: 'New note' }] }))
  const run1 = () => runIndependentPaperAnalysis({ zotero: f1.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t1, checkpoint: v => st1.save(v), services: s1 })
  expect((await run1()).continuation).toBe('waiting')
  const second = await run1()
  expect(second.record.notes).toContain('Retained note'); expect(second.record.notes).toContain('New note')
  expect(s1.send.mock.calls[1][0].messages[0].text).not.toContain('First evidence')

  const f2 = fixture(), s2 = services(), t2 = newAnalysisTask(42), st2 = f2.store()
  s2.send.mockRejectedValue(new RequestExecutionError('Partial', 'partial', complete, { code: 'OUTPUT_PARTIAL' }))
  const run2 = () => runIndependentPaperAnalysis({ zotero: f2.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t2, checkpoint: v => st2.save(v), services: s2 })
  expect((await run2()).continuation).toBe('waiting')
  expect((await run2()).continuation).toBe('waiting')
  expect((await run2()).continuation).toBe('needs_action')
  expect(t2.repair?.attempt).toBe(2)

  const f3 = fixture(), s3 = services(), t3 = newAnalysisTask(42)
  s3.send.mockImplementation(async input => { input.onTextDelta?.(complete, complete); throw new RequestExecutionError('Unknown', 'unknown', complete, { code: 'TEMPORARY_RESULT_UNCONFIRMED' }) })
  expect((await runIndependentPaperAnalysis({ zotero: f3.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t3, checkpoint: v => f3.store().save(v), services: s3 })).continuation).toBe('needs_action')
  expect(t3.generation).toBe('pending'); expect(t3.repair).toBeUndefined()

  for (const { state, status } of [{ state: 'cancelled' as const, status: undefined }, { state: 'failed' as const, status: 402 }]) {
    const f4 = fixture(), s4 = services(), t4 = newAnalysisTask(42), st4 = f4.store(), origId = t4.requestID
    s4.send.mockRejectedValue(new RequestExecutionError('Ended', state, complete, { code: 'EXECUTION_ENDED', ...(status ? { status } : {}) }))
    const run4 = () => runIndependentPaperAnalysis({ zotero: f4.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task: t4, checkpoint: v => st4.save(v), services: s4 })
    expect((await run4()).continuation).toBe('needs_action'); expect(t4.repair).toBeUndefined()
    t4.resumeRequested = true
    expect((await run4()).continuation).toBe('waiting'); expect(t4.previousRequestID).toBe(origId)
  }
})

it('sends a new /v1 request after 429 rate limiting and storage write failures', async () => {
  const f = fixture(), svc = services(), initial = newAnalysisTask(42), bodies: Record<string, unknown>[] = []
  const chat = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
    const body = JSON.parse(String(options?.body)); bodies.push(body)
    expect(String(url)).toContain('/v1/chat/completions'); expect(body).not.toHaveProperty('previousRequestId')
    if (bodies.length === 1) return Response.json({ error: { message: 'Limit', code: 'RATE_LIMIT' } }, { status: 429, headers: { 'retry-after': '1' } })
    return chat(complete)
  })
  const run = (task: AnalysisTask) => { const st = f.store(); return runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl, task, checkpoint: v => st.save(v), services: { readPdf: svc.readPdf, validateSource: svc.validateSource, saveAnnotations: svc.saveAnnotations } }) }
  const originalID = initial.requestID
  f.fail(t => t.requestID !== originalID)
  await expect(run(initial)).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
  f.fail(t => t.generation === 'complete')
  await expect(run((await f.store().list())[0])).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
  f.fail(() => false)
  const result = await run((await f.store().list())[0])
  expect(result.record.summary).toBe('Retained synthetic summary'); expect(bodies).toHaveLength(3); expect(svc.readPdf).toHaveBeenCalledOnce()
})

it('separates cold/hot v3 checkpoints, cancels concurrent chunks, and resumes 402 summaries and no-text chunks without redoing completed chunks', async () => {
  const f = fixture(), hotWrites: number[] = [], disk = new Map<string, string>()
  let snapshotWrites = 0, snapshotRemoved = false
  const coldStore = new AnalysisTaskStore({
    makeDirectory: async () => {}, getChildren: async () => [...disk.keys()], readUTF8: async p => disk.get(p)!,
    writeUTF8: async (p, t) => { if (p.endsWith('.snapshot.json')) snapshotWrites++; else hotWrites.push(t.length); disk.set(p, t) },
    remove: async p => { if (p.endsWith('.snapshot.json')) snapshotRemoved = true; disk.delete(p) },
  }, { profileDir: '/cold-hot', join: (...parts: string[]) => parts.join('/'), filename: p => p.split('/').at(-1)! })
  const longSnapshot: PdfAnalysisSnapshot = {
    itemID: 42, libraryID: 1, itemKey: 'PDF42', title: 'Long Paper', metadata: { title: 'Long Paper', authors: ['Ada'] },
    passages: Array.from({ length: 600 }, (_, i) => ({ id: `p${i}`, text: `Passage ${i} with detailed academic findings across pages. `.repeat(3), pageIndex: Math.floor(i / 20), pageLabel: String(Math.floor(i / 20) + 1), position: { pageIndex: Math.floor(i / 20), rects: [[10, 20, 400, 35]] }, sortIndex: String(i).padStart(5, '0') })),
    coverage: { pagesRead: 30, totalPages: 30, limited: false, pageNumbers: Array.from({ length: 30 }, (_, i) => i + 1), warnings: [] },
  }
  f.host.Prefs.set(AI_LANGUAGE_PREF, 'ja')
  let activeChunks = 0
  const s1 = services()
  s1.readPdf.mockResolvedValue(longSnapshot)
  s1.send.mockImplementation(async input => { activeChunks++; return await new Promise((_r, rej) => input.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true })) })
  const rt1 = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: s1 }), { store: coldStore, context: f.context })
  const pending = rt1.start(42)
  await vi.waitFor(() => expect(activeChunks).toBe(2))
  rt1.stop(42, 'user'); await pending
  expect((await coldStore.list())[0]).toMatchObject({ outputLanguage: 'ja', inputPlan: { outputLanguage: 'ja' } })
  f.host.Prefs.set(AI_LANGUAGE_PREF, 'ko')
  expect(snapshotWrites).toBe(1); expect(Math.max(...hotWrites)).toBeLessThan(20_000)
  expect(s1.send.mock.calls.every(([i]) => i.signal?.aborted)).toBe(true)
  s1.send.mockImplementation(async input => input.messages[0].text.startsWith('Combine ALL') ? '{"summary":"Final global summary","sections":[],"annotations":[]}' : '{"summary":"Chunk","sections":[],"annotations":[{"passageId":"p0","category":"claim","comment":"Note"}]}')
  await rt1.start(42)
  expect(snapshotRemoved).toBe(true)
  expect(rt1.records()[0]?.outputLanguage).toBe('ja')
  for (const [request] of s1.send.mock.calls) expect(request.messages[0].text).toContain(modelLanguageName('ja'))
  await rt1.dispose()

  const f2 = fixture(), s2 = services(), t2 = newAnalysisTask(42)
  Object.assign(t2, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf, stage: 'generating', inputPlan: { version: 3, inputTokens: 8000, outputTokens: 2000, prompts: [], results: [], level: 0, chunks: [0, 1].map(i => ({ index: i, ranges: [{ start: i, end: i }], pageStart: i + 1, pageEnd: i + 1, requestID: `c-${i}`, operationID: `c-${i}`, generation: 'complete' as const, summary: `Chunk ${i}`, sections: [{ category: 'claim' as const, summary: `E${i}` }], annotations: [] })) } })
  await f2.store().save(t2)
  let summaryAttempts = 0
  s2.send.mockImplementation(async input => {
    if (!input.messages[0].text.startsWith('Combine ALL')) throw new Error('completed chunks must not rerun')
    if (++summaryAttempts === 1) throw new RequestExecutionError('余额不足', 'failed', '', { code: 'POINTS_INSUFFICIENT', status: 402 })
    return '{"summary":"Final global summary","sections":[],"annotations":[]}'
  })
  const rt2 = new AnalysisRuntime(f2.host, input => runIndependentPaperAnalysis({ ...input, services: s2 }), { store: f2.store(), context: f2.context, retryDelay: 60_000 })
  await rt2.start(42); expect(rt2.get(42)).toMatchObject({ error: true, resumable: true })
  await rt2.start(42); expect(summaryAttempts).toBe(2); expect(rt2.records()[0]?.summary).toBe('Final global summary'); await rt2.dispose()

  const f3 = fixture(), s3 = services(), t3 = newAnalysisTask(42)
  Object.assign(t3, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf, stage: 'generating', inputPlan: { version: 3, inputTokens: 8000, outputTokens: 2000, prompts: [], results: [], level: 0, chunks: [0, 1].map(i => ({ index: i, ranges: [{ start: i, end: i }], pageStart: i + 1, pageEnd: i + 1, requestID: `c-${i}`, operationID: `c-${i}`, generation: i === 0 ? 'complete' as const : 'new' as const, ...(i === 0 ? { summary: 'Done', sections: [{ category: 'claim' as const, summary: 'Existing' }], annotations: [] } : {}) })) } })
  await f3.store().save(t3)
  const sent: TextChatSendInput[] = []
  s3.send.mockImplementation(async input => {
    sent.push(input)
    if (sent.length === 1) throw Object.assign(new Error('No text'), { code: 'ANALYSIS_NO_TEXT', stage: 'stream' })
    return input.messages[0].text.startsWith('Combine ALL') ? '{"summary":"Final","sections":[],"annotations":[]}' : '{"summary":"Second","sections":[],"annotations":[]}'
  })
  const rt3 = new AnalysisRuntime(f3.host, input => runIndependentPaperAnalysis({ ...input, services: s3 }), { store: f3.store(), context: f3.context })
  await rt3.start(42)
  expect((await f3.store().list())[0]?.inputPlan?.chunks?.map(c => c.generation)).toEqual(['complete', 'terminal'])
  await rt3.start(42)
  expect(sent[1].clientRequestId).not.toBe(sent[0].clientRequestId); expect(sent[1].operationId).toContain(':resume:')
  expect(rt3.get(42)).toMatchObject({ error: false, resumable: false }); await rt3.dispose()
})
