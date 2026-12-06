import { describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from '../runtime'
import type { ItemManagementWindow } from './host'
import { captureCollectionScope, collectCollectionItems, resolveCollectionScope } from './scope'

const entry = (id: number, key: string, libraryID = 1) => ({ id, key, libraryID, isRegularItem: () => true })

function collection(id: number, key: string, libraryID = 1, parentID: number | false = false, deleted = false) {
  return {
    id, key, libraryID, parentID, deleted, name: key,
    getChildItems: vi.fn<() => unknown[]>(() => []),
    getChildCollections: vi.fn<() => unknown[]>(() => []),
  }
}

const row = (ref: unknown) => ({ ref, isCollection: () => true })

describe('collection checking scope', () => {
  it('captures only real collection rows and prefers the plural native context', () => {
    const own = collection(1, 'ROOT')
    const group = collection(2, 'ROOT', 2)
    const trash = collection(3, 'TRASH', 1, false, true)
    const search = { isCollection: () => false, ref: collection(4, 'SEARCH') }
    const legacy = vi.fn(() => { throw new Error('do not read deprecated getter') })
    const context = { collectionTreeRows: [row(own), search, row(group), row(trash), row(own), row({ id: 4 })], get collectionTreeRow() { return legacy() } }
    expect(captureCollectionScope(undefined, context)).toEqual([
      { libraryID: 1, collectionID: 1, collectionKey: 'ROOT', name: 'ROOT' },
      { libraryID: 2, collectionID: 2, collectionKey: 'ROOT', name: 'ROOT' },
    ])
    expect(legacy).not.toHaveBeenCalled()
    expect(captureCollectionScope(undefined, { collectionTreeRow: row(own) })).toHaveLength(1)

    const pane = { getCollectionTreeRows: () => [row(own)] }
    const win = { ZoteroPane_Local: pane } as unknown as ItemManagementWindow
    expect(captureCollectionScope(win)).toHaveLength(1)
    expect(captureCollectionScope(win, { collectionTreeRows: [] })).toEqual([])
  })

  it('deduplicates selected roots, follows explicit descendants, and fences cross-library or stale membership', async () => {
    const root = collection(1, 'ROOT'), child = collection(2, 'CHILD', 1, 1)
    const sibling = collection(3, 'SIBLING', 1, 1), group = collection(4, 'GROUP', 2)
    const stale = collection(5, 'MOVED', 1, 14)
    const shared = entry(10, 'SHARED')
    root.getChildItems.mockReturnValue([shared, { ...entry(13, 'TRASH'), deleted: true }, entry(99, 'CROSS', 2)])
    root.getChildCollections.mockReturnValue([child, group, sibling, stale])
    child.getChildItems.mockReturnValue([shared, entry(11, 'CHILD')])
    sibling.getChildItems.mockReturnValue([entry(12, 'SIBLING'), { ...entry(5, 'NOTE'), isRegularItem: () => false }])
    group.getChildItems.mockReturnValue([entry(20, 'SHARED', 2)])
    stale.getChildItems.mockReturnValue([entry(22, 'MOVED')])
    const collections = [root, child, sibling, group, stale]
    const native = { getByLibraryAndKeyAsync: vi.fn(async (libraryID: number, key: string) => collections.find(item => item.libraryID === libraryID && item.key === key)), loadDataTypes: vi.fn(async () => {}) }
    const zotero: ZoteroLike = { Collections: native }
    const scope = captureCollectionScope(undefined, { collectionTreeRows: [row(root), row(child), row(group)] })
    expect((await collectCollectionItems(zotero, scope)).map(ref => `${ref.libraryID}:${ref.itemKey}`)).toEqual(['1:SHARED', '1:CHILD', '2:SHARED'])
    expect(root.getChildCollections).not.toHaveBeenCalled()
    native.loadDataTypes.mockClear()
    expect((await collectCollectionItems(zotero, scope, { includeChildren: true })).map(ref => `${ref.libraryID}:${ref.itemKey}`))
      .toEqual(['1:SHARED', '1:CHILD', '1:SIBLING', '2:SHARED'])
    expect(stale.getChildItems).not.toHaveBeenCalled()
    expect(native.loadDataTypes).toHaveBeenCalledTimes(4)
    expect(native.loadDataTypes).toHaveBeenCalledWith([root], ['childItems', 'childCollections'])
  })

  it('resolves persistent selection by stable key and rejects deleted, replaced or feed scopes', async () => {
    const native = collection(2, 'SAVED', 4)
    const host = { Collections: { getByLibraryAndKeyAsync: async () => native } }
    const saved = { libraryID: 4, collectionKey: 'SAVED', name: '' }
    expect(await resolveCollectionScope(host as unknown as ZoteroLike, saved)).toEqual({ ...saved, collectionID: 2, name: 'SAVED' })
    expect(await resolveCollectionScope(host as unknown as ZoteroLike, { ...saved, collectionKey: 'OLD' })).toBeUndefined()
    expect(await resolveCollectionScope({ ...host, Libraries: { get: () => ({ libraryType: 'feed' }) } } as unknown as ZoteroLike, saved)).toBeUndefined()
    native.deleted = true
    expect(await collectCollectionItems(host as unknown as ZoteroLike, [saved])).toEqual([])
  })

  it('stops before reading membership when cancelled while native data was loading', async () => {
    const input = collection(1, 'ROOT')
    const abort = new AbortController()
    const host = { Collections: { getByLibraryAndKeyAsync: async () => input, loadDataTypes: async () => abort.abort() } }
    const scope = captureCollectionScope(undefined, { collectionTreeRow: row(input) })
    await expect(collectCollectionItems(host as unknown as ZoteroLike, scope, { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(input.getChildItems).not.toHaveBeenCalled()
  })
})
