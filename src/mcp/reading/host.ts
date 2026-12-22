import { z } from 'zod'
import { McpError, refSchema, type Context, type Ref } from '../types'

export interface NativeItem extends Ref {
  id: number
  itemTypeID: number
  deleted?: boolean
  parentID?: number | false
  parentItemID?: number | false
  dateModified?: string
  dateAdded?: string
  version?: number
  isFeedItem?: boolean
  isInTrash?(): boolean
  isRegularItem?(): boolean
  isPDFAttachment?(): boolean
  isAttachment?(): boolean
  isNote?(): boolean
  isAnnotation?(): boolean
  getField?(name: string, unformatted?: boolean, includeBaseMapped?: boolean): unknown
  getCreators?(): Array<{ name?:string; firstName?:string; lastName?:string; creatorTypeID?:number; creatorType?:string }>
  getCreatorsJSON?(): Array<{name?:string;firstName?:string;lastName?:string;creatorType:string}>
  getTags?(): Array<{tag:string}>
  getCollections?(): number[]
  getNotes?(): number[]
  getNote?(): string
  getAttachments?(): number[]
  getItemLastRead?(): number | null
  getAnnotations?(): NativeItem[]
  getFilePathAsync?(): Promise<string | false>
  attachmentContentType?: string
  attachmentModificationTime?: number | Promise<number | null>
  annotationType?: string
  annotationText?: string
  annotationComment?: string
  annotationColor?: string
  annotationPageLabel?: string
  annotationPosition?: string
  annotationAuthorName?: string
}
export type NativeCollection = Ref & { id: number; name: string; deleted?: boolean; parentID?: number | false }
export type ReaderRange = { text?: string; position?: { pageIndex?: number } }
type View = {
  _iframeWindow?: { PDFViewerApplication?: { pdfViewer?: { currentPageNumber?: number }; pdfDocument?: { numPages: number } } }
  _selectionRanges?: ReaderRange[]
}
export type Reader = {
  tabID?: string
  itemID: number
  _window?: Window
  _iframeWindow?: Window
  _isTabClosed?: boolean
  _internalReader?: {
    _primaryView?: View
    _secondaryView?: View
    _lastViewPrimary?: boolean
    _state?: { primaryViewSelectionPopup?: { annotation?: ReaderRange }; secondaryViewSelectionPopup?: { annotation?: ReaderRange } }
  }
}
export type Pane = { getSelectedItems?(): NativeItem[]; getSelectedCollections?(): NativeCollection[]; getSelectedCollection?(): NativeCollection | false }
export type MainWindow = Window & { Zotero_Tabs?: { selectedID?: string }; ZoteroPane_Local?: Pane; ZoteroPane?: Pane }
export type Host = {
  Items?: {
    get?(id: number): NativeItem | undefined
    getAsync?(id: number): Promise<NativeItem | undefined>
    getByLibraryAndKey?(libraryID: number, key: string): NativeItem | undefined
    getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<NativeItem | undefined>
    getAll?(libraryID: number, topOnly: boolean, includeDeleted: boolean): Promise<NativeItem[]>
    loadDataTypes?(items: NativeItem[], types: string[]): Promise<void>
  }
  Collections?: {
    get?(id:number): NativeCollection | undefined
    getByLibrary?(libraryID:number, recursive:boolean): NativeCollection[]
  }
  ItemTypes?: {getName(id:number): string | false}
  CreatorTypes?: {getName(id:number): string | false}
  Groups?: {getGroupIDFromLibraryID?(libraryID:number): number | false}
  Reader?: { _readers?: Reader[]; open?(id:number, location?:unknown): Promise<unknown> }
  Utilities?: {unescapeHTML?(value:string): string}
  getMainWindow?(): MainWindow | null
  getActiveZoteroPane?(): Pane
}

export function host(ctx: Context): Host { return ctx.zotero as Host }
export function ref({libraryID, key}: Ref): Ref { return {libraryID, key} }
export function parentID(item: NativeItem) { return item.parentID || item.parentItemID || undefined }
export function libraryIDs(ctx: Context, libraryID?: number): readonly number[] {
  if (libraryID !== undefined) { ctx.check(libraryID); return [libraryID] }
  return ctx.libraries
}
export function available(ctx: Context, value: NativeItem | undefined, libraryID?: number): value is NativeItem {
  if (!value || (libraryID !== undefined && value.libraryID !== libraryID) || !ctx.libraries.includes(value.libraryID)) return false
  if (value.deleted || value.isFeedItem || !(value.id > 0) || !/^[A-Z0-9]{8}$/.test(value.key)) return false
  // An attachment or annotation under a trashed paper may itself still have deleted=false.
  try { return !parentID(value) || !value.isInTrash?.() }
  catch { return false }
}
export async function lookup(ctx: Context, target: Ref): Promise<NativeItem> {
  ctx.check(target.libraryID)
  const items = host(ctx).Items
  const item = items?.getByLibraryAndKeyAsync ? await items.getByLibraryAndKeyAsync(target.libraryID, target.key)
    : await items?.getByLibraryAndKey?.(target.libraryID, target.key)
  ctx.check(target.libraryID)
  if (!available(ctx, item, target.libraryID) || item.key !== target.key) throw new McpError('ITEM_UNAVAILABLE')
  return item
}
export async function byID(ctx:Context, libraryID:number, id:number) {
  ctx.check(libraryID)
  const items = host(ctx).Items
  const item = items?.getAsync ? await items.getAsync(id) : await items?.get?.(id)
  ctx.check(libraryID)
  return available(ctx, item, libraryID) && item.id === id ? item : undefined
}
export async function load(ctx:Context, items: NativeItem[], types:string[]) {
  if (!items.length) return
  for (const libraryID of new Set(items.map(item=>item.libraryID))) ctx.check(libraryID)
  await host(ctx).Items?.loadDataTypes?.(items, types)
  ctx.check()
}
export const keySchema = refSchema.shape.key
export const libSchema = refSchema.shape.libraryID
export const pageSchema = z.number().int().min(1).max(1_000_000)
export const tokenSchema = z.string().regex(/^[a-f0-9]{32}$/)
export const sourceFields = {
  ref: refSchema.optional().describe('Item or PDF reference. Use itemKey only as shorthand.'),
  libraryID: libSchema.optional(),
  itemKey: keySchema.optional(),
  attachmentKey: keySchema.optional().describe('Select a specific version when there are multiple PDFs.'),
}
export type SourceInput = { ref?: Ref; libraryID?: number; itemKey?: string; attachmentKey?: string }
export function sourceRef(ctx: Context, input: SourceInput) {
  if (input.ref && (input.itemKey || input.libraryID)) throw new McpError('INVALID_ARGUMENTS', 'Use ref or libraryID + itemKey')
  if (input.ref) return input.ref
  if (!input.itemKey) throw new McpError('INVALID_ARGUMENTS', 'Provide ref')
  return {libraryID: input.libraryID ?? ctx.personal, key: input.itemKey}
}
export function link(ctx: Context, item: Ref, page?:number) {
  ctx.check(item.libraryID)
  let segment = 'library'
  if (item.libraryID !== ctx.personal) {
    let group
    try { group = Number(host(ctx).Groups?.getGroupIDFromLibraryID?.(item.libraryID)) }
    catch { return undefined }
    if (!group || !Number.isSafeInteger(group) || group < 1) return undefined
    segment = 'groups/' + group
  }
  return 'zotero://' + (page ? 'open-pdf' : 'select') + '/' + segment + '/items/' + item.key + (page ? '?page=' + page : '')
}
export function field(item:NativeItem, name:string):string {
  try {
    const value = item.getField?.(name, false, true)
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  } catch { return '' }
}
export async function attachments(ctx: Context, item:NativeItem) {
  ctx.check(item.libraryID)
  if (item.isAttachment?.() || item.isPDFAttachment?.()) return [item]
  if (!item.isRegularItem?.()) return []
  await load(ctx,[item],['childItems'])
  const values: NativeItem[] = []
  for (const id of item.getAttachments?.() ?? []) {
    const file = await byID(ctx, item.libraryID, id)
    if (file && parentID(file) === item.id && file.isAttachment?.()) values.push(file)
  }
  return values
}
export const normalize = (value:string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
export function pause() { return new Promise<void>(resolve => setTimeout(resolve,0)) }
export function errorCode(ctx:Context, error: unknown) {
  ctx.check()
  return error instanceof McpError ? error.code : 'SOURCE_UNAVAILABLE'
}
