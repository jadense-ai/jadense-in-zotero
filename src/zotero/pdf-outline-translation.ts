import type { TranslationLanguages } from '@/chat/translation-languages'
import { translateOutlineTitles } from './outline-translation-service'
import { observeOutlineTranslationMode, readOutlineTranslationMode } from './outline-translation-mode'
import { readPDFOutline } from './pdf-outline-source'
import type { ZoteroLike } from './runtime'
import { readArticleTranslationLanguages } from './translation-settings'
import { defaultTranslationLanguages } from './language-settings'
import { uiText } from './ui-preferences'
import { localRecords } from './local-records'
import { utf8Bytes } from './sync-limits'
import { cleanLocalCache } from './cache-retention'
import { diagnostics } from './diagnostics'
import { recordTelemetryError, recordTelemetryFeature } from './telemetry-runtime'

export type OutlineTitle = { title: string; items: OutlineTitle[] }
export interface OutlineTranslations { key: string; titles: string[] }
export interface OutlineTranslationRuntime {
  lookup(itemID: number, outline: OutlineTitle[]): Promise<OutlineTranslations | null>
  translate(itemID: number, outline: OutlineTitle[]): Promise<OutlineTranslations>
  save(itemID: number, outline: OutlineTitle[], previous: OutlineTranslations, titles: string[]): Promise<OutlineTranslations>
  subscribe(itemID: number, onChange: () => void): () => void
}

const EDIT_ERRORS = {
  unavailable: ['当前 PDF 附件不可用。', 'This PDF attachment is unavailable.'],
  stale: ['大纲译文已变化，请重新打开编辑器。', 'The outline translation changed. Reopen the editor and try again.'],
  invalid: ['请为每个大纲条目填写译文。', 'Enter a translation for each outline entry.'],
  storage: ['无法保存大纲译文，请重试。', 'Could not save the outline translation. Try again.'],
} as const

export class OutlineTranslationEditError extends Error {
  constructor(readonly code: keyof typeof EDIT_ERRORS) {
    const [zh, en] = EDIT_ERRORS[code]
    super(uiText(zh, en))
    this.name = 'OutlineTranslationEditError'
  }
}

type Attachment = {
  id: number
  libraryID: number
  key: string
  deleted?: boolean
  isPDFAttachment(): boolean
  getFilePathAsync(): Promise<string | false>
}
type NotifierObserver = { notify(event: string, type: string, ids: number[]): void }
type OutlineHost = ZoteroLike & {
  Notifier?: {
    registerObserver(observer: NotifierObserver, types: string[], name: string): string
    unregisterObserver(id: string): void
  }
}

type OutlineTarget = { key: string; titles: string[]; languages: TranslationLanguages; attachment: Attachment }
type Job = {
  controller: AbortController
  requested?: OutlineTarget
  targetKey?: string
  fileDownloaded: boolean
  promise: Promise<OutlineTranslations | null>
}

type Storage = {
  IOUtils?: {
    makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
    readUTF8(path: string): Promise<string>
    writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown>
  }
  PathUtils?: { profileDir: string; join(...parts: string[]): string }
}

const PENDING_DOWNLOADS_PREF = 'extensions.jadenseInZotero.outlinePendingDownloads'
export const OUTLINE_PENDING_RETENTION = { count: 1000, ageMs: 30 * 86400_000, fallbackBytes: 768_000 } as const
const pendingNamespace = 'outline-pending-downloads'
type WaitingDownload = { identity: string; updatedAt: number }

function decodeWaitingDownloads(value: unknown) {
  if (!Array.isArray(value)) throw new Error('Invalid outline download queue')
  const entries: Array<[string, WaitingDownload]> = []
  let rejected = 0
  for (const row of value) {
    if (Array.isArray(row) && Number.isSafeInteger(row[0]) && row[0] > 0 && typeof row[1] === 'string' && /^[1-9]\d*-[a-z0-9]{8}$/iu.test(row[1])) {
      entries.push([String(row[0]), { identity: row[1], updatedAt: Date.now() }])
    } else rejected++
  }
  return { entries, rejected }
}

function outlineRows(outline: OutlineTitle[]) {
  const rows: Array<[title: string, childCount: number]> = []
  const pending = outline.slice().reverse()
  while (pending.length) {
    const node = pending.pop()!
    rows.push([node.title, node.items.length])
    for (let index = node.items.length - 1; index >= 0; index--) pending.push(node.items[index])
  }
  return rows
}

function sameAttachment(first: Attachment, second: Attachment | null) {
  return first.id === second?.id && first.libraryID === second.libraryID && first.key === second.key
}

function validTitles(value: unknown, originals: string[]): value is string[] {
  return Array.isArray(value) && value.length === originals.length
    && originals.every((original, index) => typeof value[index] === 'string' && (!original.trim() || value[index].trim()))
}

class OutlineCache {
  private unsaved = new Map<string, string[]>()

  async read(target: OutlineTarget): Promise<OutlineTranslations | null> {
    const { key, titles: originals } = target
    const unsaved = this.unsaved.get(key)
    if (unsaved) return { key, titles: unsaved.slice() }
    try {
      const { IOUtils: io, PathUtils: paths } = globalThis as typeof globalThis & Storage
      if (!io || !paths) return null
      const row = JSON.parse(await io.readUTF8(paths.join(paths.profileDir, 'jadense-pdf-outlines', `${key}.json`)))
      if (row?.version === 1 && validTitles(row.titles, originals)) return { key, titles: row.titles }
    } catch { /* 缓存缺失或损坏时可再次翻译。 */ }
    return null
  }

  async write(result: OutlineTranslations, allowMemoryFallback = false) {
    const { key, titles } = result
    if (allowMemoryFallback) this.unsaved.set(key, titles.slice())
    try {
      const { IOUtils: io, PathUtils: paths } = globalThis as typeof globalThis & Storage
      if (!io || !paths) throw new Error('Outline storage unavailable')
      const directory = paths.join(paths.profileDir, 'jadense-pdf-outlines')
      await io.makeDirectory(directory, { ignoreExisting: true })
      const path = paths.join(directory, `${key}.json`)
      await io.writeUTF8(path, JSON.stringify({ version: 1, titles }), { tmpPath: `${path}.tmp` })
      this.unsaved.delete(key)
      void cleanLocalCache('jadense-pdf-outlines').catch(() => {})
    } catch {
      if (!allowMemoryFallback) throw new OutlineTranslationEditError('storage')
    }
  }
}

export class PDFOutlineTranslation implements OutlineTranslationRuntime {
  readonly ready: Promise<void>
  persistent = true
  private readonly cache = new OutlineCache()
  private readonly listeners = new Map<number, Set<() => void>>()
  private readonly jobs = new Map<number, Job>()
  private readonly newItems = new Map<number, string | null>()
  private readonly waitingSince = new Map<number, number>()
  private initialized = false
  private pendingWrites = Promise.resolve()
  private pendingSaved = new Map<string, string>()
  private readonly stopMode: () => void
  private observer?: string
  private stopped = false
  private queue = Promise.resolve()
  private writes = Promise.resolve()
  private network?: { win: Window; fetch: typeof fetch }

  constructor(private readonly host: OutlineHost, pluginID: string) {
    this.ready = this.loadWaitingDownloads().then(() => { this.initialized = true })
    this.stopMode = observeOutlineTranslationMode(host, () => this.applyMode())
    try {
      this.observer = host.Notifier?.registerObserver({ notify: this.notify }, ['item', 'file'], `${pluginID}-outline-translation`)
    } catch { /* 独立的手动入口仍可用。 */ }
  }

  private applyMode() {
    if (readOutlineTranslationMode(this.host) !== 'manual') return
    const hadWaitingDownloads = Array.from(this.newItems.values()).some(Boolean)
    this.newItems.clear()
    this.waitingSince.clear()
    if (hadWaitingDownloads) this.saveWaitingDownloads()
    for (const job of this.jobs.values()) if (!job.requested) job.controller.abort()
  }

  private async loadWaitingDownloads() {
    try {
      const store = localRecords(this.host)
      if (store) {
        await store.migrate(pendingNamespace, PENDING_DOWNLOADS_PREF, decodeWaitingDownloads)
        for (const [id, raw] of store.entries(pendingNamespace)) {
          const row = raw as WaitingDownload
          this.pendingSaved.set(id, JSON.stringify(row))
          const itemID = Number(id)
          if (!Number.isSafeInteger(itemID) || itemID < 1 || !row || typeof row.identity !== 'string' || !/^[1-9]\d*-[a-z0-9]{8}$/iu.test(row.identity) || !Number.isFinite(row.updatedAt)) {
            store.issue(pendingNamespace, 'invalid-record'); continue
          }
          if (readOutlineTranslationMode(this.host) === 'automatic' && row.updatedAt >= Date.now() - OUTLINE_PENDING_RETENTION.ageMs) {
            this.newItems.set(itemID, row.identity)
            this.waitingSince.set(itemID, row.updatedAt)
          }
        }
        this.saveWaitingDownloads()
        return
      }
      const entries: unknown = JSON.parse(String(this.host.Prefs?.get(PENDING_DOWNLOADS_PREF, true) ?? '[]'))
      if (!Array.isArray(entries) || !entries.length) return
      if (readOutlineTranslationMode(this.host) !== 'automatic') {
        this.host.Prefs?.clear(PENDING_DOWNLOADS_PREF, true)
        return
      }
      for (const row of entries) {
        if (Array.isArray(row) && Number.isSafeInteger(row[0]) && row[0] > 0 && typeof row[1] === 'string' && /^[1-9]\d*-[a-z0-9]{8}$/iu.test(row[1])) {
          this.newItems.set(row[0], row[1])
          this.waitingSince.set(row[0], Date.now())
        }
      }
    } catch { this.persistent = false }
  }

  private saveWaitingDownloads() {
    const retained = Array.from(this.newItems).filter(([id, identity]) => identity !== null && (this.waitingSince.get(id) ?? Date.now()) >= Date.now() - OUTLINE_PENDING_RETENTION.ageMs)
      .sort(([a], [b]) => (this.waitingSince.get(b) ?? 0) - (this.waitingSince.get(a) ?? 0)).slice(0, OUTLINE_PENDING_RETENTION.count)
    const ids = new Set(retained.map(([id]) => id))
    for (const [id, identity] of this.newItems) if (identity !== null && !ids.has(id)) { this.newItems.delete(id); this.waitingSince.delete(id) }
    const store = localRecords(this.host)
    if (!store) {
      try {
        const value = JSON.stringify(retained)
        if (utf8Bytes(value) > OUTLINE_PENDING_RETENTION.fallbackBytes) throw new Error('Outline queue limit')
        this.host.Prefs?.set(PENDING_DOWNLOADS_PREF, value, true)
        this.persistent = Boolean(this.host.Prefs?.set)
      } catch { this.persistent = false }
      return
    }
    const snapshot = new Map(retained.map(([id, identity]) => [String(id), JSON.stringify({ identity, updatedAt: this.waitingSince.get(id) ?? Date.now() })]))
    this.pendingWrites = this.pendingWrites.then(async () => {
      await this.ready
      for (const [id, value] of snapshot) if (this.pendingSaved.get(id) !== value) { await store.set(pendingNamespace, id, JSON.parse(value)); this.pendingSaved.set(id, value) }
      for (const id of [...this.pendingSaved.keys()]) if (!snapshot.has(id)) { await store.remove(pendingNamespace, id); this.pendingSaved.delete(id) }
      this.persistent = true
    }).catch(error => { this.persistent = false; diagnostics()?.record('outline-translation', 'recovery_save_failed', error) })
  }

  async flush() { await this.ready; await this.pendingWrites }

  private forgetImport(itemID: number) {
    const waiting = this.newItems.get(itemID)
    this.newItems.delete(itemID)
    this.waitingSince.delete(itemID)
    if (waiting) this.saveWaitingDownloads()
  }

  private notify = (event: string, type: string, ids: number[]) => {
    if (this.stopped) return
    if (!this.initialized) { void this.ready.then(() => this.notify(event, type, ids)); return }
    if (type === 'item' && (event === 'delete' || event === 'trash')) {
      for (const id of ids) {
        this.forgetImport(id)
        this.jobs.get(id)?.controller.abort()
      }
      return
    }
    if (readOutlineTranslationMode(this.host) !== 'automatic') return
    const added = type === 'item' && event === 'add'
    const downloaded = type === 'file' && event === 'download'
    if (!added && !downloaded) return
    for (const id of ids) {
      if (!Number.isSafeInteger(id) || id < 1) continue
      if (added && !this.newItems.has(id)) this.newItems.set(id, null)
      if (!this.newItems.has(id)) continue
      const active = this.jobs.get(id)
      if (downloaded && active) active.fileDownloaded = true
      void this.start(id).catch(() => { /* 导入后静默运行，必要时由用户手动重试。 */ })
    }
  }

  private async attachment(itemID: number): Promise<Attachment | null> {
    const item = await this.host.Items?.get?.(itemID) as Attachment | undefined
    if (!item || item.id !== itemID || item.deleted || !item.isPDFAttachment?.()) return null
    return Number.isSafeInteger(item.libraryID) && item.libraryID > 0 && /^[a-z0-9]{8}$/iu.test(item.key) ? item : null
  }

  private async target(attachment: Attachment, outline: OutlineTitle[]): Promise<OutlineTarget> {
    const rows = outlineRows(outline)
    const languages = await readArticleTranslationLanguages(this.host, attachment.id, {
      ...defaultTranslationLanguages(this.host), sourceLanguage: 'auto',
    })
    const bytes = new TextEncoder().encode(JSON.stringify([languages.sourceLanguage, languages.targetLanguage, rows]))
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    return { key: `${attachment.libraryID}-${attachment.key}-${fingerprint}`, titles: rows.map(([title]) => title), languages, attachment }
  }

  async lookup(itemID: number, outline: OutlineTitle[]) {
    if (this.stopped || !outline.length) return null
    const attachment = await this.attachment(itemID)
    return attachment ? this.cache.read(await this.target(attachment, outline)) : null
  }

  async translate(itemID: number, outline: OutlineTitle[]) {
    if (!outline.length) throw new Error(uiText('pdf-outline-translation.this-pdf-has-no-outline-to-translate'))
    const attachment = await this.attachment(itemID)
    if (!attachment) throw new Error(uiText('pdf-outline-translation.this-pdf-attachment-is-unavailable'))
    const target = await this.target(attachment, outline)
    const active = this.jobs.get(itemID)
    const activeKey = active?.targetKey ?? active?.requested?.key
    // A request already sent for a different outline or language cannot satisfy this click.
    if (active && activeKey && activeKey !== target.key) await active.promise.catch(() => {})
    let result = await this.start(itemID, target)
    // 已开始请求的后台任务可能来自不同的大纲版本，以当前阅读器为准。
    if (result?.key !== target.key) result = await this.start(itemID, target)
    if (result?.key !== target.key) throw new Error(uiText('pdf-outline-translation.the-outline-changed-try-again'))
    return result
  }

  save(itemID: number, outline: OutlineTitle[], previous: OutlineTranslations, titles: string[]) {
    const { key } = previous
    const baseline = previous.titles.slice()
    const revised = titles.slice()
    return this.enqueueWrite(async () => {
      const attachment = await this.attachment(itemID)
      if (this.stopped || !attachment) throw new OutlineTranslationEditError('unavailable')
      const target = await this.target(attachment, outline)
      const current = key === target.key ? await this.cache.read(target) : null
      if (!current || baseline.length !== current.titles.length || current.titles.some((title, index) => title !== baseline[index])) {
        throw new OutlineTranslationEditError('stale')
      }
      if (!validTitles(revised, target.titles)) throw new OutlineTranslationEditError('invalid')
      const stillCurrent = sameAttachment(attachment, await this.attachment(itemID))
      if (this.stopped || !stillCurrent) throw new OutlineTranslationEditError('unavailable')
      const result = { key, titles: revised }
      await this.cache.write(result)
      this.publish(itemID)
      return result
    })
  }

  subscribe(itemID: number, onChange: () => void) {
    const listeners = this.listeners.get(itemID) ?? new Set()
    this.listeners.set(itemID, listeners)
    listeners.add(onChange)
    return () => {
      listeners.delete(onChange)
      if (!listeners.size) this.listeners.delete(itemID)
    }
  }

  private publish(itemID: number) {
    for (const listener of this.listeners.get(itemID) ?? []) {
      try { listener() } catch { /* 一个窗口离开阅读器时，其余窗口仍可更新。 */ }
    }
  }

  private enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.writes.then(operation)
    this.writes = pending.then(() => {}, () => {})
    return pending
  }

  private start(itemID: number, requested?: OutlineTarget): Promise<OutlineTranslations | null> {
    if (this.stopped) return Promise.reject(new DOMException('Aborted', 'AbortError'))
    const current = this.jobs.get(itemID)
    if (current && !current.controller.signal.aborted) {
      current.requested ??= requested
      return current.promise
    }
    const job: Job = { controller: new AbortController(), requested, fileDownloaded: false, promise: Promise.resolve(null) }
    job.promise = this.queue.then(() => this.run(itemID, job)).finally(() => {
      if (this.jobs.get(itemID) === job) this.jobs.delete(itemID)
    })
    this.jobs.set(itemID, job)
    this.queue = job.promise.then(() => {}, () => {})
    return job.promise
  }

  private fetch() {
    const win = this.host.getMainWindow?.()
    if (!win) return globalThis.fetch
    if (this.network?.win !== win) this.network = { win, fetch: win.fetch.bind(win) }
    return this.network.fetch
  }

  private async run(itemID: number, job: Job): Promise<OutlineTranslations | null> {
    await this.ready
    const { signal } = job.controller
    signal.throwIfAborted()
    if (!job.requested && readOutlineTranslationMode(this.host) !== 'automatic') return null
    const attachment = await this.attachment(itemID)
    if (!attachment) { this.forgetImport(itemID); return null }

    let outline: OutlineTitle[] = []
    const sourceIdentity = `${attachment.libraryID}-${attachment.key}`
    const waiting = this.newItems.get(itemID)
    if (!job.requested) {
      if (waiting && waiting !== sourceIdentity) { this.forgetImport(itemID); return null }
      let path = await attachment.getFilePathAsync()
      if (!path && job.fileDownloaded) path = await attachment.getFilePathAsync()
      signal.throwIfAborted()
      if (path || job.requested) this.forgetImport(itemID)
      else if (waiting !== sourceIdentity) {
        this.newItems.set(itemID, sourceIdentity)
        this.waitingSince.set(itemID, Date.now())
        this.saveWaitingDownloads()
      }
      if (path && !job.requested) {
        try { outline = await readPDFOutline(this.host, path, signal) }
        catch (error) { if (!job.requested) throw error }
      }
    } else {
      this.forgetImport(itemID)
    }

    signal.throwIfAborted()
    const inferred = !job.requested && outline.length ? await this.target(attachment, outline) : null
    const target = job.requested ?? inferred
    if (!target || !sameAttachment(target.attachment, attachment)) return null
    job.targetKey = target.key
    const saved = await this.cache.read(target)
    signal.throwIfAborted()
    if (saved) return saved
    const startedAt = Date.now()
    let titles: string[]
    try {
      titles = await translateOutlineTitles(this.host, target.titles, target.languages, this.fetch(), signal)
      if (!validTitles(titles, target.titles)) throw Object.assign(new Error(uiText('pdf-outline-translation.the-outline-translation-is-incomplete-try-again')), { code: 'OUTLINE_INCOMPLETE' })
    } catch (error) {
      const elapsedMs = Date.now() - startedAt
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        recordTelemetryFeature(this.host, { feature: 'outline_translation', outcome: 'cancelled', elapsedMs })
      } else {
        recordTelemetryFeature(this.host, { feature: 'outline_translation', outcome: 'error', elapsedMs })
        recordTelemetryError(this.host, { feature: 'outline_translation', stage: 'translation', error, elapsedMs })
      }
      throw error
    }
    recordTelemetryFeature(this.host, { feature: 'outline_translation', outcome: 'success', elapsedMs: Date.now() - startedAt })
    return this.enqueueWrite(async () => {
      const stillCurrent = sameAttachment(attachment, await this.attachment(itemID))
      signal.throwIfAborted()
      if (!stillCurrent) return null
      const current = await this.cache.read(target)
      signal.throwIfAborted()
      if (current) return current
      const result = { key: target.key, titles }
      await this.cache.write(result, true)
      signal.throwIfAborted()
      this.publish(itemID)
      return result
    })
  }

  dispose() {
    if (this.stopped) return
    this.stopped = true
    // 最后一个已捕获快照必须先入数据库队列，才能释放宿主存储。
    void this.flush()
    for (const job of this.jobs.values()) job.controller.abort()
    this.jobs.clear()
    this.newItems.clear()
    this.waitingSince.clear()
    this.listeners.clear()
    this.stopMode()
    try { if (this.observer !== undefined) this.host.Notifier?.unregisterObserver(this.observer) } catch { /* 宿主可能已关闭。 */ }
  }
}
