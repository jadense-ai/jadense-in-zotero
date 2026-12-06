import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { derivePDFEvidence, matchAttachment } from '@/item-management/attachments'
import type { ItemRef, LookupResult } from '@/item-management/model'
import { crossrefCandidate, dataciteCandidate, zoteroCandidate } from '@/item-management/providers/records'
import type { ZoteroLike } from '../runtime'
import { AttachmentManagement, captureStandalonePDFs } from './attachments'
import { AttachmentReceiptStore, type AttachmentFilePlatform } from './attachments-receipts'

const title = '新材料光谱的定量研究'
const evidence = { title, author: '李明', lines: [{ text: title, fontSize: 22 }, { text: 'doi:10.12345/record.', fontSize: 10 }] }
const articleTitle = 'New bibliography about attachment preview'
const win = {} as Window

function fixture() {
  const table = new Map<number, NativeItem>()
  const files = new Map<string, { contents: string; lastModified: number }>()
  const directory = new Set(['/profile', '/data', '/source'])
  const put = (path: string, contents = '%PDF-1.7 synthetic PDF bytes', lastModified = 1) => files.set(path, { contents, lastModified })
  let next = 1
  let filesEditable = true
  let failWrite = false
  let rejectImport = false
  let readText = evidence
  const fileIO = {
    exists: async (path: string) => directory.has(path) || files.has(path),
    makeDirectory: async (path: string) => { directory.add(path) },
    readUTF8: async (path: string) => files.get(path)!.contents,
    read: async (path: string, options: { maxBytes: number }) => new TextEncoder().encode(files.get(path)!.contents).slice(0, options.maxBytes),
    writeUTF8: async (path: string, contents: string) => {
      if (failWrite) throw new Error('synthetic failed write')
      put(path, contents)
    },
    getChildren: async (path: string) => [...files.keys()].filter(value => value.slice(0, value.lastIndexOf('/')) === path),
    stat: async (path: string) => {
      const file = files.get(path)
      if (!file) throw new Error('synthetic file unavailable')
      return { type: 'regular', size: file.contents.length, lastModified: file.lastModified }
    },
    copy: async (from: string, to: string) => { put(to, files.get(from)!.contents) },
    remove: async (path: string) => { files.delete(path) },
  }
  const platform: AttachmentFilePlatform = {
    IOUtils: fileIO,
    PathUtils: { profileDir: '/profile', join: (...pieces: string[]) => pieces.join('/'), filename: (path: string) => path.split('/').at(-1)! },
  }
  const fields = [...new Set(['title', 'DOI', 'extra', 'date', 'language', 'year', 'citationKey'])]
  class NativeItem {
    id = 0
    key = ''
    libraryID = 1
    itemTypeID: number
    parentItemID: number | null = null
    deleted = false
    isFeedItem = false
    path = ''
    dirty = false
    collections: number[] = []
    annotations: unknown[] = []
    values = new Map<number, string>()
    creators: unknown[] = []
    savedParent: number | null = null
    constructor(type = 'journalArticle') { this.itemTypeID = type === 'attachment' ? 2 : type === 'note' ? 3 : 1 }
    isRegularItem() { return this.itemTypeID === 1 }
    isPDFAttachment() { return this.itemTypeID === 2 }
    isEditable() { return true }
    hasChanged() { return this.dirty }
    getFilePathAsync() { return Promise.resolve(this.path) }
    getCollections() { return this.collections }
    setCollections(collections: number[]) { this.collections = collections; this.dirty = true }
    getAttachments(includeTrash = false) { return [...table.values()].filter(value => value.parentItemID === this.id && (!value.deleted || includeTrash)).map(item => item.id) }
    getNotes() { return [] }
    getAnnotations() { return this.annotations }
    toJSON() { return { key: this.key, parentItemID: this.parentItemID, values: [...this.values], collections: this.collections, deleted: this.deleted, creators: this.creators } }
    getField(field: number | string) { return this.values.get(typeof field === 'number' ? field : fields.indexOf(field) + 1) ?? '' }
    setField(field: number, value: string) {
      if (this.key && !this.id) throw new Error('Identified unsaved item has unloaded data')
      this.values.set(field, value); this.dirty = true
    }
    setCreators(value: unknown[]) { this.creators = value; this.dirty = true }
    async save() {
      if (!this.id) { this.id = next++; this.key ||= `ITEM${String(this.id).padStart(4, '0')}`; table.set(this.id, this) }
      if (!this.savedParent && this.parentItemID) {
        const parent = table.get(this.parentItemID)!
        parent.collections = [...new Set([...parent.collections, ...this.collections])]
        this.collections = []
      }
      this.savedParent = this.parentItemID
      this.dirty = false
      return this.id
    }
  }
  const importer = vi.fn(async ({ file, parentItemID, moveFile }: { file: string; parentItemID: number; moveFile: false }) => {
    expect(moveFile).toBe(false)
    const child = new NativeItem('attachment')
    child.parentItemID = parentItemID
    child.libraryID = table.get(parentItemID)!.libraryID
    await child.save()
    child.path = `/data/${child.key}.pdf`
    put(child.path, files.get(file)!.contents)
    if (rejectImport) throw new Error('synthetic interrupted write')
    return child
  })
  const host = {
    Item: NativeItem,
    Items: { get: (id: number) => table.get(id), getAll: (lib: number) => [...table.values()].filter(item => item.libraryID === lib),
      getByLibraryAndKeyAsync: async (lib: number, key: string) => [...table.values()].find(item => item.libraryID === lib && item.key === key) },
    ItemTypes: { getID: () => 1, getName: () => 'journalArticle' },
    CreatorTypes: { getID: () => 1, isValidForItemType: () => true },
    ItemFields: { getID: (field: string) => fields.indexOf(field) + 1, isValidForType: () => true },
    Libraries: { get: () => ({ editable: true, filesEditable, libraryType: 'user' }) },
    Utilities: { Internal: { md5Async: async (path: string) => createHash('md5').update(files.get(path)!.contents).digest('hex') } },
    Attachments: { importFromFile: importer },
    DB: { executeTransaction: <T>(run: () => Promise<T>) => run() },
  } as unknown as ZoteroLike
  const lookup = vi.fn(async (_snapshot, _signal): Promise<LookupResult> => ({ candidates: [], statuses: [] }))
  const parser = vi.fn(async () => readText)
  const createService = () => new AttachmentManagement(host, { lookup }, new AttachmentReceiptStore(platform), parser)
  const service = createService()
  const ref = (item: NativeItem): ItemRef => ({ libraryID: item.libraryID, itemKey: item.key, itemID: item.id })
  const attachment = async (path: string) => {
    put(path)
    const item = new NativeItem('attachment')
    item.path = path
    await item.save()
    return item
  }
  const parent = async (title: string, doi = '', libraryID = 1) => {
    const item = new NativeItem()
    item.libraryID = libraryID
    item.setField(1, title)
    item.setField(2, doi)
    await item.save()
    return item
  }
  return { table, files, put, NativeItem, reference: ref, attachment, parent, service, createService, importer, lookup, parser,
    setFilePermission: (allowed: boolean) => { filesEditable = allowed }, failReceiptWrite: () => { failWrite = true },
    interruptImport: () => { rejectImport = true }, useFilenameEvidence: () => { readText = { title: '', author: '', lines: [] } } }
}

describe('local PDF inspection and attachment changes', () => {
  it('recognizes PDF title, Chinese author and competing identifiers without using PDF creation time', () => {
    expect(derivePDFEvidence('unhelpful.pdf', evidence)).toMatchObject({ title, titleSource: 'metadata', firstAuthor: '李明', dois: ['10.12345/record'] })
    const page = { ...evidence, title: '', lines: [...evidence.lines, { text: 'Published 2024 ©', fontSize: 11 }, { text: 'https://doi.org/10.12345/other)', fontSize: 10 }] }
    expect(derivePDFEvidence('unhelpful.pdf', page)).toMatchObject({ title, titleSource: 'first-page', year: '2024', dois: ['10.12345/record', '10.12345/other'] })
    expect(matchAttachment(derivePDFEvidence('unhelpful.pdf', page), [{
      libraryID: 1, itemKey: 'DEMO0001', title, firstAuthor: '', year: '', extra: '', itemType: 'journalArticle', editable: true,
      fields: { DOI: '10.12345/record' }, supportedFields: ['DOI'],
    }])[0]).toMatchObject({ conflict: true, evidence: ['doi', 'title'] })
  })

  it('uses the filename when first-page evidence is indistinguishable from body text', () => {
    const body = { lines: [{ text: 'This paragraph is in the unpublished primary PDF.', fontSize: 11 },
      { text: 'It stays inside the local PDF and should not become the title.', fontSize: 11 }] }
    expect(derivePDFEvidence('Research attachment.pdf', body)).toMatchObject({ titleSource: 'filename', title: 'Research attachment' })
  })

  it('excludes child PDFs, trashed items, feeds and notes from standalone scope', async () => {
    const f = fixture()
    const top = await f.attachment('/data/Top.pdf')
    const child = await f.attachment('/data/Child.pdf')
    const trash = await f.attachment('/data/Trash.pdf')
    const feed = await f.attachment('/data/Feed.pdf')
    child.parentItemID = 99
    trash.deleted = true
    feed.isFeedItem = true
    expect(captureStandalonePDFs(null, [top, top, child, trash, feed, new f.NativeItem('note')])).toEqual([f.reference(top)])
  })

  it('keeps recognition local until explicit lookup and only offers parents from the same library', async () => {
    const f = fixture()
    const source = await f.attachment('/data/Paper.pdf')
    const parent = await f.parent(title, '10.12345/record')
    await f.parent(title, '10.12345/record', 2)
    const [row] = await f.service.previewRecognition(win, [f.reference(source)])
    expect(row.matches.map(match => match.ref)).toEqual([f.reference(parent)])
    expect(f.parser).toHaveBeenCalledTimes(1)
    expect(f.lookup).not.toHaveBeenCalled()
    expect(f.service.describeRecognition(row)).toMatchObject({ doi: '10.12345/record' })
    await f.service.lookupRecognition(row)
    expect(f.lookup.mock.calls[0][0]).toMatchObject({ title, firstAuthor: '李明', fields: { DOI: '10.12345/record' } })
    expect(f.importer).not.toHaveBeenCalled()
  })

  it('restores original standalone and parent memberships on undo without deleting PDF or parent', async () => {
    const f = fixture()
    const source = await f.attachment('/data/Paper.pdf')
    source.collections = [2, 4]
    const existing = await f.parent(title, '10.12345/record')
    existing.collections = [3, 4]
    const [row] = await f.service.previewRecognition(win, [f.reference(source)])
    const receipt = await f.service.applyRecognition(row, { parent: f.reference(existing) })
    expect(receipt.status).toBe('applied')
    expect(source.parentItemID).toBe(existing.id)
    expect(existing.collections).toEqual([3, 4, 2])
    await f.service.undo(receipt.id)
    expect(source.parentItemID).toBeNull()
    expect(source.collections).toEqual([2, 4])
    expect(existing.collections).toEqual([3, 4])
    expect(existing.deleted).toBe(false)
    expect(f.files.has(source.path)).toBe(true)
  })

  it('moves only an unchanged created parent to Trash when undoing creation', async () => {
    const f = fixture()
    const source = await f.attachment('/data/Paper.pdf')
    const [row] = await f.service.previewRecognition(win, [f.reference(source)])
    const receipt = await f.service.applyRecognition(row, {})
    expect(receipt.status).toBe('applied')
    const parent = f.table.get(receipt.parent!.itemID!)!
    expect(parent.getField('title')).toBe(title)
    parent.setField(1, 'Changed')
    await parent.save()
    await expect(f.service.undo(receipt.id)).rejects.toThrow('attachment-undo-conflict')
    expect(parent.deleted).toBe(false)
    parent.setField(1, title)
    await parent.save()
    await f.service.undo(receipt.id)
    expect(parent.deleted).toBe(true)
    expect(source.deleted).toBe(false)
    expect(source.parentItemID).toBeNull()
  })

  it('retains an interrupted creation with an unresolved native parent for manual review', async () => {
    const f = fixture()
    const source = await f.attachment('/data/Paper.pdf')
    const [row] = await f.service.previewRecognition(win, [f.reference(source)])
    const applied = await f.service.applyRecognition(row, {})
    const pending = { ...applied, parent: undefined, parentSignature: undefined, status: 'pending' }
    f.put('/profile/jadense-item-management/attachment-receipts.json', JSON.stringify({ version: 1, receipts: [pending] }))
    const restored = f.createService()
    await restored.ready
    expect(restored.storageAvailable).toBe(true)
    expect(restored.listReceipts()[0]).toMatchObject({ status: 'verify', reason: 'interrupted-write', attachment: f.reference(source) })
    await expect(restored.undo(applied.id)).rejects.toThrow('attachment-receipt-expired')
  })

  it('preserves source author structure without fabricating creator roles or splitting literal names', async () => {
    const f = fixture()
    const source = await f.attachment('/data/Paper.pdf')
    const candidate = crossrefCandidate({ DOI: '10.12345/record', title: [title], type: 'journal-article',
      author: [{ family: '王', given: '佳' }, { name: '联合研究小组' }] }, 1)!
    expect(candidate).toMatchObject({ firstAuthor: '王', authors: [{ family: '王', given: '佳' }, { literal: '联合研究小组' }] })
    expect(dataciteCandidate({ attributes: { doi: '10.12345/record', titles: [{ title }], creators: [
      { name: '研究组织', nameType: 'Organizational' }, { givenName: 'Ada', familyName: 'Fixture', name: 'Fixture, Ada' },
    ] } }, 1)?.authors).toEqual([{ literal: '研究组织' }, { family: 'Fixture', given: 'Ada' }])
    expect(zoteroCandidate({ DOI: '10.12345/record', title, creators: [
      { firstName: 'Ada', lastName: 'Fixture', creatorType: 'editor' }, { lastName: 'Author Group', fieldMode: 1, creatorType: 'author' },
    ] }, 1)?.authors).toEqual([{ literal: 'Author Group' }])
    f.lookup.mockResolvedValue({ candidates: [candidate], statuses: [] })
    const [row] = await f.service.previewRecognition(win, [f.reference(source)])
    const result = await f.service.lookupRecognition(row)
    const receipt = await f.service.applyRecognition(row, { candidateID: result.candidates[0].candidate.id })
    expect(f.table.get(receipt.parent!.itemID!)?.creators).toEqual([
      { creatorType: 'author', firstName: '佳', lastName: '王', fieldMode: 0 },
      { creatorType: 'author', lastName: '联合研究小组', fieldMode: 1 },
    ])
  })

  it('copies only after target selection, deduplicates file content, and does not touch the source on undo', async () => {
    const f = fixture()
    f.useFilenameEvidence()
    const path = `/source/${articleTitle}.pdf`
    f.put(path)
    const parent = await f.parent(articleTitle)
    const [row] = await f.service.previewFolder(win, '/source', [f.reference(parent)])
    expect(row.matches[0].evidence).toEqual(['filename'])
    expect(f.importer).not.toHaveBeenCalled()
    const receipt = await f.service.applyFolder(row, f.reference(parent))
    expect(receipt.status).toBe('applied')
    expect(f.importer).toHaveBeenCalledTimes(1)
    const [duplicate] = await f.service.previewFolder(win, '/source', [f.reference(parent)])
    expect((await f.service.applyFolder(duplicate, f.reference(parent))).reason).toBe('attachment-copy-exists')
    expect(f.importer).toHaveBeenCalledTimes(1)
    const child = f.table.get(receipt.attachment!.itemID!)!
    child.annotations = [{}]
    await expect(f.service.undo(receipt.id)).rejects.toThrow('attachment-undo-conflict')
    child.annotations = []
    await f.service.undo(receipt.id)
    expect(child.deleted).toBe(true)
    expect(f.files.has(path)).toBe(true)
  })

  it('rechecks content and file edit permission before any import', async () => {
    const f = fixture()
    f.useFilenameEvidence()
    const path = `/source/${articleTitle}.pdf`
    f.put(path)
    const parent = await f.parent(articleTitle)
    const [row] = await f.service.previewFolder(win, '/source', [f.reference(parent)])
    f.setFilePermission(false)
    await expect(f.service.applyFolder(row, f.reference(parent))).rejects.toThrow('attachment-preview-expired')
    f.setFilePermission(true)
    f.put(path, 'changed')
    await expect(f.service.applyFolder(row, f.reference(parent))).rejects.toThrow('attachment-file-changed')
    expect(f.importer).not.toHaveBeenCalled()
  })

  it('reports a non-PDF file with a PDF extension without offering a write', async () => {
    const f = fixture()
    f.put(`/source/${articleTitle}.pdf`, 'synthetic non-PDF bytes')
    const parent = await f.parent(articleTitle)
    const [row] = await f.service.previewFolder(win, '/source', [f.reference(parent)])
    expect(row).toMatchObject({ problem: 'unavailable', canWrite: false, matches: [] })
    expect(f.parser).not.toHaveBeenCalled()
  })

  it('blocks on unwritable receipts and preserves an uncertain import for explicit review', async () => {
    const f = fixture()
    f.useFilenameEvidence()
    f.put(`/source/${articleTitle}.pdf`)
    const parent = await f.parent(articleTitle)
    const [row] = await f.service.previewFolder(win, '/source', [f.reference(parent)])
    f.interruptImport()
    const receipt = await f.service.applyFolder(row, f.reference(parent))
    expect(receipt.status).toBe('verify')
    const restored = f.createService()
    await restored.ready
    expect(restored.listReceipts()[0].status).toBe('verify')
    const [later] = await restored.previewFolder(win, '/source', [f.reference(parent)])
    await expect(restored.applyFolder(later, f.reference(parent))).rejects.toThrow('attachment-review-required')
    f.failReceiptWrite()
    await expect(restored.acknowledge(receipt.id)).rejects.toThrow('attachment-receipts-unavailable')
    expect(restored.storageAvailable).toBe(false)
    expect(f.importer).toHaveBeenCalledTimes(1)
  })
})
