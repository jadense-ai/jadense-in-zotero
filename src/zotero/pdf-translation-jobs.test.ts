import { browserAccount } from "../../test/browser-account"
/** 任务身份与真实状态流回归；仅替换宿主 I/O 和排版进程。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { PDFTranslationJobs } from './pdf-translation-jobs'
import { preparePDFEngine, runPDFWorker, PDF_ENGINE, PDF_ADAPTER, pdfTaskDirectory } from './pdf-translation-runtime'
import type { ZoteroLike } from './runtime'
import { translateMachineText } from '@/chat/machine-translation'
import { stopTranslationScheduler } from '@/chat/translation-queue'
import { requestHash } from '@/chat/request-hash'
import { ByokChatClient } from '@/chat/byok-chat'
import { readPDFTranslationMode, savePDFTranslationMode } from './pdf-translation-policy'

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
  vi.stubGlobal('IOUtils', {
    read: async () => bytes,
    readUTF8: async (file: string) => { if (!files.has(file)) throw new Error('missing'); return files.get(file)! },
    getChildren: async () => [...new Set([...files.keys()].map(file => path.posix.dirname(file)))],
    makeDirectory: async () => {},
    writeUTF8: async (file: string, value: string) => { files.set(file, value) },
    exists: async () => true,
  })
  vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
    files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({
      fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [1],
      coverage: { total: 2, translated: 2, failed: 0, preserved: 1, failedPages: [] },
    }))
    await message({ type: 'complete', pages: 2, skipped: [1], extra: true })
  })
})
afterEach(() => vi.useRealTimers())

describe('PDF translation jobs', () => {
  it('persists mode prefs, custom engine storage, frozen formula policy, and sanitized failure/batch metrics', async () => {
    const prefs = new Map<string, unknown>()
    const prefHost = { Prefs: { get: (key: string, global?: boolean) => prefs.get(global ? key : `extensions.zotero.${key}`), set: (key: string, value: unknown, global?: boolean) => { prefs.set(global ? key : `extensions.zotero.${key}`, value) } } } as ZoteroLike
    savePDFTranslationMode(prefHost, 'full')
    expect(prefs.get('extensions.jadenseInZotero.pdfTranslationMode')).toBe('full')
    expect(readPDFTranslationMode(prefHost)).toBe('full')

    const root = '/external/jadense-pdf-translation', marker = 'test-marker'
    preferences.set('extensions.jadenseInZotero.pdfEngineStorage', JSON.stringify({ version: 1, parent: '/external', marker }))
    files.set(path.posix.join(root, '.jadense-storage-id'), marker)
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementationOnce(async (...args) => {
      await args[3]({ type: 'passage_failure', category: 'OUTPUT_FAILED', missing: 34, extra: true })
      await args[3]({ type: 'passage_failure', category: 'placeholder_mismatch', missing: 6 })
      await args[3]({ type: 'passage_failure', category: 'placeholder_mismatch', missing: 2 })
      await args[3]({ type: 'passage_failure', category: 'invalid_output', missing: 'broken' })
      await args[3]({ type: 'translation_summary', batchRows: null, batchEndReasons: 'unknown' })
      await args[3]({ type: 'translation_summary', batchRows: [12, 2, 'private', -1], batchTokens: [1500, 200], batchEndReasons: { source: 1, end: 1, output: 'private', future: 'private' } })
      await finish(...args)
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(files.has(path.posix.join(root, 'tasks', task.id, 'task.json'))).toBe(true)
    expect(task.formulaPolicy).toBe('math-fonts-v1')
    expect(task.failureCounts).toEqual({ OUTPUT_FAILED: 34, PLACEHOLDER_MISMATCH: 8 })
    expect(task.summary).toMatchObject({ batchRows: [12, 2], batchEndReasons: { source: 1, output: 0, context: 0, end: 1 } })
    expect(JSON.stringify(task.summary)).not.toContain('private')

    const manifest = path.posix.join(root, 'tasks', task.id, 'task.json')
    const saved = JSON.parse(files.get(manifest)!)
    delete saved.formulaPolicy; saved.status = 'partial'
    files.set(manifest, JSON.stringify(saved))
    const restored = new PDFTranslationJobs(host)
    await restored.loadHistory()
    expect(restored.get(task.id)?.formulaPolicy).toBeUndefined()
    vi.mocked(runPDFWorker).mockClear()
    restored.retry(task.id)
    await vi.waitFor(() => expect(restored.get(task.id)?.status).toBe('complete'))
    expect(vi.mocked(runPDFWorker).mock.calls[0][1].formulaPolicy).toBeUndefined()
    await jobs.stop(); await restored.stop()
  })

  it('protects retained versions, blocks symlink deletion, and exports artifacts without overwriting source PDF', async () => {
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(jobs.isActive(task.id)).toBe(false))

    let destination = '/export.pdf', result = 0
    const copy = vi.fn(async () => {})
    Object.assign(globalThis.IOUtils ?? {}, { copy })
    class FilePicker { modeSave = 1; returnCancel = 1; init = vi.fn(); appendFilter() {} async show() { return result } get file() { return destination } }
    vi.stubGlobal('ChromeUtils', { importESModule: () => ({ FilePicker }) })
    await jobs.export(task.id, 'dual', {} as Window)
    expect(copy).toHaveBeenCalledWith(expect.stringMatching(/dual\.pdf$/u), '/export.pdf')
    destination = '/source.pdf'
    await expect(jobs.export(task.id, 'mono', {} as Window)).rejects.toThrow()
    destination = '/mono-export.pdf'
    await jobs.export(task.id, 'mono', {} as Window)
    result = 1
    await jobs.export(task.id, 'mono', {} as Window)
    expect(copy).toHaveBeenCalledTimes(2)

    const removed = vi.fn(async (directory: string) => { for (const file of [...files.keys()]) if (file.startsWith(directory + '/')) files.delete(file) })
    Object.assign(globalThis.IOUtils as object, { remove: removed, stat: async (p: string) => ({ type: p === pdfTaskDirectory(task.id) ? 'symlink' : 'directory' }) })
    await expect(jobs.delete(task.id)).rejects.toThrow('Invalid PDF task directory')
    expect(removed).not.toHaveBeenCalled()

    Object.assign(globalThis.IOUtils as object, { stat: async () => ({ type: 'directory' }) })
    const first = jobs.retain(task.id), second = jobs.retain(task.id)
    await expect(jobs.delete(task.id)).rejects.toThrow()
    first(); expect(jobs.canDelete(task.id)).toBe(false)
    second(); await jobs.delete(task.id)
    expect(jobs.get(task.id)).toBeUndefined()
    expect(removed).toHaveBeenCalledWith(pdfTaskDirectory(task.id), { recursive: true, ignoreAbsent: true })
    await jobs.stop()
  })

  it('dispatches free machine services, deduplicates/reuses tasks, isolates attachments/modes/bytes, and rejects unsafe paths', async () => {
    service = 'mymemory'
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementationOnce(async (...args) => {
      expect(args[1].machine).toBe(true)
      expect(await args[3]({ type: 'translate', id: 'paragraph', text: 'Source sentence.' })).toMatchObject({ text: 'translated' })
      await finish(...args)
    })
    const jobs = new PDFTranslationJobs(host)
    const [a, b] = await Promise.all([jobs.start(1), jobs.start(1)])
    expect(a).toBe(b)
    await vi.waitFor(() => expect(a.status).toBe('complete'))
    expect(translateMachineText).toHaveBeenCalledWith(expect.objectContaining({ service: 'mymemory', text: 'Source sentence.' }))
    expect(mainWindow.fetch).not.toHaveBeenCalled()
    expect(a.strategy).toBe('readable-v3')

    service = 'bing'; vi.clearAllMocks()
    const restored = new PDFTranslationJobs(host)
    expect((await restored.openOrStart(1)).id).toBe(a.id)
    expect(runPDFWorker).not.toHaveBeenCalled(); expect(preparePDFEngine).not.toHaveBeenCalled()

    const retranslated = await restored.start(1, a.mode, true)
    await vi.waitFor(() => expect(retranslated.status).toBe('complete'))
    expect(retranslated.id).not.toBe(a.id)
    expect((await new PDFTranslationJobs(host).openOrStart(1)).id).toBe(retranslated.id)
    expect(files.has(path.posix.join(pdfTaskDirectory(a.id), 'task.json'))).toBe(true)

    const full = await restored.start(1, 'full')
    const other = await restored.openOrStart(2)
    await vi.waitFor(() => expect(full.status).toBe('complete'))
    await vi.waitFor(() => expect(other.status).toBe('complete'))
    expect(new Set([a.id, retranslated.id, full.id, other.id]).size).toBe(4)

    const fullManifest = path.posix.join(pdfTaskDirectory(full.id), 'artifact.json')
    const parsedManifest = JSON.parse(files.get(fullManifest)!)
    files.set(fullManifest, JSON.stringify({ ...parsedManifest, coverage: { bad: true }, extra: true }))
    const readable = new PDFTranslationJobs(host); await readable.loadHistory()
    await expect(readable.bytes(full.id)).resolves.toEqual(bytes)
    files.set(fullManifest, JSON.stringify({ ...parsedManifest, revision: '../unsafe' }))
    const unsafe = new PDFTranslationJobs(host); await unsafe.loadHistory()
    expect(unsafe.hasOutput(unsafe.get(full.id)!)).toBe(false)

    bytes = new Uint8Array([37, 80, 68, 70, 2])
    const changed = await restored.start(1)
    expect(changed.id).not.toBe(retranslated.id)
    await expect(restored.bytes(retranslated.id)).rejects.toThrow('changed')
    await vi.waitFor(() => expect(changed.status).toBe('complete'))

    vi.mocked(runPDFWorker).mockImplementationOnce(async () => { bytes = new Uint8Array([8]) })
    const mismatch = await new PDFTranslationJobs(host).start(2)
    await vi.waitFor(() => expect(mismatch.status).toBe('error'))
    expect(mismatch.blockedReason).toBe('source')
    await jobs.stop(); await restored.stop()
  })

  it('keeps intermediate, partial, legacy, and corrupt history artifacts safe and readable', async () => {
    let release!: () => void
    vi.mocked(runPDFWorker).mockImplementationOnce(async (_host, config, _signal, message) => {
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'b'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 1, failed: 1, preserved: 0, failedPages: [1] } }))
      await message({ type: 'artifact' })
      await new Promise<void>(resolve => { release = resolve })
      throw new Error('engine interrupted')
    })
    const jobs = new PDFTranslationJobs(host), inter = await jobs.start(1)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(jobs.hasOutput(inter)).toBe(true)
    await expect(jobs.bytes(inter.id)).resolves.toEqual(bytes)
    release()
    await vi.waitFor(() => expect(inter.status).toBe('error'))
    expect(inter.artifact?.coverage?.translated).toBe(1)

    kind = 'ai'
    const aiTask = await new PDFTranslationJobs(host).start(2)
    await vi.waitFor(() => expect(aiTask.status).toBe('complete'))
    expect(aiTask.strategy).toBe(PDF_ADAPTER)

    const legacyV3 = 'd'.repeat(64), brokenID = 'c'.repeat(64), runningID = 'b'.repeat(64)
    const oldPreStrategy = await requestHash(JSON.stringify([1, 'PDF1', aiTask.fingerprint, aiTask.configuration, aiTask.languages, PDF_ENGINE]))
    files.set(path.posix.join(pdfTaskDirectory(legacyV3), 'task.json'), JSON.stringify({ ...aiTask, id: legacyV3, strategy: 'readable-v3', status: 'partial' }))
    files.set(path.posix.join(pdfTaskDirectory(legacyV3), 'artifact.json'), files.get(path.posix.join(pdfTaskDirectory(aiTask.id), 'artifact.json'))!)
    files.set(path.posix.join(pdfTaskDirectory(runningID), 'task.json'), JSON.stringify({ ...aiTask, id: runningID, status: 'running', future: true }))
    files.set(path.posix.join(pdfTaskDirectory(brokenID), 'task.json'), '{broken')
    files.set(path.posix.join(pdfTaskDirectory(oldPreStrategy), 'task.json'), JSON.stringify({ ...aiTask, id: oldPreStrategy, strategy: undefined, artifact: undefined }))

    vi.clearAllMocks()
    const history = new PDFTranslationJobs(host)
    await history.loadHistory()
    expect(history.get(runningID)).toMatchObject({ status: 'interrupted', future: true })
    expect(history.get(oldPreStrategy)?.status).toBe('complete')
    await expect(history.bytes(legacyV3)).resolves.toEqual(bytes)
    history.retry(legacyV3)
    await vi.waitFor(() => expect(history.get(legacyV3)?.status).toBe('error'))
    expect(runPDFWorker).not.toHaveBeenCalled()

    const partialFile = path.posix.join(pdfTaskDirectory(aiTask.id), 'artifact.json')
    const pManifest = JSON.parse(files.get(partialFile)!)
    pManifest.coverage = { total: 3, translated: 1, failed: 2, preserved: 5, failedPages: [0, 1] }
    files.set(partialFile, JSON.stringify(pManifest))
    const partialJobs = new PDFTranslationJobs(host); await partialJobs.loadHistory()
    expect(partialJobs.get(aiTask.id)?.status).toBe('partial')
    vi.mocked(runPDFWorker).mockRejectedValueOnce(new Error('disk full'))
    partialJobs.retry(aiTask.id)
    await expect(partialJobs.bytes(aiTask.id)).resolves.toEqual(bytes)
    await vi.waitFor(() => expect(partialJobs.get(aiTask.id)?.status).toBe('error'))

    const taskManifest = path.posix.join(pdfTaskDirectory(aiTask.id), 'task.json')
    files.set(taskManifest, JSON.stringify({ ...JSON.parse(files.get(taskManifest)!), status: 'complete' }))
    Object.assign(globalThis.IOUtils, { exists: async (file: string) => !file.endsWith('dual.pdf') })
    const missingPdf = new PDFTranslationJobs(host); await missingPdf.loadHistory()
    expect(missingPdf.get(aiTask.id)?.status).toBe('interrupted')
    await expect(missingPdf.bytes(aiTask.id)).rejects.toThrow('not complete')
    await jobs.stop(); await history.stop(); await partialJobs.stop()
  })

  it('resumes 401/403 after token rotation, ignores paused tasks, preserves cache on model/token updates, and versions budgets', async () => {
    kind = 'ai'
    for (const status of [401, 403] as const) {
      stopTranslationScheduler(host)
      files.clear(); credentialObservers.clear(); vi.mocked(runPDFWorker).mockClear()
      ai.modelId = 'synthetic-model'
      const initial = browserAccount(`synthetic-before-${status}`)
      preferences.set('extensions.jadenseInZotero.token', initial)
      const chatUrls: string[] = []
      mainWindow = { fetch: vi.fn(async (url: RequestInfo | URL) => {
        const href = String(url)
        if (href.endsWith('/api/extension/chat/models')) return new Response(JSON.stringify({ options: [] }), { headers: { 'content-type': 'application/json' } })
        chatUrls.push(href)
        if (preferences.get('extensions.jadenseInZotero.token') === initial) {
          return new Response(JSON.stringify({ error: { code: status === 401 ? 'API_KEY_INVALID' : 'insufficient_scope', message: 'expired' } }), { status })
        }
        return chatSSE('translated')
      }) }
      vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
        await message({ type: 'translate', id: 'batch', text: 'input', llm: true })
        const failed = preferences.get('extensions.jadenseInZotero.token') === initial
        files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 1, translated: failed ? 0 : 1, failed: failed ? 1 : 0, preserved: 0, failedPages: failed ? [0] : [] } }))
        await message({ type: 'complete' })
      })
      const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
      await vi.waitFor(() => {
        expect(task.blockedReason).toBe('credentials')
        expect(task.status).toBe('partial')
      })
      const changed = credentialObservers.get('extensions.jadenseInZotero.token')!
      ai.modelId = 'other-model'; changed(); await Promise.resolve()
      expect(runPDFWorker).toHaveBeenCalledTimes(1)
      ai.modelId = 'synthetic-model'
      preferences.set('extensions.jadenseInZotero.token', browserAccount(`synthetic-rotated-${status}`))
      changed()
      await vi.waitFor(() => expect(task.status).toBe('complete'))
      expect(chatUrls).toHaveLength(2)

      task.status = 'error'; task.blockedReason = 'credentials'; task.desiredState = 'paused'
      vi.mocked(runPDFWorker).mockClear()
      changed(); await Promise.resolve()
      expect(runPDFWorker).not.toHaveBeenCalled()
      await jobs.stop()
      expect(credentialObservers.size).toBe(0)
    }

    files.clear(); vi.mocked(runPDFWorker).mockImplementation(async (_host, config, _signal, message) => {
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2, failed: 0, preserved: 0, failedPages: [] } }))
      await message({ type: 'complete', pages: 2, skipped: [] })
    })
    preferences.set('extensions.jadenseInZotero.baseUrl', 'http://127.0.0.1:1234')
    preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-local', 'http://127.0.0.1:1234'))
    const jobs = new PDFTranslationJobs(host), first = await jobs.start(1)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    const dir = vi.mocked(runPDFWorker).mock.calls[0][1].directory
    preferences.set('extensions.jadenseInZotero.defaultFolderId', 'another-folder')
    preferences.set('extensions.jadenseInZotero.translationSpeed', JSON.stringify({ 'http://127.0.0.1:1234': { concurrency: 1, rpm: 5, batchTokens: 800 } }))
    expect((await new PDFTranslationJobs(host).start(1)).id).toBe(first.id)
    ai.modelId = 'another-model'; vi.mocked(runPDFWorker).mockClear()
    first.status = 'partial'; jobs.retry(first.id)
    await vi.waitFor(() => expect(first.status).toBe('complete'))
    expect(vi.mocked(runPDFWorker).mock.calls[0][1]).toMatchObject({ directory: dir, rebatchPending: true })
    preferences.set('extensions.jadenseInZotero.readingTranslationBudgets', JSON.stringify({ pdf: 65536, simple: 262144 }))
    const rebudgeted = await new PDFTranslationJobs(host).start(1)
    expect(rebudgeted.id).not.toBe(first.id)
    await vi.waitFor(() => expect(rebudgeted.status).toBe('complete'))
    await jobs.stop()
  })

  it('cancels in-flight AI cleanly, blocks retry while finishing, preserves shutdown vs cancel intent across restart', async () => {
    kind = 'ai'
    preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
    let signal: AbortSignal | undefined
    const send = vi.spyOn(ByokChatClient.prototype, 'send').mockImplementation(input => new Promise((resolve, reject) => {
      signal = input.signal
      const abort = () => reject(new DOMException('Aborted', 'AbortError'))
      if (input.signal?.aborted) abort()
      else input.signal?.addEventListener('abort', abort, { once: true })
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
      jobs.cancel(task.id)
      expect(signal?.aborted).toBe(true)
      await vi.waitFor(() => expect(task.status).toBe('cancelled'))
      expect(task.desiredState).toBe('paused')
      send.mockClear(); jobs.retry(task.id)
      await vi.waitFor(() => expect(task.status).toBe('complete'))
      expect(send.mock.calls[0][0]).not.toHaveProperty('previousRequestId')
      await jobs.stop()
    } finally { send.mockRestore() }

    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockClear()
    let releaseFinish!: () => void
    vi.mocked(runPDFWorker).mockImplementationOnce(async (...args) => {
      await new Promise<void>(resolve => { args[4]!.addEventListener('abort', () => { releaseFinish = resolve }, { once: true }) })
      expect(args[2].aborted).toBe(false)
      await finish(...args)
    })
    const finJobs = new PDFTranslationJobs(host), finTask = await finJobs.start(2)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
    finJobs.cancel(finTask.id)
    expect(finTask.stage).toBe('finishing')
    finJobs.retry(finTask.id)
    releaseFinish()
    await vi.waitFor(() => expect(finJobs.isActive(finTask.id)).toBe(false))
    expect(finTask.status).toBe('cancelled')

    vi.useFakeTimers()
    files.clear(); mainWindow = { fetch: vi.fn() }; vi.mocked(runPDFWorker).mockReset().mockImplementation(async (_h, _c, sig) => new Promise((_res, rej) => {
      sig.addEventListener('abort', () => rej(new DOMException('exit', 'AbortError')), { once: true })
    }))
    const restartJobs = new PDFTranslationJobs(host), active = await restartJobs.start(1), paused = await restartJobs.start(2)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
    restartJobs.cancel(paused.id); await restartJobs.stop()
    expect(active).toMatchObject({ desiredState: 'running', status: 'interrupted' })
    expect(paused.desiredState).toBe('paused')
    expect(vi.mocked(mainWindow.fetch).mock.calls.some(([u, init]) => String(u).includes('/api/chat/temporary') || init?.method === 'DELETE')).toBe(false)
    vi.mocked(runPDFWorker).mockClear()
    const restarted = new PDFTranslationJobs(host)
    await restarted.initialize()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(1))
    expect(vi.mocked(runPDFWorker).mock.calls[0][1].directory).toBe(pdfTaskDirectory(active.id))
    expect(restarted.get(paused.id)?.desiredState).toBe('paused')
    await restarted.stop()
  })

  it('persists batch timeout recovery across restart, retries render-only locally, and reflows offline', async () => {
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
    await jobs.stop()
    const restarted = new PDFTranslationJobs(host); await restarted.initialize()
    await vi.advanceTimersByTimeAsync(15_000)
    await vi.waitFor(() => expect(restarted.get(task.id)?.status).toBe('complete'))
    expect(restarted.get(task.id)?.recovery).toBeUndefined()

    const previous = restarted.get(task.id)!.artifact!, dir = pdfTaskDirectory(task.id)
    kind = 'ai'
    vi.mocked(runPDFWorker).mockImplementationOnce(async (_h, config, _s, onMessage) => {
      expect(config).toMatchObject({ renderOnly: true, reflowRevision: previous.revision, machine: true, directory: dir })
      expect(await onMessage({ type: 'translate', id: 'forbidden' })).toMatchObject({ error: { code: 'PDF_RENDER_ONLY' } })
      const manifest = path.posix.join(dir, 'artifact.json')
      files.set(manifest, JSON.stringify({ ...JSON.parse(files.get(manifest)!), revision: 'b'.repeat(32) }))
      await onMessage({ type: 'complete' })
    })
    await Promise.all([restarted.reflow(task.id), restarted.reflow(task.id)])
    expect(restarted.get(task.id)?.artifact?.revision).toBe('b'.repeat(32))
    vi.mocked(runPDFWorker).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'PDF_REFLOW_CACHE' }))
    await expect(restarted.reflow(task.id)).rejects.toThrow()
    expect(restarted.get(task.id)?.status).toBe('complete')
    await restarted.stop()

    files.clear(); kind = 'machine'; vi.mocked(translateMachineText).mockReset().mockResolvedValue('translated')
    vi.mocked(runPDFWorker).mockReset()
      .mockImplementationOnce(async (_h, _c, _s, message) => {
        expect(await message({ type: 'translate', id: 'paid-once', text: 'source' })).toMatchObject({ text: 'translated' })
        await message({ type: 'translation_summary', pending: 0, total: 1, completed: 1 })
        throw Object.assign(new Error('render fail'), { code: 'PDF_RENDER_FAILED' })
      })
      .mockImplementationOnce(async (_h, config, _s, message) => {
        expect(config.renderOnly).toBe(true)
        expect(await message({ type: 'translate', id: 'must-not-send', text: 'source' })).toMatchObject({ error: { code: 'PDF_RENDER_ONLY', stop: true } })
        files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 1, skipped: [], coverage: { total: 1, translated: 1, failed: 0, preserved: 0, failedPages: [] } }))
        await message({ type: 'complete' })
      })
    const renderJobs = new PDFTranslationJobs(host), renderTask = await renderJobs.start(2)
    await vi.waitFor(() => expect(renderTask.status).toBe('waiting'))
    await vi.advanceTimersByTimeAsync(15_000)
    await vi.waitFor(() => expect(renderTask.status).toBe('complete'))
    expect(translateMachineText).toHaveBeenCalledTimes(1)
    await renderJobs.stop()
  })

  it('retries atomic pre-dispatch and post-completion local metadata writes without re-sending translations', async () => {
    vi.useFakeTimers()
    const io = globalThis.IOUtils as unknown as { writeUTF8: (file: string, value: string) => Promise<void> }
    const original = io.writeUTF8
    let failStart = true, failComplete = true
    io.writeUTF8 = async (file, value) => {
      const parsed = JSON.parse(value)
      if (failStart && parsed.status === 'running') { failStart = false; throw new Error('disk unavailable') }
      if (failComplete && parsed.status === 'complete') { failComplete = false; throw new Error('final write failed') }
      await original(file, value)
    }
    const finish = vi.mocked(runPDFWorker).getMockImplementation()!
    vi.mocked(runPDFWorker).mockImplementation(async (...args) => {
      await args[3]({ type: 'translate', id: 'paid-once', text: 'source' })
      await finish(...args)
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('waiting'))
    expect(runPDFWorker).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    await vi.waitFor(() => expect(task.completion).toBe('complete'))
    expect(task.status).toBe('waiting')
    await vi.advanceTimersByTimeAsync(15_000)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    expect(translateMachineText).toHaveBeenCalledTimes(1)
    await jobs.stop()
  })

  it('contains HTTP 401/402/403 errors without killing layout and retries only missing passages after 402', async () => {
    for (const status of [401, 402, 403] as const) {
      stopTranslationScheduler(host)
      files.clear(); vi.mocked(translateMachineText).mockReset().mockRejectedValueOnce(Object.assign(new Error('provider private body'), { status }))
      vi.mocked(runPDFWorker).mockImplementation(async (_h, config, _s, message) => {
        expect(await message({ type: 'translate', id: 'first', text: 'input' })).toMatchObject({ id: 'first', error: { status, stop: true } })
        expect(await message({ type: 'translate', id: 'next', text: 'input' })).toMatchObject({ error: { code: 'DISPATCH_STOPPED' } })
        files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 0, failed: 2, preserved: 0, failedPages: [0, 1] } }))
        await message({ type: 'complete' })
      })
      const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
      await vi.waitFor(() => expect(task.status).toBe('partial'))
      expect(translateMachineText).toHaveBeenCalledTimes(1)
      expect(task.error).not.toContain('private body')
      await expect(jobs.bytes(task.id)).resolves.toEqual(bytes)
      await jobs.stop()
    }

    stopTranslationScheduler(host)
    files.clear(); kind = 'ai'
    preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
    let funded = false; const requested: string[] = []
    mainWindow = { fetch: vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/api/extension/chat/models')) return Response.json({ options: [] })
      return funded ? chatSSE('next translated') : new Response(JSON.stringify({ error: { code: 'POINTS_INSUFFICIENT', message: 'private balance' } }), { status: 402 })
    }) }
    vi.mocked(runPDFWorker).mockImplementation(async (_h, config, _s, message) => {
      for (const id of funded ? ['missing'] : ['done', 'missing']) { requested.push(id); await message({ type: 'translate', id, text: id, llm: true }) }
      const failed = funded ? 0 : 1
      files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2 - failed, failed, preserved: 0, failedPages: failed ? [1] : [] } }))
      await message({ type: 'complete' })
    })
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(2)
    await vi.waitFor(() => expect(task.status).toBe('partial'))
    expect(task.error).not.toContain('private')
    funded = true; jobs.retry(task.id)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(requested).toEqual(['done', 'missing', 'missing'])
    await jobs.stop()
  })

  it('hands partial/failed AI outputs to parser, holds cancelled execution for retry, and auto-resumes 429/503', async () => {
    kind = 'ai'
    preferences.set('extensions.jadenseInZotero.token', browserAccount('synthetic-token'))
    const partialText = '[{"id":"p1","output":"translated"},'
    for (const state of ['partial', 'failed'] as const) {
      files.clear()
      const failure = state === 'partial'
        ? Object.assign(new Error('partial'), { executionState: 'partial' as const, partialText })
        : Object.assign(new Error('failed'), { code: 'REASONING_ONLY', stage: 'stream', executionState: 'failed' as const, partialText: '' })
      const send = vi.spyOn(ByokChatClient.prototype, 'send').mockRejectedValueOnce(failure).mockResolvedValue('next translated')
      try {
        vi.mocked(runPDFWorker).mockImplementation(async (_h, config, _s, message) => {
          expect(await message({ type: 'translate', id: 'first', text: 'input', llm: true })).toEqual(state === 'partial' ? { id: 'first', text: partialText } : { id: 'first', error: { code: 'OUTPUT_FAILED', stop: false } })
          expect(await message({ type: 'translate', id: 'next', text: 'input', llm: true })).toEqual({ id: 'next', text: 'next translated' })
          files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2, failed: 0, preserved: 0, failedPages: [] } }))
          await message({ type: 'complete' })
        })
        const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
        await vi.waitFor(() => expect(task.status).toBe('complete'))
        expect(send).toHaveBeenCalledTimes(2)
        await jobs.stop()
      } finally { send.mockRestore() }
    }

    files.clear()
    const sendCancel = vi.spyOn(ByokChatClient.prototype, 'send')
      .mockRejectedValueOnce(Object.assign(new Error('stopped'), { code: 'OUTPUT_CANCELLED', executionState: 'cancelled', partialText }))
      .mockResolvedValueOnce('translated')
    try {
      let retrying = false
      vi.mocked(runPDFWorker).mockImplementation(async (_h, config, _s, message) => {
        const reply = await message({ type: 'translate', id: 'batch', text: 'input', llm: true })
        expect(reply).toEqual(retrying ? { id: 'batch', text: 'translated' } : { id: 'batch', error: { code: 'OUTPUT_CANCELLED', status: undefined, stop: false } })
        files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'a'.repeat(32), pages: 1, skipped: [], coverage: { total: 1, translated: retrying ? 1 : 0, failed: retrying ? 0 : 1, preserved: 0, failedPages: retrying ? [] : [0] } }))
        await message({ type: 'complete', pages: 1, skipped: [] })
      })
      const jobs = new PDFTranslationJobs(host), task = await jobs.start(2)
      await vi.waitFor(() => expect(task.status).toBe('partial'))
      retrying = true; jobs.retry(task.id)
      await vi.waitFor(() => expect(task.status).toBe('complete'))
      expect(sendCancel).toHaveBeenCalledTimes(2)
      await jobs.stop()
    } finally { sendCancel.mockRestore() }

    kind = 'machine'; vi.useFakeTimers()
    for (const status of [429, 503] as const) {
      files.clear(); vi.mocked(translateMachineText).mockReset()
        .mockRejectedValueOnce(Object.assign(new Error('busy'), { status, retryAfter: '0' }))
        .mockResolvedValue('translated')
      vi.mocked(runPDFWorker).mockImplementation(async (_h, config, _s, message) => {
        expect(await message({ type: 'translate', id: 'first', text: 'input' })).toEqual({ id: 'first', text: 'translated' })
        expect(await message({ type: 'translate', id: 'next', text: 'input' })).toEqual({ id: 'next', text: 'translated' })
        files.set(path.posix.join(String(config.directory), 'artifact.json'), JSON.stringify({ fingerprint: config.fingerprint, configuration: config.configuration, revision: 'f'.repeat(32), pages: 2, skipped: [], coverage: { total: 2, translated: 2, failed: 0, preserved: 0, failedPages: [] } }))
        await message({ type: 'complete' })
      })
      const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
      await vi.waitFor(() => expect(Object.keys(task.retrying ?? {})).toEqual(['first']))
      await vi.advanceTimersByTimeAsync(15_000)
      await vi.waitFor(() => expect(task.status).toBe('complete'), { timeout: 5000 })
      expect(translateMachineText).toHaveBeenCalledTimes(3)
      await jobs.stop()
    }
  })

  it('requires explicit retry after failure and persists queued work as interrupted on cold restore', async () => {
    vi.mocked(runPDFWorker).mockRejectedValueOnce(new Error('process exited'))
    const jobs = new PDFTranslationJobs(host), task = await jobs.start(1)
    await vi.waitFor(() => expect(task.status).toBe('error'))
    await jobs.start(1)
    expect(runPDFWorker).toHaveBeenCalledTimes(1)
    jobs.retry(task.id)
    await vi.waitFor(() => expect(task.status).toBe('complete'))
    expect(runPDFWorker).toHaveBeenCalledTimes(2)

    vi.mocked(runPDFWorker).mockImplementation(async (_h, _c, signal) => new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new DOMException('cancelled', 'AbortError')), { once: true })
    }))
    const qJobs = new PDFTranslationJobs(host)
    await qJobs.start(2)
    await vi.waitFor(() => expect(runPDFWorker).toHaveBeenCalledTimes(3))
    const queued = await qJobs.start(3)
    expect(queued.status).toBe('queued')
    expect((await new PDFTranslationJobs(host).start(3)).status).toBe('interrupted')
    await jobs.stop(); await qJobs.stop()
  })
})
