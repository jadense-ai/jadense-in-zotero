import { describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from './runtime'
import { addLineageItemsToCollection, associateLineageItems, exportLineageGraph, importLineageWork, saveLineageExport, workToLineagePaper } from './lineage-actions'

const paper = { id: 'openalex:W12', title: 'Synthetic paper', authors: ['Author'], doi: 'https://doi.org/10.1234/Example', year: 2024, pdfUrl: 'http://127.0.0.1/unsafe.pdf' }

function fixture() {
  class Item {
    id = 0
    key = ''
    libraryID = 1
    fields: Record<string, string> = {}
    collections: number[] = []
    related = new Set<number>()
    isEditable() { return this.libraryID === 1 }
    isRegularItem() { return true }
    getField(name: string) { return this.fields[name] ?? '' }
    setField(name: string, value: string) { this.fields[name] = value }
    setCreators() {}
    getCollections() { return this.collections }
    setCollections(ids: number[]) { this.collections = ids }
    addToCollection(id: number) { this.collections.push(id) }
    getAttachments() { return [] }
    addRelatedItem(item: Item) { if (this.related.has(item.id)) return false; this.related.add(item.id); return true }
    save = vi.fn(async () => undefined)
    saveTx = vi.fn(async () => { if (failSave) throw new Error('Synthetic disk interruption'); this.id = items.size + 1; this.key = String(this.id); items.set(this.id, this) })
  }
  let failSave = false
  const writes = new Map<string, unknown>(), items = new Map<number, Item>(), transaction = vi.fn((f: () => unknown) => f())
  const host = {
    Libraries: { userLibraryID: 1, get: (id: number) => ({ editable: id === 1 }) }, Items: { get: (id: number) => items.get(id) },
    Collections: { get: (id: number) => ({ libraryID: id === 8 ? 2 : 1 }) }, Item,
    Search: class { libraryID = 1; addCondition() {} async search() { return [...items.keys()] } },
    Prefs: { get: (k: string) => writes.get(k), set: (k: string, v: unknown) => writes.set(k, v), clear: (k: string) => writes.delete(k) },
    DB: { executeTransaction: transaction },
  } as unknown as ZoteroLike
  return { host, Item, items, writes, transaction, fail: () => { failSave = true } }
}

describe('citation lineage import and library operations', () => {
  it('maps stable DOI and OpenAlex identities without private or unsafe PDF links', () => {
    expect(workToLineagePaper(paper)).toMatchObject({
      doi: '10.1234/example', published: '2024', itemType: 'journalArticle', pdf: '', fullTexts: [],
      origins: [{ source: 'openalex', id: 'W12' }, { source: 'crossref', id: '10.1234/example' }],
    })
    expect(() => workToLineagePaper({ id: 'unknown', title: 'No ID' })).toThrow()
  })
  it('reuses an existing item and adds collection membership without replacing metadata', async () => {
    const f = fixture()
    const [a, b] = await Promise.all([
      importLineageWork(f.host, paper, { collectionID: 7 }),
      importLineageWork(f.host, paper, { collectionID: 7 }),
    ])
    expect(a.itemID).toBe(b.itemID)
    expect(f.items.size).toBe(1)
    expect(f.items.get(a.itemID!)?.getCollections()).toEqual([7])
    expect([...f.writes.values()]).toEqual(['[]'])
    await expect(importLineageWork(f.host, paper, { collectionID: 8 })).rejects.toThrow()
  })
  it('retains the pending receipt after an unconfirmed write and will not try to insert again', async () => {
    const f = fixture(); f.fail()
    await expect(importLineageWork(f.host, paper)).rejects.toThrow('Synthetic disk interruption')
    expect(String([...f.writes.values()][0])).toContain('10.1234/example')
    await expect(importLineageWork(f.host, paper)).rejects.toThrow(/unconfirmed|未确认/i)
    expect(f.items.size).toBe(0)
  })
  it('only relates and moves same-library editable items; related links are idempotent', async () => {
    const f = fixture()
    const a = new f.Item(), b = new f.Item(), c = new f.Item()
    await a.saveTx(); await b.saveTx(); c.libraryID = 2; await c.saveTx()
    expect(await associateLineageItems(f.host, [a.id, b.id])).toBe(2)
    expect(await associateLineageItems(f.host, [a.id, b.id])).toBe(0)
    expect([...a.related]).toEqual([b.id]); expect([...b.related]).toEqual([a.id])
    await expect(associateLineageItems(f.host, [a.id, c.id])).rejects.toThrow()
    await expect(addLineageItemsToCollection(f.host, [a.id], 8)).rejects.toThrow()
    expect(await addLineageItemsToCollection(f.host, [a.id, b.id], 7)).toBe(2)
    expect(await addLineageItemsToCollection(f.host, [a.id, b.id], 7)).toBe(0)
  })
})

describe('citation lineage export', () => {
  const graph = { nodes: [{id:'x', title:'=HYPERLINK("<x>")', authors: ['Test'], abstract:'private-not-exported', itemID:123}, {id:'y',title:'Second'}],
    edges: [{source:'x',target:'y',kind:'cites'}, {source:'x',target:'not-present',kind:'cocitation'}] }
  it('protects spreadsheet cells and escapes XML and SVG', () => {
    expect(exportLineageGraph(graph, 'csv')).toContain('"\'=HYPERLINK(""<x>"")"')
    for (const format of ['graphml','svg'] as const) {
      const output = exportLineageGraph(graph, format)
      expect(output).toContain('&lt;x&gt;')
      expect(output).not.toContain('not-present')
      expect(output).not.toContain('<x>')
    }
    expect(exportLineageGraph(graph, 'json')).not.toMatch(/private-not-exported|itemID/)
  })
  it('leaves disk untouched when the user cancels the file picker', async () => {
    class Picker { returnCancel = 1; init() {}; appendFilter() {}; async show() { return 1 } }
    const write = vi.fn(), writeUTF8 = vi.fn()
    const platform = { ChromeUtils: { importESModule: () => ({ FilePicker: Picker }) }, IOUtils: { write, writeUTF8 } }
    expect(await saveLineageExport({} as Window, graph, 'json', {}, platform as unknown as Parameters<typeof saveLineageExport>[4])).toBe(false)
    expect(write).not.toHaveBeenCalled(); expect(writeUTF8).not.toHaveBeenCalled()
  })
})
