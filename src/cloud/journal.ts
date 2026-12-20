import type { ChatHistory } from '@/chat/chat-history-repository'
import type { HistoryDatabase, SqlRow } from '@/chat/chat-history-database'
import { type Category, type Revision, type State, Versions, same } from './records'
import { requireCloud } from './vault'

export const commandsID = '0'.repeat(32)
export const field = (row: SqlRow, name: string) => String(row.getResultByName(name))
export type Link = State & { local: string; dirty: number; entity: string }
export type Cursor = { seq: number; last: string | null }
export type Packet = { writer: string; seq: number; id: string; files: string[]; revisions: string[] }
export const emptyCursor = (): Cursor => ({ seq: 0, last: null })

// Triggers are connection-scoped. Both the outbox and tombstones survive process exit.
// Older plugin versions can still open v1 databases without executing these triggers.
export class Journal {
  constructor(readonly db: HistoryDatabase, readonly scope: string) {}
  query(sql: string, params: Record<string, string | number | null> = {}) {
    return this.db.db.execute(sql, sql.includes(':scope') ? { ...params, scope: this.scope } : Object.keys(params).length ? params : undefined)
  }
  async init() {
    for (const sql of [
      "CREATE TABLE IF NOT EXISTS wd_links(scope TEXT,entity TEXT,local TEXT,dirty INTEGER DEFAULT 0,heads TEXT DEFAULT '[]',mirror TEXT DEFAULT 'null',PRIMARY KEY(scope,entity), UNIQUE(scope,local))",
      'CREATE TABLE IF NOT EXISTS wd_edits(scope TEXT,rev TEXT,entity TEXT,kind TEXT,edit TEXT,pending INTEGER,PRIMARY KEY(scope,rev))',
      'CREATE INDEX IF NOT EXISTS wd_entity ON wd_edits(scope,entity)',
      'CREATE TABLE IF NOT EXISTS wd_meta(scope TEXT,name TEXT,value TEXT,PRIMARY KEY(scope,name))',
      'CREATE TEMP TABLE IF NOT EXISTS wd_active(scope TEXT,enabled INTEGER)',
      'DELETE FROM wd_active',
      "CREATE TEMP TRIGGER IF NOT EXISTS wd_new AFTER INSERT ON main.sessions BEGIN INSERT OR IGNORE INTO wd_links(scope,local,entity,dirty) SELECT scope,new.id,lower(hex(randomblob(16))),1 FROM wd_active WHERE enabled=1; END",
      ...[
        ['sessions', 'UPDATE', 'new.id'], ['sessions', 'DELETE', 'old.id'],
        ['messages', 'INSERT', 'new.session'], ['messages', 'UPDATE', 'new.session'],
        ['sources', 'INSERT', 'new.session'], ['sources', 'DELETE', 'old.session'],
      ].map(([table, action, local]) => {
        const deletion = table === 'sessions' && action === 'DELETE'
        const when = table === 'messages' ? " WHEN json_extract(new.data,'$.status')!='streaming'" : ''
        return 'CREATE TEMP TRIGGER IF NOT EXISTS wd_' + table + '_' + action + ' AFTER ' + action + ' ON main.' + table + when +
          ' BEGIN UPDATE wd_links SET dirty=' + (deletion ? '2' : '1') + ' WHERE local=' + local +
          ' AND scope IN (SELECT scope FROM wd_active WHERE enabled=1); END'
      }),
    ]) await this.query(sql)
    await this.query('INSERT INTO wd_active VALUES(:scope,1)')
  }
  async read<T>(name: string, fallback: T): Promise<T> {
    const [row] = await this.query('SELECT value FROM wd_meta WHERE scope=:scope AND name=:name', { name })
    return row ? JSON.parse(field(row, 'value')) : fallback
  }
  async write(name: string, value: unknown) {
    await this.query('INSERT OR REPLACE INTO wd_meta VALUES(:scope,:name,:value)', { name, value: JSON.stringify(value) })
  }
  async link(entity: string): Promise<Link | null> {
    const [row] = await this.query('SELECT * FROM wd_links WHERE scope=:scope AND entity=:entity', { entity })
    return row ? {
      entity, local: field(row, 'local'), dirty: Number(field(row, 'dirty')),
      heads: JSON.parse(field(row, 'heads')), value: JSON.parse(field(row, 'mirror')),
    } : null
  }
  async save(entity: string, local: string, state: State, dirty = 0) {
    await this.query('INSERT INTO wd_links(scope,entity,local,dirty,heads,mirror) VALUES(:scope,:entity,:local,:dirty,:heads,:mirror) ' +
      'ON CONFLICT(scope,entity) DO UPDATE SET dirty=excluded.dirty,heads=excluded.heads,mirror=excluded.mirror,local=excluded.local',
    { entity, local, dirty, heads: JSON.stringify(state.heads), mirror: JSON.stringify(state.value) })
  }
  async log(change: Revision, kind: Category, pending: boolean) {
    const { entity, rev } = change
    requireCloud((entity === commandsID) === (kind === 'commands') && (change.value?.kind === kind || (kind === 'chat' && !change.value)))
    const [row] = await this.query('SELECT edit FROM wd_edits WHERE scope=:scope AND rev=:rev', { rev })
    if (row) {
      requireCloud(same(JSON.parse(field(row, 'edit')), change))
      if (!pending) await this.query('UPDATE wd_edits SET pending=0 WHERE scope=:scope AND rev=:rev', { rev })
      return
    }
    await this.query('INSERT INTO wd_edits VALUES(:scope,:rev,:entity,:kind,:edit,:pending)', {
      rev, entity, kind, edit: JSON.stringify(change), pending: pending ? 1 : 0,
    })
    await this.write('apply:' + entity, true)
  }
  async versions(entity: string) {
    const rows = await this.query('SELECT edit FROM wd_edits WHERE scope=:scope AND entity=:entity', { entity })
    return new Versions(rows.map(r => JSON.parse(field(r, 'edit'))))
  }
  async done(entity: string) {
    await this.query('DELETE FROM wd_meta WHERE scope=:scope AND name=:name', { name: 'apply:' + entity })
  }
  async next(kind: Category) {
    const result: Revision[] = []
    let size = 0
    const rows = await this.query('SELECT edit FROM wd_edits WHERE scope=:scope AND kind=:kind AND pending=1 ORDER BY rowid LIMIT 64', { kind })
    for (const row of rows) {
      const text = field(row, 'edit')
      if (result.length && size + text.length > 500_000) break
      result.push(JSON.parse(text))
      size += text.length
    }
    return result
  }
  async pending(commands: boolean) {
    const [row] = await this.query("SELECT (SELECT COUNT(*) FROM wd_links WHERE scope=:scope AND dirty>0) + " +
      "(SELECT COUNT(*) FROM wd_edits WHERE scope=:scope AND pending=1 AND (kind='chat' OR :cmd=1)) AS n", { cmd: Number(commands) })
    return Number(field(row, 'n'))
  }
}

export class LocalCloud {
  constructor(readonly history: ChatHistory, readonly scope: string, readonly guard: () => void,
    private canCapture: () => boolean = () => true) {}
  run<T>(work: (store: Journal, refresh: Set<string>) => Promise<T>) {
    return this.history.syncTransaction(async (db, refresh) => {
      this.guard()
      const result = await work(new Journal(db, this.scope), refresh)
      this.guard()
      return result
    })
  }
  async start() {
    await this.run(async store => {
      await store.init()
      // Recheck existing enrolled records after a downgrade. A missing row is not a deletion.
      await store.query("UPDATE wd_links SET dirty=1 WHERE scope=:scope AND dirty=0 AND local IN (SELECT id FROM sessions)")
    })
    this.history.captureSync = this.canCapture
  }
  stop(erase = false) {
    this.history.captureSync = undefined
    return this.history.syncTransaction(async db => {
      await db.db.execute('DELETE FROM wd_active')
      if (erase) for (const table of ['wd_links', 'wd_edits', 'wd_meta']) {
        await db.db.execute('DELETE FROM ' + table + ' WHERE scope=:scope', { scope: this.scope })
      }
    })
  }
}
