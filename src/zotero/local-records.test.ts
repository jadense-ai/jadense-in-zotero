import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'
import type { Bindings, HistoryConnection } from '@/chat/chat-history-database'
import { initializeLocalRecords, localRecords, stopLocalRecords } from './local-records'
import { PdfUploadAttempts, PDF_UPLOAD_ATTEMPTS_PREF } from '@/sync/pdf-upload-attempts'
import { TrackingStore } from '@/literature-tracking/store'
import { defaultProfile } from '@/literature-tracking/model'
import { ItemExportService, ITEM_EXPORT_JOBS_PREF, type ExportJob } from './item-management/exports'
import { ItemExportFiles, type ExportFilePlatform } from './item-management/exports-files'
import type { ZoteroLike } from './runtime'
import { PDFOutlineTranslation } from './pdf-outline-translation'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

async function fixture() {
  const db = new DatabaseSync(':memory:'), prefs = new Map<string, unknown>()
  const controls: { fail?: (sql: string, params?: Bindings) => boolean; effect?: (sql: string) => void } = {}
  const host = { Prefs: {
    get: (key: string) => prefs.get(key), set: vi.fn((key: string, value: unknown) => { prefs.set(key, value) }),
    clear: vi.fn((key: string) => { prefs.delete(key) }),
  } }
  const open = async (): Promise<HistoryConnection> => ({
    async execute(sql, params) {
      if (controls.fail?.(sql, params)) throw new Error('Synthetic disk full')
      controls.effect?.(sql)
      const statement = db.prepare(sql), rows = params ? statement.all(params) : statement.all()
      return rows.map((row: Record<string, unknown>) => ({ getResultByName: (name: string) => row[name] }))
    },
    async executeTransaction(work) {
      db.exec('BEGIN IMMEDIATE')
      try { const value = await work(); db.exec('COMMIT'); return value }
      catch (error) { db.exec('ROLLBACK'); throw error }
    },
    async close() { /* 同一内存数据库模拟关闭连接后重新打开。 */ },
  })
  cleanups.push(async () => { await stopLocalRecords(host); db.close() })
  await initializeLocalRecords(host, open)
  return { host, prefs, db, controls, open, store: localRecords(host)! }
}

it('rolls back a failed migration and clears the legacy preference only after a committed retry', async () => {
  const f = await fixture(), raw = JSON.stringify({ one: { value: '合成记录' }, two: { value: 'second' } })
  f.prefs.set('legacy', raw)
  f.controls.fail = (_sql, params) => params?.id === 'two'
  await expect(f.store.migrate('test', 'legacy', value => ({ entries: Object.entries(value as object) }))).rejects.toThrow()
  expect(f.prefs.get('legacy')).toBe(raw)
  expect(f.db.prepare('SELECT * FROM records').all()).toHaveLength(0)
  expect(f.db.prepare('SELECT * FROM migrations').all()).toHaveLength(0)
  f.controls.fail = undefined
  await f.store.migrate('test', 'legacy', value => ({ entries: Object.entries(value as object) }))
  expect(f.store.entries('test')).toHaveLength(2)
  expect(f.prefs.has('legacy')).toBe(false)
})

it('isolates corrupt rows, preserves a diagnostic legacy copy, and restores records larger than a preference', async () => {
  const f = await fixture(), text = '中文😀'.repeat(180_000)
  await f.store.set('test', 'large', { text })
  f.prefs.set('legacy', '{bad legacy')
  await f.store.migrate('legacy-test', 'legacy', () => ({ entries: [] }))
  expect(f.db.prepare('SELECT legacy FROM migrations WHERE namespace=?').get('legacy-test').legacy).toBe(JSON.stringify('{bad legacy'))
  f.db.prepare('INSERT INTO records VALUES(?,?,?)').run('test', 'bad', '{')
  await stopLocalRecords(f.host)
  await initializeLocalRecords(f.host, f.open)
  expect(localRecords(f.host)!.entries('test')).toEqual([['large', { text }]])
  expect(localRecords(f.host)!.issues).toContainEqual({ namespace: 'test', reason: 'invalid-record', count: 1 })
  expect(f.db.prepare('SELECT data FROM records WHERE id=?').get('bad').data).toBe('{')
  expect(f.host.Prefs.set).not.toHaveBeenCalled()
})

it('retains the last committed snapshot after disk failure and accepts a later write', async () => {
  const f = await fixture()
  await f.store.set('test', 'one', { value: 1 })
  f.controls.fail = sql => sql.startsWith('INSERT INTO records')
  await expect(f.store.set('test', 'one', { value: 2 })).rejects.toThrow()
  expect(f.store.entries('test')).toEqual([['one', { value: 1 }]])
  f.controls.fail = undefined
  await f.store.set('test', 'one', { value: 3 })
  expect(f.store.entries('test')).toEqual([['one', { value: 3 }]])
})

it('does not clear a legacy preference changed while its earlier snapshot was migrating', async () => {
  const f = await fixture()
  f.prefs.set('legacy', '{"value":1}')
  f.controls.effect = sql => { if (sql.startsWith('INSERT INTO migrations')) f.prefs.set('legacy', '{"value":2}') }
  await f.store.migrate('test', 'legacy', value => ({ entries: [['row', value]] }))
  expect(f.store.entries('test')).toEqual([['row', { value: 1 }]])
  expect(f.prefs.get('legacy')).toBe('{"value":2}')
})

it('persists PDF association recovery in SQLite and removes expired records across a restart', async () => {
  const f = await fixture(), updatedAt = new Date().toISOString()
  f.prefs.set(PDF_UPLOAD_ATTEMPTS_PREF, JSON.stringify({ expired: { requestId: 'expired', inputFingerprint: 'old', filename: 'old.pdf', updatedAt: '2020-01-01' },
    scope: { requestId: 'same-request', inputFingerprint: 'input', filename: 'synthetic.pdf', updatedAt } }))
  const attempts = new PdfUploadAttempts(f.host)
  await attempts.ready; await attempts.flush()
  expect(attempts.get('expired')).toBeUndefined()
  attempts.update('scope', { stage: 'association', assetFileId: 'synthetic-asset', retryAssociationOnly: true })
  await attempts.flush()
  expect(attempts.persistent).toBe(true)
  const restarted = new PdfUploadAttempts({ Prefs: f.host.Prefs, __jadenseLocalRecords: f.store } as Parameters<typeof localRecords>[0])
  await restarted.ready
  expect(restarted.get('scope')).toMatchObject({ requestId: 'same-request', assetFileId: 'synthetic-asset' })
  expect(f.prefs.has(PDF_UPLOAD_ATTEMPTS_PREF)).toBe(false)
  expect(f.host.Prefs.set).not.toHaveBeenCalled()
})

it('migrates radar state into separate records and updates only a changed receipt', async () => {
  const f = await fixture(), legacy = { version: 2, profile: defaultProfile(), runs: [], schedule: { day: '2026-12-08' }, cache: { one: 'cached' }, imports: { one: { libraryID: 1 } } }
  const io = { readUTF8: async () => JSON.stringify(legacy), writeUTF8: vi.fn() }
  const tracking = new TrackingStore(io, { profileDir: 'synthetic', join: (...parts) => parts.join('/') }, f.store)
  await tracking.load()
  expect(tracking.state.schedule.day).toBe('2026-12-08')
  const writes: string[] = []
  f.controls.effect = sql => { if (sql.startsWith('INSERT INTO records')) writes.push(sql) }
  tracking.state.imports.one.itemID = 42
  expect(await tracking.save()).toBe(true)
  expect(writes).toHaveLength(1)
  expect(io.writeUTF8).not.toHaveBeenCalled()
  const again = new TrackingStore(io, { profileDir: 'synthetic', join: (...parts) => parts.join('/') }, f.store)
  await again.load()
  expect(again.state.imports.one.itemID).toBe(42)
})

it('restores a large export scope beside a damaged job and commits only the changed job', async () => {
  const f = await fixture()
  const job: ExportJob = { id: 'synthetic-export', scope: { kind: 'items', refs: Array.from({ length: 20_000 }, (_, id) => ({ libraryID: 1, itemID: id + 1, itemKey: 'SYNTHETIC-ITEM-IDENTITY-' + String(id).padStart(32, '0') })) },
    translatorID: 'synthetic', translatorLabel: 'Synthetic', translatorSignature: 'a'.repeat(64), outputPath: '/synthetic/references.bib', expectedOutput: null,
    schedule: { kind: 'changes' }, enabled: true, pending: false }
  expect(new TextEncoder().encode(JSON.stringify(job)).byteLength).toBeGreaterThan(1_048_576)
  await f.store.set('item-exports', job.id, job)
  await f.store.set('item-exports', 'bad', { id: 'bad', scope: null })
  const files = new ItemExportFiles({ IOUtils: {}, PathUtils: { normalize: (p: string) => p, parent: () => '/synthetic', filename: () => 'references.bib' }, crypto, TextEncoder } as unknown as ExportFilePlatform)
  const exports = new ItemExportService(f.host as unknown as ZoteroLike, { files })
  cleanups.unshift(() => exports.stop())
  await exports.ready
  expect(exports.canSchedule).toBe(true)
  expect(exports.recoveryIssues).toBe(1)
  expect(exports.jobs()[0].scope.refs).toHaveLength(20_000)
  await exports.pauseJob(job.id)
  expect(f.store.entries('item-exports').find(([id]) => id === job.id)?.[1]).toMatchObject({ enabled: false })
  expect(f.store.entries('item-exports').some(([id]) => id === 'bad')).toBe(true)
  expect(f.prefs.has(ITEM_EXPORT_JOBS_PREF)).toBe(false)
  await exports.removeJob(job.id)
  expect(f.store.entries('item-exports').map(([id]) => id)).toEqual(['bad'])
})

it('keeps a download event arriving before the persisted outline queue finishes loading', async () => {
  const f = await fixture()
  await f.store.set('outline-pending-downloads', '12', { identity: '1-TESTPDF1', updatedAt: Date.now() })
  let notify!: (event: string, type: string, ids: number[]) => void
  const getFilePathAsync = vi.fn(async () => false as const)
  const host = { ...f.host, __jadenseLocalRecords: f.store, Items: { get: () => ({ id: 12, libraryID: 1, key: 'TESTPDF1', isPDFAttachment: () => true, getFilePathAsync }) },
    Notifier: { registerObserver: (receiver: { notify: typeof notify }) => { notify = receiver.notify; return 'test' }, unregisterObserver() {} } }
  const runtime = new PDFOutlineTranslation(host as unknown as ZoteroLike, 'test')
  cleanups.unshift(async () => { runtime.dispose(); await runtime.flush() })
  notify('download', 'file', [12])
  await runtime.ready
  await vi.waitFor(() => expect(getFilePathAsync).toHaveBeenCalled())
  await runtime.flush()
  expect(f.store.entries('outline-pending-downloads')).toEqual([['12', { identity: '1-TESTPDF1', updatedAt: expect.any(Number) }]])
})

it('upgrades a legacy live upload owner without losing newer in-memory association state or its lock', async () => {
  const f = await fixture(), updatedAt = new Date().toISOString()
  const persisted = { scopeKey: 'scope', requestId: 'same', inputFingerprint: 'input', filename: 'synthetic.pdf', stage: 'prepared', updatedAt }
  f.prefs.set(PDF_UPLOAD_ATTEMPTS_PREF, JSON.stringify({ scope: persisted }))
  const previous = { records: { scope: { ...persisted, stage: 'association', assetFileId: 'in-memory-asset' } }, locks: new Set(['scope']), persistent: false }
  const host = { ...f.host, __jadenseLocalRecords: f.store, __jadensePdfUploadAttempts: previous } as unknown as ConstructorParameters<typeof PdfUploadAttempts>[0]
  const attempts = new PdfUploadAttempts(host)
  await attempts.ready; await attempts.flush()
  expect(attempts.lock('scope')).toBe(false)
  expect(attempts.get('scope')?.assetFileId).toBe('in-memory-asset')
  expect(f.store.entries('pdf-upload-attempts')[0][1]).toMatchObject({ assetFileId: 'in-memory-asset' })
  attempts.unlock('scope')
})
