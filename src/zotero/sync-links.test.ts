/** Zotero 分类目录读取、精确解析、收藏夹绑定持久化与健康巡检测试。 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { ACCOUNT_TOKEN_PREF } from "./account-credential"
import { clearAccountData, PREF_COLLECTION_SYNC_LINKS, type ZoteroLike } from "./runtime"
import {
  deleteCollectionSyncLink,
  evaluateCollectionSyncLinkHealth,
  formatFavoriteFolderPath,
  jadenseFavoriteFolderUrl,
  listZoteroCollections,
  readCollectionSyncLinks,
  recordCollectionSyncLinkSync,
  resolveZoteroCollection,
  storageKeyFromRawZoteroCollection,
  upsertCollectionSyncLink,
  zoteroCollectionStorageKey,
} from "./sync-links"
import { initializeUiLocale } from "./ui-preferences"

afterEach(() => {
  initializeUiLocale({ locale: "zh-CN" })
})

function createMockHost(options: {
  token?: string
  libraries?: unknown[]
  collectionsByLibrary?: Record<string, unknown[]>
  getByLibraryAndKey?: (libraryID: string | number, key: string) => unknown
  getById?: (id: string | number) => unknown
  browserLogin?: { pointer: string; sub: string; token: string }
} = {}) {
  const prefs = new Map<string, unknown>()
  if (options.browserLogin) {
    prefs.set(ACCOUNT_TOKEN_PREF, options.browserLogin.pointer)
  } else if (options.token) {
    prefs.set(ACCOUNT_TOKEN_PREF, options.token)
  }
  const logins = options.browserLogin
    ? [{
      username: options.browserLogin.pointer,
      password: JSON.stringify({
        mode: "browser",
        baseUrl: "https://jadense.cn",
        token: options.browserLogin.token,
        scopes: ["favorites:write"],
        identity: { site: "cn", sub: options.browserLogin.sub, source: "jadense-in-zotero", link_id: "link-1" },
        dataOwner: `owner:${options.browserLogin.sub}`,
      }),
    }]
    : []

  const zotero: ZoteroLike = {
    locale: "zh-CN",
    Prefs: {
      get: (key) => prefs.get(key),
      set: (key, value) => { prefs.set(key, value) },
      clear: (key) => { prefs.delete(key) },
    },
    Libraries: {
      userLibraryID: 1,
      getAll: options.libraries ? () => options.libraries! : undefined,
    },
    Collections: {
      getByLibrary: (libraryID) => {
        const list = options.collectionsByLibrary?.[String(libraryID)]
        if (list instanceof Error) throw list
        return list ?? []
      },
      getByLibraryAndKey: options.getByLibraryAndKey,
      get: options.getById,
    },
    getMainWindow: () => ({ Services: { logins: { findLogins: () => logins } } }) as unknown as Window & typeof globalThis,
  }
  return { zotero, prefs }
}

describe("sync-links directory reading & exact resolution", () => {
  it("lists nested multi-library collections, protects against parent cycles, and degrades failing libraries", async () => {
    const throwingGetByLibrary = vi.fn((libraryID?: string | number) => {
      if (libraryID === 1) {
        return [
          { id: 10, libraryID: 1, key: "ROOT01", name: "博士课题", parentID: null },
          { id: 11, libraryID: 1, key: "SUB002", name: "视觉语言模型", parentID: 10 },
          { id: 12, libraryID: 1, key: "LEAF03", name: "评测基准", parentID: 11 },
          { id: 13, libraryID: 1, key: "DEL004", name: "已删除分类", parentID: null, deleted: true },
          // 人为制造环路，验证不会死循环
          { id: 20, libraryID: 1, key: "CYC00A", name: "环A", parentID: 21 },
          { id: 21, libraryID: 1, key: "CYC00B", name: "环B", parentID: 20 },
        ]
      }
      if (libraryID === 2) throw new Error("group unavailable")
      if (libraryID === 3) {
        return [{ id: 30, libraryID: 3, key: "GRP001", name: "实验室共享", parentID: null }]
      }
      return []
    })

    const { zotero } = createMockHost({
      libraries: [
        { libraryID: 3, name: "Lab Group" },
        { libraryID: 2, name: "Broken Group" },
        { libraryID: 1, name: "我的文库" },
      ],
    })
    zotero.Collections!.getByLibrary = throwingGetByLibrary

    const list = await listZoteroCollections(zotero)
    expect(list.map(item => [item.storageKey, item.libraryName, item.path])).toEqual([
      ["1:ROOT01", "我的文库", "博士课题"],
      ["1:SUB002", "我的文库", "博士课题 / 视觉语言模型"],
      ["1:LEAF03", "我的文库", "博士课题 / 视觉语言模型 / 评测基准"],
      ["1:CYC00B", "我的文库", "环A / 环B"],
      ["1:CYC00A", "我的文库", "环B / 环A"],
      ["3:GRP001", "Lab Group", "实验室共享"],
    ])
    expect(list.some(item => item.collectionKey === "DEL004")).toBe(false)
  })

  it("resolves collections strictly by libraryID + collectionKey without fuzzy name matching", async () => {
    const colA = { id: 10, libraryID: 1, key: "KEY_A", name: "同名分类" }
    const colB = { id: 20, libraryID: 2, key: "KEY_B", name: "同名分类" }
    const deletedCol = { id: 30, libraryID: 1, key: "KEY_DEL", name: "旧分类", deleted: true }
    const { zotero } = createMockHost({
      collectionsByLibrary: {
        "1": [colA, deletedCol],
        "2": [colB],
      },
      getById: (id) => (id === 10 ? colA : id === 30 ? deletedCol : null),
    })

    await expect(resolveZoteroCollection(zotero, {
      zoteroLibraryID: 2,
      zoteroCollectionKey: "KEY_B",
      zoteroCollectionID: 20,
    })).resolves.toBe(colB)

    // 即使存在同名分类，不同 key 绝不误匹配
    await expect(resolveZoteroCollection(zotero, {
      zoteroLibraryID: 1,
      zoteroCollectionKey: "KEY_B",
      zoteroCollectionID: 10,
    })).resolves.toBeNull()

    // 已删除分类不返回
    await expect(resolveZoteroCollection(zotero, {
      zoteroLibraryID: 1,
      zoteroCollectionKey: "KEY_DEL",
      zoteroCollectionID: 30,
    })).resolves.toBeNull()

    expect(storageKeyFromRawZoteroCollection(colA)).toBe("1:KEY_A")
  })
})

describe("sync-links persistence, account isolation & health checks", () => {
  it("upserts in place per Zotero source, allows many-to-one Jadense target, and tolerates corrupt/additive JSON", () => {
    const { zotero, prefs } = createMockHost({ token: "tok-1" })

    const first = upsertCollectionSyncLink(zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_A",
      zoteroCollectionID: 10,
      zoteroCollectionName: "视觉模型",
      zoteroCollectionPath: "博士课题 / 视觉模型",
      jadenseFolderId: "folder-1",
      jadenseFolderName: "论文库",
      jadenseFolderPath: "研究 / 论文库",
      includePdf: true,
    })

    // 第二个不同 Zotero 分类可绑定到同一攻玉收藏夹
    const second = upsertCollectionSyncLink(zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_B",
      zoteroCollectionID: 11,
      zoteroCollectionName: "综述",
      zoteroCollectionPath: "综述",
      jadenseFolderId: "folder-1",
      jadenseFolderName: "论文库",
      jadenseFolderPath: "研究 / 论文库",
      includePdf: false,
    })
    expect(readCollectionSyncLinks(zotero)).toHaveLength(2)

    // 再次绑定同一 Zotero 分类（COL_A）原位更新，不产生重复
    const updated = upsertCollectionSyncLink(zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_A",
      zoteroCollectionID: 10,
      zoteroCollectionName: "视觉模型",
      zoteroCollectionPath: "博士课题 / 视觉模型",
      jadenseFolderId: "folder-2",
      jadenseFolderName: "新目标",
      includePdf: false,
    })
    expect(updated.id).toBe(first.id)
    expect(readCollectionSyncLinks(zotero)).toHaveLength(2)
    expect(readCollectionSyncLinks(zotero)[0]?.jadenseFolderId).toBe("folder-2")

    // 记录同步摘要
    const withSummary = recordCollectionSyncLinkSync(zotero, second.id, {
      syncedAt: "2026-11-25T10:00:00.000Z",
      status: "success",
      importedCount: 3,
      skippedCount: 1,
      failedCount: 0,
      pdfUploadedCount: 2,
      pdfSkippedCount: 2,
      pdfFailedCount: 0,
      pdfAssociationPendingCount: 0,
    })
    expect(withSummary?.lastSync?.importedCount).toBe(3)

    // 读路径忽略未知附加字段并跳过坏条目
    prefs.set(PREF_COLLECTION_SYNC_LINKS, JSON.stringify({
      version: 1,
      futureExtraField: true,
      links: [
        { ...withSummary, unknownNested: { a: 1 } },
        { id: "broken-missing-keys" },
        null,
      ],
    }))
    const recovered = readCollectionSyncLinks(zotero)
    expect(recovered).toHaveLength(1)
    expect(recovered[0]?.id).toBe(second.id)

    // 损坏 JSON 安全返回空数组
    prefs.set(PREF_COLLECTION_SYNC_LINKS, "{not-valid-json")
    expect(readCollectionSyncLinks(zotero)).toEqual([])

    // 删除操作
    const readded = upsertCollectionSyncLink(zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_C",
      zoteroCollectionID: 12,
      zoteroCollectionName: "C",
      zoteroCollectionPath: "C",
      jadenseFolderId: "folder-1",
      jadenseFolderName: "论文库",
      includePdf: true,
    })
    expect(deleteCollectionSyncLink(zotero, readded.id)).toBe(true)
    expect(deleteCollectionSyncLink(zotero, "non-existent")).toBe(false)
    expect(readCollectionSyncLinks(zotero)).toEqual([])
  })

  it("isolates collection sync links across accounts and clears them with account data", () => {
    const accountA = createMockHost({
      browserLogin: { pointer: "jadense-login:v1:browser:userA", sub: "user-a", token: "tok-a" },
    })
    upsertCollectionSyncLink(accountA.zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_A",
      zoteroCollectionID: 1,
      zoteroCollectionName: "A",
      zoteroCollectionPath: "A",
      jadenseFolderId: "folder-a",
      jadenseFolderName: "A",
      includePdf: true,
    })
    expect(readCollectionSyncLinks(accountA.zotero)).toHaveLength(1)

    // 切换到另一账号 B 时，看不到 A 的绑定
    const savedRaw = accountA.prefs.get(PREF_COLLECTION_SYNC_LINKS)
    const accountB = createMockHost({
      browserLogin: { pointer: "jadense-login:v1:browser:userB", sub: "user-b", token: "tok-b" },
    })
    accountB.prefs.set(PREF_COLLECTION_SYNC_LINKS, savedRaw)
    expect(readCollectionSyncLinks(accountB.zotero)).toEqual([])

    // 清理账号数据时一并清理 collectionSyncLinks
    clearAccountData(accountA.zotero)
    expect(accountA.prefs.has(PREF_COLLECTION_SYNC_LINKS)).toBe(false)
  })

  it("evaluates link health, formats folder paths without forbidden chevrons, and constructs web URLs", () => {
    const { zotero } = createMockHost({ token: "tok-1" })
    const link = upsertCollectionSyncLink(zotero, {
      zoteroLibraryID: 1,
      zoteroLibraryName: "我的文库",
      zoteroCollectionKey: "COL_A",
      zoteroCollectionID: 1,
      zoteroCollectionName: "A",
      zoteroCollectionPath: "根目录 / A",
      jadenseFolderId: "f-1",
      jadenseFolderName: "目标",
      includePdf: true,
    })
    const zoteroCols = [{
      storageKey: zoteroCollectionStorageKey(1, "COL_A"),
      libraryID: 1,
      libraryName: "我的文库",
      collectionID: 1,
      collectionKey: "COL_A",
      name: "A",
      path: "根目录 / A",
    }]
    const folders = [{ id: "f-1", name: "目标", isDefault: true, itemCount: 4, path: ["研究", "目标"] }]

    expect(evaluateCollectionSyncLinkHealth(link, zoteroCols, folders, true, 2)).toMatchObject({
      status: "ready",
      pendingPdfCount: 2,
    })
    // foldersLoaded=false 时不误报目标缺失
    expect(evaluateCollectionSyncLinkHealth(link, zoteroCols, [], false, 0).status).toBe("ready")
    expect(evaluateCollectionSyncLinkHealth(link, zoteroCols, [], true, 0).status).toBe("missing-target")
    expect(evaluateCollectionSyncLinkHealth(link, [], folders, true, 0).status).toBe("missing-source")
    expect(evaluateCollectionSyncLinkHealth(link, [], [], true, 0).status).toBe("missing-both")

    expect(formatFavoriteFolderPath(folders[0]!)).toBe("研究 / 目标")
    expect(formatFavoriteFolderPath({ name: "独立目录" })).toBe("独立目录")

    expect(jadenseFavoriteFolderUrl("https://jadense.cn/")).toBe("https://jadense.cn/app/personal/favorite")
    expect(jadenseFavoriteFolderUrl("http://localhost:3000", "folder-42")).toBe("http://localhost:3000/app/personal/favorite?folderId=folder-42")
  })
})
