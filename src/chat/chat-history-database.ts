/** 独立 profile 数据库。所有用户数据通过绑定参数访问；不接触 Zotero 文献库。 */
import type {
  ChatReferences,
  ChatSessionSummary,
  HistoryQuery,
  LocalChatMessage,
  LocalChatSession,
  MessagePage,
  MessageQuery,
} from './chat-history-model'
import type { ChatSource } from './research-context'
import { localMessageBodies } from './local-message-bodies'
import type { ZoteroLike } from '@/zotero/runtime'
import { normalizeMessage } from './chat-history-model'
import { persistedVisibleMessageText } from './chat-timeline'

type SqlValue = string | number | null
export type Bindings = Record<string, SqlValue>
export type SqlRow = { getResultByName(name: string): unknown }
export type HistoryConnection = {
  execute(sql: string, params?: Bindings): Promise<SqlRow[]>
  executeTransaction<T>(work: () => Promise<T>): Promise<T>
  close(): Promise<void>
}
export async function openChatDatabase(host: ZoteroLike): Promise<HistoryConnection> {
  type Platform = {
    PathUtils?: { profileDir: string; join(...parts: string[]): string }
    ChromeUtils?: {
      importESModule(path: string): {
        Sqlite: { openConnection(config: { path: string; extensions?: string[] }): Promise<HistoryConnection> }
      }
    }
  }
  const root = globalThis as Platform,
    win = host.getMainWindow?.() as Platform | null | undefined
  const paths = root.PathUtils ?? win?.PathUtils,
    chrome = root.ChromeUtils ?? win?.ChromeUtils
  if (!paths?.profileDir || !chrome) throw new Error('Local chat database is unavailable')
  const { Sqlite } = chrome.importESModule('resource://gre/modules/Sqlite.sys.mjs')
  const path = paths.join(paths.profileDir, 'jadense-chat-history.sqlite')
  try {
    return await Sqlite.openConnection({ path, extensions: ['fts5'] })
  } catch {
    return Sqlite.openConnection({ path })
  }
}

const field = (row: SqlRow, name: string) => row.getResultByName(name)
const nullable = (row: SqlRow, name: string) => (field(row, name) == null ? null : String(field(row, name)))
const metaColumns = 's.id,s.title,s.createdAt,s.updatedAt,s.pinnedAt,s.archivedAt'
function metadata(row: SqlRow) {
  return {
    id: String(field(row, 'id')),
    title: String(field(row, 'title')),
    createdAt: String(field(row, 'createdAt')),
    updatedAt: String(field(row, 'updatedAt')),
    pinnedAt: nullable(row, 'pinnedAt'),
    archivedAt: nullable(row, 'archivedAt'),
  }
}
function decodeMessage(row: SqlRow): LocalChatMessage {
  const data = JSON.parse(String(field(row, 'data')))
  const message = normalizeMessage({ ...data, text: String(field(row, 'body')) })
  if (message) return message
  return {
    id: String(field(row, 'id')), role: 'assistant', text: String(field(row, 'body')),
    createdAt: '1970-01-01T00:00:00.000Z', status: 'failed',
  }
}
const sessionOrder = " ORDER BY COALESCE(s.pinnedAt,'') DESC,s.updatedAt DESC,s.id DESC"
const cursorFilter = "(COALESCE(s.pinnedAt,''),s.updatedAt,s.id)<(:pin,:updated,:last)"
function summary(row: SqlRow): ChatSessionSummary {
  return {
    ...metadata(row),
    messageCount: Number(field(row, 'messageCount')),
    snippet: String(field(row, 'snippet')),
    matchedMessageId: nullable(row, 'matchedMessageId'),
  }
}
export const pageSize = (limit: number | undefined, fallback = 50) =>
  Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.trunc(limit!))) : fallback
export function cursorOf(item: ChatSessionSummary) {
  return JSON.stringify([item.pinnedAt ?? '', item.updatedAt, item.id])
}
export function readCursor(value?: string | null): string[] | null {
  if (!value) return null
  try {
    const r = JSON.parse(value)
    return Array.isArray(r) && r.length === 3 && r.every((v) => typeof v === 'string') ? r : null
  } catch {
    return null
  }
}

export class HistoryDatabase {
  private trigram = false
  constructor(readonly db: HistoryConnection) {}
  async initialize() {
    const db = this.db
    await db.execute('PRAGMA foreign_keys = ON')
    const version = await db.execute('PRAGMA user_version')
    if (Number(field(version[0], 'user_version')) > 1) throw new Error('Unsupported chat database version')
    await db.executeTransaction(async () => {
      for (const sql of [
        'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,pinnedAt TEXT,archivedAt TEXT)',
        "CREATE INDEX IF NOT EXISTS session_order ON sessions(COALESCE(pinnedAt,'') DESC,updatedAt DESC,id DESC)",
        'CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,id TEXT NOT NULL,body TEXT NOT NULL,data TEXT NOT NULL,attachment TEXT,UNIQUE(session,id))',
        'CREATE INDEX IF NOT EXISTS message_order ON messages(session,seq)',
        "CREATE INDEX IF NOT EXISTS unfinished_messages ON messages(seq) WHERE json_extract(data,'$.status')='streaming'",
        'CREATE INDEX IF NOT EXISTS message_attachments ON messages(session,seq) WHERE attachment IS NOT NULL',
        'CREATE TABLE IF NOT EXISTS sources (session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,id TEXT NOT NULL,position INTEGER NOT NULL,libraryID INTEGER NOT NULL,itemKey TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL,data TEXT NOT NULL,hasDocument INTEGER NOT NULL,PRIMARY KEY(session,id))',
        'CREATE INDEX IF NOT EXISTS source_item ON sources(libraryID,itemKey,kind,session)',
        'CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY,value TEXT NOT NULL)',
        'PRAGMA user_version = 1',
      ])
        await db.execute(sql)
    })
    try {
      await db.executeTransaction(async () => {
        await db.execute(
          "CREATE VIRTUAL TABLE IF NOT EXISTS chat_search USING fts5(body,content='messages',content_rowid='seq',tokenize='trigram')",
        )
        // 表可能由另一个启用扩展的宿主创建。IF NOT EXISTS 不能证明当前连接支持 MATCH。
        await db.execute("SELECT rowid FROM chat_search WHERE chat_search MATCH 'fts' LIMIT 1")
        await db.execute(
          'CREATE TRIGGER IF NOT EXISTS chat_search_insert AFTER INSERT ON messages BEGIN INSERT INTO chat_search(rowid,body) VALUES(new.seq,new.body); END',
        )
        await db.execute(
          "CREATE TRIGGER IF NOT EXISTS chat_search_delete AFTER DELETE ON messages BEGIN INSERT INTO chat_search(chat_search,rowid,body) VALUES('delete',old.seq,old.body); END",
        )
        await db.execute(
          "CREATE TRIGGER IF NOT EXISTS chat_search_update AFTER UPDATE OF body ON messages WHEN old.body <> new.body BEGIN INSERT INTO chat_search(chat_search,rowid,body) VALUES('delete',old.seq,old.body); INSERT INTO chat_search(rowid,body) VALUES(new.seq,new.body); END",
        )
        if (!(await this.meta('trigram'))) {
          await db.execute("INSERT INTO chat_search(chat_search) VALUES('rebuild')")
          await this.setMeta('trigram', '1')
        }
      })
      this.trigram = true
    } catch {
      // 某些宿主没有 FTS5/trigram，清除跨版本留下的触发器，后续用绑定字面子串检索。
      for (const name of ['insert', 'delete', 'update'])
        await db.execute('DROP TRIGGER IF EXISTS chat_search_' + name)
      await db.execute("DELETE FROM metadata WHERE name='trigram'")
    }
  }
  async meta(name: string) {
    const [row] = await this.db.execute('SELECT value FROM metadata WHERE name=:name', { name })
    return row ? String(field(row, 'value')) : null
  }
  async setMeta(name: string, value: string) {
    await this.db.execute(
      'INSERT INTO metadata(name,value) VALUES(:name,:value) ON CONFLICT(name) DO UPDATE SET value=excluded.value',
      { name, value },
    )
  }
  async create(s: LocalChatSession) {
    await this.db.execute(
      'INSERT INTO sessions(id,title,createdAt,updatedAt,pinnedAt,archivedAt) VALUES(:id,:title,:createdAt,:updatedAt,:pinnedAt,:archivedAt) ON CONFLICT(id) DO NOTHING',
      {
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        pinnedAt: s.pinnedAt ?? null,
        archivedAt: s.archivedAt ?? null,
      },
    )
  }
  async saveMessage(session: string, message: LocalChatMessage, importing = false) {
    const { text, ...data } = message
    const body = persistedVisibleMessageText(message.parts, text, Boolean(message.textRef))
    const attachment =
      message.image || message.file ? JSON.stringify({ image: message.image, file: message.file }) : message.cloudAttachment ? '{}' : null
    await this.db.execute(
      'INSERT INTO messages(session,id,body,data,attachment) VALUES(:session,:id,:body,:data,:attachment) ON CONFLICT(session,id) ' +
        (importing
          ? 'DO NOTHING'
          : 'DO UPDATE SET body=excluded.body,data=excluded.data,attachment=excluded.attachment'),
      { session, id: message.id, body, data: JSON.stringify(data), attachment },
    )
  }
  async saveSources(session: string, sources: ChatSource[], importing = false) {
    if (!importing) await this.db.execute('DELETE FROM sources WHERE session=:session', { session })
    for (const [position, source] of sources.entries()) {
      const { text, ...data } = source
      await this.db.execute(
        'INSERT INTO sources(session,id,position,libraryID,itemKey,kind,body,data,hasDocument) VALUES(:session,:id,:position,:libraryID,:itemKey,:kind,:body,:data,:hasDocument)' +
          (importing ? ' ON CONFLICT(session,id) DO NOTHING' : ''),
        {
          session,
          id: source.id,
          position,
          libraryID: source.libraryID,
          itemKey: source.itemKey,
          kind: source.kind,
          body: text,
          data: JSON.stringify(data),
          hasDocument: source.document ? 1 : 0,
        },
      )
    }
  }
  async load(id: string): Promise<LocalChatSession | null> {
    const [row] = await this.db.execute('SELECT ' + metaColumns + ' FROM sessions s WHERE id=:id', { id })
    if (!row) return null
    const page = await this.messages(id, {})
    const storedSources: ChatSource[] = (
      await this.db.execute('SELECT data,body FROM sources WHERE session=:id ORDER BY position', { id })
    ).map((row) => ({ ...JSON.parse(String(field(row, 'data'))), text: String(field(row, 'body')) }))
    const sources = await this.restoreReferences('sources', id, storedSources)
    const [attachment] = await this.db.execute(
      'SELECT attachment FROM messages WHERE session=:id AND attachment IS NOT NULL ORDER BY seq DESC LIMIT 1',
      { id },
    )
    const missing = await this.meta('cloud-missing:' + id)
    return {
      ...metadata(row),
      ...(missing ? { cloudMissing: missing.split(',') } : {}),
      sources,
      messages: page.items,
      ...(attachment ? { lastAttachment: JSON.parse(String(field(attachment, 'attachment'))) } : {}),
    }
  }
  /** 用户恢复 v1 旁车文件后，按当前仍匹配的引用回填正文，晚到的读取不能覆盖更新的消息。 */
  private async restoreReferences<T extends { id: string; text: string; textRef?: string }>(
    table: 'messages' | 'sources',
    session: string,
    rows: T[],
  ) {
    if (!rows.some((row) => row.textRef)) return rows
    for (const [index, row] of rows.entries()) {
      if (!row.textRef) continue
      const full = await localMessageBodies.importLegacy(row)
      if (full.textRef) continue
      rows[index] = full
      try {
        await this.db.execute(
          'UPDATE ' +
            table +
            " SET body=:text,data=json_remove(data,'$.textRef') WHERE session=:session AND id=:id AND json_extract(data,'$.textRef')=:ref",
          { text: full.text, session, id: row.id, ref: row.textRef },
        )
      } catch {
        /* 原文件仍然存在，读到的正文可用，下次载入可重试写回。 */
      }
    }
    return rows
  }
  async messages(session: string, query: MessageQuery): Promise<MessagePage> {
    const limit = pageSize(query.limit),
      anchor = query.around ?? query.before ?? query.after
    let seq = 0
    if (anchor) {
      const [row] = await this.db.execute('SELECT seq FROM messages WHERE session=:session AND id=:id', {
        session,
        id: anchor,
      })
      if (!row) return { items: [], before: null, after: null }
      seq = Number(field(row, 'seq'))
    }
    const select = 'SELECT seq,id,body,data FROM messages WHERE session=:session'
    let rows: SqlRow[]
    if (query.around) {
      const preceding = await this.db.execute(select + ' AND seq<:seq ORDER BY seq DESC LIMIT :n', {
        session,
        seq,
        n: Math.floor(limit / 2),
      })
      const following = await this.db.execute(select + ' AND seq>=:seq ORDER BY seq LIMIT :n', {
        session,
        seq,
        n: limit - preceding.length,
      })
      rows = preceding.reverse().concat(following)
    } else if (query.after || query.first) {
      rows = await this.db.execute(select + ' AND seq>:seq ORDER BY seq LIMIT :n', { session, seq, n: limit })
    } else {
      rows = (
        await this.db.execute(
          select + (query.before ? ' AND seq<:seq' : '') + ' ORDER BY seq DESC LIMIT :n',
          query.before ? { session, seq, n: limit } : { session, n: limit },
        )
      ).reverse()
    }
    if (!rows.length) return { items: [], before: null, after: null }
    const first = rows[0],
      last = rows[rows.length - 1]
    const [edges] = await this.db.execute(
      'SELECT EXISTS(SELECT 1 FROM messages WHERE session=:session AND seq<:first) AS older,EXISTS(SELECT 1 FROM messages WHERE session=:session AND seq>:last) AS newer',
      { session, first: Number(field(first, 'seq')), last: Number(field(last, 'seq')) },
    )
    return {
      items: await this.restoreReferences('messages', session, rows.map(decodeMessage)),
      before: field(edges, 'older') ? String(field(first, 'id')) : null,
      after: field(edges, 'newer') ? String(field(last, 'id')) : null,
    }
  }
  /** 字面短词或无 trigram 的宿主按索引顺序分批扫描，旧查询在批次之间释放连接并响应取消。 */
  private async scanText(query: HistoryQuery, filters: string[], parameters: Bindings, q: string) {
    const limit = pageSize(query.limit),
      batchSize = 96
    let cursor = readCursor(query.cursor)
    let lastYield = 0
    const matches: ChatSessionSummary[] = []
    const titleMatches = 'instr(lower(s.title),lower(:q))>0'
    do {
      query.signal?.throwIfAborted()
      const where = [...filters],
        params: Bindings = { ...parameters, n: batchSize, q }
      if (cursor) {
        where.push(cursorFilter)
        ;[params.pin, params.updated, params.last] = cursor
      }
      const sql =
        'WITH candidates AS MATERIALIZED (SELECT ' +
        metaColumns +
        ' FROM sessions s' +
        (where.length ? ' WHERE ' + where.join(' AND ') : '') +
        sessionOrder +
        ' LIMIT :n) SELECT ' +
        metaColumns +
        ',' +
        '(' +
        titleMatches +
        ' OR hit.seq IS NOT NULL) AS found,' +
        'CASE WHEN ' +
        titleMatches +
        ' THEN NULL ELSE hit.id END AS matchedMessageId,' +
        "CASE WHEN hit.seq IS NOT NULL THEN substr(hit.body,max(1,instr(lower(hit.body),lower(:q))-24),100) ELSE '' END AS snippet," +
        '(SELECT count(*) FROM messages WHERE session=s.id) AS messageCount FROM candidates s ' +
        'LEFT JOIN messages hit ON hit.seq=(SELECT m.seq FROM messages m WHERE m.session=s.id AND instr(lower(m.body),lower(:q))>0 ORDER BY m.seq DESC LIMIT 1)' +
        sessionOrder
      const batch = await this.db.execute(sql, params)
      query.signal?.throwIfAborted()
      for (const row of batch) if (field(row, 'found')) matches.push(summary(row))
      if (matches.length > limit || batch.length < batchSize) break
      const last = metadata(batch[batch.length - 1])
      cursor = [last.pinnedAt ?? '', last.updatedAt, last.id]
      // 首批必让出。异步 SQLite 本身会调度窗口事件，避免 Windows 粗粒度计时器拖慢每个小批次。
      if (Date.now() - lastYield >= 8) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        lastYield = Date.now()
      }
    } while (matches.length <= limit)
    const items = matches.slice(0, limit)
    return { items, nextCursor: matches.length > limit ? cursorOf(items[items.length - 1]) : null }
  }
  async list(query: HistoryQuery) {
    query.signal?.throwIfAborted()
    const limit = pageSize(query.limit),
      q = query.query?.trim() ?? '',
      filter: string[] = [],
      p: Bindings = { n: limit + 1 }
    if (query.scope === 'archived') filter.push('s.archivedAt IS NOT NULL')
    else if (query.scope !== 'all') {
      filter.push('s.archivedAt IS NULL')
      if (query.scope === 'pinned') filter.push('s.pinnedAt IS NOT NULL')
    }
    if (query.libraryID !== undefined && query.itemKey) {
      filter.push(
        "EXISTS(SELECT 1 FROM sources t WHERE t.session=s.id AND t.libraryID=:lib AND t.itemKey=:ik AND t.kind='file')",
      )
      p.lib = query.libraryID
      p.ik = query.itemKey
    }
    const useFts = this.trigram && Array.from(q).length >= 3 && !q.includes('\0')
    if (q && !query.titleOnly && !useFts) return this.scanText(query, filter, p, q)
    const cursor = readCursor(query.cursor)
    if (cursor) {
      filter.push(cursorFilter)
      ;[p.pin, p.updated, p.last] = cursor
    }
    let matched = 'NULL',
      join = ''
    if (q) {
      p.q = q
      const titleMatch = 'instr(lower(s.title),lower(:q))>0'
      if (query.titleOnly) filter.push(titleMatch)
      else {
        const bodyMatch = 'm.seq IN (SELECT rowid FROM chat_search WHERE chat_search MATCH :phrase)'
        p.phrase = '"' + q.replace(/"/g, '""') + '"'
        // 同一个会话只返回一次，定位到最近一条命中正文；标题命中优先。
        join =
          ' LEFT JOIN messages hit ON hit.seq=(SELECT m.seq FROM messages m WHERE m.session=s.id AND ' +
          bodyMatch +
          ' ORDER BY m.seq DESC LIMIT 1)'
        filter.push('(' + titleMatch + ' OR hit.seq IS NOT NULL)')
        matched = 'CASE WHEN ' + titleMatch + ' THEN NULL ELSE hit.id END'
      }
    }
    const snippet = join
      ? "CASE WHEN hit.seq IS NOT NULL THEN substr(hit.body,max(1,instr(lower(hit.body),lower(:q))-24),100) ELSE '' END"
      : "''"
    const sql =
      'SELECT ' +
      metaColumns +
      ', (SELECT count(*) FROM messages WHERE session=s.id) AS messageCount,' +
      matched +
      ' AS matchedMessageId,' +
      snippet +
      ' AS snippet FROM sessions s' +
      join +
      (filter.length ? ' WHERE ' + filter.join(' AND ') : '') +
      sessionOrder +
      ' LIMIT :n'
    const rows = await this.db.execute(sql, p)
    query.signal?.throwIfAborted()
    const items = rows.slice(0, limit).map(summary)
    return { items, nextCursor: rows.length > limit ? cursorOf(items[items.length - 1]) : null }
  }
  async references(session?: string): Promise<ChatReferences> {
    const result: ChatReferences = { images: [], files: [], sources: [] }
    const clause = session === undefined ? '' : ' AND session=:session'
    const params = session === undefined ? undefined : { session }
    for (const row of await this.db.execute(
      'SELECT DISTINCT attachment FROM messages WHERE attachment IS NOT NULL' + clause,
      params,
    )) {
      const { image, file } = JSON.parse(String(field(row, 'attachment')))
      if (image) result.images.push(image)
      if (file) result.files.push(file)
    }
    for (const row of await this.db.execute('SELECT data FROM sources WHERE hasDocument=1' + clause, params))
      result.sources.push({ ...JSON.parse(String(field(row, 'data'))), text: '' })
    return result
  }
}
