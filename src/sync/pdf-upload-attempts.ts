/** 收藏 PDF 的本机未完成意图；共享 host 上互斥，SQLite 逐条保存非凭据恢复身份。 */
import { localRecords } from '@/zotero/local-records'
import { utf8Bytes } from '@/zotero/sync-limits'
import { uiText } from '@/zotero/ui-preferences'
import { uploadFingerprint, uploadRequestId } from './pdf-upload-platform'
export const PDF_UPLOAD_ATTEMPTS_PREF = 'extensions.jadenseInZotero.pdfUploadAttempts'
export const PDF_UPLOAD_RETENTION = { count: 200, ageMs: 30 * 86400_000, recordBytes: 16_384, fallbackBytes: 768_000 } as const
const namespace = 'pdf-upload-attempts'
export type PdfUploadAttempt = { scopeKey: string; inputFingerprint: string; requestId: string; filename: string;
  folderId?: string; sha256?: string; size?: number; attachmentIdentity?: string; assetFileId?: string; retryAssociationOnly?: boolean;
  stage: 'prepared' | 'preflight' | 'uploading' | 'association'; updatedAt: string }
type Prefs = { get(key: string, global?: boolean): unknown; set(key: string, value: unknown, global?: boolean): void; clear(key: string, global?: boolean): void }
type Shared = { records: Record<string, PdfUploadAttempt>; locks: Set<string>; persistent: boolean;
  ready: Promise<void>; tail: Promise<void>; saved: Map<string, string>; changed: Set<string>; expired: number; cleared: boolean; hydrated: boolean }
type Host = object & { Prefs?: Prefs; __jadensePdfUploadAttempts?: Shared }

function normalize(key: string, raw: unknown): PdfUploadAttempt | null {
  const r = raw as Partial<PdfUploadAttempt> | null
  if (!r || typeof r.requestId !== 'string' || typeof r.inputFingerprint !== 'string' || typeof r.filename !== 'string' || !key || key.length > 512) return null
  const value: PdfUploadAttempt = { scopeKey: key, requestId: r.requestId, inputFingerprint: r.inputFingerprint, filename: r.filename,
    folderId: typeof r.folderId === 'string' ? r.folderId : undefined,
    sha256: typeof r.sha256 === 'string' ? r.sha256 : undefined, attachmentIdentity: typeof r.attachmentIdentity === 'string' ? r.attachmentIdentity : undefined,
    size: typeof r.size === 'number' ? r.size : undefined, assetFileId: typeof r.assetFileId === 'string' ? r.assetFileId : undefined,
    retryAssociationOnly: r.retryAssociationOnly === true,
    stage: r.stage === 'association' || r.stage === 'uploading' || r.stage === 'preflight' ? r.stage : 'prepared',
    updatedAt: typeof r.updatedAt === 'string' && Number.isFinite(Date.parse(r.updatedAt)) ? r.updatedAt : new Date().toISOString() }
  return utf8Bytes(JSON.stringify(value)) <= PDF_UPLOAD_RETENTION.recordBytes ? value : null
}

function decode(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid upload attempts')
  const entries: Array<[string, PdfUploadAttempt]> = []
  let rejected = 0
  for (const [key, raw] of Object.entries(value)) {
    const record = normalize(key, raw)
    if (record) entries.push([key, record])
    else rejected++
  }
  return { entries, rejected }
}

export class PdfUploadAttempts {
  private readonly shared: Shared
  constructor(private readonly host: Host) {
    const previous = host.__jadensePdfUploadAttempts
    if (!previous?.ready) {
      let records: Record<string, PdfUploadAttempt> = Object.create(null)
      try { records = Object.assign(Object.create(null), Object.fromEntries(decode(previous?.records ?? JSON.parse(String(host.Prefs?.get(PDF_UPLOAD_ATTEMPTS_PREF, true) ?? '{}'))).entries)) } catch { /* 原始坏值由 SQLite 迁移事务保留。 */ }
      // 热升级保留上个 bundle 的锁和比 Pref 更新的会话意图；新窗口仍共享同一个所有者。
      const shared: Shared = { records, locks: previous?.locks ?? new Set(), persistent: true, ready: Promise.resolve(), tail: Promise.resolve(), saved: new Map(), changed: new Set(previous ? Object.keys(records) : []), expired: 0, cleared: false, hydrated: false }
      host.__jadensePdfUploadAttempts = shared
      this.shared = shared
      const store = localRecords(host)
      if (store) {
        shared.ready = store.migrate(namespace, PDF_UPLOAD_ATTEMPTS_PREF, decode).then(() => {
          for (const [key, value] of store.entries(namespace)) {
            shared.saved.set(key, JSON.stringify(value))
            if (!shared.cleared && !shared.changed.has(key)) {
              const row = normalize(key, value)
              if (row) shared.records[key] = row
              else { store.issue(namespace, 'invalid-record'); delete shared.records[key] }
            }
          }
          shared.hydrated = true; shared.changed.clear()
          this.prune()
          this.persist()
        }).catch(() => { shared.persistent = false })
      } else { shared.hydrated = true; this.prune() }
    } else this.shared = previous
  }

  get ready() { return this.shared.ready }
  get(scopeKey: string) { return this.shared.records[scopeKey] }
  list(): PdfUploadAttempt[] { return Object.values(this.shared.records) }
  lock(scopeKey: string) { if (this.shared.locks.has(scopeKey)) return false; this.shared.locks.add(scopeKey); return true }
  unlock(scopeKey: string) { this.shared.locks.delete(scopeKey) }
  private markChanged(scopeKey: string) { if (!this.shared.hydrated) this.shared.changed.add(scopeKey) }

  private prune() {
    const rows = this.list().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    let retained = 0
    for (const row of rows) {
      if (this.shared.locks.has(row.scopeKey)) { retained++; continue }
      if (Date.parse(row.updatedAt) >= Date.now() - PDF_UPLOAD_RETENTION.ageMs && retained < PDF_UPLOAD_RETENTION.count) { retained++; continue }
      delete this.shared.records[row.scopeKey]
      this.markChanged(row.scopeKey)
      this.shared.expired++
    }
  }

  begin(input: Omit<PdfUploadAttempt, 'requestId' | 'stage' | 'updatedAt'>, createId = uploadRequestId): PdfUploadAttempt {
    this.prune()
    const existing = this.get(input.scopeKey)
    if (existing?.inputFingerprint === input.inputFingerprint) return existing
    if (!existing && this.list().length >= PDF_UPLOAD_RETENTION.count) throw new Error(uiText('PDF 恢复记录已达 200 条，请先完成或清理未完成上传。', 'The 200 PDF recovery records limit was reached. Finish or clear pending uploads.'))
    const attempt = { ...input, requestId: createId(), stage: 'prepared' as const, updatedAt: new Date().toISOString() }
    if (!normalize(input.scopeKey, attempt)) throw new Error(uiText('PDF 恢复记录过长，未开始上传。', 'The PDF recovery record is too large. Upload has not started.'))
    this.shared.records[input.scopeKey] = attempt
    this.markChanged(input.scopeKey)
    this.persist()
    return attempt
  }

  update(scopeKey: string, patch: Partial<Pick<PdfUploadAttempt, 'assetFileId' | 'retryAssociationOnly' | 'stage'>>) {
    const row = this.get(scopeKey)
    if (row) { Object.assign(row, patch, { updatedAt: new Date().toISOString() }); this.markChanged(scopeKey); this.persist() }
  }
  finish(scopeKey: string) { delete this.shared.records[scopeKey]; this.markChanged(scopeKey); this.persist() }
  rekey(from: string, to: string) {
    const old = this.get(from)
    if (!old || from === to || this.get(to)) return
    this.shared.records[to] = { ...old, scopeKey: to }
    delete this.shared.records[from]
    this.markChanged(from); this.markChanged(to); this.persist()
  }
  clear() { this.shared.cleared = true; this.shared.records = Object.create(null); this.persist() }
  get persistent() { return this.shared.persistent }
  get expiredCount() { return this.shared.expired }
  async flush() { await this.ready; await this.shared.tail }

  private persist() {
    const store = localRecords(this.host)
    if (!store) {
      try {
        if (!this.host.Prefs) throw new Error('No storage')
        const text = JSON.stringify(this.shared.records)
        if (utf8Bytes(text) > PDF_UPLOAD_RETENTION.fallbackBytes) throw new Error('Recovery storage limit')
        this.host.Prefs.set(PDF_UPLOAD_ATTEMPTS_PREF, text, true)
        this.shared.persistent = true
      } catch { this.shared.persistent = false }
      return
    }
    this.shared.persistent = false
    this.shared.tail = this.shared.tail.then(async () => {
      await this.ready
      const snapshot = new Map(Object.entries(this.shared.records).map(([key, value]) => [key, JSON.stringify(value)]))
      for (const [key, data] of snapshot) if (this.shared.saved.get(key) !== data) {
        await store.set(namespace, key, JSON.parse(data)); this.shared.saved.set(key, data)
      }
      for (const key of [...this.shared.saved.keys()]) if (!snapshot.has(key)) {
        await store.remove(namespace, key); this.shared.saved.delete(key)
      }
      this.shared.persistent = true
    }).catch(() => { this.shared.persistent = false })
  }
}

/** scope 包含连接和目标；凭据只参与单向摘要，不进入磁盘和诊断。 */
export function pdfUploadScope(connection: { baseUrl: string; token: string }, itemKey: string, folderId: string) {
  return uploadFingerprint(JSON.stringify([connection.baseUrl.replace(/\/+$/g, ''), connection.token, itemKey, folderId]))
}
export function pdfUploadInputFingerprint(input: unknown) { return uploadFingerprint(JSON.stringify(input)) }
