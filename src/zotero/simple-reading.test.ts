/** DOM 与任务契约测试：合并单元、安全回填、局部容错和重启执行身份。 */
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readingBlocks, applyReadingOutput, readingReply, machineReadingReply, machineReadingText, validBlockOutput } from './simple-reading-blocks'
import { SimpleReadingJobs, splitReadingBlock, readingTransport, readingPrompt, type ReadingTransport } from './simple-reading-jobs'
import { readingTranslationBudget } from './translation-budget'
import { translationScheduler, saveTranslationSpeed } from '@/chat/translation-queue'
import type { ZoteroLike } from './runtime'
import { observeReadingCrops, readingBlockPages } from './simple-reading-native'
import { readingTransition, leaveOtherReadingMode, registerReadingMode } from './simple-reading-modes'
import { SimpleReadingStore, type ReadingIdentity } from './simple-reading-store'
import type { PDFPlatform } from './pdf-translation-runtime'

function dom(html: string) { return new JSDOM(`<article id="sdt-content">${html}</article>`).window.document.getElementById('sdt-content')! }
const identity: ReadingIdentity = { source: { itemID: 1, itemKey: 'PDFKEY', libraryID: 2, title: 'Paper' }, fingerprint: 'file', sdtHash: 'sdt', contentHash: 'content' }
const languages = { sourceLanguage: 'en' as const, targetLanguage: 'zh-CN' as const }
function storage() {
  const files = new Map<string, string>()
  const write = vi.fn(async (file: string, text: string) => { files.set(file, text) })
  const platform = { IOUtils: { exists: async () => true, makeDirectory: async () => {}, writeUTF8: write, readUTF8: async (file: string) => files.get(file)!, getChildren: async () => [...files.keys()] }, PathUtils: { profileDir: 'test', join: (...parts: string[]) => parts.join('/'), filename: (file: string) => file.split('/').at(-1)! } } as unknown as PDFPlatform
  return { store: new SimpleReadingStore(platform), files, write }
}
function transport(send?: ReadingTransport['send']): ReadingTransport {
  return { configuration: 'config', limit: 120, concurrency: 1, machine: false, cost: text => text.length, send: send ?? (async (_t, req) => Object.fromEntries(req.blocks.map(b => [b.id, b.text + ' translated']))) }
}
async function done(jobs: SimpleReadingJobs, id: string) { await vi.waitFor(() => expect(jobs.active(id)).toBe(false)); return jobs.get(id)! }

afterEach(() => vi.useRealTimers())

describe('native structure and safe translation', () => {
  it('maps SDT pages, strips layout spans, preserves cross-page/nested/table/caption/DOI/bibliography boundaries', () => {
    expect(readingBlockPages({ content: [{}, {}, {}], catalog: { pages: [{ contentRange: [[0], [1, 2]] }, { contentRange: [[1], [2]] }, { contentRange: [[2], [3]] }, { contentRange: null }] } })).toEqual([[0], [0, 1], [2]])

    const emph = dom('<p data-ref-path="0"><span data-text-index="0">One </span><span data-text-index="1">continuous </span><em><span data-text-index="2">paragraph</span></em></p>')
    const emphBlock = readingBlocks(emph)[0]
    expect(emphBlock.text).toBe('One continuous ⟦J0⟧paragraph⟦J1⟧')
    expect(applyReadingOutput(emphBlock, '一个连续的⟦J0⟧段落⟦J1⟧')).toBe(true)
    expect(emph.querySelector('em')?.textContent).toBe('段落')

    const cross = dom('<p data-ref-path="0"><span data-text-index="0"><em>First page</em></span> <span data-ref-path="1"><span data-text-index="0">second page</span></span></p>')
    const crossBlocks = readingBlocks(cross)
    expect(crossBlocks).toHaveLength(1)
    expect(applyReadingOutput(crossBlocks[0], crossBlocks[0].text.replace('First page', '首页').replace('second page', '次页'))).toBe(true)
    expect(cross.querySelector('em')?.textContent).toBe('首页'); expect(cross.querySelector('[data-ref-path="1"]')?.textContent).toBe('次页')

    const nested = dom('<ul data-ref-path="0"><li data-ref-path="0.0"><p data-ref-path="0.0.0">Outer</p><ul data-ref-path="0.0.1"><li data-ref-path="0.0.1.0">Inner</li></ul></li></ul><table data-ref-path="1"><tbody><tr data-ref-path="1.0"><td data-ref-path="1.0.0" colspan="2"><p data-ref-path="1.0.0.0">Cell</p></td></tr></tbody></table>')
    const nestedBlocks = readingBlocks(nested)
    expect(nestedBlocks.map(b => b.id)).toEqual(['0.0', '0.0.1.0', '1.0.0'])
    applyReadingOutput(nestedBlocks[2], nestedBlocks[2].text.replace('Cell', '单元格'))
    expect(nested.querySelector('td')?.getAttribute('colspan')).toBe('2')

    const mixed = dom('<p data-ref-path="0">Jane Smith</p><p class="sdt-reference" data-ref-path="1">Reference</p><figcaption data-ref-path="2">Figure one</figcaption><aside data-ref-path="3">A note</aside><figure class="sdt-source-crop" data-ref-path="4"><div hidden>Image words</div></figure><p data-ref-path="5">Read https://example.com or 10.1234/abc</p>')
    const mixedBlocks = readingBlocks(mixed, ['Jane Smith'])
    expect(mixedBlocks.map(b => b.id)).toEqual(['2', '3', '5'])
    applyReadingOutput(mixedBlocks[2], mixedBlocks[2].text.replace('Read', '阅读'))
    expect(mixed.textContent).toContain('https://example.com'); expect(mixed.textContent).toContain('10.1234/abc')

    const bib = dom('<h2 data-ref-path="0">References</h2><p data-ref-path="1">Smith et al.</p><h2 data-ref-path="2">Appendix</h2><p data-ref-path="3">Further details</p>')
    expect(readingBlocks(bib).map(b => b.id)).toEqual(['0', '2', '3'])
  })

  it('recovers damaged/variant JSON & machine replies, ignores foreign IDs, and rejects unsafe markup/placeholders', () => {
    const three = [{ id: '0', text: 'First' }, { id: '1', text: 'Second' }, { id: '2', text: 'Third' }]
    expect(readingReply(three, '[{"id":"0","output":"译文带有 } 与 \\" 引号"},{"id":"1","output":"二","extra":true},{"id":"2","output":"broken')).toEqual({ '0': '译文带有 } 与 " 引号', '1': '二' })
    expect(readingReply(three, JSON.stringify({ extra: true, translations: [{ id: '2', output: '三' }, { id: '0', output: '一' }, { id: '0', output: '冲突' }, { id: 'unknown', output: 'x' }] }))).toEqual({ '2': '三', '0': '冲突' })

    const two = [{ id: '0.1', text: 'First' }, { id: '0.2', text: 'Second' }]
    expect(readingReply(two, '{"p1":"第一段"}\n{"p2":"第二段"}')).toEqual({ '0.1': '第一段', '0.2': '第二段' })
    expect(readingReply(two, JSON.stringify([{ id: 'foreign', output: '别篇' }, { id: '0.2', output: '第二段' }]))).toEqual({ '0.2': '第二段' })
    expect(readingReply(two, '第一段\n\n第二段')).toEqual({ '0.1': '第一段', '0.2': '第二段' })
    expect(readingReply([two[0]], '"第一段"')).toEqual({ '0.1': '第一段' })

    const fallbackRoot = dom('<p data-ref-path="0">Before <em>important</em> after <a href="#note">note</a>.</p><p data-ref-path="1">Second.</p>')
    const fbBlocks = readingBlocks(fallbackRoot)
    const fbOut = readingReply(fbBlocks, JSON.stringify({ results: [{ id: '0', translation: '前文重要内容。' }, { id: '1', translated_text: '第二段。' }] }))
    expect(applyReadingOutput(fbBlocks[0], fbOut['0'])).toBe(true)
    expect(fallbackRoot.querySelector('a')?.getAttribute('href')).toBe('#note')

    const xssRoot = dom('<p data-ref-path="0"><em>Hello</em></p>'), xssBlock = readingBlocks(xssRoot)[0]
    expect(validBlockOutput(xssBlock, '⟦J1⟧text⟦J0⟧')).toBe(false)
    expect(applyReadingOutput(xssBlock, '⟦J0⟧<img src=x onerror=alert(1)>⟦J1⟧')).toBe(true)
    expect(xssRoot.querySelector('img')).toBeNull(); expect(xssRoot.querySelector('em')?.textContent).toContain('<img')
    expect(applyReadingOutput(xssBlock, 'lost')).toBe(false)

    const mtBlocks = [{ id: '0', text: 'First' }, { id: '1', text: 'Second' }]
    expect(machineReadingReply(mtBlocks, machineReadingText(mtBlocks).replace('First', '一').replace('Second', '二').replace('⟦E1⟧', 'broken'))).toEqual({ '0': '一' })
  })

  it('registers lazy crop geometry before native render freeze and serializes reading mode transitions', async () => {
    const root = dom('<figure class="sdt-source-crop" data-ref-path="0"><div class="sdt-source-crop-pages"></div></figure><figure class="sdt-source-crop" data-ref-path="1"><div class="sdt-source-crop-pages"></div></figure>')
    let notify: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void = () => {}
    Object.defineProperty(root.ownerDocument.defaultView, 'IntersectionObserver', { value: class { constructor(cb: typeof notify) { notify = cb }; observe() {}; unobserve() {}; disconnect() {} } })
    let registered = 0, frozen = 0, rendered = 0
    const stop = observeReadingCrops(root, () => { const idx = registered++; return [{ displayWidth: 100, displayHeight: 60, render: async () => { frozen ||= registered; rendered++; return idx < frozen ? 'data:image/png;base64,AA==' : '' } }] })
    expect(registered).toBe(2); expect(rendered).toBe(0)
    notify([{ isIntersecting: true, target: root.children[0] }])
    await vi.waitFor(() => expect(rendered).toBe(1))
    notify([{ isIntersecting: true, target: root.children[1] }])
    await vi.waitFor(() => expect(root.children[1].getAttribute('data-source-crop-state')).toBe('loaded'))
    expect(frozen).toBe(2); stop()

    const reader = {}, order: string[] = []
    const a = readingTransition(reader, async () => { await new Promise(r => setTimeout(r, 5)); order.push('sdt'); registerReadingMode(reader, 'sdt', async () => { await new Promise(r => setTimeout(r, 5)); order.push('restored') }) })
    const b = readingTransition(reader, async () => { await leaveOtherReadingMode(reader, 'pdf'); order.push('pdf') })
    await Promise.all([a, b]); expect(order).toEqual(['sdt', 'restored', 'pdf'])
  })
})

describe('atomic jobs, partial output and explicit execution', () => {
  it('versions prompts, applies model/manual capacity budgets, and splits oversized units losslessly', async () => {
    const req = { id: 'request', operation: 'operation', state: 'pending' as const, blocks: [{ id: '0', text: '⟦J0⟧Text⟦J1⟧', pairs: [[0, 1] as [number, number]] }] }
    expect(readingPrompt({ languages }, req)).toContain('Return a JSON array')
    expect(readingPrompt({ languages }, { ...req, promptVersion: 2 })).toContain('continuous article excerpt')
    expect(readingPrompt({ languages }, { ...req, promptVersion: 2 })).not.toContain('"pairs"')

    const values = new Map<string, unknown>([
      ['extensions.jadenseInZotero.autoFollowChatModel', false],
      ['extensions.jadenseInZotero.fullTranslationModel', JSON.stringify({ route: 'byok', modelId: 'large' })],
      ['extensions.jadenseInZotero.byokConfig', JSON.stringify({ version: 2, activeProviderId: 'p', activeModelId: 'large', providers: [{ id: 'p', protocol: 'openai', baseUrl: 'https://example.com/v1', apiKey: 'test' }], models: [{ id: 'large', providerId: 'p', model: 'large', contextWindow: 262144, maxOutputTokens: 96000 }] })],
    ])
    const host = { Prefs: { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v) } } } as unknown as ZoteroLike
    saveTranslationSpeed(host, 'https://example.com/v1', { concurrency: 4, rpm: 60, batchTokens: 1600 })
    const provider = await readingTransport(host)
    expect(provider.limit).toBeGreaterThan(30000); expect(provider.concurrency).toBe(4)
    const cfg = JSON.parse(String(values.get('extensions.jadenseInZotero.byokConfig'))); cfg.models[0].maxOutputTokens = 2048
    values.set('extensions.jadenseInZotero.byokConfig', JSON.stringify(cfg))
    expect((await readingTransport(host)).limit).toBeLessThanOrEqual((2048 - 256) / 3)

    const budgetVals = new Map<string, unknown>(), budgetHost = { Prefs: { get: (k: string) => budgetVals.get(k) } } as unknown as ZoteroLike
    expect((await readingTransport(budgetHost)).limit).toBe(readingTranslationBudget(budgetHost, 'simple').sourceTokens)
    budgetVals.set('extensions.jadenseInZotero.readingTranslationBudgets', JSON.stringify({ simple: 8192, pdf: 262144 }))
    expect((await readingTransport(budgetHost)).limit).toBe(readingTranslationBudget(budgetHost, 'simple').sourceTokens)

    const bigBlock = { id: '0', text: '⟦J0⟧' + 'Long sentence. '.repeat(20) + '⟦J1⟧', pairs: [[0, 1] as [number, number]] }
    expect(splitReadingBlock(bigBlock, 140, t => t.length).map(r => r.text).join('')).toBe(bigBlock.text)
    const jobs = new SimpleReadingJobs(storage().store)
    const splitTask = await jobs.start(identity, languages, [bigBlock], transport(async (_t, r) => Object.fromEntries(r.blocks.map(b => [b.id, b.text]))), () => new Set())
    await done(jobs, splitTask.id); expect(splitTask.outputs['0']).toBe(bigBlock.text)
  })

  it('bounds malformed repair, repairs only missing blocks, regroups OUTPUT_FAILED, and stops on 429', async () => {
    const jobs1 = new SimpleReadingJobs(storage().store), emptySend = vi.fn(async () => ({}))
    const p1 = transport(emptySend); p1.limit = 100000
    const blocks62 = Array.from({ length: 62 }, (_, i) => ({ id: String(i), text: `Paragraph ${i}` }))
    const t1 = await jobs1.start(identity, languages, blocks62, p1, () => new Set())
    await done(jobs1, t1.id); expect(t1.status).toBe('partial'); expect(emptySend).toHaveBeenCalledTimes(3)
    emptySend.mockReset().mockRejectedValue(new Error('Unconfirmed execution'))
    const t1b = await jobs1.start(identity, languages, blocks62, p1, () => new Set(), true)
    await done(jobs1, t1b.id); expect(emptySend).toHaveBeenCalledOnce()

    const jobs2 = new SimpleReadingJobs(storage().store), calls2: string[][] = []
    const p2 = transport(async (_t, req) => { calls2.push(req.blocks.map(b => b.id)); return Object.fromEntries(req.blocks.filter((_b, i) => calls2.length > 1 || i < 40).map(b => [b.id, '译文'])) })
    p2.limit = 100000
    const t2 = await jobs2.start(identity, languages, blocks62, p2, () => new Set())
    await done(jobs2, t2.id); expect(t2.status).toBe('complete'); expect(calls2).toHaveLength(2); expect(calls2[1]).toEqual(blocks62.slice(40).map(b => b.id))

    const jobs3 = new SimpleReadingJobs(storage().store), calls3: { ids: string[]; op: string }[] = []
    const p3 = transport(async (_t, req) => {
      calls3.push({ ids: req.blocks.map(b => b.id), op: req.operation })
      if (calls3.length === 2) throw Object.assign(new Error('Confirmed failed output'), { code: 'OUTPUT_FAILED', stage: 'recovery' })
      return Object.fromEntries(req.blocks.map(b => [b.id, '译文']))
    }); p3.limit = 160
    const t3 = await jobs3.start(identity, languages, Array.from({ length: 8 }, (_, i) => ({ id: String(i), text: `Paragraph ${i}` })), p3, () => new Set())
    await done(jobs3, t3.id)
    expect(t3.status).toBe('complete')
    const repair = calls3.slice(2).filter(c => c.ids.some(id => calls3[1].ids.includes(id)))
    expect(repair.flatMap(c => c.ids).filter(id => calls3[1].ids.includes(id))).toEqual(calls3[1].ids)
    expect(repair.every(c => c.op !== calls3[1].op && c.ids.length < calls3[1].ids.length)).toBe(true)

    const jobs4 = new SimpleReadingJobs(storage().store), rlSend = vi.fn(async () => { throw Object.assign(new Error('Rate limited'), { code: 'OUTPUT_FAILED', stage: 'recovery', status: 429 }) })
    const p4 = transport(rlSend); p4.limit = 160
    const t4 = await jobs4.start(identity, languages, [{ id: '0', text: 'One' }, { id: '1', text: 'Two' }], p4, () => new Set())
    await done(jobs4, t4.id); expect(t4.status).toBe('partial'); expect(rlSend).toHaveBeenCalledOnce(); expect(t4.issue?.status).toBe(429)
  })

  it('enforces worker concurrency, prioritizes visible blocks, and reopens cached output with zero requests', async () => {
    const { store, write } = storage(), jobs = new SimpleReadingJobs(store), calls: string[][] = []
    const p = transport(async (task, req) => {
      expect(write).toHaveBeenCalled(); expect(task.requests).toContain(req)
      calls.push(req.blocks.map(b => b.id)); await new Promise(r => setTimeout(r, 10))
      return Object.fromEntries(req.blocks.map(b => [b.id, '译文']))
    }); p.limit = 180
    const blocks = Array.from({ length: 6 }, (_, i) => ({ id: String(i), text: 'Source text' }))
    const task = await jobs.start(identity, languages, blocks, p, () => new Set(['4', '5']))
    await done(jobs, task.id)
    expect(calls[0]).toEqual(['4', '5']); expect(calls.length).toBeLessThan(blocks.length)
    const reopened = new SimpleReadingJobs(store); await reopened.load()
    expect(reopened.find(identity, languages)?.outputs).toEqual(task.outputs)

    let active = 0, peak = 0
    const conc = transport(async (_t, req) => { active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 10)); active--; return { [req.blocks[0].id]: '译文' } })
    conc.concurrency = 4; conc.limit = 80
    const concJobs = new SimpleReadingJobs(storage().store)
    const ct = await concJobs.start(identity, languages, Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: 'Text' })), conc, () => new Set())
    await done(concJobs, ct.id); expect(peak).toBe(4)
  })

  it('resumes missing blocks after partial/model-change/restart while preserving request identity', async () => {
    const blocks = [{ id: '0', text: 'One' }, { id: '1', text: 'Two' }]
    const s1 = storage(), jobs1 = new SimpleReadingJobs(s1.store)
    const t1 = await jobs1.start(identity, languages, blocks, transport(async () => ({ '0': '一' })), () => new Set())
    await done(jobs1, t1.id); expect(t1.status).toBe('partial')
    const calls: string[] = [], r1 = new SimpleReadingJobs(s1.store)
    const next1 = await r1.start(identity, languages, blocks, transport(async (_t, req) => { calls.push(...req.blocks.map(b => b.id)); return { '1': '二' } }), () => new Set())
    await done(r1, next1.id); expect(calls).toEqual(['1']); expect(next1.status).toBe('complete')

    const s2 = storage(), jobs2 = new SimpleReadingJobs(s2.store)
    const oldP = transport(async (_t, req) => { if (req.blocks.length === 1 && req.blocks[0].id === '1') throw new Error('interrupted'); return { '0': '一' } })
    oldP.limit = 1000
    const t2 = await jobs2.start(identity, languages, blocks, oldP, () => new Set())
    await done(jobs2, t2.id)
    const newCalls: string[] = [], newP = transport(async (_t, req) => { newCalls.push(...req.blocks.map(b => b.id)); return { '1': '二' } })
    newP.configuration = 'new-model-config'
    const next2 = await jobs2.start(identity, languages, blocks, newP, () => new Set())
    await done(jobs2, next2.id)
    expect(next2).toMatchObject({ id: t2.id, configuration: 'new-model-config', status: 'complete', outputs: { '0': '一', '1': '二' } })
    expect(newCalls).toEqual(['1'])

    const s3 = storage(), jobs3 = new SimpleReadingJobs(s3.store), ids: string[] = []
    const t3 = await jobs3.start(identity, languages, [blocks[0]], transport(async (_t, req) => { ids.push(req.id); throw new Error('interrupted') }), () => new Set())
    await done(jobs3, t3.id)
    const r3 = new SimpleReadingJobs(s3.store)
    const next3 = await r3.start(identity, languages, [blocks[0]], transport(async (_t, req) => { ids.push(req.id); return { '0': '一' } }), () => new Set())
    await done(r3, next3.id); expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1])
  })

  it('cancels late replies, invalidates changed cache keys, and contains pre-dispatch disk failures', async () => {
    const jobs = new SimpleReadingJobs(storage().store)
    let release: (value: Record<string, string>) => void = () => {}
    const started = vi.fn()
    const cancelTask = await jobs.start(identity, languages, [{ id: '0', text: 'One' }], transport(async () => { started(); return new Promise(r => { release = r }) }), () => new Set())
    await vi.waitFor(() => expect(started).toHaveBeenCalled()); jobs.cancel(cancelTask.id); release({ '0': 'late' })
    await done(jobs, cancelTask.id); expect(cancelTask).toMatchObject({ outputs: {}, status: 'cancelled' })

    const invJobs = new SimpleReadingJobs(storage().store)
    const doneTask = await invJobs.start(identity, languages, [{ id: '0', text: 'One' }], transport(), () => new Set()); await done(invJobs, doneTask.id)
    for (const change of [{ fingerprint: 'new' }, { sdtHash: 'new' }, { contentHash: 'new' }, { source: { ...identity.source, libraryID: 3 } }]) {
      expect(invJobs.find({ ...identity, ...change }, languages)).toBeUndefined()
    }
    expect(invJobs.find(identity, { ...languages, targetLanguage: 'fr' })).toBeUndefined()
    doneTask.strategy = 'old'; expect(invJobs.find(identity, languages)).toBeUndefined()

    const { store, write } = storage(), diskJobs = new SimpleReadingJobs(store), send = vi.fn()
    write.mockRejectedValueOnce(new Error('disk full'))
    await expect(diskJobs.start(identity, languages, [{ id: '0', text: 'One' }], transport(send), () => new Set())).rejects.toThrow()
    expect(send).not.toHaveBeenCalled(); expect(diskJobs.list()[0].storageWarning).toBe(true)
  })

  it('dispatches local LibreTranslate and shares 429 cooldown across callers', async () => {
    const ltNet = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe('http://127.0.0.1:5000/translate')
      return Response.json({ translatedText: JSON.parse(String(init?.body)).q.replace('First', '第一段').replace('Second', '第二段') })
    })
    const ltHost = { Prefs: { get: (k: string) => k.endsWith('fullTranslationInterface') ? '{"kind":"machine","service":"libretranslate"}' : undefined }, getMainWindow: () => ({ fetch: ltNet }) } as unknown as ZoteroLike
    const ltJobs = new SimpleReadingJobs(storage().store)
    const ltTask = await ltJobs.start(identity, languages, [{ id: '0', text: 'First' }, { id: '1', text: 'Second' }], await readingTransport(ltHost), () => new Set())
    await done(ltJobs, ltTask.id)
    expect(ltTask.outputs).toEqual({ '0': '第一段', '1': '第二段' }); expect(ltNet).toHaveBeenCalledOnce()

    const values = new Map<string, unknown>([['extensions.jadenseInZotero.fullTranslationInterface', JSON.stringify({ kind: 'machine', service: 'google' })]])
    const starts: number[] = []
    const cdNet = vi.fn(async () => { starts.push(Date.now()); return starts.length === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '1' } }) : new Response(JSON.stringify([[['译文']]])) })
    const cdHost = { Prefs: { get: (k: string) => values.get(k), set: (k: string, v: unknown) => { values.set(k, v) } }, getMainWindow: () => ({ fetch: cdNet }) } as unknown as ZoteroLike
    const provider = await readingTransport(cdHost), cdJobs = new SimpleReadingJobs(storage().store)
    saveTranslationSpeed(cdHost, 'google', { concurrency: 2, rpm: 60, batchTokens: 1600 })
    const cdTask = await cdJobs.start(identity, languages, [{ id: '0', text: 'First' }], provider, () => new Set())
    await done(cdJobs, cdTask.id)
    expect(cdTask.status).toBe('partial')
    await translationScheduler(cdHost).run({ address: 'google', task: 'other-full-document', fetchImpl: cdNet }, async f => { await f('https://translate.googleapis.com/translate_a/single') })
    expect(starts).toHaveLength(2); expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(950)
    expect(translationScheduler(cdHost).snapshot('google').rateLimits).toBe(1)
  }, 10000)
})
