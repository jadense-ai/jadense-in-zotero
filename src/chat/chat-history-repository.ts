/** 工作台和 Reader 共用的仓储。SQLite 持有全历史，内存仅保留打开的消息页和未提交的操作。 */
import {
  HistoryDatabase,
  cursorOf,
  openChatDatabase,
  pageSize,
  readCursor,
  type HistoryConnection,
} from './chat-history-database'
import {
  LOCAL_CHAT_PREF_KEY,
  inspectLegacyState,
  nonEmptyText,
  type ChatReferences,
  type ChatSessionSummary,
  type HistoryQuery,
  type LocalChatMessage,
  type LocalChatPreferenceStore,
  type LocalChatSession,
  type LocalChatState,
  type MessagePage,
  type MessageQuery,
  type MigrationLoss,
} from './chat-history-model'
import type { ChatSource } from './research-context'
import { localMessageBodies, type LegacyBodyCache } from './local-message-bodies'
import { uiText } from '@/zotero/ui-preferences'
import type { ZoteroLike } from '@/zotero/runtime'
import { pruneDeletedChatAssets } from '@/zotero/chat-asset-cleanup'
import { requestHash } from './request-hash'

type Work = (store: HistoryDatabase) => Promise<void>
export type OpenHistoryConnection = () => Promise<HistoryConnection>
const isTest = () => typeof process !== 'undefined' && process.env.VITEST === 'true'
const refs = (): ChatReferences => ({ sources: [], images: [], files: [] })
function mergeRefs(target: ChatReferences, source: ChatReferences) {
  for (const item of source.sources) target.sources.push(item)
  for (const item of source.images) target.images.push(item)
  for (const item of source.files) target.files.push(item)
}
const errorText = () =>
  uiText(
    '本地对话历史未能读取或保存。原始记录已保留，请检查磁盘后重试。',
    'Local chat history could not be read or saved. The original records are retained. Check your disk and retry.',
  )
function migrationWarning(skipped: MigrationLoss) {
  if (!skipped.sessions && !skipped.messages && !skipped.sources) return null
  return uiText(
    `旧历史中有 ${skipped.sessions} 个对话、${skipped.messages} 条消息和 ${skipped.sources} 个来源无法完整导入。其余记录可用，旧偏好中的原始数据已保留。`,
    `Could not fully import ${skipped.sessions} conversations, ${skipped.messages} messages and ${skipped.sources} sources. Other records are available. The original data remains in the legacy preference.`,
  )
}

export class ChatHistory {
  private cache = new Map<string, LocalChatSession>()
  private deleting = new Set<string>()
  private retained = new Map<string, number>()
  private listeners = new Set<() => void>()
  private jobs: Work[] = []
  private pendingStreams = new Map<string, { session: string; message: LocalChatMessage }>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private initializing?: Promise<void>
  private running?: Promise<void>
  private connection?: HistoryDatabase
  private initialized = false
  private closed = false
  private memory: boolean
  error: string | null = null
  warning: string | null = null
  activeSessionId: string | null = null
  listRevision = 0
  /** Suspend the connection-local journal if the user or the configured drive changes. */
  captureSync?: () => boolean
  constructor(
    readonly host: ZoteroLike,
    readonly prefs: LocalChatPreferenceStore,
    private open?: OpenHistoryConnection,
  ) {
    this.memory = isTest() && !open
    if (this.memory) {
      try {
        const raw = prefs.get(LOCAL_CHAT_PREF_KEY)
        if (typeof raw === 'string' && raw.trim()) {
          const { state: old, skipped } = inspectLegacyState(raw)
          this.warning = migrationWarning(skipped)
          this.cache = new Map(old.sessions.map((s) => [s.id, s]))
          this.activeSessionId = old.activeSessionId
        }
        this.initialized = true
      } catch {
        this.error = errorText()
      }
    }
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private changed(structural = true) {
    if (structural) this.listRevision++
    for (const callback of this.listeners) {
      try {
        callback()
      } catch {
        /* 一个关闭的视图不影响其他订阅。 */
      }
    }
  }
  private failed() {
    if (!this.error) {
      this.error = errorText()
      this.changed()
    }
  }
  private recovered() {
    if (this.error) {
      this.error = null
      this.changed()
    }
  }
  private async initialize() {
    let store: HistoryDatabase | undefined
    try {
      if (this.memory) throw new Error(errorText())
      store = new HistoryDatabase(await (this.open?.() ?? openChatDatabase(this.host)))
      await store.initialize()
      const db = store
      if (!(await db.meta('v1-import'))) {
        const raw = this.prefs.get(LOCAL_CHAT_PREF_KEY)
        let inspection: ReturnType<typeof inspectLegacyState> | null = null
        if (typeof raw === 'string' && raw.trim()) {
          try {
            inspection = inspectLegacyState(raw)
          } catch (error) {
            this.error = uiText(
              '无法读取旧版对话格式。原始偏好已保留，恢复备份后可重试。',
              'The legacy conversation format could not be read. The original preference is retained. Restore a backup and retry.',
            )
            this.changed()
            throw error
          }
        }
        const history = inspection?.state
        const legacyDigest = typeof raw === 'string' && raw.trim() ? await requestHash(raw) : ''
        let incompleteBodies = false
        const live = (this.host as ZoteroLike & { __jadenseMessageBodiesV1?: LegacyBodyCache })
          .__jadenseMessageBodiesV1
        if (history && live) {
          try {
            await live.flush?.()
          } catch {
            /* 原版缓存关闭不妨碍按条迁移磁盘正文。 */
          }
        }
        await db.db.executeTransaction(async () => {
          if (history) {
            for (const session of history.sessions) {
              await db.create(session)
              for (const entry of session.messages) {
                const imported = await localMessageBodies.importLegacy(entry, live)
                incompleteBodies ||= Boolean(entry.textRef && imported.textRef)
                await db.saveMessage(session.id, imported, true)
              }
              const sources: ChatSource[] = []
              for (const source of session.sources) {
                const imported = await localMessageBodies.importLegacy(source, live)
                incompleteBodies ||= Boolean(source.textRef && imported.textRef)
                sources.push(imported)
              }
              await db.saveSources(session.id, sources, true)
              for (const [table, expected] of [
                ['messages', session.messages],
                ['sources', session.sources],
              ] as const) {
                const rows = await db.db.execute('SELECT id FROM ' + table + ' WHERE session=:id', {
                  id: session.id,
                })
                const stored = new Set(rows.map((row) => String(row.getResultByName('id'))))
                if (expected.some((item) => !stored.has(item.id))) throw new Error('Incomplete chat migration')
              }
            }
            const stored = new Set(
              (await db.db.execute('SELECT id FROM sessions')).map((row) => String(row.getResultByName('id'))),
            )
            if (history.sessions.some((s) => !stored.has(s.id)))
              throw new Error('Incomplete conversation migration')
            await db.setMeta('active', history.activeSessionId ?? '')
            if (inspection && migrationWarning(inspection.skipped))
              await db.setMeta('migration-warning', JSON.stringify(inspection.skipped))
          }
          await db.setMeta('v1-import', '1')
          if (legacyDigest && inspection && !incompleteBodies && !migrationWarning(inspection.skipped)) await db.setMeta('v1-import-digest', legacyDigest)
        })
      }
      const warning = await db.meta('migration-warning')
      let digest = await db.meta('v1-import-digest')
      const legacy = this.prefs.get(LOCAL_CHAT_PREF_KEY)
      if (!warning && !digest && typeof legacy === 'string' && legacy.trim()) {
        try {
          // 已迁移旧版没有摘要标记：先保留原样 SQLite 副本，不重新导入或复活已删除会话。
          const inspection = inspectLegacyState(legacy)
          let complete = !migrationWarning(inspection.skipped)
          for (const session of inspection.state.sessions) {
            for (const body of [...session.messages, ...session.sources]) {
              if (body.textRef && (await localMessageBodies.importLegacy(body)).textRef) complete = false
            }
          }
          if (complete) {
            const checksum = await requestHash(legacy)
            await db.db.executeTransaction(async () => {
              await db.setMeta('v1-import-legacy-backup', legacy)
              await db.setMeta('v1-import-digest', checksum)
            })
            digest = checksum
          }
        } catch { /* 可选清理失败保留旧 Pref，不影响已迁移历史。 */ }
      }
      if (!warning && digest && typeof legacy === 'string' && await requestHash(legacy) === digest) {
        try { this.prefs.clear?.(LOCAL_CHAT_PREF_KEY) } catch { /* 已提交记录不受旧副本清理失败影响。 */ }
      }
      if (warning) {
        try {
          this.warning = migrationWarning(JSON.parse(warning))
        } catch {
          /* 迁移提示损坏不影响已经提交的会话。 */
        }
      }
      // 宿主意外退出后，保留已提交的部分正文，仅将残留的生成状态标为中断。
      await db.db.execute(
        "UPDATE messages SET data=json_set(data,'$.status','failed','$.interrupted',json('true')) WHERE json_extract(data,'$.status')='streaming'",
      )
      this.activeSessionId = (await db.meta('active')) || null
      if (this.activeSessionId) {
        const session = await db.load(this.activeSessionId)
        if (session) this.cache.set(session.id, session)
        else this.activeSessionId = null
      }
      this.connection = store
      this.initialized = true
      this.recovered()
      this.changed()
    } catch (error) {
      await store?.db.close().catch(() => {})
      this.failed()
      throw error
    }
  }
  async ready() {
    if (this.closed) throw new Error('Chat history is closed')
    if (this.initialized) return
    this.initializing ??= this.initialize().finally(() => {
      this.initializing = undefined
    })
    return this.initializing
  }
  private requireReady() {
    if (!this.initialized || this.closed)
      throw new Error(this.error ?? uiText('对话历史仍在加载。', 'Chat history is still loading.'))
  }
  private async drain(): Promise<void> {
    if (!this.jobs.length) return this.running
    if (!this.running) {
      this.running = (async () => {
        await this.ready()
        while (this.jobs.length) {
          if (this.captureSync && !this.captureSync()) {
            await this.connection!.db.execute('DELETE FROM wd_active')
            this.captureSync = undefined
          }
          await this.jobs[0](this.connection!)
          this.jobs.shift()
        }
        this.recovered()
      })()
        .catch((error) => {
          this.failed()
          throw error
        })
        .finally(() => {
          this.running = undefined
        })
    }
    await this.running
    if (this.jobs.length) await this.drain()
  }
  private enqueue(work: Work) {
    this.requireReady()
    if (this.memory) return
    this.jobs.push(work)
    void this.drain().catch(() => {})
  }
  private checkpoint() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    if (!this.pendingStreams.size) return
    const rows = Array.from(this.pendingStreams.values())
    this.pendingStreams.clear()
    this.enqueue((db) =>
      db.db.executeTransaction(async () => {
        for (const { session, message } of rows) await db.saveMessage(session, message)
      }),
    )
  }
  async flush() {
    await this.ready()
    this.checkpoint()
    await this.drain()
  }
  /** Join the repository write queue without retaining a failed sync job ahead of local edits.
   * Network I/O never runs in this callback. An edit arriving during import wins a retry. */
  async syncTransaction<T>(work: (db: HistoryDatabase, refresh: Set<string>) => Promise<T>): Promise<T> {
    await this.flush()
    let result!: T
    let failure: unknown
    this.enqueue(async db => {
      const refresh = new Set<string>()
      const revision = this.listRevision
      try {
        await db.db.executeTransaction(async () => {
          result = await work(db, refresh)
          if (refresh.size && (this.listRevision !== revision || [...refresh].some(id =>
            this.deleting.has(id) || this.cache.get(id)?.messages.some(m => m.status === 'streaming'))))
            throw new Error('CLOUD_LOCAL_EDIT')
        })
        for (const id of refresh) {
          const cached = this.cache.get(id)
          if (!cached) continue
          const current = await db.load(id)
          if (this.listRevision !== revision) continue
          if (current) {
            Object.assign(cached, current)
            cached.lastAttachment = current.lastAttachment
            cached.cloudMissing = current.cloudMissing
          } else {
            this.cache.delete(id)
            if (this.activeSessionId === id) this.activeSessionId = null
          }
        }
        if (refresh.size) this.changed()
      } catch (error) { failure = error }
    })
    await this.drain()
    if (failure) throw failure
    return result
  }
  async close() {
    if (this.closed) return
    await this.flush()
    await this.connection?.db.close()
    this.closed = true
    this.cache.clear()
    this.listeners.clear()
    const host = this.host as BoundHost
    if (host.__jadenseChatHistoryV2 === this) delete host.__jadenseChatHistoryV2
    if (byPreferences.get(this.prefs) === this) byPreferences.delete(this.prefs)
  }
  get isClosed() {
    return this.closed
  }
  snapshot(): LocalChatState {
    return { version: 1, activeSessionId: this.activeSessionId, sessions: Array.from(this.cache.values()) }
  }
  cached(id: string) {
    return this.cache.get(id)
  }
  retain(id: string) {
    this.retained.set(id, (this.retained.get(id) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const count = (this.retained.get(id) ?? 1) - 1
      if (count) this.retained.set(id, count)
      else this.retained.delete(id)
      this.trimCache()
    }
  }
  private remember(session: LocalChatSession) {
    this.cache.delete(session.id)
    this.cache.set(session.id, session)
    this.trimCache(session.id)
    return session
  }
  private trimCache(latest?: string) {
    if (!this.memory && this.cache.size > 12) {
      for (const [id, value] of this.cache) {
        if (this.cache.size <= 12) break
        if (
          id !== latest &&
          id !== this.activeSessionId &&
          !this.retained.has(id) &&
          !value.messages.some((m) => m.status === 'streaming')
        )
          this.cache.delete(id)
      }
    }
  }
  async load(id: string): Promise<LocalChatSession | null> {
    await this.ready()
    const cached = this.cache.get(id)
    if (cached) return this.remember(cached)
    if (this.memory) return null
    await this.drain()
    const revision = this.listRevision
    const session = await this.connection!.load(id)
    if (revision !== this.listRevision) return this.load(id)
    return session ? this.remember(session) : null
  }
  create(session: LocalChatSession, activate: boolean) {
    this.requireReady()
    if (this.cache.has(session.id)) return this.cache.get(session.id)!
    if (activate) this.activeSessionId = session.id
    this.remember(session)
    this.enqueue((db) =>
      db.db.executeTransaction(async () => {
        await db.create(session)
        if (activate) await db.setMeta('active', session.id)
      }),
    )
    this.changed()
    return session
  }
  select(id: string) {
    this.requireReady()
    if (this.deleting.has(id) || !this.cache.has(id) || this.activeSessionId === id) return
    this.activeSessionId = id
    this.enqueue((db) => db.setMeta('active', id))
    this.changed(false)
  }
  renameNow(id: string, title: string) {
    this.requireReady()
    const value = nonEmptyText(title, 80)
    if (!value) return
    const session = this.cache.get(id)
    if (session) session.title = value
    this.enqueue(async (db) => {
      await db.db.execute('UPDATE sessions SET title=:title WHERE id=:id', { id, title: value })
    })
    this.changed()
  }
  async rename(id: string, title: string) {
    await this.ready()
    this.renameNow(id, title)
    await this.flush()
  }
  append(id: string, message: LocalChatMessage) {
    this.requireReady()
    const s = this.cache.get(id)
    if (!s || this.deleting.has(id))
      throw new Error(uiText('请重新打开此对话以保存消息。', 'Reopen the conversation to save the message.'))
    const index = s.messages.findIndex((m) => m.id === message.id)
    if (index >= 0) s.messages[index] = message
    else s.messages.push(message)
    if (!this.memory && s.messages.length > 50) s.messages = s.messages.slice(-50)
    s.updatedAt = message.createdAt
    if (message.image || message.file) s.lastAttachment = { image: message.image, file: message.file }
    else if (message.cloudAttachment) s.lastAttachment = {}
    if (message.role === 'user') s.archivedAt = null
    this.enqueue((db) =>
      db.db.executeTransaction(async () => {
        await db.saveMessage(id, message)
        await db.db.execute(
          'UPDATE sessions SET updatedAt=:updatedAt' +
            (message.role === 'user' ? ',archivedAt=NULL' : '') +
            ' WHERE id=:id',
          { id, updatedAt: message.createdAt },
        )
      }),
    )
    this.changed()
  }
  update(id: string, msg: LocalChatMessage) {
    this.requireReady()
    const s = this.cache.get(id),
      index = s?.messages.findIndex((m) => m.id === msg.id) ?? -1
    if (!s || index < 0 || this.deleting.has(id)) return
    s.messages[index] = msg
    if (!this.memory) {
      this.pendingStreams.set(JSON.stringify([id, msg.id]), { session: id, message: msg })
      if (msg.status !== 'streaming') this.checkpoint()
      else this.timer ??= setTimeout(() => this.checkpoint(), 250)
    }
    if (msg.status !== 'streaming') this.changed()
  }
  updateSources(id: string, sources: ChatSource[], touch: boolean) {
    this.requireReady()
    const session = this.cache.get(id)
    if (!session || this.deleting.has(id)) return
    session.sources = sources
    const time = touch ? new Date().toISOString() : null
    if (time) session.updatedAt = time
    this.enqueue((db) =>
      db.db.executeTransaction(async () => {
        await db.saveSources(id, sources)
        if (time) await db.db.execute('UPDATE sessions SET updatedAt=:time WHERE id=:id', { id, time })
      }),
    )
    this.changed()
  }
  private mark(ids: string[], kind: 'pin' | 'archive', value: boolean) {
    this.requireReady()
    const stamp = value ? new Date().toISOString() : null
    for (const id of ids) {
      const s = this.cache.get(id)
      if (!s) continue
      if (kind === 'pin') {
        if (!s.archivedAt) s.pinnedAt = stamp
      } else {
        s.archivedAt = stamp
        if (value) s.pinnedAt = null
      }
    }
    this.enqueue((db) =>
      db.db.executeTransaction(async () => {
        const sql =
          kind === 'pin'
            ? 'UPDATE sessions SET pinnedAt=:stamp WHERE id=:id AND archivedAt IS NULL'
            : 'UPDATE sessions SET archivedAt=:stamp' + (value ? ',pinnedAt=NULL' : '') + ' WHERE id=:id'
        for (const id of ids) await db.db.execute(sql, { stamp, id })
      }),
    )
    this.changed()
  }
  async setPinned(ids: string[], pinned: boolean) {
    await this.ready()
    this.mark(ids, 'pin', pinned)
    await this.flush()
  }
  async setArchived(ids: string[], archived: boolean) {
    await this.ready()
    this.mark(ids, 'archive', archived)
    await this.flush()
  }
  deleteNow(ids: string[]) {
    this.requireReady()
    this.checkpoint()
    const candidates = refs()
    const targets = new Set(ids)
    for (const id of targets) this.deleting.add(id)
    const finish = () => {
      for (const id of targets) {
        this.deleting.delete(id)
        this.cache.delete(id)
      }
      if (this.activeSessionId !== null && targets.has(this.activeSessionId)) this.activeSessionId = null
      this.changed()
    }
    if (this.memory) {
      for (const id of targets) {
        const s = this.cache.get(id)
        if (s) mergeRefs(candidates, this.memoryRefs([s]))
      }
      finish()
      return candidates
    }
    this.enqueue(async (db) => {
      const deleted = refs()
      await db.db.executeTransaction(async () => {
        for (const id of targets) {
          mergeRefs(deleted, await db.references(id))
          await db.db.execute('DELETE FROM sessions WHERE id=:id', { id })
          await db.db.execute('DELETE FROM metadata WHERE name=:name', { name: 'cloud-missing:' + id })
          await db.db.execute("UPDATE metadata SET value='' WHERE name='active' AND value=:id", { id })
        }
      })
      finish()
      mergeRefs(candidates, deleted)
      if (deleted.images.length || deleted.files.length || deleted.sources.length) {
        try {
          await pruneDeletedChatAssets(deleted, await db.references(), this.host)
        } catch {
          /* 清理失败仍保留附件。 */
        }
      }
    })
    return candidates
  }
  async remove(ids: string[]) {
    await this.ready()
    const candidates = this.deleteNow(ids)
    await this.flush()
    return candidates
  }
  private memoryRefs(sessions: LocalChatSession[]) {
    const result = refs()
    for (const s of sessions) {
      result.sources.push(...s.sources.filter((source) => source.document))
      for (const m of s.messages) {
        if (m.image) result.images.push(m.image)
        if (m.file) result.files.push(m.file)
      }
    }
    return result
  }
  async references() {
    await this.flush()
    return this.memory ? this.memoryRefs([...this.cache.values()]) : this.connection!.references()
  }
  async messages(id: string, q: MessageQuery = {}): Promise<MessagePage> {
    await this.flush()
    if (!this.memory) return this.connection!.messages(id, q)
    const rows = this.cache.get(id)?.messages ?? [],
      n = pageSize(q.limit),
      anchor = q.around ?? q.before ?? q.after
    const index = anchor ? rows.findIndex((m) => m.id === anchor) : -1
    if (anchor && index < 0) return { items: [], before: null, after: null }
    const end = q.before
      ? index
      : q.after || q.first
        ? Math.min(rows.length, index + 1 + n)
        : q.around
          ? Math.min(rows.length, Math.max(0, index - Math.floor(n / 2)) + n)
          : rows.length
    const start = q.after || q.first ? index + 1 : Math.max(0, end - n)
    const items = rows.slice(start, end)
    return {
      items,
      before: start > 0 ? (items[0]?.id ?? null) : null,
      after: end < rows.length ? (items.at(-1)?.id ?? null) : null,
    }
  }
  async requestMessages(
    id: string,
    budget: number,
    cost: (message: LocalChatMessage) => number = (m) => m.text.length,
    signal?: AbortSignal,
    opening = 0,
  ) {
    const result: LocalChatMessage[] = []
    let before: string | undefined,
      remaining = Math.max(1, budget)
    do {
      signal?.throwIfAborted()
      const page = await this.messages(id, { before, limit: 32 })
      signal?.throwIfAborted()
      for (let i = page.items.length - 1; i >= 0; i--) {
        const row = page.items[i]
        if (row.status !== 'complete' || !row.text.trim()) continue
        result.push(row)
        remaining -= Math.max(1, cost(row))
        if (remaining <= 0) break
      }
      before = page.before ?? undefined
    } while (before && remaining > 0)
    result.reverse()
    // 超长会话只多取开头一小页，保留研究目标和术语约定，无需加载整个数据库。
    if (opening && remaining <= 0) {
      const page = await this.messages(id, { first: true, limit: opening })
      signal?.throwIfAborted()
      const seen = new Set(result.map(row => row.id))
      const earlier = page.items.filter(row => !seen.has(row.id) && row.status === 'complete' && row.text.trim())
      return earlier.concat(result)
    }
    return result
  }
  async list(q: HistoryQuery = {}): Promise<{ items: ChatSessionSummary[]; nextCursor: string | null }> {
    await this.ready()
    await this.drain()
    q.signal?.throwIfAborted()
    if (!this.memory) return this.connection!.list(q)
    const term = q.query?.trim().toLowerCase(),
      cursor = readCursor(q.cursor),
      n = pageSize(q.limit)
    const rows: ChatSessionSummary[] = []
    for (const s of this.cache.values()) {
      if (q.scope === 'archived' ? !s.archivedAt : q.scope !== 'all' && s.archivedAt) continue
      if (q.scope === 'pinned' && !s.pinnedAt) continue
      if (
        q.libraryID !== undefined &&
        q.itemKey &&
        !s.sources.some((src) => src.kind === 'file' && src.libraryID === q.libraryID && src.itemKey === q.itemKey)
      )
        continue
      const hit =
        term && !q.titleOnly && !s.title.toLowerCase().includes(term)
          ? [...s.messages].reverse().find((m) => m.text.toLowerCase().includes(term))
          : null
      if (term && !s.title.toLowerCase().includes(term) && !hit) continue
      rows.push({
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        pinnedAt: s.pinnedAt ?? null,
        archivedAt: s.archivedAt ?? null,
        messageCount: s.messages.length,
        snippet: hit?.text.slice(0, 100) ?? '',
        matchedMessageId: hit?.id ?? null,
      })
    }
    const key = (s: ChatSessionSummary) => [s.pinnedAt ?? '', s.updatedAt, s.id]
    function compare(a: string[], b: string[]) {
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? 1 : -1
      return 0
    }
    const sorted = rows
      .filter((s) => !cursor || compare(key(s), cursor) > 0)
      .sort((a, b) => compare(key(a), key(b)))
    const items = sorted.slice(0, n)
    return { items, nextCursor: sorted.length > n ? cursorOf(items[items.length - 1]) : null }
  }
}

/** 各 bundle 都把同一宿主对象映射回同步适配层。仅 Vitest 允许无宿主内存适配。 */
const byPreferences = new WeakMap<object, ChatHistory>()
type BoundHost = ZoteroLike & { __jadenseChatHistoryV2?: ChatHistory }
export function chatHistory(host: ZoteroLike): ChatHistory {
  const shared = host as BoundHost,
    prefs = host.Prefs
  if (!prefs) throw new Error('Local chat preferences unavailable')
  const previous = shared.__jadenseChatHistoryV2 ?? byPreferences.get(prefs)
  const history = (shared.__jadenseChatHistoryV2 =
    previous && !previous.isClosed ? previous : new ChatHistory(host, prefs))
  byPreferences.set(prefs, history)
  return history
}
export function historyForPreferences(prefs: LocalChatPreferenceStore): ChatHistory {
  const known = byPreferences.get(prefs)
  if (known && !known.isClosed) return known
  const host = (globalThis as { Zotero?: ZoteroLike }).Zotero
  if (host?.Prefs === prefs) return chatHistory(host)
  if (!isTest()) throw new Error('Chat history has not been initialized')
  return chatHistory({ Prefs: prefs })
}
