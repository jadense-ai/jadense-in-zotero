import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ItemSnapshot } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import { CitationKeyAccess } from './citation-keys'
import { startItemImportHints } from './import-hints'
import { ITEM_IMPORT_HINTS_PREF, readItemRules, saveItemRules } from './settings'

const snapshot: ItemSnapshot = {
  libraryID: 1, itemKey: 'SAMPLE01', itemType: 'journalArticle', editable: true,
  title: '', firstAuthor: '', year: '', extra: '', supportedFields: ['DOI'], fields: {}, citationKey: '',
}

describe('item management follow-up Zotero services', () => {
  afterEach(() => vi.useRealTimers())

  it('debounces only new local items after explicit opt-in and never scans modify, sync or attachment notifications', async () => {
    vi.useFakeTimers()
    const values = new Map<string, unknown>()
    const prefs = { get: (name: string) => values.get(name), set: (name: string, value: unknown) => values.set(name, value), clear: vi.fn() }
    let observer!: { notify: (name: string, type: string, ids: number[], data?: unknown) => void }
    const shown = vi.fn(), detach = vi.fn()
    const source = {
      Prefs: prefs,
      getMainWindow: () => ({ closed: false }),
      Notifier: { registerObserver: (value: typeof observer) => { observer = value; return 'observer' }, unregisterObserver: detach },
      Items: { get: (id: number) => ({ libraryID: 1, id, key: `SAMPLE0${id}`, isRegularItem: () => id !== 4 }) },
      ProgressWindow: class {
        show = shown
        close() {}
        changeHeadline() {}
        addDescription() {}
        startCloseTimer() {}
      },
    } as unknown as ZoteroLike
    const read = vi.fn(async () => snapshot)
    const dispose = startItemImportHints(source, { snapshot: read })
    observer.notify('add', 'item', [1])
    await vi.runAllTimersAsync()
    expect(read).not.toHaveBeenCalled()
    values.set(ITEM_IMPORT_HINTS_PREF, true)
    observer.notify('modify', 'item', [1])
    observer.notify('add', 'item', [1], { fromSync: true })
    observer.notify('add', 'item', [2, 2, 4])
    observer.notify('add', 'item', [3])
    await vi.runAllTimersAsync()
    expect(read).toHaveBeenCalledTimes(2)
    expect(shown).toHaveBeenCalledTimes(1)
    observer.notify('add', 'item', [5])
    dispose()
    await vi.runAllTimersAsync()
    expect(read).toHaveBeenCalledTimes(2)
    expect(detach).toHaveBeenCalledWith('observer')
    expect(readItemRules(source)).toEqual({})
    saveItemRules(source, { journalArticle: { required: [], doi: false, language: false } })
    expect(readItemRules(source).journalArticle).toEqual({ required: [], doi: false, language: false })
  })

  it('leaves citation-key writing to Better BibTeX and queries the final same-library key on commit', async () => {
    const addon = { isActive: true, userDisabled: false }
    const host = {
      ItemFields: { getID: () => 100 },
      DB: { columnQueryAsync: vi.fn(async () => ['REFndsample01']), valueQueryAsync: vi.fn(async () => 1) },
    }
    const access = new CitationKeyAccess(host as unknown as ZoteroLike, () => ({ getAddonByID: async () => addon }))
    expect(await access.preview([snapshot])).toEqual({ status: 'better-bibtex', proposals: [] })
    expect(await access.validate(snapshot, '')).toBe('citation-key-owner')
    expect(host.DB.columnQueryAsync).not.toHaveBeenCalled()
    addon.isActive = false
    addon.userDisabled = true
    expect((await access.preview([snapshot])).proposals[0].key).toBe('refndsample01-2')
    expect(await access.validate(snapshot, 'RefNdSample01')).toBe('citation-key-used')
    expect(host.DB.valueQueryAsync).toHaveBeenCalledWith(expect.stringMatching(/i\.libraryID=\?.*LOWER\(v\.value\)/s), [1, 100, 'refndsample01'])
  })
})
