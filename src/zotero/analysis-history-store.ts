/**
 * Zotero profile 独立文献解析历史文件存储层。
 * 目录结构：<profileDir>/jadense-analysis-history/
 * - index.json：轻量元数据与总结索引（最多 200 条），供工作台列表与阅读器侧栏同步秒开；
 * - records/<fileKey>.json：单篇完整解析笔记（最高 96,000 字符），按需异步加载并由有界 LRU 缓存复用。
 * 启动与偏好变更时自动将旧版 Zotero.Prefs 中的记录原子迁移至独立目录并清理大体积偏好值；
 * 纯单测等无 IOUtils 环境无缝回退至 UTF-8 字节受限的 Prefs 存储。
 */
import {
  PAPER_ANALYSIS_HISTORY_PREF_KEY,
  MAX_ANALYSIS_NOTES_LENGTH,
  MAX_PAPER_ANALYSIS_RECORDS,
  appendPaperAnalysisRecord,
  fitPaperAnalysisHistory,
  dedupeAndSortPaperAnalysisRecords,
  normalizePaperAnalysisRecord,
  projectPaperAnalysisIndexRecord,
  readPaperAnalysisHistory,
  readRawPaperAnalysisPreferenceRecords,
  type PaperAnalysisHistoryPreferenceStore,
  type PaperAnalysisIndexRecord,
  type PaperAnalysisRecord,
} from '@/chat/paper-analysis-history'
import { requestHash } from '@/chat/request-hash'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

export type AnalysisHistoryIO = {
  makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
  writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown>
  readUTF8(path: string): Promise<string>
  getChildren?(path: string): Promise<string[]>
  remove?(path: string): Promise<unknown>
}

export type AnalysisHistoryPaths = {
  profileDir: string
  join(...parts: string[]): string
  filename?(path: string): string
}

type StoredIndexFile = {
  version: 1
  records: unknown[]
}

type StoredNoteFile = {
  version: 1
  id: string
  notes: string
}

const HISTORY_DIRECTORY = 'jadense-analysis-history'
const RECORDS_SUBDIRECTORY = 'records'
const MAX_NOTES_LRU = 16

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function normalizeNotesText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length <= MAX_ANALYSIS_NOTES_LENGTH) return trimmed
  return `${trimmed.slice(0, MAX_ANALYSIS_NOTES_LENGTH - 20)}\n…（笔记过长，后续已截断）`
}

function normalizeIndexEntry(value: unknown): PaperAnalysisIndexRecord | null {
  const row = asObject(value)
  if (!row) return null
  const normalized = normalizePaperAnalysisRecord({ ...row, notes: undefined })
  if (!normalized) return null
  return projectPaperAnalysisIndexRecord(normalized, row.hasNotes === true || (typeof row.notes === 'string' && Boolean(row.notes.trim())))
}

/** 将任意合法记录 ID 映射为无路径穿越风险的稳定文件名：<安全前缀>-<SHA256前24位>。 */
export async function analysisRecordFileKey(id: string): Promise<string> {
  const safePrefix = id.replace(/[^a-zA-Z0-9_-]/gu, '_').replace(/^_+|_+$/gu, '').slice(0, 32)
  const digest = (await requestHash(id)).slice(0, 24)
  const key = safePrefix ? `${safePrefix}-${digest}` : `record-${digest}`
  if (!/^[a-zA-Z0-9_-]{1,64}$/u.test(key)) throw new Error('Invalid analysis history file key')
  return key
}

function resolvePlatform(host?: ZoteroLike): { io?: AnalysisHistoryIO; paths?: AnalysisHistoryPaths } {
  const globalScope = globalThis as unknown as { IOUtils?: AnalysisHistoryIO; PathUtils?: AnalysisHistoryPaths }
  const winScope = host?.getMainWindow?.() as unknown as { IOUtils?: AnalysisHistoryIO; PathUtils?: AnalysisHistoryPaths } | undefined
  return {
    io: globalScope.IOUtils ?? winScope?.IOUtils,
    paths: globalScope.PathUtils ?? winScope?.PathUtils,
  }
}

export class AnalysisHistoryStore {
  private indexRecords: PaperAnalysisIndexRecord[] = []
  private notesCache = new Map<string, string>()
  private missingNotes = new Set<string>()
  private pendingHydrations = new Map<string, Promise<string | undefined>>()
  private listeners = new Set<() => void>()
  private writeQueue: Promise<void> = Promise.resolve()
  private observerID: unknown
  private clearingPrefs = false
  private disposed = false
  private io?: AnalysisHistoryIO
  private paths?: AnalysisHistoryPaths
  readonly ready: Promise<void>

  constructor(
    private host: ZoteroLike = {},
    options: { io?: AnalysisHistoryIO; paths?: AnalysisHistoryPaths } = {},
  ) {
    const resolved = resolvePlatform(host)
    this.io = options.io ?? resolved.io
    this.paths = options.paths ?? resolved.paths

    this.ready = this.hasFileStorage() ? this.initialize() : Promise.resolve()
    try {
      this.observerID = host.Prefs?.registerObserver?.(PAPER_ANALYSIS_HISTORY_PREF_KEY, () => {
        if (this.disposed || this.clearingPrefs) return
        if (!this.hasFileStorage()) {
          this.emit()
          return
        }
        void this.migrateFromPreferences().catch(() => {
          this.emit()
        })
      })
    } catch {
      // 旧宿主不支持 observer 时，启动迁移与显式读写仍正常工作。
    }
  }

  hasFileStorage(): boolean {
    return Boolean(this.io && this.paths?.profileDir)
  }

  private rootDir(): string {
    if (!this.paths?.profileDir) throw new Error('Analysis history directory unavailable')
    return this.paths.join(this.paths.profileDir, HISTORY_DIRECTORY)
  }

  private recordsDir(): string {
    return this.paths!.join(this.rootDir(), RECORDS_SUBDIRECTORY)
  }

  private indexPath(): string {
    return this.paths!.join(this.rootDir(), 'index.json')
  }

  private async notePath(id: string): Promise<string> {
    return this.paths!.join(this.recordsDir(), `${await analysisRecordFileKey(id)}.json`)
  }

  private touchNotesCache(id: string, notes: string) {
    this.notesCache.delete(id)
    this.notesCache.set(id, notes)
    while (this.notesCache.size > MAX_NOTES_LRU) {
      const oldest = this.notesCache.keys().next().value
      if (oldest === undefined) break
      this.notesCache.delete(oldest)
    }
  }

  private emit() {
    if (this.disposed) return
    for (const listener of this.listeners) {
      try { listener() } catch { /* 视图刷新异常不得阻断存储。 */ }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.catch(() => undefined).then(operation)
    this.writeQueue = next.then(() => undefined, () => undefined)
    return next
  }

  private async initialize(): Promise<void> {
    if (!this.hasFileStorage()) return
    await this.enqueue(async () => {
      try {
        const raw = await this.io!.readUTF8(this.indexPath())
        const parsed = asObject(JSON.parse(raw)) as StoredIndexFile | null
        if (parsed?.version === 1 && Array.isArray(parsed.records)) {
          this.indexRecords = dedupeAndSortPaperAnalysisRecords(
            parsed.records.map(normalizeIndexEntry).filter((entry): entry is PaperAnalysisIndexRecord => Boolean(entry)),
            MAX_PAPER_ANALYSIS_RECORDS,
          )
        }
      } catch {
        // 首次启动尚无 index.json 或索引损坏时，继续检查旧 Prefs 迁移。
      }
      try {
        await this.migrateFromPreferencesLocked()
      } catch {
        // 磁盘暂不可写时保留旧 Prefs 原样可读，不让 ready 抛错阻断界面挂载。
      }
    })
    this.emit()
  }

  private clearLegacyPreference() {
    if (!this.host.Prefs) return
    this.clearingPrefs = true
    try {
      if (typeof this.host.Prefs.clear === 'function') this.host.Prefs.clear(PAPER_ANALYSIS_HISTORY_PREF_KEY)
      else this.host.Prefs.set?.(PAPER_ANALYSIS_HISTORY_PREF_KEY, '')
    } catch {
      // 偏好清理失败不回滚已确认落盘的独立历史。
    } finally {
      this.clearingPrefs = false
    }
  }

  private async writeNoteFileLocked(id: string, notes: string): Promise<void> {
    const directory = this.recordsDir()
    await this.io!.makeDirectory(this.rootDir(), { ignoreExisting: true })
    await this.io!.makeDirectory(directory, { ignoreExisting: true })
    const path = await this.notePath(id)
    const payload: StoredNoteFile = { version: 1, id, notes }
    await this.io!.writeUTF8(path, JSON.stringify(payload), { tmpPath: `${path}.tmp` })
  }

  private async writeIndexFileLocked(records: PaperAnalysisIndexRecord[]): Promise<void> {
    await this.io!.makeDirectory(this.rootDir(), { ignoreExisting: true })
    const path = this.indexPath()
    await this.io!.writeUTF8(path, JSON.stringify({ version: 1, records }), { tmpPath: `${path}.tmp` })
  }

  private async removeNoteFileBestEffort(id: string): Promise<void> {
    try {
      const path = await this.notePath(id)
      await this.io?.remove?.(path)
    } catch {
      // 淘汰清理是可选维护，不影响索引正确性。
    }
  }

  private async migrateFromPreferencesLocked(): Promise<boolean> {
    const prefs = this.host.Prefs as PaperAnalysisHistoryPreferenceStore | undefined
    if (!prefs || !this.hasFileStorage()) return false
    const raw = prefs.get(PAPER_ANALYSIS_HISTORY_PREF_KEY)
    if (typeof raw !== 'string' || !raw.trim()) return false

    const legacy = readRawPaperAnalysisPreferenceRecords(prefs)
    if (!legacy.length) {
      // 若旧键为空组 `{version:1,records:[]}`，清理残留字符串避免重复解析；非法 JSON 保持不动以免误删未知格式。
      try {
        const parsed = asObject(JSON.parse(raw))
        if (parsed?.version === 1 && Array.isArray(parsed.records) && parsed.records.length === 0) {
          this.clearLegacyPreference()
        }
      } catch { /* 保留无法识别的内容。 */ }
      return false
    }

    for (const record of legacy) {
      if (record.notes) {
        await this.writeNoteFileLocked(record.id, record.notes)
        this.touchNotesCache(record.id, record.notes)
        this.missingNotes.delete(record.id)
      }
    }

    const existingById = new Map(this.indexRecords.map(entry => [entry.id, entry]))
    const incomingEntries = legacy.map(record => {
      const previous = existingById.get(record.id)
      const hasNotes = Boolean(record.notes) || Boolean(previous?.hasNotes)
      return projectPaperAnalysisIndexRecord(record, hasNotes)
    })
    const combined = dedupeAndSortPaperAnalysisRecords([...incomingEntries, ...this.indexRecords], MAX_PAPER_ANALYSIS_RECORDS)
    const retainedIds = new Set(combined.map(entry => entry.id))
    const evicted = [...this.indexRecords, ...incomingEntries].filter(entry => !retainedIds.has(entry.id))

    await this.writeIndexFileLocked(combined)
    this.indexRecords = combined

    // 所有记录文件与 index.json 全部确认写入成功后，才清理旧 Prefs 大字符串。
    this.clearLegacyPreference()

    for (const entry of evicted) {
      this.notesCache.delete(entry.id)
      await this.removeNoteFileBestEffort(entry.id)
    }
    return true
  }

  async migrateFromPreferences(): Promise<boolean> {
    if (!this.hasFileStorage()) return false
    await this.ready
    const migrated = await this.enqueue(() => this.migrateFromPreferencesLocked())
    if (migrated) this.emit()
    return migrated
  }

  /** 同步返回索引记录，自动附加已在 LRU 缓存中的 notes（或保留旧 Prefs 未完成异步迁移前的瞬时可读性）。 */
  records(): PaperAnalysisRecord[] {
    if (!this.hasFileStorage()) {
      const prefs = this.host.Prefs as PaperAnalysisHistoryPreferenceStore | undefined
      return prefs ? readPaperAnalysisHistory(prefs).records : []
    }
    const prefs = this.host.Prefs as PaperAnalysisHistoryPreferenceStore | undefined
    const unmigrated = prefs && typeof prefs.get(PAPER_ANALYSIS_HISTORY_PREF_KEY) === 'string' && String(prefs.get(PAPER_ANALYSIS_HISTORY_PREF_KEY)).trim()
      ? readRawPaperAnalysisPreferenceRecords(prefs)
      : []
    const hydrated = this.indexRecords.map((entry): PaperAnalysisRecord => {
      const cached = this.notesCache.get(entry.id)
      const copy: PaperAnalysisRecord = { ...entry }
      delete copy.hasNotes
      if (cached !== undefined) {
        copy.notes = cached
        return copy
      }
      if (entry.hasNotes && !this.missingNotes.has(entry.id)) {
        copy.hasNotes = true
      }
      return copy
    })
    if (!unmigrated.length) return hydrated
    return dedupeAndSortPaperAnalysisRecords([...unmigrated, ...hydrated], MAX_PAPER_ANALYSIS_RECORDS)
  }

  /** 按需异步加载单篇完整解析笔记；并发读取同一 ID 自动合并。 */
  async ensureNotes(id: string): Promise<string | undefined> {
    if (!id) return undefined
    if (!this.hasFileStorage()) {
      return this.records().find(record => record.id === id)?.notes
    }
    await this.ready
    const cached = this.notesCache.get(id)
    if (cached !== undefined) {
      this.touchNotesCache(id, cached)
      return cached
    }
    if (this.missingNotes.has(id)) return undefined
    const entry = this.indexRecords.find(row => row.id === id)
    if (!entry?.hasNotes) return undefined

    const existing = this.pendingHydrations.get(id)
    if (existing) return existing

    const task = (async () => {
      try {
        const raw = await this.io!.readUTF8(await this.notePath(id))
        const parsed = asObject(JSON.parse(raw)) as Partial<StoredNoteFile> | null
        const notes = parsed?.version === 1 && parsed.id === id ? normalizeNotesText(parsed.notes) : undefined
        if (!notes) {
          this.missingNotes.add(id)
          this.emit()
          return undefined
        }
        this.touchNotesCache(id, notes)
        this.emit()
        return notes
      } catch {
        this.missingNotes.add(id)
        this.emit()
        return undefined
      } finally {
        this.pendingHydrations.delete(id)
      }
    })()

    this.pendingHydrations.set(id, task)
    return task
  }

  /** 追加或更新同 ID 记录：原子先写单篇笔记文件、再更新 index.json。 */
  async append(input: PaperAnalysisRecord): Promise<PaperAnalysisRecord> {
    const normalized = normalizePaperAnalysisRecord(input)
    if (!normalized) {
      throw new Error(uiText('解析记录缺少有效的附件身份、标题或总结。', 'The analysis record is missing a valid attachment identity, title, or summary.'))
    }
    if (!this.hasFileStorage()) {
      const prefs = this.host.Prefs as PaperAnalysisHistoryPreferenceStore | undefined
      if (!prefs?.set) throw new Error('missing preferences')
      const saved = appendPaperAnalysisRecord(prefs, normalized)
      this.emit()
      return saved
    }

    await this.ready
    const saved = await this.enqueue(async () => {
      const previous = this.indexRecords.find(row => row.id === normalized.id)
      const preserveExistingNotes = normalized.notes === undefined && (input.hasNotes === true || Boolean(previous?.hasNotes))
      const hasNotes = Boolean(normalized.notes) || preserveExistingNotes

      if (normalized.notes) {
        await this.writeNoteFileLocked(normalized.id, normalized.notes)
        this.touchNotesCache(normalized.id, normalized.notes)
        this.missingNotes.delete(normalized.id)
      } else if (!preserveExistingNotes && previous?.hasNotes) {
        this.notesCache.delete(normalized.id)
        this.missingNotes.delete(normalized.id)
        await this.removeNoteFileBestEffort(normalized.id)
      }

      const indexEntry = projectPaperAnalysisIndexRecord(normalized, hasNotes)
      const nextIndex = dedupeAndSortPaperAnalysisRecords([indexEntry, ...this.indexRecords], MAX_PAPER_ANALYSIS_RECORDS)
      const retainedIds = new Set(nextIndex.map(row => row.id))
      const evicted = this.indexRecords.filter(row => !retainedIds.has(row.id))

      await this.writeIndexFileLocked(nextIndex)
      this.indexRecords = nextIndex

      for (const old of evicted) {
        this.notesCache.delete(old.id)
        this.missingNotes.delete(old.id)
        await this.removeNoteFileBestEffort(old.id)
      }
      return preserveExistingNotes ? { ...normalized, hasNotes: true } : normalized
    })
    this.emit()
    return saved
  }

  /** 批量替换全部历史（供测试/冒烟夹具原子重置或还原使用）。 */
  async replaceAll(records: readonly PaperAnalysisRecord[]): Promise<void> {
    const valid = dedupeAndSortPaperAnalysisRecords(
      records.map(row => {
        const normalized = normalizePaperAnalysisRecord(row)
        return normalized ? { normalized, preserveHasNotes: row.hasNotes === true && normalized.notes === undefined } : null
      }).filter((item): item is { normalized: PaperAnalysisRecord; preserveHasNotes: boolean } => Boolean(item))
        .map(({ normalized, preserveHasNotes }) => preserveHasNotes ? { ...normalized, hasNotes: true } : normalized),
      MAX_PAPER_ANALYSIS_RECORDS,
    )
    if (!this.hasFileStorage()) {
      const prefs = this.host.Prefs as PaperAnalysisHistoryPreferenceStore | undefined
      if (prefs?.set) prefs.set(PAPER_ANALYSIS_HISTORY_PREF_KEY, JSON.stringify(fitPaperAnalysisHistory(valid)))
      this.emit()
      return
    }
    await this.ready
    await this.enqueue(async () => {
      const nextIds = new Set(valid.map(row => row.id))
      const removed = this.indexRecords.filter(row => !nextIds.has(row.id))
      this.notesCache.clear()
      this.missingNotes.clear()
      for (const record of valid) {
        if (record.notes) {
          await this.writeNoteFileLocked(record.id, record.notes)
          this.touchNotesCache(record.id, record.notes)
        }
      }
      const nextIndex = valid.map(record => projectPaperAnalysisIndexRecord(record, Boolean(record.notes) || record.hasNotes === true))
      await this.writeIndexFileLocked(nextIndex)
      this.indexRecords = nextIndex
      this.clearLegacyPreference()
      for (const old of removed) await this.removeNoteFileBestEffort(old.id)
    })
    this.emit()
  }

  async clear(): Promise<void> {
    await this.replaceAll([])
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.observerID !== undefined) {
      try { this.host.Prefs?.unregisterObserver?.(this.observerID) } catch { /* 卸载清理不抛错。 */ }
      this.observerID = undefined
    }
    this.listeners.clear()
    await Promise.allSettled([this.ready, this.writeQueue, ...this.pendingHydrations.values()])
  }
}

type HistoryHost = ZoteroLike & { __jadenseAnalysisHistoryStore?: AnalysisHistoryStore }

export function analysisHistoryStore(host: ZoteroLike): AnalysisHistoryStore {
  const owner = host as HistoryHost
  if (owner.__jadenseAnalysisHistoryStore) return owner.__jadenseAnalysisHistoryStore
  const store = new AnalysisHistoryStore(host)
  Object.defineProperty(owner, '__jadenseAnalysisHistoryStore', {
    value: store,
    configurable: true,
    writable: true,
    enumerable: false,
  })
  return store
}

export function stopAnalysisHistoryStore(host: ZoteroLike): Promise<void> {
  const owner = host as HistoryHost
  const store = owner.__jadenseAnalysisHistoryStore
  delete owner.__jadenseAnalysisHistoryStore
  return store?.dispose() ?? Promise.resolve()
}
