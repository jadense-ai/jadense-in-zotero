import { managedFields, refKey, type ItemRef, type ItemSnapshot, type ManagedField } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'

type FieldID = string | number
type NativeCreator = { firstName?: string; lastName?: string; name?: string; fieldMode?: number; creatorType?: string; creatorTypeID?: number }
type NativeItem = {
  id: number
  key: string
  libraryID: number
  itemTypeID: number
  deleted?: boolean
  isFeedItem?: boolean
  isRegularItem(): boolean
  isEditable(): boolean
  hasChanged(): boolean
  getCreators?(): NativeCreator[]
  getField(field: FieldID): unknown
  setField(field: FieldID, value: string): unknown
  save(options: { skipSelect: boolean }): Promise<unknown>
  reload?(types: string[], unchanged: boolean): Promise<unknown>
}

type ItemPane = {
  getSelectedItems?(): unknown[]
  selectItem?(itemID: number): Promise<unknown>
}
export type ItemManagementWindow = Window & { ZoteroPane?: ItemPane; ZoteroPane_Local?: ItemPane }

type Host = ZoteroLike & {
  Items?: ZoteroLike['Items'] & {
    getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<unknown>
    loadDataTypes?(items: unknown[], types: string[]): Promise<unknown>
  }
  ItemTypes?: { getName(itemTypeID: number): string | false }
  ItemFields?: {
    getID(field: FieldID): number | false
    getFieldIDFromTypeAndBase?(itemTypeID: number, field: FieldID): number | false
    isValidForType(field: FieldID, itemTypeID: number): boolean
  }
  CreatorTypes?: { getName(creatorTypeID: number): string | false }
  DB?: { executeTransaction<T>(work: () => Promise<T>): Promise<T> }
}
type Library = { name?: string; libraryType?: string; editable?: boolean }
type FieldMap = Partial<Record<ManagedField | 'citationKey', FieldID>>
export type NativeSnapshot = { item: NativeItem; snapshot: ItemSnapshot; fields: FieldMap }
const positiveID = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const rawText = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''

function regularItem(item: unknown): item is NativeItem {
  const value = item as NativeItem | undefined
  return Boolean(value?.isRegularItem?.() && !value.deleted && !value.isFeedItem &&
    positiveID(value.libraryID) && positiveID(value.id) && typeof value.key === 'string' && value.key)
}

const paneFor = (win?: ItemManagementWindow | null): ItemPane | undefined => win?.ZoteroPane_Local ?? win?.ZoteroPane

/** Read the command's selection synchronously, before opening or awaiting any window. */
export function captureItemScope(win?: ItemManagementWindow | null, items?: readonly unknown[]): ItemRef[] {
  const selection = items ?? paneFor(win)?.getSelectedItems?.() ?? []
  const refs = new Map<string, ItemRef>()
  for (const item of selection) {
    if (!regularItem(item)) continue
    const ref = { libraryID: item.libraryID, itemKey: item.key, itemID: item.id }
    refs.set(refKey(ref), ref)
  }
  return [...refs.values()]
}

export class ItemManagementHost {
  private readonly host: Host
  constructor(host: ZoteroLike) {
    this.host = host
  }

  libraryName(libraryID: number): string {
    return this.library(libraryID)?.name ?? ''
  }

  private library(libraryID: number): Library | undefined {
    return this.host.Libraries?.get?.(libraryID) as Library | undefined
  }

  private async find(ref: ItemRef): Promise<NativeItem | undefined> {
    const items = this.host.Items
    let value: unknown
    if (items?.getByLibraryAndKeyAsync) value = await items.getByLibraryAndKeyAsync(ref.libraryID, ref.itemKey)
    else if (items?.getByLibraryAndKey) value = await items.getByLibraryAndKey(ref.libraryID, ref.itemKey)
    else if (ref.itemID) value = await items?.get?.(ref.itemID)
    if (regularItem(value) && value.libraryID === ref.libraryID && value.key === ref.itemKey &&
        this.library(ref.libraryID)?.libraryType !== 'feed') return value
  }

  private field(item: NativeItem, name: string, allowBase = false): FieldID | undefined {
    const fields = this.host.ItemFields
    const id = fields?.getID(name)
    if (!fields || !id) return
    if (fields.isValidForType(id, item.itemTypeID)) return id
    if (!allowBase) return
    const mapped = fields.getFieldIDFromTypeAndBase?.(item.itemTypeID, id)
    if (mapped && fields.isValidForType(mapped, item.itemTypeID)) return mapped
  }

  async read(ref: ItemRef): Promise<NativeSnapshot | undefined> {
    const item = await this.find(ref)
    if (!item) return
    // Native loadDataTypes only loads missing data and preserves edits already in the cache.
    await this.host.Items?.loadDataTypes?.([item], ['itemData', 'creators'])
    if (!regularItem(item) || item.libraryID !== ref.libraryID || item.key !== ref.itemKey) return
    const itemType = this.host.ItemTypes?.getName(item.itemTypeID)
    if (!itemType) return
    const library = this.library(item.libraryID)
    if (library?.libraryType === 'feed') return
    const fields: FieldMap = {}
    const values: ItemSnapshot['fields'] = {}
    for (const name of managedFields) {
      // Publication titles apply to the actual host field. For example,
      // proceedingsTitle must not be offered again as publicationTitle.
      const field = this.field(item, name, name === 'date')
      if (field === undefined) continue
      fields[name] = field
      values[name] = rawText(item.getField(field))
    }
    fields.citationKey = this.field(item, 'citationKey')
    const get = (name: string, allowBase = false) => {
      const field = this.field(item, name, allowBase)
      return field === undefined ? undefined : rawText(item.getField(field))
    }
    const author = item.getCreators?.().find(creator => creator.creatorType === 'author' ||
      (typeof creator.creatorTypeID === 'number' && this.host.CreatorTypes?.getName(creator.creatorTypeID) === 'author'))
    const snapshot: ItemSnapshot = {
      libraryID: item.libraryID, itemKey: item.key, itemID: item.id, itemType,
      editable: Boolean(library?.editable && item.isEditable?.() && this.host.DB?.executeTransaction &&
        typeof item.save === 'function' && typeof item.hasChanged === 'function'),
      supportedFields: managedFields.filter(field => fields[field] !== undefined), fields: values,
      title: get('title', true) ?? '', firstAuthor: author?.name || author?.lastName || '',
      firstAuthorName: author?.name || (author?.firstName && author.lastName ? author.lastName + author.firstName :
        author?.fieldMode === 1 ? author.lastName : undefined),
      year: fields.date === undefined ? '' : rawText(item.getField('year')), extra: get('extra') ?? '',
      citationKey: get('citationKey'),
    }
    return { item, snapshot, fields }
  }

  async snapshot(ref: ItemRef): Promise<ItemSnapshot | undefined> {
    return (await this.read(ref))?.snapshot
  }

  transaction<T>(work: () => Promise<T>): Promise<T> {
    if (!this.host.DB?.executeTransaction) throw new Error('item-management-transaction-unavailable')
    return this.host.DB.executeTransaction(work)
  }

  async openItem(ref: ItemRef, win?: ItemManagementWindow | null): Promise<void> {
    const item = await this.find(ref)
    const pane = paneFor(win)
    if (!item || !win || win.closed || !pane?.selectItem || await pane.selectItem(item.id) === false || win.closed) {
      throw new Error('item-management-item-unavailable')
    }
    win.focus()
  }
}
