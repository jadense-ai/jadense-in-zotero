import { attachmentDOI, attachmentLookupSnapshot, attachmentTitleKey, derivePDFEvidence, matchAttachment,
  type AttachmentMatch, type PDFEvidence, type PDFPageEvidence } from '@/item-management/attachments'
import { matchCandidates } from '@/item-management/matching'
import { managedFields, refKey, type ItemRef, type ItemSnapshot, type LookupStatus, type MatchedCandidate, type MetadataCandidate } from '@/item-management/model'
import { describeLookup, ItemMetadataProvider, type LookupOptions } from '@/item-management/providers'
import { readPDFTextPage, textPage, type TextLayerPDF } from '../pdf-document'
import { inspectLocalPDF } from '../pdf-outline-source'
import type { ZoteroLike } from '../runtime'
import { uiText } from '../ui-preferences'
import { AttachmentReceiptStore, type AttachmentReceipt } from './attachments-receipts'
import { ItemManagementHost, type ItemManagementWindow } from './host'
import { assertZoteroField, assertZoteroCreators, assertZoteroAttachmentSize } from '../sync-limits'

type NativeItem = {
  id: number; key: string; libraryID: number; itemTypeID: number; parentItemID?: number | null
  deleted?: boolean; isFeedItem?: boolean
  isPDFAttachment?(): boolean
  isRegularItem?(): boolean
  isEditable(): boolean
  hasChanged(): boolean
  getFilePathAsync?(): Promise<string | false>
  getCollections(): number[]
  setCollections(ids: number[]): void
  getAttachments?(includeTrashed?: boolean): number[]
  getNotes?(includeTrashed?: boolean): number[]
  getAnnotations?(includeTrashed?: boolean): unknown[]
  toJSON(): unknown
  setField(field: number, value: string): void
  setCreators?(creators: { firstName?: string; lastName: string; fieldMode: 0 | 1; creatorType: 'author' }[]): void
  save(options: { skipSelect: boolean }): Promise<unknown>
  reload?(types: string[], force: boolean): Promise<unknown>
}
type Host = {
  Item?: new(type: string) => NativeItem
  Items?: {
    get?(id: number): unknown
    getAll?(libraryID: number, onlyTopLevel: boolean, includeDeleted: boolean): Promise<unknown[]>
    getByLibraryAndKey?(libraryID: number, key: string): unknown
    getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<unknown>
    loadDataTypes?(items: NativeItem[], types: string[]): Promise<unknown>
  }
  Libraries?: { get?(libraryID: number): { name?: string; libraryType?: string; editable?: boolean; filesEditable?: boolean } | undefined }
  ItemTypes?: { getID(type: string): number | false }
  ItemFields?: {
    getID(field: string): number | false
    isValidForType(field: number, itemTypeID: number): boolean
    getFieldIDFromTypeAndBase?(type: number, field: number): number | false
  }
  CreatorTypes?: { getID(type: string): number | false; isValidForItemType(creator: number, item: number): boolean }
  Utilities?: { Internal?: { md5Async?(path: string): Promise<string | false> } }
  File?: { getValidFileName?(name: string): string; pathToFile?(path: string): { isSymlink(): boolean } }
  Attachments?: { importFromFile?(options: {
    file: string; parentItemID: number; title: string; fileBaseName: string; contentType: string
    moveFile: false; saveOptions: { skipSelect: boolean }
  }): Promise<NativeItem> }
  DB?: { executeTransaction<T>(work: () => Promise<T>): Promise<T> }
}
type FileSnapshot = { name: string; path: string; size: number; modified: number; hash: string }
export type AttachmentPreview = {
  id: string
  name: string
  ref?: ItemRef
  directory?: string
  evidence?: PDFEvidence
  matches: AttachmentMatch[]
  canWrite: boolean
  collections: number
  problem?: 'unavailable' | 'read-error'
}
export type RecognitionLookup = { candidates: MatchedCandidate[]; statuses: LookupStatus[] }
type PreviewData = { file: FileSnapshot; candidates: Map<string, MetadataCandidate> }
type RecognitionChoice = { parent: ItemRef } | { candidateID?: string }
type Provider = Pick<ItemMetadataProvider, 'lookup'>

const pdf = (item: NativeItem | undefined) => Boolean(item && item.isPDFAttachment?.() && !item.deleted && !item.isFeedItem)
const itemRef = (item: NativeItem): ItemRef => ({ libraryID: item.libraryID, itemKey: item.key, itemID: item.id })
const sorted = (ids: readonly number[]) => [...new Set(ids)].sort((a, b) => a - b)
const idsEqual = (a: readonly number[], b: readonly number[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sameRef = (a: ItemRef, b: ItemRef) => refKey(a) === refKey(b)
const saveOptions = { skipSelect: true } as const

export function captureStandalonePDFs(window?: ItemManagementWindow | null, items?: readonly unknown[]): ItemRef[] {
  const selected = items ?? (window?.ZoteroPane_Local ?? window?.ZoteroPane)?.getSelectedItems?.() ?? []
  const result = new Map<string, ItemRef>()
  for (const value of selected) {
    const item = value as NativeItem | undefined
    if (!item || !pdf(item) || item.parentItemID || !item.id || !item.libraryID || !item.key) continue
    const ref = itemRef(item)
    result.set(refKey(ref), ref)
  }
  return [...result.values()]
}

export async function choosePDFFolder(window: Window) {
  type Picker = { init(win: Window, title: string, mode: number): void; modeGetFolder: number; show(): Promise<number>; returnCancel: number; file?: string }
  const chrome = (globalThis as typeof globalThis & { ChromeUtils?: { importESModule(url: string): { FilePicker: new() => Picker } } }).ChromeUtils
  if (!chrome || window.closed) throw new Error('attachment-file-picker-unavailable')
  const { FilePicker } = chrome.importESModule('chrome://zotero/content/modules/filePicker.mjs')
  const picker = new FilePicker()
  picker.init(window, uiText('选择 PDF 所在文件夹', 'Choose a folder containing PDFs'), picker.modeGetFolder)
  if (await picker.show() !== picker.returnCancel) return picker.file
}

async function firstPage(window: Window, file: string, signal: AbortSignal): Promise<PDFPageEvidence> {
  return inspectLocalPDF({ getMainWindow: () => window as Window & typeof globalThis }, file, signal, async pdf => {
    const rawMetadata = await pdf.getMetadata().then(value => value.info as Record<string, unknown>, () => ({} as Record<string, unknown>))
    const data = await readPDFTextPage(pdf as unknown as TextLayerPDF, 0)
    const page = textPage(data.chars, 0, '1')
    return {
      title: typeof rawMetadata.Title === 'string' ? rawMetadata.Title : undefined,
      author: typeof rawMetadata.Author === 'string' ? rawMetadata.Author : undefined,
      lines: page.lines.map(line => ({ text: line.text, fontSize: line.fontSize })),
    }
  })
}

/** Separate queue and journal for native parent moves and imported copies. */
export class AttachmentManagement {
  private readonly host: Host
  private readonly itemHost: ItemManagementHost
  private readonly previews = new WeakMap<AttachmentPreview, PreviewData>()
  private pending: Promise<unknown> = Promise.resolve()
  readonly ready: Promise<void>

  constructor(zotero: ZoteroLike, private readonly provider: Provider, private readonly receipts = new AttachmentReceiptStore(),
    private readonly readFirstPage = firstPage) {
    this.host = zotero as unknown as Host
    this.itemHost = new ItemManagementHost(zotero)
    this.ready = receipts.load()
  }

  get storageAvailable() { return this.receipts.available }
  listReceipts() { return this.receipts.list() }
  waitForIdle() { return this.pending }

  async openAttachment(ref: ItemRef, window: ItemManagementWindow) {
    const item = await this.find(ref)
    const pane = window.ZoteroPane_Local ?? window.ZoteroPane
    if (!item || !pdf(item) || !pane?.selectItem || window.closed || await pane.selectItem(item.id) === false) {
      throw new Error('attachment-unavailable')
    }
    window.focus()
  }

  private queue<T>(run: () => Promise<T>) {
    const task = this.pending.then(async () => {
      await this.ready
      if (!this.receipts.available) throw new Error('attachment-receipts-unavailable')
      return run()
    })
    this.pending = task.then(() => undefined, () => undefined)
    return task
  }

  private async find(ref: ItemRef): Promise<NativeItem | undefined> {
    const items = this.host.Items
    const value = await (items?.getByLibraryAndKeyAsync?.(ref.libraryID, ref.itemKey) ??
      items?.getByLibraryAndKey?.(ref.libraryID, ref.itemKey) ?? (ref.itemID && items?.get?.(ref.itemID))) as NativeItem | undefined
    if (value && value.libraryID === ref.libraryID && value.key === ref.itemKey) return value
  }

  private load(items: NativeItem[], fields: string[] = ['collections', 'childItems']) {
    return this.host.Items?.loadDataTypes?.(items, fields)
  }

  private async itemSignature(item: NativeItem): Promise<string> {
    await this.load([item], ['creators', 'tags', 'itemData', 'collections', 'relations', 'note'])
    const bytes = new TextEncoder().encode(JSON.stringify(item.toJSON()))
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
  }

  private fileEditable(item: NativeItem) {
    const library = this.host.Libraries?.get?.(item.libraryID)
    return Boolean(library?.editable && library.filesEditable && library.libraryType !== 'feed' && item.isEditable() && this.host.DB)
  }

  private async file(path: string): Promise<FileSnapshot> {
    const { io, paths } = this.receipts.files()
    const stat = await io.stat(path)
    if (stat.type !== 'regular' || !stat.size) throw new Error('attachment-file-unavailable')
    const hash = await this.host.Utilities?.Internal?.md5Async?.(path)
    if (!hash) throw new Error('attachment-file-unavailable')
    const checked = await io.stat(path)
    if (checked.type !== stat.type || checked.size !== stat.size || checked.lastModified !== stat.lastModified) throw new Error('attachment-file-changed')
    return { path, name: paths.filename(path), modified: stat.lastModified, size: stat.size, hash }
  }

  private async checkFile(file: FileSnapshot, path: string = file.path) {
    const value = await this.file(path)
    if (value.path !== file.path || value.size !== file.size || value.modified !== file.modified || value.hash !== file.hash) throw new Error('attachment-file-changed')
  }

  private async snapshots(refs: readonly ItemRef[], signal: AbortSignal) {
    const results: ItemSnapshot[] = []
    for (const ref of new Map(refs.map(ref => [refKey(ref), ref])).values()) {
      signal.throwIfAborted()
      const item = await this.find(ref)
      const snapshot = await this.itemHost.snapshot(ref)
      if (item && snapshot) results.push({ ...snapshot, editable: snapshot.editable && this.fileEditable(item) })
    }
    return results
  }

  private async libraryItems(libraryID: number, signal: AbortSignal) {
    const items = await this.host.Items?.getAll?.(libraryID, true, false) ?? []
    const refs = (items as NativeItem[]).filter(item => item?.isRegularItem?.() && !item.deleted && !item.isFeedItem && item.libraryID === libraryID).map(itemRef)
    return this.snapshots(refs, signal)
  }

  private async previewFile(window: Window, path: string, readText: boolean, signal: AbortSignal) {
    const file = await this.file(path)
    signal.throwIfAborted()
    const header = await this.receipts.files().io.read(path, { maxBytes: 1024 })
    if (!new TextDecoder().decode(header).includes('%PDF-')) throw new Error('attachment-file-unavailable')
    let page: PDFPageEvidence = { lines: [] }
    let problem: AttachmentPreview['problem']
    if (readText) {
      try { page = await this.readFirstPage(window, path, signal) }
      catch { signal.throwIfAborted(); problem = 'read-error' }
    }
    await this.checkFile(file)
    return { file, evidence: derivePDFEvidence(file.name, page), problem }
  }

  async previewRecognition(window: Window, refs: readonly ItemRef[], signal = new AbortController().signal): Promise<AttachmentPreview[]> {
    const result: AttachmentPreview[] = []
    const libraries = new Map<number, ItemSnapshot[]>()
    for (const ref of new Map(refs.map(ref => [refKey(ref), ref])).values()) {
      signal.throwIfAborted()
      const row: AttachmentPreview = { id: refKey(ref), name: ref.itemKey, ref, matches: [], canWrite: false, collections: 0 }
      result.push(row)
      try {
        const item = await this.find(ref)
        const path = item && pdf(item) && !item.parentItemID && await item.getFilePathAsync?.()
        if (!item || !path || this.host.Libraries?.get?.(item.libraryID)?.libraryType === 'feed') throw new Error('attachment-unavailable')
        await this.load([item], ['collections'])
        const { file, evidence, problem } = await this.previewFile(window, path, true, signal)
        if (!libraries.has(ref.libraryID)) libraries.set(ref.libraryID, await this.libraryItems(ref.libraryID, signal))
        Object.assign(row, { name: file.name, evidence, problem, matches: matchAttachment(evidence, libraries.get(ref.libraryID)!),
          canWrite: this.fileEditable(item), collections: item.getCollections().length })
        this.previews.set(row, { file, candidates: new Map() })
      } catch { signal.throwIfAborted(); row.problem = 'unavailable' }
    }
    return result
  }

  async previewFolder(window: Window, directory: string, refs: readonly ItemRef[], signal = new AbortController().signal): Promise<AttachmentPreview[]> {
    const result: AttachmentPreview[] = []
    const items = await this.snapshots(refs, signal)
    const { io, paths } = this.receipts.files()
    for (const path of (await io.getChildren(directory)).sort((a, b) => a.localeCompare(b))) {
      signal.throwIfAborted()
      if (!/\.pdf$/iu.test(paths.filename(path))) continue
      const row: AttachmentPreview = { id: String(result.length + 1), name: paths.filename(path), directory, matches: [], canWrite: false, collections: 0 }
      result.push(row)
      try {
        if (this.host.File?.pathToFile?.(path)?.isSymlink()) throw new Error('attachment-symbolic-link')
        const { file, evidence, problem } = await this.previewFile(window, path, true, signal)
        const matches = matchAttachment(evidence, items)
        Object.assign(row, { evidence, problem, matches, canWrite: Boolean(this.host.Attachments?.importFromFile) && matches.some(match => match.editable) })
        this.previews.set(row, { file, candidates: new Map() })
      } catch { signal.throwIfAborted(); row.problem = 'unavailable' }
    }
    return result
  }

  describeRecognition(row: AttachmentPreview, options?: LookupOptions) {
    if (this.previews.has(row) && row.ref && row.evidence) return describeLookup(attachmentLookupSnapshot(row.ref, row.evidence), options)
  }

  async lookupRecognition(row: AttachmentPreview, options?: LookupOptions, signal?: AbortSignal): Promise<RecognitionLookup> {
    const preview = this.previews.get(row)
    if (!preview || !row.ref || !row.evidence) throw new Error('attachment-preview-expired')
    await this.checkFile(preview.file)
    const item = await this.find(row.ref)
    if (!pdf(item) || item?.parentItemID) throw new Error('attachment-preview-expired')
    const snapshot = attachmentLookupSnapshot(row.ref, row.evidence)
    const result = await this.provider.lookup(snapshot, signal, options)
    signal?.throwIfAborted()
    const candidates = matchCandidates(snapshot, result.candidates, result.resolvedDOI)
    preview.candidates = new Map(candidates.map(match => [match.candidate.id, match.candidate]))
    return { candidates, statuses: result.statuses }
  }

  applyRecognition(row: AttachmentPreview, choice: RecognitionChoice, signal = new AbortController().signal) {
    return this.queue(async () => {
      const preview = this.previews.get(row)
      if (!preview || !row.ref || !row.evidence || !row.canWrite) throw new Error('attachment-preview-expired')
      const attachment = await this.find(row.ref)
      const path = attachment && pdf(attachment) && !attachment.parentItemID && await attachment.getFilePathAsync?.()
      if (!attachment || !path || attachment.hasChanged() || !this.fileEditable(attachment)) throw new Error('attachment-preview-expired')
      await this.checkFile(preview.file, path)
      const existing = 'parent' in choice ? await this.matchTarget(row, choice.parent, attachment.libraryID) : undefined
      const candidateID = 'candidateID' in choice ? choice.candidateID : undefined
      const candidate = candidateID ? preview.candidates.get(candidateID) : undefined
      if (candidateID && !candidate) throw new Error('attachment-preview-expired')
      const title = candidate?.title ?? row.evidence.title
      if (!title.trim()) throw new Error('attachment-title-required')
      const parent = existing ?? this.createParent(attachment.libraryID, title, candidate)
      await this.load(existing ? [attachment, existing] : [attachment])
      const receipt = this.newReceipt(existing ? 'reparent' : 'create-parent', preview.file, existing, attachment)
      const sourceCollections = sorted(attachment.getCollections())
      await this.write(receipt, signal, async startWrite => {
        signal.throwIfAborted()
        startWrite()
        await this.transaction(async () => {
          signal.throwIfAborted()
          if (attachment.hasChanged() || !pdf(attachment) || attachment.parentItemID || !this.fileEditable(attachment) ||
              !idsEqual(attachment.getCollections(), sourceCollections)) throw new Error('attachment-preview-expired')
          if (existing && (existing.id !== (await this.matchTarget(row, itemRef(existing), attachment.libraryID)).id ||
              !idsEqual(existing.getCollections(), receipt.parentCollections))) throw new Error('attachment-preview-expired')
          if (!existing) {
            const key = attachmentDOI(candidate?.doi ?? (row.evidence!.dois.length === 1 ? row.evidence!.dois[0] : ''))
            if ((await this.libraryItems(attachment.libraryID, signal)).some(item =>
              key ? attachmentDOI(item.fields.DOI ?? '') === key : attachmentTitleKey(item.title) === attachmentTitleKey(title))) throw new Error('attachment-parent-exists')
            signal.throwIfAborted()
            await parent.save(saveOptions)
          } else signal.throwIfAborted()
          attachment.parentItemID = parent.id
          await attachment.save(saveOptions)
        }, [attachment, parent])
        receipt.parent = itemRef(parent)
        if (!existing) receipt.parentSignature = await this.itemSignature(parent)
      })
      this.previews.delete(row)
      return receipt
    })
  }

  applyFolder(row: AttachmentPreview, ref: ItemRef, signal = new AbortController().signal) {
    return this.queue(async () => {
      const preview = this.previews.get(row)
      if (!preview || !row.directory || !row.canWrite || !this.host.Attachments?.importFromFile) throw new Error('attachment-preview-expired')
      const parent = await this.matchTarget(row, ref)
      await this.load([parent])
      await this.checkFile(preview.file)
      assertZoteroAttachmentSize(preview.file.size)
      assertZoteroField('title', preview.file.name.replace(/\.pdf$/iu, '') || 'PDF')
      const receipt = this.newReceipt('copy', preview.file, parent)
      await this.write(receipt, signal, async startWrite => {
        const { io, paths, staging } = this.receipts.files()
        await io.makeDirectory(staging, { ignoreExisting: true })
        const staged = paths.join(staging, `${receipt.id}.pdf`)
        try {
          await io.copy(preview.file.path, staged, { noOverwrite: true })
          if ((await this.file(staged)).hash !== preview.file.hash) throw new Error('attachment-file-changed')
          const current = await this.matchTarget(row, ref)
          for (const id of current.getAttachments?.() ?? []) {
            const child = await this.host.Items?.get?.(id) as NativeItem | undefined
            const path = child && pdf(child) && await child.getFilePathAsync?.()
            if (path && (await this.file(path).catch(() => undefined))?.hash === preview.file.hash) throw new Error('attachment-copy-exists')
          }
          const name = preview.file.name.replace(/\.pdf$/iu, '')
          const fileBaseName = this.host.File?.getValidFileName?.(name) || 'PDF'
          await this.matchTarget(row, ref)
          signal.throwIfAborted()
          startWrite()
          const native = await this.host.Attachments!.importFromFile!({
            file: staged, parentItemID: current.id, title: name || 'PDF', fileBaseName, contentType: 'application/pdf',
            moveFile: false, saveOptions,
          })
          receipt.attachment = itemRef(native)
          receipt.attachmentSignature = await this.itemSignature(native)
          if (native.libraryID !== current.libraryID || native.parentItemID !== current.id) throw new Error('attachment-copy-unconfirmed')
        } finally {
          await io.remove(staged, { ignoreAbsent: true }).catch(() => undefined)
        }
      })
      this.previews.delete(row)
      return receipt
    })
  }

  private async matchTarget(row: AttachmentPreview, ref: ItemRef, requiredLibrary?: number) {
    const match = row.matches.find(value => sameRef(ref, value.ref) && value.editable)
    const item = match && await this.find(ref)
    const snapshot = item && await this.itemHost.snapshot(ref)
    if (!match || !item || !snapshot?.editable || match.title !== snapshot.title || match.doi !== (snapshot.fields.DOI ?? '') ||
        (requiredLibrary !== undefined && requiredLibrary !== ref.libraryID) || item.hasChanged() || !this.fileEditable(item)) {
      throw new Error('attachment-preview-expired')
    }
    return item
  }

  private createParent(libraryID: number, title: string, candidate?: MetadataCandidate) {
    const host = this.host
    const type = candidate?.itemType && host.ItemTypes?.getID(candidate.itemType) ? candidate.itemType : 'document'
    if (!host.Item || !this.host.ItemFields) throw new Error('attachment-write-unavailable')
    const parent = new host.Item(type)
    if (!parent.isRegularItem?.()) throw new Error('attachment-write-unavailable')
    parent.libraryID = libraryID
    const fields = host.ItemFields!
    const set = (name: string, value: string) => {
      const base = fields.getID(name)
      const id = base && (fields.isValidForType(base, parent.itemTypeID) ? base : fields.getFieldIDFromTypeAndBase?.(parent.itemTypeID, base))
      if (id && value && fields.isValidForType(id, parent.itemTypeID)) {
        assertZoteroField(name, value)
        parent.setField(id, value)
      }
    }
    set('title', title)
    for (const name of managedFields) if (candidate?.fields[name]) set(name, candidate.fields[name]!)
    const author = host.CreatorTypes?.getID('author')
    if (author && host.CreatorTypes?.isValidForItemType(author, parent.itemTypeID) && candidate?.authors?.length) {
      const creators = candidate.authors.map(author => 'literal' in author
        ? { creatorType: 'author', lastName: author.literal, fieldMode: 1 }
        : { creatorType: 'author', firstName: author.given ?? '', lastName: author.family, fieldMode: 0 }) as Parameters<NonNullable<NativeItem['setCreators']>>[0]
      assertZoteroCreators(creators)
      parent.setCreators?.(creators)
    }
    return parent
  }

  private newReceipt(operation: AttachmentReceipt['operation'], file: FileSnapshot, parent?: NativeItem, attachment?: NativeItem): AttachmentReceipt {
    return {
      id: crypto.randomUUID(), createdAt: new Date().toISOString(), operation, status: 'pending',
      fileName: file.name, fileHash: file.hash, parent: parent && itemRef(parent), attachment: attachment && itemRef(attachment),
      sourceCollections: sorted(attachment?.getCollections() ?? []), parentCollections: parent ? sorted(parent.getCollections()) : [],
      childrenBefore: parent ? sorted(parent.getAttachments?.(true) ?? []) : [],
    }
  }

  private async transaction<T>(operation: () => Promise<T>, items: NativeItem[]) {
    if (!this.host.DB) throw new Error('attachment-write-unavailable')
    try { return await this.host.DB.executeTransaction(operation) }
    catch (error) {
      await Promise.allSettled(items.filter(item => item.id).map(item =>
        item.reload?.(['primaryData', 'itemData', 'collections'], true)))
      throw error
    }
  }

  private async write(receipt: AttachmentReceipt, signal: AbortSignal, operation: (startWrite: () => void) => Promise<void>) {
    signal.throwIfAborted()
    for (const row of this.listReceipts()) {
      if (!['pending', 'undo-pending', 'verify'].includes(row.status)) continue
      if (row.parent && receipt.parent && sameRef(row.parent, receipt.parent) ||
          row.attachment && receipt.attachment && sameRef(row.attachment, receipt.attachment)) {
        throw new Error('attachment-review-required')
      }
    }
    await this.receipts.save(receipt)
    let started = false
    try {
      await operation(() => { started = true })
      receipt.status = 'applied'
      await this.receipts.save(receipt)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const knownFailure = ['attachment-preview-expired', 'attachment-parent-exists', 'attachment-file-changed', 'attachment-copy-exists'].includes(message)
      const cancelled = (error as { name?: string } | null)?.name === 'AbortError'
      receipt.status = knownFailure || !started || cancelled ? 'failed' : 'verify'
      receipt.reason = knownFailure ? message : cancelled ? 'cancelled' : started ? 'interrupted-write' : 'attachment-copy-failed'
      await this.receipts.save(receipt)
    }
  }

  undo(id: string, signal = new AbortController().signal) {
    return this.queue(async () => {
      const receipt = this.listReceipts().find(row => row.id === id && row.status === 'applied')
      if (!receipt?.attachment || !receipt.parent) throw new Error('attachment-receipt-expired')
      const [parent, child] = await Promise.all([this.find(receipt.parent), this.find(receipt.attachment)])
      if (!parent || !child) throw new Error('attachment-undo-conflict')
      await this.load([parent, child])
      const { operation } = receipt
      const check = async () => {
        if (!pdf(child) || parent.deleted || !parent.isRegularItem?.() || child.parentItemID !== parent.id ||
            [parent, child].some(item => item.hasChanged() || !this.fileEditable(item))) throw new Error('attachment-undo-conflict')
        if (operation === 'copy' && (child.getAnnotations?.(true).length || await this.itemSignature(child) !== receipt.attachmentSignature)) {
          throw new Error('attachment-undo-conflict')
        }
        if (operation === 'create-parent' && (!idsEqual(parent.getAttachments?.(true) ?? [], [child.id]) || parent.getNotes?.(true).length ||
            await this.itemSignature(parent) !== receipt.parentSignature)) throw new Error('attachment-undo-conflict')
        if (operation === 'reparent' && receipt.sourceCollections.length &&
            !idsEqual(parent.getCollections(), [...receipt.parentCollections, ...receipt.sourceCollections])) throw new Error('attachment-undo-conflict')
      }
      await check()
      if (operation === 'copy') {
        const path = await child.getFilePathAsync?.()
        if (!path || (await this.file(path)).hash !== receipt.fileHash) throw new Error('attachment-undo-conflict')
      }
      signal.throwIfAborted()
      await this.receipts.save({ ...receipt, status: 'undo-pending' })
      let writeStarted = false
      try {
        await this.transaction(async () => {
          await check()
          signal.throwIfAborted()
          writeStarted = true
          if (operation === 'copy') {
            child.deleted = true // The Zotero-managed copy goes to Trash. The source file is untouched.
            await child.save(saveOptions)
          } else {
            child.parentItemID = null
            child.setCollections(receipt.sourceCollections)
            await child.save(saveOptions)
            if (operation === 'create-parent') parent.deleted = true
            else if (receipt.sourceCollections.length) parent.setCollections(receipt.parentCollections)
            if (parent.hasChanged()) await parent.save(saveOptions)
          }
        }, [child, parent])
      } catch (error) {
        await this.receipts.save(writeStarted ? { ...receipt, status: 'verify', reason: 'interrupted-undo' } : receipt)
        throw error
      }
      const result: AttachmentReceipt = { ...receipt, status: 'undone' }
      await this.receipts.save(result)
      return result
    })
  }

  acknowledge(id: string) {
    return this.queue(async () => {
      const row = this.listReceipts().find(receipt => receipt.id === id && receipt.status === 'verify')
      if (!row) throw new Error('attachment-receipt-expired')
      await this.receipts.save({ ...row, status: 'reviewed' })
    })
  }
}

const sessions = new WeakMap<ZoteroLike, AttachmentManagement>()
export function attachmentManagement(zotero: ZoteroLike, provider?: Provider) {
  const existing = sessions.get(zotero)
  if (existing) return existing
  const lookup = provider ?? new ItemMetadataProvider((input, options) => {
    const window = zotero.getMainWindow?.()
    if (!window?.fetch) throw new Error('attachment-network-unavailable')
    return window.fetch(input, options)
  })
  const service = new AttachmentManagement(zotero, lookup)
  sessions.set(zotero, service)
  return service
}

export async function stopAttachmentManagement(zotero: ZoteroLike) {
  const session = sessions.get(zotero)
  if (!session) return
  await session.waitForIdle()
  sessions.delete(zotero)
}
