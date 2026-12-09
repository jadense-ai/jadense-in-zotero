/** 独立的本机任务数据库；逐行提交，坏记录留在原处供诊断，不接触 Zotero 文献库。 */
import type { HistoryConnection } from '@/chat/chat-history-database'
import { requestHash } from '@/chat/request-hash'
import { diagnostics } from './diagnostics'

type Host = {
  Prefs?: { get(key: string, global?: boolean): unknown; clear?(key: string, global?: boolean): void }
  getMainWindow?(): unknown
  __jadenseLocalRecords?: LocalRecords
}
type Platform = {
  PathUtils?: { profileDir: string; join(...parts: string[]): string }
  ChromeUtils?: { importESModule(uri: string): { Sqlite: { openConnection(options: { path: string }): Promise<HistoryConnection> } } }
}
type Entry = readonly [string, unknown]
export type LegacyRecords = { entries: Entry[]; rejected?: number }

export class LocalRecords {
  private db?: HistoryConnection
  private values = new Map<string, Map<string, string>>()
  private migrations = new Map<string, string>()
  private tail: Promise<unknown> = Promise.resolve()
  private stopping = false
  status: 'loading' | 'ready' | 'unavailable' = 'loading'
  readonly issues: Array<{ namespace: string; reason: 'invalid-record' | 'legacy-invalid' | 'write'; count: number }> = []
  readonly ready: Promise<void>

  constructor(private host: Host, open?: () => Promise<HistoryConnection>) {
    this.ready = this.open(open).catch(async () => { this.status = 'unavailable'; await this.db?.close().catch(() => undefined); this.db = undefined })
  }

  private async open(open?: () => Promise<HistoryConnection>) {
    const platform = globalThis as Platform, win = this.host.getMainWindow?.() as Platform | undefined
    const paths = platform.PathUtils ?? win?.PathUtils, chrome = platform.ChromeUtils ?? win?.ChromeUtils
    if (!open && (!paths?.profileDir || !chrome)) throw new Error('LOCAL_RECORDS_UNAVAILABLE')
    const db = this.db = await (open ? open() : chrome!.importESModule('resource://gre/modules/Sqlite.sys.mjs').Sqlite.openConnection({ path: paths!.join(paths!.profileDir, 'jadense-local-records.sqlite') }))
    const [row] = await db.execute('PRAGMA user_version')
    const version = Number(row.getResultByName('user_version'))
    if (version !== 0 && version !== 1) throw new Error('LOCAL_RECORDS_VERSION')
    await db.executeTransaction(async () => {
      await db.execute('CREATE TABLE IF NOT EXISTS records (namespace TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(namespace,id))')
      await db.execute('CREATE TABLE IF NOT EXISTS migrations (namespace TEXT PRIMARY KEY, legacy TEXT, digest TEXT NOT NULL)')
      await db.execute('PRAGMA user_version = 1')
    })
    for (const row of await db.execute('SELECT namespace,id,data FROM records')) {
      const namespace = String(row.getResultByName('namespace')), id = String(row.getResultByName('id')), data = String(row.getResultByName('data'))
      try { JSON.parse(data); this.bucket(namespace).set(id, data) }
      catch { this.issue(namespace, 'invalid-record') }
    }
    for (const row of await db.execute('SELECT namespace,digest,legacy FROM migrations')) {
      const namespace = String(row.getResultByName('namespace'))
      this.migrations.set(namespace, String(row.getResultByName('digest')))
      if (row.getResultByName('legacy') !== null) this.issue(namespace, 'legacy-invalid')
    }
    this.status = 'ready'
  }

  private bucket(namespace: string) {
    let entries = this.values.get(namespace)
    if (!entries) this.values.set(namespace, entries = new Map())
    return entries
  }

  issue(namespace: string, reason: LocalRecords['issues'][number]['reason'], count = 1) {
    if (!count) return
    const issue = this.issues.find(value => value.namespace === namespace && value.reason === reason)
    if (issue) issue.count += count
    else {
      this.issues.push({ namespace, reason, count })
      try { diagnostics()?.record('local-storage', namespace + '-' + reason, Object.assign(new Error('Local storage requires attention'), { code: 'LOCAL_RECORDS_' + reason.replaceAll('-', '_').toUpperCase() })) } catch { /* 诊断不可影响存储。 */ }
    }
  }

  entries(namespace: string): Array<[string, unknown]> {
    return [...this.bucket(namespace)].map(([id, value]) => [id, JSON.parse(value)])
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new Error('LOCAL_RECORDS_STOPPED'))
    const result = this.tail.then(async () => {
      await this.ready
      if (this.status !== 'ready' || !this.db) throw new Error('LOCAL_RECORDS_UNAVAILABLE')
      return operation()
    })
    this.tail = result.catch(() => undefined)
    return result
  }

  /** 原始旧值随迁移事务保存；即使某条不可恢复，也不丢掉唯一的诊断副本。 */
  migrate(namespace: string, pref: string, decode: (value: unknown) => LegacyRecords) {
    return this.migrateSource(namespace, () => Promise.resolve(this.host.Prefs?.get(pref, true)), decode,
      () => this.host.Prefs?.clear?.(pref, true))
  }

  migrateSource(namespace: string, read: () => Promise<unknown>, decode: (value: unknown) => LegacyRecords, cleanup?: () => void | Promise<unknown>) {
    return this.enqueue(async () => {
      if (!this.migrations.has(namespace)) {
        const raw = await read()
        const digest = await requestHash(JSON.stringify(raw) ?? '')
        let recovered: LegacyRecords = { entries: [] }
        try {
          if (raw !== undefined && raw !== null && raw !== '') {
            if (typeof raw !== 'string') throw new Error('Invalid legacy storage')
            recovered = decode(JSON.parse(raw))
          }
        } catch { recovered = { entries: [], rejected: 1 } }
        const entries = recovered.entries.filter(([id]) => !this.bucket(namespace).has(id))
          .map(([id, value]) => [id, JSON.stringify(value)] as const)
        await this.db!.executeTransaction(async () => {
          for (const [id, data] of entries) await this.db!.execute('INSERT INTO records(namespace,id,data) VALUES(:namespace,:id,:data) ON CONFLICT(namespace,id) DO NOTHING', { namespace, id, data })
          await this.db!.execute('INSERT INTO migrations(namespace,legacy,digest) VALUES(:namespace,:legacy,:digest)', { namespace, legacy: recovered.rejected ? JSON.stringify(raw) : null, digest })
        })
        for (const [id, data] of entries) this.bucket(namespace).set(id, data)
        this.migrations.set(namespace, digest)
        this.issue(namespace, 'legacy-invalid', recovered.rejected ?? 0)
      }
      // 只有已提交迁移才可清除。失败留待下次启动重试，不回滚已成功导入的数据。
      try { if (await requestHash(JSON.stringify(await read()) ?? '') === this.migrations.get(namespace)) await cleanup?.() } catch { /* 下次启动重试清理。 */ }
    })
  }

  set(namespace: string, id: string, value: unknown) {
    if (value === undefined) return Promise.reject(new Error('LOCAL_RECORD_INVALID'))
    return this.commit(namespace, [[id, value]])
  }

  commit(namespace: string, changes: ReadonlyArray<readonly [string, unknown]>) {
    const serialized = changes.map(([id, value]) => [id, value === undefined ? undefined : JSON.stringify(value)] as const)
    return this.enqueue(async () => {
      try {
        await this.db!.executeTransaction(async () => {
          for (const [id, data] of serialized) {
            if (data === undefined) await this.db!.execute('DELETE FROM records WHERE namespace=:namespace AND id=:id', { namespace, id })
            else if (this.bucket(namespace).get(id) !== data) await this.db!.execute('INSERT INTO records(namespace,id,data) VALUES(:namespace,:id,:data) ON CONFLICT(namespace,id) DO UPDATE SET data=excluded.data', { namespace, id, data })
          }
        })
      }
      catch (error) { this.issue(namespace, 'write'); throw error }
      for (const [id, data] of serialized) {
        if (data === undefined) this.bucket(namespace).delete(id)
        else this.bucket(namespace).set(id, data)
      }
    })
  }

  remove(namespace: string, id: string) {
    return this.commit(namespace, [[id, undefined]])
  }

  async stop() {
    this.stopping = true
    await this.ready
    await this.tail
    await this.db?.close()
    this.db = undefined
    this.status = 'unavailable'
  }
}

export function localRecords(host: Host) { return host.__jadenseLocalRecords }
export function initializeLocalRecords(host: Host, open?: () => Promise<HistoryConnection>) {
  return (host.__jadenseLocalRecords ??= new LocalRecords(host, open)).ready
}
export async function stopLocalRecords(host: Host) {
  const store = host.__jadenseLocalRecords
  try { await store?.stop() }
  finally { if (host.__jadenseLocalRecords === store) delete host.__jadenseLocalRecords }
}
