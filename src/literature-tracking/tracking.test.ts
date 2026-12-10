import { browserAccount } from "../../test/browser-account"
/** 前沿雷达回归：输入/日期、执行中断、缓存/历史恢复、自动收费去重和真实原生导入边界。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultProfile, due, normalizeProfile, point, range, visibleScore } from './model'
import { query } from './arxiv'
import { TrackingStore } from './store'
import { TrackingRuntime, prepareSession, type Session } from './runtime'
import { demoPapers, makeDemo, playDemo } from './demo'
import { importPaper } from './import'
import type { ZoteroLike } from '@/zotero/runtime'
import { JadenseApiError, JadenseApiClient } from '@/jadense/api'
import { ByokChatClient } from '@/chat/byok-chat'
import { saveByokModel, saveByokProvider } from '@/zotero/ai-settings'
import { readRadarModel, saveRadarModel, radarSetupIssue, RADAR_MODEL_PREF } from './settings'
import { parseReview, reviewResponseFormat, screeningResponseFormat } from './evaluation'

function storeFixture(raw?: string) {
  let disk = raw
  const io = {
    readUTF8: vi.fn(async () => { if (disk === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return disk }),
    writeUTF8: vi.fn(async (_path: string, value: string) => { disk = value }),
  }
  const store = new TrackingStore(io, { profileDir: 'fixture', join: (...parts) => parts.join('/') })
  return { store, io, disk: () => disk }
}

function fixture(raw?: string) {
  const prefs = new Map<string, unknown>([
    ['extensions.jadenseInZotero.jadenseMode', true],
    ['extensions.jadenseInZotero.token', browserAccount('fixture-token')],
    ['extensions.jadenseInZotero.baseUrl', 'https://fixture.invalid'],
  ])
  const host = { Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => prefs.set(key, value), clear: (key: string) => prefs.delete(key) } } as ZoteroLike
  const f = storeFixture(raw)
  const session: Session = {
    account: 'owner',
    judge: vi.fn(async () => ({ accepted: true })),
    translate: vi.fn(async () => 'machine learning'),
    review: vi.fn(async () => ({ text: '基于标题与摘要：测试预评' })),
  }
  const search = vi.fn(async (input: Parameters<import('./runtime').Dependencies['search']>[0]) => {
    await input.onPage(demoPapers.slice(0, 2), 2)
  })
  const prepare = vi.fn(async () => session)
  const runtime = new TrackingRuntime(host, f.store, { prepare, search, now: () => new Date('2026-09-27T10:00:00') })
  return { ...f, host, prefs, runtime, session, prepare, search }
}

function configureByok(host: ZoteroLike, apiKey = 'model-key') {
  saveByokProvider(host, { id: 'own', name: 'Own', protocol: 'openai-chat-completions', baseUrl: 'https://model.invalid/v1', apiKey })
  saveByokModel(host, { id: 'own-model', providerId: 'own', name: 'Own model', model: 'own-v1' })
}

beforeEach(() => { vi.stubGlobal('DOMParser', class {}) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('profile, query, and store', () => {
  it('normalizes profiles, computes rolling/custom date windows, and rejects reversed dates', () => {
    expect(normalizeProfile({ keywords: [' 中文 ', '中文', 'neural networks'], days: 0, limit: 0, future: true }))
      .toMatchObject({ keywords: ['中文', 'neural networks'], days: 3, limit: 30, review: false, automatic: false })
    expect(normalizeProfile({ days: 7, limit: 80 })).toMatchObject({ days: 7, limit: 80 })
    expect(defaultProfile().limit).toBe(30)
    expect(range(defaultProfile(), new Date('2026-09-27T12:30:00Z'))).toEqual({
      from: '2026-09-24T12:30:00.000Z',
      to: '2026-09-27T12:30:00.000Z',
    })
    const custom = range({ ...defaultProfile(), customDates: true, from: '2026-09-01', to: '2026-09-02' }, new Date())
    expect(new Date(custom.from).getHours()).toBe(0)
    expect(new Date(custom.to).getHours()).toBe(23)
    expect(() => range({ ...defaultProfile(), customDates: true, from: '2026-09-02', to: '2026-09-01' }, new Date())).toThrow()
  })

  it('sanitizes arXiv queries, bounds radar coordinates, and enforces daily scheduling', () => {
    const value = query(['neural network', 'x" OR all:*'], '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')
    expect(value).toContain('(ti:"neural network" OR abs:"neural network")')
    expect(value).toContain('submittedDate:[202601010000 TO 202601020000]')
    expect(value).not.toContain('x" OR')
    expect(point('x')).toEqual(point('x'))
    const p = point('x')
    expect(Math.hypot(p.x - 50, p.y - 50)).toBeLessThan(43)
    const auto = { ...defaultProfile(), automatic: true }
    expect(due(auto, '', new Date('2026-09-27T08:59:00'))).toBe(false)
    expect(due(auto, '2026-09-26', new Date('2026-09-27T12:00:00'))).toBe(true)
    expect(due(auto, '2026-09-27', new Date('2026-09-27T12:00:00'))).toBe(false)
  })

  it('recovers interrupted/legacy runs, protects corrupt history, and retains in-memory state on disk failure', async () => {
    const interrupted = makeDemo()
    const f1 = storeFixture(JSON.stringify({ profile: defaultProfile(), runs: [interrupted], future: true }))
    await f1.store.load()
    expect(f1.store.state.runs[0].status).toBe('interrupted')

    const legacy = makeDemo()
    delete (legacy as Partial<typeof legacy>).mode
    legacy.status = 'complete'
    const f2 = storeFixture(JSON.stringify({ profile: defaultProfile(), runs: [legacy] }))
    await f2.store.load()
    expect(f2.store.state.runs[0].mode).toBe('jadense')

    const corrupt = storeFixture('{broken')
    await corrupt.store.load()
    expect(corrupt.store.writable).toBe(false)
    expect(corrupt.io.writeUTF8).not.toHaveBeenCalled()

    const failing = storeFixture()
    await failing.store.load()
    failing.io.writeUTF8.mockRejectedValue(new Error('full'))
    failing.store.state.runs.push(makeDemo())
    expect(await failing.store.save()).toBe(false)
    expect(failing.store.state.runs).toHaveLength(1)
  })
})

describe('run lifecycle and demo', () => {
  async function configured() {
    const f = fixture()
    await f.runtime.ready
    await f.runtime.saveProfile({ ...defaultProfile(), keywords: ['研究', 'retrieval'], review: true })
    return f
  }

  it('runs translation, screening, and structured review without altering chat prefs and persists reviewData', async () => {
    const f = await configured()
    const structured = parseReview(JSON.stringify({
      overview: '研究概述正文',
      relevance: [{ interestIndex: 0, reason: '兴趣关联正文' }],
      highlights: [{ title: '方法', detail: '亮点正文' }],
      score: 8,
    }))
    vi.mocked(f.session.review).mockResolvedValue(structured)
    await f.runtime.start()
    const run = f.store.state.runs[0]
    expect(run.status).toBe('complete')
    expect(run.keywords).toEqual(['machine learning', 'retrieval'])
    expect(f.session.judge).toHaveBeenCalledTimes(2)
    expect(run.candidates.every(row => row.decision === 'accepted' && row.review === 'complete')).toBe(true)
    expect(run.candidates[0].reviewData).toEqual(structured.reviewData)
    expect([...f.prefs.keys()].filter(key => key !== RADAR_MODEL_PREF)).toHaveLength(3)
    const reloaded = storeFixture(f.disk())
    await reloaded.store.load()
    expect(reloaded.store.state.runs[0].candidates[0]).toMatchObject({ review: 'complete', reviewData: structured.reviewData, text: structured.text })
    f.runtime.dispose()
  })

  it('handles missing abstracts, review-off, rejected papers, and review/judge failures gracefully', async () => {
    const missing = await configured()
    missing.search.mockImplementation(async input => { await input.onPage([{ ...demoPapers[0], abstract: '' }], 1) })
    await missing.runtime.start()
    expect(missing.session.review).not.toHaveBeenCalled()
    expect(missing.store.state.runs[0].candidates[0]).toMatchObject({ decision: 'accepted', review: 'unavailable' })
    missing.runtime.dispose()

    const noReview = await configured()
    noReview.store.state.profile.review = false
    await noReview.runtime.start()
    expect(noReview.session.judge).toHaveBeenCalledTimes(2)
    expect(noReview.session.review).not.toHaveBeenCalled()
    noReview.runtime.dispose()

    const rejected = await configured()
    vi.mocked(rejected.session.judge).mockResolvedValue({ accepted: false })
    await rejected.runtime.start()
    expect(rejected.session.review).not.toHaveBeenCalled()
    expect(rejected.store.state.runs[0].candidates[0].decision).toBe('rejected')
    rejected.runtime.dispose()

    const reviewFail = await configured()
    vi.mocked(reviewFail.session.review).mockRejectedValue(new Error('unavailable'))
    await reviewFail.runtime.start()
    expect(reviewFail.store.state.runs[0]).toMatchObject({ status: 'partial' })
    expect(reviewFail.store.state.runs[0].candidates[0]).toMatchObject({ decision: 'accepted', review: 'failed' })
    reviewFail.runtime.dispose()

    const judgeFail = await configured()
    vi.mocked(judgeFail.session.judge).mockRejectedValue(new Error('invalid'))
    await judgeFail.runtime.start()
    expect(judgeFail.store.state.runs[0].candidates.every(row => row.decision === 'failed')).toBe(true)
    judgeFail.runtime.dispose()
  })

  it('isolates translation errors, freezes snapshots, stops on account/quota changes, and guards missing models', async () => {
    const partialTrans = await configured()
    vi.mocked(partialTrans.session.translate).mockRejectedValue(new Error('unavailable'))
    await partialTrans.runtime.start()
    expect(partialTrans.store.state.runs[0].keywords).toEqual(['retrieval'])
    expect(partialTrans.store.state.runs[0].warnings).toHaveLength(1)

    partialTrans.store.state.profile.searchMode = 'all'
    await partialTrans.runtime.start()
    expect(partialTrans.store.state.runs[0].keywords).toEqual(['研究', 'retrieval'])
    expect(partialTrans.search).toHaveBeenLastCalledWith(expect.objectContaining({ searchMode: 'all', keywords: ['研究', 'retrieval'] }))
    partialTrans.runtime.dispose()

    const modeFlip = await configured()
    vi.mocked(modeFlip.session.judge).mockImplementation(async () => {
      modeFlip.prefs.set('extensions.jadenseInZotero.jadenseMode', false)
      return { accepted: true }
    })
    await modeFlip.runtime.start()
    expect(modeFlip.store.state.runs[0].status).toBe('complete')
    modeFlip.runtime.dispose()

    const accountFlip = await configured()
    vi.mocked(accountFlip.session.judge).mockImplementation(async () => {
      accountFlip.prefs.set('extensions.jadenseInZotero.token', browserAccount('new-account'))
      return { accepted: true }
    })
    await accountFlip.runtime.start()
    expect(accountFlip.session.review).not.toHaveBeenCalled()
    expect(accountFlip.store.state.runs[0].status).toBe('stopped')
    accountFlip.runtime.dispose()

    const quota = await configured()
    vi.mocked(quota.session.review).mockRejectedValue(new JadenseApiError({ status: 402, body: '', message: 'quota' }))
    await quota.runtime.start()
    expect(quota.session.judge).toHaveBeenCalledTimes(1)
    expect(quota.store.state.runs[0]).toMatchObject({ status: 'partial' })
    expect(quota.store.state.runs[0].candidates[0].decision).toBe('accepted')
    quota.runtime.dispose()

    const unconfigured = await configured()
    unconfigured.prefs.delete('extensions.jadenseInZotero.token')
    await expect(unconfigured.runtime.start()).rejects.toThrow()
    expect(unconfigured.search).not.toHaveBeenCalled()
    unconfigured.runtime.dispose()
  })

  it('enforces daily scheduling, snapshot isolation, overlap protection, and unwritable storage suspension', async () => {
    const failedTick = await configured()
    failedTick.store.state.profile.automatic = true
    failedTick.search.mockRejectedValue(new Error('offline'))
    await failedTick.runtime.tick()
    await failedTick.runtime.tick()
    expect(failedTick.search).toHaveBeenCalledTimes(1)
    failedTick.runtime.dispose()

    const manual = await configured()
    manual.store.state.profile.automatic = true
    manual.search.mockImplementationOnce(async input => {
      manual.store.state.profile.keywords = ['changed']
      await input.onPage(demoPapers.slice(0, 1), 1)
    })
    await Promise.all([manual.runtime.start(), manual.runtime.start()])
    expect(manual.search).toHaveBeenCalledTimes(1)
    expect(manual.store.state.runs[0].profile.keywords).toEqual(['研究', 'retrieval'])
    await manual.runtime.tick()
    expect(manual.search).toHaveBeenCalledTimes(1)
    await manual.runtime.start()
    expect(manual.store.state.runs).toHaveLength(2)
    manual.runtime.dispose()

    const unwritable = await configured()
    unwritable.store.state.profile.automatic = true
    unwritable.store.writable = false
    await unwritable.runtime.tick()
    expect(unwritable.search).not.toHaveBeenCalled()
    unwritable.runtime.dispose()
  })

  it('plays offline demo runs with zero network requests and no schedule writes', async () => {
    vi.useFakeTimers()
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    const f = storeFixture(), prepare = vi.fn(), search = vi.fn()
    const runtime = new TrackingRuntime({}, f.store, { prepare, search })
    await runtime.ready
    const opened = vi.fn()
    const done = runtime.start('demo', opened)
    await vi.runAllTimersAsync()
    await done
    const [run] = f.store.state.runs
    expect(opened).toHaveBeenCalledWith(run.id)
    expect(run).toMatchObject({ source: 'demo', status: 'complete' })
    expect(prepare).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(f.store.state.schedule.day).toBeFalsy()
    runtime.dispose()

    const standalone = makeDemo(), stages: string[] = []
    const playing = playDemo(standalone, new AbortController().signal, () => stages.push(standalone.stage))
    await vi.runAllTimersAsync()
    await playing
    expect(standalone.status).toBe('complete')
    expect(standalone.candidates.filter(row => row.decision === 'accepted')).toHaveLength(16)
    expect(new Set(stages).size).toBeGreaterThan(1)
    expect(network).not.toHaveBeenCalled()
  })
})

describe('native import', () => {
  function native() {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('%PDF-1.7 synthetic fixture')))
    vi.stubGlobal('IOUtils', { write: vi.fn(async () => {}), remove: vi.fn(async () => {}) })
    vi.stubGlobal('PathUtils', { tempDir: 'fixture', join: (...parts: string[]) => parts.join('/') })
    const items = new Map<number, Record<string, unknown>>()
    let next = 1
    const save = vi.fn(), download = vi.fn()
    class Item {
      id = 0; key = ''; libraryID = 1; deleted = false; fields: Record<string, string> = {}; attachments: number[] = []; collections: number[] = []
      getField(name: string) { return this.fields[name] }
      setField(name: string, value: string) { this.fields[name] = value }
      setCreators(_value: unknown) {}
      setCollections(ids: number[]) { this.collections = ids }
      getCollections() { return this.collections }
      addToCollection(id: number) { this.collections.push(id) }
      getAttachments() { return this.attachments }
      async saveTx() { save(); if (!this.id) { this.id = next++; this.key = `K${this.id}` } items.set(this.id, this as unknown as Record<string, unknown>) }
    }
    const host = {
      Libraries: { get: () => ({ editable: true, filesEditable: true }) },
      Collections: { get: () => ({ libraryID: 1 }) },
      Items: { get: (id: number) => items.get(id) },
      Item,
      Search: class { libraryID = 1; addCondition() {} async search() { return [...items.keys()] } },
      Attachments: {
        importFromFile: async (input: { parentItemID: number }) => {
          download()
          const parent = items.get(input.parentItemID) as unknown as Item
          const id = next++
          items.set(id, { id, libraryID: 1, attachmentContentType: 'application/pdf', getField: () => '' })
          parent.attachments.push(id)
        },
      },
    }
    return { host: host as unknown as ZoteroLike, items, save, download }
  }

  it('imports metadata and PDF with dedupe, retries PDF-only, and adds collections without overwriting metadata', async () => {
    const f = native(), receipt = { libraryID: 1 }
    await importPaper(f.host, demoPapers[0], receipt, undefined, async () => true)
    await importPaper(f.host, demoPapers[0], { libraryID: 1 }, undefined, async () => true)
    expect(f.save).toHaveBeenCalledTimes(1)
    expect(f.download).toHaveBeenCalledTimes(1)
    expect(receipt).toMatchObject({ itemID: 1, pdf: true, uncertain: false })

    const retry = native()
    retry.download.mockImplementationOnce(() => { throw new Error('network') })
    const r2 = { libraryID: 1 }
    await importPaper(retry.host, demoPapers[0], r2, undefined, async () => true)
    expect(r2).toMatchObject({ itemID: 1, pdf: false })
    await importPaper(retry.host, demoPapers[0], r2, undefined, async () => true)
    expect(retry.save).toHaveBeenCalledTimes(1)
    expect(r2).toMatchObject({ pdf: true })

    const deferred = native(), r3 = { libraryID: 1 }
    await importPaper(deferred.host, { ...demoPapers[0], pdf: '', fullTexts: [] }, r3, 7, async () => true, false)
    expect(deferred.download).not.toHaveBeenCalled()
    const item = deferred.items.get(1)!
    const fields = item.fields as Record<string, string>
    fields.title = 'User title'
    await importPaper(deferred.host, demoPapers[0], r3, 8, async () => true, false)
    await importPaper(deferred.host, demoPapers[0], r3, 8, async () => true, true)
    expect(item.collections).toEqual([7, 8])
    expect(fields.title).toBe('User title')
    expect(deferred.save).toHaveBeenCalledTimes(2)
    expect(deferred.download).toHaveBeenCalledTimes(1)
  })

  it('serializes concurrent imports and rejects uncertain receipts, unwritable journals, or foreign collections', async () => {
    const f = native()
    await expect(importPaper(f.host, demoPapers[0], { libraryID: 1, uncertain: true }, undefined, async () => true)).rejects.toThrow()
    await expect(importPaper(f.host, demoPapers[0], { libraryID: 1 }, undefined, async () => false)).rejects.toThrow()
    await expect(importPaper(f.host, demoPapers[0], { libraryID: 2 }, 1, async () => true)).rejects.toThrow()
    expect(f.save).not.toHaveBeenCalled()

    await Promise.all([
      importPaper(f.host, demoPapers[0], { libraryID: 1 }, undefined, async () => true),
      importPaper(f.host, demoPapers[0], { libraryID: 1 }, undefined, async () => true),
    ])
    expect(f.save).toHaveBeenCalledTimes(1)
  })
})

describe('Jadense/BYOK models, score pipeline, sources, and migrations', () => {
  function gateway() {
    const f = fixture()
    const catalog = vi.spyOn(JadenseApiClient.prototype, 'getChatModels').mockResolvedValue({
      options: [{ kind: 'model', modelId: 'text', displayName: 'Text', description: '', locked: false, sortOrder: 0, capabilities: ['text'] }],
      defaultSelection: { kind: 'model', modelId: 'text' },
    })
    const send = vi.spyOn(ByokChatClient.prototype, 'send').mockImplementation(async input => {
      if (input.responseFormat === screeningResponseFormat) return '{"accepted":true,"score":8}'
      return input.messages[0].text.startsWith('Translate') ? 'machine learning' : '基于标题与摘要：结果'
    })
    return { ...f, catalog, send }
  }

  it('reuses cached Jadense judgments, isolates cache keys, tolerates offline catalogs, and validates scores', async () => {
    const f = gateway(); await f.runtime.ready
    const profile = { ...defaultProfile(), keywords: ['机器学习'], review: true }, signal = new AbortController().signal
    let session = await prepareSession(f.host, f.store, profile, signal)
    for (let i = 0; i < 2; i++) {
      expect(await session.judge(demoPapers[0], profile, signal)).toMatchObject({ accepted: true, score: { value: 8, source: 'ai-screening' } })
      expect(await session.translate('机器学习', signal)).toBe('machine learning')
      expect((await session.review(demoPapers[0], signal, true)).text).toContain('结果')
    }
    expect(f.send).toHaveBeenCalledTimes(3)
    expect(f.send.mock.calls.map(([input]) => input.responseFormat)).toEqual([screeningResponseFormat, undefined, reviewResponseFormat])
    expect(f.send.mock.calls.every(([input]) => !('durableExecution' in input))).toBe(true)

    const paper = demoPapers[0], enProfile = { ...defaultProfile(), keywords: ['learning'] }
    await session.judge(paper, enProfile, signal)
    await session.judge(paper, { ...enProfile, searchMode: 'all' }, signal)
    await session.judge({ ...paper, version: 'newversion' }, enProfile, signal)
    f.catalog.mockResolvedValue({ options: [{ kind: 'model', modelId: 'other-text', displayName: 'Text', description: '', locked: false, sortOrder: 0, capabilities: ['text'] }], defaultSelection: null })
    saveRadarModel(f.host, { route: 'jadense', selection: { kind: 'model', modelId: 'other-text' } })
    session = await prepareSession(f.host, f.store, enProfile, signal)
    await session.judge(paper, enProfile, signal)
    f.prefs.set('extensions.jadenseInZotero.token', browserAccount('new-owner-token'))
    f.catalog.mockRejectedValue(new Error('offline'))
    session = await prepareSession(f.host, f.store, enProfile, signal)
    f.send.mockResolvedValueOnce('{"accepted":"false","score":9}')
      .mockResolvedValueOnce('{"accepted":true,"score":999,"reason":"unsolicited"}')
      .mockResolvedValueOnce('{"accepted":false,"score":4}')
      .mockResolvedValue('{"text":"基于标题与摘要：检索方法评析","score":7.5,"future":true}')
    await expect(session.judge({ ...paper, id: 'invalid-score-id' }, enProfile, signal)).rejects.toThrow()
    expect(await session.judge(demoPapers[1], enProfile, signal)).toEqual({ accepted: true, score: undefined })
    expect(JSON.stringify(f.store.state.cache)).not.toContain('unsolicited')
    expect(await session.judge({ ...paper, id: 'rejected-id' }, enProfile, signal)).toEqual({ accepted: false, score: undefined })
    expect(await session.review(paper, signal, true)).toEqual({ text: '基于标题与摘要：检索方法评析', score: { value: 8, source: 'ai' } })
    expect(await session.review(paper, signal, false)).toEqual({ text: '基于标题与摘要：检索方法评析' })
  })

  it('orders screening before review, preserves screening scores or fills fallback scores, and restores legacy scores', async () => {
    const f = fixture(); await f.runtime.ready
    await f.runtime.saveProfile({ ...defaultProfile(), keywords: ['retrieval'], review: true })
    const events: string[] = []
    vi.mocked(f.session.judge).mockImplementation(async paper => { events.push(`judge:${paper.id}`); return { accepted: true, score: { value: 8, source: 'ai-screening' } } })
    vi.mocked(f.session.review).mockImplementation(async (paper, _signal, needScore) => { events.push(`review:${paper.id}`); expect(needScore).toBe(false); return { text: '预评正文', score: { value: 10, source: 'ai' } } })
    await f.runtime.start()
    expect(events).toEqual(demoPapers.slice(0, 2).flatMap(p => [`judge:${p.id}`, `review:${p.id}`]))
    expect(f.store.state.runs[0].candidates.every(row => row.score?.source === 'ai-screening' && row.score.value === 8)).toBe(true)

    vi.mocked(f.session.judge).mockResolvedValue({ accepted: true })
    vi.mocked(f.session.review).mockResolvedValue({ text: '预评正文', score: { value: 7.6, source: 'ai' } })
    await f.runtime.start()
    expect(f.store.state.runs[0].candidates[0].score).toEqual({ value: 8, source: 'ai' })

    vi.mocked(f.session.review).mockResolvedValue({ text: '', score: { value: 8, source: 'ai' } })
    await f.runtime.start()
    expect(f.store.state.runs[0].candidates[0]).toMatchObject({ decision: 'accepted', review: 'failed', score: undefined })

    f.store.state.profile.review = false
    vi.mocked(f.session.judge).mockResolvedValue({ accepted: true, score: { value: 0, source: 'ai-screening' } })
    await f.runtime.start()
    expect(visibleScore(f.store.state.runs[0].candidates[0], false)?.value).toBe(0)
    f.runtime.dispose()

    const run = makeDemo(); run.status = 'complete'
    run.candidates = [undefined, { value: 7.5, source: 'jev' }, { value: 100, source: 'ai' }, { value: 8, source: 'future' }]
      .map(score => ({ paper: demoPapers[0], decision: 'accepted', review: 'complete', text: '旧预评', imports: [], score })) as typeof run.candidates
    const restoredStore = storeFixture(JSON.stringify({ runs: [run], future: true }))
    await restoredStore.store.load()
    expect(restoredStore.store.state.runs[0].candidates.map(r => r.score)).toEqual([undefined, { value: 8, source: 'jev' }, undefined, undefined])
  })

  it('enforces source selection, runs BYOK radar with thinking effort/key rotation, and stops on config change', async () => {
    const f = fixture(); await f.runtime.ready
    f.store.state.profile = { ...defaultProfile(), keywords: ['learning'], sources: ['unknown-source'] }
    await expect(f.runtime.start()).rejects.toThrow()
    expect(f.prepare).not.toHaveBeenCalled()
    f.store.state.profile = { ...defaultProfile(), keywords: ['learning'], sources: [], automatic: true }
    await f.runtime.tick()
    expect(f.search).not.toHaveBeenCalled()

    f.prefs.delete('extensions.jadenseInZotero.token')
    expect(radarSetupIssue(f.host)).toBeTruthy()
    saveRadarModel(f.host, { route: 'byok', modelId: 'own-model', thinkingEffort: 'high' })
    expect(radarSetupIssue(f.host)).toBeTruthy()
    configureByok(f.host)
    expect(radarSetupIssue(f.host)).toBe('')

    await f.runtime.saveProfile({ ...defaultProfile(), keywords: ['learning'], automatic: true, sources: ['arxiv', 'crossref'] })
    await f.runtime.tick(); await f.runtime.tick()
    expect(f.search).toHaveBeenCalledTimes(1)
    expect(f.search).toHaveBeenCalledWith(expect.objectContaining({ sources: ['arxiv', 'crossref'] }))
    expect(f.store.state.runs[0].mode).toBe('generic')
    expect(f.store.state.runs[0].profile.sources).toEqual(['arxiv', 'crossref'])

    vi.mocked(f.session.judge).mockImplementationOnce(async () => { configureByok(f.host, 'replacement-key'); return { accepted: true } })
    await f.runtime.start()
    expect(f.store.state.runs[0]).toMatchObject({ status: 'stopped', candidates: [{ decision: 'pending' }, { decision: 'pending' }] })
    f.runtime.dispose()

    const byokRun = fixture(); await byokRun.runtime.ready
    byokRun.prefs.delete('extensions.jadenseInZotero.token')
    configureByok(byokRun.host)
    saveRadarModel(byokRun.host, { route: 'byok', modelId: 'own-model', thinkingEffort: 'high' })
    const bodies: Array<{ reasoning_effort?: string; model?: string }> = []
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      bodies.push(body)
      const prompt = body.messages.map((message: { content?: string }) => message.content ?? '').join('\n')
      const text = body.response_format?.json_schema?.name === screeningResponseFormat.name ? '{"accepted":true,"score":0}'
        : prompt.startsWith('Translate') ? 'machine learning' : '{"text":"基于标题与摘要：测试评价"}'
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    })
    vi.stubGlobal('fetch', fetcher)
    const profile = { ...defaultProfile(), keywords: ['中文'], review: true }, signal = new AbortController().signal
    const session = await prepareSession(byokRun.host, byokRun.store, profile, signal)
    expect(await session.judge(demoPapers[0], profile, signal)).toEqual({ accepted: true, score: { value: 0, source: 'ai-screening' } })
    expect(await session.translate('中文', signal)).toBe('machine learning')
    expect((await session.review(demoPapers[0], signal, true)).text).toContain('测试评价')
    expect(bodies.map(b => b.reasoning_effort)).toEqual(['high', 'high', 'high'])
    expect(bodies.every(b => b.model === 'own-v1')).toBe(true)

    const failFetch = vi.fn(async () => { throw new Error('network disconnected') })
    vi.stubGlobal('fetch', failFetch)
    const failSession = await prepareSession(byokRun.host, byokRun.store, profile, signal)
    await expect(failSession.judge(demoPapers[1], profile, signal)).rejects.toThrow('network disconnected')
    configureByok(byokRun.host, 'new-key')
    const renewed = await prepareSession(byokRun.host, byokRun.store, profile, signal)
    await expect(renewed.judge(demoPapers[1], profile, signal)).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    expect(failFetch).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(byokRun.store.state)).not.toContain('model-key')
    expect(JSON.stringify(byokRun.store.state)).not.toContain('new-key')
    byokRun.runtime.dispose()
  })

  it('migrates legacy source/route profiles once while preserving current independent radar model selections', async () => {
    for (const [mode, sourceSelectionConfirmed, expected] of [
      ['generic', false, ['arxiv']],
      ['generic', true, ['crossref', 'openalex']],
      ['jadense', false, ['crossref', 'openalex']],
    ] as const) {
      const f = storeFixture(JSON.stringify({
        version: 1,
        profile: { ...defaultProfile(), keywords: ['learning'], sources: ['crossref', 'openalex'], sourceSelectionConfirmed, automatic: true },
        schedule: { day: '2026-09-27' },
        imports: { paper: { libraryID: 1, itemID: 45 } },
      }))
      await f.store.load(mode)
      expect(f.store.state.profile.sources).toEqual(expected)
      expect(f.store.state.imports.paper.itemID).toBe(45)
      const restored = storeFixture(f.disk())
      await restored.store.load(mode === 'generic' ? 'jadense' : 'generic')
      expect(restored.store.state.profile.sources).toEqual(expected)
    }

    const migratedModel = { kind: 'model', modelId: 'deepseek-v4-flash-vision-exp' }
    for (const routeTier of ['standard', 'premium'] as const) {
      const f = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'route', routeTier } } }))
      await f.runtime.ready
      expect(f.store.state.profile.model).toEqual(migratedModel)
      expect(readRadarModel(f.host)).toEqual({ route: 'jadense', selection: migratedModel })
      f.runtime.dispose()
    }

    const prefFirst = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'model', modelId: 'older-model' } } }))
    prefFirst.prefs.set(RADAR_MODEL_PREF, JSON.stringify({ route: 'jadense', selection: { kind: 'route', routeTier: 'premium' } }))
    await prefFirst.runtime.ready
    expect(readRadarModel(prefFirst.host)).toEqual({ route: 'jadense', selection: migratedModel })
    prefFirst.runtime.dispose()

    for (const selection of [
      { route: 'jadense', selection: { kind: 'default' } },
      { route: 'jadense', selection: { kind: 'model', modelId: 'chosen-model', thinkingEffort: 'low' } },
      { route: 'byok', modelId: 'own-model', thinkingEffort: 'medium' },
    ] as const) {
      const f = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'route', routeTier: 'premium' } } }))
      const saved = JSON.stringify({ ...selection, future: true })
      f.prefs.set(RADAR_MODEL_PREF, saved)
      await f.runtime.ready
      expect(readRadarModel(f.host)).toEqual(selection)
      expect(f.prefs.get(RADAR_MODEL_PREF)).toBe(saved)
      f.runtime.dispose()
    }

    const bare = fixture(JSON.stringify({ profile: { keywords: ['retrieval'] } }))
    await bare.runtime.ready
    expect(readRadarModel(bare.host)).toEqual({ route: 'jadense', selection: { kind: 'default' } })
    bare.runtime.dispose()
  })
})
