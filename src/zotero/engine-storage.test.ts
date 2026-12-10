/** 引擎目录迁移回归：只在目标完整可用后切换偏好，失败时保留源数据。 */
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'
import type { ZoteroLike } from './runtime'
import { changeEngineStorage, engineStorageRoot, ensureEngineStorageAvailable, retryEngineStorageCleanup, storageRecovery } from './engine-storage'
import { initializeSettingsStore, stopSettingsStore } from './settings-store'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function fixture() {
  const dirs = new Set(['/', '/profile']), files = new Map<string, Uint8Array>(), prefs = new Map<string, unknown>()
  const normalized = (value: string) => path.posix.normalize(value)
  const put = (name: string, value: string) => { const file = normalized(name); let parent = path.posix.dirname(file); while (!dirs.has(parent)) { dirs.add(parent); parent = path.posix.dirname(parent) } files.set(file, new TextEncoder().encode(value)) }
  const io = {
    exists: async (name: string) => dirs.has(normalized(name)) || files.has(normalized(name)),
    makeDirectory: async (name: string, options: { ignoreExisting: boolean }) => { const folder = normalized(name); if (dirs.has(folder) && !options.ignoreExisting) throw new Error('exists'); let parent = folder; while (!dirs.has(parent)) { dirs.add(parent); parent = path.posix.dirname(parent) } },
    getChildren: async (name: string) => { const folder = normalized(name); if (!dirs.has(folder)) throw new Error('missing'); return [...new Set([...dirs, ...files.keys()].filter(v => v !== folder && path.posix.dirname(v) === folder))] },
    stat: async (name: string) => { const v = normalized(name); if (dirs.has(v)) return { type: 'directory', size: 0 }; const b = files.get(v); if (!b) throw new Error('missing'); return { type: 'regular', size: b.length } },
    copy: vi.fn(async (from: string, to: string) => { const v = files.get(normalized(from)); if (!v) throw new Error('missing source'); files.set(normalized(to), v.slice()) }),
    move: async (from: string, to: string) => { const a = normalized(from), b = normalized(to); for (const e of [...dirs]) if (e === a || e.startsWith(a + '/')) { dirs.delete(e); dirs.add(b + e.slice(a.length)) } for (const [e, v] of [...files]) if (e.startsWith(a + '/')) { files.delete(e); files.set(b + e.slice(a.length), v) } },
    remove: vi.fn(async (name: string) => { const root = normalized(name); for (const e of [...dirs]) if (e === root || e.startsWith(root + '/')) dirs.delete(e); for (const e of [...files.keys()]) if (e === root || e.startsWith(root + '/')) files.delete(e) }),
    read: async (name: string, options?: { offset: number; maxBytes: number }) => { const v = files.get(normalized(name)); if (!v) throw new Error('missing'); return options ? v.slice(options.offset, options.offset + options.maxBytes) : v.slice() },
    readUTF8: async (name: string) => { const v = files.get(normalized(name)); if (!v) throw new Error('missing'); return new TextDecoder().decode(v) },
    writeUTF8: async (name: string, value: string) => { put(name, value) },
  }
  vi.stubGlobal('IOUtils', io)
  vi.stubGlobal('PathUtils', { profileDir: '/profile', join: path.posix.join, normalize: normalized, parent: path.posix.dirname, filename: path.posix.basename })
  const host = { Prefs: { get: (n: string) => prefs.get(n), set: (n: string, v: unknown) => { prefs.set(n, v) }, clear: (n: string) => { prefs.delete(n) } } } as ZoteroLike
  return { dirs, files, prefs, io, host, put }
}

it('moves uninstalled/installed roots with verification, short Windows staging paths, and Unix venv symlink skipping', async () => {
  const f1 = fixture()
  const r1 = await changeEngineStorage(f1.host, 'ocr', '/other/new')
  expect(r1).toMatchObject({ moved: true, root: '/other/new/jadense-ocr/v1' })
  await expect(ensureEngineStorageAvailable(f1.host, 'ocr')).resolves.toBe(r1.root)

  const f2 = fixture()
  f2.put('/profile/jadense-pdf-translation/runtime/python.exe', 'engine')
  f2.put('/profile/jadense-pdf-translation/tasks/abc/artifact.json', 'result')
  const phases: string[] = []
  const r2 = await changeEngineStorage(f2.host, 'pdf', '/other', { progress: p => phases.push(p), validate: async root => { expect(root).toBe('/other/jadense-pdf-translation') } })
  expect(r2.moved).toBe(true); expect(f2.dirs.has('/profile/jadense-pdf-translation')).toBe(false); expect(phases).toContain('verify')

  const f3 = fixture(), taskID = 'a'.repeat(64), deepParent = '/external/' + 'x'.repeat(140)
  f3.put(`/profile/jadense-pdf-translation/tasks/${taskID}/artifact.json`, 'result')
  const origMkdir = f3.io.makeDirectory
  f3.io.makeDirectory = async (n, o) => { if (n.length > 255) throw new Error('Windows path too long'); return origMkdir(n, o) }
  f3.io.copy.mockImplementation(async (from, to) => { if (to.length > 255) throw new Error('Windows path too long'); f3.files.set(to, f3.files.get(from)!.slice()) })
  await expect(changeEngineStorage(f3.host, 'pdf', deepParent)).resolves.toMatchObject({ moved: true })

  const f4 = fixture(), link = '/profile/jadense-pdf-translation/.venv/bin/python'
  f4.put('/profile/jadense-pdf-translation/.venv/bin/python3', 'interpreter')
  f4.put('/profile/jadense-pdf-translation/tasks/abc/artifact.json', 'result')
  const origChildren = f4.io.getChildren
  f4.io.getChildren = async n => n === path.posix.dirname(link) ? [...await origChildren(n), link] : origChildren(n)
  vi.stubGlobal('Ci', { nsIFile: {} })
  vi.stubGlobal('Cc', { '@mozilla.org/file/local;1': { createInstance: () => { let file = ''; return { initWithPath: (n: string) => { file = n }, isSymlink: () => file === link } } } })
  await expect(changeEngineStorage(f4.host, 'pdf', '/other', { validate: async root => { expect(f4.files.has(`${root}/.venv/bin/python3`)).toBe(true); expect(f4.files.has(`${root}/.venv/bin/python`)).toBe(false) } })).resolves.toMatchObject({ moved: true })
})

it('moves OCR and PDF independently, returns to default profile, distinguishes Unix case, and detects disconnected drives', async () => {
  const { host, put, files, dirs } = fixture()
  put('/profile/jadense-ocr/v1/uv-cache/partial.whl', 'downloaded bytes')
  put('/profile/jadense-pdf-translation/tasks/abc/output.pdf', 'old result')
  await changeEngineStorage(host, 'ocr', '/external/OCR')
  await changeEngineStorage(host, 'pdf', '/external/PDF')
  await changeEngineStorage(host, 'ocr', '')
  expect(engineStorageRoot(host, 'ocr')).toBe('/profile/jadense-ocr/v1')
  expect(files.has('/profile/jadense-ocr/v1/uv-cache/partial.whl')).toBe(true)
  expect(engineStorageRoot(host, 'pdf')).toBe('/external/PDF/jadense-pdf-translation')

  const caseMove = await changeEngineStorage(host, 'pdf', '/external/pdf')
  expect(caseMove).toMatchObject({ moved: true, root: '/external/pdf/jadense-pdf-translation' })

  await changeEngineStorage(host, 'ocr', '/removable')
  files.delete('/removable/jadense-ocr/v1/.jadense-storage-id')
  await expect(ensureEngineStorageAvailable(host, 'ocr')).rejects.toThrow()
  expect(engineStorageRoot(host, 'ocr')).toBe('/removable/jadense-ocr/v1')
  expect(dirs.has('/profile/jadense-ocr/v1')).toBe(false)
})

it('retains source on validation, busy, overlapping, existing target, bad copy bytes, unwritable dest, or SQLite commit failure', async () => {
  const f1 = fixture(); f1.put('/profile/jadense-ocr/v1/runtime/python.exe', 'python')
  await expect(changeEngineStorage(f1.host, 'ocr', '/other', { validate: async () => { throw new Error('broken') } })).rejects.toThrow('broken')
  expect(engineStorageRoot(f1.host, 'ocr')).toBe('/profile/jadense-ocr/v1')
  expect(f1.files.has('/other/jadense-ocr/v1/runtime/python.exe')).toBe(false)

  const f2 = fixture(); f2.put('/profile/jadense-pdf-translation/worker.py', 'source')
  await expect(changeEngineStorage(f2.host, 'pdf', '/other', { busy: () => 'busy' })).rejects.toThrow('busy')
  await expect(changeEngineStorage(f2.host, 'pdf', '/profile/jadense-pdf-translation/nested')).rejects.toThrow()
  f2.put('/other/jadense-pdf-translation/user.txt', 'existing')
  await expect(changeEngineStorage(f2.host, 'pdf', '/other')).rejects.toThrow()

  const f3 = fixture(); f3.put('/profile/jadense-pdf-translation/tasks/one.pdf', 'result')
  f3.io.copy.mockImplementationOnce(async (_from: string, to: string) => { f3.files.set(to, new TextEncoder().encode('broken')) })
  await expect(changeEngineStorage(f3.host, 'pdf', '/external')).rejects.toThrow()
  const origMkdir = f3.io.makeDirectory
  f3.io.makeDirectory = async (n, o) => { if (n === '/denied') throw new Error('access denied'); return origMkdir(n, o) }
  await expect(changeEngineStorage(f3.host, 'pdf', '/denied')).rejects.toThrow('access denied')
  expect(engineStorageRoot(f3.host, 'pdf')).toBe('/profile/jadense-pdf-translation')

  const f4 = fixture()
  Object.assign(f4.host.Prefs!, { rootBranch: { getChildList: () => [] } })
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const sqlite = new DatabaseSync(':memory:')
  let failDb = false
  const status = await initializeSettingsStore(f4.host, {
    open: async () => ({
      async execute(sql, bindings) {
        if (failDb && bindings?.name === 'extensions.jadenseInZotero.ocrEngineStorage') throw new Error('db write fail')
        const stmt = sqlite.prepare(sql)
        return (bindings ? stmt.all(bindings) : stmt.all()).map((row: Record<string, unknown>) => ({ getResultByName: (n: string) => row[n] }))
      },
      async executeTransaction(work) { sqlite.exec('BEGIN IMMEDIATE'); try { const r = await work(); sqlite.exec('COMMIT'); return r } catch (e) { sqlite.exec('ROLLBACK'); throw e } },
      async close() { sqlite.close() },
    }),
  })
  try {
    expect(status).toBe('ready'); f4.put('/profile/jadense-ocr/v1/runtime/python.exe', 'engine'); failDb = true
    await expect(changeEngineStorage(f4.host, 'ocr', '/other')).rejects.toThrow('SETTINGS_WRITE_FAILED')
    expect(engineStorageRoot(f4.host, 'ocr')).toBe('/profile/jadense-ocr/v1')
  } finally { await stopSettingsStore(f4.host) }
})

it('recovers failed post-commit source cleanup and interrupted copy staging cleanly', async () => {
  const f1 = fixture(); f1.put('/profile/jadense-pdf-translation/worker.py', 'engine')
  const origRemove = f1.io.remove.getMockImplementation()!
  f1.io.remove.mockImplementation(async (n: string) => { if (n === '/profile/jadense-pdf-translation') throw new Error('locked'); return origRemove(n) })
  const moved = await changeEngineStorage(f1.host, 'pdf', '/other')
  expect(moved.cleanupError).toBe('locked'); expect((await storageRecovery('pdf'))?.phase).toBe('commit')
  f1.io.remove.mockImplementation(origRemove)
  await expect(retryEngineStorageCleanup(f1.host, 'pdf')).resolves.toBe(true)
  expect(await storageRecovery('pdf')).toBeUndefined()

  const f2 = fixture(); f2.put('/profile/jadense-pdf-translation/tasks/one.pdf', 'result')
  const ctrl = new AbortController()
  await expect(changeEngineStorage(f2.host, 'pdf', '/external', { signal: ctrl.signal, progress: p => { if (p === 'copy') ctrl.abort() } })).rejects.toMatchObject({ name: 'AbortError' })
  expect((await storageRecovery('pdf'))?.phase).toBe('copy')
  await expect(retryEngineStorageCleanup(f2.host, 'pdf', () => 'still reading')).rejects.toThrow('still reading')
  await expect(retryEngineStorageCleanup(f2.host, 'pdf')).resolves.toBe(true)
  expect(await storageRecovery('pdf')).toBeUndefined()
  expect(f2.files.has('/external/jadense-pdf-translation/tasks/one.pdf')).toBe(false)
})

it('fences unsettled stuck copies and timed-out cleanups until disk I/O settles', async () => {
  const f1 = fixture(); f1.put('/profile/jadense-pdf-translation/tasks/one.pdf', 'result')
  let finishCopy!: () => void
  f1.io.copy.mockImplementation(async (from: string, to: string) => { await new Promise<void>(r => { finishCopy = r }); f1.files.set(to, f1.files.get(from)!.slice()) })
  const ctrl1 = new AbortController()
  const moving = changeEngineStorage(f1.host, 'pdf', '/external', { signal: ctrl1.signal })
  await vi.waitFor(() => expect(finishCopy).toBeTypeOf('function'))
  ctrl1.abort(); await expect(moving).rejects.toMatchObject({ name: 'AbortError' })
  await expect(changeEngineStorage(f1.host, 'pdf', '/another')).rejects.toThrow()
  finishCopy()
  await vi.waitFor(() => expect((f1.host as ZoteroLike & { __jadenseStorageUnsettled?: Set<string> }).__jadenseStorageUnsettled?.size).toBe(0))
  await expect(retryEngineStorageCleanup(f1.host, 'pdf')).resolves.toBe(true)

  const f2 = fixture(); f2.put('/profile/jadense-pdf-translation/tasks/one.pdf', 'result')
  const ctrl2 = new AbortController()
  await expect(changeEngineStorage(f2.host, 'pdf', '/external', { signal: ctrl2.signal, progress: p => { if (p === 'copy') ctrl2.abort() } })).rejects.toMatchObject({ name: 'AbortError' })
  let finishRemove!: () => void
  const stage = (await storageRecovery('pdf'))!.stage, origRemove = f2.io.remove.getMockImplementation()!
  f2.io.remove.mockImplementation(async (n: string) => { if (n === stage) await new Promise<void>(r => { finishRemove = r }); return origRemove(n) })
  vi.useFakeTimers()
  const timedCleanup = expect(retryEngineStorageCleanup(f2.host, 'pdf')).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(120001); await timedCleanup
  await expect(changeEngineStorage(f2.host, 'pdf', '/another')).rejects.toThrow()
  finishRemove(); await vi.advanceTimersByTimeAsync(1)
})
