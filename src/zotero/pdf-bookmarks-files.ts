import { isLiveDocumentReader } from './pdf-document'
import { inspectPDFBookmarks, PDFBookmarksError, writePDFBookmarks, type PDFBookmark } from './pdf-bookmarks-model'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

type FileInfo = { type: string; size: number; permissions: number }
type FileIO = {
  read(path: string): Promise<Uint8Array>
  readUTF8(path: string): Promise<string>
  stat(path: string): Promise<FileInfo>
  computeHexDigest(path: string, method: 'sha256'): Promise<string>
  createUniqueFile(parent: string, prefix: string, permissions: number): Promise<string>
  makeDirectory(path: string, options: { ignoreExisting: boolean; createAncestors: boolean; permissions: number }): Promise<unknown>
  write(path: string, value: Uint8Array, options: { mode: 'create' | 'overwrite'; flush: boolean }): Promise<unknown>
  writeUTF8(path: string, value: string, options: { tmpPath: string; flush: boolean }): Promise<unknown>
  setPermissions(path: string, permissions: number, honorUmask: boolean): Promise<unknown>
  move(from: string, to: string, options: { noOverwrite: boolean }): Promise<unknown>
  remove(path: string): Promise<unknown>
}
type Paths = { profileDir: string; normalize(path: string): string; join(...parts: string[]): string; parent(path: string): string | null; filename(path: string): string }
type FilePicker = {
  init(win: Window, title: string, mode: number): void
  modeSave: number
  returnOK: number
  returnReplace: number
  defaultExtension: string
  defaultString: string
  file: string
  appendFilter(label: string, pattern: string): void
  show(): Promise<number>
}
type FilePlatform = {
  IOUtils?: FileIO
  PathUtils?: Paths
  ChromeUtils?: { importESModule(url: string): { FilePicker: new () => FilePicker } }
  crypto?: Pick<Crypto, 'subtle' | 'randomUUID'>
}
type Attachment = {
  id: number
  libraryID: number
  key: string
  deleted?: boolean
  attachmentContentType?: string
  isAttachment?(): boolean
  isEditable?(): boolean
  getFilePathAsync?(): Promise<string | false>
  getField?(field: string): unknown
}
type BookmarkHost = ZoteroLike & {
  Items?: NonNullable<ZoteroLike['Items']> & {
    getAsync?(id: number): Promise<unknown>
    getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<unknown>
  }
  Reader?: { _readers?: { itemID: number; _iframeWindow?: { closed?: boolean }; _isTabClosed?: boolean }[] }
}
type Source = { path: string; bytes: Uint8Array; digest: string }
type Backup = { id: string; sourcePath: string; before: string; after: string }
const fileLimit = 256 * 1024 * 1024
const writes = new Set<string>()
const missing = (error: unknown) => (error as { name?: string })?.name === 'NotFoundError'
const sha256 = /^[0-9a-f]{64}$/u
const backupID = /^[0-9a-f-]{36}$/u

/** File-level operations use the attachment's revalidated native identity and never write during reading. */
export class PDFBookmarkFiles {
  private source?: Source
  private identity?: { libraryID: number; key: string }
  private readonly host: BookmarkHost
  private closed = false

  constructor(host: ZoteroLike, private readonly itemID: number, private readonly platform: FilePlatform = globalThis as FilePlatform) {
    this.host = host
  }

  private files() {
    const { IOUtils: io, PathUtils: paths, crypto } = this.platform
    if (!io || !paths || !crypto?.subtle) throw new PDFBookmarksError('unavailable')
    return { io, paths, crypto }
  }

  close() { this.closed = true }

  private checkOpen() { if (this.closed) throw new PDFBookmarksError('unavailable') }

  private async attachment(id = this.itemID, stable: typeof this.identity | null = this.identity): Promise<Attachment | undefined> {
    const items = this.host.Items
    const value = stable && items?.getByLibraryAndKeyAsync ? await items.getByLibraryAndKeyAsync(stable.libraryID, stable.key)
      : items?.getAsync ? await items.getAsync(id) : await items?.get?.(id)
    const item = value as Attachment | undefined
    if (item && item.id === id && !item.deleted && item.isAttachment?.() &&
        item.attachmentContentType === 'application/pdf' && (!stable || item.libraryID === stable.libraryID && item.key === stable.key)) return item
  }

  private editable(item: Attachment) {
    const library = this.host.Libraries?.get?.(item.libraryID) as { editable?: boolean; filesEditable?: boolean } | undefined
    return Boolean(library?.editable && library.filesEditable && item.isEditable?.())
  }

  private async hash(bytes: Uint8Array) {
    const { crypto } = this.files()
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  }

  private async regular(path: string) {
    const info = await this.files().io.stat(path)
    if (info.type !== 'regular') throw new PDFBookmarksError('unavailable')
    if (info.size > fileLimit) throw new PDFBookmarksError('file-size')
    return info
  }

  async load() {
    this.checkOpen()
    const item = await this.attachment()
    if (!item || !Number.isSafeInteger(item.libraryID) || item.libraryID <= 0 || !/^[a-z0-9]+$/iu.test(item.key)) {
      throw new PDFBookmarksError('unavailable')
    }
    this.identity = { libraryID: item.libraryID, key: item.key }
    const actual = await item.getFilePathAsync?.()
    if (!actual) throw new PDFBookmarksError('unavailable')
    const { io, paths } = this.files()
    const path = paths.normalize(actual)
    await this.regular(path)
    const bytes = await io.read(path)
    if (bytes.length > fileLimit) throw new PDFBookmarksError('file-size')
    const parsed = await inspectPDFBookmarks(bytes)
    const digest = await this.hash(bytes)
    this.checkOpen()
    const title = String(item.getField?.('title') || paths.filename(path))
    this.source = { path, bytes, digest }
    let canRestore = false
    let backupAvailable = true
    try { canRestore = (await this.backups()).some(record => record.sourcePath === path && record.after === digest) }
    catch { backupAvailable = false }
    return { ...parsed, title, editable: this.editable(item) && backupAvailable, canRestore: canRestore && this.editable(item), backupAvailable }
  }

  private loaded() {
    this.checkOpen()
    if (!this.source) throw new PDFBookmarksError('unavailable')
    return this.source
  }

  async saveCopy(win: Window, rows: PDFBookmark[]) {
    const source = this.loaded()
    const { paths } = this.files()
    const chrome = (win as Window & FilePlatform).ChromeUtils ?? this.platform.ChromeUtils
    if (!chrome) throw new PDFBookmarksError('unavailable')
    const picker = new (chrome.importESModule('chrome://zotero/content/modules/filePicker.mjs').FilePicker)()
    picker.init(win, uiText('pdf-bookmarks-files.save-a-pdf-copy-with-bookmarks'), picker.modeSave)
    picker.defaultExtension = 'pdf'
    picker.defaultString = paths.filename(source.path).replace(/\.pdf$/iu, '') + '-outline.pdf'
    picker.appendFilter('PDF', '*.pdf')
    const reply = await picker.show()
    this.checkOpen()
    if (reply === picker.returnReplace) throw new PDFBookmarksError('destination-exists')
    if (reply !== picker.returnOK) return false
    await this.saveCopyTo(picker.file, rows)
    return true
  }

  async saveCopyTo(destination: string, rows: PDFBookmark[]) {
    const source = this.loaded()
    const { io, paths } = this.files()
    const path = paths.normalize(destination)
    if (path.toLowerCase() === source.path.toLowerCase()) throw new PDFBookmarksError('destination-exists')
    try { await io.stat(path); throw new PDFBookmarksError('destination-exists') }
    catch (error) { if (!missing(error)) throw error }
    const bytes = await writePDFBookmarks(source.bytes, rows)
    await this.replace(path, bytes, undefined)
  }

  async writeBack(rows: PDFBookmark[]) {
    const source = this.loaded()
    await this.exclusive(source.path, async () => {
      await this.checkWritable(source)
      const replacement = await writePDFBookmarks(source.bytes, rows)
      const after = await this.hash(replacement)
      if (after === source.digest) return
      const records = await this.backups()
      const { io, crypto } = this.files()
      const { directory } = this.location()
      const backup = { id: crypto.randomUUID(), sourcePath: source.path, before: source.digest, after }
      try {
        await io.makeDirectory(directory, { ignoreExisting: true, createAncestors: true, permissions: 0o700 })
        await io.write(this.backupPath(backup), source.bytes, { mode: 'create', flush: true })
        // Keep the earlier confirmed backup until replacement succeeds. The write-ahead record
        // also supports recovery when the process ends after the replacement commits.
        await this.saveBackups([backup, ...records])
      } catch {
        try { await io.remove(this.backupPath(backup)) } catch { /* The PDF is untouched. */ }
        throw new PDFBookmarksError('backup-unavailable')
      }
      await this.replace(source.path, replacement, source)
      try {
        await this.saveBackups([backup])
        for (const previous of records) {
          try { await io.remove(this.backupPath(previous)) } catch { /* Keep the successful replacement. */ }
        }
      } catch { /* The write-ahead catalog already points to a valid backup. */ }
    })
    return this.load()
  }

  async restoreBackup() {
    const source = this.loaded()
    await this.exclusive(source.path, async () => {
      await this.checkWritable(source)
      const backup = (await this.backups()).find(row => row.sourcePath === source.path && row.after === source.digest)
      if (!backup) throw new PDFBookmarksError('backup-unavailable')
      let bytes: Uint8Array
      try {
        const path = this.backupPath(backup)
        await this.regular(path)
        bytes = await this.files().io.read(path)
        if (await this.hash(bytes) !== backup.before) throw new PDFBookmarksError('backup-unavailable')
      } catch { throw new PDFBookmarksError('backup-unavailable') }
      await this.replace(source.path, bytes, source)
    })
    return this.load()
  }

  private async exclusive(path: string, task: () => Promise<void>) {
    const key = path.toLowerCase()
    this.checkOpen()
    if (writes.has(key)) throw new PDFBookmarksError('stale-file')
    writes.add(key)
    try { await task() }
    finally { writes.delete(key) }
  }

  private async checkWritable(source: Source) {
    const { io, paths } = this.files()
    this.checkOpen()
    const item = await this.attachment()
    const path = await item?.getFilePathAsync?.()
    if (!item || !path || paths.normalize(path) !== source.path) throw new PDFBookmarksError('stale-file')
    const info = await this.regular(source.path)
    if (!this.editable(item) || !(info.permissions & 0o222)) throw new PDFBookmarksError('read-only')
    for (const reader of this.host.Reader?._readers ?? []) {
      if (!isLiveDocumentReader(reader)) continue
      if (reader.itemID === item.id) throw new PDFBookmarksError('reader-open')
      try {
        const attached = await this.attachment(reader.itemID, null)
        const openPath = await attached?.getFilePathAsync?.()
        if (openPath && paths.normalize(openPath).toLowerCase() === path.toLowerCase()) throw new PDFBookmarksError('reader-open')
      } catch (error) { if (error instanceof PDFBookmarksError) throw error }
    }
    if (await io.computeHexDigest(source.path, 'sha256') !== source.digest) throw new PDFBookmarksError('stale-file')
    this.checkOpen()
    return info.permissions & 0o777
  }

  private async replace(path: string, bytes: Uint8Array, source: Source | undefined) {
    const { io, paths, crypto } = this.files()
    const parent = paths.parent(path)
    if (!parent) throw new PDFBookmarksError('unavailable')
    let stage: string | undefined
    try {
      this.checkOpen()
      stage = await io.createUniqueFile(parent, '.jadense-pdf-' + crypto.randomUUID() + '.tmp', 0o600)
      await io.write(stage, bytes, { mode: 'overwrite', flush: true })
      if (source) {
        const permissions = await this.checkWritable(source)
        await io.setPermissions(stage, permissions, false)
        // Permissions, identity, and file hash are checked again immediately before publication.
        if (await this.checkWritable(source) !== permissions) throw new PDFBookmarksError('stale-file')
      }
      this.checkOpen()
      await io.move(stage, path, { noOverwrite: !source })
      stage = undefined
    } catch (error) {
      if (error instanceof PDFBookmarksError) throw error
      const exists = (error as { name?: string })?.name === 'NoModificationAllowedError'
      throw new PDFBookmarksError(exists && !source ? 'destination-exists' : 'write-failed')
    } finally {
      if (stage) try { await io.remove(stage) } catch { /* Keep original and backup on failure. */ }
    }
  }

  private location() {
    const { paths } = this.files()
    const identity = this.identity
    if (!identity) throw new PDFBookmarksError('backup-unavailable')
    const directory = paths.join(paths.profileDir, 'jadense-pdf-bookmarks', `${identity.libraryID}-${identity.key}`)
    return { directory, catalog: paths.join(directory, 'backups.json') }
  }

  private backupPath(record: Backup) {
    return this.files().paths.join(this.location().directory, record.id + '.pdf')
  }

  private async backups(): Promise<Backup[]> {
    const { io } = this.files()
    try {
      const raw = JSON.parse(await io.readUTF8(this.location().catalog)) as { version?: number; backups?: Backup[] }
      if (raw.version !== 1 || !Array.isArray(raw.backups) || !raw.backups.every(row =>
        row && typeof row.id === 'string' && typeof row.sourcePath === 'string' && typeof row.before === 'string' && typeof row.after === 'string' &&
        backupID.test(row.id) && sha256.test(row.before) && sha256.test(row.after))) {
        throw new PDFBookmarksError('backup-unavailable')
      }
      return raw.backups
    } catch (error) { if (missing(error)) return []; throw new PDFBookmarksError('backup-unavailable') }
  }

  private async saveBackups(backups: Backup[]) {
    const { io, crypto } = this.files()
    const { catalog } = this.location()
    await io.writeUTF8(catalog, JSON.stringify({ version: 1, backups }), { tmpPath: catalog + '.' + crypto.randomUUID() + '.tmp', flush: true })
  }
}
