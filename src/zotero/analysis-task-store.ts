/**
 * 解析专用检查点：插件运行时拥有调度，runner 保存冷来源快照、模型终态和原生写入账本。
 * 冷快照（<id>.snapshot.json）每个任务生命周期仅落盘一次，任务完成或放弃后自动清理；
 * 热状态（<id>.json）仅保留轻量执行进度与账本（< 15 KB），杜绝流式输出与写批注期间高频 MB 级深拷贝。
 * 只保存非敏感账号摘要与语义配置，不保存凭据；身份落盘失败时不得开始新的收费请求或原生写入。
 */
import type { PaperAnalysisRecord, PaperAnalysisSource } from '@/chat/paper-analysis-history'
import type { RequestIssue } from '@/chat/request-feedback'
import type { PdfAnalysisSnapshot, AnalysisAnnotationLedger } from './reader-tools'
import { uiText } from './ui-preferences'
import type { TargetLanguage } from '@/chat/translation-languages'
import type { AnalysisInputPlan } from './analysis-input'
import { expiredTaskIDs } from './task-retention'

export type AnalysisTask = {
  outputLanguage?: TargetLanguage
  version: 1; id: string; itemID: number; createdAt: string
  status: 'queued' | 'running' | 'waiting' | 'paused' | 'needs_action' | 'complete' | 'abandoned'
  stage: 'preparing' | 'generating' | 'annotations' | 'complete'
  account?: string; configuration?: string; route?: 'jadense' | 'byok' | 'subscription'
  requestID: string; previousRequestID?: string; generation: 'new' | 'pending' | 'complete' | 'terminal'
  operationID?: string; repair?: { attempt: number; retained: string }
  /** 轻量来源预览，供冷启动直接渲染列表与工具条，无需把百页坐标快照读入内存。 */
  sourcePreview?: PaperAnalysisSource
  snapshot?: PdfAnalysisSnapshot; response?: string; record?: PaperAnalysisRecord
  inputPlan?: AnalysisInputPlan
  annotations: AnalysisAnnotationLedger
  referenceTaskID?: string; issue?: RequestIssue; retries?: number; retryAt?: number
  pauseReason?: 'user' | 'shutdown' | 'configuration'; storageWarning?: boolean
  /** 已确认的历史/批注交付错误；与覆盖范围提示分离，冷启动仍可反馈。 */
  deliveryError?: string
  resumeRequested?: boolean
}
type IO = {
  makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
  writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown>
  readUTF8(path: string): Promise<string>; getChildren(path: string): Promise<string[]>
  remove?(path: string): Promise<unknown>
}
type Paths = { profileDir: string; join(...parts: string[]): string; filename(path: string): string }
const validID = (value: unknown): value is string => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(value)

export function snapshotSourcePreview(snapshot: PdfAnalysisSnapshot): PaperAnalysisSource {
  const metadata = snapshot.metadata
  return {
    itemID: snapshot.itemID,
    libraryID: snapshot.libraryID,
    itemKey: snapshot.itemKey,
    title: metadata?.title || snapshot.title || 'PDF',
    authors: Array.isArray(metadata?.authors) ? [...metadata.authors] : [],
    ...(metadata?.date ? { date: metadata.date } : {}),
    ...(metadata?.year ? { year: metadata.year } : {}),
    ...(metadata?.publicationTitle ? { publicationTitle: metadata.publicationTitle } : {}),
    ...(metadata?.doi ? { doi: metadata.doi } : {}),
  }
}

function isValidSnapshot(value: unknown): value is PdfAnalysisSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Partial<PdfAnalysisSnapshot>
  return Number.isSafeInteger(candidate.itemID)
    && Number.isSafeInteger(candidate.libraryID)
    && typeof candidate.itemKey === 'string' && Boolean(candidate.itemKey)
    && Array.isArray(candidate.passages)
    && Boolean(candidate.coverage && typeof candidate.coverage === 'object')
}

export function newAnalysisTask(itemID: number, outputLanguage?: TargetLanguage): AnalysisTask {
  return { version: 1, outputLanguage, id: crypto.randomUUID(), itemID, createdAt: new Date().toISOString(), status: 'queued', stage: 'preparing',
    requestID: crypto.randomUUID(), generation: 'new', annotations: {} }
}

const taskStores = new WeakMap<AnalysisTask, AnalysisTaskStore>()

export async function readTaskSnapshot(task: AnalysisTask): Promise<PdfAnalysisSnapshot | undefined> {
  if (task.snapshot) return task.snapshot
  return taskStores.get(task)?.readSnapshot(task.id)
}

export async function saveTaskSnapshot(task: AnalysisTask, snapshot: PdfAnalysisSnapshot): Promise<boolean> {
  const store = taskStores.get(task)
  if (!store) return true
  return store.saveSnapshot(task.id, snapshot, task.requestID)
}

/** 原子串行写入并保留未落盘副本；同一存储实例中失败不会把完整模型结果回退到 pending。 */
export class AnalysisTaskStore {
  private cache = new Map<string, AnalysisTask>()
  private writes = new Map<string, Promise<boolean>>()
  private snapshots = new Map<string, PdfAnalysisSnapshot>()
  private snapshotWritten = new Set<string>()
  private snapshotWrites = new Map<string, Promise<boolean>>()
  constructor(private io = (globalThis as unknown as { IOUtils?: IO }).IOUtils,
    private paths = (globalThis as unknown as { PathUtils?: Paths }).PathUtils) {}
  private path(id?: string) {
    if (!this.paths || id && !validID(id)) throw new Error('Analysis storage unavailable')
    return this.paths.join(this.paths.profileDir, 'jadense-analysis-tasks', ...(id ? [`${id}.json`] : []))
  }
  private snapshotPath(id: string) {
    if (!this.paths || !validID(id)) throw new Error('Analysis storage unavailable')
    return this.paths.join(this.paths.profileDir, 'jadense-analysis-tasks', `${id}.snapshot.json`)
  }
  async saveSnapshot(id: string, snapshot: PdfAnalysisSnapshot, requestID?: string): Promise<boolean> {
    if (!validID(id)) return false
    this.snapshots.set(id, snapshot)
    const write = (this.snapshotWrites.get(id) ?? Promise.resolve(true)).then(async () => {
      try {
        if (!this.io) return false
        await this.io.makeDirectory(this.path(), { ignoreExisting: true })
        const path = this.snapshotPath(id)
        const payload = { version: 1 as const, id, ...(requestID ? { requestID } : {}), snapshot }
        await this.io.writeUTF8(path, JSON.stringify(payload), { tmpPath: `${path}.tmp` })
        this.snapshotWritten.add(id)
        return true
      } catch { return false }
    })
    this.snapshotWrites.set(id, write)
    try { return await write } finally { if (this.snapshotWrites.get(id) === write) this.snapshotWrites.delete(id) }
  }
  async readSnapshot(id: string): Promise<PdfAnalysisSnapshot | undefined> {
    if (!validID(id)) return undefined
    const cached = this.snapshots.get(id)
    if (cached) return cached
    try {
      if (!this.io) return undefined
      const raw = JSON.parse(await this.io.readUTF8(this.snapshotPath(id))) as unknown
      const unwrapped = raw && typeof raw === 'object' && !Array.isArray(raw) && 'snapshot' in (raw as Record<string, unknown>)
        ? (raw as { snapshot?: unknown }).snapshot
        : raw
      if (!isValidSnapshot(unwrapped)) return undefined
      this.snapshots.set(id, unwrapped)
      this.snapshotWritten.add(id)
      return unwrapped
    } catch { return undefined }
  }
  async deleteSnapshot(id: string): Promise<void> {
    if (!validID(id)) return
    this.snapshots.delete(id)
    this.snapshotWritten.delete(id)
    const pending = this.snapshotWrites.get(id)
    if (pending) await pending.catch(() => undefined)
    try { await this.io?.remove?.(this.snapshotPath(id)) } catch { /* 快照文件缺失或不可删不影响已完成任务。 */ }
  }
  async save(task: AnalysisTask): Promise<boolean> {
    taskStores.set(task, this)
    const { snapshot: inlineSnapshot, ...rest } = task
    if (inlineSnapshot && !rest.sourcePreview) {
      const preview = snapshotSourcePreview(inlineSnapshot)
      rest.sourcePreview = preview
      task.sourcePreview = structuredClone(preview)
    }
    const hotTask = structuredClone(rest) as AnalysisTask
    taskStores.set(hotTask, this)
    this.cache.set(task.id, hotTask)
    const isTerminal = hotTask.status === 'complete' || hotTask.status === 'abandoned'
    const needsInlineMigration = Boolean(inlineSnapshot) && !isTerminal && !this.snapshotWritten.has(task.id)
    if (inlineSnapshot && !isTerminal) this.snapshots.set(task.id, inlineSnapshot)

    const write = (this.writes.get(task.id) ?? Promise.resolve(true)).then(async () => {
      try {
        if (!this.io) return false
        if (needsInlineMigration && inlineSnapshot) {
          const snapshotSaved = await this.saveSnapshot(task.id, inlineSnapshot, hotTask.requestID)
          if (!snapshotSaved) return false
        }
        await this.io.makeDirectory(this.path(), { ignoreExisting: true })
        const path = this.path(task.id)
        await this.io.writeUTF8(path, JSON.stringify(hotTask), { tmpPath: `${path}.tmp` })
        if (isTerminal) void this.deleteSnapshot(task.id)
        return true
      } catch { return false }
    })
    this.writes.set(task.id, write)
    try { return await write } finally { if (this.writes.get(task.id) === write) this.writes.delete(task.id) }
  }
  async list(): Promise<AnalysisTask[]> {
    const tasks = new Map<string, AnalysisTask>()
    for (const [id, cached] of this.cache) {
      const copy = structuredClone(cached)
      taskStores.set(copy, this)
      tasks.set(id, copy)
    }
    try {
      for (const path of await this.io!.getChildren(this.path())) {
        const name = this.paths!.filename(path)
        if (!name.endsWith('.json') || name.endsWith('.snapshot.json')) continue
        const id = name.replace(/\.json$/u, '')
        if (!validID(id) || tasks.has(id)) continue
        try {
          const raw = JSON.parse(await this.io!.readUTF8(this.path(id))) as AnalysisTask
          // 已有任务的派发身份不可猜测；坏记录单独跳过，不影响其他文献或只读历史。
          if (raw.version !== 1 || raw.id !== id || !Number.isSafeInteger(raw.itemID) || raw.itemID < 1 || !validID(raw.requestID)
            || !['new', 'pending', 'complete', 'terminal'].includes(raw.generation)
            || !['preparing', 'generating', 'annotations', 'complete'].includes(raw.stage)) continue
          if (!['queued', 'running', 'waiting', 'paused', 'needs_action', 'complete', 'abandoned'].includes(raw.status)) raw.status = 'needs_action'
          if (typeof raw.createdAt !== 'string') raw.createdAt = new Date(0).toISOString()
          if (!raw.annotations || typeof raw.annotations !== 'object' || Array.isArray(raw.annotations)) raw.annotations = {}
          const hasChunkPlan = raw.inputPlan?.version === 3
          if (raw.status !== 'abandoned' && raw.generation === 'complete' && typeof raw.response !== 'string' && !hasChunkPlan) raw.status = 'needs_action'
          if (raw.snapshot && isValidSnapshot(raw.snapshot)) {
            raw.sourcePreview ??= snapshotSourcePreview(raw.snapshot)
            if (raw.status !== 'complete' && raw.status !== 'abandoned') {
              this.snapshots.set(id, raw.snapshot)
            }
            delete raw.snapshot
          }
          taskStores.set(raw, this)
          tasks.set(id, raw)
        } catch { /* 一个损坏文件不阻断其他任务。 */ }
      }
    } catch { /* 首次使用尚无目录；创建身份前仍必须验证实际写入。 */ }
    if (this.io?.remove) {
      const expired = expiredTaskIDs([...tasks.values()], task => !['complete', 'abandoned'].includes(task.status)
        || Boolean(task.storageWarning || task.deliveryError || this.writes.has(task.id) || this.snapshotWrites.has(task.id))
        || Object.values(task.annotations).some(row => row.status !== 'saved'))
      for (const id of expired) {
        try {
          await this.io.remove(this.path(id))
          await this.deleteSnapshot(id)
          tasks.delete(id); this.cache.delete(id)
        } catch { /* 保留原记录，下次扫描重试。 */ }
      }
    }
    return [...tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
}

export class AnalysisStorageError extends Error {
  readonly code = 'ANALYSIS_STORAGE'
  constructor() { super(uiText('analysis-task-store.analysis-progress-is-not-saved-retaining-results')) }
}
