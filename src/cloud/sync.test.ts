import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import { ChatHistory } from '@/chat/chat-history-repository'
import type { HistoryConnection } from '@/chat/chat-history-database'
import type { LocalChatMessage } from '@/chat/chat-history-model'
import { CHAT_QUICK_COMMANDS_PREF_KEY, readChatQuickCommands } from '@/zotero/chat-quick-commands'
import { LocalCloud } from './journal'
import { reconcileChats, enroll, preview } from './conversations'
import { reconcileCommands } from './commands'
import { discoverSpace, Remote } from './transport'
import { CapsuleDrive, capsuleFormat } from './capsule'
import { CloudError, pack, spaceFiles, uuid, type SpaceFiles } from './vault'
import type { Drive } from './webdav'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const time = '2026-05-01T10:00:00.000Z'
const open: ChatHistory[] = []
afterEach(async () => { for (const history of open.splice(0)) await history.close() })

class Disk implements Drive {
  dirs = new Set<string>()
  data = new Map<string, Uint8Array>()
  interrupt = false
  async mkdir(path: string) { this.dirs.add(path) }
  async list(path: string) {
    if (!this.dirs.has(path)) return null
    return [...this.dirs, ...this.data.keys()].filter(x => x.startsWith(path) && x !== path)
      .map(x => x.slice(path.length).replace(/\/$/, '')).filter(x => !x.includes('/'))
  }
  async read(path: string) { return this.data.get(path)?.slice() ?? null }
  async put(path: string, content: Uint8Array) {
    if (!this.dirs.has(path.slice(0, path.lastIndexOf('/') + 1))) throw new Error('missing parent')
    if (this.data.has(path)) throw new CloudError('changed')
    this.data.set(path, content.slice())
    if (this.interrupt) { this.interrupt = false; throw new CloudError('offline') }
  }
  async remove(path: string) { this.data.delete(path) }
}

async function device(disk: Drive, vault: SpaceFiles, libraryID: number) {
  const prefs = new Map<string, unknown>()
  const sql = new DatabaseSync(':memory:')
  const connection: HistoryConnection = {
    async execute(statement, params) {
      const query = sql.prepare(statement)
      const rows = params ? query.all(params) : query.all()
      return rows.map((row: Record<string, unknown>) => ({ getResultByName: (key: string) => row[key] }))
    },
    async executeTransaction(work) {
      sql.exec('BEGIN IMMEDIATE')
      try { const r = await work(); sql.exec('COMMIT'); return r }
      catch (e) { sql.exec('ROLLBACK'); throw e }
    },
    async close() { sql.close() },
  }
  const items = new Map<string, { id: number; libraryID: number; key: string }>()
  const host = {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, value: unknown) => { prefs.set(key, value) },
      clear: (key: string) => { prefs.delete(key) },
    },
    Libraries: { userLibraryID: libraryID },
    Items: {
      getByLibraryAndKey: (library: number, key: string) => library === libraryID ? items.get(key) : undefined,
      get: (id: number) => [...items.values()].find(item => item.id === id),
    },
  }
  const history = new ChatHistory(host, host.Prefs, async () => connection)
  open.push(history)
  await history.ready()
  const local = new LocalCloud(history, vault.space, () => {})
  const remote = new Remote(disk, vault, '345', uuid())
  async function sync(commands = false) {
    await remote.verify()
    await remote.pull('chat', local)
    const skipped = await reconcileChats(local)
    await remote.push('chat', local)
    if (commands) {
      await remote.pull('commands', local)
      await reconcileCommands(local)
      await remote.push('commands', local)
    }
    return skipped
  }
  const start = (id = 'local') => history.create({ id, title: id, createdAt: time, updatedAt: time, messages: [], sources: [] }, true)
  const pair = (id: string, text: string, status: LocalChatMessage['status'] = 'complete') => {
    history.append(id, { role: 'user', id: uuid(), text: 'q-' + text, createdAt: time, status: 'complete' })
    const answer = { role: 'assistant' as const, id: uuid(), text, status, createdAt: time }
    history.append(id, answer)
    return answer
  }
  const list = async () => (await history.list({ scope: 'all' })).items
  function setCommands(...values: string[]) {
    const commands = values.map(content => ({ id: content.split('-')[0], name: content, content, createdAt: time, updatedAt: time }))
    prefs.set(CHAT_QUICK_COMMANDS_PREF_KEY, JSON.stringify({ version: 1, commands }))
  }
  function commands() { return readChatQuickCommands(host).filter(c => !c.id.startsWith('preset-')).map(c => c.content) }
  return { history, local, remote, sync, list, start, pair, setCommands, commands, items }
}

async function fixture() {
  const disk = new Disk()
  const vault = await spaceFiles('345', await discoverSpace(disk, '345'))
  const a = await device(disk, vault, 1)
  const b = await device(disk, await spaceFiles('345', await discoverSpace(disk, '345')), 7)
  await a.local.start()
  await b.local.start()
  return { disk, vault, a, b }
}

describe('WebDAV replication with independent SQLite stores', () => {
  it('keeps ZIP discovery, multipart retries, commands and cleanup inside the capsule directory', async () => {
    const disk = new Disk()
    const put = disk.put.bind(disk)
    disk.put = async (path, data) => {
      if (!path.startsWith('v3/') || !path.endsWith('.zip')) throw new CloudError('filetype')
      await put(path, data)
    }
    const connect = async (library: number) => {
      expect(await capsuleFormat(disk, '345')).toBe('zip')
      const drive = new CapsuleDrive(disk)
      return device(drive, await spaceFiles('345', await discoverSpace(drive, '345')), library)
    }
    const a = await connect(1)
    await a.local.start()
    const body = '同步📖'.repeat(86000)
    a.start(); a.pair('local', body)
    a.setCommands('sample')
    disk.interrupt = true
    await expect(a.sync(true)).rejects.toMatchObject({ code: 'offline' })
    await a.sync(true)
    expect([...disk.data.keys()].some(p => p.endsWith('/1.zip'))).toBe(true)
    const b = await connect(2)
    await b.local.start()
    await b.sync(true); await b.sync(true)
    const rows = await b.list()
    expect(rows).toHaveLength(1)
    expect((await b.history.load(rows[0].id))!.messages[1].text).toBe(body)
    expect(b.commands()).toEqual(['sample'])
    await a.remote.retire()
    expect([...disk.data.keys()]).toEqual([expect.stringMatching(/\/retired\.zip$/)])
    await expect(b.sync()).rejects.toMatchObject({ code: 'missing' })
  }, 20000)

  it('retains existing binary spaces and stops when both formats claim the same account', async () => {
    const disk = new Disk()
    const original = await discoverSpace(disk, '345')
    expect(await capsuleFormat(disk, '345')).toBe('binary')
    expect(await capsuleFormat(disk, '567')).toBe('zip')
    await discoverSpace(new CapsuleDrive(disk), '567')
    expect(await capsuleFormat(disk, '345')).toBe('binary')
    await discoverSpace(new CapsuleDrive(disk), '345')
    await expect(capsuleFormat(disk, '345')).rejects.toMatchObject({ code: 'changed' })
    expect(await discoverSpace(disk, '345')).toBe(original)
  })

  it('converges on a single space when devices first connect concurrently and separates Zotero accounts', async () => {
    const disk = new Disk()
    const [first, second] = await Promise.all([discoverSpace(disk, '345'), discoverSpace(disk, '345')])
    expect(first).toBe(second)
    const other = await discoverSpace(disk, '567')
    expect(other).not.toBe(first)
    await new Remote(disk, await spaceFiles('345', first), '345', uuid()).retire()
    await new Remote(disk, await spaceFiles('567', other), '567', uuid()).verify()
  })

  it('does not replace a damaged, unsupported or foreign space header during setup', async () => {
    const { disk, vault } = await fixture()
    for (const [code, data] of [
      ['invalid', new Uint8Array([1])],
      ['unsupported', await pack(vault.header, { v: 3, owner: '345', space: uuid() })],
      ['account', await pack(vault.header, { v: 2, owner: '567', space: uuid() })],
    ] as const) {
      disk.data.set(vault.header, data)
      await expect(discoverSpace(disk, '345')).rejects.toMatchObject({ code })
      expect(disk.data.get(vault.header)).toEqual(data)
    }
  })

  it('keeps already connected legacy devices encrypted and separate from new sign-ins', async () => {
    const disk = new Disk()
    const files = await spaceFiles('345', uuid(), 'd'.repeat(64))
    for (const dir of ['', 'chat/', 'chat/writers/', 'commands/', 'commands/writers/']) await disk.mkdir(files.root + dir)
    await disk.put(files.header, await files.seal('space.bin', { v: 1, owner: '345' }))
    const old = await device(disk, files, 1)
    await old.local.start()
    old.start(); old.pair('local', 'private-history')
    await old.sync()
    const current = await device(disk, await spaceFiles('345', await discoverSpace(disk, '345')), 7)
    await current.local.start()
    await current.sync()
    expect(await current.list()).toEqual([])
    for (const bytes of disk.data.values()) expect(new TextDecoder().decode(bytes)).not.toContain('private-history')
    await current.remote.retire()
    await old.sync()
    expect((await old.list())[0].messageCount).toBe(2)
  })

  it('requires selection for prior history and omits groups, failed turns and in-flight answers', async () => {
    const { a, b } = await fixture()
    await a.local.stop()
    a.start('existing'); a.pair('existing', 'completed')
    a.pair('existing', 'error', 'failed')
    await a.local.start()
    a.start('mixed'); a.pair('mixed', 'private')
    a.history.updateSources('mixed', [{ id: 's', itemID: 1, itemKey: 'ABCD1234', libraryID: 11, title: 't', kind: 'item', text: 'x' }], false)
    a.start(); const answer = a.pair('local', 'partial', 'streaming')
    expect(await a.sync()).toBe(2)
    await b.sync()
    expect(await b.list()).toHaveLength(0)
    const report = await preview(a.local, 1)
    expect(report.eligible.map(c => c.id)).toEqual(['existing'])
    await enroll(a.local, ['existing'])
    a.history.update('local', { ...answer, status: 'complete', text: 'done' })
    await a.sync(); await b.sync()
    const rows = await b.list()
    expect(rows.map(s => s.title).sort()).toEqual(['existing', 'local'])
    expect(rows.map(s => s.messageCount)).toEqual([2, 2])
  })

  it('sends full paged history once and only the changed suffix thereafter, retaining local active state', async () => {
    const { a, b, disk, vault } = await fixture()
    a.start()
    for (let i = 0; i < 76; i++) a.pair('local', '中文机密' + i)
    await a.history.setPinned(['local'], true)
    await a.sync(); await b.sync()
    const [row] = await b.list()
    expect(row.messageCount).toBe(152)
    expect(row.pinnedAt).toBeTruthy()
    expect(b.history.activeSessionId).toBeNull()
    expect((await b.history.messages(row.id, { first: true })).items[1].text).toBe('中文机密0')
    await b.history.load(row.id)
    a.pair('local', 'next')
    await a.history.rename('local', 'edited')
    await a.history.setArchived(['local'], true)
    await a.sync(); await b.sync()
    const loaded = b.history.cached(row.id)!
    expect(loaded.title).toBe('edited')
    expect(loaded.messages.at(-1)?.text).toBe('next')
    expect(loaded.archivedAt).toBeTruthy()
    expect(loaded.pinnedAt).toBeNull()
    const files = [...disk.data].filter(([key]) => key.includes('/writers/'))
    expect(files).toHaveLength(2)
    expect(new TextDecoder().decode(files[0][1])).toContain('中文机密0')
    const [path, body] = files[1]
    expect(await vault.open(path.split(vault.space + '/')[1], body)).toMatchObject({ edits: [{ skip: 152 }] })
    await a.local.start(); await b.local.start(); await b.sync(); await a.sync()
    expect(disk.data.size).toBe(3)
  })

  it('projects only reference keys and locators, retries missing papers and resolves local numeric IDs', async () => {
    const { a, b, disk, vault } = await fixture()
    a.start()
    const answer = a.pair('local', 'completed')
    a.history.updateSources('local', [{ id: 'source', itemID: 834, itemKey: 'ABCD1234', libraryID: 1, title: 'private title',
      citation: 'raw citation', kind: 'item', text: 'unexported abstract' }], false)
    a.history.update('local', { ...answer, evidence: { entries: [{ source: { itemKey: 'ABCD1234', libraryID: 1, itemID: 834, title: 'private title' },
      pageIndex: 3, pageLabel: '4', id: 's1b1', sourceNumber: 1, quote: 'verbatim', rects: [] }] } })
    await a.sync()
    const [path, bytes] = [...disk.data].find(([p]) => p.includes('/writers/'))!
    const packet = await vault.open(path.split(vault.space + '/')[1], bytes)
    expect(JSON.stringify(packet)).not.toMatch(/libraryID|itemID|unexported|private title|verbatim|raw citation/)
    await b.sync()
    const [row] = await b.list()
    const chat = (await b.history.load(row.id))!
    expect(chat.sources).toHaveLength(0)
    expect(chat.cloudMissing).toEqual(['ABCD1234'])
    expect(chat.messages.at(-1)?.cloudCitations?.[0]).toMatchObject({ page: 3, key: 'ABCD1234' })
    b.items.set('ABCD1234', { id: 219, key: 'ABCD1234', libraryID: 7 })
    await b.sync()
    expect(chat.sources[0]).toMatchObject({ libraryID: 7, itemID: 219, itemKey: 'ABCD1234' })
    expect(chat.cloudMissing).toBeUndefined()
    expect(disk.data.size).toBe(2)
  })

  it('keeps both divergent offline replies, without multiplying forks on replay', async () => {
    const { a, b, disk, vault } = await fixture()
    a.start(); a.pair('local', 'common')
    await a.sync(); await b.sync()
    const [row] = await b.list()
    await b.history.load(row.id)
    a.pair('local', 'left'); b.pair(row.id, 'right')
    await a.sync(); await b.sync(); await a.sync(); await b.sync()
    for (const instance of [a, b]) {
      const rows = await instance.list()
      const replies = await Promise.all(rows.map(async r => (await instance.history.load(r.id))!.messages.at(-1)?.text))
      expect(replies.sort()).toEqual(['left', 'right'])
    }
    await a.history.rename('local', 'renamed after conflict')
    await a.sync()
    const third = await device(disk, vault, 5)
    await third.local.start(); await third.sync()
    expect(await third.list()).toHaveLength(2)
    expect((await third.list()).map(r => r.title)).toContain('renamed after conflict')
  })

  it('retains a detached local recovery after remote deletion during offline edits', async () => {
    const { a, b } = await fixture()
    a.start(); a.pair('local', 'common')
    await a.sync(); await b.sync()
    const [row] = await b.list()
    await b.history.load(row.id); b.pair(row.id, 'unsent')
    await a.history.remove(['local'])
    await a.sync(); await b.sync(); await a.sync()
    expect(await a.list()).toEqual([])
    expect((await b.list())[0].archivedAt).toBeTruthy()
    expect(b.history.cached(row.id)?.messages.at(-1)?.text).toBe('unsent')
    await b.local.start(); await b.sync(); await a.sync()
    expect(await a.list()).toEqual([])
  })

  it('recovers the exact packet after a lost acknowledgement and rejects a damaged or gapped history', async () => {
    const { a, b, disk } = await fixture()
    a.start(); a.pair('local', 'original')
    disk.interrupt = true
    await expect(a.sync()).rejects.toMatchObject({ code: 'offline' })
    expect(await a.local.run(store => store.pending(false))).toBe(1)
    await a.local.start(); await a.sync()
    expect(disk.data.size).toBe(2)
    const [path, data] = [...disk.data].find(([p]) => p.includes('/writers/'))!
    data[19] ^= 1
    await expect(b.sync()).rejects.toMatchObject({ code: 'invalid' })
    expect(await b.list()).toEqual([])
    data[19] ^= 1
    await b.sync()
    expect((await b.list())[0].messageCount).toBe(2)
    disk.data.delete(path)
    await expect(b.sync()).rejects.toMatchObject({ code: 'missing' })
  })

  it('gates command transfer and merges changes and explicit clears by ID', async () => {
    const { a, b } = await fixture()
    a.setCommands('one-original'); await a.sync(true); await b.sync()
    expect(b.commands()).toEqual([])
    await b.sync(true)
    expect(b.commands()).toEqual(['one-original'])
    a.setCommands('one-revised'); b.setCommands('one-original', 'two-new')
    await a.sync(true); await b.sync(true); await a.sync(true)
    expect(a.commands()).toEqual(['one-revised', 'two-new'])
    expect(b.commands()).toEqual(a.commands())
    b.setCommands(); await b.sync(true); await a.sync(true)
    expect(a.commands()).toEqual([])
  })

  it('can include older conversations outside the cache and search restored texts', async () => {
    const { a, b } = await fixture()
    await a.local.stop()
    for (let i = 0; i < 20; i++) {
      const id = 'old-' + i
      a.start(id); a.pair(id, 'paper-' + i + '-result')
    }
    await a.local.start()
    const report = await preview(a.local, 1)
    expect(report.eligible).toHaveLength(20)
    await enroll(a.local, report.eligible.map(x => x.id))
    await a.sync(); await b.sync()
    expect((await b.history.list({ scope: 'all', query: 'paper-0-result' })).items.map(s => s.title)).toEqual(['old-0'])
  })

  it('holds incoming changes until a local stream completes and preserves non-synced turns', async () => {
    const { a, b } = await fixture()
    a.start(); a.pair('local', 'initial')
    await a.sync(); await b.sync()
    const [row] = await b.list()
    const chat = (await b.history.load(row.id))!
    b.pair(row.id, 'unanswered', 'failed')
    const answer = b.pair(row.id, 'partial', 'streaming')
    await a.history.rename('local', 'new title')
    await a.sync()
    expect(await b.sync()).toBe(1)
    expect(chat.messages.at(-1)?.status).toBe('streaming')
    b.history.update(row.id, { ...answer, status: 'complete', text: 'final' })
    await b.sync(); await a.sync()
    expect(chat.title).toBe('new title')
    expect(chat.messages.map(m => m.text)).toContain('q-unanswered')
    expect(a.history.cached('local')?.messages.map(m => m.text)).toEqual(['q-initial', 'initial', 'q-partial', 'final'])
  })

  it('rolls back a stale import on identity change, suspends enrollment and does not block local editing', async () => {
    const { a, b, vault } = await fixture()
    await a.local.stop()
    let allowed = true
    const guarded = new LocalCloud(a.history, vault.space, () => {
      if (!allowed) throw new CloudError('account')
    }, () => allowed)
    await guarded.start()
    a.start(); a.pair('local', 'first')
    await expect(guarded.run(async db => {
      await db.write('temporary', 1)
      allowed = false
    })).rejects.toMatchObject({ code: 'account' })
    a.start('foreign'); a.pair('foreign', 'private')
    await a.history.flush()
    allowed = true
    await guarded.start()
    expect(await guarded.run(db => db.read('temporary', null))).toBeNull()
    await a.sync(); await b.sync()
    expect((await b.list()).map(x => x.title)).toEqual(['local'])
    expect(await a.list()).toHaveLength(2)
  })

  it('does not reuse a packet under a new writer identity on reconnect', async () => {
    const { a, b, vault, disk } = await fixture()
    a.start(); a.pair('local', 'once')
    disk.interrupt = true
    await expect(a.sync()).rejects.toMatchObject({ code: 'offline' })
    const replacement = new Remote(disk, vault, '345', uuid())
    await replacement.pull('chat', a.local)
    await replacement.push('chat', a.local)
    await b.sync()
    expect((await b.list())[0].messageCount).toBe(2)
    expect(disk.data.size).toBe(2)
  })

  it('keeps both command edits in a stable order and recovers an over-capacity merge without dropping either side', async () => {
    const { a, b } = await fixture()
    a.setCommands('one-before', 'two')
    await a.sync(true); await b.sync(true)
    a.setCommands('two', 'one-left'); b.setCommands('one-right', 'two')
    await b.sync(true); await a.sync(true); await b.sync(true)
    expect(a.commands()).toEqual(b.commands())
    expect(a.commands().sort()).toEqual(['one-left', 'one-right', 'two'])
    const full = Array.from({ length: 50 }, (_, index) => 'item' + index)
    a.setCommands(...full); b.setCommands('extra')
    await a.sync(true)
    await expect(b.sync(true)).rejects.toMatchObject({ code: 'limit' })
    expect(b.commands()).toEqual(['extra'])
    expect(a.commands()).toEqual(full)
    a.setCommands(...full.slice(1))
    await a.sync(true); await b.sync(true); await a.sync(true)
    expect(b.commands()).toContain('extra')
    expect(a.commands()).toEqual(b.commands())
    expect(a.commands()).toHaveLength(50)
  })

  it('recovers from a multipart transfer with Unicode split across a chunk boundary', async () => {
    const { a, b, disk } = await fixture()
    a.start()
    const long = '跨设备📚'.repeat(63000)
    a.pair('local', long)
    await a.sync()
    const [part, bytes] = [...disk.data].find(([path]) => path.endsWith('/1.bin'))!
    disk.data.delete(part)
    await expect(b.sync()).rejects.toMatchObject({ code: 'missing' })
    expect(await b.list()).toHaveLength(0)
    disk.data.set(part, bytes)
    await b.sync()
    expect((await b.history.load((await b.list())[0].id))!.messages[1].text).toBe(long)
  }, 20000)

  it('replays 257 sequential packets across two segment boundaries and detects rollback', async () => {
    const { a, b, disk } = await fixture()
    a.start(); a.pair('local', 'body')
    for (let i = 1; i <= 257; i++) {
      await a.history.rename('local', 'version-' + i)
      await reconcileChats(a.local)
      await a.remote.push('chat', a.local)
    }
    for (const dir of disk.dirs) {
      expect((await disk.list(dir))!.length).toBeLessThanOrEqual(128)
    }
    const list = disk.list.bind(disk)
    disk.list = async path => (await list(path))?.reverse() ?? null
    await b.sync()
    expect((await b.list())[0].title).toBe('version-257')
    disk.data.delete([...disk.data.keys()].find(path => path.includes('/2/257-'))!)
    await expect(b.sync()).rejects.toMatchObject({ code: 'missing' })
  }, 20000)

  it('retires only its own objects and prevents stale clients from accessing the replacement space', async () => {
    const { a, b, disk, vault } = await fixture()
    a.start(); a.pair('local', 'completed')
    await a.sync()
    await expect(new Remote(disk, vault, '567', uuid()).verify()).rejects.toMatchObject({ code: 'account' })
    disk.data.set('foreign.bin', new Uint8Array([7]))
    await a.remote.retire()
    expect(disk.data.get('foreign.bin')).toEqual(new Uint8Array([7]))
    expect(disk.data.size).toBe(2)
    await expect(b.sync()).rejects.toMatchObject({ code: 'missing' })
    const fresh = await discoverSpace(disk, '345')
    expect(fresh).not.toBe(vault.space)
    await expect(b.sync()).rejects.toMatchObject({ code: 'changed' })
    await expect(b.remote.retire()).rejects.toMatchObject({ code: 'changed' })
    expect(await discoverSpace(disk, '345')).toBe(fresh)
    expect(await a.list()).toHaveLength(1)
  })
})
