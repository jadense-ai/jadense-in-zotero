import { settingsPrefs, settingsStorageStatus } from "./settings-store"
import { initializeFeatureModelSelections } from './ai-settings'
import { ACCOUNT_TOKEN_PREF, accountDataOwner, readAccountCredential, type AccountIdentity } from './account-credential'
import { uiText } from "./ui-preferences"
import { recordTelemetryError, recordTelemetryFeature } from "./telemetry-runtime"
import { JadenseApiClient, JadenseApiError, type JadenseChatModelCatalog, type JadenseFavoriteFolder, type JadenseZoteroImportResult } from "@/jadense/api"
import { PdfUploadAttempts, pdfUploadScope, pdfUploadInputFingerprint } from "@/sync/pdf-upload-attempts"
import { assertZoteroField, assertZoteroName, assertZoteroCreators, assertZoteroTags } from './sync-limits'
import { uploadFileSha256, uploadRequestId } from "@/sync/pdf-upload-platform"
import {
  jadenseFavoriteToZoteroDraft,
  zoteroItemToJadenseImportItem,
  type JadenseFavoriteExportItem,
  type JadenseZoteroImportItem,
} from "@/sync/metadata"
import type { ZoteroItemDraft, ZoteroItemSnapshot, ZoteroPdfAttachmentFile } from "./types"

const PREF_BASE_URL = "extensions.jadenseInZotero.baseUrl"
const PREF_TOKEN = ACCOUNT_TOKEN_PREF
const PREF_DEFAULT_FOLDER_ID = "extensions.jadenseInZotero.defaultFolderId"
const PREF_SYNC_MAPPINGS = "extensions.jadenseInZotero.syncMappings"
const PREF_COLLECTION_UPLOAD_INCLUDE_PDF = "extensions.jadenseInZotero.collectionUploadIncludePdf"
const PREF_FAVORITE_FOLDERS_CACHE = "extensions.jadenseInZotero.favoriteFoldersCache"
export const PREF_COLLECTION_SYNC_LINKS = "extensions.jadenseInZotero.collectionSyncLinks"
export const SYNC_PANEL_PREF_KEYS = [PREF_BASE_URL, PREF_TOKEN, PREF_DEFAULT_FOLDER_ID, PREF_COLLECTION_UPLOAD_INCLUDE_PDF, PREF_FAVORITE_FOLDERS_CACHE, PREF_COLLECTION_SYNC_LINKS] as const
export const AI_INITIAL_MODEL_PREF_KEY = "extensions.jadenseInZotero.aiInitialModel"
const SYNC_MAPPING_VERSION = 2
export const DEFAULT_BASE_URL = "https://jadense.cn"
const ZOTERO_IMPORT_BATCH_SIZE = 100

export type JadenseConnection = {
  baseUrl: string
  token: string
  defaultFolderId: string
}

export type FavoriteFolderOption = {
  id: string
  name: string
  isDefault: boolean
  itemCount: number
  parentId?: string | null
  path?: string[]
  depth?: number
  childCount?: number
}

export type FavoriteFoldersCache = {
  fetchedAt: string
  defaultFolderId: string | null
  folders: FavoriteFolderOption[]
}

export type FavoriteFoldersRefreshResult = {
  ok: boolean
  httpStatus?: number
  reason: "ok" | "no-token" | "request-failed"
  folders: FavoriteFolderOption[]
  selectedFolderId: string
  fetchedAt: string
  message: string
}

type ZoteroItemRef = {
  libraryKey: string
  itemKey: string
  itemID: string | number | null
  libraryID: string | number | null
}

type ZoteroCollectionRef = {
  name: string
  collectionID: string | number | null
  key: string | null
  libraryID: string | number | null
}

type SyncMappingRecord = {
  jadenseKey: string
  identityKeys: string[]
  zoteroItem: ZoteroItemRef
  updatedAt: string
}

type SyncFolderMappingRecord = {
  folderId: string
  folderName: string
  zoteroCollection: ZoteroCollectionRef
  updatedAt: string
}

type SyncPushMappingRecord = {
  zoteroKey: string
  clientItemId: string
  folderId: string
  collectionPaths: string[]
  metadataStatus: "imported" | "skipped" | "failed"
  pdfStatus: "uploaded" | "skipped" | "failed" | "not_requested"
  result?: unknown
  error?: string | null
  updatedAt: string
}

type SyncMappingState = {
  version: 2
  items: Record<string, SyncMappingRecord>
  folders: Record<string, SyncFolderMappingRecord>
  pushes: Record<string, SyncPushMappingRecord>
}

export type ZoteroLike = {
  version?: string
  locale?: string
  __jadenseInZoteroUiLocale?: "zh-CN" | "en-US"
  __jadenseFavoriteFoldersRefresh?: { baseUrl: string; token: string; request: Promise<FavoriteFoldersRefreshResult> }
  __jadenseFavoriteFoldersRuntime?: ReturnType<typeof createFavoriteFoldersRuntime>
  __jadenseModelCatalogCache?: { identity: string; catalog?: JadenseChatModelCatalog; fetchedAt?: number; failedAt?: number; pending?: Promise<void> }
  __jadenseAiModelCatalogs?: { identity: string; catalog: JadenseChatModelCatalog }
  Prefs?: {
    // Zotero.Prefs.get/set 的第二个参数 global=true 表示键是完整 pref 路径；
    // 缺省时 Zotero 会把键解析到 extensions.zotero. 分支下。
    get(key: string, global?: boolean): unknown
    set(key: string, value: unknown, global?: boolean): void
    clear(key: string, global?: boolean): void
    registerObserver?(key: string, handler: () => void, global?: boolean): unknown
    unregisterObserver?(observerID: unknown): void
  }
  Items?: {
    get?(itemID: string | number): unknown | Promise<unknown>
    getByLibraryAndKey?(libraryID: string | number, key: string): unknown | Promise<unknown>
    getAll?(libraryID?: string | number, ...args: unknown[]): unknown[] | Promise<unknown[]>
  }
  Collections?: {
    get?(collectionID: string | number): unknown | Promise<unknown>
    getByLibrary?(libraryID?: string | number, ...args: unknown[]): unknown[] | Promise<unknown[]>
    getByLibraryAndKey?(libraryID: string | number, key: string): unknown | Promise<unknown>
  }
  Libraries?: {
    userLibraryID?: string | number
    getAll?(): unknown[] | Promise<unknown[]>
    get?(libraryID: string | number): unknown
  }
  getMainWindow?: () => (Window & typeof globalThis) | null
  getMainWindows?: () => Array<Window & typeof globalThis>
  getActiveZoteroPane?: () => {
    getSelectedItems?: () => unknown[]
    getSelectedCollection?: () => unknown
    getSelectedCollections?: () => unknown[]
  }
  Item?: new (itemType: string) => {
    libraryID?: string | number
    setField(field: string, value: string): void
    setCreators(creators: unknown[]): void
    setTags(tags: unknown[]): void
    saveTx(): Promise<unknown>
  }
  Collection?: new () => {
    id?: string | number
    key?: string
    libraryID?: string | number
    name?: string
    addItem?(itemID: string | number): unknown | Promise<unknown>
    addItems?(itemIDs: Array<string | number>): unknown | Promise<unknown>
    saveTx(): Promise<unknown>
  }
  PreferencePanes?: {
    register(options: {
      pluginID: string
      src: string
      id?: string
      label?: string
      image?: string
      scripts?: string[]
      stylesheets?: string[]
    }): string | Promise<string>
    unregister(id: string): void
  }
  ItemPaneManager?: {
    registerSection(options: {
      paneID: string
      pluginID: string
      header: { l10nID: string; l10nArgs?: string; icon: string }
      sidenav: { l10nID: string; l10nArgs?: string; icon: string }
      onDestroy?: (props: { body: HTMLDivElement }) => void
      onItemChange?: (props: { setEnabled: (enabled: boolean) => void; item?: unknown; tabType?: string }) => void
      onRender: (props: { doc: Document; body: HTMLDivElement; item?: unknown; tabType?: string }) => void
    }): string | boolean | void
    unregisterSection(id: string): boolean
  }
  MenuManager?: {
    registerMenu(options: ZoteroMenuRegistration): string | boolean | void
    unregisterMenu(id: string): boolean
  }
  Utilities?: {
    Internal?: {
      openPreferences?: (...args: unknown[]) => unknown
    }
  }
}

export type ZoteroMenuItem = {
  icon?: string
  menuType: "menuitem" | "separator" | "submenu"
  l10nID?: string
  l10nArgs?: string | Record<string, string | number>
  onShowing?: (event: Event, context: ZoteroMenuContext) => void
  onCommand?: (event: Event, context: ZoteroMenuContext) => void
  menus?: ZoteroMenuItem[]
}

export type ZoteroMenuContext = {
  setEnabled?: (enabled: boolean) => void
  setVisible?: (visible: boolean) => void
  items?: readonly unknown[]
  window?: Window
  menuElem?: Element
  collectionTreeRows?: readonly unknown[]
  collectionTreeRow?: unknown
}

export type ZoteroMenuRegistration = {
  menuID: string
  pluginID: string
  target: string
  menus: ZoteroMenuItem[]
}

type CollectionItemEntry = {
  item: unknown
  snapshot: ZoteroItemSnapshot
  itemRef: ZoteroItemRef
  collectionPaths: string[]
}

type CollectionSkippedEntry = {
  clientItemId: string | null
  itemKey: string
  title: string
  collectionPaths: string[]
  reason: "missing_title" | "missing_item_key"
}

export type ZoteroUploadPdfStatus =
  | { status: "uploaded"; result: unknown; warning?: string }
  | { status: "not_requested"; reason: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string; assetFileId?: string; retryAssociationOnly?: boolean; warning?: string }

export type ZoteroCollectionUploadItemResult = {
  clientItemId: string
  title: string
  itemKey: string
  collectionPaths: string[]
  metadataStatus: "imported" | "skipped" | "failed"
  metadataError?: string
  pdf: ZoteroUploadPdfStatus
}

export type ZoteroUploadProgress = {
  completed: number
  total: number
  currentTitle?: string
}

export type ZoteroCollectionUploadPreviewItem = {
  title: string
  collectionPath: string
  hasPdf: boolean
}

export type ZoteroCollectionUploadPreview = {
  collectionName: string
  totalCount: number
  skippedCount: number
  pdfCount: number
  subcollectionCount: number
  items: ZoteroCollectionUploadPreviewItem[]
}

const ACCOUNT_DATA_KEYS = [PREF_DEFAULT_FOLDER_ID, PREF_SYNC_MAPPINGS, PREF_COLLECTION_UPLOAD_INCLUDE_PDF, PREF_FAVORITE_FOLDERS_CACHE, PREF_COLLECTION_SYNC_LINKS]
const SCOPED_ACCOUNT_PREF = 'jadense-account-data:v1:'

function preferenceValue(zotero: ZoteroLike, key: string) {
  const raw = settingsPrefs(zotero)?.get(key)
  if (!ACCOUNT_DATA_KEYS.includes(key)) return raw
  return scopedAccountValue(raw, accountDataOwner(zotero))
}

function scopedAccountValue(raw: unknown, owner: string | undefined) {
  if (typeof raw !== 'string' || !raw.startsWith(SCOPED_ACCOUNT_PREF)) return owner ? undefined : raw
  try {
    const [savedOwner, value] = JSON.parse(raw.slice(SCOPED_ACCOUNT_PREF.length))
    return owner && owner === savedOwner ? value : undefined
  } catch { return undefined }
}

/** 复用原键及其观察者；带归属的值只有原账号可见，包括切换凭据触发同步观察者的时刻。 */
function setAccountPreference(zotero: ZoteroLike, key: string, value: string | boolean) {
  const owner = accountDataOwner(zotero)
  return settingsPrefs(zotero)?.set(key, owner ? SCOPED_ACCOUNT_PREF + JSON.stringify([owner, value]) : value)
}

/** 供同域同步子模块复用账号隔离首选项读写，避免重复维护归属封装格式。 */
export function readScopedAccountPreference(zotero: ZoteroLike, key: string): unknown {
  return preferenceValue(zotero, key)
}

/** 依据同一账号的最新值修改；SQLite 在提交时同时核对账号与服务地址。 */
export function updateScopedAccountPreference<T>(
  zotero: ZoteroLike,
  key: string,
  update: (raw: unknown) => { value?: string | boolean; result: T },
): T | Promise<T> {
  const prefs = settingsPrefs(zotero)
  if (!prefs) throw new Error(uiText('无法读取本机设置。', 'Local settings are unavailable.'))
  const owner = accountDataOwner(zotero)
  const connection = readConnection(zotero)
  const guards = [PREF_TOKEN, PREF_BASE_URL].map(key => ({ key, value: prefs.get(key) }))
  const apply = (): T | Promise<T> => {
    const current = readConnection(zotero)
    if (accountDataOwner(zotero) !== owner || current.token !== connection.token || current.baseUrl !== connection.baseUrl
      || guards.some(({ key, value }) => prefs.get(key) !== value)) {
      throw new Error(uiText('账号连接已更改，请重试。', 'The connected account changed. Try again.'))
    }
    const raw = prefs.get(key)
    const { value, result } = update(scopedAccountValue(raw, owner))
    if (value === undefined) return result
    if (!prefs.writable(key)) throw new Error(uiText('无法保存本机设置，请重试。', 'Could not save local settings. Try again.'))
    const scoped = owner ? SCOPED_ACCOUNT_PREF + JSON.stringify([owner, value]) : value
    const write = prefs.compareAndSet(key, raw, scoped, false, guards)
    return write ? Promise.resolve(write).then(() => result, error => {
      if (error?.message === 'SETTINGS_VALUE_CHANGED') return apply()
      throw error
    }) : result
  }
  return apply()
}

function prefString(zotero: ZoteroLike, key: string) {
  const value = preferenceValue(zotero, key)
  return typeof value === "string" ? value.trim() : ""
}

function prefBoolean(zotero: ZoteroLike, key: string) {
  const value = preferenceValue(zotero, key)
  return value === true || value === "true"
}

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/g, "")
}

function migrateBaseUrl(value: string) {
  const normalized = normalizeBaseUrl(value)
  // 正式连接使用内置主域；只保留显式的本机开发和国内预发覆盖，旧生产设置自然回到主域。
  if (!normalized || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(normalized)
    || normalized.toLowerCase() === "https://staging.jadense.cn") return normalized
  return DEFAULT_BASE_URL
}

function emptySyncMappings(): SyncMappingState {
  return { version: SYNC_MAPPING_VERSION, items: {}, folders: {}, pushes: {} }
}

const syncMappingSources = new WeakMap<SyncMappingState, string>()

function readSyncMappings(zotero: ZoteroLike): SyncMappingState {
  const rawValue = prefString(zotero, PREF_SYNC_MAPPINGS)
  const state = decodeSyncMappings(rawValue)
  syncMappingSources.set(state, rawValue)
  return state
}

function decodeSyncMappings(rawValue: unknown): SyncMappingState {
  if (typeof rawValue !== 'string') return emptySyncMappings()
  if (!rawValue) return emptySyncMappings()

  try {
    const parsed = JSON.parse(rawValue) as Partial<SyncMappingState> & { version?: number }
    if (!parsed.items || typeof parsed.items !== "object") {
      return emptySyncMappings()
    }
    return {
      version: SYNC_MAPPING_VERSION,
      items: parsed.items,
      folders: parsed.folders && typeof parsed.folders === "object" ? parsed.folders : {},
      pushes: parsed.pushes && typeof parsed.pushes === "object" ? parsed.pushes : {},
    }
  } catch {
    return emptySyncMappings()
  }
}

async function saveSyncMappings(zotero: ZoteroLike, state: SyncMappingState) {
  const previous = decodeSyncMappings(syncMappingSources.get(state))
  const delta = <T>(current: Record<string, T>, original: Record<string, T>) => Object.fromEntries(
    Object.entries(current).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key])),
  )
  const items = delta(state.items, previous.items)
  const folders = delta(state.folders, previous.folders)
  const pushes = delta(state.pushes, previous.pushes)
  try {
    await updateScopedAccountPreference(zotero, PREF_SYNC_MAPPINGS, raw => {
      const current = decodeSyncMappings(raw)
      return { value: JSON.stringify({ ...current, items: { ...current.items, ...items }, folders: { ...current.folders, ...folders }, pushes: { ...current.pushes, ...pushes } }), result: undefined }
    })
  } catch { /* 本机映射不是服务端导入的准入条件。 */ }
}

function nonEmptyText(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeDoi(value: unknown) {
  return nonEmptyText(value).replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase() || null
}

function normalizeIdentitySegment(value: unknown) {
  return nonEmptyText(value).toLowerCase()
}

function doiIdentityKey(value: unknown) {
  const doi = normalizeDoi(value)
  return doi ? `doi:${doi}` : null
}

function sourceIdentityKey(source: unknown, id: unknown) {
  const normalizedSource = normalizeIdentitySegment(source)
  const normalizedId = normalizeIdentitySegment(id)
  return normalizedSource && normalizedId ? `source:${normalizedSource}/${normalizedId}` : null
}

function assertClient(zotero: ZoteroLike) {
  const storage = settingsStorageStatus(zotero)
  if (storage !== 'ready' && storage !== 'uninitialized') {
    throw new Error(uiText('配置库暂时不可用，请在设置中重试。', 'Settings storage is unavailable. Retry in settings.'))
  }
  const { baseUrl, token } = readConnection(zotero)
  if (!token) throw new Error(uiText("请先在「连接攻玉」中连接账号。", "Connect your account in Connect Jadense first."))
  const win = zotero.getMainWindow?.()
  const network = win?.fetch ? win.fetch.bind(win) : globalThis.fetch.bind(globalThis)
  const check = () => {
    const current = readConnection(zotero)
    if (current.baseUrl !== baseUrl || current.token !== token) throw new Error(uiText('账号连接已更改，请重新选择本次操作。', 'The connected account changed. Start this action again.'))
  }
  const fetchImpl: typeof fetch = async (input, init) => {
    check()
    const result = await network(input, init)
    check()
    return result
  }
  const formDataFactory = win?.FormData ? () => new win.FormData() : undefined
  const client = new JadenseApiClient({ baseUrl, token, fetchImpl, formDataFactory,
    computeSha256: file => uploadFileSha256(file, win ?? globalThis), requestIdFactory: () => uploadRequestId(win ?? globalThis) })
  return Object.assign(client, { checkAccount: check })
}

function readField(item: Record<string, unknown>, name: string) {
  const getField = item.getField
  if (typeof getField !== "function") return null
  const value = getField.call(item, name)
  return typeof value === "string" ? value : null
}

function readCreators(item: Record<string, unknown>) {
  const getCreators = item.getCreators
  if (typeof getCreators !== "function") return []
  const value = getCreators.call(item)
  return Array.isArray(value) ? value : []
}

function readTags(item: Record<string, unknown>) {
  const getTags = item.getTags
  if (typeof getTags !== "function") return []
  const value = getTags.call(item)
  return Array.isArray(value) ? value : []
}

function readBooleanPredicate(record: Record<string, unknown>, name: string) {
  const value = record[name]
  if (typeof value === "function") return Boolean(value.call(record))
  return typeof value === "boolean" ? value : null
}

function snapshotItem(item: unknown, collectionPaths: string[] = []): ZoteroItemSnapshot | null {
  if (!item || typeof item !== "object") return null
  const record = item as Record<string, unknown>
  if (
    readBooleanPredicate(record, "isRegularItem") === false ||
    readBooleanPredicate(record, "isNote") === true ||
    readBooleanPredicate(record, "isAttachment") === true ||
    record.deleted === true
  ) return null

  const libraryKey = typeof record.libraryKey === "string" ? record.libraryKey : String(record.libraryID ?? "local")
  const itemKey = typeof record.key === "string" ? record.key : ""
  const title = readField(record, "title")?.trim() ?? ""
  if (!itemKey || !title) return null

  return {
    libraryKey,
    itemKey,
    itemType: typeof record.itemType === "string" ? record.itemType : "journalArticle",
    title,
    creators: readCreators(record),
    date: readField(record, "date"),
    publicationTitle: readField(record, "publicationTitle"),
    doi: readField(record, "DOI"),
    url: readField(record, "url"),
    abstractNote: readField(record, "abstractNote"),
    tags: readTags(record),
    extra: readField(record, "extra"),
    collectionPaths,
  }
}

function itemRefFromRawItem(item: unknown): ZoteroItemRef | null {
  if (!item || typeof item !== "object") return null
  const record = item as Record<string, unknown>
  const libraryKey = typeof record.libraryKey === "string" ? record.libraryKey : String(record.libraryID ?? "local")
  const itemKey = typeof record.key === "string" ? record.key : ""
  if (!itemKey) return null
  const libraryID = typeof record.libraryID === "string" || typeof record.libraryID === "number" ? record.libraryID : null
  const itemID = typeof record.id === "string" || typeof record.id === "number" ? record.id : null
  return { libraryKey, itemKey, itemID, libraryID }
}

function collectionSkippedEntry(item: unknown, collectionPaths: string[]): CollectionSkippedEntry | null {
  if (!item || typeof item !== "object") return null
  const record = item as Record<string, unknown>
  if (
    readBooleanPredicate(record, "isRegularItem") === false ||
    readBooleanPredicate(record, "isNote") === true ||
    readBooleanPredicate(record, "isAttachment") === true ||
    record.deleted === true
  ) return null

  const ref = itemRefFromRawItem(item)
  const title = readField(record, "title")?.trim() ?? ""
  if (!ref?.itemKey) {
    return {
      clientItemId: null,
      itemKey: "",
      title: "Untitled Zotero item",
      collectionPaths,
      reason: "missing_item_key",
    }
  }
  if (!title) {
    return {
      clientItemId: `zotero:${ref.libraryKey}/${ref.itemKey}`,
      itemKey: ref.itemKey,
      title: "Untitled Zotero item",
      collectionPaths,
      reason: "missing_title",
    }
  }
  return null
}

function collectionRefFromRawCollection(collection: unknown): ZoteroCollectionRef | null {
  if (!collection || typeof collection !== "object") return null
  const record = collection as Record<string, unknown>
  const name = nonEmptyText(record.name)
  if (!name) return null
  const collectionID =
    typeof record.id === "string" || typeof record.id === "number"
      ? record.id
      : typeof record.collectionID === "string" || typeof record.collectionID === "number"
        ? record.collectionID
        : null
  const key = typeof record.key === "string" && record.key.trim() ? record.key.trim() : null
  const libraryID = typeof record.libraryID === "string" || typeof record.libraryID === "number" ? record.libraryID : null
  return { name, collectionID, key, libraryID }
}

function selectedEntries(selected: unknown[]): CollectionItemEntry[] {
  return selected.flatMap((item) => {
    const snapshot = snapshotItem(item)
    const itemRef = itemRefFromRawItem(item)
    return snapshot && itemRef ? [{ item, snapshot, itemRef, collectionPaths: [] }] : []
  })
}

function callMaybeArray<T = unknown>(target: unknown, thisArg: unknown, ...args: unknown[]): T[] {
  if (typeof target !== "function") return []
  const value = target.call(thisArg, ...args)
  return Array.isArray(value) ? value as T[] : []
}

async function awaitMaybeArray<T = unknown>(target: unknown, thisArg: unknown, ...args: unknown[]): Promise<T[]> {
  if (typeof target !== "function") return []
  const value = await target.call(thisArg, ...args)
  return Array.isArray(value) ? value as T[] : []
}

function collectionName(collection: unknown) {
  if (!collection || typeof collection !== "object") return "Selected Collection"
  const record = collection as Record<string, unknown>
  return nonEmptyText(record.name) || nonEmptyText(record.getName) || "Selected Collection"
}

/** Zotero 10 使用多选 getter；旧版回退单选 getter，且隔离已废弃 API 可能抛出的异常。 */
export function selectedZoteroCollections(zotero: ZoteroLike) {
  const pane = zotero.getActiveZoteroPane?.()
  try {
    const selected = pane?.getSelectedCollections?.()
    if (Array.isArray(selected)) return selected
  } catch {
    // 继续尝试 Zotero 8/9 单选 API。
  }
  try {
    const selected = pane?.getSelectedCollection?.()
    return selected ? [selected] : []
  } catch {
    return []
  }
}

async function resolveCollectionById(zotero: ZoteroLike, value: unknown) {
  if (value && typeof value === "object") return value
  if ((typeof value !== "string" && typeof value !== "number") || !zotero.Collections?.get) return null
  try {
    return await zotero.Collections.get.call(zotero.Collections, value)
  } catch {
    return null
  }
}

async function resolveItemById(zotero: ZoteroLike, value: unknown) {
  if (value && typeof value === "object") return value
  if ((typeof value !== "string" && typeof value !== "number") || !zotero.Items?.get) return null
  try {
    return await zotero.Items.get.call(zotero.Items, value)
  } catch {
    return null
  }
}

async function collectionChildItems(zotero: ZoteroLike, collection: unknown) {
  if (!collection || typeof collection !== "object") return []
  const record = collection as Record<string, unknown>
  const rawItems = await awaitMaybeArray(record.getChildItems, collection)
  const rawItemIDs = rawItems.length > 0 ? rawItems : callMaybeArray(record.items, collection)
  const resolved = await Promise.all(rawItemIDs.map((item) => resolveItemById(zotero, item)))
  return resolved.filter(Boolean)
}

async function collectionChildCollections(zotero: ZoteroLike, collection: unknown) {
  if (!collection || typeof collection !== "object") return []
  const record = collection as Record<string, unknown>
  const rawCollections = await awaitMaybeArray(record.getChildCollections, collection)
  const rawCollectionIDs = rawCollections.length > 0 ? rawCollections : callMaybeArray(record.collections, collection)
  const resolved = await Promise.all(rawCollectionIDs.map((item) => resolveCollectionById(zotero, item)))
  return resolved.filter(Boolean)
}

function collectionEntryKey(ref: ZoteroItemRef) {
  return `${String(ref.libraryID ?? ref.libraryKey)}:${ref.itemKey}`
}

async function collectSelectedCollectionItems(zotero: ZoteroLike, collections = selectedZoteroCollections(zotero)): Promise<{
  collectionName: string
  entries: CollectionItemEntry[]
  skipped: CollectionSkippedEntry[]
  subcollectionCount: number
}> {
  if (collections.length === 0) throw new Error(uiText("请先在 Zotero 中选中分类再上传。", "Select a Zotero collection before uploading."))

  const entriesByKey = new Map<string, CollectionItemEntry>()
  const skippedByKey = new Map<string, CollectionSkippedEntry>()
  const visitedCollections = new Set<unknown>()
  let subcollectionCount = 0
  const walk = async (current: unknown, path: string[], depth: number) => {
    if (!current || visitedCollections.has(current)) return
    visitedCollections.add(current)
    if (depth > 0) subcollectionCount += 1
    const name = collectionName(current)
    const nextPath = [...path, name]
    const items = await collectionChildItems(zotero, current)
    for (const item of items) {
      const collectionPath = nextPath.join(" / ")
      const snapshot = snapshotItem(item, [collectionPath])
      const itemRef = itemRefFromRawItem(item)
      if (!snapshot || !itemRef) {
        const skipped = collectionSkippedEntry(item, [collectionPath])
        if (!skipped) continue
        const key = skipped.clientItemId ?? `${skipped.reason}:${skippedByKey.size}`
        const existing = skippedByKey.get(key)
        if (existing) {
          existing.collectionPaths = Array.from(new Set([...existing.collectionPaths, ...skipped.collectionPaths]))
        } else {
          skippedByKey.set(key, skipped)
        }
        continue
      }

      const key = collectionEntryKey(itemRef)
      const existing = entriesByKey.get(key)
      if (existing) {
        existing.collectionPaths = Array.from(new Set([...existing.collectionPaths, ...(snapshot.collectionPaths ?? [])]))
        existing.snapshot.collectionPaths = existing.collectionPaths
      } else {
        entriesByKey.set(key, {
          item,
          snapshot,
          itemRef,
          collectionPaths: snapshot.collectionPaths ?? [],
        })
      }
    }

    const childCollections = await collectionChildCollections(zotero, current)
    for (const child of childCollections) {
      await walk(child, nextPath, depth + 1)
    }
  }

  for (const collection of collections) await walk(collection, [], 0)
  return {
    collectionName: collections.length === 1 ? collectionName(collections[0]) : `${collections.length} 个分类`,
    entries: Array.from(entriesByKey.values()),
    skipped: Array.from(skippedByKey.values()),
    subcollectionCount,
  }
}

function filenameFromPath(value: string) {
  return value.split(/[\\/]/g).filter(Boolean).pop() || "zotero-attachment.pdf"
}

function attachmentFilename(attachment: Record<string, unknown>, filePath?: string | null) {
  const title = readField(attachment, "title") ?? nonEmptyText(attachment.title)
  if (title.toLowerCase().endsWith(".pdf")) return title
  if (filePath) return filenameFromPath(filePath)
  return title ? `${title}.pdf` : "zotero-attachment.pdf"
}

function attachmentContentType(attachment: Record<string, unknown>) {
  return (
    readField(attachment, "contentType") ??
    nonEmptyText(attachment.contentType) ??
    nonEmptyText(attachment.attachmentContentType)
  ).toLowerCase()
}

async function attachmentFilePath(attachment: Record<string, unknown>) {
  if (typeof attachment.getFilePathAsync === "function") {
    const value = await attachment.getFilePathAsync.call(attachment)
    return typeof value === "string" && value.trim() ? value.trim() : null
  }
  if (typeof attachment.getFilePath === "function") {
    const value = attachment.getFilePath.call(attachment)
    return typeof value === "string" && value.trim() ? value.trim() : null
  }
  return nonEmptyText(attachment.filePath) || nonEmptyText(attachment.path) || null
}

async function readFilePathAsBlob(filePath: string): Promise<Blob | null> {
  const ioUtils = (globalThis as typeof globalThis & {
    IOUtils?: { read?: (path: string) => Promise<Uint8Array> }
  }).IOUtils
  if (!ioUtils?.read) return null
  const bytes = await ioUtils.read(filePath)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return new Blob([buffer], { type: "application/pdf" })
}

function blobFromAttachmentRecord(attachment: Record<string, unknown>) {
  const file = attachment.file
  if (typeof Blob !== "undefined" && file instanceof Blob) return file
  if (file && typeof file === "object" && typeof (file as Blob).arrayBuffer === "function") {
    return file as Blob
  }
  return null
}

async function buildPdfAttachmentFile(attachment: unknown): Promise<ZoteroPdfAttachmentFile | null> {
  if (!attachment || typeof attachment !== "object") return null
  const record = attachment as Record<string, unknown>
  if (readBooleanPredicate(record, "isAttachment") === false) return null

  const filePath = await attachmentFilePath(record)
  const filename = attachmentFilename(record, filePath)
  const contentType = attachmentContentType(record)
  if (contentType && !contentType.includes("pdf") && !filename.toLowerCase().endsWith(".pdf")) return null

  try {
    const blob = blobFromAttachmentRecord(record) ?? (filePath ? await readFilePathAsBlob(filePath) : null)
    return blob ? { file: blob, filename, identity: pdfUploadInputFingerprint([record.libraryID,record.key,filePath]) } : null
  } catch {
    return null
  }
}

async function findFirstPdfAttachment(zotero: ZoteroLike, item: unknown): Promise<ZoteroPdfAttachmentFile | null> {
  if (!item || typeof item !== "object") return null
  const record = item as Record<string, unknown>
  const attachmentRefs = await awaitMaybeArray(record.getAttachments, item)
  for (const ref of attachmentRefs) {
    const attachment = await resolveItemById(zotero, ref)
    const file = await buildPdfAttachmentFile(attachment)
    if (file) return file
  }
  return null
}

/** 仅检查附件元信息判断是否存在 PDF 附件，不触发磁盘字节流读取。 */
async function hasPdfAttachmentMetadata(zotero: ZoteroLike, item: unknown): Promise<boolean> {
  if (!item || typeof item !== "object") return false
  const record = item as Record<string, unknown>
  const attachmentRefs = await awaitMaybeArray(record.getAttachments, item)
  for (const ref of attachmentRefs) {
    const attachment = await resolveItemById(zotero, ref)
    if (!attachment || typeof attachment !== "object") continue
    const att = attachment as Record<string, unknown>
    if (readBooleanPredicate(att, "isAttachment") === false || att.deleted === true) continue
    if (readBooleanPredicate(att, "isPDFAttachment") === true) return true
    const contentType = attachmentContentType(att)
    if (contentType.includes("pdf")) return true
    const title = readField(att, "title") ?? nonEmptyText(att.title)
    if (title.toLowerCase().endsWith(".pdf")) return true
    const rawPath = nonEmptyText(att.filePath) || nonEmptyText(att.path)
    if (rawPath.toLowerCase().endsWith(".pdf")) return true
    if (blobFromAttachmentRecord(att) && (!contentType || contentType.includes("pdf"))) return true
  }
  return false
}

async function createZoteroItem(zotero: ZoteroLike, draft: ZoteroItemDraft): Promise<ZoteroItemRef> {
  if (!zotero.Item) throw new Error("Zotero.Item API is unavailable.")
  for (const [field, value] of Object.entries({ title: draft.title, date: draft.date, publicationTitle: draft.publicationTitle,
    DOI: draft.doi, url: draft.url, abstractNote: draft.abstractNote, extra: draft.extra })) {
    if (value) assertZoteroField(field, value)
  }
  assertZoteroCreators(draft.creators)
  assertZoteroTags(draft.tags)
  const item = new zotero.Item(draft.itemType)
  if (zotero.Libraries?.userLibraryID !== undefined) {
    item.libraryID = zotero.Libraries.userLibraryID
  }
  item.setField("title", draft.title)
  if (draft.date) item.setField("date", draft.date)
  if (draft.publicationTitle) item.setField("publicationTitle", draft.publicationTitle)
  if (draft.doi) item.setField("DOI", draft.doi)
  if (draft.url) item.setField("url", draft.url)
  if (draft.abstractNote) item.setField("abstractNote", draft.abstractNote)
  if (draft.extra) item.setField("extra", draft.extra)
  item.setCreators(draft.creators)
  item.setTags(draft.tags)
  await item.saveTx()
  const itemRef = itemRefFromRawItem(item)
  if (!itemRef) throw new Error("Created Zotero item could not be resolved.")
  return itemRef
}

async function resolveMappedItem(zotero: ZoteroLike, ref: ZoteroItemRef) {
  const getByLibraryAndKey = zotero.Items?.getByLibraryAndKey
  if (!getByLibraryAndKey) return null

  const libraryCandidates = [ref.libraryID, ref.libraryKey].filter(
    (value): value is string | number => typeof value === "string" || typeof value === "number",
  )
  for (const libraryID of libraryCandidates) {
    try {
      const item = await getByLibraryAndKey.call(zotero.Items, libraryID, ref.itemKey)
      if (snapshotItem(item)) return item
    } catch {
      // Try the next library identifier shape; Zotero versions differ here.
    }
  }
  return null
}

async function listKnownZoteroItems(zotero: ZoteroLike) {
  const getAll = zotero.Items?.getAll
  if (!getAll) return []

  const attempts: Array<[string | number] | []> =
    zotero.Libraries?.userLibraryID !== undefined ? [[zotero.Libraries.userLibraryID], []] : [[]]

  for (const args of attempts) {
    try {
      const items = await getAll.call(zotero.Items, ...args)
      if (Array.isArray(items)) return items
    } catch {
      // Fall through to the next supported Zotero item listing shape.
    }
  }
  return []
}

async function listKnownZoteroCollections(zotero: ZoteroLike) {
  const getByLibrary = zotero.Collections?.getByLibrary
  if (!getByLibrary) return []

  const attempts: Array<[string | number] | []> =
    zotero.Libraries?.userLibraryID !== undefined ? [[zotero.Libraries.userLibraryID], []] : [[]]

  for (const args of attempts) {
    try {
      const collections = await getByLibrary.call(zotero.Collections, ...args)
      if (Array.isArray(collections)) return collections
    } catch {
      // Fall through to the next supported Zotero collection listing shape.
    }
  }
  return []
}

async function resolveCollection(zotero: ZoteroLike, ref: ZoteroCollectionRef) {
  if (ref.collectionID !== null && zotero.Collections?.get) {
    try {
      const collection = await zotero.Collections.get.call(zotero.Collections, ref.collectionID)
      if (collectionRefFromRawCollection(collection)) return collection
    } catch {
      // Fall back to name-based lookup below.
    }
  }

  const collections = await listKnownZoteroCollections(zotero)
  return collections.find((collection) => collectionRefFromRawCollection(collection)?.name === ref.name) ?? null
}

async function createZoteroCollection(zotero: ZoteroLike, name: string): Promise<ZoteroCollectionRef | null> {
  if (!zotero.Collection) return null
  assertZoteroName('collection.name', name)
  const collection = new zotero.Collection()
  if (zotero.Libraries?.userLibraryID !== undefined) {
    collection.libraryID = zotero.Libraries.userLibraryID
  }
  collection.name = name
  await collection.saveTx()
  return collectionRefFromRawCollection(collection)
}

function favoriteCollectionName(folderName: string) {
  return `Jadense - ${folderName}`
}

async function ensureFavoriteFolderCollection(
  zotero: ZoteroLike,
  state: SyncMappingState,
  input: { folderId: string; folderName: string },
) {
  const mapped = state.folders[input.folderId]
  if (mapped) {
    const existing = await resolveCollection(zotero, mapped.zoteroCollection)
    if (existing) return mapped.zoteroCollection
  }

  const collectionName = favoriteCollectionName(input.folderName)
  const collections = await listKnownZoteroCollections(zotero)
  const existingRef = collections
    .map((collection) => collectionRefFromRawCollection(collection))
    .find((collection): collection is ZoteroCollectionRef => Boolean(collection && collection.name === collectionName))
  const zoteroCollection = existingRef ?? await createZoteroCollection(zotero, collectionName)
  if (!zoteroCollection) return null

  state.folders[input.folderId] = {
    folderId: input.folderId,
    folderName: input.folderName,
    zoteroCollection,
    updatedAt: new Date().toISOString(),
  }
  return zoteroCollection
}

async function addItemToCollection(
  zotero: ZoteroLike,
  collectionRef: ZoteroCollectionRef | null,
  itemRef: ZoteroItemRef | null,
) {
  if (!collectionRef || !itemRef) return false
  const collection = await resolveCollection(zotero, collectionRef)
  if (!collection || typeof collection !== "object") return false

  const record = collection as {
    addItem?: (itemID: string | number) => unknown | Promise<unknown>
    addItems?: (itemIDs: Array<string | number>) => unknown | Promise<unknown>
  }
  const itemID = itemRef.itemID ?? itemRef.itemKey
  if (typeof record.addItem === "function") {
    await record.addItem.call(collection, itemID)
    return true
  }
  if (typeof record.addItems === "function") {
    await record.addItems.call(collection, [itemID])
    return true
  }
  return false
}

function jadenseStableKey(item: JadenseFavoriteExportItem) {
  return item.itemKind === "paper"
    ? `jadense:article:${item.articleId}`
    : `jadense:favorite-item:${item.favoriteItemId}`
}

function favoriteIdentityKeys(item: JadenseFavoriteExportItem, draft: ZoteroItemDraft) {
  const keys = new Set<string>([jadenseStableKey(item)])
  const doiKey = doiIdentityKey(draft.doi)
  if (doiKey) keys.add(doiKey)
  if (item.itemKind === "paper") {
    const sourceKey = sourceIdentityKey(item.paper.external_source, item.paper.external_id)
    if (sourceKey) keys.add(sourceKey)
  }
  return Array.from(keys)
}

function identityKeysFromSnapshot(snapshot: ZoteroItemSnapshot) {
  const keys = new Set<string>()
  const doiKey = doiIdentityKey(snapshot.doi)
  if (doiKey) keys.add(doiKey)

  for (const line of (snapshot.extra ?? "").split(/\r?\n/g)) {
    const articleMatch = /^Jadense article:\s*(.+)$/i.exec(line)
    if (articleMatch?.[1]) keys.add(`jadense:article:${articleMatch[1].trim()}`)

    const favoriteMatch = /^Jadense favorite item:\s*(.+)$/i.exec(line)
    if (favoriteMatch?.[1]) keys.add(`jadense:favorite-item:${favoriteMatch[1].trim()}`)

    const sourceMatch = /^Jadense source:\s*([^/]+)\/(.+)$/i.exec(line)
    const sourceKey = sourceMatch ? sourceIdentityKey(sourceMatch[1], sourceMatch[2]) : null
    if (sourceKey) keys.add(sourceKey)
  }

  return keys
}

async function findStrongIdentityMatch(zotero: ZoteroLike, wantedKeys: string[]) {
  const wanted = new Set(wantedKeys)
  const items = await listKnownZoteroItems(zotero)
  for (const item of items) {
    const snapshot = snapshotItem(item)
    const itemRef = itemRefFromRawItem(item)
    if (!snapshot || !itemRef) continue

    const existingKeys = identityKeysFromSnapshot(snapshot)
    for (const key of existingKeys) {
      if (wanted.has(key)) return itemRef
    }
  }
  return null
}

function saveMapping(
  state: SyncMappingState,
  jadenseKey: string,
  identityKeys: string[],
  zoteroItem: ZoteroItemRef,
) {
  state.items[jadenseKey] = {
    jadenseKey,
    identityKeys,
    zoteroItem,
    updatedAt: new Date().toISOString(),
  }
}

async function resolveFavoriteFolderName(client: JadenseApiClient, folderId: string) {
  try {
    const folders = await client.listFavoriteFolders()
    return folders.folders.find((folder) => folder.id === folderId)?.name?.trim() || folderId
  } catch {
    return folderId
  }
}

function chunkItems<T>(items: T[], size: number) {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected Jadense sync error"
}

async function importMetadataBatches(
  client: JadenseApiClient,
  folderId: string,
  items: JadenseZoteroImportItem[],
): Promise<JadenseZoteroImportResult> {
  const results: JadenseZoteroImportResult["results"] = []
  for (const chunk of chunkItems(items, ZOTERO_IMPORT_BATCH_SIZE)) {
    try {
      const result = await client.importZoteroItems([folderId], chunk)
      results.push(...result.results)
    } catch (error) {
      const message = errorMessage(error)
      results.push(...chunk.map((item) => ({
        clientItemId: item.clientItemId,
        status: "failed" as const,
        error: message,
      })))
    }
  }

  return {
    results,
    importedCount: results.filter((item) => item.status === "imported").length,
    skippedCount: results.filter((item) => item.status === "skipped").length,
    failedCount: results.filter((item) => item.status === "failed").length,
  }
}

function resultByClientItemId(results: JadenseZoteroImportResult["results"]) {
  return new Map(results.map((item) => [item.clientItemId, item]))
}

async function uploadPdfForEntry(input: {
  client: JadenseApiClient
  folderId: string
  zotero: ZoteroLike
  entry: CollectionItemEntry
  importItem: JadenseZoteroImportItem
  includePdf: boolean
  signal?: AbortSignal
}): Promise<ZoteroUploadPdfStatus> {
  if (!input.includePdf) return { status: "not_requested" as const, reason: "未请求上传 PDF。" }

  const attempts = new PdfUploadAttempts(input.zotero)
  await attempts.ready
  const connection = readConnection(input.zotero)
  const identity = readAccountCredential(input.zotero, connection.baseUrl)?.identity
  const scopeKey = pdfUploadScope(uploadOwner(connection, identity), input.importItem.clientItemId, input.folderId)
  if (!attempts.lock(scopeKey)) return { status: "failed", error: uiText("该条目正在另一个窗口上传，请等待当前请求完成。", "This item is uploading in another window. Wait for the current request.") }
  try {
    const previous = attempts.get(scopeKey)
    const attachment = await findFirstPdfAttachment(input.zotero, input.entry.item)
    if (!attachment && !previous?.assetFileId) return { status: "skipped", reason: "未找到可读取的 PDF 附件。" }
    const filename = attachment?.filename ?? previous!.filename
    const sha256 = attachment ? await uploadFileSha256(attachment.file,input.zotero.getMainWindow?.() ?? globalThis).catch(() => undefined) : previous?.sha256
    const size = attachment?.file.size ?? previous?.size
    const attachmentIdentity = attachment?.identity ?? previous?.attachmentIdentity
    const inputFingerprint = pdfUploadInputFingerprint({ filename,sha256,size,attachmentIdentity,folderIds:[input.folderId],metadata:input.importItem.metadata })
    const attempt = attempts.begin({scopeKey,folderId:input.folderId,inputFingerprint,filename,sha256,size,attachmentIdentity,
      ...(!attachment && previous?.assetFileId ? {assetFileId:previous.assetFileId,retryAssociationOnly:previous.retryAssociationOnly} : {}),
    },()=>uploadRequestId(input.zotero.getMainWindow?.() ?? globalThis))
    await attempts.flush()
    const result = await input.client.importFavoritePdf({
      folderIds: [input.folderId],
      item: input.importItem,
      file: attachment?.file,
      filename,
      sha256,
      requestId: attempt.requestId,
      assetFileId: attempt.assetFileId,
      signal: input.signal,
      onStage: stage => attempts.update(scopeKey,{stage}),
      onSavedFile: (assetFileId,retryAssociationOnly) => attempts.update(scopeKey,{assetFileId,retryAssociationOnly,stage:"association"}),
    })
    const delivered = result.insertedFolderIds.includes(input.folderId) || result.backfilledFolderIds?.includes(input.folderId)
    if (!delivered && !result.skippedFolderIds.includes(input.folderId) && !result.conflicts?.length) {
      throw new Error(uiText("攻玉未返回目标收藏夹的关联回执，重试将继续原请求。", "Jadense did not return the target folder receipt. Retry continues the original request."))
    }
    attempts.finish(scopeKey)
    await attempts.flush()
    if (result.conflicts?.length) return { status: "failed",error: result.conflicts.map(conflict => conflict.message).join(" "),assetFileId:result.assetFileId ?? undefined,retryAssociationOnly:false }
    // 新导入必须明确创建成功；已有条目由独立附加文件操作处理。
    if (!delivered) {
      return { status: "failed", error: "当前收藏夹已有同名或相同文献，已拒绝重复导入。",assetFileId:result.assetFileId ?? undefined,retryAssociationOnly:false }
    }
    return { status: "uploaded", result, ...(!attempts.persistent ? {warning:uiText("上传已完成，本机恢复记录未保存。", "Upload completed; local recovery state was not saved.")} : {}) }
  } catch (error) {
    if (error instanceof JadenseApiError && error.code === "ASSET_FILE_DELETED_BY_USER") {
      attempts.finish(scopeKey)
      return {status:"failed",error:uiText("已保存的 PDF 已被删除，请再次上传原 PDF。", "The saved PDF was deleted. Upload the original PDF again.")}
    }
    const message = errorMessage(error)
    return {
      status: "failed",
      assetFileId: attempts.get(scopeKey)?.assetFileId,
      retryAssociationOnly: attempts.get(scopeKey)?.retryAssociationOnly,
      ...(!attempts.persistent ? {warning:uiText("恢复状态仅保留在当前运行中，请暂勿退出 Zotero。", "Recovery state is retained only in this session. Keep Zotero open.")} : {}),
      error: error instanceof JadenseApiError && error.code === "insufficient_scope"
        ? uiText("请在「连接攻玉」中授权收藏夹写入权限以继续上传 PDF。", "Authorize favorites access in Connect Jadense to upload PDFs.")
        : message,
    }
  } finally { await attempts.flush(); attempts.unlock(scopeKey) }
}

function notifyUploadProgress(onProgress: ((progress: ZoteroUploadProgress) => void) | undefined, progress: ZoteroUploadProgress) {
  if (!onProgress) return
  try { onProgress(progress) } catch { /* 进度展示回调异常不阻断真实上传。 */ }
}

/** 带 PDF 的新条目一次导入；避免先写元数据后把同一次导入误判为收藏冲突。 */
async function importEntriesWithPdf(
  client: ReturnType<typeof assertClient>,
  folderId: string,
  zotero: ZoteroLike,
  entries: CollectionItemEntry[],
  importItems: JadenseZoteroImportItem[],
  includePdf: boolean,
  signal?: AbortSignal,
  onProgress?: (progress: ZoteroUploadProgress) => void,
) {
  const pdfs = new Map<string,ZoteroUploadPdfStatus>()
  const results: JadenseZoteroImportResult["results"] = []
  const metadataOnly: JadenseZoteroImportItem[] = []
  const total = entries.length
  let completed = 0
  if (total > 0) {
    notifyUploadProgress(onProgress, { completed: 0, total, currentTitle: entries[0]?.snapshot.title })
  }
  for (const [index,entry] of entries.entries()) {
    client.checkAccount()
    signal?.throwIfAborted()
    const item = importItems[index]!
    if (includePdf) {
      notifyUploadProgress(onProgress, { completed, total, currentTitle: entry.snapshot.title })
    }
    const pdf = await uploadPdfForEntry({ client,folderId,zotero,entry,importItem: item,includePdf,signal })
    pdfs.set(item.clientItemId,pdf)
    if (pdf.status === "uploaded") results.push({ clientItemId: item.clientItemId,status: "imported",result: pdf.result })
    else if (pdf.status === "failed") results.push({ clientItemId: item.clientItemId,status: "failed",error: pdf.error })
    else metadataOnly.push(item)
    if (pdf.status === "uploaded" || pdf.status === "failed") {
      client.checkAccount()
      // 逐项发布映射；关窗/取消不能丢失先前完成条目的结果。
      const state=readSyncMappings(zotero)
      savePushMapping(state,{folderId,entry,importItem:item,metadataResult:results[results.length-1]!,pdfStatus:pdf})
      try { await saveSyncMappings(zotero,state) } catch { /* 上传已完成，本机投影写入不回滚服务端。 */ }
      completed += 1
      notifyUploadProgress(onProgress, { completed, total, currentTitle: entry.snapshot.title })
    }
  }
  if (metadataOnly.length) {
    for (const chunk of chunkItems(metadataOnly, ZOTERO_IMPORT_BATCH_SIZE)) {
      client.checkAccount()
      signal?.throwIfAborted()
      const batch = await importMetadataBatches(client, folderId, chunk)
      results.push(...batch.results)
      completed += chunk.length
      notifyUploadProgress(onProgress, { completed: Math.min(completed, total), total })
    }
  }
  return { pdfs,metadata: { results,importedCount: results.filter(item => item.status === "imported").length,skippedCount: results.filter(item => item.status === "skipped").length,failedCount: results.filter(item => item.status === "failed").length } }
}

function savePushMapping(
  state: SyncMappingState,
  input: {
    folderId: string
    entry: CollectionItemEntry
    importItem: JadenseZoteroImportItem
    metadataResult: JadenseZoteroImportResult["results"][number]
    pdfStatus: ZoteroUploadPdfStatus
  },
) {
  const zoteroKey = collectionEntryKey(input.entry.itemRef)
  state.pushes[zoteroKey] = {
    zoteroKey,
    clientItemId: input.importItem.clientItemId,
    folderId: input.folderId,
    collectionPaths: input.entry.collectionPaths,
    metadataStatus: input.metadataResult.status,
    pdfStatus: input.pdfStatus.status,
    result: input.metadataResult.result,
    error: input.metadataResult.error ?? ("error" in input.pdfStatus ? input.pdfStatus.error : null),
    updatedAt: new Date().toISOString(),
  }
}

function summarizeCollectionUpload(items: ZoteroCollectionUploadItemResult[]) {
  return {
    importedCount: items.filter((item) => item.metadataStatus === "imported").length,
    skippedCount: items.filter((item) => item.metadataStatus === "skipped").length,
    failedCount: items.filter((item) => item.metadataStatus === "failed").length,
    pdfUploadedCount: items.filter((item) => item.pdf.status === "uploaded").length,
    pdfSkippedCount: items.filter((item) => item.pdf.status === "skipped" || item.pdf.status === "not_requested").length,
    pdfFailedCount: items.filter((item) => item.pdf.status === "failed").length,
    pdfSavedCount: items.filter(item => item.pdf.status === "uploaded" || (item.pdf.status === "failed" && item.pdf.assetFileId)).length,
    pdfAssociationPendingCount: items.filter(item => item.pdf.status === "failed" && item.pdf.assetFileId && item.pdf.retryAssociationOnly).length,
  }
}

export function readConnection(zotero: ZoteroLike): JadenseConnection {
  const storedBaseUrl = prefString(zotero, PREF_BASE_URL)
  const baseUrl = storedBaseUrl ? migrateBaseUrl(storedBaseUrl) : DEFAULT_BASE_URL
  const prefs = settingsPrefs(zotero)
  if (storedBaseUrl && baseUrl !== storedBaseUrl && !prefs?.managed(PREF_BASE_URL)) prefs?.set(PREF_BASE_URL, baseUrl)
  return {
    baseUrl,
    token: readAccountCredential(zotero, baseUrl)?.token ?? '',
    defaultFolderId: prefString(zotero, PREF_DEFAULT_FOLDER_ID),
  }
}

export function initializeAccountConnection(zotero: ZoteroLike) {
  const initialize = () => initializeFeatureModelSelections(zotero, true)
  try {
    const pending = settingsPrefs(zotero)?.update(AI_INITIAL_MODEL_PREF_KEY, value => value || JSON.stringify({ route: 'jadense' }))
    if (pending) return pending.then(initialize).then(() => undefined, () => undefined)
    const migrated = initialize()
    if (migrated instanceof Promise) return migrated.then(() => undefined, () => undefined)
  } catch { /* 可选模型初始化失败不改变账号连接。 */ }
}

export function saveDefaultFolderId(zotero: ZoteroLike, folderId: string) {
  if (folderId.trim()) {
    return setAccountPreference(zotero, PREF_DEFAULT_FOLDER_ID, folderId.trim())
  }
  return settingsPrefs(zotero)?.clear(PREF_DEFAULT_FOLDER_ID)
}

export function clearConnection(zotero: ZoteroLike) {
  const cleared = settingsPrefs(zotero)?.setMany([PREF_TOKEN, PREF_BASE_URL, ...ACCOUNT_DATA_KEYS].map(key => ({ key, value: undefined })))
  if (cleared) return cleared.then(() => { new PdfUploadAttempts(zotero).clear() })
  new PdfUploadAttempts(zotero).clear()
}

/** 默认目录、映射和待上传身份只属于上一账号。 */
export function clearAccountData(zotero: ZoteroLike, onlyStale = false) {
  const keys = ACCOUNT_DATA_KEYS.filter(key => !onlyStale || preferenceValue(zotero, key) === undefined)
  const cleared = settingsPrefs(zotero)?.setMany(keys.map(key => ({ key, value: undefined })))
  if (cleared) return cleared.then(() => { new PdfUploadAttempts(zotero).clear() })
  new PdfUploadAttempts(zotero).clear()
}

function uploadOwner(connection: Pick<JadenseConnection, 'baseUrl' | 'token'>, identity?: AccountIdentity) {
  return identity ? { baseUrl: connection.baseUrl, token: JSON.stringify([identity.site, identity.sub]) } : connection
}

/** 已确认同账号时，把历史 PDF 请求的幂等标识迁到稳定身份。 */
export function rekeyAccountUploadAttempts(zotero: ZoteroLike, old: JadenseConnection, next: AccountIdentity, previousIdentity?: AccountIdentity) {
  const attempts = new PdfUploadAttempts(zotero)
  const previousOwner = uploadOwner(old, previousIdentity)
  const nextOwner = uploadOwner(old, next)
  for (const push of Object.values(readSyncMappings(zotero).pushes)) {
    if (!push?.clientItemId || !push.folderId) continue
    attempts.rekey(pdfUploadScope(previousOwner, push.clientItemId, push.folderId), pdfUploadScope(nextOwner, push.clientItemId, push.folderId))
  }
}

export function readCollectionUploadIncludePdfDefault(zotero: ZoteroLike) {
  return prefBoolean(zotero, PREF_COLLECTION_UPLOAD_INCLUDE_PDF)
}

export function saveCollectionUploadIncludePdfDefault(zotero: ZoteroLike, includePdf: boolean) {
  return setAccountPreference(zotero, PREF_COLLECTION_UPLOAD_INCLUDE_PDF, includePdf)
}

export async function listFavoriteFoldersForConnection(
  input: Pick<JadenseConnection, "baseUrl" | "token">,
  fetchImpl?: typeof fetch,
  signal?: AbortSignal,
) {
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  const token = input.token.trim()
  if (!baseUrl) throw new Error(uiText("请填写攻玉 Webapp 地址。", "Enter the Jadense web app URL."))
  if (!token) throw new Error(uiText("请先连接攻玉账号再加载收藏夹。", "Connect your Jadense account before loading folders."))
  return new JadenseApiClient({ baseUrl, token, fetchImpl }).listFavoriteFolders(signal)
}

export function favoriteFolderOptionLabel(folder: Pick<FavoriteFolderOption, "name" | "isDefault" | "itemCount">) {
  const suffix = folder.isDefault ? "default" : `${folder.itemCount} items`
  return `${folder.name} (${suffix})`
}

export function resolveSelectedFavoriteFolderId(input: {
  folders: FavoriteFolderOption[]
  requestedFolderId: string
  defaultFolderId: string | null
}) {
  const requestedFolderId = input.requestedFolderId.trim()
  if (input.folders.some((folder) => folder.id === requestedFolderId)) {
    return requestedFolderId
  }
  if (input.defaultFolderId && input.folders.some((folder) => folder.id === input.defaultFolderId)) {
    return input.defaultFolderId
  }
  return input.folders[0]?.id ?? ""
}

function sanitizeFavoriteFolderOption(folder: unknown): FavoriteFolderOption | null {
  if (!folder || typeof folder !== "object") return null
  const record = folder as Record<string, unknown>
  if (typeof record.id !== "string" || typeof record.name !== "string") return null
  const parentId = typeof record.parentId === "string" ? record.parentId : record.parentId === null ? null : undefined
  const path = Array.isArray(record.path)
    ? record.path.filter((segment): segment is string => typeof segment === "string" && segment.trim().length > 0).map(segment => segment.trim())
    : undefined
  const depth = typeof record.depth === "number" && Number.isFinite(record.depth) ? record.depth : undefined
  const childCount = typeof record.childCount === "number" && Number.isFinite(record.childCount) ? record.childCount : undefined
  return {
    id: record.id,
    name: record.name,
    isDefault: record.isDefault === true,
    itemCount: typeof record.itemCount === "number" && Number.isFinite(record.itemCount) ? record.itemCount : 0,
    ...(parentId !== undefined ? { parentId } : {}),
    ...(path && path.length > 0 ? { path } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(childCount !== undefined ? { childCount } : {}),
  }
}

export function readFavoriteFoldersCache(zotero: ZoteroLike): FavoriteFoldersCache | null {
  try {
    const rawValue = prefString(zotero, PREF_FAVORITE_FOLDERS_CACHE)
    if (!rawValue) return null
    const parsed = JSON.parse(rawValue) as Partial<FavoriteFoldersCache>
    if (!Array.isArray(parsed.folders)) return null
    const folders = parsed.folders.flatMap((folder) => {
      const sanitized = sanitizeFavoriteFolderOption(folder)
      return sanitized ? [sanitized] : []
    })
    return {
      fetchedAt: typeof parsed.fetchedAt === "string" ? parsed.fetchedAt : "",
      defaultFolderId: typeof parsed.defaultFolderId === "string" ? parsed.defaultFolderId : null,
      folders,
    }
  } catch {
    return null
  }
}

function writeFavoriteFoldersCache(zotero: ZoteroLike, cache: FavoriteFoldersCache) {
  return setAccountPreference(zotero, PREF_FAVORITE_FOLDERS_CACHE, JSON.stringify(cache))
}

function toFavoriteFolderOption(folder: JadenseFavoriteFolder): FavoriteFolderOption {
  return sanitizeFavoriteFolderOption(folder) ?? {
    id: folder.id,
    name: folder.name,
    isDefault: folder.isDefault === true,
    itemCount: typeof folder.itemCount === "number" ? folder.itemCount : 0,
  }
}

/** 统计本机已保存待续传关联的 PDF 数量；传 folderId 时仅汇总指向该收藏夹的待关联项。 */
export function countPendingPdfUploadAttempts(zotero: ZoteroLike, folderId?: string): number {
  const attempts = new PdfUploadAttempts(zotero).list().filter(attempt => attempt.retryAssociationOnly === true && Boolean(attempt.assetFileId))
  if (!attempts.length) return 0
  const targetFolderId = folderId?.trim() ?? ""
  if (!targetFolderId) return attempts.length
  const connection = readConnection(zotero)
  const identity = readAccountCredential(zotero, connection.baseUrl)?.identity
  const owner = uploadOwner(connection, identity)
  const legacyFolderScopes = new Set<string>()
  for (const push of Object.values(readSyncMappings(zotero).pushes)) {
    if (push?.folderId === targetFolderId && push.clientItemId) {
      legacyFolderScopes.add(pdfUploadScope(owner, push.clientItemId, targetFolderId))
    }
  }
  return attempts.filter(attempt =>
    attempt.folderId === targetFolderId || (!attempt.folderId && legacyFolderScopes.has(attempt.scopeKey)),
  ).length
}

// 同一时刻只放行一个收藏夹请求:面板/Manager/启动预热共享结果,避免并发重复打 API。
type FavoriteFoldersRefreshEntry = { baseUrl: string; token: string; request: Promise<FavoriteFoldersRefreshResult> }
const favoriteFoldersRefreshes = new WeakMap<ZoteroLike, FavoriteFoldersRefreshEntry>()

function getFavoriteFoldersRefresh(zotero: ZoteroLike) {
  return zotero.__jadenseFavoriteFoldersRefresh ?? favoriteFoldersRefreshes.get(zotero)
}

function setFavoriteFoldersRefresh(zotero: ZoteroLike, entry: FavoriteFoldersRefreshEntry | undefined) {
  if (entry) favoriteFoldersRefreshes.set(zotero, entry)
  else favoriteFoldersRefreshes.delete(zotero)
  try {
    if (entry) zotero.__jadenseFavoriteFoldersRefresh = entry
    else delete zotero.__jadenseFavoriteFoldersRefresh
  } catch { /* 测试用冻结宿主对象回退到模块级 WeakMap。 */ }
}

export function refreshFavoriteFoldersCache(
  zotero: ZoteroLike,
  fetchImpl?: typeof fetch,
): Promise<FavoriteFoldersRefreshResult> {
  return zotero.__jadenseFavoriteFoldersRuntime?.refresh(fetchImpl) ?? refreshFavoriteFoldersCacheOwned(zotero, fetchImpl)
}

function createFavoriteFoldersRuntime(host: ZoteroLike) {
  const shutdown = new AbortController()
  return {
    refresh(fetchImpl?: typeof fetch) {
      const window = host.getMainWindow?.()
      return refreshFavoriteFoldersCacheOwned(host, fetchImpl ?? window?.fetch?.bind(window), shutdown.signal)
    },
    async stop() {
      shutdown.abort()
      await getFavoriteFoldersRefresh(host)?.request
    },
  }
}

export function startFavoriteFoldersRuntime(host: ZoteroLike) {
  setFavoriteFoldersRefresh(host, undefined)
  host.__jadenseFavoriteFoldersRuntime = createFavoriteFoldersRuntime(host)
}

export async function stopFavoriteFoldersRuntime(host: ZoteroLike) {
  const runtime = host.__jadenseFavoriteFoldersRuntime
  try { await runtime?.stop() }
  finally { if (host.__jadenseFavoriteFoldersRuntime === runtime) delete host.__jadenseFavoriteFoldersRuntime }
}

function refreshFavoriteFoldersCacheOwned(zotero: ZoteroLike, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<FavoriteFoldersRefreshResult> {
  const connection = readConnection(zotero)
  const previous = getFavoriteFoldersRefresh(zotero)
  if (previous && previous.baseUrl === connection.baseUrl && previous.token === connection.token) return previous.request
  if (!connection.token) {
    return Promise.resolve({
      ok: false,
      reason: "no-token",
      folders: [],
      selectedFolderId: connection.defaultFolderId,
      fetchedAt: readFavoriteFoldersCache(zotero)?.fetchedAt ?? "",
      message: uiText("请先连接攻玉账号再加载收藏夹。", "Connect your Jadense account before loading folders."),
    })
  }

  const request = Promise.resolve().then(async (): Promise<FavoriteFoldersRefreshResult> => {
    try {
      const result = await listFavoriteFoldersForConnection({
        baseUrl: connection.baseUrl,
        token: connection.token,
      }, fetchImpl, signal)
      const current = readConnection(zotero)
      if (signal?.aborted || getFavoriteFoldersRefresh(zotero)?.request !== request
        || current.token !== connection.token || current.baseUrl !== connection.baseUrl) throw new Error(uiText('账号连接已更改。', 'The connected account changed.'))
      const folders = result.folders.map(toFavoriteFolderOption)
      const selectedFolderId = resolveSelectedFavoriteFolderId({
        folders,
        requestedFolderId: current.defaultFolderId,
        defaultFolderId: result.defaultFolderId,
      })
      const fetchedAt = new Date().toISOString()
      await writeFavoriteFoldersCache(zotero, { fetchedAt, defaultFolderId: result.defaultFolderId, folders })
      // 服务端默认收藏夹/列表第一个会在用户从未选择时自动落盘,保证上传流程始终有可用 folderId。
      const latest = readConnection(zotero)
      if (!signal?.aborted && getFavoriteFoldersRefresh(zotero)?.request === request && latest.baseUrl === current.baseUrl
        && latest.token === current.token && latest.defaultFolderId === current.defaultFolderId && selectedFolderId && selectedFolderId !== latest.defaultFolderId) {
        await setAccountPreference(zotero, PREF_DEFAULT_FOLDER_ID, selectedFolderId)
      }
      return {
        ok: true,
        reason: "ok",
        folders,
        selectedFolderId,
        fetchedAt,
        message: uiText(`已加载 ${folders.length} 个收藏夹。`, `Loaded ${folders.length} favorite folders.`),
      }
    } catch (error) {
      const cached = readFavoriteFoldersCache(zotero)
      return {
        ok: false,
        reason: "request-failed",
        ...(error instanceof JadenseApiError ? { httpStatus: error.status } : {}),
        folders: cached?.folders ?? [],
        selectedFolderId: connection.defaultFolderId,
        fetchedAt: cached?.fetchedAt ?? "",
        message: error instanceof Error ? error.message : uiText("收藏夹加载失败。", "Could not load favorite folders."),
      }
    }
  }).finally(() => {
    if (getFavoriteFoldersRefresh(zotero)?.request === request) setFavoriteFoldersRefresh(zotero, undefined)
  })
  setFavoriteFoldersRefresh(zotero, { baseUrl: connection.baseUrl, token: connection.token, request })
  return request
}

export async function pushSelectedItemsToJadense(
  zotero: ZoteroLike,
  options: { includePdf?: boolean; signal?: AbortSignal; selectedItems?: unknown[]; folderId?: string; onProgress?: (progress: ZoteroUploadProgress) => void } = {},
) {
  const client = assertClient(zotero)
  const folderId = options.folderId?.trim() || prefString(zotero, PREF_DEFAULT_FOLDER_ID)
  if (!folderId) throw new Error(uiText("未设置默认攻玉收藏夹。", "No default Jadense folder is selected."))

  const entries = selectedEntries(options.selectedItems ?? zotero.getActiveZoteroPane?.()?.getSelectedItems?.() ?? [])
  const items = entries.map((entry) => zoteroItemToJadenseImportItem(entry.snapshot))
  if (items.length === 0) throw new Error(uiText("未选中可上传的 Zotero 条目。", "No uploadable Zotero items are selected."))

  const startedAt = Date.now()
  let imported: Awaited<ReturnType<typeof importEntriesWithPdf>>
  try {
    imported = await importEntriesWithPdf(client, folderId, zotero, entries, items, Boolean(options.includePdf), options.signal, options.onProgress)
    client.checkAccount()
  } catch (error) {
    const elapsedMs = Date.now() - startedAt
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      recordTelemetryFeature(zotero, { feature: 'literature_sync', outcome: 'cancelled', mode: 'ai_jadense', elapsedMs })
    } else {
      recordTelemetryFeature(zotero, { feature: 'literature_sync', outcome: 'error', mode: 'ai_jadense', elapsedMs })
      recordTelemetryError(zotero, { feature: 'literature_sync', stage: 'upload_items', error, elapsedMs })
    }
    throw error
  }
  const result = imported.metadata
  const resultsById = resultByClientItemId(result.results)
  const mappingState = readSyncMappings(zotero)
  const itemResults: ZoteroCollectionUploadItemResult[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    const importItem = items[index]!
    const metadataResult = resultsById.get(importItem.clientItemId) ?? {
      clientItemId: importItem.clientItemId,
      status: "failed" as const,
      error: "攻玉未返回该条目的导入结果。",
    }
    const pdf = imported.pdfs.get(importItem.clientItemId)!
    savePushMapping(mappingState, {
      folderId,
      entry,
      importItem,
      metadataResult,
      pdfStatus: pdf,
    })
    itemResults.push({
      clientItemId: importItem.clientItemId,
      title: entry.snapshot.title,
      itemKey: entry.snapshot.itemKey,
      collectionPaths: [],
      metadataStatus: metadataResult.status,
      metadataError: metadataResult.error,
      pdf,
    })
  }
  await saveSyncMappings(zotero, mappingState)
  const summary = summarizeCollectionUpload(itemResults)
  recordTelemetryFeature(zotero, {
    feature: 'literature_sync',
    outcome: summary.failedCount > 0 || summary.pdfFailedCount > 0 ? 'partial' : 'success',
    mode: 'ai_jadense',
    elapsedMs: Date.now() - startedAt,
  })
  return {
    ...result,
    ...summary,
    items: itemResults,
  }
}

export async function previewSelectedCollectionUpload(
  zotero: ZoteroLike,
  options: { selectedCollections?: unknown[] } = {},
): Promise<ZoteroCollectionUploadPreview> {
  const collected = await collectSelectedCollectionItems(zotero, options.selectedCollections)
  const items = await Promise.all(collected.entries.map(async (entry): Promise<ZoteroCollectionUploadPreviewItem> => ({
    title: entry.snapshot.title,
    collectionPath: entry.collectionPaths[0] ?? collected.collectionName,
    hasPdf: await hasPdfAttachmentMetadata(zotero, entry.item),
  })))
  return {
    collectionName: collected.collectionName,
    totalCount: collected.entries.length,
    skippedCount: collected.skipped.length,
    pdfCount: items.filter(item => item.hasPdf).length,
    subcollectionCount: collected.subcollectionCount,
    items,
  }
}

export async function pushSelectedCollectionToJadense(
  zotero: ZoteroLike,
  options: { includePdf?: boolean; signal?: AbortSignal; selectedCollections?: unknown[]; folderId?: string; onProgress?: (progress: ZoteroUploadProgress) => void } = {},
) {
  const client = assertClient(zotero)
  const folderId = options.folderId?.trim() || prefString(zotero, PREF_DEFAULT_FOLDER_ID)
  if (!folderId) throw new Error(uiText("未设置默认攻玉收藏夹。", "No default Jadense folder is selected."))

  const collected = await collectSelectedCollectionItems(zotero, options.selectedCollections)
  const localSkippedItems: ZoteroCollectionUploadItemResult[] = collected.skipped.map((item) => ({
    clientItemId: item.clientItemId ?? `zotero:missing-key/${item.collectionPaths.join("/")}`,
    title: item.title,
    itemKey: item.itemKey,
    collectionPaths: item.collectionPaths,
    metadataStatus: "skipped",
    metadataError: item.reason,
    pdf: { status: "skipped", reason: item.reason },
  }))

  if (collected.entries.length === 0) {
    return {
      collectionName: collected.collectionName,
      totalCount: 0,
      importedCount: 0,
      skippedCount: localSkippedItems.length,
      failedCount: 0,
      pdfUploadedCount: 0,
      pdfSkippedCount: localSkippedItems.length,
      pdfFailedCount: 0,
      pdfSavedCount: 0,
      pdfAssociationPendingCount: 0,
      items: localSkippedItems,
    }
  }

  const importItems = collected.entries.map((entry) => zoteroItemToJadenseImportItem(entry.snapshot))
  const startedAt = Date.now()
  let imported: Awaited<ReturnType<typeof importEntriesWithPdf>>
  try {
    imported = await importEntriesWithPdf(client, folderId, zotero, collected.entries, importItems, Boolean(options.includePdf), options.signal, options.onProgress)
    client.checkAccount()
  } catch (error) {
    const elapsedMs = Date.now() - startedAt
    if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      recordTelemetryFeature(zotero, { feature: 'literature_sync', outcome: 'cancelled', mode: 'ai_jadense', elapsedMs })
    } else {
      recordTelemetryFeature(zotero, { feature: 'literature_sync', outcome: 'error', mode: 'ai_jadense', elapsedMs })
      recordTelemetryError(zotero, { feature: 'literature_sync', stage: 'upload_collection', error, elapsedMs })
    }
    throw error
  }
  const metadataResult = imported.metadata
  const resultsById = resultByClientItemId(metadataResult.results)
  const mappingState = readSyncMappings(zotero)
  const items: ZoteroCollectionUploadItemResult[] = []

  for (let index = 0; index < collected.entries.length; index += 1) {
    const entry = collected.entries[index]!
    const importItem = importItems[index]!
    const result = resultsById.get(importItem.clientItemId) ?? {
      clientItemId: importItem.clientItemId,
      status: "failed" as const,
      error: "攻玉未返回该条目的导入结果。",
    }
    const pdf = imported.pdfs.get(importItem.clientItemId)!

    savePushMapping(mappingState, {
      folderId,
      entry,
      importItem,
      metadataResult: result,
      pdfStatus: pdf,
    })
    items.push({
      clientItemId: importItem.clientItemId,
      title: entry.snapshot.title,
      itemKey: entry.snapshot.itemKey,
      collectionPaths: entry.collectionPaths,
      metadataStatus: result.status,
      metadataError: result.error,
      pdf,
    })
  }

  await saveSyncMappings(zotero, mappingState)
  const allItems = [...localSkippedItems, ...items]
  const summary = summarizeCollectionUpload(allItems)
  recordTelemetryFeature(zotero, {
    feature: 'literature_sync',
    outcome: summary.failedCount > 0 || summary.pdfFailedCount > 0 ? 'partial' : 'success',
    mode: 'ai_jadense',
    elapsedMs: Date.now() - startedAt,
  })
  return {
    collectionName: collected.collectionName,
    totalCount: collected.entries.length,
    ...summary,
    items: allItems,
  }
}

export async function pullFavoriteFolderToZotero(zotero: ZoteroLike) {
  const client = assertClient(zotero)
  const folderId = prefString(zotero, PREF_DEFAULT_FOLDER_ID)
  if (!folderId) throw new Error(uiText("未设置默认攻玉收藏夹。", "No default Jadense folder is selected."))

  const payload = await client.listFavoriteItems(folderId)
  client.checkAccount()
  const mappingState = readSyncMappings(zotero)
  const folderName = await resolveFavoriteFolderName(client, folderId)
  client.checkAccount()
  const previousFolderMapping = JSON.stringify(mappingState.folders[folderId] ?? null)
  const collectionRef = await ensureFavoriteFolderCollection(zotero, mappingState, {
    folderId,
    folderName,
  })
  let importedCount = 0
  let skippedCount = 0
  let mappingChanged = previousFolderMapping !== JSON.stringify(mappingState.folders[folderId] ?? null)

  for (const item of payload.items) {
    client.checkAccount()
    const favoriteItem = item as JadenseFavoriteExportItem
    const draft = jadenseFavoriteToZoteroDraft(favoriteItem)
    const jadenseKey = jadenseStableKey(favoriteItem)
    const identityKeys = favoriteIdentityKeys(favoriteItem, draft)
    const mappedItem = mappingState.items[jadenseKey]
      ? await resolveMappedItem(zotero, mappingState.items[jadenseKey]!.zoteroItem)
      : null

    if (mappedItem) {
      await addItemToCollection(
        zotero,
        collectionRef,
        itemRefFromRawItem(mappedItem) ?? mappingState.items[jadenseKey]!.zoteroItem,
      )
      skippedCount += 1
      continue
    }

    const existingMatch = await findStrongIdentityMatch(zotero, identityKeys)
    if (existingMatch) {
      await addItemToCollection(zotero, collectionRef, existingMatch)
      saveMapping(mappingState, jadenseKey, identityKeys, existingMatch)
      mappingChanged = true
      skippedCount += 1
      continue
    }

    const createdItem = await createZoteroItem(zotero, draft)
    await addItemToCollection(zotero, collectionRef, createdItem)
    saveMapping(mappingState, jadenseKey, identityKeys, createdItem)
    mappingChanged = true
    importedCount += 1
  }

  client.checkAccount()
  if (mappingChanged) await saveSyncMappings(zotero, mappingState)
  return {
    importedCount,
    skippedCount,
    unchangedCount: skippedCount,
    totalCount: payload.items.length,
    collectionName: collectionRef?.name ?? null,
  }
}
