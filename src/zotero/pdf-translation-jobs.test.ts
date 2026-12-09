import { browserAccount } from "../../test/browser-account"
/** 任务身份与真实状态流回归；仅替换宿主 I/O 和排版进程。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { PDFTranslationJobs } from './pdf-translation-jobs'
import { preparePDFEngine, runPDFWorker } from './pdf-translation-runtime'
import type { ZoteroLike } from './runtime'
import { translateMachineText } from '@/chat/machine-translation'
import { stopTranslationScheduler } from '@/chat/translation-queue'
import { requestHash } from '@/chat/request-hash'
import { ByokChatClient } from '@/chat/byok-chat'
import { PDF_ENGINE, PDF_ADAPTER, pdfTaskDirectory } from './pdf-translation-runtime'
import { readPDFTranslationMode, savePDFTranslationMode } from './pdf-translation-policy'

it('persists the default mode in the Zotero global preference branch', () => {
  const prefs = new Map<string, unknown>()
  const host = { Prefs: {
    get: (key: string, global?: boolean) => prefs.get(global ? key : `extensions.zotero.${key}`),
    set: (key: string, value: unknown, global?: boolean) => { prefs.set(global ? key : `extensions.zotero.${key}`, value) },
  } } as ZoteroLike
  savePDFTranslationMode(host, 'full')
  expect(prefs.get('extensions.jadenseInZotero.pdfTranslationMode')).toBe('full')
  expect(readPDFTranslationMode(host)).toBe('full')
})

const ai = vi.hoisted(() => ({ modelId: 'synthetic-model' }))
vi.mock('@/chat/machine-translation', () => ({ translateMachineText: vi.fn(async () => 'translated') }))
vi.mock('./ai-settings', async () => {
  const actual = await vi.importActual<typeof import('./ai-settings')>('./ai-settings')
  return { ...actual, featureModelState: () => ({ ready: true, route: 'jadense' as const, selection: { route: 'jadense' as const, selection: { kind: 'model' as const, modelId: ai.modelId } }, label: '攻玉', issue: '' }) }
})
vi.mock('./pdf-translation-runtime', async original => ({ ...await original<typeof import('./pdf-translation-runtime')>(), preparePDFEngine: vi.fn(async () => {}), checkPDFEngine: vi.fn(async () => {}), runPDFWorker: vi.fn() }))
const files = new Map<string, string>()
let bytes = new Uint8Array([37, 80, 68, 70, 1])
let service = 'google'
let kind = 'machine'
const preferences = new Map<string, unknown>()
const credentialObservers = new Map<string, () => void>()
let mainWindow: { fetch: typeof fetch } = { fetch: vi.fn() }
const host = {
  Items: { get: (id: number) => ({ id, libraryID: 1, key: `PDF${id}`, isPDFAttachment: () => true, getField: () => 'Paper', getFilePathAsync: async () => '/source.pdf' }) },
  Prefs: {
    get: (key: string) => key.endsWith('fullTranslationInterface') ? JSON.stringify({ kind, service }) : preferences.get(key),
    registerObserver: (key: string, callback: () => void) => { credentialObservers.set(key, callback); return key },
    unregisterObserver: (key: string) => credentialObservers.delete(key),
  },
  getMainWindow: () => mainWindow,
} as unknown as ZoteroLike
const chatSSE = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })

beforeEach(() => {
  stopTranslationScheduler(host)
  files.clear(); preferences.clear(); credentialObservers.clear(); kind = 'machine'; bytes = new Uint8Array([37, 80, 68, 70, 1]); service = 'google'; vi.clearAllMocks()
  preferences.set('extensions.jadenseInZotero.translationSpeed', JSON.stringify({ 'https://jadense.cn/v1': { concurrency: 4, rpm: 60_000, batchTokens: 1600 } }))
  vi.mocked(translateMachineText).mockReset().mockResolvedValue('translated')
  ai.modelId = 'synthetic-model'
  mainWindow = { fetch: vi.fn() }
  vi.stubGlobal('PathUtils', { profileDir: '/profile', join: path.posix.join, filename: path.posix.basename })
  vi.stubGlobal('IOUtils', { read: async () => bytes, readUTF8: async (file: string) => { if (!files.has(file)) throw new Error('missing'); return files.get(file)! },
    getChildren: async () => [...new Set([...files.keys()].map(file => path.posix.dirname(file)))], makeDirectory: async () => {}, writeUTF8: async (file: string, value: string) => { files.set(file, value) }, exists: async () => true })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [1], coverage: { total: 2, translated: 2, failed: 0, preserved: 1, failedPages: [] } }))
    await message({ type: 'complete', pages: 2, skipped: [1], extra: true })
  })
})
afterEach(() => vi.useRealTimers())

it('protects a completed PDF version across multiple readers and deletes its generated directory after release', async () => {
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(jobs.isActive(task.id)).toBe(false))
  const io = (globalThis as unknown as { IOUtils: { remove?: unknown; stat?: unknown } }).IOUtils
  const removed = vi.fn(async (directory: string) => { for (const file of [...files.keys()]) if (file.startsWith(directory + '/')) files.delete(file) })
  Object.assign(io, { remove: removed, stat: async () => ({ type: 'directory' }) })
  const first = jobs.retain(task.id), second = jobs.retain(task.id)
  await expect(jobs.delete(task.id)).rejects.toThrow()
  first()
  expect(jobs.canDelete(task.id)).toBe(false)
  second()
  await jobs.delete(task.id)
  expect(jobs.get(task.id)).toBeUndefined()
  expect(removed).toHaveBeenCalledWith(pdfTaskDirectory(task.id), { recursive: true, ignoreAbsent: true })
  expect([...files.keys()].some(path => path.startsWith(pdfTaskDirectory(task.id) + '/'))).toBe(false)
  await jobs.stop()
})

it('rejects a translation task directory replaced by a symlink', async () => {
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(jobs.isActive(task.id)).toBe(false))
  const remove = vi.fn()
  Object.assign((globalThis as unknown as { IOUtils: object }).IOUtils, { remove,
    stat: async (path: string) => ({ type: path === pdfTaskDirectory(task.id) ? 'symlink' : 'directory' }) })
  await expect(jobs.delete(task.id)).rejects.toThrow('Invalid PDF task directory')
  expect(remove).not.toHaveBeenCalled()
  expect(jobs.get(task.id)).toBe(task)
  await jobs.stop()
})

it('dispatches PDF worker text to the saved free service without an AI account', async () => {
  service = 'mymemory'
  const finish = vi.mocked(runPDFWorker).getMockImplementation()!
  vi.mocked(runPDFWorker).mockImplementationOnce(async (...args) => {
    expect(args[1].machine).toBe(true)
    const reply = await args[3]({ type: 'translate', id: 'paragraph', text: 'Source sentence.' })
    expect(reply).toMatchObject({ text: 'translated' })
    await finish(...args)
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status, task.error).toBe('complete'))
  expect(translateMachineText).toHaveBeenCalledWith(expect.objectContaining({ service: 'mymemory', text: 'Source sentence.' }))
  expect(mainWindow.fetch).not.toHaveBeenCalled()
})

it.each([401, 403])('resumes a credential-blocked HTTP %i after token rotation when the model is unchanged', async status => {
  kind = 'ai'
  const initial = browserAccount('synthetic-before')
  preferences.set('extensions.jadenseInZotero.token', initial)
  const chatUrls: string[] = []
  mainWindow.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const href = String(url)
    if (href.endsWith('/api/extension/chat/models')) return new Response(JSON.stringify({ options: [] }), { headers: { 'content-type': 'application/json' } })
    chatUrls.push(href)
    expect(href).toBe('https://jadense.cn/v1/chat/completions')
    if (preferences.get('extensions.jadenseInZotero.token') === initial) {
      return new Response(JSON.stringify({ error: { code: status === 401 ? 'API_KEY_INVALID' : 'insufficient_scope', message: 'expired' } }), { status })
    }
    return chatSSE('translated')
  })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    await message({ type: 'translate', id: 'batch', text: 'input', llm: true })
    const failed = preferences.get('extensions.jadenseInZotero.token') === initial
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 1, translated: failed ? 0 : 1, failed: failed ? 1 : 0, preserved: 0, failedPages: failed ? [0] : [] } }))
    await message({ type: 'complete' })
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.blockedReason).toBe('credentials'))
  expect(task.status).toBe('partial')
  expect(runPDFWorker).toHaveBeenCalledTimes(1)
  const changed = credentialObservers.get('extensions.jadenseInZotero.token')!
  ai.modelId = 'other-model'
  changed()
  await Promise.resolve(); await Promise.resolve()
  expect(runPDFWorker).toHaveBeenCalledTimes(1)
  expect(task.blockedReason).toBe('credentials')
  ai.modelId = 'synthetic-model'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-rotated'))
  changed()
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(vi.mocked(runPDFWorker).mock.calls[1][1].directory).toBe(pdfTaskDirectory(task.id))
  expect(chatUrls).toHaveLength(2)
  await jobs.stop()
  expect(credentialObservers.size).toBe(0)
})

it('does not wake a user-paused task when credentials change', async () => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  task.status = 'error'; task.blockedReason = 'credentials'; task.desiredState = 'paused'
  vi.mocked(runPDFWorker).mockClear()
  credentialObservers.get('extensions.jadenseInZotero.token')!()
  await Promise.resolve(); await Promise.resolve()
  expect(runPDFWorker).not.toHaveBeenCalled()
  await jobs.stop()
})

it('aborts an in-flight request immediately and retries with a new /v1 request', async () => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
  let signal: AbortSignal | undefined
  const send = vi.spyOn(ByokChatClient.prototype, 'send').mockImplementation(input => new Promise((resolve, reject) => {
    signal = input.signal
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))
    if (input.signal?.aborted) abort()
    else input.signal?.addEventListener('abort', abort, { once: true })
    if (input.signal && !input.signal.aborted) input.signal.addEventListener('abort', () => {}, { once: true })
    setTimeout(() => { if (!input.signal?.aborted) resolve('translated') }, 50)
  }))
  try {
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
      const reply = await args[3]({ type: 'translate', id: 'batch', text: 'input', llm: true })
      if (reply && 'error' in reply) return
      await finish(...args)
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(signal?.aborted).toBe(false))
    expect(send).toHaveBeenCalledTimes(1)
    jobs.cancel(task.id)
    expect(signal?.aborted).toBe(true)
    await vi.waitFor(() => expect(task.status).toBe('cancelled'))
    expect(task.desiredState).toBe('paused')
    send.mockClear()
    jobs.retry(task.id)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0][0]).not.toHaveProperty('durableExecution')
    expect(send.mock.calls[0][0]).not.toHaveProperty('previousRequestId')
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    await jobs.stop()
  } finally { send.mockRestore() }
})

it('stops in-flight work on shutdown without a remote cancellation request', async () => {
  kind = 'ai'
  const urls: string[] = []
  mainWindow.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => { urls.push(`${init?.method ?? 'GET'} ${url}`); return chatSSE('translated') })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, _config, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('exit', 'AbortError')), { once: true })
  }))
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalled())
  await jobs.stop()
  expect(task.desiredState).toBe('running')
  expect(task.status).toBe('interrupted')
  expect(urls.some(url => url.includes('/api/chat/temporary') || url.startsWith('DELETE'))).toBe(false)
})

it('keeps the task cache when credentials rotate and resumes in place when the model changes', async () => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-before'))
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  const directory = vi.mocked(runPDFWorker).mock.calls[0][1].directory
  task.status = 'partial'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-after'))
  jobs.retry(task.id)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(vi.mocked(runPDFWorker).mock.calls[1][1].directory).toBe(directory)
  expect((await new PDFTranslationJobs(host).start(1)).id).toBe(task.id)
  const previousSemanticConfiguration = task.semanticConfiguration
  ai.modelId = 'another-model'
  vi.mocked(runPDFWorker).mockClear()
  jobs.retry(task.id)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(task.blockedReason).toBeUndefined()
  expect(task.semanticConfiguration).not.toBe(previousSemanticConfiguration)
  expect(runPDFWorker).toHaveBeenCalledOnce()
  expect(vi.mocked(runPDFWorker).mock.calls[0][1]).toMatchObject({ directory, rebatchPending: true })
})

it('persists a batch timeout and automatically completes remaining batches after a cold restart', async () => {
  vi.useFakeTimers()
  const translated = new Set<string>(), requested: string[] = []
  vi.mocked(translateMachineText).mockImplementation(async input => {
    requested.push(input.text)
    if (input.text === 'second' && requested.filter(text => text === 'second').length <= 4) throw Object.assign(new Error('deadline'), { code: 'TRANSLATION_TIMEOUT' })
    return 'translated'
  })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    for (const text of ['first', 'second', 'third']) {
      if (translated.has(text)) continue
      const reply = await message({ type: 'translate', id: text, text }) as { text?: string }
      if (reply.text) translated.add(text)
    }
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 3, translated: translated.size, failed: 3 - translated.size, preserved: 0, failedPages: [] } }))
    await message({ type: 'complete' })
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  for (const [attempt, delay] of [[1, 15_000], [2, 30_000], [3, 60_000]] as const) {
    await vi.waitFor(() => expect(task.retrying?.second?.attempt).toBe(attempt))
    await vi.advanceTimersByTimeAsync(delay)
  }
  await vi.waitFor(() => expect(task.status).toBe('waiting'))
  expect(requested).toEqual(['first', 'second', 'second', 'second', 'second', 'third'])
  expect(JSON.parse(files.get(path.posix.join(pdfTaskDirectory(task.id), 'task.json'))!)).toMatchObject({ status: 'waiting', desiredState: 'running', recovery: { reason: 'TRANSLATION_TIMEOUT' } })
  jobs.stop()
  const restarted = new PDFTranslationJobs(host)
  await restarted.initialize()
  expect(requested).toEqual(['first', 'second', 'second', 'second', 'second', 'third'])
  await vi.advanceTimersByTimeAsync(15_000)
  await vi.waitFor(() => expect(restarted.get(task.id)?.status).toBe('complete'))
  expect(requested).toEqual(['first', 'second', 'second', 'second', 'second', 'third', 'second'])
  expect(restarted.get(task.id)?.recovery).toBeUndefined()
  restarted.stop()
})

it('keeps user cancellation paused across restart while host exit preserves running intent', async () => {
  vi.useFakeTimers()
  vi.mocked(runPDFWorker).mockImplementation(async (_host, _config, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('exit', 'AbortError')), { once: true })
  }))
  const jobs = new PDFTranslationJobs(host), active = await jobs.start(1), paused = await jobs.start(2)
  await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
  jobs.cancel(paused.id); jobs.stop()
  await vi.waitFor(() => expect(jobs.isActive(paused.id)).toBe(false))
  expect(active.desiredState).toBe('running'); expect(paused.desiredState).toBe('paused')
  expect(JSON.parse(files.get(path.posix.join(pdfTaskDirectory(paused.id), 'task.json'))!).desiredState).toBe('paused')
  vi.mocked(runPDFWorker).mockClear()
  const restarted = new PDFTranslationJobs(host)
  await restarted.initialize()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
  expect(vi.mocked(runPDFWorker).mock.calls[0][1].directory).toBe(pdfTaskDirectory(active.id))
  expect(restarted.get(paused.id)?.desiredState).toBe('paused')
  restarted.stop()
  await vi.waitFor(() => expect(restarted.isActive(active.id)).toBe(false))
})

it('retries PDF rendering locally after failure without allowing another translation request', async () => {
  vi.useFakeTimers()
  vi.mocked(translateMachineText).mockResolvedValue('translated')
  const finish = vi.mocked(runPDFWorker).getMockImplementation()!
  vi.mocked(runPDFWorker).mockImplementationOnce(async (_host, _config, _signal, message) => {
    expect(await message({ type: 'translate', id: 'paid-once', text: 'source' })).toMatchObject({ text: 'translated' })
    await message({ type: 'translation_summary', pending: 0, total: 1, completed: 1 })
    throw Object.assign(new Error('synthetic render failure'), { code: 'PDF_RENDER_FAILED' })
  }).mockImplementationOnce(async (...args) => {
    expect(args[1].renderOnly).toBe(true)
    expect(await args[3]({ type: 'translate', id: 'must-not-send', text: 'source' })).toMatchObject({ error: { code: 'PDF_RENDER_ONLY', stop: true } })
    await finish(...args)
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('waiting'))
  kind = 'ai'
  await vi.advanceTimersByTimeAsync(15_000)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(translateMachineText).toHaveBeenCalledTimes(1)
  expect(mainWindow.fetch).not.toHaveBeenCalled()
  jobs.stop()
})

it('reflows a completed PDF offline using the frozen task and publishes only the new revision', async () => {
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(jobs.isActive(task.id)).toBe(false))
  const previous = task.artifact!, directory = pdfTaskDirectory(task.id)
  kind = 'ai'
  vi.mocked(runPDFWorker).mockImplementationOnce(async (_host, config, _signal, onMessage) => {
    expect(config).toMatchObject({ renderOnly: true, reflowRevision: previous.revision, machine: true, directory })
    expect(await onMessage({ type: 'translate', id: 'forbidden' })).toMatchObject({ error: { code: 'PDF_RENDER_ONLY' } })
    expect(task.artifact).toBe(previous)
    const manifest = path.posix.join(directory, 'artifact.json')
    files.set(manifest, JSON.stringify({ ...JSON.parse(files.get(manifest)!), revision: 'b'.repeat(32) }))
    await onMessage({ type: 'complete' })
  })
  await Promise.all([jobs.reflow(task.id), jobs.reflow(task.id)])
  expect(task.artifact?.revision).toBe('b'.repeat(32))
  expect(translateMachineText).not.toHaveBeenCalled()
  expect(mainWindow.fetch).not.toHaveBeenCalled()
  vi.mocked(runPDFWorker).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'PDF_REFLOW_CACHE' }))
  await expect(jobs.reflow(task.id)).rejects.toThrow(/缓存|passages/u)
  expect(task.artifact?.revision).toBe('b'.repeat(32))
  expect(task.status).toBe('complete')
  await jobs.stop()
})

it('automatically retries an atomic task-save failure before any worker or paid request is dispatched', async () => {
  vi.useFakeTimers()
  const io = globalThis.IOUtils as unknown as { writeUTF8: (path: string, value: string) => Promise<void> }
  const original = io.writeUTF8
  let fail = true
  io.writeUTF8 = async (file, value) => {
    if (fail && JSON.parse(value).status === 'running') { fail = false; throw new Error('synthetic disk unavailable') }
    await original(file, value)
  }
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('waiting'))
  expect(runPDFWorker).not.toHaveBeenCalled(); expect(translateMachineText).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(15_000)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(runPDFWorker).toHaveBeenCalledTimes(1)
  jobs.stop()
})

it('retries only the local completion commit if task metadata cannot be saved after a paid response', async () => {
  vi.useFakeTimers()
  const io = globalThis.IOUtils as unknown as { writeUTF8: (path: string, value: string) => Promise<void> }
  const original = io.writeUTF8
  let fail = true
  io.writeUTF8 = async (file, value) => {
    if (fail && JSON.parse(value).status === 'complete') { fail = false; throw new Error('synthetic final write failure') }
    await original(file, value)
  }
  const finish = vi.mocked(runPDFWorker).getMockImplementation()!
  vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
    await args[3]({ type: 'translate', id: 'paid-once', text: 'source' })
    await finish(...args)
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('waiting'))
  expect(task.completion).toBe('complete')
  await vi.advanceTimersByTimeAsync(15_000)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(runPDFWorker).toHaveBeenCalledTimes(1)
  expect(translateMachineText).toHaveBeenCalledTimes(1)
  jobs.stop()
})

describe('PDF jobs', () => {
  it('keeps task identity and historical bytes in a configured engine folder', async () => {
    const root = '/external/jadense-pdf-translation', marker = 'test-marker'
    preferences.set('extensions.jadenseInZotero.pdfEngineStorage', JSON.stringify({ version: 1, parent: '/external', marker }))
    files.set(path.posix.join(root, '.jadense-storage-id'), marker)
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(files.has(path.posix.join(root, 'tasks', task.id, 'task.json'))).toBe(true)
    expect(files.has(path.posix.join('/profile/jadense-pdf-translation', 'tasks', task.id, 'task.json'))).toBe(false)
    const restored = new PDFTranslationJobs(host)
    await restored.loadHistory()
    expect(restored.get(task.id)?.id).toBe(task.id)
    await expect(restored.bytes(task.id)).resolves.toEqual(bytes)
  })
  it('freezes the formula policy per task and keeps legacy retry inputs unchanged', async () => {
    const first = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    expect(first.formulaPolicy).toBe('math-fonts-v1')
    expect(vi.mocked(runPDFWorker).mock.calls[0][1].formulaPolicy).toBe('math-fonts-v1')
    const manifest = path.posix.join(pdfTaskDirectory(first.id), 'task.json')
    const saved = JSON.parse(files.get(manifest)!)
    delete saved.formulaPolicy
    saved.status = 'partial'
    files.set(manifest, JSON.stringify(saved))
    const jobs = new PDFTranslationJobs(host)
    await jobs.loadHistory()
    expect(jobs.get(first.id)?.formulaPolicy).toBeUndefined()
    vi.mocked(runPDFWorker).mockClear()
    jobs.retry(first.id)
    await vi.waitFor(() => expect(vi.mocked(runPDFWorker)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(runPDFWorker).mock.calls[0][1].formulaPolicy).toBeUndefined()
    await vi.waitFor(() => expect(jobs.get(first.id)?.status).toBe('complete'))
  })
  it('persists recovery categories without confusing repeated attempts with final coverage', async () => {
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementationOnce(async (...args) => {
      await args[3]({ type: 'passage_failure', category: 'OUTPUT_FAILED', missing: 34, extra: true })
      await args[3]({ type: 'passage_failure', category: 'placeholder_mismatch', missing: 6 })
      await args[3]({ type: 'passage_failure', category: 'placeholder_mismatch', missing: 2 })
      await args[3]({ type: 'passage_failure', category: 'invalid_output', missing: 'broken' })
      await finish(...args)
    })
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(task.failureCounts).toEqual({ OUTPUT_FAILED: 34, PLACEHOLDER_MISMATCH: 8 })
    expect(task.coverage?.failed).toBe(0)
    const restored = await new PDFTranslationJobs(host).start(1)
    expect(restored.failureCounts).toEqual(task.failureCounts)
  })
  it('opens saved output after configuration changes without consulting the provider or starting work', async () => {
    const first = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    service = 'bing'; vi.clearAllMocks()
    const restored = new PDFTranslationJobs(host)
    expect((await restored.openOrStart(1)).id).toBe(first.id)
    expect(runPDFWorker).not.toHaveBeenCalled()
    expect(preparePDFEngine).not.toHaveBeenCalled()
    const fresh = await restored.start(1, 'concise', true)
    expect(fresh.id).not.toBe(first.id)
    await vi.waitFor(() => expect(fresh.status).toBe('complete'))
    expect(restored.get(first.id)?.status).toBe('complete')
  })
  it('preserves both versions when explicitly retranslating with identical settings', async () => {
    const jobs = new PDFTranslationJobs(host), first = await jobs.start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    const second = await jobs.start(1, first.mode, true)
    await vi.waitFor(() => expect(second.status).toBe('complete'))
    expect(second.id).not.toBe(first.id)
    expect((await new PDFTranslationJobs(host).openOrStart(1)).id).toBe(second.id)
    expect(files.has(path.posix.join(pdfTaskDirectory(first.id), 'task.json'))).toBe(true)
  })
  it('does not reuse another attachment or an altered source PDF', async () => {
    const jobs = new PDFTranslationJobs(host), first = await jobs.start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    const other = await jobs.openOrStart(2)
    expect(other.id).not.toBe(first.id)
    await vi.waitFor(() => expect(other.status).toBe('complete'))
    bytes = new Uint8Array([37, 80, 68, 70, 2])
    const changed = await jobs.openOrStart(1)
    expect(changed.id).not.toBe(first.id)
    await vi.waitFor(() => expect(changed.status).toBe('complete'))
  })
  it('publishes a readable intermediate artifact before completion and keeps it after engine failure', async () => {
    let release!: () => void
    vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'b'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 1, failed: 1, preserved: 0, failedPages: [1] } }))
      await message({ type: 'artifact' })
      await new Promise<void>(resolve => { release = resolve })
      throw new Error('engine interrupted')
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(task.status).toBe('running')
    expect(jobs.hasOutput(task)).toBe(true)
    await expect(jobs.bytes(task.id)).resolves.toEqual(bytes)
    release()
    await vi.waitFor(() => expect(task.status).toBe('error'))
    expect(task.artifact?.coverage?.translated).toBe(1)
  })

  it('keeps v3 artifacts readable but prevents retry with a different batch identity', async () => {
    kind = 'ai'
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(task.strategy).toBe(PDF_ADAPTER)
    const oldID = 'd'.repeat(64), oldDirectory = pdfTaskDirectory(oldID)
    files.set(path.posix.join(oldDirectory, 'task.json'), JSON.stringify({ ...task, id: oldID, strategy: 'readable-v3', status: 'partial' }))
    files.set(path.posix.join(oldDirectory, 'artifact.json'), files.get(path.posix.join(pdfTaskDirectory(task.id), 'artifact.json'))!)
    const jobs = new PDFTranslationJobs(host)
    await jobs.loadHistory()
    await expect(jobs.bytes(oldID)).resolves.toEqual(bytes)
    vi.clearAllMocks()
    jobs.retry(oldID)
    await vi.waitFor(() => expect(jobs.get(oldID)?.status).toBe('error'))
    expect(jobs.get(oldID)?.error).toMatch(/策略已更新|strategy changed/)
    expect(runPDFWorker).not.toHaveBeenCalled()
    expect(preparePDFEngine).not.toHaveBeenCalled()
    await expect(jobs.bytes(oldID)).resolves.toEqual(bytes)
  })

  it('persists numeric batch summaries and tolerates absent or malformed optional metrics', async () => {
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
      const message = args[3]
      await message({ type: 'translation_summary', batchRows: null, batchEndReasons: 'unknown' })
      await message({ type: 'translation_summary', batchRows: [12, 2, 'private', -1], batchTokens: [1500, 200], batchEndReasons: { source: 1, end: 1, output: 'private', future: 'private' } })
      return finish(...args)
    })
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(task.summary).toMatchObject({ batchRows: [12, 2], batchEndReasons: { source: 1, output: 0, context: 0, end: 1 } })
    expect(JSON.stringify(task.summary)).not.toContain('private')
  })
  it('loads all historical versions without current configuration or generation and contains corrupt records', async () => {
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    const otherID = 'b'.repeat(64), brokenID = 'c'.repeat(64)
    files.set(path.posix.join(pdfTaskDirectory(otherID), 'task.json'), JSON.stringify({ ...task, id: otherID, createdAt: undefined, status: 'running', future: true }))
    files.set(path.posix.join(pdfTaskDirectory(brokenID), 'task.json'), '{broken')
    service = 'bing'; vi.clearAllMocks()
    const restored = new PDFTranslationJobs(host)
    await restored.loadHistory()
    expect(restored.list()).toHaveLength(2)
    expect(restored.get(task.id)).toMatchObject({ status: 'complete', createdAt: task.createdAt })
    expect(restored.get(otherID)).toMatchObject({ status: 'interrupted', future: true })
    expect(restored.get(otherID)?.createdAt).toBeUndefined()
    await expect(restored.bytes(task.id)).resolves.toEqual(bytes)
    expect(preparePDFEngine).not.toHaveBeenCalled(); expect(runPDFWorker).not.toHaveBeenCalled()
    Object.assign(globalThis.IOUtils, { exists: async (file: string) => !file.endsWith('dual.pdf') })
    const missing = new PDFTranslationJobs(host); await missing.loadHistory()
    expect(missing.get(task.id)?.status).toBe('interrupted')
    await expect(missing.bytes(task.id)).rejects.toThrow('not complete')
  })

  it('keeps AI artifacts across folder sync and speed changes, but versions batch capacity', async () => {
    kind = 'ai'
    preferences.set('extensions.jadenseInZotero.baseUrl', 'http://127.0.0.1:1234')
    const first = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    preferences.set('extensions.jadenseInZotero.defaultFolderId', 'another-folder')
    preferences.set('extensions.jadenseInZotero.translationSpeed', JSON.stringify({ 'http://127.0.0.1:1234': { concurrency: 1, rpm: 5, batchTokens: 1600 } }))
    service = 'bing'
    const reused = await new PDFTranslationJobs(host).start(1)
    expect(reused.id).toBe(first.id); expect(reused.status).toBe('complete')
    preferences.set('extensions.jadenseInZotero.translationSpeed', JSON.stringify({ 'http://127.0.0.1:1234': { batchTokens: 800 } }))
    expect((await new PDFTranslationJobs(host).start(1)).id).toBe(first.id)
    expect(first.budget).toMatchObject({ contextWindow: 131072, policy: 'context-v2' })
    preferences.set('extensions.jadenseInZotero.readingTranslationBudgets', JSON.stringify({ pdf: 65536, simple: 262144 }))
    const changed = await new PDFTranslationJobs(host).start(1)
    expect(changed.id).not.toBe(first.id)
    await vi.waitFor(() => expect(changed.status).toBe('complete'))
  })
  it('reads old completed artifacts and offers an explicit restart for old unfinished work', async () => {
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    const oldID = await requestHash(JSON.stringify([1, 'PDF1', task.fingerprint, task.configuration, task.languages, PDF_ENGINE]))
    files.clear()
    const file = path.posix.join(pdfTaskDirectory(oldID), 'task.json')
    files.set(file, JSON.stringify({ ...task, id: oldID, strategy: undefined, artifact: undefined }))
    vi.clearAllMocks()
    const history = new PDFTranslationJobs(host)
    await history.loadHistory()
    expect(history.get(oldID)?.status).toBe('complete')
    await expect(history.bytes(oldID)).resolves.toEqual(bytes)
    expect(runPDFWorker).not.toHaveBeenCalled()
    const next = await history.start(1)
    expect(next.id).not.toBe(oldID)
    await vi.waitFor(() => expect(next.status).toBe('complete'))
  })
  it('deduplicates simultaneous requests and reuses both mode results', async () => {
    const jobs = new PDFTranslationJobs(host)
    const [a, b] = await Promise.all([jobs.start(1), jobs.start(1)])
    expect(a).toBe(b)
    await vi.waitFor(() => expect(a.status).toBe('complete'))
    expect(await jobs.start(1)).toBe(a)
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    expect(a.skipped).toEqual([1])
    expect(a.strategy).toBe('readable-v3') // 传统翻译仍复用原任务身份。
  })
  it('restores completed results without preparing or dispatching', async () => {
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    vi.clearAllMocks()
    const restored = await new PDFTranslationJobs(host).start(1)
    expect(restored.status).toBe('complete')
    expect(preparePDFEngine).not.toHaveBeenCalled()
    expect(runPDFWorker).not.toHaveBeenCalled()
  })
  it('creates a new identity for changed files or configuration', async () => {
    const jobs = new PDFTranslationJobs(host), a = await jobs.start(1)
    await vi.waitFor(() => expect(a.status).toBe('complete'))
    bytes = new Uint8Array([37, 80, 68, 70, 2])
    const b = await jobs.start(1)
    expect(b.id).not.toBe(a.id)
    await expect(jobs.bytes(a.id)).rejects.toThrow('changed')
    await vi.waitFor(() => expect(b.status).toBe('complete'))
    service = 'bing'
    expect((await jobs.start(1)).id).not.toBe(b.id)
  })
  it('keeps mismatched source results out of the complete state', async () => {
    vi.mocked(runPDFWorker).mockImplementation(async () => { bytes = new Uint8Array([8]) })
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('error'))
    expect(task.blockedReason).toBe('source')
    expect(task.error).toMatch(/文件已变化|source PDF has changed/u)
  })
  it('persists failure and requires explicit retry', async () => {
    vi.mocked(runPDFWorker).mockRejectedValueOnce(new Error('process exited'))
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('error'))
    await jobs.start(1)
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    jobs.retry(task.id)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(runPDFWorker).toHaveBeenCalledTimes(2)
  })
  it('restores unfinished manifests as interrupted and preserves additive fields', async () => {
    const task = await new PDFTranslationJobs(host).start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    for (const [key, value] of files) files.set(key, JSON.stringify({ ...JSON.parse(value), status: 'running', future: true }))
    vi.clearAllMocks()
    const restored = await new PDFTranslationJobs(host).start(1)
    expect(restored.status).toBe('interrupted')
    expect(runPDFWorker).not.toHaveBeenCalled()
  })
  it('exports the selected artifact and refuses to overwrite the source PDF', async () => {
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    let destination = '/export.pdf'
    let result = 0
    const copy = vi.fn(async () => {})
    Object.assign(globalThis.IOUtils ?? {}, { copy })
    const init = vi.fn()
    class FilePicker {
      modeSave = 1; returnCancel = 1; init = init; appendFilter() {} async show() { return result }
      get file() { return destination }
    }
    vi.stubGlobal('ChromeUtils', { importESModule: () => ({ FilePicker }) })
    await jobs.export(task.id, 'dual', {} as Window)
    expect(copy).toHaveBeenCalledWith(expect.stringMatching(/dual\.pdf$/u), '/export.pdf')
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ fetch: expect.any(Function) }), expect.any(String), 1)
    destination = '/source.pdf'
    await expect(jobs.export(task.id, 'mono', {} as Window)).rejects.toThrow(/original PDF|原 PDF/u)
    expect(copy).toHaveBeenCalledTimes(1)
    destination = '/mono-export.pdf'
    await jobs.export(task.id, 'mono', {} as Window)
    expect(copy).toHaveBeenLastCalledWith(expect.stringMatching(/mono\.pdf$/u), destination)
    result = 1
    await jobs.export(task.id, 'mono', {} as Window)
    expect(copy).toHaveBeenCalledTimes(2)
  })
  it('stops requests on cancel and keeps retry disabled until the last artifact is saved', async () => {
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    let release!: () => void
    vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
      await new Promise<void>(resolve => {
        args[4]!.addEventListener('abort', () => { release = resolve }, { once: true })
      })
      expect(args[2].aborted).toBe(false)
      await finish(...args)
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
    jobs.cancel(task.id)
    expect(task.stage).toBe('finishing')
    expect(jobs.isActive(task.id)).toBe(true)
    jobs.retry(task.id)
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    release()
    await vi.waitFor(() => expect(jobs.isActive(task.id)).toBe(false))
    expect(task.status).toBe('cancelled')
    expect(jobs.hasOutput(task)).toBe(true)
  })
  it('persists queued work before dispatch and restores it without automatic requests', async () => {
    vi.mocked(runPDFWorker).mockImplementation(async (_host, _config, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true })
    }))
    const jobs = new PDFTranslationJobs(host)
    await jobs.start(1)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
    const queued = await jobs.start(2)
    expect(queued.status).toBe('queued')
    expect((await new PDFTranslationJobs(host).start(2)).status).toBe('interrupted')
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    jobs.stop()
    await vi.waitFor(() => expect(jobs.isActive(queued.id)).toBe(false))
  })
})

it('keeps partial artifacts readable during retry and after retry failure, including cold restart', async () => {
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  const file = path.posix.join(pdfTaskDirectory(task.id), 'artifact.json')
  const manifest = JSON.parse(files.get(file)!)
  manifest.coverage = { total: 3, translated: 1, failed: 2, preserved: 5, failedPages: [0, 1] }
  files.set(file, JSON.stringify(manifest))
  const restored = new PDFTranslationJobs(host); await restored.loadHistory()
  const partial = restored.get(task.id)!
  expect(partial.status).toBe('partial'); expect(restored.hasOutput(partial)).toBe(true)
  vi.mocked(runPDFWorker).mockRejectedValue(new Error('disk full'))
  restored.retry(partial.id)
  await expect(restored.bytes(partial.id)).resolves.toEqual(bytes)
  await vi.waitFor(() => expect(partial.status).toBe('error'))
  expect(partial.artifact?.revision).toBe(manifest.revision)
  const restarted = new PDFTranslationJobs(host); await restarted.loadHistory()
  await expect(restarted.bytes(partial.id)).resolves.toEqual(bytes)
})
it('isolates modes and ignores optional malformed coverage without trusting artifact paths', async () => {
  const jobs = new PDFTranslationJobs(host), concise = await jobs.start(1), full = await jobs.start(1, 'full')
  await vi.waitFor(() => expect(full.status).toBe('complete'))
  expect(concise.mode).toBe('concise'); expect(full.id).not.toBe(concise.id)
  const file = path.posix.join(pdfTaskDirectory(full.id), 'artifact.json'), manifest = JSON.parse(files.get(file)!)
  files.set(file, JSON.stringify({ ...manifest, coverage: { bad: true }, extra: true }))
  const readable = new PDFTranslationJobs(host); await readable.loadHistory()
  await expect(readable.bytes(full.id)).resolves.toEqual(bytes)
  files.set(file, JSON.stringify({ ...manifest, revision: '../unsafe' }))
  const unsafe = new PDFTranslationJobs(host); await unsafe.loadHistory()
  expect(unsafe.hasOutput(unsafe.get(full.id)!)).toBe(false)
})

it.each([401, 402, 403])('contains HTTP %i without killing layout and stops further requests', async status => {
  vi.mocked(translateMachineText).mockRejectedValueOnce(Object.assign(new Error('provider private body'), { status }))
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    const first = await message({ type: 'translate', id: 'first', text: 'input' })
    expect(first).toMatchObject({ id: 'first', error: { status, stop: true } })
    expect(await message({ type: 'translate', id: 'next', text: 'input' })).toMatchObject({ error: { code: 'DISPATCH_STOPPED' } })
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 0, failed: 2, preserved: 0, failedPages: [0, 1] } }))
    await message({ type: 'complete' })
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('partial'))
  expect(translateMachineText).toHaveBeenCalledTimes(1)
  expect(task.error).not.toContain('private body')
  await expect(jobs.bytes(task.id)).resolves.toEqual(bytes)
})

it.each(['partial', 'failed'] as const)('hands authoritative %s output to the local parser and keeps dispatching other batches', async state => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
  const partial = '[{"id":"p1","output":"translated"},'
  const failure = state === 'partial'
    ? Object.assign(new Error('partial'), { executionState: 'partial' as const, partialText: partial })
    : Object.assign(new Error('failed'), { code: 'REASONING_ONLY', stage: 'stream', executionState: 'failed' as const, partialText: '' })
  const send = vi.spyOn(ByokChatClient.prototype, 'send').mockRejectedValueOnce(failure).mockResolvedValue('next translated')
  try {
    vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
      expect(await message({ type: 'translate', id: 'first', text: 'input', llm: true })).toEqual(state === 'partial' ? { id: 'first', text: partial } : { id: 'first', error: { code: 'OUTPUT_FAILED', stop: false } })
      expect(await message({ type: 'translate', id: 'next', text: 'input', llm: true })).toEqual({ id: 'next', text: 'next translated' })
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2, failed: 0, preserved: 0, failedPages: [] } }))
      await message({ type: 'complete' })
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(send).toHaveBeenCalledTimes(2); expect(task.error).toBeUndefined()
  } finally { send.mockRestore() }
})

it('does not resubmit a cancelled execution until the user retries', async () => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
  const partial = '[{"id":"saved","output":"retained"}]'
  const send = vi.spyOn(ByokChatClient.prototype, 'send')
    .mockRejectedValueOnce(Object.assign(new Error('stopped'), { code: 'OUTPUT_CANCELLED', executionState: 'cancelled', partialText: partial }))
    .mockResolvedValueOnce('translated')
  try {
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    let retrying = false
    vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
      const reply = await args[3]({ type: 'translate', id: 'batch', text: 'input', llm: true })
      expect(reply).toEqual(retrying ? { id: 'batch', text: 'translated' } : { id: 'batch', error: { code: 'OUTPUT_CANCELLED', status: undefined, stop: false } })
      if (!retrying) {
        files.set(path.posix.join(String(args[1].directory), 'artifact.json'), JSON.stringify({ fingerprint: args[1].fingerprint, configuration: args[1].configuration, revision: 'a'.repeat(32), pages: 1, skipped: [], coverage: { total: 1, translated: 0, failed: 1, preserved: 0, failedPages: [0] } }))
        await args[3]({ type: 'complete', pages: 1, skipped: [] })
      } else {
        await finish(...args)
      }
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('partial'))
    expect(send).toHaveBeenCalledTimes(1)
    expect(task.recovery).toBeUndefined()
    retrying = true
    jobs.retry(task.id)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).not.toHaveProperty('previousRequestId')
    await jobs.stop()
  } finally { send.mockRestore() }
})

it('stops one batch on HTTP 402 and resumes only the missing passage with a new /v1 request', async () => {
  kind = 'ai'
  preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
  let funded = false
  const requested: string[] = []
  mainWindow.fetch = vi.fn(async (url: RequestInfo | URL) => {
    expect(String(url)).toBe('https://jadense.cn/v1/chat/completions')
    if (!funded) return new Response(JSON.stringify({ error: { code: 'POINTS_INSUFFICIENT', message: 'private balance' } }), { status: 402 })
    return chatSSE('next translated')
  })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    const passages = funded ? ['missing'] : ['done', 'missing']
    for (const id of passages) {
      requested.push(id)
      await message({ type: 'translate', id, text: id, llm: true })
    }
    const failed = funded ? 0 : 1
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2 - failed, failed, preserved: 0, failedPages: failed ? [1] : [] } }))
    await message({ type: 'complete' })
  })
  const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
  await vi.waitFor(() => expect(task.status).toBe('partial'))
  expect(task.error).toContain('余额不足')
  expect(task.error).not.toContain('private')
  expect(requested).toEqual(['done', 'missing'])
  expect(mainWindow.fetch).toHaveBeenCalledTimes(1)
  funded = true
  jobs.retry(task.id)
  await vi.waitFor(() => expect(task.status).toBe('complete'))
  expect(requested).toEqual(['done', 'missing', 'missing'])
  expect(mainWindow.fetch).toHaveBeenCalledTimes(2)
  await jobs.stop()
})

it.each([429, 503])('automatically resumes HTTP %i and continues the next passage', async status => {
  vi.useFakeTimers()
  try {
    vi.mocked(translateMachineText).mockRejectedValueOnce(Object.assign(new Error('busy'), { status, retryAfter: '0' }))
    vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
      expect(await message({ type: 'translate', id: 'first', text: 'input' })).toEqual({ id: 'first', text: 'translated' })
      expect(await message({ type: 'translate', id: 'next', text: 'input' })).toEqual({ id: 'next', text: 'translated' })
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2, failed: 0, preserved: 0, failedPages: [] } }))
      await message({ type: 'complete' })
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(Object.keys(task.retrying ?? {})).toEqual(['first']))
    await vi.advanceTimersByTimeAsync(15_000)
    await vi.waitFor(() => expect(task.status).toBe('complete'), { timeout: 5000 })
    expect(task.retrying).toEqual({}); expect(task.error).toBeUndefined()
    expect(translateMachineText).toHaveBeenCalledTimes(3)
  } finally { vi.useRealTimers() }
})
