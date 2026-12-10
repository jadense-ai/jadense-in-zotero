import { browserAccount } from "../../test/browser-account"
import { saveFeatureModelSelection } from './ai-settings'
/** 新版真实调度契约：OCR 边界用有序块夹具，网络用可控流；不安装模型。 */
import { describe, expect, it, vi } from 'vitest'
import { DocumentJobs as RuntimeDocumentJobs, estimateTokens } from './document-jobs'
import { DocumentStore, type TaskIO } from './document-store'
import { renderChatMarkdown } from '@/chat/markdown'
import { capacitySlices, chunkTranslationDocument, formulasPreserved, tokenCost, translationCapacity } from './translation-chunks'
import { extractReferences } from '@/chat/reference-list'
import { projectOCR } from './local-ocr'
import type { ZoteroLike } from './runtime'

const mock = vi.hoisted(() => ({ read: vi.fn(), ensure: vi.fn() }))
vi.mock('./local-ocr', async original => ({ ...await original<typeof import('./local-ocr')>(), readOCRDocument: mock.read, ensureLocalOCR: mock.ensure, stopLocalOCR: () => {} }))
vi.mock('@/chat/translation-queue', async original => ({ ...await original<typeof import('@/chat/translation-queue')>(), translationScheduler: () => ({ run: (input: { fetchImpl: typeof fetch; signal?: AbortSignal }, run: (network: typeof fetch, signal: AbortSignal) => Promise<unknown>) => run(input.fetchImpl, input.signal ?? new AbortController().signal) }) }))

class DocumentJobs extends RuntimeDocumentJobs {
  constructor(host: ZoteroLike, network: typeof fetch, store = new DocumentStore()) {
    super(host, async (url, init) => {
      if (String(url).endsWith('/api/extension/chat/models')) return Response.json({ options: [], defaultSelection: null })
      return network(url, init)
    }, store)
  }
}

function fixture(texts = ['First sentence.', 'Second sentence.']) {
  mock.read.mockReset(); mock.ensure.mockReset(); mock.ensure.mockResolvedValue(undefined)
  const source = { itemID: 1, itemKey: 'PDF1', libraryID: 1, title: 'Synthetic paper', modificationTime: 1 }
  const document = projectOCR({ pages: texts.map((text, i) => ({ pageIndex: i, blocks: [{ text, locations: [{ pageIndex: i, rects: [[0, 0, 100, 100]] }] }] })) }, source)
  const prefs = new Map<string, unknown>([['extensions.jadenseInZotero.token', browserAccount('synthetic-test-only')], ['extensions.jadenseInZotero.documentOCR', true]])
  const host = { Items: { get: () => ({ id: 1, key: 'PDF1', libraryID: 1, isPDFAttachment: () => true, attachmentModificationTime: 1 }) }, Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => prefs.set(key, value) } } as unknown as ZoteroLike
  mock.read.mockResolvedValue(document)
  return { host, prefs, document }
}

function durableStore() {
  const files = new Map<string, string>()
  const io: TaskIO = {
    makeDirectory: async () => {},
    writeUTF8: async (p, data) => { files.set(p, data) },
    readUTF8: async p => { if (!files.has(p)) throw new Error('missing'); return files.get(p)! },
    getChildren: async p => [...new Set([...files.keys()].filter(k => k.startsWith(p + '/')).map(k => p + '/' + k.slice(p.length + 1).split('/')[0]))],
    remove: async p => { files.delete(p) },
  }
  const paths = { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/'), filename: (p: string) => p.split('/').at(-1)! }
  return { files, io, create: () => new DocumentStore(io, paths) }
}

const reply = (text: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })

describe('OCR Markdown extraction and continuous translation', () => {
  it('loads platform catalog limits, budgets HTTP bodies, and applies BYOK maxOutputTokens', async () => {
    const counts: number[] = []
    for (const contextWindow of [8192, 1048576]) {
      const { host, prefs } = fixture(['Source evidence '.repeat(2400)])
      const selection = { route: 'jadense', selection: { kind: 'model', modelId: 'capacity-model' } }
      prefs.set('extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: false, models: { chat: selection, translation: selection, analysis: selection, figure: selection } }))
      const paid: Array<{ messages: unknown; max_completion_tokens: number; model: string }> = []
      const catalog = vi.fn()
      const network: typeof fetch = async (url, init) => {
        if (String(url).endsWith('/api/extension/chat/models')) {
          catalog()
          return Response.json({ options: [{ kind: 'model', modelId: 'capacity-model', displayName: 'Synthetic', contextWindow, maxOutputTokens: Math.min(96000, contextWindow / 2) }], defaultSelection: { kind: 'model', modelId: 'capacity-model' } })
        }
        paid.push(JSON.parse(String(init?.body)))
        return reply('完整译文')
      }
      const jobs = new RuntimeDocumentJobs(host, network, new DocumentStore())
      const task = await jobs.start('translation', 1); await jobs.idle()
      expect(task.status).toBe('complete'); expect(catalog).toHaveBeenCalledOnce()
      expect(task.translationBudget?.contextWindow).toBe(contextWindow)
      for (const body of paid) {
        expect(body.model).toBe('capacity-model')
        expect(estimateTokens(JSON.stringify(body.messages)) + body.max_completion_tokens + Math.max(256, Math.ceil(contextWindow * .02))).toBeLessThan(contextWindow)
      }
      counts.push(paid.length); jobs.dispose()
    }
    expect(counts[0]).toBeGreaterThan(counts[1]); expect(counts[1]).toBe(1)

    const { host, prefs } = fixture(['Short passage.'])
    prefs.set('extensions.jadenseInZotero.autoFollowChatModel', false)
    prefs.set('extensions.jadenseInZotero.fullTranslationModel', JSON.stringify({ route: 'byok', modelId: 'm' }))
    prefs.set('extensions.jadenseInZotero.byokConfig', JSON.stringify({ version: 2, activeProviderId: 'p', activeModelId: 'm', providers: [{ id: 'p', name: 'P', protocol: 'openai-chat-completions', baseUrl: 'https://test.invalid/v1', apiKey: 'synthetic' }], models: [{ id: 'm', providerId: 'p', name: 'M', model: 'model', contextWindow: 64000, maxOutputTokens: 16000 }] }))
    prefs.set('extensions.jadenseInZotero.translationCapacity', JSON.stringify({ contextWindow: 32000, maxOutputTokens: 1024, future: true }))
    const cap = translationCapacity(host)
    expect(cap.maxOutputTokens).toBeGreaterThan(4096)
    expect(cap.sourceTokens * 4 + 1024).toBeLessThanOrEqual(32000)
    const network = vi.fn<typeof fetch>(async () => reply('译文'))
    const byokJobs = new DocumentJobs(host, network, new DocumentStore())
    await byokJobs.start('extraction', 1)
    const t = await byokJobs.start('translation', 1); await byokJobs.idle()
    expect(t.status).toBe('complete')
    expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toMatchObject({ model: 'model', max_completion_tokens: 16000 })
    byokJobs.dispose()
  })

  it('chunks authoritative Markdown, packs blocks losslessly, and enforces formula/image security', () => {
    const { document } = fixture(Array.from({ length: 100 }, (_, i) => `Sentence ${i}.`))
    expect(chunkTranslationDocument({ ...document, markdown: '# Authoritative\n\nSaved.' }, 1000).flatMap(p => p.pieces.map(x => x.text)).join('')).toBe('# Authoritative\n\nSaved.')
    const packed = chunkTranslationDocument(document, 2000).flatMap(p => p.paragraphs)
    expect(packed).toHaveLength(1); expect(packed[0].locations).toHaveLength(100)

    const source = ('😀 bilingual 汉字 ⟦F12⟧. ').repeat(300)
    for (const [limit, measure] of [[1000, (text: string) => text.length], [200, tokenCost]] as const) {
      const pieces = capacitySlices(source, limit, measure)
      expect(pieces.map(p => p.text).join('')).toBe(source)
      expect(pieces.every(p => measure(p.text) <= limit && !/[\uD800-\uDBFF]$/u.test(p.text))).toBe(true)
      expect(pieces.flatMap(p => p.text.match(/⟦F12⟧/gu) ?? [])).toHaveLength(300)
    }

    const imgText = 'Text ![Figure](jdx-asset:image-12) more.'
    expect(capacitySlices(imgText, 5, s => s.length).some(c => c.text === '![Figure](jdx-asset:image-12)')).toBe(true)
    expect(formulasPreserved('Text ![Figure](jdx-asset:image-0)', '译文 ![图片](jdx-asset:image-0)')).toBe(true)
    expect(formulasPreserved(imgText, '译文 ![Figure](jdx-asset:image-13)')).toBe(false)
    expect(formulasPreserved('⟦F1⟧ then ⟦F2⟧', '⟦F2⟧ then ⟦F1⟧')).toBe(false)
    expect(formulasPreserved('Text', '译文 ![Extra](https://example.test/track.png)')).toBe(false)

    for (const url of ['https://example.com/tracker.png', 'file:///private/secret.png', 'data:image/png;base64,AA==', 'jdx-asset:../../secret']) {
      expect(renderChatMarkdown(`![Image](${url})`, { 'jdx-asset:image-0': 'data:image/png;base64,AA==' })).not.toContain('<img')
    }
    expect(renderChatMarkdown('![Figure](jdx-asset:image-0)', { 'jdx-asset:image-0': 'data:image/png;base64,AA==' })).toContain('<img')
    expect(renderChatMarkdown('![Figure](jdx-asset:image-0)', { 'jdx-asset:image-0': 'file:///secret' })).not.toContain('<img')
  })

  it('extracts offline with external assets, deduplicates concurrent starts, refreshes legacy v1, and binds immutable versions', async () => {
    const { host, prefs, document } = fixture(['## Title', '| A | B |\n| --- | --- |\n| 1 | 2 |'])
    prefs.clear(); prefs.set('extensions.jadenseInZotero.documentOCR', true)
    document.pages[0].paragraphs.push({ ...document.pages[0].paragraphs[0], id: 'image', text: '⟦I1⟧', formulas: { '⟦I1⟧': 'data:image/png;base64,AA==' } })
    const disk = durableStore(), noFetch = vi.fn(), offJobs = new DocumentJobs(host, noFetch, disk.create())
    const extraction = await offJobs.start('extraction', 1); await offJobs.idle()
    expect(extraction.status).toBe('complete'); expect(noFetch).not.toHaveBeenCalled()
    const saved = await offJobs.store.extraction(extraction.id)
    expect(saved?.markdown).toContain('![Figure](jdx-asset:image-0)')
    expect(JSON.stringify(saved)).not.toContain('base64')
    expect(await offJobs.store.assets(extraction.id)).toEqual({ 'jdx-asset:image-0': 'data:image/png;base64,AA==' })
    offJobs.dispose()

    const dedupe = fixture(), fetch2 = vi.fn(async () => reply('译文')), jobs2 = new DocumentJobs(dedupe.host, fetch2, new DocumentStore())
    const [t1, t2] = await Promise.all([jobs2.start('translation', 1, true), jobs2.start('translation', 1, true)])
    await jobs2.idle()
    expect(t1.id).toBe(t2.id); expect(mock.read).toHaveBeenCalledOnce()
    await expect(jobs2.start('translation', 1, true, { extractionID: 'missing' })).rejects.toThrow()
    jobs2.dispose()

    const legacy = fixture(['Current source.']), legDisk = durableStore(), legStore = legDisk.create(), oldID = crypto.randomUUID()
    await legStore.save({ version: 1, id: oldID, kind: 'extraction', source: legacy.document.source, createdAt: new Date().toISOString(), status: 'complete', totalPages: 1, completed: 1, total: 1, models: [], warnings: [], extractionVersion: 5 })
    await legStore.saveExtraction(oldID, { version: 1, markdown: 'Legacy Markdown', pages: legacy.document.pages, assets: [], ocrVersion: 1 })
    const legJobs = new DocumentJobs(legacy.host, vi.fn(async () => reply('译文')), legDisk.create())
    const legTrans = await legJobs.start('translation', 1); await legJobs.idle()
    expect(legTrans.extractionID).not.toBe(oldID)
    expect((await legJobs.store.extraction(legTrans.extractionID!))?.ocrVersion).toBe(2)
    legJobs.dispose()

    const ver = fixture(['First version.']), verDisk = durableStore(), verFetch = vi.fn(async () => reply('译文'))
    const verJobs = new DocumentJobs(ver.host, verFetch, verDisk.create()), v1 = await verJobs.start('extraction', 1)
    ver.document.pages[0].paragraphs[0].text = 'Second version.'
    const v2 = await verJobs.start('extraction', 1, true)
    expect(v1.id).not.toBe(v2.id)
    ver.host.Items!.get = () => undefined
    const bound = await verJobs.start('translation', 1, true, { extractionID: v1.id }); await verJobs.idle()
    expect(bound.extractionID).toBe(v1.id); expect(JSON.stringify(verFetch.mock.calls)).not.toContain('Second version.')
    verJobs.dispose()
    const reloaded = new DocumentJobs(ver.host, verFetch, verDisk.create()); await reloaded.ready
    expect((await reloaded.reading(bound.id))[0].text).toBe('译文')
    reloaded.resume(bound.id); await reloaded.idle(); expect(verFetch).toHaveBeenCalledOnce(); reloaded.dispose()
  })

  it('contains extraction failure/cancellation, storage warnings, missing image assets, referenced delete, and >80 pages', async () => {
    const fx = fixture(), fetch = vi.fn(), jobs = new DocumentJobs(fx.host, fetch, new DocumentStore())
    mock.read.mockRejectedValueOnce(new Error('OCR unavailable'))
    await expect(jobs.start('translation', 1)).rejects.toThrow('PDF')
    const controller = new AbortController()
    let release!: (value: unknown) => void
    mock.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const pending = jobs.start('extraction', 1, false, { signal: controller.signal })
    await vi.waitFor(() => expect(mock.read).toHaveBeenCalledTimes(2))
    controller.abort(); await expect(pending).rejects.toMatchObject({ name: 'AbortError' }); release({ pages: [] })
    expect(jobs.list('extraction')[0].status).toBe('paused'); expect(fetch).not.toHaveBeenCalled(); jobs.dispose()

    const mem = fixture(), memJobs = new DocumentJobs(mem.host, vi.fn(async () => reply('译文')), new DocumentStore())
    const ext = await memJobs.start('extraction', 1), trans = await memJobs.start('translation', 1); await memJobs.idle()
    expect(ext.storageWarning).toBe(true); expect(trans.storageWarning).toBe(true)
    expect(await memJobs.copy(trans.id)).toContain('译文'); memJobs.dispose()

    const miss = fixture(['Text ⟦I1⟧']), missDisk = durableStore(), missJobs = new DocumentJobs(miss.host, vi.fn(async () => reply('译文 ![Figure](jdx-asset:image-0)')), missDisk.create())
    miss.document.pages[0].paragraphs[0].formulas = { '⟦I1⟧': 'data:image/png;base64,AA==' }
    const missExt = await missJobs.start('extraction', 1)
    for (const p of missDisk.files.keys()) if (p.endsWith('image-0.json')) missDisk.files.delete(p)
    expect(await missJobs.store.assets(missExt.id)).toEqual({})
    const missTrans = await missJobs.start('translation', 1); await missJobs.idle()
    expect(missTrans.status).toBe('complete')
    await missJobs.delete(missExt.id); expect(missJobs.get(missExt.id)).toBeDefined(); missJobs.dispose()

    const longFx = fixture(Array.from({ length: 90 }, (_, i) => `Page ${i + 1}.`)), longFetch = vi.fn(async () => reply('译文'))
    const longJobs = new DocumentJobs(longFx.host, longFetch, new DocumentStore())
    const longExt = await longJobs.start('extraction', 1)
    expect((await longJobs.store.extraction(longExt.id))?.markdown).toContain('Page 90.')
    const longTrans = await longJobs.start('translation', 1); await longJobs.idle()
    expect(longTrans.totalPages).toBe(90); expect(longFetch).toHaveBeenCalledOnce(); longJobs.dispose()
  })

  it('supports language switches, machine translation packing, formula-only local pass, and read-only legacy v4 restore', async () => {
    const fx = fixture(), jobs = new DocumentJobs(fx.host, vi.fn(async () => reply('Translated')), new DocumentStore())
    await jobs.start('extraction', 1)
    const first = await jobs.start('translation', 1); await jobs.idle()
    const { writeArticleTranslationLanguages } = await import('./translation-settings')
    await writeArticleTranslationLanguages(fx.host, 1, { sourceLanguage: 'en', targetLanguage: 'ja' })
    const second = await jobs.start('translation', 1); await jobs.idle()
    expect(first.id).not.toBe(second.id); expect(second.languages?.targetLanguage).toBe('ja'); expect(mock.read).toHaveBeenCalledOnce(); jobs.dispose()

    const mt = fixture(Array.from({ length: 20 }, () => 'Hello.'))
    mt.prefs.delete('extensions.jadenseInZotero.token')
    mt.prefs.set('extensions.jadenseInZotero.translationInterface', '{"kind":"machine","service":"google"}')
    const mtFetch = vi.fn(async () => new Response('<div class="result-container">译文</div>'))
    const mtJobs = new DocumentJobs(mt.host, mtFetch, new DocumentStore())
    await mtJobs.start('extraction', 1)
    const mtTask = await mtJobs.start('translation', 1); await mtJobs.idle()
    expect(mtTask.status).toBe('complete'); expect(mtFetch).toHaveBeenCalledOnce(); mtJobs.dispose()

    const form = fixture([''])
    form.document.pages[0].paragraphs[0].text = '⟦F1⟧'
    form.document.pages[0].paragraphs[0].pageLabel = '600'
    const noFetch = vi.fn(), formJobs = new DocumentJobs(form.host, noFetch, new DocumentStore())
    await formJobs.start('extraction', 1)
    const formTask = await formJobs.start('translation', 1); await formJobs.idle()
    expect(noFetch).not.toHaveBeenCalled(); expect((await formJobs.reading(formTask.id))[0].paragraph?.pageLabel).toBe('1'); formJobs.dispose()

    const store = new DocumentStore(), oldId = crypto.randomUUID()
    await store.save({ version: 1, id: oldId, kind: 'translation', source: form.document.source, createdAt: new Date().toISOString(), status: 'partial', totalPages: 2, completed: 1, total: 2, models: [], warnings: [], extractionVersion: 4 })
    mock.read.mockClear()
    const v4Jobs = new DocumentJobs(form.host, noFetch, store); await v4Jobs.ready
    v4Jobs.resume(oldId); await v4Jobs.idle()
    expect(mock.read).not.toHaveBeenCalled(); expect(v4Jobs.get(oldId)?.error).toBeTruthy(); v4Jobs.dispose()
  })

  it('streams draft Markdown, fences late chunks after pause, and resumes missing chunks with a fresh request', async () => {
    const { host } = fixture(['The first paragraph.'])
    let release!: () => void, attempts = 0
    const waiting = new Promise<void>(resolve => { release = resolve })
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (++attempts > 1) return reply('完整译文')
      return new Response(new ReadableStream({ async start(controller) {
        const enc = new TextEncoder()
        const delta = (v: string, done = false) => enc.encode(`data: ${JSON.stringify({ choices: [{ delta: done ? {} : { content: v }, ...(done ? { finish_reason: 'stop' } : {}) }] })}\n\n`)
        controller.enqueue(delta('正在生成的译文'))
        const abort = () => { try { controller.error(new DOMException('Aborted', 'AbortError')) } catch { /* closed */ } }
        if (init?.signal?.aborted) { abort(); return }
        init?.signal?.addEventListener('abort', abort, { once: true })
        await waiting
        if (init?.signal?.aborted) return
        controller.enqueue(delta('迟到内容', true)); controller.enqueue(enc.encode('data: [DONE]\n\n')); controller.close()
      } }))
    })
    const jobs = new DocumentJobs(host, fetch, new DocumentStore())
    await jobs.start('extraction', 1)
    const task = await jobs.start('translation', 1)
    await vi.waitFor(async () => expect((await jobs.reading(task.id))[0]?.text).toBe('正在生成的译文'))
    expect((await jobs.reading(task.id))[0].draft).toBe(true)
    jobs.pause(task.id); release(); await jobs.idle()
    expect((await jobs.reading(task.id))[0].text).not.toContain('迟到')
    jobs.resume(task.id); await jobs.idle()
    expect(task).toMatchObject({ completed: 1, status: 'complete' })
    expect(fetch.mock.calls.filter(c => c[1]?.method === 'POST')).toHaveLength(2)
    expect((await jobs.reading(task.id))[0].draft).toBeUndefined()
    jobs.dispose()
  })

  it('retains completed chunks across HTTP 400/402 failures and resumes only missing chunks', async () => {
    const fx400 = fixture(['Text '.repeat(4000)])
    fx400.prefs.set('extensions.jadenseInZotero.translationCapacity', JSON.stringify({ contextWindow: 16384 }))
    let fail = true
    const fetch400 = vi.fn(async () => fetch400.mock.calls.length === 2 && fail ? new Response(null, { status: 400 }) : reply('译文'))
    const jobs400 = new DocumentJobs(fx400.host, fetch400, new DocumentStore())
    await jobs400.start('extraction', 1)
    const t400 = await jobs400.start('translation', 1); await jobs400.idle()
    expect(t400).toMatchObject({ status: 'error', completed: 1, issue: expect.objectContaining({ stage: 'http' }) })
    const beforeCalls = fetch400.mock.calls.length
    fail = false; jobs400.resume(t400.id); await jobs400.idle()
    expect(t400.status).toBe('complete')
    expect(fetch400.mock.calls.length - beforeCalls).toBe(t400.total - 1)
    jobs400.dispose()

    const fx402 = fixture(['Text '.repeat(4000)])
    fx402.prefs.set('extensions.jadenseInZotero.translationCapacity', JSON.stringify({ contextWindow: 16384 }))
    const fetch402 = vi.fn(async () => fetch402.mock.calls.length === 2 ? Response.json({ code: 'POINTS_INSUFFICIENT', error: 'private provider data' }, { status: 402 }) : reply('译文'))
    const disk = durableStore(), jobs402 = new DocumentJobs(fx402.host, fetch402, disk.create())
    const t402 = await jobs402.start('translation', 1); await jobs402.idle()
    expect(t402).toMatchObject({ status: 'error', completed: 1, issue: expect.objectContaining({ action: 'connection' }) })
    expect(t402.error).not.toContain('private')
    const reloaded = new DocumentJobs(fx402.host, fetch402, disk.create()); await reloaded.ready
    expect(reloaded.get(t402.id)?.issue?.id).toBe(t402.issue?.id)
    jobs402.resume(t402.id); await jobs402.idle(); expect(t402.status).toBe('complete')
    jobs402.dispose(); reloaded.dispose()
  })

  it('handles unavailable OCR fallback across task kinds and resumes saved Markdown without OCR', async () => {
    for (const kind of ['translation', 'extraction', 'references'] as const) {
      const { host } = fixture()
      mock.ensure.mockRejectedValue(Object.assign(new Error('OCR not ready'), { code: 'OCR_NOT_READY' }))
      const fetch = vi.fn(), jobs = new DocumentJobs(host, fetch, new DocumentStore())
      await expect(jobs.start(kind, 1)).rejects.toThrow('PDF')
      expect(jobs.list().some(t => t.status === 'error')).toBe(true)
      expect(mock.read).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled()
      jobs.dispose()
    }

    const { host } = fixture(), jobs = new DocumentJobs(host, vi.fn(async () => reply('译文')), durableStore().create())
    const task = await jobs.start('translation', 1); await jobs.idle()
    mock.ensure.mockRejectedValue(Object.assign(new Error('missing'), { code: 'OCR_NOT_READY' }))
    jobs.resume(task.id); await jobs.idle()
    expect(task.status).toBe('complete'); expect(await jobs.copy(task.id)).toContain('译文'); jobs.dispose()
  })

  it('extracts OCR references across pages with raw headings, labels, and coordinates', () => {
    const { document } = fixture(['unused'])
    const raw = projectOCR({
      pages: [
        { pageIndex: 0, blocks: [{ text: 'References', kind: 'section_header', locations: [{ pageIndex: 0, rects: [[0, 0, 10, 10]] }] }, { text: '[1] Smith, J. (2024). First research title.', locations: [{ pageIndex: 0, rects: [[0, 0, 10, 10]] }] }] },
        { pageIndex: 1, blocks: [{ text: '[2] Brown, A. (2023). Second research title.', locations: [{ pageIndex: 1, rects: [[0, 0, 10, 10]] }] }] },
      ],
    }, document.source)
    expect(raw.ocrVersion).toBe(2)
    const references = extractReferences(raw)
    expect(references.map(row => row.label)).toEqual(['1', '2'])
    expect(references[1].lines[0].pageIndex).toBe(1)
  })

  it('isolates token rotation and unrelated/model prefs, pauses on service switch, and registers scoped observers', async () => {
    const { host: obsHost } = fixture(), observe = vi.fn(() => 'observer')
    obsHost.Prefs!.registerObserver = observe
    const obsJobs = new DocumentJobs(obsHost, vi.fn(), new DocumentStore())
    expect(observe).toHaveBeenCalledWith('extensions.jadenseInZotero.fullTranslationInterface', expect.any(Function), true)
    expect(observe).toHaveBeenCalledWith('extensions.jadenseInZotero.fullTranslationModel', expect.any(Function), false)
    expect(observe).not.toHaveBeenCalledWith('extensions.jadenseInZotero.selectionTranslationInterface', expect.any(Function), true)
    obsJobs.dispose()

    const fx = fixture(['Full source text.'])
    fx.prefs.set('extensions.jadenseInZotero.autoFollowChatModel', false)
    const fullModel = JSON.stringify({ route: 'jadense', selection: { kind: 'model', modelId: 'full-model' } })
    fx.prefs.set('extensions.jadenseInZotero.fullTranslationModel', fullModel)
    const callbacks = new Map<string, () => void>()
    fx.host.Prefs!.registerObserver = (key, cb) => { callbacks.set(key, cb); return key }
    const fetch = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      fx.prefs.set('extensions.jadenseInZotero.token', browserAccount('changed-test-token'))
      callbacks.get('extensions.jadenseInZotero.paperAnalysisModel')?.()
      fx.prefs.set('extensions.jadenseInZotero.selectionTranslationInterface', JSON.stringify({ kind: 'machine', service: 'google' }))
      callbacks.get('extensions.jadenseInZotero.selectionTranslationInterface')?.()
      fx.prefs.set('extensions.jadenseInZotero.fullTranslationModel', JSON.stringify({ route: 'jadense', selection: { kind: 'model', modelId: 'changed-full' } }))
      callbacks.get('extensions.jadenseInZotero.fullTranslationModel')?.()
      saveFeatureModelSelection(fx.host, 'translation', { route: 'jadense', selection: { kind: 'model', modelId: 'changed-canonical', thinkingEffort: 'high' } })
      expect(init?.signal?.aborted).toBe(false)
      expect(JSON.parse(String(init?.body)).model).toBe('full-model')
      return reply('译文')
    })
    const jobs = new DocumentJobs(fx.host, fetch, new DocumentStore())
    await jobs.start('extraction', 1)
    const task = await jobs.start('translation', 1); await jobs.idle()
    expect(task.status).toBe('complete'); expect(fetch).toHaveBeenCalledOnce(); jobs.dispose()

    const svcFx = fixture(['Short source.']), svcCbs = new Map<string, () => void>()
    svcFx.host.Prefs!.registerObserver = (key, cb) => { svcCbs.set(key, cb); return key }
    const svcJobs = new DocumentJobs(svcFx.host, vi.fn(async () => {
      svcFx.prefs.set('extensions.jadenseInZotero.fullTranslationInterface', JSON.stringify({ kind: 'machine', service: 'google' }))
      svcCbs.get('extensions.jadenseInZotero.fullTranslationInterface')?.()
      return reply('不应提交')
    }), new DocumentStore())
    const paused = await svcJobs.start('translation', 1); await svcJobs.idle()
    expect(paused).toMatchObject({ status: 'paused', issue: expect.objectContaining({ code: 'CONFIG_CHANGED' }) })
    svcJobs.dispose()
  })
})
