import { browserAccount } from "../../test/browser-account"
/** 真实运行时/runner/磁盘格式的故障注入；模型、PDF 和 Zotero 原生写入使用合成边界。 */
import { afterEach, expect, it, vi } from 'vitest'
// 本文件只注入执行/磁盘故障；目录冷启动和断网由容量接缝测试覆盖，不访问公网元数据。
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))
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
const pdf: PdfAnalysisSnapshot = { itemID: 42, libraryID: 1, itemKey: 'PDF42', title: 'Fixture', metadata: { title: 'Fixture', authors: [] },
  passages: [
    { id: 'p0', text: 'First evidence', pageIndex: 0, pageLabel: '1', position: { pageIndex: 0, rects: [[1, 2, 3, 4]] }, sortIndex: '00000|00000|00000' },
    { id: 'p1', text: 'Second evidence', pageIndex: 0, pageLabel: '1', position: { pageIndex: 0, rects: [[2, 3, 4, 5]] }, sortIndex: '00000|00001|00000' }],
  coverage: { pagesRead: 1, totalPages: 1, limited: false, pageNumbers: [1], warnings: [] } }
const complete = JSON.stringify({ summary: 'Retained synthetic summary', sections: [{ category: 'claim', summary: 'Retained claim' }], annotations: [{ passageId: 'p0', category: 'claim', comment: 'Retained note' }] })
const written = (): SavedAnalysisAnnotations => ({ created: 1, skipped: 0, failed: 0, unprocessed: 0, warnings: [] })

it('does not advance an empty batch or reset the repair limit when no readable content was returned', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  svc.send.mockResolvedValue('{"summary":"","sections":[],"annotations":[]}')
  const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => store.save(value), services: svc })
  expect((await run()).continuation).toBe('waiting')
  expect((await run()).continuation).toBe('waiting')
  expect((await run()).continuation).toBe('needs_action')
  expect(task.inputPlan?.results).toHaveLength(0)
  expect(svc.send).toHaveBeenCalledTimes(3)
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
})
function fixture() {
  const prefs = new Map<string, unknown>([[AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false], ['extensions.jadenseInZotero.token', browserAccount('synthetic')],
    ['extensions.jadenseInZotero.paperAnalysisModel', JSON.stringify({ route: 'jadense', selection: { kind: 'model', modelId: 'fixture' } })]])
  const host = { Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => { prefs.set(key, value) } } }
  const files = new Map<string, string>()
  let fail = (_task: AnalysisTask) => false
  const io = { makeDirectory: async () => {}, getChildren: async () => [...files.keys()], readUTF8: async (path: string) => files.get(path)!,
    writeUTF8: async (path: string, text: string) => { if (fail(JSON.parse(text))) throw new Error('Synthetic full disk'); files.set(path, text) } }
  const paths = { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1)! }
  const store = () => new AnalysisTaskStore(io, paths)
  const context = vi.fn(async () => ({ account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense' as const }))
  return { host, files, store, context, fail: (value: typeof fail) => { fail = value } }
}
function services() {
  return { readPdf: vi.fn(async () => structuredClone(pdf)), validateSource: vi.fn(async () => ({}) as never), send: vi.fn<(input: TextChatSendInput) => Promise<string>>(async () => complete),
    saveAnnotations: vi.fn(async () => written()) }
}

it('projects locally completed summary recovery as success in the runtime, including after restart', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  const batch = (index: number) => JSON.stringify({ summary: `Finding ${index}`, sections: [{ category: 'evidence', summary: `Evidence ${index}` }], annotations: [{ passageId: `p${index}`, category: 'evidence', comment: `Note ${index}` }] })
  Object.assign(task, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', status: 'needs_action', generation: 'terminal', snapshot: pdf, response: batch(0),
    inputPlan: { version: 1, inputTokens: 64, outputTokens: 2048, prompts: ['a', 'b'], results: [batch(0), batch(1)], level: 0, incomplete: true } })
  await store.save(task)
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: svc })
  const runtime = new AnalysisRuntime(f.host, runner, { store, context: f.context })
  await runtime.start(42)
  expect(runtime.get(42)).toMatchObject({ busy: false, error: false, resumable: false, retrying: false })
  expect(runtime.records()[0].notes).toContain('Finding 1')
  expect(runtime.records()[0].warnings).toEqual([])
  expect(svc.send).not.toHaveBeenCalled()
  await runtime.dispose()
  const restored = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context })
  await restored.ready
  expect(restored.get(42)).toMatchObject({ busy: false, error: false, resumable: false })
  await restored.dispose()
})

it('resumes only annotation work after failure, including a new runtime using the same disk', async () => {
  const f = fixture(), svc = services()
  svc.saveAnnotations.mockRejectedValueOnce(new Error('Synthetic native failure'))
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: svc })
  const first = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context, retryDelay: 25 })
  await first.start(42)
  expect(first.get(42)).toMatchObject({ resumable: true, retrying: true })
  await first.dispose()
  const next = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context })
  await next.restore()
  await vi.waitFor(() => expect(next.get(42)).toMatchObject({ busy: false, resumable: false }))
  expect(svc.send).toHaveBeenCalledOnce()
  expect(svc.readPdf).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledTimes(2)
  expect(f.context).toHaveBeenCalledOnce() // 纯本地补写不依赖账号网络。
  expect(next.records()).toHaveLength(1)
  next.dispose()
})

it('retains a complete generation in memory through checkpoint failure and only retries saving', async () => {
  const f = fixture(), svc = services()
  f.fail(task => task.generation === 'complete')
  const runtime = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context, retryDelay: 60_000 })
  await runtime.start(42)
  expect(svc.send).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
  f.fail(() => false)
  await runtime.start(42)
  expect(svc.send).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledOnce()
  expect(runtime.records()[0]?.summary).toBe('Retained synthetic summary')
  runtime.dispose()
})

it('does not dispatch a model while initial task identity cannot be saved', async () => {
  const f = fixture(), svc = services()
  f.fail(() => true)
  const runtime = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context, retryDelay: 60_000 })
  await runtime.start(42)
  expect(svc.send).not.toHaveBeenCalled()
  expect(runtime.get(42)).toMatchObject({ retrying: true, resumable: true })
  runtime.dispose()
})

it('writes a streaming checkpoint and preserves an explicit user pause across restart', async () => {
  const f = fixture(), svc = services()
  let began = false
  svc.send.mockImplementation(async input => {
    input.onTextDelta?.(complete, complete); began = true
    return await new Promise((_resolve, reject) => input.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
  })
  const first = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context })
  const running = first.start(42)
  await vi.waitFor(() => expect(began).toBe(true))
  await vi.waitFor(() => expect([...f.files.values()].map(text => JSON.parse(text)).some(task => task.response === complete)).toBe(true))
  first.stop(42); await running
  expect(svc.send.mock.calls[0][0].signal?.aborted).toBe(true)
  first.dispose()
  const next = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context })
  await next.restore()
  expect(next.get(42)).toMatchObject({ busy: false, resumable: true })
  expect(svc.send).toHaveBeenCalledOnce()
  expect(next.records()[0]?.summary).toBe('Retained synthetic summary')
  next.dispose()
})

it('continues an acknowledged cancellation only after the user resumes, retaining completed fields', async () => {
  const f = fixture(), svc = services()
  const inputs: TextChatSendInput[] = []
  svc.send.mockImplementation(async input => {
    inputs.push(input)
    if (inputs.length === 1) {
      input.onTextDelta?.(complete, complete)
      return await new Promise((_resolve, reject) => input.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
    }
    if (inputs.length === 2) throw new RequestExecutionError('Cancelled by user', 'cancelled', complete, { code: 'CANCELLED', stage: 'recovery' })
    return JSON.stringify({ summary: '', sections: [{ category: 'method', summary: 'Continued method' }], annotations: [{ passageId: 'p1', category: 'claim', comment: 'Continued note' }] })
  })
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: svc })
  const first = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context, retryDelay: 60_000 })
  const running = first.start(42)
  await vi.waitFor(() => expect(inputs).toHaveLength(1))
  first.stop(42); await running; await first.dispose()
  expect(inputs[0].signal?.aborted).toBe(true)
  expect(inputs[0]).not.toHaveProperty('durableExecution')
  const next = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context, retryDelay: 60_000 })
  await next.restore()
  expect(inputs).toHaveLength(1)
  await next.start(42) // 显式继续先确认原执行 cancelled，不能把整个原任务当作新请求。
  expect(inputs[1].clientRequestId).toBe(inputs[0].clientRequestId)
  expect(next.get(42)).toMatchObject({ resumable: true, retrying: true })
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
  await next.start(42)
  expect(inputs).toHaveLength(3)
  expect(inputs[2].clientRequestId).not.toBe(inputs[0].clientRequestId)
  expect(inputs[2]).not.toHaveProperty('previousRequestId')
  expect(inputs[2].operationId).toBe(`${inputs[0].conversationId}:repair:1`)
  const retained = [...f.files.values()].map(value => JSON.parse(value)).find(row => row.previousRequestID)
  expect(retained?.previousRequestID).toBe(inputs[0].clientRequestId)
  expect(inputs[2].messages[0].text).toContain('Second evidence')
  expect(inputs[2].messages[0].text).not.toContain('First evidence')
  expect(next.records()[0].summary).toBe('Retained synthetic summary')
  expect(next.records()[0].notes).toContain('Continued note')
  expect(svc.readPdf).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledOnce()
  expect(next.get(42)).toMatchObject({ resumable: false })
  await next.dispose()
})

it('keeps the original operation identity on a pending restart and accepts an explicitly continued different account', async () => {
  const f = fixture(), task = newAnalysisTask(42), svc = services()
  Object.assign(task, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf })
  await f.store().save(task)
  const runtime = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context })
  await runtime.start(42)
  expect(svc.send.mock.calls[0][0]).toMatchObject({ clientRequestId: task.requestID, operationId: task.id, conversationId: task.id })
  runtime.dispose()
  const other = newAnalysisTask(42)
  Object.assign(other, { ...task, id: other.id, requestID: other.requestID, route: 'byok', createdAt: '2099-01-01T00:00:00.000Z' })
  await f.store().save(other)
  const blocked = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: async () => ({ account: 'different-owner', configuration: 'synthetic-model', route: 'byok' }) })
  await blocked.start(42)
  expect(svc.send).toHaveBeenCalledTimes(2)
  expect(svc.send.mock.calls[1][0].clientRequestId).not.toBe(svc.send.mock.calls[0][0].clientRequestId)
  expect(blocked.get(42)).toMatchObject({ error: false, resumable: false })
  blocked.dispose()
})

it('repairs only missing fields after authoritative partial output and keeps prior results', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  svc.send.mockRejectedValueOnce(new RequestExecutionError('Synthetic partial', 'partial', complete, { code: 'OUTPUT_PARTIAL' }))
    .mockResolvedValueOnce(JSON.stringify({ summary: '', sections: [{ category: 'method', summary: 'New method' }], annotations: [{ passageId: 'p1', category: 'claim', comment: 'New note' }] }))
  const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => store.save(value), services: svc })
  const first = await run()
  expect(first.record.summary).toBe('Retained synthetic summary')
  expect(first.continuation).toBe('waiting')
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
  const originalRequest = svc.send.mock.calls[0][0].clientRequestId
  const second = await run()
  expect(second.record.summary).toBe('Retained synthetic summary')
  expect(second.record.notes).toContain('Retained note')
  expect(second.record.notes).toContain('New note')
  const repair = svc.send.mock.calls[1][0]
  expect(repair).not.toHaveProperty('previousRequestId')
  expect(task.previousRequestID).toBe(originalRequest)
  expect(repair.operationId).toBe(`${task.id}:repair:1`)
  expect(repair.messages[0].text).toContain('Second evidence')
  expect(repair.messages[0].text).not.toContain('First evidence')
  expect(svc.saveAnnotations).toHaveBeenCalledOnce()
})

it('limits automatic paid repairs while retaining terminal partial output', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  svc.send.mockRejectedValue(new RequestExecutionError('Synthetic partial', 'partial', complete, { code: 'OUTPUT_PARTIAL' }))
  const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => store.save(value), services: svc })
  expect((await run()).continuation).toBe('waiting')
  expect((await run()).continuation).toBe('waiting')
  expect((await run()).continuation).toBe('needs_action')
  expect(task.repair?.attempt).toBe(2)
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
})

it('keeps unknown execution pending and never manufactures a paid repair operation', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42)
  svc.send.mockImplementation(async input => { input.onTextDelta?.(complete, complete); throw new RequestExecutionError('Unknown', 'unknown', complete, { code: 'TEMPORARY_RESULT_UNCONFIRMED' }) })
  const result = await runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => f.store().save(value), services: svc })
  expect(result.continuation).toBe('needs_action')
  expect(task.generation).toBe('pending')
  expect(task.repair).toBeUndefined()
  expect(svc.send).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
})

it.each([
  { state: 'cancelled' as const, status: undefined },
  { state: 'failed' as const, status: 402 },
])('requires explicit continuation for authoritative $state / $status before allocating a repair', async ({ state, status }) => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  svc.send.mockRejectedValue(new RequestExecutionError('Synthetic terminal receipt', state, complete, { code: 'EXECUTION_ENDED', ...(status ? { status } : {}) }))
  const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => store.save(value), services: svc })
  const originalRequest = task.requestID
  expect((await run()).continuation).toBe('needs_action')
  expect(task.repair).toBeUndefined()
  expect(task.requestID).toBe(originalRequest)
  task.resumeRequested = true
  expect((await run()).continuation).toBe('waiting')
  expect(task.repair?.attempt).toBe(1)
  expect(task.previousRequestID).toBe(originalRequest)
  expect(task.resumeRequested).toBe(false)
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
})

it('fills a missing display summary from the existing section without another model request', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42), store = f.store()
  svc.send.mockResolvedValueOnce(JSON.stringify({ sections: [{ category: 'claim', summary: 'Retained claim' }], annotations: [] }))
    .mockResolvedValueOnce('Synthetic malformed repair')
    .mockResolvedValueOnce('{"summary":"Recovered missing summary","sections":[],"annotations":[]}')
  const run = () => runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl: vi.fn(), task, checkpoint: value => store.save(value), services: svc })
  const final = await run()
  expect(final.continuation).toBeUndefined()
  expect(final.record.summary).toBe('Retained claim')
  expect(final.record.notes).toContain('Retained claim')
  expect(svc.send).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).not.toHaveBeenCalled()
})

it('sends a new /v1 request after rate limiting when a cold checkpoint drops the rotated identity', async () => {
  const f = fixture(), svc = services(), initial = newAnalysisTask(42)
  const bodies: Record<string, unknown>[] = []
  const chat = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  const fetchImpl = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
    expect(String(url)).not.toContain('/api/chat/temporary')
    expect(options?.method).not.toBe('HEAD')
    if (options?.method !== 'POST') throw new Error(`unexpected ${options?.method ?? 'GET'} ${url}`)
    const body = JSON.parse(String(options.body))
    bodies.push(body)
    expect(body).not.toHaveProperty('previousRequestId')
    expect(body.model).toBe('fixture')
    expect(String(url)).toContain('/v1/chat/completions')
    if (bodies.length === 1) return Response.json({ error: { message: 'Synthetic limit', code: 'RATE_LIMIT' } }, { status: 429, headers: { 'retry-after': '1' } })
    return chat(complete)
  })
  const run = (task: AnalysisTask) => {
    const store = f.store()
    return runIndependentPaperAnalysis({ zotero: f.host, itemID: 42, signal: new AbortController().signal, fetchImpl, task, checkpoint: value => store.save(value),
      services: { readPdf: svc.readPdf, validateSource: svc.validateSource, saveAnnotations: svc.saveAnnotations } })
  }
  const originalID = initial.requestID
  f.fail(task => task.requestID !== originalID)
  await expect(run(initial)).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
  const afterLimit = (await f.store().list())[0]
  expect(afterLimit.requestID).toBe(originalID)
  f.fail(task => task.generation === 'complete')
  await expect(run(afterLimit)).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
  const afterCompletion = (await f.store().list())[0]
  expect(afterCompletion).toMatchObject({ requestID: originalID, generation: 'pending' })
  expect(bodies).toHaveLength(2)
  f.fail(() => false)
  const result = await run(afterCompletion)
  expect(result.record.summary).toBe('Retained synthetic summary')
  expect(bodies).toHaveLength(3)
  expect(svc.readPdf).toHaveBeenCalledOnce()
  expect(svc.saveAnnotations).toHaveBeenCalledOnce()
})

it('separates cold PDF snapshot from hot checkpoints (<20 KB) and cancels all concurrent pending v3 operations on user stop', async () => {
  const f = fixture()
  const hotWrites: number[] = []
  let snapshotWrites = 0
  let snapshotRemoved = false
  const disk = new Map<string, string>()
  const store = new AnalysisTaskStore({
    makeDirectory: async () => {},
    getChildren: async () => [...disk.keys()],
    readUTF8: async path => disk.get(path)!,
    writeUTF8: async (path, text) => {
      if (path.endsWith('.snapshot.json')) snapshotWrites++
      else hotWrites.push(text.length)
      disk.set(path, text)
    },
    remove: async path => {
      if (path.endsWith('.snapshot.json')) snapshotRemoved = true
      disk.delete(path)
    },
  }, { profileDir: '/cold-hot', join: (...parts: string[]) => parts.join('/'), filename: path => path.split('/').at(-1)! })

  const longSnapshot: PdfAnalysisSnapshot = {
    itemID: 42,
    libraryID: 1,
    itemKey: 'PDF42',
    title: 'Long Paper',
    metadata: { title: 'Long Paper', authors: ['Ada'] },
    passages: Array.from({ length: 600 }, (_, i) => ({
      id: `p${i}`,
      text: `Passage ${i} with detailed academic findings and experimental observations across pages. `.repeat(3),
      pageIndex: Math.floor(i / 20),
      pageLabel: String(Math.floor(i / 20) + 1),
      position: { pageIndex: Math.floor(i / 20), rects: [[10, 20, 400, 35], [10, 40, 380, 55]] },
      sortIndex: String(i).padStart(5, '0'),
    })),
    coverage: { pagesRead: 30, totalPages: 30, limited: false, pageNumbers: Array.from({ length: 30 }, (_, i) => i + 1), warnings: [] },
  }

  let activeChunks = 0
  const svc = services()
  svc.readPdf.mockResolvedValue(longSnapshot)
  svc.send.mockImplementation(async input => {
    activeChunks++
    return await new Promise((_resolve, reject) => {
      input.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
  })

  const runtime = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store, context: f.context })
  const pendingRun = runtime.start(42)
  await vi.waitFor(() => expect(activeChunks).toBe(2))
  runtime.stop(42, 'user')
  await pendingRun

  expect(snapshotWrites).toBe(1)
  expect(hotWrites.length).toBeGreaterThanOrEqual(3)
  expect(Math.max(...hotWrites)).toBeLessThan(20_000)
  expect(svc.send.mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(svc.send.mock.calls.every(([input]) => input.signal?.aborted)).toBe(true)

  // 继续完成后自动清理冷快照文件
  svc.send.mockImplementation(async input => {
    const prompt = input.messages[0].text as string
    if (prompt.startsWith('Combine ALL')) return '{"summary":"Final global summary","sections":[],"annotations":[]}'
    return '{"summary":"Chunk summary","sections":[],"annotations":[{"passageId":"p0","category":"claim","comment":"Note"}]}'
  })
  await runtime.start(42)
  expect(snapshotWrites).toBe(1)
  expect(snapshotRemoved).toBe(true)
  await runtime.dispose()
})

it('continues a 402 summary with a new request and does not redo completed chunks', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42)
  Object.assign(task, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf, stage: 'generating' })
  task.inputPlan = {
    version: 3, inputTokens: 8000, outputTokens: 2000, prompts: [], results: [], level: 0,
    chunks: [0, 1].map(index => ({
      index, ranges: [{ start: index, end: index }], pageStart: index + 1, pageEnd: index + 1,
      requestID: `chunk-${index}`, operationID: `chunk-${index}`, generation: 'complete' as const,
      summary: `Chunk ${index} summary`, sections: [{ category: 'claim' as const, summary: `Evidence ${index}` }], annotations: [],
    })),
  }
  await f.store().save(task)
  const prompts: string[] = []
  let summaryAttempts = 0
  svc.send.mockImplementation(async input => {
    const prompt = input.messages[0].text
    prompts.push(prompt)
    expect(input).not.toHaveProperty('previousRequestId')
    if (!prompt.startsWith('Combine ALL')) throw new Error('completed chunks must not be sent again')
    summaryAttempts += 1
    if (summaryAttempts === 1) throw new RequestExecutionError('余额不足', 'failed', '', { code: 'POINTS_INSUFFICIENT', status: 402 })
    return '{"summary":"Final global summary","sections":[],"annotations":[]}'
  })
  const runner: typeof runIndependentPaperAnalysis = input => runIndependentPaperAnalysis({ ...input, services: svc })
  const runtime = new AnalysisRuntime(f.host, runner, { store: f.store(), context: f.context, retryDelay: 60_000 })
  await runtime.start(42)
  expect(runtime.get(42)).toMatchObject({ busy: false, error: true, resumable: true })
  expect(summaryAttempts).toBe(1)
  const paused = (await f.store().list()).find(row => row.id === task.id)
  expect(paused?.inputPlan?.chunks?.every(chunk => chunk.generation === 'complete')).toBe(true)
  expect(paused?.status).toBe('needs_action')
  await runtime.start(42)
  expect(summaryAttempts).toBe(2)
  expect(prompts.every(prompt => prompt.startsWith('Combine ALL'))).toBe(true)
  expect(runtime.records()[0]?.summary).toBe('Final global summary')
  expect(runtime.get(42)).toMatchObject({ busy: false, error: false, resumable: false })
  await runtime.dispose()
})

it('stops a no-text chunk, preserves completed chunks, and continues only unfinished work with a new identity', async () => {
  const f = fixture(), svc = services(), task = newAnalysisTask(42)
  Object.assign(task, { account: 'synthetic-owner', configuration: 'synthetic-model', route: 'jadense', generation: 'pending', snapshot: pdf, stage: 'generating' })
  task.inputPlan = {
    version: 3, inputTokens: 8000, outputTokens: 2000, prompts: [], results: [], level: 0,
    chunks: [0, 1].map(index => ({
      index, ranges: [{ start: index, end: index }], pageStart: index + 1, pageEnd: index + 1,
      requestID: `chunk-${index}`, operationID: `chunk-${index}`,
      generation: index === 0 ? 'complete' as const : 'new' as const,
      ...(index === 0 ? { summary: 'Completed first chunk', sections: [{ category: 'claim' as const, summary: 'Existing finding' }], annotations: [] } : {}),
    })),
  }
  await f.store().save(task)
  const sent: TextChatSendInput[] = []
  svc.send.mockImplementation(async input => {
    sent.push(input)
    if (sent.length === 1) throw Object.assign(new Error('Synthetic reasoning-only timeout'), { code: 'ANALYSIS_NO_TEXT', stage: 'stream' })
    if (input.messages[0].text.startsWith('Combine ALL')) return '{"summary":"Final global summary","sections":[],"annotations":[]}'
    return '{"summary":"Completed second chunk","sections":[],"annotations":[]}'
  })
  const runtime = new AnalysisRuntime(f.host, input => runIndependentPaperAnalysis({ ...input, services: svc }), { store: f.store(), context: f.context })
  try {
    await runtime.start(42)
    expect(runtime.get(42)).toMatchObject({ error: true, retrying: false, resumable: true })
    expect((await f.store().list())[0]?.inputPlan?.chunks?.map(chunk => chunk.generation)).toEqual(['complete', 'terminal'])
    expect(sent).toHaveLength(1)
    const failedRequestID = sent[0].clientRequestId
    await runtime.start(42)
    expect(sent).toHaveLength(3)
    expect(sent[1].clientRequestId).not.toBe(failedRequestID)
    expect(sent[1].operationId).toContain(':resume:')
    expect(sent[2].messages[0].text.startsWith('Combine ALL')).toBe(true)
    expect(runtime.get(42)).toMatchObject({ busy: false, error: false, resumable: false })
  } finally {
    await runtime.dispose()
  }
})
