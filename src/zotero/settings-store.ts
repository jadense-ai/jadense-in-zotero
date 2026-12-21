/** 插件启动层持有 SQLite 连接与已提交快照，窗口脚本只通过此接口读写与订阅。 */
import type { HistoryConnection } from '@/chat/chat-history-database'
import {
  dynamicSettingsPrefixes, isDynamicSettingsKey, isSettingsKey, isSettingsValue, legacySettingsValue,
  SETTINGS_PREFIX, settingsGroups, validateSettingsValue, ZOTERO_PREF_BRANCH, type SettingsValue,
} from './settings-store-keys'

export type { SettingsValue } from './settings-store-keys'

export type SettingsStorageStatus = 'uninitialized' | 'loading' | 'ready' | 'unavailable' | 'read-only'
export type SettingsWrite = { key: string; value: unknown; global?: boolean }
type SettingsUpdate = (value: SettingsValue | undefined) => SettingsValue | undefined | Promise<SettingsValue | undefined>
type LegacyBranch = { getChildList(prefix: string): string[] }
type LegacyPrefs = {
  get(key: string, global?: boolean): unknown
  set?(key: string, value: unknown, global?: boolean): void
  clear?(key: string, global?: boolean): void
  registerObserver?(key: string, handler: () => void, global?: boolean): unknown
  unregisterObserver?(id: unknown): void
  prefHasUserValue?(key: string, global?: boolean): boolean
  rootBranch?: LegacyBranch
}
export type SettingsHost = { Prefs?: LegacyPrefs; getMainWindow?(): unknown }
type BoundHost = SettingsHost & { __jadenseSettingsStore?: SettingsStore }

/** 密钥类旧设置由所属领域迁入密码管理器，SQLite 只接收校验后的引用及元数据。 */
export type SettingsMigration = {
  key: string
  global?: boolean
  import(legacy: SettingsValue): Promise<SettingsValue | undefined>
  valid(value: SettingsValue): boolean
  cleanupLegacy?(
    legacy: SettingsValue,
    persisted: SettingsValue | undefined,
  ): boolean | { replacement: SettingsValue } | Promise<boolean | { replacement: SettingsValue }>
}

type SettingsStoreOptions = {
  open?: (host: SettingsHost) => Promise<HistoryConnection>
  migrations?: readonly SettingsMigration[]
}

type ObserverID = { source: 'settings' | 'legacy'; id: unknown }
type SettingChange = { key: string; value: SettingsValue | undefined }
type Platform = {
  PathUtils?: { profileDir: string; join(...parts: string[]): string }
  ChromeUtils?: {
    importESModule(path: string): {
      Sqlite: { openConnection(config: { path: string }): Promise<HistoryConnection> }
    }
  }
}

const SETTINGS_SCHEMA_VERSION = 1
const getStore = (host?: SettingsHost | null) => (host as BoundHost | undefined)?.__jadenseSettingsStore

async function openSettingsDatabase(host: SettingsHost) {
  const runtime = globalThis as Platform
  const win = host.getMainWindow?.() as Platform | null | undefined
  const paths = runtime.PathUtils ?? win?.PathUtils
  const chrome = runtime.ChromeUtils ?? win?.ChromeUtils
  if (!paths?.profileDir || !chrome) throw new Error('SETTINGS_STORAGE_UNAVAILABLE')
  const { Sqlite } = chrome.importESModule('resource://gre/modules/Sqlite.sys.mjs')
  return Sqlite.openConnection({ path: paths.join(paths.profileDir, 'jadense-settings.sqlite') })
}

function legacyValue(prefs: LegacyPrefs | undefined, key: string, global: boolean) {
  return prefs?.prefHasUserValue?.(key, global) === false ? undefined : prefs?.get(key, global)
}

function readLegacy(host: SettingsHost, key: string, global = false) {
  return legacyValue(host.Prefs, key, global) ?? legacyValue(host.Prefs, key, !global)
}

function legacyDynamicKeys(host: SettingsHost) {
  const branch = host.Prefs?.rootBranch
  if (!branch && host.Prefs) throw new Error('SETTINGS_LEGACY_ENUMERATION_UNAVAILABLE')
  const keys = new Set<string>()
  for (const prefix of dynamicSettingsPrefixes) {
    for (const key of branch?.getChildList(prefix) ?? []) keys.add(key)
    const relativePrefix = ZOTERO_PREF_BRANCH + prefix
    for (const key of branch?.getChildList(relativePrefix) ?? []) keys.add(key.slice(ZOTERO_PREF_BRANCH.length))
  }
  return [...keys].filter(isDynamicSettingsKey)
}

class SettingsStore {
  private connection: HistoryConnection | undefined
  private values = new Map<string, SettingsValue>()
  private completed = new Set<string>()
  private tail: Promise<void> = Promise.resolve()
  private opening: Promise<SettingsStorageStatus> | undefined
  private stopping = false
  private observers = new Map<symbol, { key: string; handler: () => void }>()
  private statusObservers = new Set<() => void>()
  private migrations: Map<string, SettingsMigration>
  status: SettingsStorageStatus = 'loading'

  constructor(private host: SettingsHost, private options: SettingsStoreOptions) {
    this.migrations = new Map(options.migrations?.map(migration => [migration.key, migration]))
  }

  managed(key: string) {
    return this.migrations.has(key) || isSettingsKey(key)
  }

  private secureMarker(key: string) {
    return `secure-legacy-v1:${key}`
  }

  writable(key: string) {
    return !this.stopping && this.canCommit(key)
  }

  private canCommit(key: string) {
    return this.status === 'ready'
      && (!this.migrations.has(key) || this.completed.has(this.secureMarker(key)))
  }

  read(key: string) {
    const migration = this.migrations.get(key)
    if (migration && this.status === 'ready' && !this.completed.has(this.secureMarker(key))) {
      return readLegacy(this.host, key, migration.global)
    }
    return this.values.get(key)
  }

  observe(key: string, handler: () => void) {
    const id = Symbol(key)
    this.observers.set(id, { key, handler })
    return id
  }

  unobserve(id: symbol) {
    this.observers.delete(id)
  }

  observeStatus(handler: () => void) {
    this.statusObservers.add(handler)
    return () => { this.statusObservers.delete(handler) }
  }

  private setStatus(status: SettingsStorageStatus) {
    if (this.status === status) return
    this.status = status
    for (const handler of this.statusObservers) {
      try { handler() } catch { /* 关闭视图不阻断数据库状态变更。 */ }
    }
  }

  private publish(keys: ReadonlySet<string>) {
    for (const { key, handler } of this.observers.values()) {
      if (!keys.has(key)) continue
      try { handler() } catch { /* 一个窗口不影响其他监听者。 */ }
    }
  }

  /** Snapshot the queue so a newly opened window sees the preceding window's writes. */
  pendingWrites() {
    return this.tail
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const result = this.tail.then(run)
    this.tail = result.then(() => undefined, () => undefined)
    return result
  }

  start(retry = false) {
    if (this.opening) return this.opening
    if (this.stopping || !retry && this.status === 'ready') return Promise.resolve(this.status)
    this.opening = this.enqueue(() => this.open()).finally(() => { this.opening = undefined })
    return this.opening
  }

  private async open(): Promise<SettingsStorageStatus> {
    this.setStatus('loading')
    let opened: HistoryConnection | undefined
    try {
      await this.connection?.close()
      this.connection = undefined
      opened = await (this.options.open ?? openSettingsDatabase)(this.host)
      const [versionRow] = await opened.execute('PRAGMA user_version')
      const version = Number(versionRow.getResultByName('user_version'))
      if (!Number.isSafeInteger(version) || version < 0) throw new Error('SETTINGS_SCHEMA_INVALID')
      if (version > SETTINGS_SCHEMA_VERSION) {
        await opened.close()
        this.setStatus('read-only')
        return this.status
      }
      if (version === 0) {
        const db = opened
        await db.executeTransaction(async () => {
          await db.execute('CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
          await db.execute('CREATE TABLE migrations (name TEXT PRIMARY KEY)')
          await db.execute(`PRAGMA user_version = ${SETTINGS_SCHEMA_VERSION}`)
        })
      }
      const values = new Map<string, SettingsValue>()
      for (const row of await opened.execute('SELECT name, value FROM settings')) {
        const key = String(row.getResultByName('name'))
        if (!this.managed(key)) continue
        const value: unknown = JSON.parse(String(row.getResultByName('value')))
        values.set(key, this.checked(key, value)!)
      }
      const completed = new Set((await opened.execute('SELECT name FROM migrations')).map(row => String(row.getResultByName('name'))))
      for (const [marker, group] of Object.entries(settingsGroups)) {
        if (completed.has(marker)) continue
        const changes = new Map<string, SettingsValue>()
        const read = (key: string, global: boolean) => {
          if (values.has(key)) return
          const value = legacySettingsValue(key, readLegacy(this.host, key, global))
          if (value !== undefined) changes.set(key, value)
        }
        for (const key of group.global) read(SETTINGS_PREFIX + key, true)
        for (const key of group.relative) read(SETTINGS_PREFIX + key, false)
        if (marker === 'legacy-features-v1') for (const key of legacyDynamicKeys(this.host)) read(key, true)
        await this.importValues(opened, marker, changes, values, completed)
      }
      for (const migration of this.migrations.values()) {
        const marker = this.secureMarker(migration.key)
        if (!completed.has(marker)) {
          try {
            const raw = readLegacy(this.host, migration.key, migration.global)
            const value = isSettingsValue(raw) ? this.checked(migration.key, await migration.import(raw)) : undefined
            await this.importValues(opened, marker, value === undefined ? new Map() : new Map([[migration.key, value]]), values, completed)
          } catch { continue /* 密码库暂不可用时让其他配置继续加载。 */ }
        }
        await this.cleanupLegacySecure(migration, values.get(migration.key))
      }
      this.cleanupLegacyAccountToken(values)
      this.cleanupLegacySettings(values, completed)
      const changed = new Set([...this.values.keys(), ...values.keys()])
      this.connection = opened
      this.values = values
      this.completed = completed
      this.setStatus('ready')
      this.publish(changed)
    } catch {
      await opened?.close().catch(() => undefined)
      this.setStatus('unavailable')
    }
    return this.status
  }

  private async importValues(db: HistoryConnection, marker: string, changes: Map<string, SettingsValue>, values: Map<string, SettingsValue>, completed: Set<string>) {
    await db.executeTransaction(async () => {
      for (const [key, value] of changes) await this.write(db, { key, value })
      await db.execute('INSERT INTO migrations (name) VALUES (:name)', { name: marker })
    })
    for (const [key, value] of changes) values.set(key, value)
    completed.add(marker)
  }

  private async cleanupLegacySecure(migration: SettingsMigration, persisted: SettingsValue | undefined) {
    const prefs = this.host.Prefs
    if (!prefs || !migration.cleanupLegacy) return
    for (const global of [Boolean(migration.global), !migration.global]) {
      try {
        const raw = legacyValue(prefs, migration.key, global)
        if (!isSettingsValue(raw)) continue
        const cleanup = await migration.cleanupLegacy(raw, persisted)
        if (!cleanup || raw !== legacyValue(prefs, migration.key, global)) continue
        if (cleanup === true) prefs.clear?.(migration.key, global)
        else if (cleanup.replacement !== raw) prefs.set?.(migration.key, cleanup.replacement, global)
      } catch { /* 下一次打开数据库时重新核对已提交的引用。 */ }
    }
  }

  private cleanupLegacyAccountToken(values: Map<string, SettingsValue>) {
    const key = `${SETTINGS_PREFIX}token`
    const authorizationRequired = 'jadense-account:authorization-required'
    const prefs = this.host.Prefs
    if (!prefs?.set || values.get(key) !== authorizationRequired) return
    for (const global of [false, true]) {
      try {
        const raw = legacyValue(prefs, key, global)
        if (isSettingsValue(raw) && !validateSettingsValue(key, typeof raw === 'string' ? raw.trim() : raw)) {
          prefs.set(key, authorizationRequired, global)
        }
      } catch { /* 老配置中的裸令牌只在初始化时尝试清除。 */ }
    }
  }

  private cleanupLegacySettings(values: Map<string, SettingsValue>, completed: Set<string>) {
    const prefs = this.host.Prefs
    if (!prefs?.clear) return
    const keys = new Set<string>()
    for (const [marker, group] of Object.entries(settingsGroups)) {
      if (!completed.has(marker)) continue
      for (const suffix of [...group.global, ...group.relative]) keys.add(SETTINGS_PREFIX + suffix)
    }
    for (const key of values.keys()) if (isDynamicSettingsKey(key)) keys.add(key)
    for (const key of keys) {
      // 只清理仍与已提交值等价的副本；未知或被并发更新的旧数据保留。
      const persisted = values.get(key)
      if (persisted === undefined || this.migrations.has(key) || key === SETTINGS_PREFIX + 'token') continue
      for (const global of [false, true]) {
        try {
          const raw = legacyValue(prefs, key, global)
          if (raw !== undefined && legacySettingsValue(key, raw) === persisted) prefs.clear(key, global)
        } catch { /* 下次启动重试，不影响已提交配置。 */ }
      }
    }
  }

  private checked(key: string, value: unknown): SettingsValue | undefined {
    if (value === undefined) return undefined
    const migration = this.migrations.get(key)
    if (!isSettingsValue(value) || !(migration ? migration.valid(value) : validateSettingsValue(key, value))) {
      throw new Error('SETTINGS_VALUE_INVALID')
    }
    return value
  }

  private async write(db: HistoryConnection, { key, value }: SettingChange) {
    if (value === undefined) {
      await db.execute('DELETE FROM settings WHERE name = :name', { name: key })
    } else {
      await db.execute('INSERT INTO settings (name, value) VALUES (:name, :value) ON CONFLICT(name) DO UPDATE SET value = excluded.value', {
        name: key, value: JSON.stringify(value),
      })
    }
  }

  private async commit(changes: readonly SettingChange[]) {
    const db = this.connection
    if (!db || changes.some(({ key }) => !this.canCommit(key))) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
    const distinctChanges = [...new Map(changes.map(change => [change.key, change])).values()]
      .filter(({ key, value }) => this.values.get(key) !== value)
    if (!distinctChanges.length) return
    try {
      await db.executeTransaction(async () => {
        for (const change of distinctChanges) await this.write(db, change)
      })
    } catch {
      this.setStatus('unavailable')
      throw new Error('SETTINGS_WRITE_FAILED')
    }
    for (const { key, value } of distinctChanges) {
      if (value === undefined) this.values.delete(key)
      else this.values.set(key, value)
    }
    this.publish(new Set(distinctChanges.map(({ key }) => key)))
  }

  setMany(writes: readonly SettingsWrite[]) {
    if (this.stopping) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
    // 在调用返回前复制和校验，把跨 realm 输入限制为原始值。
    const changes = Array.from(writes, ({ key, value }) => ({ key, value: this.checked(key, value) }))
    return this.enqueue(() => this.commit(changes))
  }

  update(key: string, transform: SettingsUpdate) {
    if (this.stopping) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
    return this.enqueue(async () => {
      if (!this.canCommit(key)) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
      const value = this.checked(key, await transform(this.values.get(key)))
      await this.commit([{ key, value }])
    })
  }

  compareAndSet(key: string, expected: unknown, value: unknown, guards: readonly SettingsWrite[]) {
    if (this.stopping) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
    const matches = [{ key, value: expected }, ...guards].map(({ key, value }) => {
      if (!this.managed(key) || value !== undefined && !isSettingsValue(value)) throw new Error('SETTINGS_VALUE_INVALID')
      return { key, value }
    })
    const change = { key, value: this.checked(key, value) }
    return this.enqueue(async () => {
      if (!this.canCommit(key)) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
      if (matches.some(({ key, value }) => this.values.get(key) !== value)) throw new Error('SETTINGS_VALUE_CHANGED')
      await this.commit([change])
    })
  }

  async stop() {
    this.stopping = true
    await this.tail
    try { await this.connection?.close() }
    finally {
      this.connection = undefined
      this.observers.clear()
      this.statusObservers.clear()
      this.setStatus('uninitialized')
    }
  }
}

/** 只由插件启动层初始化，避免把 DB 连接或服务对象交给任一窗口所有。 */
export function initializeSettingsStore(host: SettingsHost, options: SettingsStoreOptions = {}) {
  const bound = host as BoundHost
  const store = bound.__jadenseSettingsStore ??= new SettingsStore(host, options)
  return store.start()
}

export function waitForSettingsWrites(host?: SettingsHost | null) {
  return getStore(host)?.pendingWrites() ?? Promise.resolve()
}

export function settingsStorageStatus(host?: SettingsHost | null): SettingsStorageStatus {
  return getStore(host)?.status ?? 'uninitialized'
}

export function observeSettingsStorageStatus(host: SettingsHost | null | undefined, handler: () => void) {
  return getStore(host)?.observeStatus(handler) ?? (() => undefined)
}

export function retrySettingsStore(host?: SettingsHost | null) {
  return getStore(host)?.start(true) ?? Promise.resolve<SettingsStorageStatus>('uninitialized')
}

export async function stopSettingsStore(host: SettingsHost) {
  const bound = host as BoundHost
  const store = bound.__jadenseSettingsStore
  try { await store?.stop() }
  finally { if (bound.__jadenseSettingsStore === store) delete bound.__jadenseSettingsStore }
}

/** 显式处理插件参数。未迁移键与离线测试宿主保持原生 Prefs 的同步契约。 */
export function settingsPrefs(host?: SettingsHost | null) {
  const store = getStore(host)
  const legacy = host?.Prefs
  if (!store && !legacy) return undefined
  const managed = (key: string) => store?.managed(key) === true
  const rawWrite = ({ key, value, global }: SettingsWrite) => {
    if (value === undefined) legacy?.clear?.(key, global)
    else legacy?.set?.(key, value, global)
  }
  const setMany = (writes: readonly SettingsWrite[]): void | Promise<void> => {
    if (!writes.some(({ key }) => managed(key))) {
      for (const write of writes) rawWrite(write)
      return
    }
    if (!writes.every(({ key }) => managed(key))) throw new Error('SETTINGS_MIXED_TRANSACTION')
    return store!.setMany(writes)
  }
  return {
    managed,
    writable: (key: string) => managed(key) ? store!.writable(key) : typeof legacy?.set === 'function',
    get: (key: string, global?: boolean): unknown => managed(key) ? store!.read(key) : legacy?.get(key, global),
    set: (key: string, value: unknown, global?: boolean) => setMany([{ key, value, global }]),
    clear: (key: string, global?: boolean) => setMany([{ key, value: undefined, global }]),
    setMany,
    update(key: string, transform: SettingsUpdate, global?: boolean): void | Promise<void> {
      if (managed(key)) return store!.update(key, transform)
      const value = legacy?.get(key, global)
      const result = transform(isSettingsValue(value) ? value : undefined)
      if (typeof result === 'object') return Promise.resolve(result).then(value => rawWrite({ key, value, global }))
      rawWrite({ key, value: result, global })
    },
    compareAndSet(key: string, expected: unknown, value: unknown, global?: boolean, guards: readonly SettingsWrite[] = []): void | Promise<void> {
      if (managed(key)) return store!.compareAndSet(key, expected, value, guards)
      if (legacy?.get(key, global) !== expected || guards.some(({ key, value, global }) => legacy?.get(key, global) !== value)) {
        throw new Error('SETTINGS_VALUE_CHANGED')
      }
      rawWrite({ key, value, global })
    },
    registerObserver(key: string, handler: () => void, global?: boolean): ObserverID | undefined {
      if (managed(key)) return { source: 'settings', id: store!.observe(key, handler) }
      const id = legacy?.registerObserver?.(key, handler, global)
      if (id !== undefined) return { source: 'legacy', id }
    },
    unregisterObserver(id: unknown) {
      if (!id || typeof id !== 'object') return
      const observed = id as ObserverID
      if (observed.source === 'settings' && typeof observed.id === 'symbol') store?.unobserve(observed.id)
      if (observed.source === 'legacy') legacy?.unregisterObserver?.(observed.id)
    },
  }
}
