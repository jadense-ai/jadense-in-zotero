import { refKey, type ItemRef } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import { captureItemScope, type ItemManagementWindow } from './host'

export type CollectionScopeRef = {
  libraryID: number
  collectionKey: string
  collectionID?: number
  name: string
}

export type CollectionMenuContext = {
  collectionTreeRows?: readonly unknown[]
  collectionTreeRow?: unknown
}

type CollectionPane = {
  getCollectionTreeRows?(): unknown[]
  getCollectionTreeRow?(): unknown
}
type CollectionWindow = Window & { ZoteroPane_Local?: CollectionPane; ZoteroPane?: CollectionPane }
type NativeCollection = {
  id: number
  key: string
  libraryID: number
  name?: string
  deleted?: boolean
  parentID?: number | false
  getChildItems(asIDs: false, includeDeleted: false): unknown[]
  getChildCollections(asIDs: false, includeDeleted: false): unknown[]
}
type CollectionAPI = NonNullable<ZoteroLike['Collections']> & {
  getByLibraryAndKeyAsync?(libraryID: number, key: string): Promise<unknown>
  loadDataTypes?(collections: unknown[], types: string[]): Promise<void>
}

const positiveID = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const collectionKey = ({ libraryID, collectionKey }: CollectionScopeRef) => `${libraryID}:${collectionKey}`

function asCollection(value: unknown): NativeCollection | undefined {
  const collection = value as NativeCollection | null | undefined
  if (collection && !collection.deleted && positiveID(collection.id) && positiveID(collection.libraryID)
    && typeof collection.key === 'string' && collection.key && typeof collection.getChildItems === 'function'
    && typeof collection.getChildCollections === 'function') return collection
}

function identity(collection: NativeCollection): CollectionScopeRef {
  return { libraryID: collection.libraryID, collectionKey: collection.key, collectionID: collection.id, name: collection.name ?? '' }
}

function selectionRows(win?: ItemManagementWindow | null, context?: CollectionMenuContext): readonly unknown[] {
  // In Zotero 10 reading the legacy context getter can throw for a multiple selection.
  if (Array.isArray(context?.collectionTreeRows)) return context.collectionTreeRows
  try {
    const row = context?.collectionTreeRow
    if (row !== undefined) return row ? [row] : []
  } catch {
    return []
  }
  const window = win as CollectionWindow | null | undefined
  const pane = window?.ZoteroPane_Local ?? window?.ZoteroPane
  try {
    if (pane?.getCollectionTreeRows) return pane.getCollectionTreeRows()
    const row = pane?.getCollectionTreeRow?.()
    return row ? [row] : []
  } catch {
    return []
  }
}

/** Capture actual collection identities from the invoking pane before any await or window switch. */
export function captureCollectionScope(win?: ItemManagementWindow | null, context?: CollectionMenuContext): CollectionScopeRef[] {
  const selected = new Map<string, CollectionScopeRef>()
  for (const raw of selectionRows(win, context)) {
    const row = raw as { isCollection?: () => boolean; ref?: unknown } | undefined
    if (!row?.isCollection?.()) continue
    const native = asCollection(row.ref)
    if (!native) continue
    const ref = identity(native)
    selected.set(collectionKey(ref), ref)
  }
  return [...selected.values()]
}

async function readCollection(zotero: ZoteroLike, ref: CollectionScopeRef): Promise<NativeCollection | undefined> {
  const collections = zotero.Collections as CollectionAPI | undefined
  const library = zotero.Libraries?.get?.(ref.libraryID) as { libraryType?: string } | undefined
  if (library?.libraryType === 'feed') return
  let value: unknown
  if (collections?.getByLibraryAndKeyAsync) value = await collections.getByLibraryAndKeyAsync(ref.libraryID, ref.collectionKey)
  else if (collections?.getByLibraryAndKey) value = await collections.getByLibraryAndKey(ref.libraryID, ref.collectionKey)
  else if (collections?.get && ref.collectionID) value = await collections.get(ref.collectionID)
  else throw new Error('item-management-collections-unavailable')
  const collection = asCollection(value)
  if (collection?.libraryID === ref.libraryID && collection.key === ref.collectionKey) return collection
}

export async function resolveCollectionScope(zotero: ZoteroLike, ref: CollectionScopeRef): Promise<CollectionScopeRef | undefined> {
  const collection = await readCollection(zotero, ref)
  return collection ? identity(collection) : undefined
}

/** Traverse only selected roots, with explicit opt-in for their real children. */
export async function collectCollectionItems(
  zotero: ZoteroLike,
  refs: readonly CollectionScopeRef[],
  { includeChildren = false, signal }: { includeChildren?: boolean; signal?: AbortSignal } = {},
): Promise<ItemRef[]> {
  const rootsByLibrary = new Map<number, CollectionScopeRef[]>()
  for (const ref of refs) {
    const roots = rootsByLibrary.get(ref.libraryID) ?? []
    roots.push(ref)
    rootsByLibrary.set(ref.libraryID, roots)
  }
  const result = new Map<string, ItemRef>()
  const collections = zotero.Collections as CollectionAPI | undefined
  const requiredData = includeChildren ? ['childItems', 'childCollections'] : ['childItems']
  for (const [libraryID, roots] of rootsByLibrary) {
    const pending: NativeCollection[] = []
    const visited = new Set<string>()
    for (const ref of roots) {
      signal?.throwIfAborted()
      const root = await readCollection(zotero, ref)
      if (root) pending.push(root)
    }
    for (const collection of pending) {
      signal?.throwIfAborted()
      if (collection.deleted || visited.has(collection.key)) continue
      visited.add(collection.key)
      await collections?.loadDataTypes?.([collection], requiredData)
      signal?.throwIfAborted()
      if (collection.deleted) continue
      const items = collection.getChildItems(false, false)
      for (const ref of captureItemScope(undefined, items)) {
        if (ref.libraryID === libraryID) result.set(refKey(ref), ref)
      }
      if (!includeChildren) continue
      for (const raw of collection.getChildCollections(false, false)) {
        const child = asCollection(raw)
        if (child?.libraryID === libraryID && child.parentID === collection.id && !visited.has(child.key)) pending.push(child)
      }
    }
  }
  return [...result.values()]
}
