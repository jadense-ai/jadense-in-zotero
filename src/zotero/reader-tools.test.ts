import { analysisRuntime, stopAnalysisRuntime } from './analysis-runtime'
import { openChatSidebar } from './reader-sidebar'
import { readOCRSelection, OCR_SELECTION_PREF } from './local-ocr'
import { wireJadenseMode } from './jadense-mode-ui'
vi.mock('./local-ocr', async original => ({ ...await original<typeof import('./local-ocr')>(), readOCRSelection: vi.fn() }))
vi.mock('./reader-sidebar', () => ({ openChatSidebar: vi.fn(async () => {}), removeReaderDock: vi.fn() }))
// 合成 Zotero 9 阅读器契约测试，不读取真实文库；验证坐标绑定、写入隔离和原生工具条生命周期。
import { beforeEach, describe, expect, it, vi } from "vitest"
// 原生工具交互不消费模型目录响应；真实目录冷启动另由容量接缝与XPI验收覆盖。
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))
import { initializeUiLocale, saveTheme, THEME_PREF, DISPLAY_LANGUAGE_PREF } from "./ui-preferences"
beforeEach(() => { initializeUiLocale({ locale: "zh-CN" }); vi.mocked(openChatSidebar).mockReset().mockResolvedValue(undefined) })
import { readArticleTranslationLanguages, writeArticleTranslationLanguages } from "./translation-settings"
import { saveSelectionPreferences, SELECTION_ANNOTATION_STYLE_PREF } from './selection-preferences'
import {
  readPdfForAnalysis,
  registerReaderTools,
  saveAnalysisAnnotations,
  type PdfAnalysisSnapshot,
  type ZoteroReaderHost,
  type AnalysisAnnotationLedger,
} from "./reader-tools"

function page(text: string) {
  const chars: Array<{
    c: string; rect: number[]; inlineRect: number[]; spaceAfter?: boolean;
    lineBreakAfter?: boolean; paragraphBreakAfter?: boolean; ignorable?: boolean;
  }> = []
  let x = 20
  let y = 180
  for (const c of text) {
    if (c === " " && chars.length) { chars.at(-1)!.spaceAfter = true; x += 5; continue }
    if (c === "\n" && chars.length) { chars.at(-1)!.lineBreakAfter = true; x = 20; y -= 20; continue }
    chars.push({ c, rect: [x, y, x + 5, y + 10], inlineRect: [x, y, x + 5, y + 10] })
    x += 5
  }
  if (chars.length) chars.at(-1)!.paragraphBreakAfter = true
  return { chars, viewBox: [0, 0, 600, 800] }
}

function host(pages = [page("Our method reduces error. This result requires controlled conditions.")]) {
  const annotationItems: Array<{
    annotationText: string; annotationPosition: string; getTags: () => Array<{ tag: string }>;
  }> = []
  const keys = new Map<string, unknown>()
  const item = {
    id: 11, key: "PDFKEY11", libraryID: 2, deleted: false,
    parentItem: undefined as {
      getField?: (field: string) => unknown
      getCreators?: () => unknown
    } | undefined,
    attachmentModificationTime: 100,
    getField: () => "Synthetic paper",
    isPDFAttachment: () => true,
    isEditable: vi.fn(() => true),
    getAnnotations: () => annotationItems,
  }
  const pdf = {
    numPages: pages.length,
    getPageData: vi.fn(async ({ pageIndex }: { pageIndex: number }) => pages[pageIndex]),
    getPageLabels: vi.fn(async () => pages.map((_, index) => `S${index + 1}`)),
  }
  const pdfPages: Record<number, ReturnType<typeof page>> = {}
  const reader = {
    itemID: item.id,
    _initPromise: Promise.resolve(),
    _internalReader: {
      _lastViewPrimary: true,
      _state: {} as {
        primaryViewSelectionPopup?: { annotation: { text: string; pageLabel: string; position: { pageIndex: number } } } | null;
        secondaryViewSelectionPopup?: { annotation: { text: string; pageLabel: string; position: { pageIndex: number } } } | null;
      },
      _primaryView: {
        initializedPromise: Promise.resolve(),
        _pdfPages: pdfPages,
        _ensureBasicPageData: vi.fn(async (pageIndex: number) => {
          if (!pdfPages[pageIndex]) pdfPages[pageIndex] = await pdf.getPageData({ pageIndex })
        }),
        _iframeWindow: { PDFViewerApplication: { pdfDocument: pdf } },
      },
    },
  }
  let nextKey = 0
  const saveFromJSON = vi.fn(async (_item: unknown, json: Record<string, unknown>) => {
    const saved = {
      annotationText: json.text as string,
      annotationPosition: JSON.stringify(json.position),
      getTags: () => (json.tags as Array<{ name: string }>).map(({ name }) => ({ tag: name })),
    }
    annotationItems.push(saved)
    keys.set(json.key as string, saved)
    return saved
  })
  const zotero: ZoteroReaderHost = {
    locale: "zh-CN",
    Items: { get: vi.fn(() => item), getByLibraryAndKey: vi.fn((_library, key) => keys.get(key)) },
    Reader: { _readers: [reader] },
    Annotations: { saveFromJSON },
    DataObjectUtilities: { generateKey: () => `A${String(++nextKey).padStart(7, "0")}` },
  }
  return { zotero, item, pdf, reader, annotationItems, keys, saveFromJSON }
}

function suggestion(snapshot: PdfAnalysisSnapshot) {
  return { passageId: snapshot.passages[0].id, category: "claim" as const, comment: "论点由对照实验支持。" }
}

describe("Zotero PDF analysis snapshot", () => {
  it("uses native page cache and keeps exact multibyte text, page labels and line rectangles", async () => {
    const source = page("A novel ﬁnding supports\nthe measured effect. 后续研究仍需验证此结论。")
    const fixture = host([source])
    const progress = vi.fn()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11, { onProgress: progress })

    expect(fixture.pdf.getPageData).toHaveBeenCalledWith({ pageIndex: 0 })
    expect(fixture.reader._internalReader._primaryView._ensureBasicPageData).toHaveBeenCalledWith(0)
    expect(snapshot.passages.map((passage) => passage.text)).toEqual([
      "A novel ﬁnding supports the measured effect.", "后续研究仍需验证此结论。",
    ])
    expect(snapshot.passages[0]).toMatchObject({ id: "p1-c0", pageIndex: 0, pageLabel: "S1" })
    expect(snapshot.passages[0].position.rects).toHaveLength(2)
    expect(snapshot.passages[0].position.rects[0]).toEqual([20, 180, 135, 190])
    expect(snapshot.passages[0].sortIndex).toBe("00000|000000|00610")
    expect(snapshot).toMatchObject({ itemID: 11, itemKey: "PDFKEY11", libraryID: 2, attachmentModificationTime: 100 })
    expect(progress).toHaveBeenLastCalledWith({ pagesRead: 1, totalPages: 1 })
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
  })

  it("reads structured metadata from the bibliographic parent while retaining attachment identity", async () => {
    const fixture = host()
    fixture.item.parentItem = {
      getField: (field) => ({
        title: "Parent study",
        date: "2025-11-03",
        publicationTitle: "Journal of Local Evidence",
        DOI: "10.1000/example",
      })[field] ?? "",
      getCreators: () => [
        { firstName: "Ada", lastName: "Lovelace" },
        { name: "Research Collective" },
      ],
    }

    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)

    expect(snapshot).toMatchObject({ itemID: 11, libraryID: 2, itemKey: "PDFKEY11", title: "Parent study" })
    expect(snapshot.metadata).toEqual({
      title: "Parent study",
      authors: ["Ada Lovelace", "Research Collective"],
      date: "2025-11-03",
      year: "2025",
      publicationTitle: "Journal of Local Evidence",
      doi: "10.1000/example",
    })
  })

  it("keeps analysis available when optional parent metadata cannot be read", async () => {
    const fixture = host()
    fixture.item.parentItem = {
      getField: () => { throw new Error("metadata unavailable") },
      getCreators: () => { throw new Error("creators unavailable") },
    }

    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)

    expect(snapshot.metadata).toEqual({ title: "Synthetic paper", authors: [] })
    expect(snapshot.passages).not.toHaveLength(0)
  })

  it("uses primitive page indexes across Gecko compartments instead of passing plugin objects to the PDF worker", async () => {
    const source = page("A native reader frame owns its worker request.")
    const fixture = host([source])
    const view = fixture.reader._internalReader._primaryView
    fixture.pdf.getPageData.mockRejectedValue(new Error("DataCloneError: plugin objects cannot be cloned"))
    view._ensureBasicPageData.mockImplementation(async (pageIndex) => { view._pdfPages[pageIndex] = source })
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    expect(snapshot.passages[0].text).toBe("A native reader frame owns its worker request.")
    expect(view._ensureBasicPageData).toHaveBeenCalledWith(0)
    expect(fixture.pdf.getPageData).not.toHaveBeenCalled()
  })

  it("does not invent highlights for scanned or coordinate-free PDFs", async () => {
    const scanned = host([page("")])
    await expect(readPdfForAnalysis(scanned.zotero, 11)).rejects.toThrow(/OCR/)
    const noCoordinates = page("The PDF has text without valid geometry.")
    noCoordinates.chars[4].rect = [0, 0, 0, 0]
    noCoordinates.chars[4].inlineRect = [0, 0, 0, 0]
    await expect(readPdfForAnalysis(host([noCoordinates]).zotero, 11)).rejects.toThrow(/原句/)
    expect(scanned.saveFromJSON).not.toHaveBeenCalled()
  })

  it("continues after a failed page or progress callback, and explicitly reports incomplete text coverage", async () => {
    const fixture = host([page("An initial finding is supported."), page(""), page("A later conclusion needs replication.")])
    fixture.pdf.getPageData.mockRejectedValueOnce(new Error("page unavailable"))
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11, { onProgress: () => { throw new Error("optional UI") } })
    expect(snapshot.passages.map((passage) => passage.pageIndex)).toEqual([2])
    expect(snapshot.coverage).toMatchObject({ pagesRead: 2, totalPages: 3, limited: true, pageNumbers: [2, 3] })
    expect(snapshot.coverage.warnings.join(" ")).toContain("第 1 页")
    expect(snapshot.coverage.warnings.join(" ")).toContain("第 2 页")
  })

  it("extracts every readable page before model-aware input planning", async () => {
    const fixture = host(Array.from({ length: 96 }, (_, index) => page(`This is a supported sentence from physical page ${index + 1}.`)))
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    expect(fixture.pdf.getPageData).toHaveBeenCalledTimes(96)
    expect(snapshot.passages[0].pageIndex).toBe(0)
    expect(snapshot.passages.at(-1)!.pageIndex).toBe(95)
    expect(snapshot.coverage).toMatchObject({ pagesRead: 96, totalPages: 96, limited: false })
    expect(snapshot.coverage.warnings).toEqual([])
  })

  it("evenly samples up to 80 pages including the last page when sampled mode is selected", async () => {
    const fixture = host(Array.from({ length: 96 }, (_, index) => page(`This is a supported sentence from physical page ${index + 1}.`)))
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11, { mode: "sampled" })
    expect(fixture.pdf.getPageData).toHaveBeenCalledTimes(80)
    expect(snapshot.passages[0].pageIndex).toBe(0)
    expect(snapshot.passages.at(-1)!.pageIndex).toBe(95)
    expect(snapshot.coverage).toMatchObject({ pagesRead: 80, totalPages: 96, limited: true })
    expect(snapshot.coverage.warnings.some(warning => warning.includes("80/96"))).toBe(true)
  })

  it("stops promptly while native extraction is pending", async () => {
    const fixture = host()
    const controller = new AbortController()
    fixture.pdf.getPageData.mockImplementation(() => new Promise(() => undefined))
    const pending = readPdfForAnalysis(fixture.zotero, 11, { signal: controller.signal })
    await vi.waitFor(() => expect(fixture.pdf.getPageData).toHaveBeenCalledOnce())
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  })

  it("does not stamp coordinates from a PDF changed during extraction as a new snapshot", async () => {
    const fixture = host()
    fixture.pdf.getPageData.mockImplementationOnce(async () => {
      fixture.item.attachmentModificationTime = 101
      return page("A replacement file has different coordinates.")
    })
    await expect(readPdfForAnalysis(fixture.zotero, 11)).rejects.toThrow(/读取期间已更改/)
  })
})

describe("append-only native analysis annotations", () => {
  it('does not write before a native key checkpoint and reuses that key after local storage recovers', async () => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11), ledger: AnalysisAnnotationLedger = {}
    const checkpoint = vi.fn().mockRejectedValueOnce(new Error('Synthetic full disk')).mockResolvedValue(undefined)
    const first = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger, checkpoint })
    expect(first.failed).toBe(1)
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
    const key = Object.values(ledger)[0].key
    await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger, checkpoint })
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
    expect(fixture.saveFromJSON.mock.calls[0][1].key).toBe(key)
  })

  it('reconciles a completed write whose acknowledgement was lost without adding a duplicate', async () => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11), ledger: AnalysisAnnotationLedger = {}
    const save = fixture.saveFromJSON.getMockImplementation()!
    fixture.saveFromJSON.mockImplementationOnce(async (item, json) => { await save(item, json); throw new Error('Synthetic lost receipt') })
    const first = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger, checkpoint: async () => {} })
    expect(first.failed).toBe(1)
    const next = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger: structuredClone(ledger), checkpoint: async () => {} })
    expect(next.skipped).toBe(1)
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
    expect(fixture.annotationItems).toHaveLength(1)
  })

  it('uses the saved key to reconcile after restart even before annotation enumeration refreshes', async () => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11), ledger: AnalysisAnnotationLedger = {}
    await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger, checkpoint: async () => {} })
    const key = Object.values(ledger)[0].key, saved = fixture.keys.get(key) as object
    fixture.keys.set(key, { ...saved, parentItemID: snapshot.itemID })
    fixture.annotationItems.length = 0
    const next = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { ledger: structuredClone(ledger), checkpoint: async () => {} })
    expect(next.skipped).toBe(1)
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
  })
  it.each([false, true])('deduplicates category-tagged annotations with legacy marker %s', async legacy => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    fixture.annotationItems.push({ annotationText: snapshot.passages[0].text, annotationPosition: JSON.stringify(snapshot.passages[0].position),
      getTags: () => [...(legacy ? [{ tag: 'Jadense AI' }] : []), { tag: 'Jadense AI/claim' }] })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    expect(result).toMatchObject({ created: 0, skipped: 1 })
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
  })
  it("writes only snapshot geometry and escapes model markup at the rich-text seam", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    const untrusted = {
      ...suggestion(snapshot), comment: '<img src=x onerror="attack()"> & evidence',
      itemID: 999, libraryID: 999, key: "OLDKEY01", position: { pageIndex: 999, rects: [[0, 0, 99, 99]] },
      text: "fabricated quote", extraFutureField: true,
    }
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [untrusted])
    expect(result).toMatchObject({ created: 1, skipped: 0, warnings: [] })
    expect(fixture.saveFromJSON).toHaveBeenCalledWith(fixture.item, expect.objectContaining({
      type: "highlight", text: snapshot.passages[0].text, position: snapshot.passages[0].position,
      comment: '【核心论点】\n&lt;img src=x onerror="attack()"&gt; &amp; evidence',
      tags: [{ name: "Jadense AI/claim" }, { name: "核心论点" }],
    }))
    expect(fixture.saveFromJSON.mock.calls[0][1]).not.toHaveProperty("itemID")
    expect(fixture.saveFromJSON.mock.calls[0][1].key).not.toBe("OLDKEY01")
  })

  it("serializes concurrent saves, skips duplicates on rerun and never touches manual annotations", async () => {
    const fixture = host()
    const manual = { annotationText: "User highlight", annotationPosition: "{}", getTags: () => [] }
    fixture.annotationItems.push(manual)
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    const annotations = [suggestion(snapshot), suggestion(snapshot)]
    const [first, second] = await Promise.all([
      saveAnalysisAnnotations(fixture.zotero, snapshot, annotations),
      saveAnalysisAnnotations(fixture.zotero, snapshot, annotations),
    ])
    expect(first).toMatchObject({ created: 1, skipped: 1 })
    expect(second).toMatchObject({ created: 0, skipped: 2 })
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
    expect(fixture.annotationItems[0]).toBe(manual)
  })

  it('reports OCR annotation text clipping, preserves the source, and deduplicates the saved prefix', async () => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    snapshot.passages[0].text = '😀'.repeat(7501)
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    expect(result.created).toBe(1)
    expect(result.warnings.join(' ')).toContain('7,500')
    expect(fixture.saveFromJSON.mock.calls[0][1].text).toBe('😀'.repeat(7500))
    expect(snapshot.passages[0].text).toBe('😀'.repeat(7501))
    expect((await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])).skipped).toBe(1)
    expect(fixture.saveFromJSON).toHaveBeenCalledTimes(1)
  })

  it.each(['pageLabel', 'position'] as const)('rejects an oversized annotation %s before native saving', async field => {
    const fixture = host(), snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    if (field === 'pageLabel') snapshot.passages[0].pageLabel = '中'.repeat(17)
    else snapshot.passages[0].position.rects = Array.from({ length: 10_000 }, () => [1, 2, 3, 4])
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    expect(result.failed).toBe(1)
    expect(result.warnings.join(' ')).toContain(field)
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
  })

  it("revalidates attachment ownership, editability and file version before writing", async () => {
    for (const change of ["key", "libraryID", "editable", "file"] as const) {
      const fixture = host()
      const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
      if (change === "key") fixture.item.key = "OTHERPDF"
      if (change === "libraryID") fixture.item.libraryID = 9
      if (change === "editable") fixture.item.isEditable.mockReturnValue(false)
      if (change === "file") fixture.item.attachmentModificationTime = 101
      await expect(saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])).rejects.toThrow(/已|不可/)
      expect(fixture.saveFromJSON).not.toHaveBeenCalled()
    }
  })

  it("skips a generated key collision rather than letting saveFromJSON overwrite an existing item", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    fixture.keys.set("A0000001", { isRegularItem: true })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    expect(result).toMatchObject({ created: 0, skipped: 1 })
    expect(result.warnings.join(" ")).toContain("冲突")
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
  })

  it("contains unknown passage suggestions and partial save failures to individual annotations", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    fixture.saveFromJSON.mockRejectedValueOnce(new Error("native save failed"))
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [
      { ...suggestion(snapshot), passageId: "not-from-this-document" },
      suggestion(snapshot),
      { ...suggestion(snapshot), passageId: snapshot.passages[1].id },
    ])
    expect(result).toMatchObject({ created: 1, skipped: 1, failed: 1, unprocessed: 0 })
    expect(result.warnings.join(" ")).toContain("未确认保存")
    expect(fixture.saveFromJSON).toHaveBeenCalledTimes(2)
  })

  it("keeps valid suggestions before and after malformed individual rows", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    const malformed = [null, { ...suggestion(snapshot), comment: 42 }]
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [
      suggestion(snapshot),
      ...malformed as unknown as ReturnType<typeof suggestion>[],
      { ...suggestion(snapshot), passageId: snapshot.passages[1].id },
    ])
    expect(result).toMatchObject({ created: 2, skipped: 2, failed: 0, unprocessed: 0 })
    expect(fixture.annotationItems).toHaveLength(2)
  })

  it("batches pending key checkpoints by 8 and emits per-annotation progress heartbeats", async () => {
    const sentences = Array.from({ length: 18 }, (_, idx) => `Sentence number ${idx + 1} provides distinct experimental verification.`).join(" ")
    const fixture = host([page(sentences)])
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    expect(snapshot.passages).toHaveLength(18)
    const ledger: AnalysisAnnotationLedger = {}
    const checkpoint = vi.fn(async () => {})
    const onProgress = vi.fn()
    const suggestions = snapshot.passages.map(p => ({
      passageId: p.id,
      category: "evidence" as const,
      comment: `Evidence comment for ${p.id}`,
    }))
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, suggestions, {
      ledger,
      checkpoint,
      onProgress,
    })
    expect(result).toMatchObject({ created: 18, skipped: 0, failed: 0, unprocessed: 0 })
    // 18 条批注分为 8 + 8 + 2 共 3 组，每组 1 次 pending 检查点 + 1 次 saved 检查点 = 6 次（原逐条模式需 36 次）
    expect(checkpoint).toHaveBeenCalledTimes(6)
    expect(onProgress).toHaveBeenCalledTimes(18)
    expect(onProgress).toHaveBeenLastCalledWith(18, 18)
  })

  it("isolates missing local geometry without accepting model-supplied coordinates", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    Object.assign(snapshot.passages[0], { position: null })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [
      { ...suggestion(snapshot), position: { pageIndex: 0, rects: [[0, 0, 10, 10]] } },
      { ...suggestion(snapshot), passageId: snapshot.passages[1].id },
    ] as ReturnType<typeof suggestion>[])
    expect(result).toMatchObject({ created: 1, skipped: 1, failed: 0, unprocessed: 0 })
    expect(fixture.saveFromJSON.mock.calls[0][1].text).toBe(snapshot.passages[1].text)
  })

  it.each(["key", "lookup"])("preserves successful counts and continues after a %s preparation failure", async (failure) => {
    const fixture = host([page("Our method reduces error. This result requires controlled conditions. Further study should expand the sample.")])
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    if (failure === "key") {
      fixture.zotero.DataObjectUtilities!.generateKey = vi.fn()
        .mockReturnValueOnce("A0000001").mockImplementationOnce(() => { throw new Error("key unavailable") })
        .mockReturnValueOnce("A0000003")
    } else {
      fixture.zotero.Items!.getByLibraryAndKey = vi.fn()
        .mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("lookup unavailable"))
        .mockResolvedValueOnce(undefined)
    }
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, snapshot.passages.map((passage) => ({
      ...suggestion(snapshot), passageId: passage.id,
    })))
    expect(result).toMatchObject({ created: 2, skipped: 0, failed: 1, unprocessed: 0 })
    expect(result.warnings.join(" ")).toContain("未开始写入")
    expect(fixture.saveFromJSON).toHaveBeenCalledTimes(2)
  })

  it("ignores damaged historical tags while retaining healthy duplicate detection", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    fixture.annotationItems.unshift({
      annotationText: "Damaged unrelated annotation", annotationPosition: "{}",
      getTags: () => { throw new Error("unreadable annotation") },
    })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, snapshot.passages.map((passage) => ({
      ...suggestion(snapshot), passageId: passage.id,
    })))
    expect(result).toMatchObject({ created: 1, skipped: 1, failed: 0, unprocessed: 0 })
    expect(fixture.annotationItems).toHaveLength(3)
  })

  it("does not retry a duplicate suggestion when native persistence succeeds but its acknowledgment fails", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    const save = fixture.saveFromJSON.getMockImplementation()!
    fixture.saveFromJSON.mockImplementationOnce(async (item, json) => {
      await save(item, json)
      throw new Error("native acknowledgment failed")
    })
    const annotations = [suggestion(snapshot), suggestion(snapshot), {
      ...suggestion(snapshot), passageId: snapshot.passages[1].id,
    }]
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, annotations)
    expect(result).toMatchObject({ created: 1, skipped: 1, failed: 1, unprocessed: 0 })
    expect(fixture.saveFromJSON).toHaveBeenCalledTimes(2)
    expect(fixture.annotationItems).toHaveLength(2)
    const rerun = await saveAnalysisAnnotations(fixture.zotero, snapshot, annotations)
    expect(rerun).toMatchObject({ created: 0, skipped: 3, failed: 0, unprocessed: 0 })
    expect(fixture.saveFromJSON).toHaveBeenCalledTimes(2)
  })

  it("revalidates the file after the asynchronous key collision check", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    fixture.zotero.Items!.getByLibraryAndKey = vi.fn(async () => {
      fixture.item.attachmentModificationTime = 101
      return undefined
    })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)])
    expect(result).toMatchObject({ created: 0, skipped: 0, failed: 0, unprocessed: 1 })
    expect(fixture.saveFromJSON).not.toHaveBeenCalled()
    expect(result.warnings.join(" ")).toContain("文件在解析期间已更改")
  })

  it("preserves prior saves on cancellation and stops before the next write", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    const controller = new AbortController()
    fixture.saveFromJSON.mockImplementationOnce(async () => { controller.abort(); return {} })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, snapshot.passages.map((passage) => ({
      ...suggestion(snapshot), passageId: passage.id,
    })), { signal: controller.signal })
    expect(result.created).toBe(1)
    expect(result.unprocessed).toBe(1)
    expect(result.warnings.join(" ")).toContain("已停止")
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
    await expect(saveAnalysisAnnotations(fixture.zotero, snapshot, [suggestion(snapshot)], { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" })
  })

  it("reports unprocessed suggestions after permissions change between saves", async () => {
    const fixture = host()
    const snapshot = await readPdfForAnalysis(fixture.zotero, 11)
    fixture.saveFromJSON.mockImplementationOnce(async () => { fixture.item.isEditable.mockReturnValue(false); return {} })
    const result = await saveAnalysisAnnotations(fixture.zotero, snapshot, snapshot.passages.map((passage) => ({
      ...suggestion(snapshot), passageId: passage.id,
    })))
    expect(result).toMatchObject({ created: 1, failed: 0, skipped: 0, unprocessed: 1 })
    expect(result.warnings.join(" ")).toContain("不可编辑")
    expect(result.warnings.join(" ")).toContain("1 条建议尚未处理")
    expect(fixture.saveFromJSON).toHaveBeenCalledOnce()
  })
})

class ElementStub {
  children: ElementStub[] = []
  attributes = new Map<string, string>()
  handlers = new Map<string, (event?: { key?: string; preventDefault?: () => void }) => void>()
  style = {
    cssText: "", left: "", top: "", right: "", width: "", height: "", colorScheme: "",
    background: "", visibility: "",
  }
  dataset: Record<string, string> = {}
  className = ""
  title = ""
  textContent = ""
  hidden = false
  value = ""
  disabled = false
  isConnected = true
  parent?: ElementStub
  constructor(readonly ownerDocument: DocumentStub, readonly tagName: string) {}
  remove = vi.fn(() => {
    this.isConnected = false
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this)
  })
  setAttribute(key: string, value: string) { this.attributes.set(key, value) }
  getAttribute(key: string) { return this.attributes.get(key) ?? null }
  removeAttribute(key: string) { this.attributes.delete(key) }
  get classList() {
    const classes = () => new Set(this.className.split(/\s+/).filter(Boolean))
    return {
      contains: (name: string) => classes().has(name),
      add: (...names: string[]) => { const next = classes(); for (const name of names) next.add(name); this.className = [...next].join(" ") },
      remove: (...names: string[]) => { const next = classes(); for (const name of names) next.delete(name); this.className = [...next].join(" ") },
      toggle: (name: string, force?: boolean) => {
        const next = classes()
        const add = force ?? !next.has(name)
        if (add) next.add(name); else next.delete(name)
        this.className = [...next].join(" ")
        return add
      },
    }
  }
  contains(node: ElementStub): boolean { return node === this || this.children.some(child => child.contains(node)) }
  addEventListener(event: string, handler: () => void) { this.handlers.set(event, handler) }
  removeEventListener(name: string) { this.handlers.delete(name) }
  focus(_options?: FocusOptions) { this.ownerDocument.activeElement = this }
  click() {
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    this.handlers.get("click")?.(event)
  }
  closest(selector?: string) {
    if (!selector || (selector.startsWith(".") && this.className.split(/\s+/).includes(selector.slice(1)))) return this
    let current = this.parent
    while (current) {
      if (!selector || (selector.startsWith(".") && current.className.split(/\s+/).includes(selector.slice(1)))) return current
      current = current.parent
    }
    return null
  }
  querySelectorAll(selector: string) { return descendants(this).filter(node => selector.startsWith(".") ? node.className.split(" ").includes(selector.slice(1)) : node.tagName === selector) }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] }
  getBoundingClientRect() {
    const rect = { left: 700, top: 5, bottom: 33, width: 170, height: 28, right: 870 }
    return { ...rect, toJSON: () => rect }
  }
  append(...children: ElementStub[]) {
    for (const child of children) {
      if (child.parent) child.parent.children = child.parent.children.filter((node) => node !== child)
      child.parent = this; this.children.push(child)
    }
  }
}

class DocumentStub {
  activeElement: ElementStub | null = null
  head = new ElementStub(this, "head")
  body = new ElementStub(this, "body")
  handlers = new Map<string, (event: { key: string }) => void>()
  listeners = new Map<string, Array<(event: { key: string }) => void>>()
  windowHandlers = new Map<string, () => void>()
  clipboardWrite = vi.fn()
  defaultView = {
    innerWidth: 800, innerHeight: 600,
    navigator: { clipboard: { writeText: this.clipboardWrite } },
    addEventListener: (name: string, listener: () => void) => this.windowHandlers.set(name, listener),
    removeEventListener: (name: string) => this.windowHandlers.delete(name),
  }
  getElementById(id: string) { return [...descendants(this.head), ...descendants(this.body)].find(node => (node as ElementStub & { id?: string }).id === id) }
  createElement(tagName: string) { return new ElementStub(this, tagName) }
  createElementNS(_namespace: string, tagName: string) { return this.createElement(tagName) }
  addEventListener(name: string, handler: (event: { key: string }) => void) {
    const listeners = this.listeners.get(name) ?? []
    listeners.push(handler)
    this.listeners.set(name, listeners)
    this.handlers.set(name, handler)
  }
  removeEventListener(name: string, handler?: (event: { key: string }) => void) {
    const listeners = this.listeners.get(name) ?? []
    const remaining = handler ? listeners.filter(listener => listener !== handler) : []
    if (remaining.length) {
      this.listeners.set(name, remaining)
      this.handlers.set(name, remaining.at(-1)!)
    } else {
      this.listeners.delete(name)
      this.handlers.delete(name)
    }
  }
}

function actionButtons(group: ElementStub): ElementStub[] {
  return descendants(group).filter((child) => child.attributes.has("data-jadense-action"))
}

function nativeSelectionPopup(doc: DocumentStub, events: string[] = []) {
  const popup = doc.createElement("div")
  popup.className = "selection-popup"
  const colors = doc.createElement("div")
  colors.className = "colors"
  const colorButtons = [
    "#ffd400", "#ff6666", "#5fb236", "#2ea8e5",
    "#a28ae5", "#e56eee", "#f19837", "#aaaaaa",
  ].map(color => {
    const button = doc.createElement("button")
    button.className = "toolbar-button color-button"
    button.handlers.set("click", () => events.push(`color:${color}`))
    colors.append(button)
    return button
  })
  const toggle = doc.createElement("div")
  toggle.className = "tool-toggle"
  const highlight = doc.createElement("button")
  highlight.className = "highlight active"
  const underline = doc.createElement("button")
  underline.className = "underline"
  const setMode = (type: "highlight" | "underline") => {
    events.push(`mode:${type}`)
    highlight.classList.toggle("active", type === "highlight")
    underline.classList.toggle("active", type === "underline")
  }
  highlight.handlers.set("click", () => setMode("highlight"))
  underline.handlers.set("click", () => setMode("underline"))
  toggle.append(highlight, underline)
  const wide = doc.createElement("button")
  wide.className = "toolbar-button wide-button"
  const custom = doc.createElement("div")
  custom.className = "custom-sections"
  const section = doc.createElement("div")
  section.className = "section"
  custom.append(section)
  popup.append(colors, toggle, wide, custom)
  doc.body.append(popup)
  return { popup, section, colorButtons, highlight, underline }
}

function descendants(element: ElementStub): ElementStub[] {
  return element.children.flatMap((child) => [child, ...descendants(child)])
}

function toastCard(doc: DocumentStub) {
  return doc.body.children.find(node => node.className === "jdx-toast-stack")?.children.at(-1)
}

describe("native reader toolbars", () => {
  it('expires mode feedback, replaces its timer, dismisses on Escape and clears timers on cleanup', async () => {
    vi.useFakeTimers()
    const doc = new DocumentStub(), fixture = host()
    fixture.zotero.Prefs = { get: key => key.endsWith('jadenseModeConsent') ? true : undefined }
    const cleanup = wireJadenseMode(fixture.zotero, doc.body as unknown as HTMLElement)
    try {
      const toggle = doc.body.querySelector('.jdx-mode-switch')!, status = doc.body.querySelector('.jdx-mode-status')!
      toggle.handlers.get('click')!()
      expect(status.dataset.kind).toBe('error')
      await vi.advanceTimersByTimeAsync(4999)
      expect(status.textContent).not.toBe('')
      await vi.advanceTimersByTimeAsync(1)
      expect(status.textContent).toBe('')
      toggle.handlers.get('click')!()
      expect(status.dataset.kind).toBe('notice')
      await vi.advanceTimersByTimeAsync(3000)
      expect(status.textContent).toBe('')
      toggle.handlers.get('click')!()
      await vi.advanceTimersByTimeAsync(2000)
      toggle.handlers.get('click')!()
      await vi.advanceTimersByTimeAsync(2999)
      expect(status.textContent).not.toBe('')
      doc.handlers.get('keydown')!({ key: 'Escape' })
      expect(status.textContent).toBe('')
      toggle.handlers.get('click')!()
      cleanup()
      expect(vi.getTimerCount()).toBe(0)
    } finally { cleanup(); vi.useRealTimers() }
  })
  it('declining the first mode consent preserves off and does not open connection', () => {
    const doc = new DocumentStub(), confirm = vi.fn(() => false), open = vi.fn()
    Object.assign(doc.defaultView, { confirm })
    const cleanup = wireJadenseMode(host().zotero, doc.body as unknown as HTMLElement, open)
    const toggle = doc.body.querySelector('.jdx-mode-switch')!
    toggle.handlers.get('click')!()
    expect(confirm).toHaveBeenCalledOnce(); expect(open).not.toHaveBeenCalled()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    cleanup()
  })
  it('waits by default, coalesces selection rerenders, quotes without dispatch, and cancels on unload', async () => {
    vi.useFakeTimers()
    const fixture = host(), values = new Map<string, unknown>(), register = vi.fn(), action = vi.fn()
    fixture.zotero.Prefs = { get: key => values.get(key), set: (key, value) => { values.set(key, value) } }
    fixture.zotero.Reader!.registerEventListener = register
    const stop = registerReaderTools(fixture.zotero, 'test', action)
    const doc = new DocumentStub()
    const render = (text: string) => register.mock.calls[1][1]({ reader: fixture.reader, doc, append: (node: ElementStub) => doc.body.append(node), params: { annotation: { text, position: { pageIndex: 0 } } } })
    try {
      render('Waiting'); await vi.advanceTimersByTimeAsync(400)
      expect(action).not.toHaveBeenCalled(); expect(openChatSidebar).not.toHaveBeenCalled()
      saveSelectionPreferences(fixture.zotero, { behavior: 'translate' })
      render('Translate'); render('Translate'); await vi.advanceTimersByTimeAsync(400)
      expect(action).toHaveBeenCalledTimes(1)
      expect(action).toHaveBeenCalledWith(expect.objectContaining({ text: 'Translate', kind: 'translate' }), expect.any(Object))
      saveSelectionPreferences(fixture.zotero, { behavior: 'quote' })
      render('Quoted'); await vi.advanceTimersByTimeAsync(400)
      expect(openChatSidebar).toHaveBeenCalledTimes(1)
      expect(openChatSidebar).toHaveBeenCalledWith(fixture.zotero, doc, 11, fixture.reader, { text: 'Quoted', pageIndex: 0, pageLabel: undefined })
      expect(action).toHaveBeenCalledTimes(1)
      render('Closed'); stop(); await vi.advanceTimersByTimeAsync(400)
      expect(openChatSidebar).toHaveBeenCalledTimes(1)
    } finally { stop(); vi.useRealTimers() }
  })
  it("uses the selected UI language and updates only plugin surfaces when theme preferences change", async () => {
    const fixture = host()
    const values = new Map<string, unknown>([[DISPLAY_LANGUAGE_PREF, "en-US"], [THEME_PREF, "dark"]])
    const observers = new Map<number, { key: string; update: () => void }>()
    let observerID = 0
    fixture.zotero.Prefs = {
      get: key => values.get(key),
      set: (key, value) => {
        values.set(key, value)
        for (const entry of observers.values()) if (entry.key === key) entry.update()
      },
      registerObserver: (key, update) => { observers.set(++observerID, { key, update }); return observerID },
      unregisterObserver: id => { observers.delete(id as number) },
    }
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const onAction = vi.fn(async () => ({ translation: "原样保留的 AI 译文" }))
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
    const toolbar = append.mock.calls[0][0]
    expect(descendants(toolbar).filter(node => node.dataset.jadensePdfMode).map(node => node.dataset.jadensePdfMode)).toEqual(['compare'])
    const panel = doc.body.children.find(node => node.attributes.has("data-jadense-translation-panel"))!
    const source = descendants(panel).find(node => node.attributes.get("aria-label") === "Selection source language")!
    expect(actionButtons(toolbar).map(node => node.attributes.get("aria-label"))).toEqual([
      "Start a new AI chat about this document", "Analyze document", "Quote selection",
    ])
    expect(source.children.find(node => node.value === "en")?.textContent).toBe("English")
    expect(panel.attributes.get("aria-label")).toBe("AI translation result")
    actionButtons(toolbar)[2].handlers.get("click")!()
    expect(toastCard(doc)?.children[0].textContent).toContain("Select text in the document")
    expect([toolbar, panel].map(node => node.dataset.theme)).toEqual(["dark", "dark"])
    fixture.zotero.Prefs.set!("browser.theme.toolbar-theme", 1)
    expect(toolbar.dataset.theme).toBe("dark")
    saveTheme(fixture.zotero, "system")
    expect([toolbar, panel].every(node => node.dataset.theme === "light")).toBe(true)
    fixture.zotero.Prefs.set!("browser.theme.toolbar-theme", 0)
    expect([toolbar, panel].every(node => node.dataset.theme === "dark")).toBe(true)
    saveTheme(fixture.zotero, "light")
    expect(toolbar.dataset.theme).toBe("light")
    expect(doc.body.dataset.theme).toBeUndefined()
    expect(doc.head.dataset.theme).toBeUndefined()
    register.mock.calls[1][1]({
      reader: fixture.reader, doc, append,
      params: { annotation: { text: "未经改写的中文原文", position: { pageIndex: 0 }, pageLabel: "1" } },
    })
    actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
    await vi.waitFor(() => expect(panel.children[1].children[1].textContent).toBe("原样保留的 AI 译文"))
    expect(panel.children[1].children[2].children[1].textContent).toBe("未经改写的中文原文")
    cleanup()
    stopAnalysisRuntime(fixture.zotero)
    expect(observers.size).toBe(0)
  })

  it("collapses all actions into one accessible menu and dismisses without changing selection actions", async () => {
    const fixture = host(), register = vi.fn(), onAction = vi.fn(), doc = new DocumentStub()
    fixture.zotero.Reader!.registerEventListener = register
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
    const toolbar = append.mock.calls[0][0]
    const toggle = descendants(toolbar).find(node => node.className === "jadense-reader-actions-toggle")!
    expect(toolbar.attributes.get("data-compact")).toBe("true")
    expect(toggle.attributes.get("aria-haspopup")).toBe("menu")
    expect(descendants(toolbar).some(node => node.attributes.has("data-jadense-article-languages"))).toBe(false)
    const preserveSelection = vi.fn()
    toggle.handlers.get("mousedown")!({ preventDefault: preserveSelection })
    expect(preserveSelection).toHaveBeenCalledOnce()
    toggle.handlers.get("click")!({ detail: 1 })
    expect(toggle.attributes.get("aria-expanded")).toBe("true")
    expect(doc.activeElement).toBeNull()
    toggle.handlers.get("click")!({ detail: 1 })
    toggle.handlers.get("click")!()
    const menu = doc.body.children.find(node => node.attributes.has("data-jadense-action-menu"))!
    expect(menu.attributes.get("role")).toBe("menu")
    expect(actionButtons(menu).map(node => node.attributes.get("data-jadense-action"))).toEqual(["attach", "analyze", "quote"])
    const pdfMode = descendants(menu).find(node => node.dataset.jadensePdfMode === 'compare')!
    expect(pdfMode.attributes.get('aria-label')).toBe('对照翻译')
    const readerStyle = doc.head.children.find(node => node.attributes.has('data-jadense-reader-style'))!.textContent
    expect(readerStyle).not.toContain('.jdx-mode-control')
    expect(readerStyle).toContain('.jadense-reader-brand[data-runtime="running"] svg {transform-box:fill-box;transform-origin:center;animation:jdx-analysis-logo-spin')
    expect(readerStyle).not.toContain('.jadense-reader-brand[data-runtime="running"]::after')
    expect(readerStyle).toContain('@media(prefers-reduced-motion:reduce) {[data-jadense-reader-tools] .jadense-reader-brand[data-runtime="running"] svg {animation:none;}}')
    expect(doc.activeElement).toBe(actionButtons(menu)[0])
    menu.handlers.get("keydown")!({ key: "End", preventDefault: vi.fn() })
    expect(doc.activeElement).toBe(pdfMode)
    doc.handlers.get("keydown")!({ key: "Escape" })
    expect(toggle.attributes.get("aria-expanded")).toBe("false")
    expect(doc.activeElement).toBe(toggle)
    expect(menu.parent).toBe(toolbar)
    toggle.handlers.get("click")!()
    actionButtons(menu)[0].handlers.get("click")!()
    await Promise.resolve()
    expect(openChatSidebar).toHaveBeenCalledWith(fixture.zotero, doc, 11, fixture.reader)
    expect(toggle.attributes.get("aria-expanded")).toBe("false")
    let expandedWidth = 1800
    const nativeToolbar = {
      clientWidth: 1600,
      get scrollWidth() { return toolbar.attributes.get("data-compact") === "true" ? 1550 : expandedWidth },
    }
    toolbar.closest = () => nativeToolbar
    doc.defaultView.innerWidth = 1600
    doc.windowHandlers.get("resize")!()
    expect(toolbar.attributes.get("data-compact")).toBe("true")
    doc.windowHandlers.get("resize")!()
    expect(toolbar.attributes.get("data-compact")).toBe("true")
    toggle.handlers.get("click")!()
    const focused = actionButtons(menu)[2]
    focused.focus()
    expandedWidth = 1580
    doc.windowHandlers.get("resize")!()
    expect(toolbar.attributes.get("data-compact")).toBe("false")
    expect(doc.activeElement).toBe(focused)
    doc.defaultView.innerWidth = 1200
    doc.windowHandlers.get("resize")!()
    expect(doc.activeElement).toBe(toggle)
    cleanup()
    expect(doc.handlers.size).toBe(0)
    expect(doc.windowHandlers.size).toBe(0)
  })

  it("retains saved article languages while sentence overrides retain the source snapshot and fence stale results", async () => {
    const fixture = host()
    const values = new Map<string, unknown>()
    fixture.zotero.Prefs = { get: (key) => values.get(key), set: (key, value) => { values.set(key, value) } }
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const pending: Array<{ finish: (result: { translation: string }) => void; delta?: (text: string) => void }> = []
    const onAction = vi.fn((_action: unknown, hooks?: { onTranslationText?: (text: string) => void }) =>
      new Promise<{ translation: string }>((finish) => pending.push({ finish, delta: hooks?.onTranslationText })))
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    const toolbarEvent = { reader: fixture.reader, doc, append }
    try {
      register.mock.calls[0][1](toolbarEvent)
      await writeArticleTranslationLanguages(fixture.zotero, 11, { sourceLanguage: "fr", targetLanguage: "de" })
      expect(await readArticleTranslationLanguages(fixture.zotero, 11)).toEqual({ sourceLanguage: "fr", targetLanguage: "de" })

      fixture.reader._internalReader._state.primaryViewSelectionPopup = {
        annotation: { text: "Original sentence", pageLabel: "S2", position: { pageIndex: 1 } },
      }
      register.mock.calls[1][1](toolbarEvent)
      actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
      await vi.waitFor(() => expect(pending).toHaveLength(1))
      expect(onAction.mock.calls[0][0]).toMatchObject({ languages: { sourceLanguage: "fr", targetLanguage: "de" } })
      const panel = doc.body.children.find((node) => node.attributes.has("data-jadense-translation-panel"))!
      const source = descendants(panel).find((node) => node.attributes.get("aria-label") === "本句源语言")!
      const target = descendants(panel).find((node) => node.attributes.get("aria-label") === "本句目标语言")!
      const retry = descendants(panel).find((node) => node.className === "jadense-translation-run")!
      const result = panel.children[1].children[1]
      const originalSection = panel.children[1].children[2] as ElementStub & { open?: boolean }
      expect(retry.textContent).toBe("停止")
      expect(retry.disabled).toBe(false)
      target.value = "ja"
      source.value = "auto"
      target.handlers.get("change")!()
      pending[0].delta?.("Old stream")
      expect(result.textContent).toContain("语言已修改")
      expect(retry.textContent).toBe("重新翻译")
      expect(pending).toHaveLength(1)
      fixture.reader._internalReader._state.primaryViewSelectionPopup = null
      retry.handlers.get("click")!()
      retry.handlers.get("click")!()
      await vi.waitFor(() => expect(pending).toHaveLength(2))
      expect(onAction.mock.calls[1][0]).toMatchObject({
        text: "Original sentence", pageIndex: 1, pageLabel: "S2", languages: { sourceLanguage: "auto", targetLanguage: "ja" },
      })
      pending[1].finish({ translation: "日本語の訳文" })
      await vi.waitFor(() => expect(result.textContent).toBe("日本語の訳文"))
      pending[0].finish({ translation: "Late old translation" })
      await Promise.resolve()
      await Promise.resolve()
      expect(result.textContent).toBe("日本語の訳文")
      expect(await readArticleTranslationLanguages(fixture.zotero, 11)).toEqual({ sourceLanguage: "fr", targetLanguage: "de" })

      originalSection.open = true
      fixture.reader._internalReader._state.primaryViewSelectionPopup = {
        annotation: { text: "Next sentence", pageLabel: "S3", position: { pageIndex: 2 } },
      }
      actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
      await vi.waitFor(() => expect(pending).toHaveLength(3))
      expect(originalSection.open).toBe(false)
      expect(onAction.mock.calls[2][0]).toMatchObject({ text: "Next sentence", languages: { sourceLanguage: "fr", targetLanguage: "de" } })
      pending[2].finish({ translation: "" })
      await vi.waitFor(() => expect(result.textContent).toContain("没有返回"))
      expect(retry.textContent).toBe("重新翻译")
      expect(retry.disabled).toBe(false)
    } finally { cleanup() }
  })

  it("contains unavailable article storage and allows retrying a failed sentence with different languages", async () => {
    const fixture = host()
    fixture.zotero.Prefs = { get: () => { throw new Error("unavailable") }, set: () => { throw new Error("unavailable") } }
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const onAction = vi.fn().mockRejectedValueOnce(new Error("Provider failed")).mockResolvedValue({ translation: "Recovered" })
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    try {
      register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
      fixture.reader._internalReader._state.primaryViewSelectionPopup = {
        annotation: { text: "Sentence", pageLabel: "1", position: { pageIndex: 0 } },
      }
      register.mock.calls[1][1]({ reader: fixture.reader, doc, append })
      actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
      const panel = doc.body.children.find((node) => node.attributes.has("data-jadense-translation-panel"))!
      const result = panel.children[1].children[1]
      await vi.waitFor(() => expect(result.textContent).toBe("Provider failed"))
      const target = descendants(panel).find((node) => node.attributes.get("aria-label") === "本句目标语言")!
      target.value = "ja"
      target.handlers.get("change")!()
      descendants(panel).find((node) => node.textContent === "重新翻译")!.handlers.get("click")!()
      await vi.waitFor(() => expect(result.textContent).toBe("Recovered"))
      expect(onAction.mock.calls[1][0]).toMatchObject({ languages: { sourceLanguage: "en", targetLanguage: "ja" } })
    } finally { cleanup() }
  })

  it("keeps the native toolbar and translation available when an optional cross-window observer fails", async () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const doc = new DocumentStub()
    const disconnect = vi.fn()
    Object.assign(doc.defaultView, {
      Object,
      MutationObserver: class {
        observe() { throw new TypeError("MutationObserver options unavailable across windows") }
        disconnect = disconnect
      },
    })
    const onAction = vi.fn()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    try {
      expect(() => register.mock.calls[0][1]({ reader: fixture.reader, doc, append })).not.toThrow()
      expect(append).toHaveBeenCalledOnce()
      expect(actionButtons(append.mock.calls[0][0])).toHaveLength(3)
      expect(doc.windowHandlers.has("keydown")).toBe(true)
      expect(disconnect).toHaveBeenCalledOnce()
    } finally { cleanup() }
  })

  it("translates the focused PDF split selection with live shortcuts and removes iframe listeners", async () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    let savedShortcut: unknown
    fixture.zotero.Prefs = { get: () => savedShortcut }
    const onAction = vi.fn(async () => ({ translation: "快捷键译文" }))
    const doc = new DocumentStub()
    const primaryDoc = new DocumentStub()
    const secondaryDoc = new DocumentStub()
    const internal = fixture.reader._internalReader
    Object.assign(internal._primaryView._iframeWindow, primaryDoc.defaultView, { document: primaryDoc })
    Object.assign(internal, { _secondaryView: { _iframeWindow: { ...secondaryDoc.defaultView, document: secondaryDoc } } })
    internal._state.primaryViewSelectionPopup = { annotation: { text: "Primary source", pageLabel: "1", position: { pageIndex: 0 } } }
    internal._state.secondaryViewSelectionPopup = { annotation: { text: "Split source", pageLabel: "2", position: { pageIndex: 1 } } }
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const event = { reader: fixture.reader, doc, append: vi.fn((node: ElementStub) => doc.body.append(node)) }
    register.mock.calls[0][1](event)
    register.mock.calls[0][1](event)
    await vi.waitFor(() => expect(secondaryDoc.windowHandlers.has("keydown")).toBe(true))
    const press = (target: DocumentStub, key = "t", changes: Record<string, unknown> = {}) => {
      const keyboard = {
        key, code: `Key${key.toUpperCase()}`, ctrlKey: true, altKey: true, metaKey: false, shiftKey: false,
        repeat: false, isComposing: false, defaultPrevented: false,
        target: target.body, view: target.defaultView,
        preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn(), ...changes,
      }
      const handler = target.windowHandlers.get("keydown") as unknown as (event: unknown) => void
      handler(keyboard)
      return keyboard
    }
    const key = press(secondaryDoc)
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce())
    expect(key.preventDefault).toHaveBeenCalledOnce()
    expect(onAction).toHaveBeenLastCalledWith(
      { kind: "translate", itemID: 11, text: "Split source", pageIndex: 1, pageLabel: "2", languages: { sourceLanguage: "en", targetLanguage: "zh-CN" } },
      expect.objectContaining({ onTranslationText: expect.any(Function), onTranslationProgress: expect.any(Function), signal: expect.any(AbortSignal) }),
    )
    const panel = doc.body.children.find((node) => node.attributes.has("data-jadense-translation-panel"))!
    await vi.waitFor(() => expect(panel.children[1].children[1].textContent).toBe("快捷键译文"))
    expect(press(secondaryDoc, "Escape", { ctrlKey: false, altKey: false }).preventDefault).toHaveBeenCalledOnce()
    expect(panel.hidden).toBe(true)
    expect(press(secondaryDoc, "Escape", { ctrlKey: false, altKey: false }).preventDefault).not.toHaveBeenCalled()
    savedShortcut = "Ctrl+Shift+Y"
    expect(press(primaryDoc).preventDefault).not.toHaveBeenCalled()
    press(primaryDoc, "y", { altKey: false, shiftKey: true })
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledTimes(2))
    expect(onAction.mock.calls[1][0]).toMatchObject({ text: "Primary source", pageIndex: 0 })
    savedShortcut = ""
    press(primaryDoc, "y", { altKey: false, shiftKey: true })
    await Promise.resolve()
    expect(onAction).toHaveBeenCalledTimes(2)
    cleanup()
    expect(primaryDoc.windowHandlers.size).toBe(0)
    expect(secondaryDoc.windowHandlers.size).toBe(0)
    expect(doc.windowHandlers.size).toBe(0)
    expect(doc.handlers.size).toBe(0)
  })

  it("keeps an empty shortcut selection local and ignores initialization finishing after reader closure", async () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const onAction = vi.fn()
    const doc = new DocumentStub()
    const pdfDoc = new DocumentStub()
    let finish!: () => void
    fixture.reader._initPromise = new Promise<void>((resolve) => { finish = resolve })
    Object.assign(fixture.reader._internalReader._primaryView._iframeWindow, pdfDoc.defaultView, { document: pdfDoc })
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    register.mock.calls[0][1]({ reader: fixture.reader, doc, append: vi.fn() })
    const handler = doc.windowHandlers.get("keydown") as unknown as (event: unknown) => void
    handler({ key: "t", code: "KeyT", ctrlKey: true, altKey: true, metaKey: false, shiftKey: false,
      target: doc.body, view: doc.defaultView, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() })
    expect(onAction).not.toHaveBeenCalled()
    expect(toastCard(doc)?.children[0].textContent).toContain("请先选中")
    doc.windowHandlers.get("pagehide")!()
    finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(pdfDoc.windowHandlers.size).toBe(0)
    cleanup()
  })

  it.each(['quote', 'translate'] as const)('prepares OCR before manual %s and preserves the captured range', async kind => {
    const fixture = host(), register = vi.fn(), onAction = vi.fn(async () => ({ translation: '译文' }))
    const prefs = new Map<string, unknown>([[OCR_SELECTION_PREF, true]])
    fixture.zotero.Prefs = { get: key => prefs.get(key), set: (key, value) => { prefs.set(key, value) } }
    fixture.zotero.Reader!.registerEventListener = register
    const doc = new DocumentStub(), append = vi.fn((node: ElementStub) => doc.body.append(node))
    let finish!: (text: string) => void
    vi.mocked(readOCRSelection).mockReset().mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const cleanup = registerReaderTools(fixture.zotero, 'test@jadense', onAction)
    const annotation = { text: 'raw fffff', position: { pageIndex: 0, rects: [[10, 20, 50, 80]] }, pageLabel: '1' }
    register.mock.calls[1][1]({ reader: fixture.reader, doc, append, params: { annotation } })
    actionButtons(append.mock.calls[0][0])[kind === 'translate' ? 0 : 1].handlers.get('click')!()
    annotation.position.rects[0][0] = 999
    await vi.waitFor(() => expect(readOCRSelection).toHaveBeenCalledOnce())
    expect(readOCRSelection).toHaveBeenCalledWith(expect.anything(), 11, [{ pageIndex: 0, rects: [[10, 20, 50, 80]] }], expect.anything(), expect.any(Function))
    expect(onAction).not.toHaveBeenCalled()
    finish('Recognized text\n\n$$x^2$$')
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce())
    expect(onAction.mock.calls[0][0]).toMatchObject({ kind, text: 'Recognized text\n\n$$x^2$$' })
    cleanup()
  })

  it.each(['quote', 'translate'] as const)('uses OCR for automatic %s', async behavior => {
    const fixture = host(), register = vi.fn(), onAction = vi.fn(async () => ({ translation: '译文' }))
    const prefs = new Map<string, unknown>([[OCR_SELECTION_PREF, true]])
    fixture.zotero.Prefs = { get: key => prefs.get(key), set: (key, value) => { prefs.set(key, value) } }
    saveSelectionPreferences(fixture.zotero, { behavior })
    fixture.zotero.Reader!.registerEventListener = register
    const doc = new DocumentStub(), append = vi.fn((node: ElementStub) => doc.body.append(node))
    vi.mocked(readOCRSelection).mockReset().mockResolvedValue('OCR automatic $x^2$')
    const cleanup = registerReaderTools(fixture.zotero, 'test@jadense', onAction)
    register.mock.calls[1][1]({ reader: fixture.reader, doc, append,
      params: { annotation: { text: 'raw', position: { pageIndex: 0, rects: [[10, 20, 50, 80]] } } } })
    await vi.waitFor(() => expect(readOCRSelection).toHaveBeenCalledOnce())
    if (behavior === 'translate') {
      await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce())
      expect(onAction.mock.calls[0][0]).toMatchObject({ text: 'OCR automatic $x^2$' })
    } else {
      await vi.waitFor(() => expect(openChatSidebar).toHaveBeenCalledOnce())
      expect(vi.mocked(openChatSidebar).mock.calls[0][4]).toMatchObject({ text: 'OCR automatic $x^2$' })
    }
    cleanup()
  })

  it('discards pending quote OCR when a new selection arrives', async () => {
    const fixture = host(), register = vi.fn(), onAction = vi.fn()
    fixture.zotero.Prefs = { get: key => key === OCR_SELECTION_PREF ? true : undefined }
    fixture.zotero.Reader!.registerEventListener = register
    const doc = new DocumentStub(), append = vi.fn((node: ElementStub) => doc.body.append(node))
    let finish!: (text: string) => void
    vi.mocked(readOCRSelection).mockReset().mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const cleanup = registerReaderTools(fixture.zotero, 'test@jadense', onAction)
    const render = (text: string) => register.mock.calls[1][1]({ reader: fixture.reader, doc, append,
      params: { annotation: { text, position: { pageIndex: 0, rects: [[10, 20, 50, 80]] } } } })
    render('old'); actionButtons(append.mock.calls[0][0])[1].handlers.get('click')!()
    await vi.waitFor(() => expect(readOCRSelection).toHaveBeenCalledOnce())
    render('new'); finish('old OCR')
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(onAction).not.toHaveBeenCalled()
    cleanup()
  })

  it.each(['quote', 'translate'] as const)('cleans verified duplicate glyphs and ligatures before %s without removing real repeats', async kind => {
    const source = page('ofﬁce ff 1111 S1')
    const ligature = source.chars.findIndex(char => char.c === 'ﬁ')
    source.chars.splice(ligature, 0, { ...source.chars[ligature], rect: [...source.chars[ligature].rect] })
    source.chars.at(-1)!.rect = [source.chars.at(-1)!.rect[0], 176, source.chars.at(-1)!.rect[2], 182]
    const raw = source.chars.map(char => char.c + (char.spaceAfter ? ' ' : '')).join('')
    const fixture = host([source]), register = vi.fn(), onAction = vi.fn()
    fixture.reader._internalReader._primaryView._pdfPages[0] = source
    Object.assign(fixture.reader._internalReader._primaryView, { _selectionRanges: [{ anchorOffset: 0, headOffset: source.chars.length, text: raw, position: { pageIndex: 0 } }] })
    fixture.zotero.Reader!.registerEventListener = register
    const doc = new DocumentStub(), append = vi.fn((node: ElementStub) => doc.body.append(node))
    const cleanup = registerReaderTools(fixture.zotero, 'test@jadense', onAction)
    const click = (text: string) => {
      register.mock.calls[1][1]({ reader: fixture.reader, doc, append, params: { annotation: { text, position: { pageIndex: 0 } } } })
      actionButtons(append.mock.calls.at(-1)![0])[kind === 'quote' ? 1 : 0].handlers.get('click')!()
    }
    click(raw)
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce())
    expect(onAction.mock.calls[0][0]).toMatchObject({ text: 'office ff 1111 S₁' })
    // 过期几何不能用于新选文；只规范标准连字，不压缩乱码、不扁平化 Unicode 上下标。
    click('New ﬃ ffiffiffiffi x² α₁ 1111')
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledTimes(2))
    expect(onAction.mock.calls[1][0]).toMatchObject({ text: 'New ffi ffiffiffiffi x² α₁ 1111' })
    expect(source.chars.filter(char => char.c === 'ﬁ')).toHaveLength(2)
    cleanup()
  })

  it("restores geometric super/subscripts before sending a translation action", async () => {
    const source = page("Beat signals S1, x2 and AS2 remain synchronized.")
    for (const [index, char] of source.chars.entries()) {
      if (char.c !== "1" && char.c !== "2") continue
      const [x1, , x2] = char.rect
      char.rect = source.chars[index - 1]?.c === "x"
        ? [x1, 188, x2, 194]
        : [x1, 176, x2, 182]
      char.inlineRect = [...char.rect]
    }
    const fixture = host([source])
    const view = fixture.reader._internalReader._primaryView
    view._pdfPages[0] = source
    Object.assign(view, {
      _selectionRanges: [{
        anchorOffset: 0,
        headOffset: source.chars.length,
        text: "Beat signals S1, x2 and AS2 remain synchronized.",
        position: { pageIndex: 0 },
      }],
    })
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const onAction = vi.fn()
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    register.mock.calls[1][1]({
      reader: fixture.reader,
      doc,
      append,
      params: {
        annotation: {
          text: "Beat signals S1, x2 and AS2 remain synchronized.",
          position: { pageIndex: 0 },
          pageLabel: "1",
        },
      },
    })

    actionButtons(append.mock.calls[0][0])[0].handlers.get("click")!()
    await Promise.resolve()

    await vi.waitFor(() => expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "translate", text: "Beat signals S₁, x² and AS₂ remain synchronized." }),
      expect.any(Object),
    ))

    register.mock.calls[1][1]({
      reader: fixture.reader,
      doc,
      append,
      params: { annotation: { text: "A newer S1 selection.", position: { pageIndex: 0 }, pageLabel: "1" } },
    })
    actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
    await Promise.resolve()
    await vi.waitFor(() => expect(onAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "translate", text: "A newer S1 selection." }),
      expect.any(Object),
    ))
    cleanup()
  })

  it("adds accessible toolbar and selection actions, reads the current pane and cleans up", async () => {
    const fixture = host()
    const registerEventListener = vi.fn()
    const unregisterEventListener = vi.fn()
    fixture.zotero.Reader!.registerEventListener = registerEventListener
    fixture.zotero.Reader!.unregisterEventListener = unregisterEventListener
    const onAction = vi.fn()
    const onOpenManager = vi.fn()
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction, onOpenManager)
    expect(registerEventListener.mock.calls.map(([type]) => type)).toEqual(["renderToolbar", "renderTextSelectionPopup"])
    expect(registerEventListener.mock.calls.every(([, , pluginID]) => pluginID === "test@jadense")).toBe(true)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    registerEventListener.mock.calls[0][1]({ reader: fixture.reader, doc, append })
    const toolbar = append.mock.calls[0][0] as ElementStub
    expect(descendants(toolbar).some(node => node.attributes.get('role') === 'switch')).toBe(false)
    const logoButton = toolbar.children[0]
    expect(logoButton.tagName).toBe("button")
    expect(logoButton.attributes.get("aria-label")).toBe("打开攻玉工作台")
    expect(logoButton.attributes.has("aria-hidden")).toBe(false)
    logoButton.handlers.get("click")!()
    expect(onOpenManager).toHaveBeenCalledOnce()
    expect(onOpenManager).toHaveBeenCalledWith()
    expect(onAction).not.toHaveBeenCalled()
    const buttons = actionButtons(toolbar)
    expect(buttons.map((button) => button.attributes.get("aria-label"))).toEqual(["发起新对话，向 AI 提问（当前文献）", "解析文献", "引用选文"])
    expect(buttons.map((button) => button.children[1].textContent)).toEqual(["提问", "解析", "引用"])
    const runtime = analysisRuntime(fixture.zotero as never)
    const getRun = vi.spyOn(runtime, 'get').mockReturnValue({ source: { itemID: 11, libraryID: 1, itemKey: 'PDF11', title: 'Paper', authors: [] }, message: 'Paused', busy: false, resumable: true, createdAt: new Date().toISOString() })
    runtime.stop(11)
    expect(buttons[1].attributes.get('aria-label')).toBe('继续解析')
    expect(buttons[1].children[1].textContent).toBe('继续解析')
    getRun.mockRestore()
    expect(descendants(toolbar).some(node => node.attributes.has("data-jadense-article-languages"))).toBe(false)
    expect(buttons[0].title).toBe("Jadense · 发起新对话，向 AI 提问（当前文献）")
    buttons[0].handlers.get("click")!()
    await Promise.resolve()
    expect(openChatSidebar).toHaveBeenLastCalledWith(fixture.zotero, doc, 11, fixture.reader)
    expect(buttons.every((button) => button.children[0].tagName === "svg" && button.children[0].attributes.get("aria-hidden") === "true")).toBe(true)
    expect(toolbar.children[0].className).toBe("jadense-reader-brand")
    expect(toolbar.attributes.get("aria-label")).toBe("Jadense 阅读工具")
    expect(logoButton.children[0].tagName).toBe('svg')
    expect(logoButton.children[0].attributes.has('hidden')).toBe(false)
    expect(logoButton.children[1].textContent).toBe('')
    fixture.reader._internalReader._state.secondaryViewSelectionPopup = {
      annotation: { text: "Current selection only", pageLabel: "iv", position: { pageIndex: 3 } },
    }
    fixture.reader._internalReader._lastViewPrimary = false
    buttons[2].handlers.get("click")!()
    fixture.reader._internalReader._state.secondaryViewSelectionPopup = null
    await Promise.resolve()
    expect(onAction).toHaveBeenLastCalledWith({ kind: "quote", itemID: 11, text: "Current selection only", pageIndex: 3, pageLabel: "iv" })
    registerEventListener.mock.calls[1][1]({
      reader: fixture.reader, doc, append,
      params: { annotation: { text: "Popup source text", position: { pageIndex: 1 }, pageLabel: "2" } },
    })
    const popup = append.mock.calls[1][0] as ElementStub
    const popupButtons = actionButtons(popup)
    expect(popup.children).toHaveLength(7)
    expect(popup.querySelectorAll('select')).toHaveLength(0)
    expect(popupButtons.map((button) => button.attributes.get("aria-label"))).toEqual(["翻译", "引用"])
    expect(popupButtons.map((button) => button.children[0].tagName)).toEqual(["svg", "svg"])
    expect(popupButtons.some((button) => button.querySelector(".jadense-reader-label"))).toBe(false)
    const styleTriggerButton = popup.querySelector(".jadense-selection-style-trigger")
    expect(styleTriggerButton?.attributes.get("aria-haspopup")).toBe("dialog")
    expect(styleTriggerButton?.children[0].children[0].attributes.get("transform")).toBe("rotate(-90 8 8)")
    expect(popup.querySelector(".jadense-selection-style-panel")?.attributes.get("role")).toBe("dialog")
    expect(doc.head.children).toHaveLength(2)
    popupButtons[0].handlers.get("click")!()
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledTimes(2))
    expect(onAction).toHaveBeenLastCalledWith(
      { kind: "translate", itemID: 11, text: "Popup source text", pageIndex: 1, pageLabel: "2", languages: { sourceLanguage: "en", targetLanguage: "zh-CN" } },
      expect.objectContaining({ onTranslationText: expect.any(Function), onTranslationProgress: expect.any(Function), signal: expect.any(AbortSignal) }),
    )
    cleanup()
    expect(unregisterEventListener).toHaveBeenCalledTimes(2)
    expect(toolbar.remove).toHaveBeenCalledOnce()
    expect(popup.remove).toHaveBeenCalledOnce()
    expect(doc.head.children).toHaveLength(0)
    expect(doc.body.children).toHaveLength(0)
    expect(doc.handlers.size).toBe(0)
    expect(doc.windowHandlers.size).toBe(0)
    const callCount = onAction.mock.calls.length
    logoButton.handlers.get("click")!()
    expect(onOpenManager).toHaveBeenCalledOnce()
    popupButtons[0].handlers.get("click")!()
    await Promise.resolve()
    expect(onAction).toHaveBeenCalledTimes(callCount)
  })

  it("uses the remembered native annotation mode and color across popup recreations", async () => {
    const fixture = host()
    const register = vi.fn(), onAction = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const prefs = new Map<string, unknown>()
    fixture.zotero.Prefs = {
      get: key => prefs.get(key),
      set: (key, value) => { prefs.set(key, value) },
    }
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const events: string[] = []
    const native = nativeSelectionPopup(doc, events)
    const append = vi.fn((node: ElementStub) => native.section.append(node))
    const event = {
      reader: fixture.reader,
      doc,
      append,
      params: { annotation: { text: "Selected style text", position: { pageIndex: 0 }, pageLabel: "1" } },
    }
    try {
      register.mock.calls[1][1](event)
      const group = append.mock.calls[0][0] as ElementStub
      expect(native.popup.attributes.get("data-jadense-selection-popup")).toBe("")
      expect(group.children).toHaveLength(7)
      expect(group.attributes.get("aria-label")).toBe("Jadense 选文工具")
      expect(actionButtons(group).map(button => button.attributes.get("aria-label"))).toEqual(["翻译", "引用"])
      expect(descendants(group).find(node => node.attributes.has("data-jadense-selection-action"))?.attributes.get("aria-label")).toBe("划重点")
      expect(doc.head.children.find(node => node.attributes.has("data-jadense-reader-style"))?.textContent)
        .toContain("[data-jadense-selection-popup] > .colors")

      const trigger = group.querySelector(".jadense-selection-style-trigger")!
      const preventDefault = vi.fn()
      trigger.handlers.get("mousedown")!({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
      trigger.click()
      const panel = group.querySelector(".jadense-selection-style-panel")!
      expect(panel.hidden).toBe(false)
      expect(trigger.attributes.get("aria-expanded")).toBe("true")
      const yellow = descendants(panel).find(node => node.attributes.get("data-color") === "#ffd400")!
      expect(doc.activeElement).toBe(yellow)

      const underline = descendants(panel).find(node => node.attributes.get("data-annotation-type") === "underline")!
      underline.click()
      expect(events).toEqual([])
      expect(underline.attributes.get("aria-pressed")).toBe("true")
      const blue = descendants(panel).find(node => node.attributes.get("data-color") === "#2ea8e5")!
      blue.click()
      await vi.waitFor(() => expect(events).toEqual(["mode:underline", "color:#2ea8e5"]))
      expect(JSON.parse(String(prefs.get(SELECTION_ANNOTATION_STYLE_PREF)))).toEqual({ type: "underline", color: "#2ea8e5" })
      expect(panel.hidden).toBe(true)

      const nextEvents: string[] = []
      const nextNative = nativeSelectionPopup(doc, nextEvents)
      const nextAppend = vi.fn((node: ElementStub) => nextNative.section.append(node))
      register.mock.calls[1][1]({ ...event, append: nextAppend })
      const nextGroup = nextAppend.mock.calls[0][0] as ElementStub
      descendants(nextGroup).find(node => node.attributes.has("data-jadense-selection-action"))!.click()
      await vi.waitFor(() => expect(nextEvents).toEqual(["mode:underline", "color:#2ea8e5"]))
      expect(onAction).not.toHaveBeenCalled()
    } finally { cleanup() }
  })

  it("keeps an unsaved annotation style active in memory and announces the persistence failure", async () => {
    const fixture = host()
    const register = vi.fn(), onAction = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    fixture.zotero.Prefs = {
      get: () => undefined,
      set: () => { throw new Error("preference is read-only") },
    }
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const events: string[] = []
    const native = nativeSelectionPopup(doc, events)
    const append = vi.fn((node: ElementStub) => native.section.append(node))
    const event = {
      reader: fixture.reader,
      doc,
      append,
      params: { annotation: { text: "Unsaved style text", position: { pageIndex: 0 }, pageLabel: "1" } },
    }
    try {
      register.mock.calls[1][1](event)
      const group = append.mock.calls[0][0] as ElementStub
      group.querySelector(".jadense-selection-style-trigger")!.click()
      const panel = group.querySelector(".jadense-selection-style-panel")!
      descendants(panel).find(node => node.attributes.get("data-annotation-type") === "underline")!.click()
      descendants(panel).find(node => node.attributes.get("data-color") === "#ff6666")!.click()
      await vi.waitFor(() => expect(events).toEqual(["mode:underline", "color:#ff6666"]))
      const status = descendants(doc.body).find(node => node.attributes.has("data-jadense-selection-annotation-status"))
      expect(status?.textContent).toContain("无法保存")

      const nextEvents: string[] = []
      const nextNative = nativeSelectionPopup(doc, nextEvents)
      const nextAppend = vi.fn((node: ElementStub) => nextNative.section.append(node))
      register.mock.calls[1][1]({ ...event, append: nextAppend })
      const nextGroup = nextAppend.mock.calls[0][0] as ElementStub
      descendants(nextGroup).find(node => node.attributes.has("data-jadense-selection-action"))!.click()
      await vi.waitFor(() => expect(nextEvents).toEqual(["mode:underline", "color:#ff6666"]))
    } finally { cleanup() }
  })

  it("supports keyboard swatch navigation and restores style-trigger focus on Escape", () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", vi.fn())
    const doc = new DocumentStub()
    const native = nativeSelectionPopup(doc)
    const append = vi.fn((node: ElementStub) => native.section.append(node))
    try {
      register.mock.calls[1][1]({
        reader: fixture.reader,
        doc,
        append,
        params: { annotation: { text: "Keyboard style text", position: { pageIndex: 0 }, pageLabel: "1" } },
      })
      const group = append.mock.calls[0][0] as ElementStub
      const trigger = group.querySelector(".jadense-selection-style-trigger")!
      trigger.click()
      const panel = group.querySelector(".jadense-selection-style-panel")!
      const yellow = descendants(panel).find(node => node.attributes.get("data-color") === "#ffd400")!
      const red = descendants(panel).find(node => node.attributes.get("data-color") === "#ff6666")!
      const keyEvent = { key: "ArrowRight", preventDefault: vi.fn() }
      yellow.handlers.get("keydown")!(keyEvent)
      expect(keyEvent.preventDefault).toHaveBeenCalledOnce()
      expect(doc.activeElement).toBe(red)
      expect(red.tabIndex).toBe(0)
      expect(yellow.tabIndex).toBe(-1)

      const escape = { key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() }
      ;(doc.handlers.get("keydown") as unknown as (event: typeof escape) => void)(escape)
      expect(panel.hidden).toBe(true)
      expect(trigger.attributes.get("aria-expanded")).toBe("false")
      expect(doc.activeElement).toBe(trigger)

      trigger.click()
      const outside = { key: "", target: doc.body }
      ;(doc.handlers.get("pointerdown") as unknown as (event: typeof outside) => void)(outside)
      expect(panel.hidden).toBe(true)
    } finally { cleanup() }
  })

  it("reports unavailable native annotation controls without fabricating a selection annotation", () => {
    const fixture = host()
    const register = vi.fn(), onAction = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    try {
      register.mock.calls[1][1]({
        reader: fixture.reader,
        doc,
        append,
        params: { annotation: { text: "No native controls", position: { pageIndex: 0 }, pageLabel: "1" } },
      })
      const group = append.mock.calls[0][0] as ElementStub
      descendants(group).find(node => node.attributes.has("data-jadense-selection-action"))!.click()
      expect(toastCard(doc)?.children[0].textContent).toContain("划重点控件不可用")
      expect(onAction).not.toHaveBeenCalled()
      expect(fixture.annotationItems).toHaveLength(0)
    } finally { cleanup() }
  })

  it("streams translation into a non-modal reader panel instead of opening chat UI", async () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const onAction = vi.fn(async (_action: unknown, hooks?: { onTranslationText?: (text: string) => void }) => {
      hooks?.onTranslationText?.("## 流式译文")
      return { translation: "## 完整译文\n\n- 公式：$E = mc^2$" }
    })
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    register.mock.calls[1][1]({
      reader: fixture.reader,
      doc,
      append,
      params: { annotation: { text: "Selected source", position: { pageIndex: 0 }, pageLabel: "1" } },
    })

    actionButtons(append.mock.calls[0][0])[0].handlers.get("click")!()
    const panel = doc.body.children.find((node) => node.attributes.has("data-jadense-translation-panel"))!
    await vi.waitFor(() => expect(panel.children[1].children[1].textContent).toBe("## 完整译文\n\n- 公式：$E = mc^2$"))
    expect(panel.hidden).toBe(false)
    expect(panel.attributes.get("role")).toBe("region")
    expect(panel.children[1].children.map(node => node.tagName)).toEqual(["p", "div", "details"])
    expect(panel.children[1].children[0].textContent).toBe("译文")
    expect(panel.children[1].children[2].children[0].textContent).toBe("原文")
    expect((panel.children[1].children[2] as ElementStub & { open?: boolean }).open).toBe(false)
    const readerStyle = doc.head.children.find(node => node.attributes.has("data-jadense-reader-style"))!.textContent
    expect(readerStyle).toContain('[data-jadense-translation-panel] .jadense-translation-text * {-moz-user-select:text;user-select:text;}')
    expect(panel.children[1].children[2].children[1].textContent).toBe("Selected source")
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "translate", text: "Selected source" }),
      expect.objectContaining({ onTranslationText: expect.any(Function) }),
    )
    expect(panel.children[2].children[0].className).toBe("jdx-window-appearance")
    expect(panel.children[2].children[0].children[0].textContent).toBe("外观")
    expect(descendants(panel.children[2]).some(node => node.attributes.has("data-jdx-translation-opacity"))).toBe(true)
    expect(panel.children.filter(node => node.dataset.jdxResize)).toHaveLength(8)
    panel.children[2].children[1].handlers.get("click")!()
    expect(doc.clipboardWrite).toHaveBeenCalledWith("## 完整译文\n\n- 公式：$E = mc^2$")
    cleanup()
  })

  it("dismisses a translation on outside click unless its icon-only pin is active", async () => {
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const pending: Array<{ signal?: AbortSignal; resolve: (value: { translation: string }) => void }> = []
    const onAction = vi.fn((_action: unknown, hooks?: { signal?: AbortSignal }) =>
      new Promise<{ translation: string }>((resolve) => pending.push({ signal: hooks?.signal, resolve })))
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
    const doc = new DocumentStub(), primaryDoc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    try {
      Object.assign(fixture.reader._internalReader._primaryView._iframeWindow, primaryDoc.defaultView, { document: primaryDoc })
      register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
      await vi.waitFor(() => expect(primaryDoc.windowHandlers.has("click")).toBe(true))
      register.mock.calls[1][1]({
        reader: fixture.reader,
        doc,
        append,
        params: { annotation: { text: "Selected source", position: { pageIndex: 0 }, pageLabel: "1" } },
      })
      actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
      const panel = doc.body.children.find((node) => node.attributes.has("data-jadense-translation-panel"))!
      await vi.waitFor(() => expect(pending).toHaveLength(1))
      expect(panel.hidden).toBe(false)

      const pin = descendants(panel.children[0]).find((node) => node.className === "jadense-translation-pin")!
      expect(pin.attributes.get("aria-pressed")).toBe("false")
      expect(pin.attributes.get("aria-label")).toBe("钉住浮窗")
      expect(pin.textContent).toBe("")
      expect(descendants(pin).some((node) => node.tagName === "svg")).toBe(true)

      const outsideClick = doc.handlers.get("click") as unknown as (event: { button: number; target: ElementStub }) => void
      outsideClick({ button: 0, target: panel.children[1] })
      expect(panel.hidden).toBe(false)

      pin.handlers.get("click")!()
      expect(pin.attributes.get("aria-pressed")).toBe("true")
      expect(pin.title).toBe("取消钉住浮窗")
      const pdfOutsideClick = primaryDoc.windowHandlers.get("click") as unknown as (event: { button: number; target: ElementStub }) => void
      pdfOutsideClick({ button: 0, target: primaryDoc.body })
      outsideClick({ button: 0, target: doc.body })
      expect(panel.hidden).toBe(false)
      expect(pending[0].signal?.aborted).toBe(false)

      pin.handlers.get("click")!()
      expect(pin.attributes.get("aria-pressed")).toBe("false")
      pdfOutsideClick({ button: 0, target: primaryDoc.body })
      expect(panel.hidden).toBe(true)
      expect(pending[0].signal?.aborted).toBe(true)
    } finally {
      cleanup()
      for (const request of pending) request.resolve({ translation: "late" })
    }
  })

  it("keeps empty-selection actions inside the reader with a dismissible live hint", async () => {
    vi.useFakeTimers()
    try {
      const fixture = host()
      const register = vi.fn()
      fixture.zotero.Reader!.registerEventListener = register
      const onAction = vi.fn()
      const cleanup = registerReaderTools(fixture.zotero, "test@jadense", onAction)
      const doc = new DocumentStub()
      const append = vi.fn((node: ElementStub) => doc.body.append(node))
      register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
      const buttons = actionButtons(append.mock.calls[0][0])
      const preventDefault = vi.fn()
      buttons[2].handlers.get("mousedown")!({ preventDefault })
      expect(preventDefault).toHaveBeenCalledOnce()
      buttons[2].handlers.get("click")!()
      await Promise.resolve()
      expect(onAction).not.toHaveBeenCalled()
      expect(toastCard(doc)?.children[0].textContent).toContain("先选中文献中的文字")
      expect(toastCard(doc)?.attributes.get("role")).toBe("status")
      expect(doc.body.children.find(node => node.className === "jdx-toast-stack")?.style.left).toBe("512px")
      doc.handlers.get("keydown")!({ key: "Escape" })
      expect(toastCard(doc)).toBeUndefined()
      register.mock.calls[1][1]({ reader: fixture.reader, doc, append })
      actionButtons(append.mock.calls[1][0])[0].handlers.get("click")!()
      expect(toastCard(doc)?.children[0].textContent).toContain("翻译")
      await vi.advanceTimersByTimeAsync(5000)
      expect(toastCard(doc)).toBeUndefined()
      expect(onAction).not.toHaveBeenCalled()
      cleanup()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it("shows action failures locally and removes document styling when a reader closes", async () => {
    vi.mocked(openChatSidebar).mockRejectedValueOnce(new Error("unavailable"))
    const fixture = host()
    const register = vi.fn()
    fixture.zotero.Reader!.registerEventListener = register
    const cleanup = registerReaderTools(fixture.zotero, "test@jadense", vi.fn().mockRejectedValue(new Error("unavailable")))
    const doc = new DocumentStub()
    const append = vi.fn((node: ElementStub) => doc.body.append(node))
    register.mock.calls[0][1]({ reader: fixture.reader, doc, append })
    actionButtons(append.mock.calls[0][0])[0].handlers.get("click")!()
    await vi.waitFor(() => expect(toastCard(doc)?.children[0].textContent).toContain("unavailable"))
    doc.windowHandlers.get("pagehide")!()
    expect(doc.head.children).toHaveLength(0)
    expect(doc.body.children).toHaveLength(0)
    expect(doc.handlers.size).toBe(0)
    expect(() => cleanup()).not.toThrow()
  })

  it("does not prevent ordinary chat initialization when reader hooks are unavailable", () => {
    const cleanup = registerReaderTools({}, "test@jadense", vi.fn())
    expect(() => cleanup()).not.toThrow()
    const broken: ZoteroReaderHost = { Reader: { registerEventListener: () => { throw new Error("unsupported") } } }
    expect(() => registerReaderTools(broken, "test@jadense", vi.fn())).not.toThrow()
  })
})
