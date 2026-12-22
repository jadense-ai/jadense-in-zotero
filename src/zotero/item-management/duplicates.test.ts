import { describe, expect, it, vi } from 'vitest'
import type { ItemSnapshot } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import type { ItemManagementWindow } from './host'
import { findLibraryDuplicates, isbnKeys, openNativeDuplicates } from './duplicates'

const snapshot = (itemKey: string, libraryID = 1): ItemSnapshot => ({
  itemKey, libraryID, itemType: 'journalArticle', editable: false, supportedFields: [], fields: {},
  title: 'Recorded before lookup', firstAuthor: '', year: '', extra: '',
})

function native(index: number, key: string, fields: Record<string, string>, { libraryID = 1, author = '张', itemTypeID = 1 } = {}) {
  return {
    id: index, key, libraryID, itemTypeID, isRegularItem: () => true, getField: (field: string) => fields[field] ?? '',
    getCreators: () => [{ name: 'Report editor', creatorTypeID: 2 }, ...(author ? [{ lastName: author, creatorTypeID: 1 }] : [])],
  }
}

describe('same-library duplicate evidence', () => {
  it('normalizes validated ISBN-10 and ISBN-13 without picking invalid digits or first identifier only', () => {
    expect(isbnKeys('ISBN 0-306-40615-2 (paperback); 978‑0‑13‑110362‑7; 9780306406158')).toEqual(['9780306406157', '9780131103627'])
    expect(isbnKeys('ISBN 0 8044 2957 x')).toEqual(['9780804429573'])
    expect(isbnKeys('97803064061570')).toEqual([])
  })

  it('distinguishes strong identifiers, versions, editions and weak bibliography without crossing libraries', async () => {
    const original = native(1, 'ORIGINAL', { title: '研究 Article 2', year: '2024', ISBN: '0-306-40615-2', DOI: 'https://doi.org/10.1234/RECORD', edition: '1' })
    const same = native(2, 'DOI', { title: '研究 Article 2', DOI: '10.1234/record', year: '2024' })
    const book = native(3, 'ISBN', { title: '研究 Article 2', ISBN: '9780306406157', year: '2024', edition: '2' }, { itemTypeID: 3 })
    const preprint = native(4, 'PREPRINT', { title: '研究 Article 2', DOI: '10.1234/preprint', year: '2023' }, { itemTypeID: 2 })
    const weak = native(5, 'WEAK', { title: '研究 Article 2', year: '2024' }, { author: '' })
    const different = native(6, 'OTHER', { title: '研究 Article 1', year: '2024' })
    const ambiguous = native(7, 'DIFFERENT_AUTHOR', { title: '研究 Article 2', year: '2024' }, { author: '邓' })
    const inTrash = { ...native(8, 'TRASH', { DOI: '10.1234/record' }), deleted: true }
    const notRegular = { ...native(9, 'PDF', { DOI: '10.1234/record' }), isRegularItem: () => false }
    const group = native(10, 'GROUP', { DOI: '10.1234/record' }, { libraryID: 2 })
    const rows = [original, same, book, preprint, weak, different, ambiguous, inTrash, notRegular, group]
    const getAll = vi.fn(async () => rows)
    const loadDataTypes = vi.fn(async () => {})
    const host = { Items: { getAll, loadDataTypes }, ItemTypes: { getName: (id: number) => ['', 'journalArticle', 'preprint', 'book'][id] }, CreatorTypes: { getName: (id: number) => id === 1 ? 'author' : 'editor' } }
    const result = await findLibraryDuplicates(host as unknown as ZoteroLike, [snapshot('ORIGINAL'), snapshot('DOI'), snapshot('GROUP', 2)])
    expect(getAll.mock.calls).toEqual([[1, true, false], [2, true, false]])
    expect(loadDataTypes).toHaveBeenNthCalledWith(1, [original, same, book, preprint, weak, different, ambiguous], ['itemData', 'creators'])
    expect(result.get('1:ORIGINAL')?.map(match => [match.ref.itemKey, match.evidence, match.cautions])).toEqual([
      ['DOI', ['doi', 'bibliographic'], []],
      ['ISBN', ['isbn', 'bibliographic'], ['different-type', 'different-edition']],
      ['WEAK', ['title-year'], ['weak-evidence']],
      ['PREPRINT', ['title-author'], ['preprint-version', 'conflicting-identifiers', 'weak-evidence']],
    ])
    expect(result.get('2:GROUP')).toBeUndefined()
  })

  it('opens duplicates in the requested library tab even if focus changes while it loads', async () => {
    const toggleVirtualCollection = vi.fn()
    const tabs = { selectedID: 'reader', selectLibraryTab() { this.selectedID = 'library-2' } }
    const pane = {
      setVirtual: vi.fn(),
      waitForLibraryView: vi.fn(async () => {
        tabs.selectedID = 'library-3'
        return { collectionsView: { toggleVirtualCollection } }
      }),
    }
    await openNativeDuplicates({ ZoteroPane: pane, Zotero_Tabs: tabs, focus: vi.fn() } as unknown as ItemManagementWindow, 4)
    expect(pane.waitForLibraryView).toHaveBeenCalledWith('library-2')
    expect(toggleVirtualCollection).toHaveBeenCalledWith(4, 'duplicates', true, true)
    expect(pane.setVirtual).not.toHaveBeenCalled()
  })

  it('fences late item loading on cancel and opens the duplicates view in the supplied window', async () => {
    const abort = new AbortController()
    const getField = vi.fn(() => '')
    const host = { Items: { getAll: async () => [{ ...native(1, 'ORIGINAL', {}), getField }], loadDataTypes: async () => abort.abort() } }
    await expect(findLibraryDuplicates(host as unknown as ZoteroLike, [snapshot('ORIGINAL')], abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(getField).not.toHaveBeenCalled()
    const win = { ZoteroPane_Local: { setVirtual: vi.fn(async () => {}) }, Zotero_Tabs: { select: vi.fn() }, focus: vi.fn() }
    await openNativeDuplicates(win as unknown as ItemManagementWindow, 9)
    expect(win.Zotero_Tabs.select).toHaveBeenCalledWith('zotero-pane')
    expect(win.ZoteroPane_Local.setVirtual).toHaveBeenCalledWith(9, 'duplicates', true, true)
    expect(win.focus).toHaveBeenCalledOnce()
  })
})
