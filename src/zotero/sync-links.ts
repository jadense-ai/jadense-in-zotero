/**
 * Zotero 分类 ↔ 攻玉收藏夹持久单向绑定与目录读取模块。
 * 上游读取 Zotero 文库分类树与账号隔离偏好（PREF_COLLECTION_SYNC_LINKS）；
 * 下游供 Manager「文献同步」工作台渲染绑定列表、执行定向推送与健康状态巡检。
 * 严格保持 Zotero → 攻玉单向只读语义，绝不修改或删除任何本地 Zotero 分类或条目。
 */
import {
  PREF_COLLECTION_SYNC_LINKS,
  readScopedAccountPreference,
  updateScopedAccountPreference,
  type FavoriteFolderOption,
  type ZoteroLike,
} from "./runtime"
import { uiText } from "./ui-preferences"

export type ZoteroCollectionOption = {
  storageKey: string
  libraryID: string | number
  libraryName: string
  collectionID: string | number | null
  collectionKey: string
  name: string
  path: string
}

export type CollectionSyncLastSummary = {
  syncedAt: string
  status: "success" | "partial" | "error"
  importedCount: number
  skippedCount: number
  failedCount: number
  pdfUploadedCount: number
  pdfSkippedCount: number
  pdfFailedCount: number
  pdfAssociationPendingCount: number
  error?: string
}

export type CollectionSyncLink = {
  id: string
  zoteroLibraryID: string | number
  zoteroLibraryName: string
  zoteroCollectionKey: string
  zoteroCollectionID: string | number | null
  zoteroCollectionName: string
  zoteroCollectionPath: string
  jadenseFolderId: string
  jadenseFolderName: string
  jadenseFolderPath?: string
  includePdf: boolean
  createdAt: string
  updatedAt: string
  lastSync?: CollectionSyncLastSummary
}

export type CollectionSyncLinkDraft = {
  id?: string
  zoteroLibraryID: string | number
  zoteroLibraryName: string
  zoteroCollectionKey: string
  zoteroCollectionID: string | number | null
  zoteroCollectionName: string
  zoteroCollectionPath: string
  jadenseFolderId: string
  jadenseFolderName: string
  jadenseFolderPath?: string
  includePdf: boolean
}

export type CollectionSyncLinkHealthStatus = "ready" | "missing-source" | "missing-target" | "missing-both"

export type CollectionSyncLinkHealth = {
  status: CollectionSyncLinkHealthStatus
  zoteroCollection?: ZoteroCollectionOption
  jadenseFolder?: FavoriteFolderOption
  pendingPdfCount: number
}

type RawCollectionRecord = {
  raw: unknown
  libraryID: string | number
  collectionID: string | number | null
  collectionKey: string
  name: string
  parentID: string | number | null
  parentKey: string | null
}

function nonEmptyText(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function idValue(value: unknown): string | number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim()) return value.trim()
  return null
}

function finiteCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

function createLinkId(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return random ? `sync-link-${random}` : `sync-link-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`
}

/** 构造稳定的文库 + 分类键，避免不同文库或同名分类发生误匹配。 */
export function zoteroCollectionStorageKey(libraryID: string | number, collectionKey: string): string {
  return `${String(libraryID)}:${collectionKey.trim()}`
}

function readRawCollectionRecord(raw: unknown, fallbackLibraryID: string | number): RawCollectionRecord | null {
  if (!raw || typeof raw !== "object") return null
  const record = raw as Record<string, unknown>
  if (record.deleted === true) return null
  const name = nonEmptyText(record.name) || (typeof record.getName === "function" ? nonEmptyText(record.getName.call(raw)) : "")
  const collectionKey = nonEmptyText(record.key)
  if (!name || !collectionKey) return null
  const libraryID = idValue(record.libraryID) ?? fallbackLibraryID
  const collectionID = idValue(record.id) ?? idValue(record.collectionID)
  const parentID = idValue(record.parentID) ?? idValue(record.parent)
  const parentKey = nonEmptyText(record.parentKey) || null
  return { raw, libraryID, collectionID, collectionKey, name, parentID, parentKey }
}

function libraryDisplayName(raw: unknown, libraryID: string | number, userLibraryID: string | number | undefined): string {
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>
    const direct = nonEmptyText(record.name)
    if (direct) return direct
    if (typeof record.getName === "function") {
      try {
        const computed = nonEmptyText(record.getName.call(raw))
        if (computed) return computed
      } catch {
        // 忽略文库名称 getter 异常，使用默认名称回退。
      }
    }
  }
  if (userLibraryID !== undefined && String(libraryID) === String(userLibraryID)) {
    return uiText("我的文库", "My Library")
  }
  return uiText(`文库 ${String(libraryID)}`, `Library ${String(libraryID)}`)
}

async function listZoteroLibraries(zotero: ZoteroLike): Promise<Array<{ libraryID: string | number; name: string; isUser: boolean }>> {
  const userLibraryID = zotero.Libraries?.userLibraryID
  const libraries: Array<{ libraryID: string | number; name: string; isUser: boolean }> = []
  const seen = new Set<string>()
  try {
    const rawLibraries = zotero.Libraries?.getAll ? await zotero.Libraries.getAll.call(zotero.Libraries) : []
    if (Array.isArray(rawLibraries)) {
      for (const raw of rawLibraries) {
        if (!raw || typeof raw !== "object") continue
        const record = raw as Record<string, unknown>
        if (record.archived === true) continue
        const libraryID = idValue(record.libraryID) ?? idValue(record.id)
        if (libraryID === null) continue
        const key = String(libraryID)
        if (seen.has(key)) continue
        seen.add(key)
        const isUser = userLibraryID !== undefined ? String(libraryID) === String(userLibraryID) : record.libraryType === "user"
        libraries.push({ libraryID, name: libraryDisplayName(raw, libraryID, userLibraryID), isUser })
      }
    }
  } catch {
    // Libraries.getAll 不可用或抛错时，回退至个人文库。
  }

  if (libraries.length === 0) {
    const fallbackID = userLibraryID ?? 1
    let rawUser: unknown = null
    try {
      rawUser = userLibraryID !== undefined ? zotero.Libraries?.get?.call(zotero.Libraries, userLibraryID) : null
    } catch {
      rawUser = null
    }
    libraries.push({
      libraryID: fallbackID,
      name: libraryDisplayName(rawUser, fallbackID, userLibraryID ?? fallbackID),
      isUser: true,
    })
  }
  return libraries
}

async function fetchLibraryCollections(zotero: ZoteroLike, libraryID: string | number): Promise<unknown[]> {
  const getByLibrary = zotero.Collections?.getByLibrary
  if (!getByLibrary) return []
  const attempts: Array<[string | number, boolean] | [string | number]> = [[libraryID, true], [libraryID]]
  for (const args of attempts) {
    try {
      const result = await getByLibrary.call(zotero.Collections, ...args)
      if (Array.isArray(result)) return result
    } catch {
      // 尝试不带 recursive 参数的旧版调用签名。
    }
  }
  return []
}

function buildCollectionPath(
  current: RawCollectionRecord,
  byId: Map<string, RawCollectionRecord>,
  byKey: Map<string, RawCollectionRecord>,
): string {
  const segments: string[] = [current.name]
  const visited = new Set<string>([current.collectionKey])
  let cursor: RawCollectionRecord | undefined = current
  // 限制最大深度并跟踪已访问节点，避免损坏的父引用导致死循环。
  for (let depth = 0; depth < 64; depth += 1) {
    let parent: RawCollectionRecord | undefined
    if (cursor.parentID !== null) parent = byId.get(String(cursor.parentID))
    if (!parent && cursor.parentKey) parent = byKey.get(cursor.parentKey)
    if (!parent || visited.has(parent.collectionKey)) break
    visited.add(parent.collectionKey)
    segments.unshift(parent.name)
    cursor = parent
  }
  return segments.join(" / ")
}

/**
 * 读取全部可枚举 Zotero 文库中的分类并构造层级路径。
 * 单个文库读取失败时局部降级，不影响其余文库展示；结果按个人文库优先与路径排序。
 */
export async function listZoteroCollections(zotero: ZoteroLike): Promise<ZoteroCollectionOption[]> {
  const libraries = await listZoteroLibraries(zotero)
  const options: ZoteroCollectionOption[] = []
  const seenStorageKeys = new Set<string>()

  for (const library of libraries) {
    let rawList: unknown[]
    try {
      rawList = await fetchLibraryCollections(zotero, library.libraryID)
    } catch {
      continue
    }
    const records: RawCollectionRecord[] = []
    for (const raw of rawList) {
      const parsed = readRawCollectionRecord(raw, library.libraryID)
      if (parsed) records.push(parsed)
    }
    const byId = new Map<string, RawCollectionRecord>()
    const byKey = new Map<string, RawCollectionRecord>()
    for (const record of records) {
      if (record.collectionID !== null) byId.set(String(record.collectionID), record)
      byKey.set(record.collectionKey, record)
    }
    for (const record of records) {
      const storageKey = zoteroCollectionStorageKey(record.libraryID, record.collectionKey)
      if (seenStorageKeys.has(storageKey)) continue
      seenStorageKeys.add(storageKey)
      options.push({
        storageKey,
        libraryID: record.libraryID,
        libraryName: library.name,
        collectionID: record.collectionID,
        collectionKey: record.collectionKey,
        name: record.name,
        path: buildCollectionPath(record, byId, byKey),
      })
    }
  }

  const libraryOrder = new Map(libraries.map((lib, index) => [String(lib.libraryID), lib.isUser ? -1 : index]))
  options.sort((a, b) => {
    const orderA = libraryOrder.get(String(a.libraryID)) ?? 999
    const orderB = libraryOrder.get(String(b.libraryID)) ?? 999
    if (orderA !== orderB) return orderA - orderB
    const libCompare = a.libraryName.localeCompare(b.libraryName)
    if (libCompare !== 0) return libCompare
    return a.path.localeCompare(b.path)
  })
  return options
}

function matchesRawCollection(
  raw: unknown,
  ref: Pick<CollectionSyncLink, "zoteroLibraryID" | "zoteroCollectionKey">,
): boolean {
  if (!raw || typeof raw !== "object") return false
  const record = raw as Record<string, unknown>
  if (record.deleted === true) return false
  const key = nonEmptyText(record.key)
  if (!key || key !== ref.zoteroCollectionKey) return false
  const libID = idValue(record.libraryID)
  if (libID !== null && String(libID) !== String(ref.zoteroLibraryID)) return false
  return true
}

/**
 * 严格按 libraryID + collectionKey 解析原生 Zotero 分类对象；
 * 仅在验证 key 与未删除态一致时接受 collectionID 回退，绝不按名称模糊匹配。
 */
export async function resolveZoteroCollection(
  zotero: ZoteroLike,
  ref: Pick<CollectionSyncLink, "zoteroLibraryID" | "zoteroCollectionKey" | "zoteroCollectionID">,
): Promise<unknown | null> {
  if (!ref.zoteroCollectionKey.trim()) return null

  if (zotero.Collections?.getByLibraryAndKey) {
    try {
      const found = await zotero.Collections.getByLibraryAndKey.call(zotero.Collections, ref.zoteroLibraryID, ref.zoteroCollectionKey)
      if (matchesRawCollection(found, ref)) return found
    } catch {
      // 回退至文库遍历与 ID 核验。
    }
  }

  const libraryCollections = await fetchLibraryCollections(zotero, ref.zoteroLibraryID)
  for (const raw of libraryCollections) {
    if (matchesRawCollection(raw, ref)) return raw
  }

  if (ref.zoteroCollectionID !== null && ref.zoteroCollectionID !== undefined && zotero.Collections?.get) {
    try {
      const found = await zotero.Collections.get.call(zotero.Collections, ref.zoteroCollectionID)
      if (matchesRawCollection(found, ref)) return found
    } catch {
      // 分类已删除或不可读时返回 null。
    }
  }

  return null
}

/** 提取主窗口当前选中分类的稳定存储键（若仅选中一个有效分类）。 */
export function storageKeyFromRawZoteroCollection(raw: unknown, fallbackLibraryID: string | number = 1): string | null {
  const parsed = readRawCollectionRecord(raw, fallbackLibraryID)
  return parsed ? zoteroCollectionStorageKey(parsed.libraryID, parsed.collectionKey) : null
}

function sanitizeLastSync(raw: unknown): CollectionSyncLastSummary | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const syncedAt = nonEmptyText(record.syncedAt)
  const status = record.status === "success" || record.status === "partial" || record.status === "error"
    ? record.status
    : null
  if (!syncedAt || !status) return undefined
  const error = nonEmptyText(record.error)
  return {
    syncedAt,
    status,
    importedCount: finiteCount(record.importedCount),
    skippedCount: finiteCount(record.skippedCount),
    failedCount: finiteCount(record.failedCount),
    pdfUploadedCount: finiteCount(record.pdfUploadedCount),
    pdfSkippedCount: finiteCount(record.pdfSkippedCount),
    pdfFailedCount: finiteCount(record.pdfFailedCount),
    pdfAssociationPendingCount: finiteCount(record.pdfAssociationPendingCount),
    ...(error ? { error } : {}),
  }
}

function sanitizeSyncLink(raw: unknown): CollectionSyncLink | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const id = nonEmptyText(record.id)
  const zoteroLibraryID = idValue(record.zoteroLibraryID)
  const zoteroCollectionKey = nonEmptyText(record.zoteroCollectionKey)
  const jadenseFolderId = nonEmptyText(record.jadenseFolderId)
  if (!id || zoteroLibraryID === null || !zoteroCollectionKey || !jadenseFolderId) return null
  const zoteroCollectionName = nonEmptyText(record.zoteroCollectionName) || zoteroCollectionKey
  const zoteroCollectionPath = nonEmptyText(record.zoteroCollectionPath) || zoteroCollectionName
  const jadenseFolderName = nonEmptyText(record.jadenseFolderName) || jadenseFolderId
  const jadenseFolderPath = nonEmptyText(record.jadenseFolderPath) || undefined
  const createdAt = nonEmptyText(record.createdAt) || new Date(0).toISOString()
  const updatedAt = nonEmptyText(record.updatedAt) || createdAt
  const lastSync = sanitizeLastSync(record.lastSync)
  return {
    id,
    zoteroLibraryID,
    zoteroLibraryName: nonEmptyText(record.zoteroLibraryName) || uiText("我的文库", "My Library"),
    zoteroCollectionKey,
    zoteroCollectionID: idValue(record.zoteroCollectionID),
    zoteroCollectionName,
    zoteroCollectionPath,
    jadenseFolderId,
    jadenseFolderName,
    ...(jadenseFolderPath ? { jadenseFolderPath } : {}),
    includePdf: record.includePdf === true,
    createdAt,
    updatedAt,
    ...(lastSync ? { lastSync } : {}),
  }
}

/** 读取当前账号下的收藏夹绑定列表；忽略未知附加字段，损坏数据安全回退为空数组。 */
export function readCollectionSyncLinks(zotero: ZoteroLike): CollectionSyncLink[] {
  return parseCollectionSyncLinks(readScopedAccountPreference(zotero, PREF_COLLECTION_SYNC_LINKS))
}

function parseCollectionSyncLinks(raw: unknown): CollectionSyncLink[] {
  if (typeof raw !== "string" || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { links?: unknown }).links)
        ? (parsed as { links: unknown[] }).links
        : null
    if (!list) return []
    const links: CollectionSyncLink[] = []
    const seenIds = new Set<string>()
    for (const item of list) {
      const sanitized = sanitizeSyncLink(item)
      if (!sanitized || seenIds.has(sanitized.id)) continue
      seenIds.add(sanitized.id)
      links.push(sanitized)
    }
    return links
  } catch {
    return []
  }
}

function changeCollectionSyncLinks<T>(zotero: ZoteroLike, change: (links: CollectionSyncLink[]) => { links?: CollectionSyncLink[]; result: T }) {
  return updateScopedAccountPreference(zotero, PREF_COLLECTION_SYNC_LINKS, raw => {
    const { links, result } = change(parseCollectionSyncLinks(raw))
    return { value: links ? JSON.stringify({ version: 1, links }) : undefined, result }
  })
}

/**
 * 新建或更新一条 Zotero 分类 → 攻玉收藏夹绑定。
 * 同一 Zotero 分类（libraryID + collectionKey）原位更新；允许多个 Zotero 分类指向同一攻玉收藏夹。
 */
export function upsertCollectionSyncLink(zotero: ZoteroLike, draft: CollectionSyncLinkDraft) {
  const zoteroCollectionKey = draft.zoteroCollectionKey.trim()
  const jadenseFolderId = draft.jadenseFolderId.trim()
  if (!zoteroCollectionKey) throw new Error(uiText("请选择来源 Zotero 分类。", "Choose a source Zotero collection."))
  if (!jadenseFolderId) throw new Error(uiText("请选择目标攻玉收藏夹。", "Choose a destination Jadense folder."))

  const targetStorageKey = zoteroCollectionStorageKey(draft.zoteroLibraryID, zoteroCollectionKey)
  const now = new Date().toISOString()
  const jadenseFolderName = draft.jadenseFolderName.trim() || jadenseFolderId
  const jadenseFolderPath = draft.jadenseFolderPath?.trim()
  const draftId = draft.id
  const payload = {
    zoteroLibraryID: draft.zoteroLibraryID,
    zoteroLibraryName: draft.zoteroLibraryName.trim() || uiText("我的文库", "My Library"),
    zoteroCollectionKey,
    zoteroCollectionID: draft.zoteroCollectionID ?? null,
    zoteroCollectionName: draft.zoteroCollectionName.trim() || zoteroCollectionKey,
    zoteroCollectionPath: draft.zoteroCollectionPath.trim() || draft.zoteroCollectionName.trim() || zoteroCollectionKey,
    jadenseFolderId,
    jadenseFolderName,
    ...(jadenseFolderPath ? { jadenseFolderPath } : {}),
    includePdf: Boolean(draft.includePdf),
    updatedAt: now,
  }
  return changeCollectionSyncLinks(zotero, existingLinks => {
    const byId = draftId ? existingLinks.find(link => link.id === draftId) : undefined
    if (draftId && !byId) throw new Error(uiText("正在编辑的绑定已删除。", "The binding you were editing was removed."))
    const matched = byId ?? existingLinks.find(link =>
      zoteroCollectionStorageKey(link.zoteroLibraryID, link.zoteroCollectionKey) === targetStorageKey,
    )
    const sameEndpoints = matched && matched.jadenseFolderId === jadenseFolderId
      && zoteroCollectionStorageKey(matched.zoteroLibraryID, matched.zoteroCollectionKey) === targetStorageKey
    const next: CollectionSyncLink = {
      ...payload,
      id: matched?.id ?? createLinkId(),
      createdAt: matched?.createdAt ?? now,
      ...(sameEndpoints && matched.lastSync ? { lastSync: matched.lastSync } : {}),
    }
    // 编辑时改选了有绑定的源分类，移除冲突旧记录以保持源分类唯一。
    const nextLinks = existingLinks.filter(link => link.id !== next.id
      && zoteroCollectionStorageKey(link.zoteroLibraryID, link.zoteroCollectionKey) !== targetStorageKey)
    const originalIndex = matched ? existingLinks.findIndex(link => link.id === matched.id) : nextLinks.length
    nextLinks.splice(originalIndex, 0, next)
    return { links: nextLinks, result: next }
  })
}

/** 按绑定 ID 解除连接；不触碰任何本地 Zotero 分类或攻玉端已导入文献。 */
export function deleteCollectionSyncLink(zotero: ZoteroLike, id: string) {
  return changeCollectionSyncLinks(zotero, existing => {
    const remaining = existing.filter(link => link.id !== id)
    return remaining.length === existing.length ? { result: false } : { links: remaining, result: true }
  })
}

/** 记录最近一次同步结果，并顺带更新已解析的源分类/目标收藏夹显示名称。 */
export function recordCollectionSyncLinkSync(
  zotero: ZoteroLike,
  id: string,
  summary: CollectionSyncLastSummary,
  refreshedNames?: {
    zoteroCollectionName?: string
    zoteroCollectionPath?: string
    jadenseFolderName?: string
    jadenseFolderPath?: string
  },
  expectedLink?: Pick<CollectionSyncLink, "zoteroLibraryID" | "zoteroCollectionKey" | "jadenseFolderId">,
) {
  const names = {
    ...(refreshedNames?.zoteroCollectionName?.trim() ? { zoteroCollectionName: refreshedNames.zoteroCollectionName.trim() } : {}),
    ...(refreshedNames?.zoteroCollectionPath?.trim() ? { zoteroCollectionPath: refreshedNames.zoteroCollectionPath.trim() } : {}),
    ...(refreshedNames?.jadenseFolderName?.trim() ? { jadenseFolderName: refreshedNames.jadenseFolderName.trim() } : {}),
    ...(refreshedNames?.jadenseFolderPath?.trim() ? { jadenseFolderPath: refreshedNames.jadenseFolderPath.trim() } : {}),
  }
  const expectedSource = expectedLink && zoteroCollectionStorageKey(expectedLink.zoteroLibraryID, expectedLink.zoteroCollectionKey)
  const expectedDestination = expectedLink?.jadenseFolderId
  const lastSync = { ...summary }
  return changeCollectionSyncLinks<CollectionSyncLink | null>(zotero, existing => {
    const index = existing.findIndex(link => link.id === id)
    const current = existing[index]
    if (!current || expectedSource && (expectedSource !== zoteroCollectionStorageKey(current.zoteroLibraryID, current.zoteroCollectionKey)
      || expectedDestination !== current.jadenseFolderId)) return { result: null }
    if (current.lastSync && current.lastSync.syncedAt > lastSync.syncedAt) return { result: current }
    const updated = { ...current, ...names, updatedAt: lastSync.syncedAt, lastSync }
    const links = existing.slice()
    links[index] = updated
    return { links, result: updated }
  })
}

/**
 * 只读巡检单条绑定的源分类、目标攻玉收藏夹与待续传 PDF 状态。
 * 仅在攻玉收藏夹列表已成功加载时标记目标缺失，避免离线/未连接时误报。
 */
export function evaluateCollectionSyncLinkHealth(
  link: CollectionSyncLink,
  zoteroCollections: ZoteroCollectionOption[],
  jadenseFolders: FavoriteFolderOption[],
  foldersLoaded: boolean,
  pendingPdfCount = 0,
): CollectionSyncLinkHealth {
  const storageKey = zoteroCollectionStorageKey(link.zoteroLibraryID, link.zoteroCollectionKey)
  const zoteroCollection = zoteroCollections.find(item => item.storageKey === storageKey)
  const jadenseFolder = jadenseFolders.find(folder => folder.id === link.jadenseFolderId)
  const missingSource = !zoteroCollection
  const missingTarget = foldersLoaded && !jadenseFolder
  const status: CollectionSyncLinkHealthStatus = missingSource && missingTarget
    ? "missing-both"
    : missingSource
      ? "missing-source"
      : missingTarget
        ? "missing-target"
        : "ready"
  return {
    status,
    ...(zoteroCollection ? { zoteroCollection } : {}),
    ...(jadenseFolder ? { jadenseFolder } : {}),
    pendingPdfCount: Math.max(0, Math.floor(pendingPdfCount)),
  }
}

/** 格式化攻玉收藏夹的层级路径；统一使用 ` / ` 连接，避免禁用文本 chevron 字符。 */
export function formatFavoriteFolderPath(folder: Pick<FavoriteFolderOption, "name" | "path">): string {
  if (Array.isArray(folder.path)) {
    const segments = folder.path.map(segment => segment.trim()).filter(Boolean)
    if (segments.length > 0) return segments.join(" / ")
  }
  return folder.name.trim()
}

/** 构造攻玉网页端收藏夹直达地址，可选定位至指定收藏夹 ID。 */
export function jadenseFavoriteFolderUrl(baseUrl: string, folderId?: string): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/g, "") || "https://jadense.cn"
  const url = new URL("/app/personal/favorite", `${normalizedBase}/`)
  const trimmedFolderId = folderId?.trim()
  if (trimmedFolderId) url.searchParams.set("folderId", trimmedFolderId)
  return url.href
}
