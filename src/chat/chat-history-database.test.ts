/** 用 Node 24 的真实 SQLite 验证和 Gecko 共用的查询、事务、迁移与重启。 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatHistory, LOCAL_CHAT_PREF_KEY, type LocalChatMessage, type LocalChatSession } from './local-chat-store'
import type { Bindings, HistoryConnection } from './chat-history-database'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const temp: string[] = []
afterEach(async () => {
  await Promise.all(temp.splice(0).map((path) => rm(path, { recursive: true, force: true })))
  vi.unstubAllGlobals()
})
const time = '2026-09-30T08:00:00.000Z'
function session(id: string): LocalChatSession {
  return { id, title: id, createdAt: time, updatedAt: time, messages: [], sources: [] }
}
function msg(id: string, text: string, status: LocalChatMessage['status'] = 'complete'): LocalChatMessage {
  return { id, text, status, role: 'assistant', createdAt: time }
}

async function environment(raw?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'jadense-conversation-db-test-'))
  temp.push(dir)
  const path = join(dir, 'test.sqlite')
  const prefs = new Map<string, unknown>([[LOCAL_CHAT_PREF_KEY, raw]])
  const host = {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, v: unknown) => {
        prefs.set(key, v)
      },
      clear: (key: string) => {
        prefs.delete(key)
      },
    },
  }
  const controls = { noFts: false, failNextMessage: false }
  const queries: string[] = []
  function open(): Promise<HistoryConnection> {
    const db = new DatabaseSync(path)
    return Promise.resolve({
      async execute(sql: string, params?: Bindings) {
        queries.push(sql)
        if (controls.noFts && sql.includes('CREATE VIRTUAL TABLE')) throw new Error('no trigram')
        if (controls.failNextMessage && sql.startsWith('INSERT INTO messages')) {
          controls.failNextMessage = false
          throw new Error('disk temporarily unavailable')
        }
        const stmt = db.prepare(sql)
        const rows = params ? stmt.all(params) : stmt.all()
        return rows.map((row: Record<string, unknown>) => ({ getResultByName: (name: string) => row[name] }))
      },
      async executeTransaction(work) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const r = await work()
          db.exec('COMMIT')
          return r
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      async close() {
        db.close()
      },
    })
  }
  return { prefs, controls, queries, start: () => new ChatHistory(host, host.Prefs, open), open }
}

describe('profile chat database', () => {
  it('cleans an already migrated legacy copy after backing it up without resurrecting deleted conversations', async () => {
    const raw = JSON.stringify({ version: 1, activeSessionId: 'old', sessions: [session('old')] }), env = await environment(raw)
    const first = env.start()
    await first.ready(); await first.remove(['old']); await first.close()
    const db = await env.open()
    await db.execute("DELETE FROM metadata WHERE name='v1-import-digest'")
    await db.close()
    env.prefs.set(LOCAL_CHAT_PREF_KEY, raw)
    const second = env.start()
    await second.ready()
    expect((await second.list({ scope: 'all' })).items).toEqual([])
    expect(env.prefs.has(LOCAL_CHAT_PREF_KEY)).toBe(false)
    await second.close()
    const check = await env.open()
    expect((await check.execute("SELECT value FROM metadata WHERE name='v1-import-legacy-backup'"))[0].getResultByName('value')).toBe(raw)
    await check.close()
  })
  it('reads v1 without clipping, preserves it through failure and clears the verified committed copy', async () => {
    const sessions = Array.from({ length: 25 }, (_, i) => ({
      ...session('chat' + i),
      messages:
        i === 24
          ? Array.from({ length: 205 }, (_, j) => msg('m' + j, '研究正文'.repeat(j === 0 ? 20001 : 10)))
          : [],
    }))
    const raw = JSON.stringify({ version: 1, activeSessionId: 'chat24', sessions }),
      env = await environment(raw)
    const repo = env.start()
    env.controls.failNextMessage = true
    await expect(repo.ready()).rejects.toThrow()
    expect(env.prefs.get(LOCAL_CHAT_PREF_KEY)).toBe(raw)
    await repo.ready()
    const list = await repo.list({ scope: 'all', limit: 30 })
    expect(list.items).toHaveLength(25)
    expect(list.items.find((s) => s.id === 'chat24')?.messageCount).toBe(205)
    expect(repo.cached('chat24')?.messages).toHaveLength(50)
    expect((await repo.messages('chat24', { around: 'm0' })).items[0].text).toBe(sessions[24].messages[0].text)
    await repo.remove(['chat0'])
    await repo.close()
    const restart = env.start()
    await restart.ready()
    expect((await restart.list({ scope: 'all', limit: 30 })).items).toHaveLength(24)
    expect(env.prefs.get(LOCAL_CHAT_PREF_KEY)).toBeUndefined()
    await restart.close()
  })
  it('keeps unknown and malformed legacy data untouched while initialization is retried', async () => {
    for (const raw of ['{', '{"version":99,"sessions":[]}', '{"version":1,"sessions":[null]}']) {
      const env = await environment(raw),
        repo = env.start()
      await expect(repo.ready()).rejects.toThrow()
      expect(env.prefs.get(LOCAL_CHAT_PREF_KEY)).toBe(raw)
      env.prefs.set(LOCAL_CHAT_PREF_KEY, JSON.stringify({ version: 1, sessions: [session('fixed')] }))
      await repo.ready()
      expect((await repo.list()).items.map((row) => row.id)).toEqual(['fixed'])
      await repo.close()
    }
  })
  it('salvages valid message IDs from duplicate and partially damaged sessions and retains the migration notice', async () => {
    const raw = JSON.stringify({
      version: 1,
      sessions: [
        { ...session('s'), extra: true, messages: [msg('first', '完整'), {}] },
        { ...session('s'), messages: [msg('first', '完整'), msg('second', '完整')], sources: [null] },
        { id: 'broken' },
      ],
    })
    const env = await environment(raw),
      repo = env.start()
    await repo.ready()
    expect((await repo.messages('s')).items.map((m) => m.id)).toEqual(['first', 'second'])
    expect(repo.warning).toMatch(/1.*1.*1/)
    expect(repo.error).toBeNull()
    await repo.close()
    const restart = env.start()
    await restart.ready()
    expect(restart.warning).toBe(repo.warning)
    expect(env.prefs.get(LOCAL_CHAT_PREF_KEY)).toBe(raw)
    await restart.close()
  })
  for (const noFts of [false, true])
    it(
      'supports exact literal multilingual title/body search and stable cursors, optional FTS disabled=' + noFts,
      async () => {
        const env = await environment(),
          repo = env.start()
        env.controls.noFts = noFts
        await repo.ready()
        for (const id of ['z', 'b', 'a', 'c']) repo.create(session(id), false)
        repo.append('b', msg('old', 'Keywords include "A/B" and 证据学。100%_rare.'))
        repo.append('b', msg('new', '第二段重复 证据学'))
        await repo.rename('z', 'TITLE "A/B"')
        await repo.setPinned(['a'], true)
        await repo.setArchived(['c'], true)
        const first = await repo.list({ limit: 2 })
        expect(first.items.map((s) => s.id)).toEqual(['a', 'z'])
        expect((await repo.list({ limit: 2, cursor: first.nextCursor })).items.map((s) => s.id)).toEqual(['b'])
        expect((await repo.list({ query: '证据学' })).items[0]).toMatchObject({
          id: 'b',
          matchedMessageId: 'new',
          snippet: '第二段重复 证据学',
        })
        expect((await repo.list({ query: '段' })).items[0].matchedMessageId).toBe('new')
        expect((await repo.list({ query: '%_' })).items[0].matchedMessageId).toBe('old')
        expect((await repo.list({ query: '"a/b"', titleOnly: true })).items.map((s) => s.id)).toEqual(['z'])
        const quoted = await repo.list({ query: '"a/b"' })
        expect(new Set(quoted.items.map((s) => s.id))).toEqual(new Set(['b', 'z']))
        expect((await repo.list({ scope: 'archived' })).items.map((s) => s.id)).toEqual(['c'])
        expect(env.queries.some((sql) => sql.includes('chat_search MATCH'))).toBe(!noFts)
        await repo.close()
      },
    )
  it('loads adjacent windows and preserves streamed text across retry, interruption, and reopening', async () => {
    const env = await environment(),
      repo = env.start()
    await repo.ready()
    repo.create(session('chat'), true)
    for (let i = 0; i < 250; i++) repo.append('chat', msg('m' + i, 'history ' + i))
    repo.append('chat', msg('answer', '', 'streaming'))
    await repo.flush()
    const offset = env.queries.length
    for (let i = 1; i <= 40; i++) repo.update('chat', msg('answer', '部分正文'.repeat(i), 'streaming'))
    await repo.flush()
    expect(env.queries.slice(offset).filter((q) => q.startsWith('INSERT INTO messages'))).toHaveLength(1)
    const middle = await repo.messages('chat', { around: 'm125', limit: 10 })
    expect(middle.items.map((m) => m.id)).toEqual(Array.from({ length: 10 }, (_, i) => 'm' + (120 + i)))
    expect((await repo.messages('chat', { before: middle.before!, limit: 10 })).items.at(-1)?.id).toBe('m119')
    expect((await repo.messages('chat', { after: middle.after!, limit: 10 })).items[0].id).toBe('m130')
    env.controls.failNextMessage = true
    repo.update('chat', msg('answer', '流式全文', 'streaming'))
    await expect(repo.flush()).rejects.toThrow('disk temporarily unavailable')
    await repo.flush()
    await repo.close()
    const restart = env.start()
    await restart.ready()
    expect(restart.cached('chat')?.messages.at(-1)).toMatchObject({ text: '流式全文', status: 'failed' })
    expect((await restart.requestMessages('chat', 23)).map((m) => m.id)).toEqual(['m247', 'm248', 'm249'])
    expect((await restart.requestMessages('chat', 23, undefined, undefined, 2)).map(m => m.id))
      .toEqual(['m0', 'm1', 'm247', 'm248', 'm249'])
    await restart.close()
  })
  it('keeps open reader sessions across cache eviction and restores archived sessions only on user append', async () => {
    const env = await environment(),
      repo = env.start()
    await repo.ready()
    repo.create(session('reader'), false)
    const release = repo.retain('reader')
    for (let i = 0; i < 15; i++) repo.create(session('chat' + i), false)
    await repo.setPinned(['reader'], true)
    await repo.setArchived(['reader'], true)
    expect(repo.cached('reader')).toMatchObject({ pinnedAt: null })
    expect((await repo.list({ scope: 'archived' })).items[0].id).toBe('reader')
    repo.append('reader', { ...msg('follow', '继续'), role: 'user' })
    await repo.flush()
    expect((await repo.list({ scope: 'archived' })).items).toEqual([])
    expect(repo.snapshot().sessions.length).toBeLessThanOrEqual(12)
    release()
    await repo.close()
  })
  it('finds rare short matches beyond the first batch and cancels stale fallback queries between batches', async () => {
    const env = await environment(),
      repo = env.start()
    env.controls.noFts = true
    await repo.ready()
    const db = await env.open()
    await db.executeTransaction(async () => {
      for (let i = 0; i < 290; i++) {
        const id = 'c' + String(i).padStart(4, '0')
        await db.execute('INSERT INTO sessions(id,title,createdAt,updatedAt) VALUES(:id,:id,:date,:date)', {
          id,
          date: time,
        })
        await db.execute('INSERT INTO messages(session,id,body,data) VALUES(:id,:id,:text,:data)', {
          id,
          text: i === 0 ? '稀' : 'word',
          data: JSON.stringify(msg(id, '')),
        })
      }
    })
    await db.close()
    const controller = new AbortController()
    const stale = repo.list({ query: '无', signal: controller.signal })
    setTimeout(() => controller.abort(), 0)
    await expect(stale).rejects.toThrow()
    expect((await repo.list({ query: '稀' })).items.map((row) => row.id)).toEqual(['c0000'])
    await repo.close()
  })
  it('imports a long body from its legacy UUID and retains the preview for a missing referenced file', async () => {
    const id = '36a2eb02-b08c-47e8-8f6b-892ef33afeb9',
      missing = 'b096c2a1-f784-49bd-b191-b50c118b677a'
    const long = '长'.repeat(20003) + '尾部全文标志'
    vi.stubGlobal('PathUtils', { profileDir: '/synthetic', join: (...p: string[]) => p.join('/') })
    vi.stubGlobal('IOUtils', {
      readUTF8: async (path: string) => {
        if (path.endsWith(id + '.txt')) return long
        throw new Error('missing')
      },
    })
    const raw = JSON.stringify({
      version: 1,
      activeSessionId: 's',
      sessions: [
        {
          ...session('s'),
          messages: [
            { ...msg('saved', '预览'), textRef: id },
            { ...msg('missing', '曾保存的内容'), textRef: missing },
          ],
        },
      ],
    })
    const env = await environment(raw),
      repo = env.start()
    await repo.ready()
    expect(repo.cached('s')?.messages[0]).toMatchObject({ text: long })
    expect(repo.cached('s')?.messages[1].text).toContain('曾保存的内容')
    expect(repo.cached('s')?.messages[1].textRef).toBe(missing)
    expect((await repo.list({ query: '尾部全文标志' })).items[0].matchedMessageId).toBe('saved')
    await repo.close()
    expect(env.prefs.get(LOCAL_CHAT_PREF_KEY)).toBe(raw)
  })

  it('persists ordered timeline parts without a schema migration and restores interrupted steps after reopening', async () => {
    const env = await environment(),
      repo = env.start()
    await repo.ready()
    repo.create(session('timeline'), true)
    const parts: NonNullable<LocalChatMessage['parts']> = [
      { type: 'reasoning', id: 'reason', text: 'Synthetic private reasoning.', status: 'complete', durationMs: 1_200 },
      { type: 'text', id: 'transition', text: 'I will inspect the linked paper.', stepIndex: 0 },
      { type: 'tool', id: 'read', toolName: 'read_source', status: 'running', label: 'Reading page 12', detail: { pages: ['12'] } },
      { type: 'text', id: 'answer', text: 'The synthetic answer.', stepIndex: 1 },
    ]
    repo.append('timeline', { ...msg('streamed', '', 'streaming'), parts })
    await repo.flush()
    await repo.close()

    const first = await env.open()
    expect((await first.execute('PRAGMA user_version'))[0].getResultByName('user_version')).toBe(1)
    const [saved] = await first.execute("SELECT body,data FROM messages WHERE session='timeline' AND id='streamed'")
    expect(saved!.getResultByName('body')).toBe('I will inspect the linked paper.\n\nThe synthetic answer.')
    const data = JSON.parse(String(saved!.getResultByName('data')))
    expect(data.parts).toEqual(parts)
    expect(data).not.toHaveProperty('text')
    await first.close()

    const restart = env.start()
    await restart.ready()
    const restored = restart.cached('timeline')?.messages[0]
    expect(restored).toMatchObject({
      text: 'I will inspect the linked paper.\n\nThe synthetic answer.', status: 'failed', interrupted: true,
      parts: [
        expect.objectContaining({ id: 'reason', status: 'complete' }),
        expect.objectContaining({ id: 'transition', text: 'I will inspect the linked paper.' }),
        expect.objectContaining({ id: 'read', status: 'interrupted', detail: { pages: ['12'] } }),
        expect.objectContaining({ id: 'answer', text: 'The synthetic answer.' }),
      ],
    })
    expect((await restart.list({ query: 'synthetic answer' })).items[0]?.matchedMessageId).toBe('streamed')
    expect((await restart.list({ query: 'private reasoning' })).items).toEqual([])
    await restart.close()
  })

  it('preserves parts alongside the existing long-body sidecar migration', async () => {
    const long = 'Long visible answer '.repeat(2_000)
    const id = '36a2eb02-b08c-47e8-8f6b-892ef33afeb9'
    vi.stubGlobal('PathUtils', { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/') })
    vi.stubGlobal('IOUtils', { readUTF8: async (path: string) => path.endsWith(`${id}.txt`) ? long : Promise.reject(new Error('missing fixture')) })
    const env = await environment(JSON.stringify({
      version: 1, activeSessionId: 'long',
      sessions: [{ ...session('long'), messages: [{
        ...msg('answer', 'Preview'), textRef: id,
        parts: [{ type: 'text', id: 'visible', text: long }],
      }] }],
    }))
    const repo = env.start()
    await repo.ready()
    expect(repo.cached('long')?.messages[0]).toMatchObject({ text: long, parts: [{ id: 'visible', text: long }] })
    await repo.close()
    const restart = env.start()
    await restart.ready()
    expect(restart.cached('long')?.messages[0]).toMatchObject({ text: long, parts: [{ id: 'visible', text: long }] })
    await restart.close()
  })

  it('projects legacy tool traces without losing the saved answer body', async () => {
    const raw = JSON.stringify({
      version: 1, activeSessionId: 'legacy',
      sessions: [{ ...session('legacy'), messages: [{
        ...msg('answer', 'Saved answer'), toolCalls: [{
          id: 'read', tool: 'read_source', sourceId: 'S1', status: 'complete', label: 'Read page 12', detail: '4 paragraphs',
        }],
      }] }],
    })
    const env = await environment(raw),
      repo = env.start()
    await repo.ready()
    expect(repo.cached('legacy')?.messages[0]).toMatchObject({
      text: 'Saved answer',
      parts: [
        { type: 'tool', id: 'read', summary: '4 paragraphs' },
        { type: 'text', id: 'legacy-text', text: 'Saved answer' },
      ],
    })
    await repo.close()
  })
})
