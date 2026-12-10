import { browserAccount } from "../../test/browser-account"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { JadenseFavoriteExportItem } from "@/sync/metadata"
import {
  clearConnection,
  countPendingPdfUploadAttempts,
  listFavoriteFoldersForConnection,
  PREF_COLLECTION_SYNC_LINKS,
  previewSelectedCollectionUpload,
  pullFavoriteFolderToZotero,
  pushSelectedCollectionToJadense,
  pushSelectedItemsToJadense,
  readConnection,
  readFavoriteFoldersCache,
  refreshFavoriteFoldersCache,
  saveDefaultFolderId,
  type ZoteroLike,
} from "./runtime"

const SYNC_MAPPING_PREF_KEY = "extensions.jadenseInZotero.syncMappings"
const PDF_UPLOAD_ATTEMPTS_PREF = "extensions.jadenseInZotero.pdfUploadAttempts"
type FakeFieldMap = Record<string, string>

class FakeZoteroItem {
  readonly id: number
  libraryID: string | number = 1
  readonly itemType: string
  readonly key: string
  private readonly fields: FakeFieldMap = {}
  private creators: unknown[] = []
  private tags: unknown[] = []
  private readonly attachmentIDs: Array<string | number> = []

  constructor(itemType: string, key: string) {
    this.itemType = itemType
    this.key = key
    this.id = Number(key.replace(/^I/, ""))
  }
  setField(field: string, value: string) { this.fields[field] = value }
  getField(field: string) { return this.fields[field] ?? "" }
  setCreators(creators: unknown[]) { this.creators = creators }
  getCreators() { return this.creators }
  setTags(tags: unknown[]) { this.tags = tags }
  getTags() { return this.tags }
  isRegularItem() { return true }
  isNote() { return false }
  isAttachment() { return false }
  getAttachments() { return this.attachmentIDs }
  addAttachment(attachmentID: string | number) { this.attachmentIDs.push(attachmentID) }
  async saveTx() { return this.key }
}

class FakeZoteroAttachment {
  readonly id: number
  readonly key: string
  libraryID: string | number = 1
  readonly itemType = "attachment"
  file: Blob | null
  private readonly fields: FakeFieldMap = {}

  constructor(id: number, input: { title: string; contentType?: string; file?: Blob | null }) {
    this.id = id
    this.key = `A${id}`
    this.file = input.file === undefined ? new Blob(["pdf"], { type: "application/pdf" }) : input.file
    this.fields.title = input.title
    this.fields.contentType = input.contentType ?? "application/pdf"
  }
  getField(field: string) { return this.fields[field] ?? "" }
  isRegularItem() { return false }
  isNote() { return false }
  isAttachment() { return true }
}

class FakeZoteroCollection {
  readonly id: number
  readonly key: string
  libraryID: string | number = 1
  name = ""
  readonly itemIDs = new Set<string | number>()
  readonly childItems: Array<unknown> = []
  readonly childCollections: Array<unknown> = []

  constructor(id: number) { this.id = id; this.key = `C${id}` }
  addItem(itemID: string | number) { this.itemIDs.add(itemID) }
  getChildItems() { return this.childItems }
  getChildCollections() { return this.childCollections }
  async saveTx() { return this.id }
}

function createFakeZotero() {
  const prefs = new Map<string, unknown>()
  const items: FakeZoteroItem[] = []
  const attachments: FakeZoteroAttachment[] = []
  const collections: FakeZoteroCollection[] = []
  const selectedItems: unknown[] = []
  let selectedCollection: unknown = null, nextKey = 1, nextAttachmentId = 1000, nextCollectionId = 1

  class Item extends FakeZoteroItem {
    constructor(itemType: string) { super(itemType, `I${nextKey++}`) }
    override async saveTx() { if (!items.includes(this)) items.push(this); return super.saveTx() }
  }
  class Collection extends FakeZoteroCollection {
    constructor() { super(nextCollectionId++) }
    override async saveTx() { if (!collections.includes(this)) collections.push(this); return super.saveTx() }
  }

  const zotero: ZoteroLike = {
    Prefs: { get: (k) => prefs.get(k), set: (k, v) => prefs.set(k, v), clear: (k) => prefs.delete(k) },
    Libraries: { userLibraryID: 1 },
    Items: {
      get: vi.fn((id: string | number) => [...items, ...attachments].find((i) => String(i.id) === String(id)) ?? null),
      getByLibraryAndKey: vi.fn((lib: string | number, key: string) => items.find((i) => String(i.libraryID) === String(lib) && i.key === key) ?? null),
      getAll: vi.fn(() => items),
    },
    Collections: {
      get: vi.fn((id: string | number) => collections.find((c) => String(c.id) === String(id)) ?? null),
      getByLibrary: vi.fn((lib?: string | number) => collections.filter((c) => lib === undefined || String(c.libraryID) === String(lib))),
    },
    getActiveZoteroPane: () => ({ getSelectedItems: () => selectedItems, getSelectedCollection: () => selectedCollection }),
    Item,
    Collection,
  }

  const seedItem = (fields: FakeFieldMap) => {
    const item = new FakeZoteroItem("journalArticle", `I${nextKey++}`)
    for (const [k, v] of Object.entries(fields)) item.setField(k, v)
    items.push(item); return item
  }
  const seedAttachment = (input: { title: string; contentType?: string; file?: Blob | null }) => {
    const att = new FakeZoteroAttachment(nextAttachmentId++, input)
    attachments.push(att); return att
  }
  const seedCollection = (name: string) => {
    const col = new FakeZoteroCollection(nextCollectionId++); col.name = name
    collections.push(col); return col
  }

  prefs.set("extensions.jadenseInZotero.baseUrl", "http://localhost:3000")
  prefs.set("extensions.jadenseInZotero.token", browserAccount("jdx_ext_test", "http://localhost:3000"))
  saveDefaultFolderId(zotero, "folder-1")

  return { zotero, prefs, items, attachments, collections, selectedItems, setSelectedCollection: (c: unknown) => { selectedCollection = c }, seedItem, seedAttachment, seedCollection }
}

function mockFavoriteItems(items: JadenseFavoriteExportItem[], folderName = "Synced Papers") {
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    const body = String(url).includes("/api/extension/favorite/folders")
      ? { defaultFolderId: "folder-1", folders: [{ id: "folder-1", name: folderName, isDefault: true, itemCount: items.length }] }
      : { items }
    return { ok: true, json: async () => body, text: async () => "" }
  })
  vi.stubGlobal("fetch", fetchImpl)
  return fetchImpl
}

const linkedPaperFavorite = (): JadenseFavoriteExportItem => ({
  itemKind: "paper", articleId: "paper-1",
  paper: { title: "Linked paper", authors: [{ name: "Grace Hopper" }], journal: { name: "Computing" }, publishedAt: "1952-01-01T00:00:00.000Z", abstract: "Compiler paper", external_source: "crossref", external_id: "10.1000/test", detailPageUrl: "https://example.com/paper", links: [{ type: "doi", url: "https://doi.org/10.1000/test" }] },
})
const standaloneFavorite = (): JadenseFavoriteExportItem => ({
  itemKind: "standalone", favoriteItemId: "fav-1",
  standalone: { title: "Standalone thesis", authors: ["Ada Lovelace"], journal: "University Archive", publicationDate: "1843", abstract: "No DOI", sourceUrl: "https://example.com/thesis", metadata: { doi: null } },
})

afterEach(() => vi.unstubAllGlobals())

describe("Jadense sync runtime", () => {
  it("pulls favorite folders with mapping persistence and skips repeats, DOI matches, and standalone markers", async () => {
    const f1 = createFakeZotero()
    mockFavoriteItems([linkedPaperFavorite()])
    await expect(pullFavoriteFolderToZotero(f1.zotero)).resolves.toMatchObject({ importedCount: 1, skippedCount: 0, collectionName: "Jadense - Synced Papers" })
    expect(f1.collections[0]?.itemIDs.has(f1.items[0]!.id)).toBe(true)
    const mappings = JSON.parse(String(f1.prefs.get(SYNC_MAPPING_PREF_KEY)))
    expect(mappings.items["jadense:article:paper-1"]?.zoteroItem.itemKey).toBe(f1.items[0]?.key)
    await expect(pullFavoriteFolderToZotero(f1.zotero)).resolves.toMatchObject({ importedCount: 0, skippedCount: 1 })

    const f2 = createFakeZotero()
    const doiItem = f2.seedItem({ title: "Local edited title", DOI: "10.1000/test", extra: "Curated locally" })
    mockFavoriteItems([linkedPaperFavorite()])
    await expect(pullFavoriteFolderToZotero(f2.zotero)).resolves.toMatchObject({ importedCount: 0, skippedCount: 1 })
    expect(doiItem.getField("title")).toBe("Local edited title")
    expect(f2.collections[0]?.itemIDs.has(doiItem.id)).toBe(true)

    const f3 = createFakeZotero()
    const standalone = f3.seedItem({ title: "Local standalone title", extra: "Jadense favorite item: fav-1" })
    mockFavoriteItems([standaloneFavorite()])
    await expect(pullFavoriteFolderToZotero(f3.zotero)).resolves.toMatchObject({ importedCount: 0, skippedCount: 1 })
    expect(standalone.getField("title")).toBe("Local standalone title")
  })

  it("pushes selected items with v2 mappings, optional PDFs, conflict handling, and explicit workbench snapshots", async () => {
    const f = createFakeZotero()
    const shown = f.seedItem({ title: "Shown paper", DOI: "10.1000/method" })
    const other = f.seedItem({ title: "Different selection" })
    const folder = f.seedCollection("Shown folder"), diffFolder = f.seedCollection("Different folder")
    folder.childItems.push(shown); diffFolder.childItems.push(other)
    f.selectedItems.push(other); f.setSelectedCollection(diffFolder)
    const att = f.seedAttachment({ title: "selected-paper.pdf" })
    shown.addAttachment(att.id)

    let conflict = false
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("/import-page-pdf")) {
        if (typeof init?.body === "string") return Response.json({ reused: false })
        return Response.json(conflict
          ? { itemKind: "literature", articleId: null, assetFileId: null, insertedFolderIds: [], skippedFolderIds: ["folder-1"], backfilledFolderIds: [] }
          : { itemKind: "literature", articleId: null, insertedFolderIds: ["folder-1"], skippedFolderIds: [] })
      }
      return Response.json({ importedCount: 1, skippedCount: 0, failedCount: 0, results: [{ clientItemId: "zotero:1/I1", status: "imported", result: { insertedFolderIds: ["folder-1"] } }] })
    })
    vi.stubGlobal("fetch", fetchImpl)

    const itemRes = await pushSelectedItemsToJadense(f.zotero, { selectedItems: [shown] })
    expect(itemRes.items.map(i => i.title)).toEqual(["Shown paper"])
    expect(JSON.parse(String(f.prefs.get(SYNC_MAPPING_PREF_KEY))).pushes["1:I1"]).toMatchObject({ metadataStatus: "imported", pdfStatus: "not_requested" })
    await expect(pushSelectedItemsToJadense(f.zotero, { selectedItems: [] })).rejects.toThrow()

    await expect(pushSelectedItemsToJadense(f.zotero, { selectedItems: [shown], includePdf: true })).resolves.toMatchObject({ importedCount: 1, pdfUploadedCount: 1, pdfFailedCount: 0 })
    const colRes = await pushSelectedCollectionToJadense(f.zotero, { selectedCollections: [folder] })
    expect(colRes.collectionName).toBe("Shown folder")

    conflict = true
    await expect(pushSelectedItemsToJadense(f.zotero, { selectedItems: [shown], includePdf: true })).resolves.toMatchObject({ importedCount: 0, failedCount: 1, pdfFailedCount: 1 })
    expect(JSON.parse(String(f.prefs.get(SYNC_MAPPING_PREF_KEY))).pushes["1:I1"]?.pdfStatus).toBe("failed")
  })

  it("previews and uploads recursive collections with dedupe, 100-item chunking, folderId override, and safe progress", async () => {
    const f = createFakeZotero()
    const root = f.seedCollection("Root"), child = f.seedCollection("Child")
    root.childCollections.push(child)
    const first = f.seedItem({ title: "Paper 1", DOI: "10.1000/1" })
    first.addAttachment(f.seedAttachment({ title: "unreadable.pdf", file: null }).id)
    first.addAttachment(f.seedAttachment({ title: "paper-1.pdf" }).id)
    root.childItems.push(first); child.childItems.push(first)
    for (let i = 2; i <= 101; i++) root.childItems.push(f.seedItem({ title: `Paper ${i}`, DOI: `10.1000/${i}` }))
    root.childItems.push(f.seedItem({ DOI: "10.1000/missing-title" }))
    f.setSelectedCollection(root)

    const ioRead = vi.fn(); vi.stubGlobal("IOUtils", { read: ioRead })
    const preview = await previewSelectedCollectionUpload(f.zotero)
    expect(preview).toMatchObject({ collectionName: "Root", totalCount: 101, skippedCount: 1, pdfCount: 1, subcollectionCount: 1 })
    expect(ioRead).not.toHaveBeenCalled()

    const batchSizes: number[] = [], metaFolders: string[] = [], pdfFolders: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("/import-zotero-items")) {
        const body = JSON.parse(String(init?.body)) as { folderIds: string[]; items: Array<{ clientItemId: string }> }
        batchSizes.push(body.items.length); metaFolders.push(...body.folderIds)
        return Response.json({ importedCount: body.items.length, skippedCount: 0, failedCount: 0, results: body.items.map(i => ({ clientItemId: i.clientItemId, status: "imported", result: { insertedFolderIds: body.folderIds } })) })
      }
      if (String(url).includes("/import-page-pdf")) {
        if (typeof init?.body === "string") return Response.json({ reused: false })
        pdfFolders.push(String((init?.body as FormData).get("folderIds") ?? ""))
        return Response.json({ itemKind: "paper", articleId: "paper-1", insertedFolderIds: [], skippedFolderIds: [], backfilledFolderIds: ["folder-target"] })
      }
      return Response.json({ defaultFolderId: "folder-1", folders: [] })
    }))

    const progress: Array<{ completed: number; total: number }> = []
    const res = await pushSelectedCollectionToJadense(f.zotero, {
      folderId: "folder-target", includePdf: true,
      onProgress: (p) => { progress.push(p); if (p.completed === 0) throw new Error("UI observer failure") },
    })
    expect(res).toMatchObject({ totalCount: 101, importedCount: 101, skippedCount: 1, pdfUploadedCount: 1, failedCount: 0 })
    expect(batchSizes).toEqual([100])
    expect(metaFolders).toEqual(["folder-target"])
    expect(pdfFolders).toEqual([JSON.stringify(["folder-target"])])
    expect(progress.at(-1)?.completed).toBe(101)
    expect(JSON.parse(String(f.prefs.get(SYNC_MAPPING_PREF_KEY))).pushes["1:I1"]).toMatchObject({ collectionPaths: ["Root", "Root / Child"], pdfStatus: "uploaded" })
  })

  it("handles PDF association retries across restart, idempotency keys, concurrent locks, 410 resets, and pending counts", async () => {
    const f1 = createFakeZotero(), p1 = f1.seedItem({ title: "Saved PDF" }), a1 = f1.seedAttachment({ title: "中文 100%.pdf" })
    p1.addAttachment(a1.id); f1.selectedItems.push(p1)
    const reqs: Array<{ body: unknown }> = []
    vi.stubGlobal("fetch", vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      reqs.push({ body: init?.body })
      if (typeof init?.body === "string") {
        const body = JSON.parse(init.body)
        return Response.json(body.assetFileId ? { reused: true, result: { itemKind: "literature", articleId: null, assetFileId: "saved", insertedFolderIds: ["folder-1"], skippedFolderIds: [] } } : { reused: false })
      }
      return Response.json({ error: "assoc failed", code: "FILE_ASSOCIATION_FAILED", assetFileId: "saved", retryAssociationOnly: true }, { status: 503 })
    }))
    expect(await pushSelectedItemsToJadense(f1.zotero, { includePdf: true })).toMatchObject({ pdfSavedCount: 1, pdfAssociationPendingCount: 1 })
    const requestId = (Object.values(JSON.parse(String(f1.prefs.get(PDF_UPLOAD_ATTEMPTS_PREF))))[0] as { requestId: string }).requestId
    expect(String(f1.prefs.get(PDF_UPLOAD_ATTEMPTS_PREF))).not.toContain("jdx_ext_")
    a1.file = null
    const restarted = { ...f1.zotero }; delete (restarted as typeof restarted & { __jadensePdfUploadAttempts?: unknown }).__jadensePdfUploadAttempts
    expect(await pushSelectedItemsToJadense(restarted, { includePdf: true })).toMatchObject({ pdfUploadedCount: 1, pdfAssociationPendingCount: 0 })
    expect(JSON.parse(String(reqs[2]!.body))).toMatchObject({ assetFileId: "saved", requestId })

    const f2 = createFakeZotero(), p2 = f2.seedItem({ title: "Uncertain" }), a2 = f2.seedAttachment({ title: "p.pdf" })
    p2.addAttachment(a2.id); f2.selectedItems.push(p2)
    const ids: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => { if (typeof init?.body === "string") { ids.push(JSON.parse(init.body).requestId); return Response.json({ reused: false }) } throw new Error("lost") }))
    await pushSelectedItemsToJadense(f2.zotero, { includePdf: true }); await pushSelectedItemsToJadense(f2.zotero, { includePdf: true })
    expect(ids[0]).toBe(ids[1])
    a2.file = new Blob(["changed"]); await pushSelectedItemsToJadense(f2.zotero, { includePdf: true }); expect(ids[2]).not.toBe(ids[1])
    f2.prefs.set("extensions.jadenseInZotero.token", browserAccount("other-acct", "http://localhost:3000"))
    await pushSelectedItemsToJadense(f2.zotero, { includePdf: true }); expect(ids[3]).not.toBe(ids[2])

    const f3 = createFakeZotero(), p3 = f3.seedItem({ title: "Lock" }), a3 = f3.seedAttachment({ title: "p.pdf" })
    p3.addAttachment(a3.id); f3.selectedItems.push(p3)
    let release!: () => void
    const lockFetch = vi.fn(async () => { await new Promise<void>(r => { release = r }); return Response.json({ reused: true, result: { itemKind: "literature", articleId: null, insertedFolderIds: ["folder-1"], skippedFolderIds: [] } }) })
    vi.stubGlobal("fetch", lockFetch)
    const inflight = pushSelectedItemsToJadense(f3.zotero, { includePdf: true })
    await vi.waitFor(() => expect(lockFetch).toHaveBeenCalledTimes(1))
    expect(await pushSelectedItemsToJadense(f3.zotero, { includePdf: true })).toMatchObject({ pdfFailedCount: 1 })
    release(); expect(await inflight).toMatchObject({ pdfUploadedCount: 1 })

    const f4 = createFakeZotero(), p4 = f4.seedItem({ title: "Deleted" }), a4 = f4.seedAttachment({ title: "p.pdf" })
    p4.addAttachment(a4.id); f4.selectedItems.push(p4)
    const delFetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ reused: false }))
      .mockResolvedValueOnce(Response.json({ code: "FILE_ASSOCIATION_FAILED", assetFileId: "saved", retryAssociationOnly: true, error: "saved" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ code: "ASSET_FILE_DELETED_BY_USER", error: "deleted" }, { status: 410 }))
      .mockResolvedValueOnce(Response.json({ reused: false }))
      .mockResolvedValueOnce(Response.json({ assetFileId: "new", insertedFolderIds: ["folder-1"], skippedFolderIds: [] }))
    vi.stubGlobal("fetch", delFetch)
    await pushSelectedItemsToJadense(f4.zotero, { includePdf: true })
    expect(await pushSelectedItemsToJadense(f4.zotero, { includePdf: true })).toMatchObject({ pdfFailedCount: 1, pdfAssociationPendingCount: 0 })
    expect(await pushSelectedItemsToJadense(f4.zotero, { includePdf: true })).toMatchObject({ pdfUploadedCount: 1 })

    const f5 = createFakeZotero()
    f5.prefs.set(PDF_UPLOAD_ATTEMPTS_PREF, JSON.stringify({
      s1: { scopeKey: "s1", requestId: "r1", inputFingerprint: "f1", filename: "a.pdf", folderId: "folder-a", assetFileId: "a1", retryAssociationOnly: true, stage: "association", updatedAt: "2026-11-25T00:00:00.000Z" },
      s2: { scopeKey: "s2", requestId: "r2", inputFingerprint: "f2", filename: "b.pdf", folderId: "folder-b", assetFileId: "a2", retryAssociationOnly: true, stage: "association", updatedAt: "2026-11-25T00:00:00.000Z" },
      s3: { scopeKey: "s3", requestId: "r3", inputFingerprint: "f3", filename: "c.pdf", folderId: "folder-a", assetFileId: "a3", retryAssociationOnly: false, stage: "uploading", updatedAt: "2026-11-25T00:00:00.000Z" },
    }))
    expect(countPendingPdfUploadAttempts(f5.zotero)).toBe(2)
    expect(countPendingPdfUploadAttempts(f5.zotero, "folder-a")).toBe(1)
    expect(countPendingPdfUploadAttempts(f5.zotero, "folder-c")).toBe(0)
  })

  it("normalizes connection URLs, preserves token on folder clear, and lists folders with bearer auth", async () => {
    const { zotero, prefs } = createFakeZotero()
    prefs.delete("extensions.jadenseInZotero.baseUrl")
    expect(readConnection(zotero).baseUrl).toBe("https://jadense.cn")
    prefs.set("extensions.jadenseInZotero.baseUrl", "https://retired.example.invalid/")
    expect(readConnection(zotero).baseUrl).toBe("https://jadense.cn")
    prefs.set("extensions.jadenseInZotero.baseUrl", "https://staging.jadense.cn/")
    expect(readConnection(zotero).baseUrl).toBe("https://staging.jadense.cn")

    prefs.set("extensions.jadenseInZotero.baseUrl", "http://localhost:3000")
    saveDefaultFolderId(zotero, "")
    expect(readConnection(zotero)).toMatchObject({ defaultFolderId: "", token: "jdx_ext_test" })

    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ defaultFolderId: "folder-1", folders: [{ id: "folder-1", name: "Default", isDefault: true, itemCount: 2 }] }), text: async () => "" })
    await expect(listFavoriteFoldersForConnection({ baseUrl: "https://jadense.cn/", token: "jdx_ext_secret" }, fetchImpl as unknown as typeof fetch))
      .resolves.toMatchObject({ defaultFolderId: "folder-1" })
    expect((fetchImpl.mock.calls[0]?.[1]?.headers as Headers).get("authorization")).toBe("Bearer jdx_ext_secret")
  })

  it("caches folders with hierarchy/dedupe/error fallback and clears cache and sync links on disconnect", async () => {
    const { zotero, prefs } = createFakeZotero()
    saveDefaultFolderId(zotero, "")
    const payload = {
      defaultFolderId: "folder-9",
      folders: [
        { id: "folder-1", name: "Papers", isDefault: false, itemCount: 3, parentId: null, path: ["Papers"], depth: 0, childCount: 1 },
        { id: "folder-9", name: "Default", isDefault: true, itemCount: 1, parentId: "folder-1", path: ["Papers", "Default"], depth: 1, childCount: 0 },
      ],
    }
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => payload, text: async () => "" })
    const [r1, r2] = await Promise.all([refreshFavoriteFoldersCache(zotero, fetchImpl as unknown as typeof fetch), refreshFavoriteFoldersCache(zotero, fetchImpl as unknown as typeof fetch)])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(r1).toEqual(r2)
    expect(r1).toMatchObject({ ok: true, selectedFolderId: "folder-9" })
    expect(readFavoriteFoldersCache(zotero)?.folders[1]).toMatchObject({ parentId: "folder-1", path: ["Papers", "Default"], depth: 1 })

    saveDefaultFolderId(zotero, "folder-1")
    expect((await refreshFavoriteFoldersCache(zotero, fetchImpl as unknown as typeof fetch)).selectedFolderId).toBe("folder-1")

    const failFetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}), text: async () => "server down" })
    const failed = await refreshFavoriteFoldersCache(zotero, failFetch as unknown as typeof fetch)
    expect(failed).toMatchObject({ ok: false, reason: "request-failed" })
    expect(failed.message).not.toContain("server down")
    expect(failed.folders).toHaveLength(2)

    let resolveShared!: (v: { ok: boolean; reason: "ok"; folders: []; selectedFolderId: string; fetchedAt: string; message: string }) => void
    const conn = readConnection(zotero)
    zotero.__jadenseFavoriteFoldersRefresh = { baseUrl: conn.baseUrl, token: conn.token, request: new Promise(r => { resolveShared = r }) }
    const unusedFetch = vi.fn()
    const sharedP = refreshFavoriteFoldersCache(zotero, unusedFetch as unknown as typeof fetch)
    resolveShared({ ok: true, reason: "ok", folders: [], selectedFolderId: "folder-1", fetchedAt: "2026-11-25T00:00:00.000Z", message: "ok" })
    expect((await sharedP).ok).toBe(true); expect(unusedFetch).not.toHaveBeenCalled()

    prefs.set(PREF_COLLECTION_SYNC_LINKS, JSON.stringify({ version: 1, links: [{ id: "link-1" }] }))
    clearConnection(zotero)
    expect(readFavoriteFoldersCache(zotero)).toBeNull()
    expect(prefs.has(PREF_COLLECTION_SYNC_LINKS)).toBe(false)
    expect(await refreshFavoriteFoldersCache(zotero, unusedFetch as unknown as typeof fetch)).toMatchObject({ ok: false, reason: "no-token" })
  })
})
