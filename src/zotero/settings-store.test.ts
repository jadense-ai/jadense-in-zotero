import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { Bindings, HistoryConnection } from '@/chat/chat-history-database'
import { deleteChatQuickCommand, readChatQuickCommands, saveChatQuickCommand } from './chat-quick-commands'
import { readCollectionSyncLinks, upsertCollectionSyncLink } from './sync-links'
import {
  initializeSettingsStore, retrySettingsStore, settingsPrefs, settingsStorageStatus, stopSettingsStore, waitForSettingsWrites,
  type SettingsMigration,
} from './settings-store'
import { SETTINGS_PREFIX as prefix, ZOTERO_PREF_BRANCH as relative } from './settings-store-keys'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'jadense-settings-test-'))
  const path = join(directory, 'jadense-settings.sqlite')
  const legacy = new Map<string, unknown>()
  const legacyKey = (key: string, global = false) => global ? key : relative + key
  const host = {
    Prefs: {
      rootBranch: { getChildList: (key: string) => [...legacy.keys()].filter(name => name.startsWith(key)) },
      get: (key: string, global?: boolean) => legacy.get(legacyKey(key, global)),
      set: (key: string, value: unknown, global?: boolean) => { legacy.set(legacyKey(key, global), value) },
      clear: (key: string, global?: boolean) => { legacy.delete(legacyKey(key, global)) },
      registerObserver: vi.fn(() => Symbol()),
      unregisterObserver: vi.fn(),
    },
  }
  cleanups.push(async () => {
    await stopSettingsStore(host)
    await rm(directory, { recursive: true, force: true })
  })
  const controls: { fail?: (sql: string, params?: Bindings) => boolean } = {}
  async function open(): Promise<HistoryConnection> {
    const db = new DatabaseSync(path)
    return {
      async execute(sql, params) {
        if (controls.fail?.(sql, params)) throw new Error('synthetic SQLite failure')
        const statement = db.prepare(sql)
        const rows = params ? statement.all(params) : statement.all()
        return rows.map((row: Record<string, unknown>) => ({ getResultByName: (name: string) => row[name] }))
      },
      async executeTransaction(work) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const result = await work()
          db.exec('COMMIT')
          return result
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      async close() { db.close() },
    }
  }
  return { host, legacy, controls, open }
}

const key = (suffix: string) => prefix + suffix

it('migrates both preference branches once, preserves missing and falsy values, and keeps host prefs independent', async () => {
  const { host, open } = await fixture()
  host.Prefs.set(key('theme'), 'dark', true)
  host.Prefs.set(key('theme'), 'light')
  host.Prefs.set(key('readerShortcut.capture'), '')
  host.Prefs.set(key('chatEvidenceEnabled'), false)
  host.Prefs.set(key('fontScale'), 0, true)
  host.Prefs.set(key('articleTranslationLanguages.1.ABC'), '{"target":"zh-Hans"}', true)
  host.Prefs.set(key('articleTranslationLanguages.2.XYZ'), '{"target":"en"}')
  host.Prefs.set(key('token'), 'legacy-plaintext-key')
  const subscriptionPointer = 'jadense-sub-login:v1:openai:11111111-2222-4333-8444-555555555555'
  host.Prefs.set(key('subscriptionCredential.openai'), subscriptionPointer, true)
  host.Prefs.set(key('cloudOCR.glm'), JSON.stringify({ endpoint: 'https://example.invalid', model: 'model', consent: false, apiKey: 'legacy-plaintext-key' }), true)
  host.Prefs.set(key('translationHistory'), 'managed by original repository')

  expect(await initializeSettingsStore(host, { open })).toBe('ready')
  const prefs = settingsPrefs(host)!
  expect(prefs.get(key('theme'))).toBe('dark')
  expect(prefs.get(key('theme'), true)).toBe('dark')
  expect(prefs.get(key('readerShortcut.capture'), true)).toBe('')
  expect(prefs.get(key('chatEvidenceEnabled'))).toBe(false)
  expect(prefs.get(key('fontScale'))).toBe(0)
  expect(prefs.get(key('articleTranslationLanguages.1.ABC'))).toBe('{"target":"zh-Hans"}')
  expect(prefs.get(key('articleTranslationLanguages.2.XYZ'), true)).toBe('{"target":"en"}')
  expect(prefs.get(key('token'))).toBe('jadense-account:authorization-required')
  expect(host.Prefs.get(key('token'))).toBe('jadense-account:authorization-required')
  expect(prefs.get(key('subscriptionCredential.openai'))).toBe(subscriptionPointer)
  expect(prefs.get(key('cloudOCR.glm'))).not.toContain('legacy-plaintext-key')
  expect(prefs.get(key('translationHistory'))).toBe('managed by original repository')
  expect(prefs.managed(key('translationHistory'))).toBe(false)
  await prefs.clear(key('theme'))
  await stopSettingsStore(host)
  host.Prefs.set(key('theme'), 'old version set a new value', true)
  expect(await initializeSettingsStore(host, { open })).toBe('ready')
  expect(settingsPrefs(host)?.get(key('theme'), true)).toBeUndefined()
})

it('reads the final onboarding stage when a new window opens during queued writes', async () => {
  const { host, open } = await fixture()
  await initializeSettingsStore(host, { open })
  const prefs = settingsPrefs(host)!
  const progress = key('onboardingProgress')
  const first = prefs.set(progress, JSON.stringify({ stage: 'choose' }), true)
  const last = prefs.set(progress, JSON.stringify({ stage: 'community-skipped' }), true)
  await waitForSettingsWrites(host)
  expect(JSON.parse(String(settingsPrefs(host)?.get(progress, true))).stage).toBe('community-skipped')
  await Promise.all([first, last])
})

it('retries an interrupted legacy group without reimporting the group that committed', async () => {
  const { host, open, controls } = await fixture()
  host.Prefs.set(key('theme'), 'dark', true)
  host.Prefs.set(key('pdfLinkedScroll'), false, true)
  controls.fail = (sql, params) => sql.startsWith('INSERT INTO migrations ') && params?.name === 'legacy-features-v1'
  expect(await initializeSettingsStore(host, { open })).toBe('unavailable')
  host.Prefs.set(key('theme'), 'light', true)
  host.Prefs.set(key('pdfLinkedScroll'), true, true)
  controls.fail = undefined
  expect(await retrySettingsStore(host)).toBe('ready')
  expect(settingsPrefs(host)?.get(key('theme'))).toBe('dark')
  expect(settingsPrefs(host)?.get(key('pdfLinkedScroll'))).toBe(true)
})

it('retains concurrent quick command edits and refuses to recreate a command removed by another view', async () => {
  const { host, open } = await fixture()
  await initializeSettingsStore(host, { open })
  const [first, second] = await Promise.all([
    saveChatQuickCommand(host, { name: 'First', content: 'First prompt' }),
    saveChatQuickCommand(host, { name: 'Second', content: 'Second prompt' }),
  ])
  expect([first.ok, second.ok]).toEqual([true, true])
  expect(readChatQuickCommands(host).slice(-2).map(command => command.name)).toEqual(['First', 'Second'])
  const id = first.command!.id
  const removed = deleteChatQuickCommand(host, id)
  const stale = saveChatQuickCommand(host, { id, name: 'First edited', content: 'First prompt' })
  expect((await removed).ok).toBe(true)
  expect((await stale).ok).toBe(false)
  expect(readChatQuickCommands(host).map(command => command.name)).not.toContain('First edited')
})

it('retains concurrent collection bindings and rejects writes for a superseded account', async () => {
  const { host, open } = await fixture()
  await initializeSettingsStore(host, { open })
  const draft = (id: string) => ({
    zoteroLibraryID: 1, zoteroLibraryName: 'Library', zoteroCollectionKey: id, zoteroCollectionID: null,
    zoteroCollectionName: id, zoteroCollectionPath: id, jadenseFolderId: 'destination', jadenseFolderName: 'Destination', includePdf: false,
  })
  await Promise.all([upsertCollectionSyncLink(host, draft('A')), upsertCollectionSyncLink(host, draft('B'))])
  const pointer = settingsPrefs(host)!.set(key('token'), 'jadense-account:authorization-required')
  const stale = expect(upsertCollectionSyncLink(host, draft('C'))).rejects.toThrow()
  await Promise.all([pointer, stale])
  expect(readCollectionSyncLinks(host).map(link => link.zoteroCollectionKey)).toEqual(['A', 'B'])
})

it('rolls back failed writes without publishing and drains successful queued writes at shutdown', async () => {
  const { host, open, controls } = await fixture()
  await initializeSettingsStore(host, { open })
  const prefs = settingsPrefs(host)!
  await prefs.set(key('theme'), 'dark')
  const updates: unknown[][] = []
  const subscription = prefs.registerObserver(key('theme'), () => updates.push([prefs.get(key('theme')), prefs.get(key('fontScale'))]))
  controls.fail = (sql, params) => sql.startsWith('INSERT INTO settings ') && params?.name === key('fontScale')
  await expect(prefs.setMany([{ key: key('theme'), value: 'light' }, { key: key('fontScale'), value: 150 }])).rejects.toThrow('SETTINGS_WRITE_FAILED')
  expect(settingsStorageStatus(host)).toBe('unavailable')
  expect(prefs.get(key('theme'))).toBe('dark')
  expect(prefs.get(key('fontScale'))).toBeUndefined()
  expect(updates).toEqual([])
  controls.fail = undefined
  expect(await retrySettingsStore(host)).toBe('ready')
  await prefs.setMany([{ key: key('theme'), value: 'light' }, { key: key('fontScale'), value: 150 }])
  expect(updates.at(-1)).toEqual(['light', 150])
  prefs.unregisterObserver(subscription)
  const first = prefs.update(key('fontScale'), value => Number(value) + 1)
  const second = prefs.update(key('fontScale'), async value => Number(value) + 1)
  const match = prefs.compareAndSet(key('theme'), 'light', 'dark')
  const stale = expect(prefs.compareAndSet(key('theme'), 'light', 'system')).rejects.toThrow('SETTINGS_VALUE_CHANGED')
  await stopSettingsStore(host)
  await Promise.all([first, second, match, stale])
  await initializeSettingsStore(host, { open })
  expect(settingsPrefs(host)?.get(key('fontScale'))).toBe(152)
  expect(settingsPrefs(host)?.get(key('theme'))).toBe('dark')
})

it('blocks a newer schema and never reimports old settings into the unsupported database', async () => {
  const { host, open } = await fixture()
  const db = await open()
  await db.execute('PRAGMA user_version = 99')
  await db.close()
  host.Prefs.set(key('theme'), 'dark', true)
  expect(await initializeSettingsStore(host, { open })).toBe('read-only')
  const prefs = settingsPrefs(host)!
  expect(prefs.get(key('theme'))).toBeUndefined()
  await expect(prefs.set(key('theme'), 'light')).rejects.toThrow('SETTINGS_STORAGE_NOT_WRITABLE')
  expect(host.Prefs.get(key('theme'), true)).toBe('dark')
  const unchanged = await open()
  expect((await unchanged.execute('PRAGMA user_version'))[0].getResultByName('user_version')).toBe(99)
  expect(await unchanged.execute("SELECT name FROM sqlite_master WHERE name = 'settings'")).toEqual([])
  await unchanged.close()
})

it('leaves a locked vault migration pending and clears verified legacy secrets only after commit', async () => {
  const { host, open } = await fixture()
  const byok = key('byokConfig')
  const raw = JSON.stringify({ apiKey: 'synthetic-vault-secret' })
  host.Prefs.set(byok, raw)
  let locked = true
  const migration: SettingsMigration = {
    key: byok,
    async import() {
      if (locked) throw new Error('synthetic locked vault')
      return 'verified-pointer'
    },
    valid: value => value === 'verified-pointer',
    cleanupLegacy: (legacy, persisted) => legacy === raw && persisted === 'verified-pointer',
  }
  expect(await initializeSettingsStore(host, { open, migrations: [migration] })).toBe('ready')
  const prefs = settingsPrefs(host)!
  expect(prefs.get(byok)).toBe(raw)
  expect(prefs.writable(byok)).toBe(false)
  await expect(prefs.set(byok, 'verified-pointer')).rejects.toThrow('SETTINGS_STORAGE_NOT_WRITABLE')
  expect(host.Prefs.get(byok)).toBe(raw)
  locked = false
  expect(await retrySettingsStore(host)).toBe('ready')
  expect(prefs.get(byok)).toBe('verified-pointer')
  expect(prefs.writable(byok)).toBe(true)
  expect(host.Prefs.get(byok)).toBeUndefined()
  expect(() => prefs.set(byok, raw)).toThrow('SETTINGS_VALUE_INVALID')
})
