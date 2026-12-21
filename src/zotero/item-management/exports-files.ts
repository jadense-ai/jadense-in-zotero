import { uiText } from '../ui-preferences'

export type ExportErrorCode = 'platform' | 'scope' | 'empty' | 'dirty' | 'translator' | 'translator-changed' |
  'output-changed' | 'output-in-use' | 'output-invalid' | 'write' | 'storage' | 'limit' | 'interrupted' | 'install-invalid' | 'install-replaced'

export class ItemExportError extends Error {
  constructor(readonly code: ExportErrorCode) { super(code) }
}

type Picker = {
  init(window: Window, title: string, mode: number): void
  modeSave: number
  modeOpen: number
  returnOK: number
  returnCancel: number
  returnReplace: number
  defaultString: string
  defaultExtension: string
  file: string
  appendFilter(name: string, extension: string): void
  show(): Promise<number>
}

export type ExportFilePlatform = {
  ChromeUtils?: { importESModule(path: string): { FilePicker: new () => Picker } }
  IOUtils?: {
    stat(path: string): Promise<{ type: string; size: number; permissions: number }>
    computeHexDigest(path: string, method: 'sha256'): Promise<string>
    readUTF8(path: string): Promise<string>
    createUniqueFile(parent: string, prefix: string, permissions: number): Promise<string>
    setPermissions(path: string, permissions: number, honorUmask: boolean): Promise<unknown>
    writeUTF8(path: string, text: string, options: { mode: 'overwrite'; flush: boolean }): Promise<unknown>
    move(from: string, to: string, options: { noOverwrite: boolean }): Promise<unknown>
    remove(path: string): Promise<unknown>
  }
  PathUtils?: { normalize(path: string): string; parent(path: string): string | null; join(...parts: string[]): string; filename(path: string): string }
  crypto?: Pick<Crypto, 'subtle' | 'randomUUID'>
  TextEncoder?: typeof TextEncoder
}

type Destination = { path: string; digest: string | null }

export const containsControl = (value: string) => Array.from(value).some(char => char.charCodeAt(0) < 32)
export const exportPathKey = (path: string) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path) ? path.toLowerCase() : path

export class ItemExportFiles {
  private readonly activeWrites = new Set<string>()

  constructor(private readonly platform: ExportFilePlatform = globalThis as ExportFilePlatform) {}

  get available() { return Boolean(this.platform.IOUtils && this.platform.PathUtils && this.platform.crypto?.subtle && this.platform.TextEncoder) }

  path(value: string): string {
    try {
      const paths = this.platform.PathUtils
      if (!paths || !value || containsControl(value)) throw new ItemExportError('output-invalid')
      const path = paths.normalize(value)
      if (!paths.parent(path) || !paths.filename(path)) throw new ItemExportError('output-invalid')
      return path
    } catch { throw new ItemExportError('output-invalid') }
  }

  childPath(directory: string, filename: string) {
    const paths = this.platform.PathUtils
    if (!paths || !filename || filename === '..' || filename === '.' || /[\\/]/u.test(filename)) throw new ItemExportError('output-invalid')
    return this.path(paths.join(directory, filename))
  }

  async readText(path: string) {
    if (!this.platform.IOUtils) throw new ItemExportError('platform')
    return this.platform.IOUtils.readUTF8(path)
  }

  randomID() {
    if (!this.platform.crypto) throw new ItemExportError('platform')
    return this.platform.crypto.randomUUID()
  }

  private async digest(data: Uint8Array<ArrayBuffer>) {
    const crypto = this.platform.crypto
    if (!crypto?.subtle) throw new ItemExportError('platform')
    const hash = await crypto.subtle.digest('SHA-256', data)
    return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  }

  async hashText(text: string) {
    const Encoder = this.platform.TextEncoder
    if (!Encoder) throw new ItemExportError('platform')
    return this.digest(new Encoder().encode(text))
  }

  private async inspect(path: string): Promise<{ digest: string; permissions: number } | undefined> {
    const io = this.platform.IOUtils
    if (!io) throw new ItemExportError('platform')
    let info
    try { info = await io.stat(path) }
    catch (error) {
      if ((error as { name?: string })?.name === 'NotFoundError') return
      throw new ItemExportError('output-invalid')
    }
    if (info.type !== 'regular') throw new ItemExportError('output-invalid')
    try { return { digest: await io.computeHexDigest(path, 'sha256'), permissions: info.permissions & 0o777 } }
    catch { throw new ItemExportError('output-invalid') }
  }

  async fingerprint(path: string) { return (await this.inspect(path))?.digest ?? null }

  async chooseDestination(win: Window, format: { label: string; extension: string }, filename?: string): Promise<Destination | undefined> {
    const picker = this.picker(win)
    picker.init(win, uiText('exports-files.choose-an-export-file'), picker.modeSave)
    picker.defaultExtension = format.extension
    picker.defaultString = filename ?? ('jadense-library' + (format.extension ? '.' + format.extension : ''))
    picker.appendFilter(format.label, format.extension ? '*.' + format.extension : '*')
    const reply = await picker.show()
    if (reply === picker.returnCancel || win.closed) return
    if (reply !== picker.returnOK && reply !== picker.returnReplace) throw new ItemExportError('output-invalid')
    const path = this.path(picker.file)
    const digest = await this.fingerprint(path)
    if (reply !== picker.returnReplace && digest !== null) throw new ItemExportError('output-changed')
    return { path, digest }
  }

  async pickLocal(win: Window, description: { title: string; label: string; extension: string; maxBytes?: number }): Promise<string | undefined> {
    const io = this.platform.IOUtils
    if (!io) throw new ItemExportError('platform')
    const picker = this.picker(win)
    picker.init(win, description.title, picker.modeOpen)
    picker.appendFilter(description.label, '*.' + description.extension)
    const response = await picker.show()
    if (response !== picker.returnOK || win.closed) return
    const path = this.path(picker.file)
    const info = await io.stat(path)
    if (info.type !== 'regular' || info.size > (description.maxBytes ?? 8 * 1024 * 1024) ||
        !path.toLowerCase().endsWith('.' + description.extension)) {
      throw new ItemExportError('install-invalid')
    }
    return io.readUTF8(path)
  }

  /** Stage beside the destination on the same volume. Never overwrite an unapproved new file. */
  async replace(path: string, text: string, expected: string | null, mayCommit: () => boolean = () => true) {
    const { IOUtils: io, PathUtils: paths } = this.platform
    if (!io || !paths) throw new ItemExportError('platform')
    const parent = paths.parent(path)
    if (!parent) throw new ItemExportError('output-invalid')
    const key = exportPathKey(path)
    if (this.activeWrites.has(key)) throw new ItemExportError('output-in-use')
    this.activeWrites.add(key)
    let temp: string | undefined
    try {
      if (!mayCommit()) throw new ItemExportError('interrupted')
      const digest = await this.hashText(text)
      const before = await this.inspect(path)
      if ((before?.digest ?? null) !== expected) throw new ItemExportError('output-changed')
      if (digest === expected) return digest
      if (before && !(before.permissions & 0o222)) throw new ItemExportError('write')
      temp = await io.createUniqueFile(parent, '.jadense-export-' + this.randomID() + '.tmp', 0o600)
      await io.writeUTF8(temp, text, { mode: 'overwrite', flush: true })
      if (before) await io.setPermissions(temp, before.permissions, false)
      const after = await this.inspect(path)
      if ((after?.digest ?? null) !== expected || after?.permissions !== before?.permissions) throw new ItemExportError('output-changed')
      if (!mayCommit()) throw new ItemExportError('interrupted')
      await io.move(temp, path, { noOverwrite: expected === null })
      temp = undefined
      return digest
    } catch (error) {
      if (error instanceof ItemExportError) throw error
      throw new ItemExportError('write')
    } finally {
      if (temp) try { await io.remove(temp) } catch { /* Keep the existing destination on failure. */ }
      this.activeWrites.delete(key)
    }
  }

  private picker(win: Window) {
    const chrome = (win as Window & ExportFilePlatform).ChromeUtils ?? this.platform.ChromeUtils
    if (!chrome) throw new ItemExportError('platform')
    const { FilePicker } = chrome.importESModule('chrome://zotero/content/modules/filePicker.mjs')
    return new FilePicker()
  }
}
