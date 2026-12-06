import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
import type { Bindings, HistoryConnection } from '@/chat/chat-history-database'
import { byokSettingsMigration, deleteByokProvider, PREF_BYOK_CONFIG, readByokConfigForModel, saveByokProvider } from './ai-settings'
import type { ZoteroLike } from './runtime'
import { initializeSettingsStore, retrySettingsStore, settingsPrefs, stopSettingsStore } from './settings-store'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const provider = { id: 'fixture-provider', name: 'Test provider', protocol: 'openai-chat-completions' as const, baseUrl: 'https://provider.invalid/v1', apiKey: 'synthetic-legacy-key' }
const raw = JSON.stringify({
  version: 2, activeProviderId: provider.id, activeModelId: 'test-model', providers: [provider],
  models: [{ id: 'test-model', providerId: provider.id, name: 'Test model', model: 'test' }],
})
const otherBranch = raw.replace('Test provider', 'Global test provider').replace('Test model', 'Global test model')

it('retries a locked Login Manager and preserves both downgrade snapshots after verifying the SQLite references', async () => {
  const db = new DatabaseSync(':memory:')
  const branches = { relative: new Map([[PREF_BYOK_CONFIG, raw]]), global: new Map([[PREF_BYOK_CONFIG, otherBranch]]) }
  const logins = new Map<string, Login>()
  let locked = true
  let rejectByokCommit = false
  class Login {
    username = ''
    password = ''
    init(_origin: string, _form: null, _realm: string, username: string, password: string) {
      this.username = username
      this.password = password
    }
  }
  const chrome = { importESModule: () => ({ nsLoginInfo: Login }) }
  const services = {
    logins: {
      findLogins() {
        if (locked) throw new Error('locked')
        return [...logins.values()]
      },
      async addLoginAsync(login: Login) { logins.set(login.username, login) },
      removeLogin(login: Login) { logins.delete(login.username) },
    },
  }
  const host = {
    getMainWindow: () => ({ ChromeUtils: chrome, Services: services }),
    Prefs: {
      rootBranch: { getChildList: () => [] },
      get: (key: string, global?: boolean) => (global ? branches.global : branches.relative).get(key),
      set: vi.fn((key: string, value: string, global?: boolean) => {
        const row = db.prepare('SELECT value FROM settings WHERE name = ?').get(key)
        expect(row?.value).toContain('credentialRef')
        expect(row?.value).not.toContain(provider.apiKey)
        expect(value).not.toContain('apiKey')
        expect(value).not.toContain('credentialRef')
        const branch = global ? branches.global : branches.relative
        branch.set(key, value)
      }),
      clear: vi.fn(),
    },
  } as unknown as ZoteroLike
  const open = async (): Promise<HistoryConnection> => ({
    async execute(sql: string, params?: Bindings) {
      if (rejectByokCommit && sql.startsWith('INSERT INTO settings') && params?.name === PREF_BYOK_CONFIG) throw new Error('simulated disk write failure')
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
    async close() {},
  })
  try {
    await initializeSettingsStore(host, { open, migrations: [byokSettingsMigration(host)] })
    expect(settingsPrefs(host)?.writable(PREF_BYOK_CONFIG)).toBe(false)
    expect(readByokConfigForModel(host, 'test-model')).toBeNull()
    expect(branches.relative.get(PREF_BYOK_CONFIG)).toBe(raw)
    expect(branches.global.get(PREF_BYOK_CONFIG)).toBe(otherBranch)
    locked = false
    rejectByokCommit = true
    await retrySettingsStore(host)
    expect(logins.size).toBe(1)
    expect(branches.relative.get(PREF_BYOK_CONFIG)).toBe(raw)
    expect(branches.global.get(PREF_BYOK_CONFIG)).toBe(otherBranch)
    expect(settingsPrefs(host)?.writable(PREF_BYOK_CONFIG)).toBe(false)
    rejectByokCommit = false
    await retrySettingsStore(host)
    expect(logins.size).toBe(1)
    for (const [branch, original] of [[branches.relative, raw], [branches.global, otherBranch]] as const) {
      const { id, name, protocol, baseUrl } = JSON.parse(original).providers[0]
      expect(JSON.parse(branch.get(PREF_BYOK_CONFIG)!)).toEqual({ ...JSON.parse(original), providers: [{ id, name, protocol, baseUrl }] })
    }
    expect(host.Prefs?.set).toHaveBeenCalledTimes(2)
    await retrySettingsStore(host)
    expect(host.Prefs?.set).toHaveBeenCalledTimes(2)
    expect(host.Prefs?.clear).not.toHaveBeenCalled()
    expect(readByokConfigForModel(host, 'test-model')?.apiKey).toBe(provider.apiKey)

    locked = true
    await expect(saveByokProvider(host, { ...provider, apiKey: 'synthetic-new-key' })).rejects.toThrow()
    locked = false
    expect(readByokConfigForModel(host, 'test-model')?.apiKey).toBe(provider.apiKey)
    await saveByokProvider(host, { ...provider, apiKey: 'synthetic-new-key' })
    expect(logins.size).toBe(1)
    expect(readByokConfigForModel(host, 'test-model')?.apiKey).toBe('synthetic-new-key')
    expect(settingsPrefs(host)?.get(PREF_BYOK_CONFIG)).not.toContain('synthetic-new-key')
    expect(host.Prefs?.set).toHaveBeenCalledTimes(2)
    await deleteByokProvider(host, provider.id)
    expect(logins.size).toBe(0)
    expect(readByokConfigForModel(host, 'test-model')).toBeNull()
  } finally {
    await stopSettingsStore(host)
    db.close()
  }
})
