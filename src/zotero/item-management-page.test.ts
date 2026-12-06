// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FieldChange, ItemPlan, MatchedCandidate } from '@/item-management/model'
import { mountItemManagement } from './item-management-page'
import type { ItemManagementController, ItemManagementState } from './item-management/controller'

const itemRef = { libraryID: 1, itemKey: 'DEMO0001' }
const change = (id: string, after: string): FieldChange => ({ id, field: 'DOI', before: '10.1234/current', after, ruleOrSource: 'crossref', selected: false })
const item: ItemPlan = {
  snapshot: { ...itemRef, title: 'Synthetic selected paper', firstAuthor: 'Example', year: '2025', extra: '', itemType: 'journalArticle', editable: true,
    fields: { DOI: '10.1234/current' }, supportedFields: ['DOI'] },
  findings: [{ id: 'proposal-conflict', field: 'DOI', kind: 'conflict' }],
  candidates: [],
  changes: [change('one', '10.1234/alternative-one'), change('two', '10.1234/alternative-two')],
}
const choose = <T extends HTMLElement = HTMLButtonElement>(suffix: string) => document.getElementById(`item-management-${suffix}`) as T
const checkbox = (id: string) => document.querySelector<HTMLInputElement>(`input[data-change-id="${id}"]`)!
let dispose: (() => void) | undefined

function fixture(currentItem = item) {
  const source = readFileSync('content/item-management.xhtml', 'utf8')
  const xhtml = new DOMParser().parseFromString(source, 'application/xhtml+xml')
  document.body.replaceChildren(...Array.from(xhtml.querySelector('body')!.childNodes, child => document.importNode(child, true)))
  let state: ItemManagementState = { phase: 'ready', plan: { version: 3, items: [currentItem] }, libraries: [{ id: 1, name: 'Fixture library' }],
    scopeCount: 1, batches: [], storageAvailable: true }
  let listener: () => void
  const methods = {
    getState: () => state,
    subscribe: (callback: () => void) => { listener = callback; return vi.fn() },
    describeLookup: vi.fn(({ useTranslator }: { useTranslator?: boolean } = {}) => [{ ref: itemRef, kind: 'doi', doi: '10.1234/current',
      providers: useTranslator ? ['doi', 'crossref', 'zotero'] : ['doi', 'crossref'] }]),
    lookup: vi.fn(async () => undefined), apply: vi.fn(async () => undefined), undo: vi.fn(async () => undefined),
    chooseCandidate: vi.fn(), refresh: vi.fn(), repreview: vi.fn(), openItem: vi.fn(), cancel: vi.fn(),
  }
  dispose = mountItemManagement(document, {}, methods as unknown as ItemManagementController)
  return { methods, publish: (next: Partial<ItemManagementState>) => { state = { ...state, ...next }; listener() } }
}

afterEach(() => { dispose?.(); document.body.replaceChildren() })

describe('item management preview', () => {
  it('confirms the current plan version and just the chosen alternative for a field', () => {
    const { methods } = fixture()
    expect(choose('apply').disabled).toBe(true)
    checkbox('one').click()
    checkbox('two').click()
    expect(checkbox('one').checked).toBe(false)
    expect(checkbox('two').checked).toBe(true)
    choose('apply').click()
    expect(methods.apply).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(choose('confirm-heading'))
    expect(choose('confirm').textContent).toContain('10.1234/current')
    expect(choose('confirm').textContent).toContain('10.1234/alternative-two')
    expect(choose('confirm').textContent).not.toContain('10.1234/alternative-one')
    choose('confirm-apply').click()
    expect(methods.apply).toHaveBeenCalledTimes(1)
    expect(methods.apply).toHaveBeenCalledWith(3, ['two'])
  })

  it('shows the exact query before making a request and returns focus after Escape', () => {
    const { methods } = fixture()
    const start = choose('lookup')
    start.focus()
    start.click()
    expect(choose('confirm').textContent).toContain('Crossref · 10.1234/current')
    expect(methods.lookup).not.toHaveBeenCalled()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(choose('confirm').hidden).toBe(true)
    expect(document.activeElement).toBe(start)
    start.click()
    document.querySelector<HTMLInputElement>('input[data-focus-key="lookup-translator"]')!.click()
    choose('confirm-lookup').click()
    expect(methods.lookup).toHaveBeenCalledTimes(1)
    expect(methods.lookup).toHaveBeenCalledWith({ useTranslator: true })
  })

  it('keeps protected sources read-only and permits returning to automatic matching', () => {
    const candidate: MatchedCandidate = { candidate: { id: 'candidate', provider: 'crossref', recordID: 'demo', title: 'Synthetic source paper',
      firstAuthor: 'Author', year: '2024', itemType: 'journalArticle', fields: {}, origins: [], retrievedAt: 1 }, confidence: 'review', hits: [], conflicts: ['year'] }
    const { methods } = fixture({ ...item, snapshot: { ...item.snapshot, editable: false }, candidates: [candidate], selectedCandidateID: 'candidate' })
    expect(checkbox('one').disabled).toBe(true)
    expect(choose('apply').disabled).toBe(true)
    const automatic = document.querySelector<HTMLButtonElement>('button[data-focus-key="auto-candidate"]')!
    automatic.click()
    expect(methods.chooseCandidate).toHaveBeenCalledTimes(1)
    expect(methods.chooseCandidate).toHaveBeenCalledWith('1:DEMO0001', null)
  })

  it('opens a new receipt and delegates conditional undo by the receipt ID', () => {
    const { methods, publish } = fixture()
    const receipt = { version: 1, id: 'synthetic-receipt', createdAt: '2026-01-01T00:00:00.000Z', operation: 'apply', results: [
      { ref: itemRef, itemType: 'journalArticle', status: 'applied', canUndo: true, changes: [{ ...change('one', '10.1234/applied'), actual: '10.1234/applied' }] },
    ] } as const
    const batch = { ...receipt, results: receipt.results.map(entry => ({ ...entry, changes: [...entry.changes] })) }
    publish({ batches: [batch], lastReceipt: batch })
    expect(choose('receipts').hidden).toBe(false)
    expect(document.activeElement).toBe(choose('receipts-heading'))
    expect(document.querySelector<HTMLDetailsElement>('[data-batch-id="synthetic-receipt"]')?.open).toBe(true)
    document.querySelector<HTMLButtonElement>('[data-undo-batch-id="synthetic-receipt"]')!.click()
    expect(methods.undo).toHaveBeenCalledWith('synthetic-receipt')
  })
})
