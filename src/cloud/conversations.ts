import type { LocalChatMessage, LocalChatSession } from '@/chat/chat-history-model'
import type { ChatSource } from '@/chat/research-context'
import { collectSourceForItem } from '@/zotero/research-context'
import type { ZoteroLike } from '@/zotero/runtime'
import { uiText } from '@/zotero/ui-preferences'
import { field, type Journal, type LocalCloud } from './journal'
import { type Chat, type PortableMessage, type Ref, chat, delta, same } from './records'
import { CloudError, fingerprint, requireCloud, uuid } from './vault'

async function load(store: Journal, id: string) {
  const session = await store.db.load(id)
  if (!session) return null
  const rows: LocalChatMessage[] = []
  let after: string | undefined
  do {
    const page = await store.db.messages(id, { first: !after, after, limit: 100 })
    rows.push(...page.items)
    after = page.after ?? undefined
  } while (after)
  return { ...session, messages: rows }
}

function portable(m: LocalChatMessage): PortableMessage {
  const attachment = m.file ? 'file' : m.image ? 'image' : m.cloudAttachment
  const citations = m.evidence?.entries.filter(e => !e.uploadId).map(e => ({
    key: e.source.itemKey, page: e.pageIndex, label: e.pageLabel, marker: e.id,
  })) ?? m.cloudCitations
  return {
    id: m.id, role: m.role, text: m.text, at: m.createdAt,
    ...(attachment ? { attachment } : {}), ...(citations?.length ? { citations } : {}),
  }
}

function completed(messages: LocalChatMessage[], index: number) {
  const m = messages[index], next = messages[index + 1]
  return m.status === 'complete' && (m.role !== 'user' || next?.role === 'assistant' && next.status === 'complete')
}

type Skipped = 'group' | 'incomplete' | 'missing' | 'unsupported'
function projectLocal(session: LocalChatSession, library: number, missing: Ref[]): Chat | Skipped {
  const refs: Ref[] = []
  for (const source of session.sources) {
    if (source.libraryID !== library || (source.parentItem && source.parentItem.libraryID !== library)) return 'group'
    refs.push({ key: source.itemKey, ...(source.parentItem ? { parent: source.parentItem.itemKey } : {}),
      kind: source.kind, ...(source.pageIndex !== undefined ? { page: source.pageIndex } : {}) })
  }
  for (const ref of missing) if (!refs.some(x => same(x, ref))) refs.push(ref)
  const messages: PortableMessage[] = []
  for (const [i, m] of session.messages.entries()) {
    if (m.textRef) return 'missing'
    if (m.status === 'streaming') return 'incomplete'
    if ((m.research && m.research.source.libraryID !== library)
      || m.reading?.sources.some(s => s.source.libraryID !== library)
      || m.evidence?.entries.some(e => !e.uploadId && e.source.libraryID !== library)) return 'group'
    // Ignore the pair if the answer never completed, including a persisted crash placeholder.
    if (!completed(session.messages, i)) continue
    messages.push(portable(m))
  }
  if (!messages.length) return 'incomplete'
  const value: Chat = { kind: 'chat', title: session.title, created: session.createdAt,
    pin: session.pinnedAt ?? null, archive: session.archivedAt ?? null, refs, messages }
  return chat.safeParse(value).success ? value : 'unsupported'
}

export type Preview = { eligible: { id: string; title: string }[]; skipped: number; reasons: Record<Skipped, number> }

export async function preview(local: LocalCloud, library: number): Promise<Preview> {
  const result: Preview = { eligible: [], skipped: 0, reasons: { group: 0, incomplete: 0, missing: 0, unsupported: 0 } }
  const ids = await local.run(async db => (await db.query(
    'SELECT id FROM sessions WHERE id NOT IN (SELECT local FROM wd_links WHERE scope=:scope) ORDER BY updatedAt DESC',
  )).map(row => field(row, 'id')))
  for (const id of ids) {
    const session = await local.run(db => load(db, id))
    const projection = session ? projectLocal(session, library, []) : 'missing'
    if (typeof projection === 'string') {
      result.skipped++
      result.reasons[projection]++
    } else result.eligible.push({ id, title: projection.title })
  }
  return result
}

export async function enroll(local: LocalCloud, ids: string[]) {
  for (const id of ids) {
    const entity = (await fingerprint(local.scope + '/' + id)).slice(0, 32)
    await local.run(async db => {
      await db.query('INSERT OR IGNORE INTO wd_links(scope,entity,local,dirty) SELECT :scope,:entity,id,1 FROM sessions WHERE id=:id',
        { entity: await db.link(entity) ? uuid() : entity, id })
    })
  }
}

async function resolve(host: ZoteroLike, library: number, ref: Ref) {
  try {
    if (ref.kind === 'quote') return null
    const items = host.Items as (ZoteroLike['Items'] & { getByLibraryAndKeyAsync?(id: number, key: string): Promise<unknown> })
    const item = await (items?.getByLibraryAndKeyAsync?.(library, ref.key) ?? items?.getByLibraryAndKey?.(library, ref.key)) as
      { id: number; libraryID: number; key: string; deleted?: boolean; fileExists?(): Promise<boolean> } | null
    if (!item || item.deleted || item.libraryID !== library || item.key !== ref.key) return null
    if (ref.kind === 'file' && item.fileExists && !await item.fileExists()) return null
    const source = await collectSourceForItem(host, item.id, { includeText: false })
    if (!source || source.libraryID !== library || source.itemKey !== ref.key || source.kind !== ref.kind
      || ref.parent && source.parentItem?.itemKey !== ref.parent) return null
    if (ref.page !== undefined) source.pageIndex = ref.page
    return source
  } catch { return null }
}

function toLocal(m: PortableMessage): LocalChatMessage {
  return {
    id: m.id, createdAt: m.at, role: m.role, text: m.text, status: 'complete',
    ...(m.attachment ? { cloudAttachment: m.attachment } : {}),
    ...(m.citations ? { cloudCitations: m.citations } : {}),
  }
}

async function putChat(db: Journal, host: ZoteroLike, id: string, value: Chat, entity: string,
  old: LocalChatSession | null, refresh: Set<string>, origin: LocalChatSession | null = old) {
  const messages = value.messages
  requireCloud(messages.length)
  const sources: ChatSource[] = [], missing: Ref[] = []
  for (const ref of value.refs) {
    const local = origin?.sources.find(s => s.kind === ref.kind && s.itemKey === ref.key && s.libraryID === host.Libraries?.userLibraryID
      && s.pageIndex === ref.page && s.parentItem?.itemKey === ref.parent)
    const found = local ?? await resolve(host, Number(host.Libraries?.userLibraryID), ref)
    if (found) sources.push(found)
    else missing.push(ref)
  }
  await db.write('refs:' + entity, missing)
  if (missing.some(ref => ref.kind !== 'quote')) await db.write('repair:' + entity, true)
  else await db.query('DELETE FROM wd_meta WHERE scope=:scope AND name=:name', { name: 'repair:' + entity })
  const updatedAt = messages.at(-1)!.at
  const metadata = { id, title: value.title, createdAt: value.created, updatedAt,
    pinnedAt: value.archive ? null : value.pin, archivedAt: value.archive }
  if (!old) await db.db.create({ ...metadata, messages: [], sources: [] })
  else await db.query('UPDATE sessions SET title=:title,updatedAt=:updatedAt,pinnedAt=:pinnedAt,archivedAt=:archivedAt WHERE id=:id',
    { id, title: value.title, updatedAt, pinnedAt: metadata.pinnedAt, archivedAt: value.archive })
  const unavailable = [...new Set(missing.map(ref => ref.key))]
  if (!same(unavailable, old?.cloudMissing ?? [])) {
    await db.db.setMeta('cloud-missing:' + id, unavailable.join(','))
    refresh.add(id)
  }
  const previous = new Map(origin?.messages.map(m => [m.id, m]))
  const desired = new Set(messages.map(m => m.id))
  const replace = old?.messages.some((m, i) => completed(old.messages, i) && !desired.has(m.id))
  if (replace) await db.query('DELETE FROM messages WHERE session=:id', { id })
  for (const m of messages) {
    const before = previous.get(m.id)
    const keep = before && same(portable(before), m)
    if (!old || !keep || replace) {
      await db.db.saveMessage(id, keep ? before! : toLocal(m))
      refresh.add(id)
    }
  }
  if (replace) for (const [i, m] of old!.messages.entries()) {
    if (!desired.has(m.id) && !completed(old!.messages, i)) await db.db.saveMessage(id, m)
  }
  if (!same(sources, old?.sources)) await db.db.saveSources(id, sources)
  if (!old || replace || old.title !== value.title || !same(sources, old.sources)
    || messages.some(m => !previous.has(m.id)) || old.archivedAt !== value.archive || old.pinnedAt !== value.pin) refresh.add(id)
}

export async function reconcileChats(local: LocalCloud) {
  const host = local.history.host, library = Number(host.Libraries?.userLibraryID)
  requireCloud(library > 0, 'account')
  const entities = await local.run(async db => (await db.query(
    "SELECT x.entity FROM (SELECT entity FROM wd_links WHERE scope=:scope AND dirty>0 UNION SELECT substr(name,instr(name,':')+1) AS entity FROM wd_meta " +
    "WHERE scope=:scope AND (name LIKE :apply OR name LIKE :repair) AND name<>:cmd) x " +
    "LEFT JOIN wd_links l ON l.scope=:scope AND x.entity=l.entity ORDER BY l.local IS NULL",
    { apply: 'apply:%', repair: 'repair:%', cmd: 'apply:' + '0'.repeat(32) },
  )).map(row => field(row, 'entity')))
  let skipped = 0
  for (const entity of entities) {
    await local.run(async (db, refresh) => {
      const link = await db.link(entity)
      const id = link?.local ?? 'jdav-' + entity
      const old = await load(db, id)
      if (!link) requireCloud(!old, 'changed')
      if (link && !old && link.dirty !== 2 && link.value) throw new CloudError('changed')
      const incoming = await db.read('apply:' + entity, false)
      const previousRefs = await db.read<Ref[]>('refs:' + entity, [])
      let current = link?.value ?? null
      if (link && (link.dirty === 1 || link.dirty === -1)) {
        const projection = old && projectLocal(old, library, previousRefs)
        if (!projection || typeof projection === 'string') {
          skipped++
          if (!incoming) await db.save(entity, id, link, -1)
          return
        }
        current = projection
      }
      if (link?.dirty === 2) {
        current = null
        if (!incoming && !link.value && !link.heads.length) {
          await db.query('DELETE FROM wd_links WHERE scope=:scope AND entity=:entity', { entity })
          return
        }
      }
      if (!incoming && !previousRefs.length && link && same(current, link.value)) {
        await db.save(entity, id, link)
        return
      }
      let versions = await db.versions(entity)
      const deleted = incoming && versions.project().value === null
      if (link?.dirty && !deleted && !same(current, link.value)) {
        const base = link.heads.length ? versions.read(link.heads[0]) : null
        const edit = delta(entity, link.heads, current, base)
        await db.log(edit, 'chat', true)
        versions = await db.versions(entity)
      }
      const state = versions.project()
      const value = state.value
      requireCloud(!value || value.kind === 'chat')
      // Do not re-export projections. The flag and all imported rows share this transaction.
      await db.query('UPDATE wd_active SET enabled=0')
      if (!value) {
        if (old) {
          // Detach from the synchronized identity before archiving. A later explicit enrollment
          // creates a new identity. No remote deletion prunes a local PDF or attachment.
          const prefix = uiText('conversations.recovery')
          await db.query('UPDATE sessions SET title=:title,archivedAt=:time,pinnedAt=NULL WHERE id=:id',
            { id, title: (prefix + old.title).slice(0, 80), time: new Date().toISOString() })
          refresh.add(id)
        }
        await db.query('DELETE FROM wd_meta WHERE scope=:scope AND name=:name', { name: 'repair:' + entity })
        await db.save(entity, 'removed-' + entity, state)
      } else {
        requireCloud(value.kind === 'chat')
        for (const copy of state.copies) {
          if (await db.link(copy.rev)) continue
          const fork = 'jdav-' + copy.rev
          requireCloud(!await db.db.load(fork), 'changed')
          // A later edit can merge the original tips. Persist the fork independently so a new
          // computer can reconstruct it even then. Every peer derives the same first revision.
          const chat = { ...copy.chat, title: ('⑂ ' + copy.chat.title).slice(0, 80) }
          const rev = (await fingerprint('branch/' + copy.rev)).slice(0, 32)
          await db.log({ ...delta(copy.rev, [], chat), rev }, 'chat', true)
          await putChat(db, host, fork, chat, copy.rev, null, refresh, old)
          await db.save(copy.rev, fork, { value: chat, heads: [rev] })
          if ((await db.versions(copy.rev)).project().heads[0] === rev) await db.done(copy.rev)
        }
        if (!same(value, current) || previousRefs.length) await putChat(db, host, id, value, entity, old, refresh)
        await db.save(entity, id, state)
      }
      await db.done(entity)
      await db.query('UPDATE wd_active SET enabled=1')
    })
  }
  return skipped
}
