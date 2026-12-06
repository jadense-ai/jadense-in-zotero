import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { PDFBookmarkFiles } from './pdf-bookmarks-files'
import { inspectPDFBookmarks, type PDFBookmark } from './pdf-bookmarks-model'
import type { ZoteroLike } from './runtime'

const source = '/native/source.pdf'
const target = '/copies/new.pdf'
const checksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const notFound = () => Object.assign(new Error('missing'), { name: 'NotFoundError' })
const change: PDFBookmark[] = [{ id: 'new-1', title: '本地书签', destination: 1, children: [] }]

async function fixture() {
  const pdf = await PDFDocument.create()
  pdf.addPage()
  const original = await pdf.save()
  const files = new Map<string, Uint8Array>([[source, original]])
  const crypto = globalThis.crypto
  const read = async (path: string) => files.get(path) ?? Promise.reject(notFound())
  const io = {
    read, readUTF8: async (path: string) => new TextDecoder().decode(await read(path)),
    stat: async (path: string) => ({ type: 'regular', size: (await read(path)).length, permissions: 0o644 }),
    computeHexDigest: async (path: string) => checksum(await read(path)),
    createUniqueFile: async (parent: string, prefix: string) => posix.join(parent, prefix),
    makeDirectory: vi.fn(async () => undefined),
    write: vi.fn(async (path: string, bytes: Uint8Array, options: { mode: 'create' | 'overwrite'; flush: boolean }) => {
      if (options.mode === 'create' && files.has(path)) throw new Error('exists')
      files.set(path, bytes.slice())
    }),
    writeUTF8: async (path: string, text: string) => { files.set(path, new TextEncoder().encode(text)) },
    setPermissions: vi.fn(async () => undefined),
    move: vi.fn(async (from: string, to: string, options: { noOverwrite: boolean }) => {
      if (options.noOverwrite && files.has(to)) throw new Error('exists')
      files.set(to, await read(from)); files.delete(from)
    }),
    remove: async (path: string) => { files.delete(path) },
  }
  const paths = { profileDir: '/profile', normalize: posix.normalize, join: posix.join, parent: posix.dirname, filename: posix.basename }
  const library = { editable: true, filesEditable: true }
  const item = { id: 25, libraryID: 1, key: 'ABCDEFGH', attachmentContentType: 'application/pdf', isAttachment: () => true, isEditable: () => true,
    getFilePathAsync: async () => source, getField: () => 'Synthetic source' }
  const host = { Items: { getByLibraryAndKeyAsync: async () => item, getAsync: async (id: number) => ({ ...item, id }) },
    Libraries: { get: () => library }, Reader: { _readers: [] as { itemID: number }[] } }
  const decision = { value: 0 }
  class Picker {
    file = target
    modeSave = 1
    returnOK = 0
    returnReplace = 2
    defaultExtension = ''
    defaultString = ''
    init() {}
    appendFilter() {}
    async show() { return decision.value }
  }
  const ChromeUtils = { importESModule: () => ({ FilePicker: Picker }) }
  return {
    original, files, io, library, host, decision,
    service: new PDFBookmarkFiles(host as ZoteroLike, item.id, { IOUtils: io, PathUtils: paths, crypto, ChromeUtils }),
  }
}

describe('PDF bookmark write-back and recovery', () => {
  it('writes explicit copies atomically without replacing the original or an existing destination', async () => {
    const { files, service, original, io, decision } = await fixture()
    expect((await service.load()).rows).toEqual([])
    decision.value = 1 // Cancel
    expect(await service.saveCopy({} as Window, change)).toBe(false)
    expect(files.has(target)).toBe(false)
    decision.value = 0
    expect(await service.saveCopy({} as Window, change)).toBe(true)
    expect(files.get(source)).toEqual(original)
    expect((await inspectPDFBookmarks(files.get(target)!)).rows[0].title).toBe(change[0].title)
    expect(io.move).toHaveBeenCalledWith(expect.stringContaining('.jadense-pdf-'), target, { noOverwrite: true })
    await expect(service.saveCopyTo(target, change)).rejects.toMatchObject({ code: 'destination-exists' })
    await expect(service.saveCopyTo(source, change)).rejects.toMatchObject({ code: 'destination-exists' })
    decision.value = 2
    await expect(service.saveCopy({} as Window, change)).rejects.toMatchObject({ code: 'destination-exists' })
  })

  it('rechecks identity, write access and live readers, then keeps a byte-for-byte restore point', async () => {
    const { files, service, original, io, host, library } = await fixture()
    await service.load()
    host.Reader._readers.push({ itemID: 42 }) // A different linked attachment for the same PDF also blocks replacement.
    await expect(service.writeBack(change)).rejects.toMatchObject({ code: 'reader-open' })
    host.Reader._readers.length = 0
    library.filesEditable = false
    await expect(service.writeBack(change)).rejects.toMatchObject({ code: 'read-only' })
    library.filesEditable = true
    const replaced = await service.writeBack(change)
    expect(replaced.rows[0].title).toBe(change[0].title)
    expect(replaced.canRestore).toBe(true)
    expect(io.move).toHaveBeenCalledWith(expect.stringContaining('.jadense-pdf-'), source, { noOverwrite: false })
    await service.restoreBackup()
    expect(files.get(source)).toEqual(original)
    expect((await service.load()).canRestore).toBe(false)
  })

  it('preserves the previous recovery point when a future publication fails or an external edit intervenes', async () => {
    const { files, service, original, io } = await fixture()
    await service.load()
    await service.writeBack(change)
    const committed = files.get(source)!
    io.move.mockRejectedValueOnce(new Error('synthetic move error'))
    const nextEdit = [{ ...change[0], title: 'Staged future revision' }]
    await expect(service.writeBack(nextEdit)).rejects.toMatchObject({ code: 'write-failed' })
    expect(files.get(source)).toEqual(committed)
    expect((await service.load()).canRestore).toBe(true)
    files.set(source, original)
    await expect(service.restoreBackup()).rejects.toMatchObject({ code: 'stale-file' })
    expect(files.get(source)).toEqual(original)
  })
})
