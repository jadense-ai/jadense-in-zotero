import { expect, it, vi } from 'vitest'
import { managedFields, refKey, type ItemSnapshot, type ManagedField } from '@/item-management/model'
import { captureItemScope, ItemManagementHost, type ItemManagementWindow } from './host'
import { ItemReceiptStore, type BatchReceipt, type ItemWriteResult } from './receipts'
import { ItemManagementWriter, type ItemWrite } from './writer'

const initialDOI = 'https://doi.org/10.1234/Synthetic'
const nextDOI = '10.1234/Synthetic'

function item(id: number, libraryID = 1) {
  const record = {
    id, key: `SYNTH00${id}`, libraryID, itemTypeID: 1, deleted: false, isFeedItem: false,
    values: { title: 'Synthetic title', DOI: initialDOI, year: '2020', originalDate: '2020',
      extra: '', citationKey: 'Synthetic2020', language: '', volume: '', issue: '', pages: '' } as Record<string, string>,
    dirty: false,
    isRegularItem: () => true,
    isEditable: () => true,
    getField: (field: string) => record.values[field] ?? '',
    getCreators: () => [{ creatorTypeID: 2, lastName: 'Editor' }, { creatorTypeID: 1, lastName: 'Synthetic Institute' }],
    hasChanged: () => record.dirty,
    setField: vi.fn((field: string, value: string) => { record.values[field] = value; record.dirty = true }),
    save: vi.fn(async () => { record.dirty = false; return true }),
    reload: vi.fn(async () => { record.dirty = false }),
  }
  return record
}

const ref = (value: ReturnType<typeof item>) => ({ libraryID: value.libraryID, itemKey: value.key, itemID: value.id })

function fixture(items = [item(1), item(2)]) {
  let bytes: string | undefined
  let failOnWrite: number | undefined
  const editable = { editable: true, libraryType: 'user', name: 'Synthetic library' }
  const IOUtils = {
    exists: vi.fn(async () => bytes !== undefined),
    readUTF8: vi.fn(async () => bytes!),
    makeDirectory: vi.fn(async () => {}),
    writeUTF8: vi.fn(async (_path: string, data: string) => {
      if (IOUtils.writeUTF8.mock.calls.length === failOnWrite) throw new Error('synthetic disk error')
      bytes = data
    }),
  }
  const platform = { IOUtils, PathUtils: { profileDir: '/synthetic', join: (...parts: string[]) => parts.join('/') } }
  const relativeFields = [...managedFields, 'title', 'extra', 'citationKey', 'originalDate']
  const lookup = new Map(items.map(value => [refKey(ref(value)), value]))
  const begin = vi.fn(async () => {})
  let afterCommit = async () => {}
  const db = {
    executeTransaction: vi.fn(async (work: () => Promise<unknown>) => {
      await begin()
      const before = items.map(value => ({ values: { ...value.values }, dirty: value.dirty }))
      let result: unknown
      try { result = await work() } catch (error) {
        for (const [i, value] of items.entries()) Object.assign(value, before[i])
        throw error
      }
      await afterCommit()
      return result
    }),
  }
  const zotero = {
    Items: {
      getByLibraryAndKeyAsync: vi.fn(async (libraryID: number, itemKey: string) => lookup.get(refKey({ libraryID, itemKey }))),
      loadDataTypes: vi.fn(async () => {}),
    },
    Libraries: { get: () => editable },
    ItemTypes: { getName: () => 'journalArticle' },
    ItemFields: {
      getID: (name: string | number) => relativeFields.indexOf(String(name)) + 1 || false,
      getFieldIDFromTypeAndBase: () => relativeFields.indexOf('originalDate') + 1,
      isValidForType: (id: number) => !['date', 'proceedingsTitle'].includes(relativeFields[id - 1]),
    },
    CreatorTypes: { getName: (id: number) => id === 1 ? 'author' : 'editor' },
    DB: db,
  }
  for (const value of items) {
    const get = value.getField
    value.getField = field => get(typeof field === 'number' ? relativeFields[field - 1] : field)
    const set = value.setField.getMockImplementation()!
    value.setField.mockImplementation((field, next) => set(typeof field === 'number' ? relativeFields[field - 1] : field, next))
  }
  const host = new ItemManagementHost(zotero)
  return {
    host, zotero, editable, lookup, IOUtils, begin, platform, items,
    writer: () => new ItemManagementWriter(host, new ItemReceiptStore(platform)),
    disk: () => bytes,
    overwriteDisk: (value: string) => { bytes = value },
    failWrite: (write: number) => { failOnWrite = write },
    afterCommit: (fn: () => Promise<void>) => { afterCommit = fn },
  }
}

function write(snapshot: ItemSnapshot, updates: Partial<Record<ManagedField, string>> = { DOI: nextDOI }): ItemWrite {
  return { snapshot, changes: Object.entries(updates).map(([name, after]) => {
    const field = name as ManagedField
    return { id: field, field, before: snapshot.fields[field] ?? '', after, ruleOrSource: 'synthetic', selected: false }
  }) }
}

it('rejects a field above the UTF-8 sync limit before any native mutation or save', async () => {
  const f = fixture(), one = f.items[0], writer = f.writer(), snapshot = (await f.host.snapshot(ref(one)))!
  const result = await writer.apply([write(snapshot, { publicationTitle: '中'.repeat(21_846) })])
  expect(result.results[0]).toMatchObject({ status: 'skipped', reason: 'sync-limit', canUndo: false })
  expect(one.setField).not.toHaveBeenCalled()
  expect(one.save).not.toHaveBeenCalled()
})

it('freezes the command selection and reads supported native fields and author roles without writing', async () => {
  const one = item(1)
  const feed = { ...item(2), isFeedItem: true }
  const deleted = { ...item(3), deleted: true }
  const attachment = { ...item(4), isRegularItem: () => false }
  const getSelectedItems = vi.fn(() => [one])
  const win = { ZoteroPane: { getSelectedItems } } as unknown as ItemManagementWindow
  const selected = captureItemScope(win, [one, one, feed, deleted, attachment])
  expect(selected).toEqual([ref(one)])
  expect(captureItemScope(win, [])).toEqual([])
  expect(getSelectedItems).not.toHaveBeenCalled()
  expect(captureItemScope(win)).toEqual([ref(one)])
  const f = fixture([one])
  expect(await f.host.snapshot({ ...ref(one), itemID: 999 })).toMatchObject({
    title: 'Synthetic title', firstAuthor: 'Synthetic Institute', editable: true, citationKey: 'Synthetic2020',
    fields: { DOI: initialDOI, date: '2020' }, year: '2020',
  })
  f.editable.editable = false
  expect((await f.host.snapshot(ref(one)))?.editable).toBe(false)
  expect(one.save).not.toHaveBeenCalled()
  expect(f.IOUtils.writeUTF8).not.toHaveBeenCalled()
})

it('opens a surviving item in the command window’s local pane and reports an unavailable item', async () => {
  const f = fixture()
  const [one] = f.items
  const selectLocal = vi.fn(async () => true)
  const selectOther = vi.fn(async () => true)
  const focus = vi.fn()
  const win = { ZoteroPane_Local: { selectItem: selectLocal }, ZoteroPane: { selectItem: selectOther }, focus } as unknown as ItemManagementWindow
  await f.host.openItem(ref(one), win)
  expect(selectLocal).toHaveBeenCalledWith(one.id)
  expect(selectOther).not.toHaveBeenCalled()
  expect(focus).toHaveBeenCalledOnce()
  selectLocal.mockResolvedValueOnce(false)
  await expect(f.host.openItem(ref(one), win)).rejects.toThrow('item-management-item-unavailable')
  one.deleted = true
  await expect(f.host.openItem(ref(one), win)).rejects.toThrow('item-management-item-unavailable')
  expect(focus).toHaveBeenCalledOnce()
})

it('records each write ahead of the host transaction and conditionally reverts only affected fields', async () => {
  const f = fixture()
  const [one, two] = f.items
  const first = await f.host.snapshot(ref(one))
  const second = await f.host.snapshot(ref(two))
  f.begin.mockImplementation(async () => {
    const catalog = JSON.parse(f.disk()!)
    expect(catalog.batches[0].results.at(-1).status).toBe('pending')
  })
  const writer = f.writer()
  const applied = await writer.apply([write(first!, { DOI: nextDOI, volume: '4' }), write(second!)])
  expect(applied.results.map(result => result.status)).toEqual(['applied', 'applied'])
  expect(applied.results[0].changes[0]).toMatchObject({ before: initialDOI, after: nextDOI, actual: nextDOI })
  one.values.language = 'en-US'
  two.values.DOI = initialDOI
  const undone = await writer.undo(applied.id)
  expect(undone.results.map(result => [result.status, result.reason])).toEqual([['applied', undefined], ['skipped', 'field-changed']])
  expect(one.values).toMatchObject({ DOI: initialDOI, volume: '', language: 'en-US', citationKey: 'Synthetic2020' })
  expect(writer.list().find(batch => batch.id === applied.id)?.results.map(result => result.canUndo)).toEqual([false, true])
})

it('preserves current content when frozen identification, permissions or pending native edits change', async () => {
  const f = fixture()
  const [one, two] = f.items
  const entries = await Promise.all(f.items.map(async value => write((await f.host.snapshot(ref(value)))!)))
  one.values.title = 'A different synthetic paper'
  two.dirty = true
  const writer = f.writer()
  const receipt = await writer.apply(entries)
  expect(receipt.results.map(row => row.reason)).toEqual(['context-changed', 'unsaved-edits'])
  expect(f.zotero.DB.executeTransaction).not.toHaveBeenCalled()
  one.values.title = 'Synthetic title'
  f.begin.mockImplementation(async () => { f.editable.editable = false })
  expect((await writer.apply([entries[0]])).results[0].reason).toBe('read-only')
  expect(one.setField).not.toHaveBeenCalled()
})

it('serializes writes, rolls back a failed item, and honors cancellation before the next transaction', async () => {
  const f = fixture()
  const [one, two] = f.items
  const entries = await Promise.all(f.items.map(async value => write((await f.host.snapshot(ref(value)))!, { DOI: nextDOI, volume: '4' })))
  one.save.mockRejectedValueOnce(new Error('synthetic item save error'))
  const writer = f.writer()
  const first = writer.apply(entries)
  const second = writer.apply([entries[1]])
  const receipts = await Promise.all([first, second])
  expect(receipts.map(batch => batch.results.map(row => row.status))).toEqual([['failed', 'applied'], ['skipped']])
  expect(one.values).toMatchObject({ DOI: initialDOI, volume: '' })
  expect(one.reload).toHaveBeenCalledWith(['primaryData', 'itemData'], true)
  const abort = new AbortController()
  const undo = await writer.undo(receipts[0].id, { signal: abort.signal, onProgress: () => abort.abort() })
  expect(undo.results[0].status).toBe('cancelled')
  expect(two.values).toMatchObject({ DOI: nextDOI, volume: '4' })
  f.begin.mockImplementationOnce(async () => { abortInsideTransaction.abort() })
  const abortInsideTransaction = new AbortController()
  const cancelledDuringWait = await writer.undo(receipts[0].id, { signal: abortInsideTransaction.signal })
  expect(cancelledDuringWait.results[0].status).toBe('cancelled')
  expect(two.values.DOI).toBe(nextDOI)
  await writer.waitForIdle()
})

it('blocks writes on damaged storage and leaves a failed pending write untouched in Zotero', async () => {
  const f = fixture()
  const [one] = f.items
  const entry = write((await f.host.snapshot(ref(one)))!)
  f.overwriteDisk('{"version": 99, "synthetic": true}')
  const damaged = f.writer()
  expect((await damaged.apply([entry])).results[0].reason).toBe('storage-unavailable')
  expect(f.IOUtils.writeUTF8).not.toHaveBeenCalled()
  expect(f.disk()).toBe('{"version": 99, "synthetic": true}')
  f.overwriteDisk('{"version": 1, "batches":[]}')
  f.failWrite(1)
  expect((await f.writer().apply([entry])).results[0].reason).toBe('storage-unavailable')
  expect(f.zotero.DB.executeTransaction).not.toHaveBeenCalled()
  expect(one.values.DOI).toBe(initialDOI)
})

it('recovers a lost completion as uncertain, excludes it from undo and allows explicit review', async () => {
  const f = fixture()
  const [one] = f.items
  const entry = write((await f.host.snapshot(ref(one)))!)
  f.failWrite(2)
  const unconfirmed = await f.writer().apply([entry])
  expect(unconfirmed.results[0]).toMatchObject({ status: 'review', canUndo: false })
  expect(one.values.DOI).toBe(nextDOI)
  expect(JSON.parse(f.disk()!).batches[0].results[0].status).toBe('pending')
  const recovered = f.writer()
  await recovered.ready
  expect(recovered.list()[0].results[0]).toMatchObject({ status: 'review', canUndo: false })
  expect((await recovered.undo(unconfirmed.id)).results).toEqual([])
  expect(await recovered.acknowledge(unconfirmed.id, ref(one))).toBe(true)
  expect(recovered.list()[0].results[0].status).toBe('reviewed')
})

it('blocks reuse of an interrupted undo until recovery and keeps confirmed writes distinguishable', async () => {
  const f = fixture()
  const [one] = f.items
  const writer = f.writer()
  const applied = await writer.apply([write((await f.host.snapshot(ref(one)))!)])
  f.failWrite(4)
  const incomplete = await writer.undo(applied.id)
  expect(incomplete.results[0].status).toBe('review')
  expect(one.values.DOI).toBe(initialDOI)
  const recovered = f.writer()
  await recovered.ready
  expect(recovered.list().find(batch => batch.id === applied.id)?.results[0].canUndo).toBe(false)
  expect((await recovered.undo(applied.id)).results).toEqual([])
})

it('preserves a pending row still at its original values for a fresh preview and leaves outside writes alone', async () => {
  const f = fixture()
  const [one] = f.items
  const entry = write((await f.host.snapshot(ref(one)))!)
  f.afterCommit(async () => { throw new Error('synthetic post-commit callback error') })
  const applied = await f.writer().apply([entry])
  expect(applied.results[0].status).toBe('review')
  // Simulate an interrupted transaction whose persisted fields are still the original values.
  one.values.DOI = initialDOI
  const disk = JSON.parse(f.disk()!) as { batches: BatchReceipt[] }
  disk.batches[0].results[0].status = 'pending'
  f.overwriteDisk(JSON.stringify(disk))
  const recovered = f.writer()
  await recovered.ready
  expect(recovered.list()[0].results[0].status).toBe('repreview')
  expect(one.values.DOI).toBe(initialDOI)
  expect(one.setField).toHaveBeenCalledTimes(1)
})

it('retains at most 20 recent batches per library even when a batch spans libraries, preserving unresolved rows', async () => {
  const f = fixture()
  const now = Date.parse('2026-12-05T00:00:00Z')
  const makeResult = (libraryID: number, status: ItemWriteResult['status']): ItemWriteResult => ({
    ref: { libraryID, itemKey: 'SYNTH001' }, itemType: 'journalArticle', canUndo: false, status,
    changes: status === 'pending' ? [{ field: 'DOI', before: initialDOI, after: nextDOI, ruleOrSource: 'synthetic' }] : [],
  })
  const batch = (id: number, libraries: number[], age: number, status: ItemWriteResult['status'] = 'skipped'): BatchReceipt => ({
    version: 1, id: `synthetic-${id}`, createdAt: new Date(now - age).toISOString(),
    operation: 'apply', results: libraries.map(libraryID => makeResult(libraryID, status)),
  })
  const batches = [
    ...Array.from({ length: 20 }, (_, index) => batch(index, [1], index * 1000)),
    batch(20, [1, 2], 20_000),
    batch(21, [2], 31 * 24 * 60 * 60 * 1000),
    batch(22, [1], 31 * 24 * 60 * 60 * 1000, 'pending'),
  ]
  const store = new ItemReceiptStore(f.platform, () => now)
  await store.load()
  expect(await store.save(batches)).toBe(true)
  expect(store.list().find(receipt => receipt.id === 'synthetic-20')?.results.map(result => result.ref.libraryID)).toEqual([2])
  expect(store.list().some(receipt => receipt.id === 'synthetic-21')).toBe(false)
  expect(store.list().find(receipt => receipt.id === 'synthetic-22')?.results[0].status).toBe('pending')
  expect(f.IOUtils.writeUTF8).toHaveBeenCalledWith('/synthetic/jadense-item-management/receipts.json', expect.any(String), {
    tmpPath: '/synthetic/jadense-item-management/receipts.json.tmp', flush: true,
  })
})

it('expires an open window’s retained history and undo even when the process stays open', async () => {
  const f = fixture()
  const [one] = f.items
  let now = Date.now()
  const writer = new ItemManagementWriter(f.host, new ItemReceiptStore(f.platform, () => now))
  const applied = await writer.apply([write((await f.host.snapshot(ref(one)))!)])
  expect(writer.list()[0]?.id).toBe(applied.id)
  now += 31 * 24 * 60 * 60 * 1000
  expect(writer.list()).toEqual([])
  expect((await writer.undo(applied.id)).results).toEqual([])
  expect(one.values.DOI).toBe(nextDOI)
})

it('allows shutdown and blocks writes if recovery rejects unexpectedly', async () => {
  const f = fixture()
  const store = new ItemReceiptStore(f.platform)
  vi.spyOn(store, 'load').mockRejectedValueOnce(new Error('synthetic initialization failure'))
  const writer = new ItemManagementWriter(f.host, store)
  const [one] = f.items
  await writer.waitForIdle()
  expect((await writer.apply([write((await f.host.snapshot(ref(one)))!)])).results[0].reason).toBe('storage-unavailable')
  expect(one.save).not.toHaveBeenCalled()
})
