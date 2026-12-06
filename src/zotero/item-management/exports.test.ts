import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ItemRef } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import { ItemExportService, ITEM_EXPORT_JOBS_PREF, type ExportScope } from './exports'
import { ItemExportFiles, type ExportFilePlatform } from './exports-files'
import type { ItemManagementHost, NativeSnapshot } from './host'
import type { CollectionScopeRef } from './scope'

const sourceID = '37d6258b-d1d6-483c-8b8d-5bc0779914cc'
const newID = 'fa3caf61-f5cc-4765-83d9-de5b68ef5a3a'
const output = '/tests/references.bib'
const ref = (id: number): ItemRef => ({ libraryID: 1, itemKey: `PAPER${id}`, itemID: id })
const items = (...ids: number[]): ExportScope => ({ kind: 'items', refs: ids.map(ref) })
const collection: CollectionScopeRef = { libraryID: 1, collectionKey: 'FROZEN', collectionID: 12, name: 'Synthetic collection' }
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const opened: ItemExportService[] = []
const win = { closed: false } as Window

function setup() {
  let sequence = 0
  const picked: Array<{ path: string; reply: number }> = []
  const saved = new Map<string, { text: string; permissions: number; type: string }>()
  const prefs = new Map<string, unknown>()
  const installed = [{ translatorID: sourceID, label: 'Installed BibTeX', target: 'bib', displayOptions: { other: 4, exportFileData: true } }]
  const notify = { send: (_event: string, _type: string, _ids: readonly unknown[]) => {} }
  class Picker {
    modeSave = 1; modeOpen = 2; returnOK = 0; returnCancel = 1; returnReplace = 2
    defaultString = ''; defaultExtension = ''; file = ''
    init() {} appendFilter() {}
    async show() {
      const reply = picked.shift() ?? { path: '', reply: 1 }
      this.file = reply.path
      return reply.reply
    }
  }
  const hold = (path: string) => {
    const entry = saved.get(path)
    if (!entry) throw new DOMException('Missing', 'NotFoundError')
    return entry
  }
  const platform: ExportFilePlatform = {
    ChromeUtils: { importESModule: () => ({ FilePicker: Picker }) },
    PathUtils: { normalize: posix.normalize, parent: posix.dirname, filename: posix.basename, join: posix.join },
    TextEncoder,
    crypto: {
      randomUUID: () => `00000000-0000-0000-0000-${String(sequence++).padStart(12, '0')}`,
      subtle: { digest: async (_algorithm: unknown, bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer } as SubtleCrypto,
    },
    IOUtils: {
      stat: vi.fn(async path => ({ type: hold(path).type, size: hold(path).text.length, permissions: hold(path).permissions })),
      computeHexDigest: vi.fn(async path => sha(hold(path).text)),
      readUTF8: vi.fn(async path => hold(path).text),
      createUniqueFile: vi.fn(async (parent, prefix, permissions) => {
        const path = posix.join(parent, prefix)
        saved.set(path, { text: '', permissions, type: 'regular' })
        return path
      }),
      setPermissions: vi.fn(async (path, permissions) => { hold(path).permissions = permissions }),
      writeUTF8: vi.fn(async (path, text) => { hold(path).text = text }),
      move: vi.fn(async (from, to, options) => {
        if (options.noOverwrite && saved.has(to)) throw new DOMException('Already exists', 'NoModificationAllowedError')
        saved.set(to, hold(from)); saved.delete(from)
      }),
      remove: vi.fn(async path => { saved.delete(path) }),
    },
  }
  const put = (path: string, text: string, permissions = 0o600) => saved.set(path, { text, permissions, type: 'regular' })
  const files = new ItemExportFiles(platform)
  let code = 'Original installed translator source'
  const render = vi.fn(async (value: unknown[]) => value.map(item => (item as { id: number }).id).join(','))
  const setOptions = vi.fn()
  const setTranslator = vi.fn()
  class NativeExport {
    private rows: unknown[] = []
    string?: string
    async getTranslators() { return installed }
    setItems(value: unknown[]) { this.rows = value }
    setTranslator(value: unknown) { setTranslator(value) }
    setDisplayOptions(value: unknown) { setOptions(value) }
    async translate() { this.string = await render(this.rows) }
  }
  const registerObserver = vi.fn((receiver: { notify: typeof notify.send }) => { notify.send = receiver.notify; return 'subscription' })
  const unregisterObserver = vi.fn()
  const getSavePath = (data: { label: string }) => '/tests/translators/' + data.label + '.js'
  const zotero = {
    Notifier: { registerObserver, unregisterObserver },
    Prefs: {
      get: vi.fn((key: string) => prefs.get(key)),
      set: vi.fn((key: string, value: unknown) => { prefs.set(key, value) }),
    },
    Translate: { Export: NativeExport },
    Translators: {
      get: (id: string) => installed.find(t => t.translatorID === id),
      getCodeForTranslator: async () => code,
      getSavePath,
      reinit: vi.fn(async () => { installed.push({ translatorID: newID, label: 'Test } quoted " label', target: 'bib', displayOptions: { other: 4, exportFileData: false } }) }),
    },
  }
  let current = [ref(1), ref(2)], collectionExists = true
  const dirty = new Set<number>()
  const missing = new Set<number>()
  const readItems: Pick<ItemManagementHost, 'read'> = {
    read: vi.fn(async identity => {
      const id = identity.itemID!
      if (missing.has(id)) return undefined
      return { item: { id, hasChanged: () => dirty.has(id) } } as NativeSnapshot
    }),
  }
  const service = () => {
    const instance = new ItemExportService(zotero as unknown as ZoteroLike, { files, readItems,
      readCollection: async () => collectionExists ? collection : undefined, collectCollections: async () => current })
    opened.push(instance)
    return instance
  }
  return { service, files, platform, prefs, saved, render, picked, put, installed, zotero, notify, registerObserver, unregisterObserver, setOptions,
    setTranslator, dirty, missing, setCollection: (refs: ItemRef[]) => { current = refs },
    loseCollection: () => { collectionExists = false }, changeCode: () => { code += '; edited' } }
}

afterEach(async () => {
  for (const service of opened.splice(0)) await service.stop()
  vi.useRealTimers()
})

describe('native literature export', () => {
  it('invokes the installed translator once for a deduplicated, frozen collection selection', async () => {
    const f = setup(), service = f.service()
    expect(f.registerObserver).not.toHaveBeenCalled()
    expect(await service.listTranslators()).toEqual([{ id: sourceID, label: 'Installed BibTeX', extension: 'bib' }])
    f.picked.push({ path: output, reply: 0 })
    const scope: ExportScope = { kind: 'collections', refs: [collection], includeChildren: true, snapshot: [ref(8), ref(8), ref(1)] }
    await expect(service.exportOnce(win, scope, sourceID)).resolves.toBe(true)
    expect(f.setTranslator.mock.calls).toEqual([[f.installed[0]]])
    expect(f.setOptions.mock.calls).toEqual([[{ other: 4, exportFileData: false, exportNotes: false, includeAnnotations: false }]])
    expect(f.saved.get(output)).toMatchObject({ text: '8,1', permissions: 0o600 })
    expect(f.zotero.Prefs.set).not.toHaveBeenCalled()
    await expect(service.exportOnce(win, scope, sourceID)).resolves.toBe(false)
    await expect(service.exportOnce(win, scope, 'removed-translator')).rejects.toMatchObject({ code: 'translator' })
  })

  it('rechecks the approved output after staging and preserves a concurrent edit', async () => {
    const f = setup(), service = f.service()
    f.put(output, 'before', 0o660)
    f.picked.push({ path: output, reply: 2 })
    const io = f.platform.IOUtils!
    vi.mocked(io.writeUTF8).mockImplementationOnce(async (tmp, text) => {
      f.put(tmp, text)
      f.put(output, 'edited externally', 0o660)
    })
    await expect(service.exportOnce(win, items(1), sourceID)).rejects.toMatchObject({ code: 'output-changed' })
    expect([...f.saved]).toEqual([[output, { text: 'edited externally', permissions: 0o660, type: 'regular' }]])
    expect(io.move).not.toHaveBeenCalled()
  })

  it('requires replacement confirmation and preserves writable file modes on atomic replacement', async () => {
    const f = setup(), service = f.service()
    f.put(output, 'existing', 0o664)
    f.picked.push({ path: output, reply: 0 }, { path: output, reply: 2 })
    await expect(service.exportOnce(win, items(1), sourceID)).rejects.toMatchObject({ code: 'output-changed' })
    await expect(service.exportOnce(win, items(1), sourceID)).resolves.toBe(true)
    expect(f.saved.get(output)).toMatchObject({ text: '1', permissions: 0o664 })
    f.put(output, 'read only', 0o444)
    f.picked.push({ path: output, reply: 2 })
    await expect(service.exportOnce(win, items(1), sourceID)).rejects.toMatchObject({ code: 'write' })
    expect(f.saved.get(output)?.text).toBe('read only')
  })

  it('cleans a partial staging write without changing the previously exported file', async () => {
    const f = setup(), service = f.service()
    f.put(output, 'before')
    f.picked.push({ path: output, reply: 2 })
    vi.mocked(f.platform.IOUtils!.writeUTF8).mockImplementationOnce(async (tmp, text) => {
      f.put(tmp, text.slice(0, 1))
      throw new Error('Disk full')
    })
    await expect(service.exportOnce(win, items(1), sourceID)).rejects.toMatchObject({ code: 'write' })
    expect([...f.saved.keys()]).toEqual([output])
    expect(f.saved.get(output)?.text).toBe('before')
  })

  it('reserves the output while an independent style or item export is staging it', async () => {
    const f = setup()
    const blocking = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
    const io = f.platform.IOUtils!
    vi.mocked(io.writeUTF8).mockImplementationOnce(async (tmp, text) => {
      blocking.resolve()
      await release.promise
      f.put(tmp, text)
    })
    const first = f.files.replace(output, 'first', null)
    await blocking.promise
    await expect(f.files.replace(output, 'second', null)).rejects.toMatchObject({ code: 'output-in-use' })
    release.resolve()
    await first
    expect(f.saved.get(output)?.text).toBe('first')
  })

  it('validates a reviewed local export converter and requires an unoccupied ID and path', async () => {
    const f = setup(), service = f.service()
    const label = 'Test } quoted " label'
    const local = '/tests/export.js'
    const metadata = { label, translatorID: newID, translatorType: 2, target: 'bib', creator: 'Synthetic',
      minVersion: '8', maxVersion: '', priority: 100, browserSupport: 'g', inRepository: true, lastUpdated: '2026-10-01 01:02:03' }
    const text = (fields: object) => JSON.stringify({ ...metadata, ...fields }) + '\nfunction doExport() {}'
    f.picked.push({ path: local, reply: 0 }, { path: local, reply: 0 }, { path: local, reply: 0 })
    f.put(local, text({ translatorType: 4 }))
    await expect(service.reviewConverter(win)).rejects.toMatchObject({ code: 'install-invalid' })
    f.put(local, text({ translatorID: sourceID }))
    const collision = await service.reviewConverter(win)
    await expect(service.installConverter(win, collision!)).rejects.toMatchObject({ code: 'install-replaced' })
    f.put(local, text({ translatorType: 3 }))
    const review = await service.reviewConverter(win)
    expect(review).toEqual({ label, creator: 'Synthetic', id: newID })
    await expect(service.installConverter(win, { ...review! })).rejects.toMatchObject({ code: 'install-invalid' })
    await expect(service.installConverter(win, review!)).resolves.toEqual({ label, id: newID, extension: 'bib' })
    expect(f.saved.get(f.zotero.Translators.getSavePath({ label }))?.text).toContain('"inRepository": false')
    expect(f.saved.get(f.zotero.Translators.getSavePath({ label }))?.text).toContain('"translatorType": 3')
  })
})

describe('explicit recurring export', () => {
  it('updates current collection membership after coalesced changes and skips identical output', async () => {
    vi.useFakeTimers()
    const f = setup(), service = f.service()
    f.picked.push({ path: output, reply: 0 })
    const job = await service.register(win, { kind: 'collections', refs: [collection], includeChildren: false, snapshot: [ref(8)] }, sourceID)
    expect(job).toMatchObject({ enabled: true, itemCount: 2 })
    expect(f.saved.get(output)?.text).toBe('1,2')
    expect(f.registerObserver).toHaveBeenCalledTimes(1)
    f.setCollection([ref(3)])
    for (let i = 0; i < 5; i++) f.notify.send('add', 'collection-item', [`12-${i}`])
    await vi.advanceTimersByTimeAsync(1_250)
    expect(f.render).toHaveBeenCalledTimes(2)
    expect(f.saved.get(output)?.text).toBe('3')
    await service.runJob(job!.id)
    expect(f.platform.IOUtils!.move).toHaveBeenCalledTimes(2)
    f.loseCollection()
    await service.runJob(job!.id)
    expect(service.jobs()[0]).toMatchObject({ enabled: false, error: 'scope' })
    expect(f.saved.get(output)?.text).toBe('3')
    expect(f.unregisterObserver).toHaveBeenCalledWith('subscription')
  })

  it('protects changed output during opt-in scheduling across restarts and requires explicit authorization to resume', async () => {
    const f = setup(), first = f.service()
    f.picked.push({ path: output, reply: 0 })
    const registered = (await first.register(win, items(1, 2), sourceID))!
    await first.stop()
    f.put(output, 'user restored previous edit')
    const second = f.service()
    await second.runJob(registered.id)
    expect(second.jobs()[0]).toMatchObject({ enabled: false, error: 'output-changed', expectedOutput: sha('1,2') })
    expect(f.saved.get(output)?.text).toBe('user restored previous edit')
    f.picked.push({ path: output, reply: 2 })
    await second.resumeJob(win, registered.id)
    expect(second.jobs()[0]).toMatchObject({ enabled: true, expectedOutput: sha('1,2') })
    expect(f.saved.get(output)?.text).toBe('1,2')
  })

  it('runs daily on local time and pauses on native translator updates without executing changed code', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 5, 12, 59, 50))
    const f = setup(), service = f.service()
    f.picked.push({ path: output, reply: 0 })
    const scheduled = (await service.register(win, items(1), sourceID, { kind: 'daily', time: '13:00' }))!
    expect(f.registerObserver).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(f.render).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(f.render).toHaveBeenCalledTimes(2)
    expect(f.platform.IOUtils!.move).toHaveBeenCalledTimes(1)
    f.changeCode()
    await service.runJob(scheduled.id)
    expect(f.render).toHaveBeenCalledTimes(2)
    expect(service.jobs()[0]).toMatchObject({ enabled: false, error: 'translator-changed' })
  })

  it('stops a pending run when paused before replacement and preserves previously good output', async () => {
    const f = setup(), service = f.service()
    f.picked.push({ path: output, reply: 0 })
    const saved = (await service.register(win, items(1), sourceID))!
    let release!: () => void
    const entered = Promise.withResolvers<void>()
    f.render.mockImplementationOnce(() => new Promise(resolve => {
      release = () => resolve('changed')
      entered.resolve()
    }))
    const run = service.runJob(saved.id)
    await entered.promise
    service.pauseJob(saved.id)
    release()
    await run
    expect(f.saved.get(output)?.text).toBe('1')
    expect(service.jobs()[0].enabled).toBe(false)
  })

  it('keeps a prior interrupted commit for review and rejects scheduling when its store is malformed', async () => {
    const f = setup(), first = f.service()
    f.picked.push({ path: output, reply: 0 })
    const registered = (await first.register(win, items(1), sourceID))!
    await first.stop()
    f.prefs.set(ITEM_EXPORT_JOBS_PREF, JSON.stringify({ version: 1, jobs: [{ ...registered, pending: true }] }))
    const recovered = f.service()
    expect(recovered.jobs()[0]).toMatchObject({ enabled: false, pending: false, error: 'interrupted' })
    await recovered.stop()
    f.prefs.set(ITEM_EXPORT_JOBS_PREF, '{damaged')
    const damaged = f.service()
    expect(damaged.canSchedule).toBe(false)
    await expect(damaged.register(win, items(1), sourceID)).rejects.toMatchObject({ code: 'storage' })
    expect(f.prefs.get(ITEM_EXPORT_JOBS_PREF)).toBe('{damaged')
  })
})
