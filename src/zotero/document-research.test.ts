import { browserAccount } from "../../test/browser-account"
/** 0.4.2 行为回归：完整来源覆盖、零 AI 常规引用、无副作用核验与恢复。 */
import { describe, it, expect, vi } from "vitest"
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))
vi.mock('./local-ocr', async () => ({ ensureLocalOCR: async () => {}, readOCRDocument: async (host: unknown, id: number, signal: AbortSignal) => (await import('./pdf-document')).readTextDocument(host as never, id, signal), stopLocalOCR: () => {} }))
vi.mock('./translation-chunks', async importOriginal => ({ ...await importOriginal<typeof import('./translation-chunks')>(), OCR_EXTRACTION_VERSION: 4 }))
vi.mock('@/chat/translation-queue', async importOriginal => ({ ...await importOriginal<typeof import('@/chat/translation-queue')>(), queueTranslation: async (_host: unknown, _key: string, _signal: unknown, run: () => Promise<unknown>) => run() }))
import { extractReferences, applyReferenceSuggestion, metadataMatches, parseReferenceFields, stripReferenceLabel } from "@/chat/reference-list"
import { DocumentJobs, acceptTranslations, splitTranslationText, estimateTokens } from "./document-jobs"
import { DocumentStore, type TaskIO, type TranslationPage } from "./document-store"
import { readTextDocument, textPage, orderColumnLines, navigateDocument, isLiveDocumentReader, type PdfTextDocument, type PdfLine } from "./pdf-document"
import { importReference, ReferenceVerifier } from "./reference-verification"
import { referenceRow } from "./document-ui"
import { referenceMetadataText } from "./reference-workspace"
import { FONT_SIZE_PREF, readFontSize, saveFontSize, readTranslationStyle, saveTranslationStyle } from "./ui-preferences"
import type { ZoteroLike } from "./runtime"
import * as extractionPolicy from './document-extraction'

function chars(lines: string[]) {
  return lines.flatMap(line => [...line].map((c, i) => ({ c, lineBreakAfter: i === line.length - 1, paragraphBreakAfter: i === line.length - 1, rect: [i, 10, i + 1, 20] })))
}
const citation = "[1] Smith, J. (2020). Reliable scientific evidence. Research Journal. https://doi.org/10.1234/evidence"
function document(lines: string[][] = [["References", citation]]) {
  return { source: { itemID: 11, itemKey: "PDF00001", libraryID: 1, title: "Fixture", modificationTime: 42 }, pages: lines.map((pageLines, index) => textPage(chars(pageLines), index, String(index + 1))) } satisfies PdfTextDocument
}
function host(lines: string[][] = [["References", citation]], prefs = new Map<string, unknown>()) {
  const item = { id: 11, key: "PDF00001", libraryID: 1, isPDFAttachment: () => true, getField: () => "Fixture", attachmentModificationTime: 42 }
  const view = { _ensureBasicPageData: vi.fn(async () => {}), _pdfPages: Object.fromEntries(lines.map((pageLines, i) => [i, { chars: chars(pageLines) }])), _iframeWindow: { PDFViewerApplication: { pdfDocument: { numPages: lines.length } } } }
  const reader = { itemID: 11, _internalReader: { _primaryView: view } }
  return { item, view, zotero: { Items: { get: () => item }, Reader: { _readers: [reader] }, Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => prefs.set(key, value) } } as unknown as ZoteroLike }
}
function memoryStore() {
  const files = new Map<string, string>()
  const io: TaskIO = {
    makeDirectory: vi.fn(async () => {}),
    writeUTF8: vi.fn(async (path, text) => { files.set(path, text) }),
    readUTF8: vi.fn(async path => { if (!files.has(path)) throw new Error("missing"); return files.get(path)! }),
    getChildren: vi.fn(async path => [...new Set([...files.keys()].filter(key => key.startsWith(`${path}/`)).map(key => path + "/" + key.slice(path.length + 1).split("/")[0]))]),
    remove: vi.fn(async path => { files.delete(path) }),
  }
  const paths = { profileDir: "/fixture", join: (...parts: string[]) => parts.join("/"), filename: (path: string) => path.split("/").at(-1)! }
  return { store: new DocumentStore(io, paths), reload: () => new DocumentStore(io, paths), files, io }
}
const configured = () => new Map<string, unknown>([
  ["extensions.jadenseInZotero.token", browserAccount("synthetic-only")],
  ['extensions.jadenseInZotero.referenceAIEnabled', true],
  ['extensions.jadenseInZotero.autoFollowChatModel', false],
])
function response(value: unknown) {
  const content = JSON.stringify(value)
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })
}

describe("complete PDF and reference evidence", () => {
  it("dispatches reference extraction with shared analysis OCR policy independently of Markdown", async () => {
    for (const analysis of [false, true]) {
      const prefs = new Map<string, unknown>([[extractionPolicy.MARKDOWN_OCR_PREF, !analysis], [extractionPolicy.ANALYSIS_OCR_PREF, analysis]])
      const fixture = host(undefined, prefs), memory = memoryStore()
      const jobs = new DocumentJobs(fixture.zotero, vi.fn(async () => new Response('{}')), memory.store)
      const read = vi.spyOn(extractionPolicy, 'readDocument').mockResolvedValue(document())
      try {
        await jobs.start('references', 11, true)
        expect(read).toHaveBeenLastCalledWith(fixture.zotero, 11, expect.any(AbortSignal), expect.any(Function), analysis)
        await jobs.start('extraction', 11, true)
        expect(read).toHaveBeenLastCalledWith(fixture.zotero, 11, expect.any(AbortSignal), expect.any(Function), !analysis)
      } finally { jobs.dispose(); read.mockRestore() }
    }
  })

  it("extracts IEEE, GB/T, author-year, split DOI, wrapped years, four-digit labels, and two-column citations", () => {
    const refs = extractReferences(document([["References",
      '[1] J. Smith et al., “Reliable scientific', 'evidence,” Research Journal, 2020.',
      '[2] 张三, 李四, 等. 深度学习的证据组合[J]. 科学通报, 2021, 10: 1-4.',
      '(3) Smith, J. 2020. Reliable scientific evidence. Research Journal.',
      '[4] Smith, J. (2020). Reliable scien-', 'tific evidence. Research Journal.',
      '[5] J. Smith et al. Reliable scientific evidence. Research Journal. 2020.',
    ]]))
    expect(refs.map(row => row.fields.title)).toEqual(['Reliable scientific evidence', '深度学习的证据组合', 'Reliable scientific evidence', 'Reliable scientific evidence', 'Reliable scientific evidence'])
    expect(refs[1].fields.authors).toEqual(['张三', '李四'])
    expect(refs.map(row => row.label)).toEqual(['1', '2', '3', '4', '5'])

    const cont = extractReferences(document([['References', '[1] First author,', 'Smith, J. (2020). Reliable scientific evidence.', '[2] Next author,', 'Jones, K. (2021). Another study.']]))
    expect(cont).toHaveLength(2)
    expect(cont[0].lines).toHaveLength(2)

    const dupes = extractReferences(document([["References", citation, "[2] Jones, K. (2021). A book without DOI."], ["Publisher and continuation.", citation.replace("[1]", "[3]")]]))
    expect(dupes).toHaveLength(3)
    expect(dupes[1].raw).toContain("Publisher and continuation.")
    expect(dupes[0].fields.doi).toBe(dupes[2].fields.doi)

    const authorYear = extractReferences(document([["Bibliography", citation.replace("[1] ", ""), "Jones, K. (2021). Another study. Journal. doi:10.1234/", "second", "Appendix A", "Unrelated appendix text"]]))
    expect(authorYear).toHaveLength(2)
    expect(authorYear[1].fields.doi).toBe("10.1234/second")
    expect(authorYear[1].raw).not.toContain("Appendix")

    const wrappedText = "Diddams, S. A., Hollberg, L. & Mbele, V. Molecular fingerprinting with the resolved modes of a femtosecond laser frequency comb. Nature 445, 627–630"
    for (const year of ["(2007).", "2007).", "2007.", "(2007)", "2007", "(2007a)."]) {
      for (const prefix of ["12. ", ""]) {
        const source = document([["References", prefix + wrappedText], [year, "13. Mandon, J., Guelachvili, G. & Picqué, N. Fourier transform spectroscopy with a laser frequency comb. Nat. Photon. 3, 99–102 (2009)."]])
        const parsed = extractReferences(source)
        expect(parsed).toHaveLength(2)
        expect(parsed[0].raw).toBe(`${wrappedText} ${year}`)
        expect(parsed[0].fields.year).toBe("2007")
        expect(parsed[1].label).toBe("13")
      }
      expect(stripReferenceLabel(year)).toBe(year)
      expect(parseReferenceFields(year).year).toBe("2007")
    }

    expect(extractReferences(document([["References", "[2007] Smith, J. (2020). First paper.", "(2008) Jones, K. (2021). Second paper.", "2009. Brown, A. (2022). Third paper."]])).map(row => row.label)).toEqual(["2007", "2008", "2009"])
    expect(extractReferences(document([["References", "(12)", "Smith, J. (2020). First paper.", "(13)", "Jones, K. (2021). Second paper."]])).map(row => row.label)).toEqual(["12", "13"])

    const line = (id: string, x: number, y: number, text: string): PdfLine => ({ id, text, pageIndex: 0, pageLabel: "1", rects: [[x, y - 10, x + 180, y]] })
    const lines = [line("l1", 20, 700, citation), line("r1", 320, 700, citation.replace("[1]", "[3]")), line("l2", 20, 660, citation.replace("[1]", "[2]")), line("r2", 320, 660, "continuation")]
    expect(orderColumnLines(lines).map(row => row.id)).toEqual(["l1", "l2", "r1", "r2"])
    const twoCol = document(); twoCol.pages[0].lines = [{ ...lines[0], id: "heading", text: "References" }, ...orderColumnLines(lines)]
    const colRefs = extractReferences(twoCol)
    expect(colRefs).toHaveLength(3)
    expect(colRefs.flatMap(row => row.lines).map(row => row.id)).toEqual(["l1", "l2", "r1", "r2"])
  })

  it("reads PDFs past 80 pages with scanned/failed warnings, splits text losslessly, and normalizes translation prefs", async () => {
    const longDoc = host(Array.from({ length: 83 }, (_, i) => [i === 82 ? "FINAL PAGE" : "Title"]))
    const longResult = await readTextDocument(longDoc.zotero as never, 11)
    expect(longResult.pages).toHaveLength(83)
    expect(longResult.pages[82].paragraphs[0].text).toBe("FINAL PAGE")
    expect(textPage([{ c: "x" }], 0, "i").paragraphs[0]).toMatchObject({ text: "x", rects: [] })

    const partial = host([["First"], [], ["Failed"], ["Last"]])
    partial.view._ensureBasicPageData.mockImplementation(async (index?: number) => { if (index === 2) throw new Error("page") })
    const partialResult = await readTextDocument(partial.zotero as never, 11)
    expect(partialResult.pages[1].warning).toBeTruthy()
    expect(partialResult.pages[2].warning).toBeTruthy()
    expect(partialResult.pages[3].paragraphs[0].text).toBe("Last")

    for (const source of ["Whole sentence. Next sentence. ".repeat(100), "long words without punctuation ".repeat(100), "科学🧪".repeat(200), "Hello 世界. ".repeat(150)]) {
      const parts = splitTranslationText(source, 80)
      expect(parts.join("")).toBe(source)
      expect(parts.every(part => estimateTokens(part) <= 80)).toBe(true)
      expect(parts.every(part => !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(part))).toBe(true)
    }
    const page = { translations: {} } as TranslationPage
    acceptTranslations(page, ["a", "b"], { translations: [{ id: "a", text: "one" }, { id: "a", text: "conflict" }, { id: "b", text: "two", future: true }, { id: "fake", text: "injected" }] })
    expect(page.translations).toEqual({ b: "two" })

    const values = new Map<string, unknown>()
    const prefHost = { Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => values.set(key, value) } }
    expect(readFontSize(prefHost)).toBe(13); saveFontSize(prefHost, 99); expect(readFontSize(prefHost)).toBe(24)
    values.set(FONT_SIZE_PREF, "broken"); expect(readFontSize(prefHost)).toBe(13)
    saveTranslationStyle(prefHost, "glass"); expect(readTranslationStyle(prefHost)).toBe("glass")
    saveTranslationStyle(prefHost, "future"); expect(readTranslationStyle(prefHost)).toBe("default")
  })

  it("validates AI suggestion guards, metadata matching, default-off AI, legacy labels, and reference edit/delete", async () => {
    const original = extractReferences(document([["References", "[1] Uncertain text", "continued unknown citation"]]))[0]
    expect(applyReferenceSuggestion(original, { references: [{ startLine: 0, endLine: 0 }] })).toEqual([original])
    expect(applyReferenceSuggestion(original, { references: [{ startLine: 0, endLine: 1, title: "Invented publication", DOI: "10.1234/fake" }], future: true })[0].fields).toMatchObject({ title: "" })
    expect(applyReferenceSuggestion(original, { references: [{ startLine: 0, endLine: 1 }] })[0].raw).toBe(original.raw)

    const fields = parseReferenceFields(citation)
    expect(metadataMatches(fields, { ...fields, title: "Different paper" })).toBe(true)
    expect(metadataMatches(fields, { ...fields, title: "Different paper", doi: "10.1234/other" })).toBe(false)
    expect(metadataMatches({ ...fields, doi: undefined }, { ...fields, authors: ["Smith, K."], year: "2025" })).toBe(true)

    const tokenOnly = host([['References', '[1] Unknown alpha', '[2] Unknown beta']], new Map([['extensions.jadenseInZotero.token', browserAccount('synthetic-only')]]))
    const mem1 = memoryStore(), noAiFetch = vi.fn()
    const jobs1 = new DocumentJobs(tokenOnly.zotero, noAiFetch, mem1.store)
    const t1 = await jobs1.start('references', 11); await jobs1.idle()
    expect(noAiFetch).not.toHaveBeenCalled(); expect(t1.completed).toBe(2); jobs1.dispose()

    const legacyEntry = extractReferences(document())[0]
    legacyEntry.raw = citation
    await mem1.store.saveReferences("00000000-0000-4000-8000-000000000001", [legacyEntry])
    const [loaded] = await mem1.store.references("00000000-0000-4000-8000-000000000001")
    expect(loaded.raw).toBe(citation.replace("[1] ", "")); expect(loaded.lines).toEqual(legacyEntry.lines)

    const editHost = host([["References", citation, "[2] Jones, K. (2021). Another study. Journal."]]), mem2 = memoryStore()
    const jobs2 = new DocumentJobs(editHost.zotero, vi.fn(), mem2.store)
    const t2 = await jobs2.start("references", 11); await jobs2.idle()
    const before = await mem2.store.references(t2.id), sourceLines = before[0].lines
    before[0].selectionMethod = "first-result"; before[0].verified = { title: "Previous selection", authors: [], year: "" }
    await mem2.store.saveReferences(t2.id, before)
    expect(await jobs2.updateReference(t2.id, before[0].id, "Edited, J. (2024). Edited scientific evidence. Journal.")).toBe(true)
    const edited = (await mem2.store.references(t2.id))[0]
    expect(edited).toMatchObject({ raw: "Edited, J. (2024). Edited scientific evidence. Journal.", verification: "unverified", edited: true })
    expect(edited.verified).toBeUndefined(); expect(edited.lines).toEqual(sourceLines)
    expect(await jobs2.deleteReference(t2.id, before[1].id)).toBe(true)
    expect(await mem2.store.references(t2.id)).toHaveLength(1); expect(t2.total).toBe(1); jobs2.dispose()
  })

  it("finishes direct/year-at-end title lookup before AI and sends only uncertain citations without leaking body text", async () => {
    const title = "Mid-infrared feed-forward dual-comb spectroscopy"
    for (const ending of [".", ""]) {
      const raw = `Chen, Z., Hänsch, T. W. & Picqué, N. ${title}. Proc. Natl Acad. Sci. USA 116, 3454–3459 (2019)${ending}`
      const fx = host([["References", `[1] ${raw}`]]), { store } = memoryStore()
      const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ message: { items: [{ title: [title], DOI: "10.1234/citation-fixture", published: { "date-parts": [[2019]] } }] } })))
      const jobs = new DocumentJobs(fx.zotero, fetchImpl, store)
      try {
        const task = await jobs.start("references", 11); await jobs.idle()
        const [entry] = await store.references(task.id)
        expect(entry).toMatchObject({ uncertain: false, verification: "verified", raw })
        expect(new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("query.title")).toBe(title)
      } finally { jobs.dispose() }
    }

    const fx2 = host([['References', '[1] J. Smith, “Reliable scientific evidence,” Journal.', '[2] Unknown fragment']], configured()), mem2 = memoryStore()
    const calls: string[] = []
    const fetch2 = vi.fn(async (url: string, options?: RequestInit) => {
      calls.push(url)
      if (url.startsWith('https://api.crossref.org/works?')) {
        expect(options?.credentials).toBe('omit'); expect(options?.headers).toBeUndefined()
        return new Response(JSON.stringify({ message: { items: [{ title: ['Reliable scientific evidence'], DOI: '10.1234/matched', author: [], published: { 'date-parts': [[1999]] } }] } }))
      }
      expect(String(options?.body)).not.toContain('Reliable scientific evidence')
      return response({ items: [] })
    })
    const jobs2 = new DocumentJobs(fx2.zotero, fetch2 as typeof fetch, mem2.store)
    const t2 = await jobs2.start('references', 11); await jobs2.idle()
    expect(calls).toHaveLength(2); expect((await mem2.store.references(t2.id))[0].verified?.doi).toBe('10.1234/matched'); jobs2.dispose()

    const fx3 = host([["Sensitive body must stay local.", "References", citation, "[2] Uncertain source", "continued"]], configured()), mem3 = memoryStore()
    const fetch3 = vi.fn(async () => response({ references: [{ startLine: 0, endLine: 0, title: "Fabricated", DOI: "10.1234/fake" }] }))
    const jobs3 = new DocumentJobs(fx3.zotero, fetch3 as never, mem3.store)
    const t3 = await jobs3.start("references", 11); await jobs3.idle()
    const aiCalls = () => fetch3.mock.calls.filter(call => !String(call[0]).startsWith("https://api.crossref.org/works"))
    expect(aiCalls()).toHaveLength(1)
    const sent = String(aiCalls()[0][1]?.body)
    expect(sent).toContain("Uncertain source"); expect(sent).not.toContain("Sensitive body")
    jobs3.resume(t3.id); await jobs3.idle(); expect(aiCalls()).toHaveLength(1); jobs3.dispose()
  })

  it("handles AI batch malformed JSON, 402 quota pause persistence, and rebatching pending work for a new model", async () => {
    const fx1 = host([['References', ...Array.from({ length: 17 }, (_, i) => `[${i + 1}] Unknown ${i}`)]], configured()), mem1 = memoryStore()
    const fetch1 = vi.fn(async () => response({ items: [] }))
    fetch1.mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"not JSON"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } }))
    const jobs1 = new DocumentJobs(fx1.zotero, fetch1, mem1.store)
    const t1 = await jobs1.start('references', 11); await jobs1.idle()
    expect(fetch1).toHaveBeenCalledTimes(2); expect(t1.referenceAI?.batches.map(b => b.status)).toEqual(['failed', 'complete']); jobs1.dispose()

    const fx2 = host([['References', ...Array.from({ length: 33 }, (_, i) => `[${i + 1}] Unknown source ${i}`)]], configured()), mem2 = memoryStore()
    const fetch2 = vi.fn(async () => new Response(JSON.stringify({ code: 'POINTS_INSUFFICIENT', error: '积分不足' }), { status: 402 }))
    const jobs2 = new DocumentJobs(fx2.zotero, fetch2, mem2.store)
    const t2 = await jobs2.start('references', 11); await jobs2.idle()
    expect(fetch2).toHaveBeenCalledTimes(1); expect(t2.completed).toBe(33)
    expect(t2.referenceAI?.batches.map(b => b.entryIds.length)).toEqual([16, 16, 1])
    expect(t2.referenceAI?.batches.every(b => b.status === 'failed')).toBe(true)
    jobs2.dispose()
    const reloaded = new DocumentJobs(fx2.zotero, fetch2, mem2.reload()); await reloaded.ready; await reloaded.idle()
    expect(fetch2).toHaveBeenCalledTimes(1); reloaded.dispose()

    const fx3 = host([['References', ...Array.from({ length: 17 }, (_, i) => `[${i + 1}] Unknown ${i}`)]], configured()), mem3 = memoryStore()
    let fail = true
    const fetch3 = vi.fn(async () => { if (fail) { fail = false; return new Response(JSON.stringify({ error: 'temporary outage' }), { status: 500 }) } return response({ items: [] }) })
    const jobs3 = new DocumentJobs(fx3.zotero, fetch3, mem3.store)
    const t3 = await jobs3.start('references', 11); await jobs3.idle()
    const oldPending = t3.referenceAI!.batches.filter(b => b.status === 'pending')
    for (const batch of oldPending) batch.model = 'old-model'
    jobs3.resume(t3.id, true); await jobs3.idle()
    const replacement = t3.referenceAI!.batches.filter(b => b.status !== 'failed' && b.model !== 'old-model')
    expect(replacement.every(b => b.status === 'complete')).toBe(true)
    expect(replacement.flatMap(b => b.entryIds).sort()).toEqual(oldPending.flatMap(b => b.entryIds).sort())
    jobs3.dispose()
  })

  it("cancels or skips optional AI on pref toggle, disk failure, skipReferenceAI, or immediate import while isolating local lookup", async () => {
    const importFx = host([['References', citation, '[2] Unknown fragment']], configured()), importMem = memoryStore()
    const save = vi.fn(async () => {})
    Object.assign(importFx.zotero, {
      Translate: { Search: class { setIdentifier() {} async getTranslators() { return [{}] } setTranslator() {} async translate() { return [{ title: 'Reliable scientific evidence', DOI: '10.1234/evidence' }] } } },
      Libraries: { get: () => ({ editable: true }) }, Search: class { libraryID = 1; addCondition() {} async search() { return [] } },
      Item: class { id = 50; key = 'IMPORTED'; libraryID = 1; setField() {} setCreators() {} saveTx = save },
    })
    let aiSignal: AbortSignal | undefined
    const hangAi = vi.fn((_url: unknown, options?: RequestInit) => new Promise<Response>((_res, rej) => {
      aiSignal = options?.signal ?? undefined
      aiSignal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true })
    }))
    const importJobs = new DocumentJobs(importFx.zotero, hangAi as typeof fetch, importMem.store)
    const importTask = await importJobs.start('references', 11)
    await vi.waitFor(() => expect(aiSignal).toBeDefined())
    const entries = await importMem.store.references(importTask.id)
    expect(await importJobs.import(importTask.id, [entries[0].id], 1)).toEqual({ imported: 1, failed: 0, uncertain: 0 })
    expect(aiSignal!.aborted).toBe(true); expect(save).toHaveBeenCalledOnce(); importJobs.dispose()

    const prefState = configured(), prefFx = host([['References', ...Array.from({ length: 17 }, (_, i) => `[${i + 1}] Unknown ${i}`)]], prefState), prefMem = memoryStore()
    let changed = () => {}
    Object.assign(prefFx.zotero.Prefs!, { registerObserver: (key: string, cb: () => void) => { if (key.endsWith('referenceAIEnabled')) changed = cb; return key }, unregisterObserver: vi.fn() })
    const cancelFetch = vi.fn(async () => { prefState.set('extensions.jadenseInZotero.referenceAIEnabled', false); changed(); throw new DOMException('cancelled', 'AbortError') })
    const prefJobs = new DocumentJobs(prefFx.zotero, cancelFetch, prefMem.store)
    const prefTask = await prefJobs.start('references', 11); await prefJobs.idle(); await prefJobs.idle()
    expect(cancelFetch).toHaveBeenCalledTimes(1); expect(prefTask.completed).toBe(17); prefJobs.dispose()

    const diskFx = host([['References', '[1] Unknown']], configured()), diskMem = memoryStore(), diskFetch = vi.fn()
    diskMem.io.writeUTF8 = vi.fn(async () => { throw new Error('disk full') })
    const diskJobs = new DocumentJobs(diskFx.zotero, diskFetch, diskMem.store)
    const diskTask = await diskJobs.start('references', 11); await diskJobs.idle()
    expect(diskFetch).not.toHaveBeenCalled(); expect(diskTask.referenceAI?.pausedReason).toBeTruthy(); diskJobs.dispose()

    const skipFx = host([["References", citation, "[2] Uncertain source"]], configured()), skipMem = memoryStore()
    const skipJobs = new DocumentJobs(skipFx.zotero, vi.fn(async (_u: unknown, opts: RequestInit) => { skipJobs.skipReferenceAI(skipJobs.list("references")[0].id); if (opts.signal?.aborted) throw new DOMException("cancelled", "AbortError"); return response({}) }) as never, skipMem.store)
    const skipTask = await skipJobs.start("references", 11); await skipJobs.idle(); await skipJobs.idle()
    expect(skipTask.completed).toBe(2); skipJobs.dispose()

    const localFx = host(), localMem = memoryStore(), observers = new Map<string, () => void>()
    Object.assign(localFx.zotero.Prefs!, { registerObserver: (key: string, cb: () => void) => { observers.set(key, cb); return key }, unregisterObserver() {} })
    const localFetch = vi.fn(async (_u: string, opts?: RequestInit) => { observers.get('extensions.jadenseInZotero.token')!(); expect(opts?.signal?.aborted).toBe(false); return new Response(JSON.stringify({ message: { title: ['Reliable scientific evidence'], DOI: '10.1234/evidence' } })) })
    const localJobs = new DocumentJobs(localFx.zotero, localFetch as typeof fetch, localMem.store)
    const localTask = await localJobs.start('references', 11); await localJobs.idle()
    expect(localTask.status).toBe('complete'); expect((await localMem.store.references(localTask.id))[0].verification).toBe('verified'); localJobs.dispose()
  })

  it("deduplicates starts, pauses queued jobs, aborts preparation cleanly, and serializes import with resume", async () => {
    const dedupeFx = host(), dedupeMem = memoryStore()
    let releaseRead!: () => void
    dedupeFx.view._ensureBasicPageData.mockImplementationOnce(() => new Promise<void>(resolve => { releaseRead = resolve }))
    const dedupeJobs = new DocumentJobs(dedupeFx.zotero, vi.fn(), dedupeMem.store)
    const first = dedupeJobs.start("references", 11)
    await vi.waitFor(() => expect(dedupeFx.view._ensureBasicPageData).toHaveBeenCalledTimes(1))
    const second = dedupeJobs.start("references", 11)
    releaseRead()
    expect((await first).id).toBe((await second).id)
    await dedupeJobs.idle(); expect(dedupeJobs.list("references")).toHaveLength(1); dedupeJobs.dispose()

    const queueFx = host([["References", "[1] Uncertain source"]], configured()), queueMem = memoryStore()
    const secondItem = { ...queueFx.item, id: 12, key: "PDF00002" }
    Object.assign(queueFx.zotero, { Items: { get: (id: number) => id === 12 ? secondItem : queueFx.item }, Reader: { _readers: [{ itemID: 11, _internalReader: { _primaryView: queueFx.view } }, { itemID: 12, _internalReader: { _primaryView: queueFx.view } }] } })
    let releaseQueue!: () => void
    const queueFetch = vi.fn(() => new Promise<Response>(resolve => { releaseQueue = () => resolve(response({ references: [] })) }))
    const queueJobs = new DocumentJobs(queueFx.zotero, queueFetch, queueMem.store)
    await queueJobs.start("references", 11)
    await vi.waitFor(() => expect(queueFetch).toHaveBeenCalledTimes(1))
    const queued = await queueJobs.start("references", 12)
    expect(queueJobs.referencePhase(queued.id)).toBe("queued")
    queueJobs.pause(queued.id); releaseQueue(); await queueJobs.idle()
    expect(queued.status).toBe("paused"); expect(queueFetch).toHaveBeenCalledTimes(1); queueJobs.dispose()

    const abortFx = host(), abortMem = memoryStore(), preAbort = new AbortController()
    preAbort.abort()
    const abortJobs = new DocumentJobs(abortFx.zotero, vi.fn(), abortMem.store)
    await expect(abortJobs.start("references", 11, false, { signal: preAbort.signal })).rejects.toMatchObject({ name: "AbortError" })
    expect(abortFx.view._ensureBasicPageData).not.toHaveBeenCalled()
    let releaseAbort!: () => void
    abortFx.view._ensureBasicPageData.mockImplementationOnce(() => new Promise<void>(resolve => { releaseAbort = resolve }))
    const midAbort = new AbortController()
    const pendingAbort = abortJobs.start("references", 11, false, { signal: midAbort.signal })
    await vi.waitFor(() => expect(abortFx.view._ensureBasicPageData).toHaveBeenCalled())
    midAbort.abort()
    await expect(pendingAbort).rejects.toMatchObject({ name: "AbortError" })
    releaseAbort(); await Promise.resolve()
    expect(abortJobs.list()[0].status).toBe("paused"); abortJobs.dispose()

    const serFx = host(), serMem = memoryStore(), serJobs = new DocumentJobs(serFx.zotero, vi.fn(), serMem.store)
    const serTask = await serJobs.start("references", 11); await serJobs.idle()
    const rows = await serMem.store.references(serTask.id)
    rows[0].verification = "verified"; rows[0].verified = rows[0].fields
    await serMem.store.saveReferences(serTask.id, rows)
    let releaseSearch!: () => void
    const searched = vi.fn(() => new Promise<number[]>(resolve => { releaseSearch = () => resolve([]) })), save = vi.fn(async () => {})
    Object.assign(serFx.zotero, { Libraries: { get: () => ({ editable: true }) }, Search: class { libraryID = 1; addCondition() {} search = searched }, Item: class { id = 50; key = "IMPORTED"; libraryID = 1; setField() {} setCreators() {} saveTx = save } })
    const importing = serJobs.import(serTask.id, [rows[0].id], 1)
    await vi.waitFor(() => expect(searched).toHaveBeenCalled())
    serJobs.resume(serTask.id); releaseSearch()
    expect(await importing).toEqual({ imported: 1, failed: 0, uncertain: 0 })
    await serJobs.idle()
    expect((await serMem.store.references(serTask.id))[0].imported?.itemID).toBe(50); serJobs.dispose()
  })

  it("isolates partial import failures and blocks unverified, uncertain, read-only, or foreign collection imports", async () => {
    const fx = host([["References", citation, citation.replace("[1]", "[2]")]]), mem = memoryStore()
    const jobs = new DocumentJobs(fx.zotero, vi.fn(), mem.store)
    const task = await jobs.start("references", 11); await jobs.idle()
    const entries = await mem.store.references(task.id)
    entries.forEach(entry => { entry.verification = "verified"; entry.verified = entry.fields })
    await mem.store.saveReferences(task.id, entries)
    const search = vi.fn().mockRejectedValueOnce(new Error("lookup offline")).mockResolvedValue([])
    const save = vi.fn(async () => {})
    Object.assign(fx.zotero, { Libraries: { get: () => ({ editable: true }) }, Search: class { libraryID = 1; addCondition() {} search = search }, Item: class { id = 50; key = "IMPORTED"; libraryID = 1; setField() {} setCreators() {} saveTx = save } })
    expect(await jobs.import(task.id, entries.map(e => e.id), 1)).toEqual({ imported: 1, failed: 1, uncertain: 0 })
    const after = await mem.store.references(task.id)
    expect(after[0].imported).toBeUndefined(); expect(after[1].imported?.itemID).toBe(50); jobs.dispose()

    const Item = vi.fn()
    const unverified = extractReferences(document())[0]
    await expect(importReference({ Item } as never, unverified, 1)).rejects.toThrow()
    unverified.verification = "verified"; unverified.verified = unverified.fields; unverified.importUncertain = true
    class Search { libraryID = 0; addCondition() {} async search() { return [] } }
    const guardHost = { Item, Search, Libraries: { get: () => ({ editable: true }) }, Collections: { get: () => ({ libraryID: 2 }) } }
    await expect(importReference(guardHost as never, unverified, 1)).rejects.toThrow()
    await expect(importReference(guardHost as never, unverified, 1, 9)).rejects.toThrow()
    await expect(importReference({ ...guardHost, Libraries: { get: () => ({ editable: false }) } } as never, unverified, 1)).rejects.toThrow()
    expect(Item).not.toHaveBeenCalled()
  })
})

describe("verification, reader navigation, and reference presentation", () => {
  it("resolves exact matches, first-result fallback, DOI-less books, duplicate reuse, and no-result retention", async () => {
    const empty = extractReferences(document())[0], raw = empty.raw
    delete empty.fields.doi
    await new ReferenceVerifier({}, vi.fn(async () => Response.json({ message: { items: [] } }))).verify(empty)
    expect(empty.verification).toBe("unverified"); expect(empty.raw).toBe(raw)

    const fallback = extractReferences(document())[0]
    delete fallback.fields.doi
    await new ReferenceVerifier({}, vi.fn(async () => Response.json({ message: { items: [null, { title: ["Search first result"], DOI: "10.1234/first" }, { title: ["Search second result"], DOI: "10.1234/second" }] } }))).verify(fallback)
    expect(fallback).toMatchObject({ verification: "verified", selectionMethod: "first-result", verified: expect.objectContaining({ doi: "10.1234/first" }) })
    const mem = memoryStore(), id = "00000000-0000-4000-8000-000000000001"
    await mem.store.saveReferences(id, [fallback])
    const [restored] = await mem.reload().references(id)
    expect(restored.selectionMethod).toBe("first-result")
    const saved = new Map<string, string>(), save = vi.fn(async () => {})
    const native = { Libraries: { get: () => ({ editable: true }) }, Search: class { libraryID = 1; addCondition() {} async search() { return [] } }, Item: class { id = 8; key = "FIRST008"; libraryID = 1; setField(key: string, value: string) { saved.set(key, value) } setCreators() {} saveTx = save } }
    await importReference(native, restored, 1)
    expect(saved.get("DOI")).toBe("10.1234/first")
    restored.verification = "pending"
    await new ReferenceVerifier({}, vi.fn(async () => Response.json({ message: { items: [] } }))).verify(restored)
    expect(restored.selectionMethod).toBeUndefined()

    const exact = extractReferences(document())[0]; delete exact.fields.doi
    await new ReferenceVerifier({}, vi.fn(async () => Response.json({ message: { items: [{ title: ["Unrelated"], DOI: "10.1234/u" }, { title: [exact.fields.title], DOI: "10.1234/first", author: [{ family: "First" }] }, { title: [exact.fields.title], DOI: "10.1234/second" }] } }))).verify(exact)
    expect(exact.verified).toMatchObject({ doi: "10.1234/first", authors: ["First"] })

    const book = extractReferences(document())[0]
    book.fields = { title: 'A book without DOI', authors: [], year: '' }
    await new ReferenceVerifier({}, vi.fn(async () => Response.json({ message: { items: [null, { title: ['A book without DOI'], type: 'book', author: [{ family: 'Jones', given: 'K' }], issued: { 'date-parts': [[2021]] }, URL: 'https://publisher.example/book' }] } }))).verify(book)
    expect(book.verified).toMatchObject({ title: 'A book without DOI', url: 'https://publisher.example/book', itemType: 'book' })
    const Item = vi.fn()
    const existing = { id: 9, key: 'EXISTING', libraryID: 1, getField: (key: string) => key === 'title' ? 'A BOOK WITHOUT DOI' : '' }
    expect(await importReference({ ...native, Item, Items: { get: () => existing }, Search: class { libraryID = 1; addCondition() {} async search() { return [9] } } } as never, book, 1)).toEqual({ libraryID: 1, itemID: 9, itemKey: 'EXISTING' })
    expect(Item).not.toHaveBeenCalled()
  })

  it("uses Zotero translators or credential-free Crossref lookup with caching, outage containment, and abort support", async () => {
    const doiEntry = extractReferences(document())[0]
    const crossrefFetch = vi.fn(async () => Response.json({ message: { title: ['Publisher title variant'], DOI: doiEntry.fields.doi, author: [], published: { 'date-parts': [[2024]] } } }))
    const verifier = new ReferenceVerifier({}, crossrefFetch as typeof fetch)
    await verifier.verify(doiEntry)
    await verifier.verify(extractReferences(document())[0])
    expect(doiEntry.verification).toBe('verified')
    expect(crossrefFetch).toHaveBeenCalledOnce()
    expect(crossrefFetch.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(crossrefFetch.mock.calls[0][1]?.headers).toBeUndefined()

    const outageEntry = extractReferences(document())[0], raw = outageEntry.raw
    const outageFetch = vi.fn(async () => new Response('', { status: 429 }))
    const outageVerifier = new ReferenceVerifier({}, outageFetch)
    await outageVerifier.verify(outageEntry)
    expect(outageEntry.verification).toBe('unverified'); expect(outageEntry.raw).toBe(raw)
    const abort = new AbortController(); abort.abort(); outageFetch.mockClear()
    await expect(outageVerifier.verify(outageEntry, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(outageFetch).not.toHaveBeenCalled()

    const translatorEntry = extractReferences(document())[0]
    const translate = vi.fn(async () => [{ title: "Reliable scientific evidence", DOI: "10.1234/evidence", creators: [{ lastName: "Smith", creatorType: "author" }], date: "2020" }])
    class Search { setIdentifier = vi.fn(); getTranslators = async () => [{}]; setTranslator = vi.fn(); translate = translate }
    const noFetch = vi.fn()
    await new ReferenceVerifier({ Translate: { Search } }, noFetch).verify(translatorEntry)
    expect(translatorEntry.verification).toBe("verified")
    expect(translate).toHaveBeenCalledWith({ libraryID: false, saveAttachments: false })
    expect(noFetch).not.toHaveBeenCalled()

    const titleEntry = extractReferences(document([["References", citation.split(" https:")[0]]]))[0]
    translate.mockClear()
    const candidate = { title: [titleEntry.fields.title], DOI: "10.1234/found", author: [{ family: "Smith" }], published: { "date-parts": [[2020]] } }
    await new ReferenceVerifier({ Translate: { Search } }, vi.fn(async () => Response.json({ message: { items: [candidate, { ...candidate, DOI: "10.1234/another" }] } }))).verify(titleEntry)
    expect(titleEntry.verified?.doi).toBe("10.1234/found"); expect(translate).not.toHaveBeenCalled()
  })

  it("navigates via Reader compartment cloning, targets originating Reader windows, and contains dead windows", async () => {
    const parse = vi.fn(JSON.parse), fixture = host(), navigate = vi.fn()
    const reader = { _iframeWindow: { wrappedJSObject: { JSON: { parse } } }, _internalReader: { navigate } }
    const open = vi.fn(async () => reader); Object.assign(fixture.zotero.Reader!, { open })
    await navigateDocument(fixture.zotero as never, document().source, { pageIndex: 1, rects: [[1, 2, 3, 4]] })
    expect(open).toHaveBeenCalledWith(11, { pageIndex: 1 })
    expect(navigate).toHaveBeenCalledWith({ position: { pageIndex: 1, rects: [[1, 2, 3, 4]] } }, { behavior: "instant" })
    await navigateDocument(fixture.zotero as never, document().source, { pageIndex: 1 })
    expect(navigate).toHaveBeenLastCalledWith({ pageIndex: 1 }, { behavior: "instant" })
    expect(parse).toHaveBeenCalledTimes(4)

    const readerDocument = {} as Document, open2 = vi.fn(), navigate2 = vi.fn()
    Object.assign(fixture.zotero.Reader!, { open: open2, _readers: [{ itemID: 11, _iframeWindow: { document: {} }, navigate: vi.fn() }, { itemID: 11, _iframeWindow: { document: readerDocument }, navigate: navigate2 }] })
    await navigateDocument(fixture.zotero as never, document().source, { pageIndex: 1 }, readerDocument)
    expect(open2).not.toHaveBeenCalled(); expect(navigate2).toHaveBeenCalledWith({ pageIndex: 1 })

    expect(isLiveDocumentReader({ get _iframeWindow(): Window { throw new Error("can't access dead object") } })).toBe(false)
    expect(isLiveDocumentReader({ _iframeWindow: { closed: true } })).toBe(false)
    expect(isLiveDocumentReader({ _iframeWindow: { closed: false } })).toBe(true)
  })

  it("bounds displayed author text without mutating metadata and keeps unverified row locate/search interactive", () => {
    const metadata = { title: "Result title", authors: Array.from({ length: 100 }, (_, i) => `${i} ${"Long author name ".repeat(12)}`), year: "1970", doi: "10.1234/result" }
    const original = structuredClone(metadata)
    const parts = referenceMetadataText(metadata).split(" · ")
    expect(Array.from(parts[1])).toHaveLength(81)
    expect(parts[1].endsWith("…")).toBe(true)
    expect(metadata).toEqual(original)
    expect(referenceMetadataText({ ...metadata, authors: ["A", "B", "C", "D"] })).toContain("A; B; C…")

    const tags: string[] = [], buttons: Array<{ textContent: string; click?: () => void }> = []
    const doc = { createElementNS: (_ns: string, tag: string) => { tags.push(tag); const node = { textContent: "", dataset: {}, append() {}, className: "", click: undefined as (() => void) | undefined, addEventListener(_event: string, handler: () => void) { this.click = handler } }; if (tag === "button") buttons.push(node); return node } }
    const locate = vi.fn(), open = vi.fn(), save = vi.fn()
    referenceRow(doc as never, extractReferences(document())[0], save, locate, open, vi.fn())
    buttons[0].click!(); buttons[1].click!()
    expect(locate).toHaveBeenCalledOnce(); expect(open.mock.calls[0][0]).toContain("https://search.crossref.org/")
    expect(tags).not.toContain("input"); expect(save).not.toHaveBeenCalled()
  })
})
