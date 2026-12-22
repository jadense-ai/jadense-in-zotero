import { requestHash } from '@/chat/request-hash'
import { ItemManagementHost } from '@/zotero/item-management/host'
import { refSchema, type Context, type Ref } from '../types'
import { requireWrite, stable, type Fields } from './schema'

interface Native {
  id: number
  key: string
  libraryID: number
  deleted: boolean
  parentKey: string | false
  parentID: number | false | null
  loadPrimaryData(): Promise<void>
  hasChanged(): boolean
  isEditable(): boolean
  save(options: {skipSelect: true}): Promise<unknown>
  reload(types?: string[], force?: boolean): Promise<void>
  toJSON(options?: {skipStorageProperties: boolean}): Record<string, unknown>
}

export type Tag = {tag: string; type?: number}
export interface Item extends Native {
  itemTypeID: number
  isRegularItem(): boolean
  isPDFAttachment(): boolean
  isStoredFileAttachment(): boolean
  isNote(): boolean
  isAnnotation(): boolean
  isAttachment(): boolean
  isInTrash(): boolean
  isFeedItem?: boolean
  getField(name: string | number, unformatted?: boolean, base?: boolean): string | number
  setField(name: string | number, value: string): void
  setCreators(creators: NonNullable<Fields['creators']>, options: {strict: true}): void
  getCreatorsJSON(): NonNullable<Fields['creators']>
  getTags(): Tag[]
  setTags(tags: Tag[]): void
  getCollections(includeTrashed?: boolean): number[]
  setCollections(ids: number[]): void
  getAttachments(): number[]
  getNotes(): number[]
  getAnnotations(): Item[]
  getFilePathAsync(): Promise<string | false>
  getNote(): string
  setNote(content: string): void
  attachmentLinkMode: number
  attachmentContentType: string
  attachmentPath: string
  annotationType: string
  annotationAuthorName: string
  annotationText: string
  annotationPosition: string
  annotationPageLabel: string
  annotationComment: string
  annotationIsExternal: boolean
  annotationSortIndex: string
  annotationColor: string
  createdByUserID?: number
}

export interface Collection extends Native {
  name: string
  getChildCollections(): Collection[]
  getChildItems(): Item[]
}

interface Objects<T extends Native> {
  getByLibraryAndKeyAsync(library: number, key: string): Promise<T | false>
  get(id: number): T | false
  loadDataTypes(items: T[], types?: string[]): Promise<void>
}
type Host = {
  DB: {valueQueryAsync(query:string,args:(number|string)[]):Promise<unknown>}
  Item: new (type: string) => Item
  Collection: new () => Collection
  Items: Objects<Item> & { getAll(library: number, onlyTopLevel: boolean, includeDeleted: boolean): Promise<Item[]> }
  Collections: Objects<Collection> & { getByLibrary(library: number, recursive: boolean): Collection[] }
  ItemFields: {
    getID(name: string): number | false
    isValidForType(id: number, type: number): boolean
    getFieldIDFromTypeAndBase(type: number, id: number): number | false
  }
  ItemTypes: { getName(type: number): string }
  BetterBibTeX?: {KeyManager?:{propose?(item:Item):string}}
  Utilities?: {Internal?: {hyphenateISBN(value:string):string|false}}
  DataObjectUtilities: { generateKey(): string }
  Libraries: {
    get(library: number): { editable: boolean; filesEditable: boolean; libraryType: string; hasTrash?:boolean }
    hasTrash?(library: number): boolean
  }
  Users?: {getCurrentUserID(): number | null}
  Notes?: { _editorInstances?: Array<{ itemID?: number; _item?: {id: number} }> }
  Attachments: {
    LINK_MODE_IMPORTED_FILE: number
    getStorageDirectoryByLibraryAndKey(library: number, key: string): {path: string}
  }
  File: { pathToFile(path: string): {isSymlink(): boolean} }
}

export function native(ctx: Context) {
  return ctx.zotero as unknown as Host
}

export function canWrite(ctx: Context, libraryID: number, file = false) {
  ctx.check(libraryID)
  const library = native(ctx).Libraries.get(libraryID)
  requireWrite(library?.editable && ['user', 'group'].includes(library.libraryType) && (!file || library.filesEditable), 'READ_ONLY')
}

export function hasTrash(ctx: Context, libraryID: number) {
  ctx.check(libraryID)
  const libraries=native(ctx).Libraries
  const library=libraries.get(libraryID)
  return library && (library.hasTrash ?? libraries.hasTrash?.(libraryID)) === true
}

export function clean(ctx: Context, value: Native, file = false) {
  canWrite(ctx, value.libraryID, file)
  requireWrite(!value.deleted && value.id && value.isEditable(), 'READ_ONLY')
  requireWrite(!value.hasChanged(), 'UNSAVED_EDITS')
  const item = value as Item
  if (item.isNote?.()) {
    const editors = native(ctx).Notes?._editorInstances
    requireWrite(!editors?.some(e => (e.itemID ?? e._item?.id) === value.id), 'OPEN_NOTE_EDITOR')
  }
  if (item.isAnnotation?.() && native(ctx).Libraries.get(value.libraryID).libraryType === 'group') {
    const owner = native(ctx).Users?.getCurrentUserID()
    requireWrite(owner && (!item.createdByUserID || item.createdByUserID === owner), 'ANNOTATION_OWNER')
  }
}

export function allocate(ctx: Context, libraryID: number): Ref {
  canWrite(ctx, libraryID)
  const parsed = refSchema.safeParse({ libraryID, key: native(ctx).DataObjectUtilities.generateKey() })
  requireWrite(parsed.success && hasTrash(ctx,libraryID), 'NATIVE_CREATION_UNAVAILABLE')
  return parsed.data
}

/** Zotero enters "identified" mode after assigning a key. Load before populating fields. */
export async function fresh<T extends Native>(ctx: Context, ref: Ref, value: T) {
  canWrite(ctx, ref.libraryID)
  value.libraryID = ref.libraryID
  value.key = ref.key
  await value.loadPrimaryData()
  ctx.check(ref.libraryID)
  requireWrite(!value.id && value.key === ref.key, 'KEY_CONFLICT')
  return value
}

export async function lookup(ctx: Context, ref: Ref, collection: boolean) {
  ctx.check(ref.libraryID)
  const objects = collection ? native(ctx).Collections : native(ctx).Items
  const value = await objects.getByLibraryAndKeyAsync(ref.libraryID, ref.key)
  ctx.check(ref.libraryID)
  if (!value) return
  requireWrite(value.libraryID === ref.libraryID && value.key === ref.key, 'MISSING_OBJECT')
  return value
}

export async function readItem(ctx: Context, ref: Ref, file = false) {
  const item = await lookup(ctx, ref, false) as Item | undefined
  requireWrite(item && !item.isFeedItem && !item.isInTrash(), 'MISSING_OBJECT')
  const data = ['tags', 'itemData', 'collections', 'relations', 'childItems']
  if (item.isRegularItem()) data.unshift('creators')
  if (item.isNote() || item.isAttachment()) data.push('note')
  if (item.isAnnotation()) data.push('annotation', 'annotationDeferred')
  await native(ctx).Items.loadDataTypes([item], data)
  clean(ctx, item, file)
  return item
}

export async function readCollection(ctx: Context, ref: Ref) {
  const value = await lookup(ctx, ref, true) as Collection | undefined
  requireWrite(value && !value.deleted, 'MISSING_COLLECTION')
  await native(ctx).Collections.loadDataTypes([value], ['childItems', 'childCollections', 'relations'])
  clean(ctx, value)
  return value
}

export function collectionByID(ctx: Context, libraryID: number, id: number) {
  ctx.check(libraryID)
  const value = native(ctx).Collections.get(id)
  requireWrite(value && value.libraryID === libraryID, 'MISSING_COLLECTION')
  return value
}

export async function signature(ctx: Context, value: Native, automaticKey?:string) {
  const raw = { ...value.toJSON({ skipStorageProperties: true }) }
  if (automaticKey) raw.citationKey = automaticKey
  // Sync timestamps and reading a PDF are not edits to the created object.
  for (const prop of ['version', 'dateModified', 'lastRead']) delete raw[prop]
  const digest = await requestHash(stable(raw))
  ctx.check(value.libraryID)
  return digest
}

export function save(ctx: Context, item: Native) {
  ctx.check(item.libraryID)
  return item.save({ skipSelect: true })
}

/** Separate native and journal transactions. Never reload an object that the MCP did not touch. */
export async function transaction(ctx: Context, work: (touch: (item: Native, types?:string[]) => void) => Promise<void>) {
  const touched = new Map<Native,string[] | undefined>()
  try {
    await new ItemManagementHost(ctx.zotero).transaction(async () => {
      ctx.check()
      await work((item,types) => { if (!touched.has(item) || !types) touched.set(item,types) })
      ctx.check()
    })
  } catch (error) {
    await Promise.allSettled([...touched].filter(([item])=>item.id).map(([item,types])=>item.reload(types,true)))
    throw error
  }
}
