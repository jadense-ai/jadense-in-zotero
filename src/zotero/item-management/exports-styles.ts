import type { ZoteroLike } from '../runtime'
import { uiText } from '../ui-preferences'
import { containsControl, ItemExportError, type ItemExportFiles } from './exports-files'

const namespace = 'http://purl.org/net/xbiblio/csl'

type NativeStyle = { styleID: string; title: string; source?: string; path?: string; remove(): Promise<void> }
type StyleHost = ZoteroLike & {
  Styles?: {
    init(): Promise<void>
    reinit(): Promise<void>
    getVisible(): readonly NativeStyle[]
    getAll(): Record<string, NativeStyle>
    get(id: string, skipMappings?: boolean): NativeStyle | false
    validate(text: string): Promise<void>
  }
  File?: { getValidFileName(value: string): string }
  getStylesDirectory?(): { path: string }
}
export type StyleInfo = { id: string; title: string; parentID?: string }
export type StyleReview = StyleInfo & { installed: boolean; requiresParent: boolean }
export type StyleErrorCode = 'invalid' | 'dependency' | 'existing' | 'unavailable' | 'changed'

export class ItemStyleError extends Error {
  constructor(readonly styleCode: StyleErrorCode) { super(styleCode) }
}

function describe(value: NativeStyle): StyleInfo {
  return { id: value.styleID, title: value.title, parentID: value.source || undefined }
}

function parseStyle(text: string, parser: DOMParser): StyleInfo {
  if (/<!DOCTYPE\s/i.test(text)) throw new ItemStyleError('invalid')
  const doc = parser.parseFromString(text, 'application/xml')
  const root = doc.documentElement
  const child = (element: Element, name: string) => Array.from(element.children)
    .find(node => node.namespaceURI === namespace && node.localName === name)
  if (root.localName !== 'style' || root.namespaceURI !== namespace) throw new ItemStyleError('invalid')
  const info = child(root, 'info')
  const id = info && child(info, 'id')?.textContent?.trim()
  const title = info && child(info, 'title')?.textContent?.trim()
  const parentLink = info && Array.from(info.children).find(node =>
    node.localName === 'link' && node.namespaceURI === namespace && /^(?:source|independent-parent)$/.test(node.getAttribute('rel') ?? ''))
  const parentID = parentLink?.getAttribute('href')?.trim() || undefined
  if (!id || !/^(?:https?:\/\/|urn:)/i.test(id) || containsControl(id) || !title || containsControl(title) || parentID === id ||
      (parentLink && !parentID) || (parentID && containsControl(parentID))) throw new ItemStyleError('invalid')
  return { id, title, parentID }
}

export class ItemStyleLibrary {
  private readonly host: StyleHost
  private readonly reviewFiles = new WeakMap<StyleReview, { text: string; info: StyleInfo }>()
  private readonly listeners = new Set<() => void>()
  private queue: Promise<unknown> = Promise.resolve()
  private stopped = false

  constructor(zotero: ZoteroLike, private readonly files: ItemExportFiles,
    private readonly parser = (win: Window) => new (win as Window & typeof globalThis).DOMParser(),
    private readonly checkOutput: (path: string) => void = () => {}) { this.host = zotero }

  private async native() {
    const styles = this.host.Styles
    if (!styles?.getVisible || !styles.init || this.stopped) throw new ItemStyleError('unavailable')
    await styles.init()
    return styles
  }

  async list() { return (await this.native()).getVisible().map(describe) }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private changed() {
    for (const listener of this.listeners) {
      try { listener() } catch { /* A closed presentation does not affect Zotero's styles. */ }
    }
  }

  async review(win: Window): Promise<StyleReview | undefined> {
    const text = await this.files.pickLocal(win, {
      title: uiText('选择 CSL 样式文件', 'Choose a CSL style file'), label: 'CSL', extension: 'csl', maxBytes: 2 * 1024 * 1024,
    })
    if (text === undefined) return
    const info = parseStyle(text, this.parser(win))
    const native = await this.native()
    try { await native.validate(text) } catch { throw new ItemStyleError('invalid') }
    const review: StyleReview = {
      ...info, installed: Boolean(native.get(info.id, true)), requiresParent: Boolean(info.parentID && !native.get(info.parentID, true)),
    }
    // Catch the chosen bytes and parsed IDs at preview time rather than reopening a changed local file later.
    this.reviewFiles.set(review, { text, info })
    return review
  }

  install(win: Window, review: StyleReview) {
    return this.run(async () => {
      const checked = this.reviewFiles.get(review)
      if (!checked) throw new ItemStyleError('invalid')
      const { text, info } = checked
      const native = await this.native()
      if (info.parentID && !native.get(info.parentID, true)) throw new ItemStyleError('dependency')
      if (native.get(info.id, true) || Object.values(native.getAll()).some(style => style.title === info.title)) throw new ItemStyleError('existing')
      const directory = this.host.getStylesDirectory?.().path
      const name = this.host.File?.getValidFileName(info.id.match(/[^/]+$/)?.[0] ?? info.id)
      if (!directory || !name) throw new ItemStyleError('unavailable')
      const path = this.files.childPath(directory, name.toLowerCase().endsWith('.csl') ? name : name + '.csl')
      this.checkOutput(path)
      if (await this.files.fingerprint(path) !== null) throw new ItemStyleError('existing')
      // Zotero's general installer may retrieve a missing dependent parent. This local workflow stages
      // validated CSL bytes and reloads Zotero's own catalogue without invoking that network branch.
      await this.files.replace(path, text, null, () => !this.stopped && !win.closed &&
        (!info.parentID || Boolean(native.get(info.parentID, true))) && !native.get(info.id, true))
      this.reviewFiles.delete(review)
      await native.reinit()
      const installed = native.get(info.id, true)
      if (!installed) throw new ItemStyleError('invalid')
      this.changed()
      return describe(installed)
    })
  }

  async exportStyle(win: Window, id: string) {
    const native = await this.native()
    const style = native.get(id, true)
    if (!style || !style.path) throw new ItemStyleError('unavailable')
    const target = await this.files.chooseDestination(win, { label: 'CSL', extension: 'csl' }, 'citation-style.csl')
    if (!target) return false
    return this.run(async () => {
      const current = native.get(id, true)
      if (!current || current !== style || !current.path) throw new ItemStyleError('changed')
      const text = await this.files.readText(current.path)
      if (parseStyle(text, this.parser(win)).id !== id) throw new ItemStyleError('changed')
      this.checkOutput(target.path)
      await this.files.replace(target.path, text, target.digest, () => !this.stopped && !win.closed)
      return true
    })
  }

  remove(win: Window, id: string) {
    return this.run(async () => {
      const native = await this.native()
      const style = native.get(id, true)
      if (!style || !style.path || !native.getVisible().includes(style) || win.closed || this.stopped) throw new ItemStyleError('changed')
      // Native removal keeps a still-needed parent hidden and updates preferences.
      await style.remove()
      this.changed()
    })
  }

  async stop() {
    this.stopped = true
    this.listeners.clear()
    await this.queue
  }

  private run<T>(work: () => Promise<T>) {
    const next = this.queue.then(() => {
      if (this.stopped) throw new ItemExportError('interrupted')
      return work()
    })
    this.queue = next.catch(() => undefined)
    return next
  }
}
