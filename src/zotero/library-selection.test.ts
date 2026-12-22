import { expect, it, vi } from 'vitest'
import { menuSelection, panelSelection } from './library-selection'

it('keeps the menu selection and invoking window when focus changes', () => {
  const other = { getSelectedItems: () => [9], getSelectedCollections: () => [8] }
  const host = { getActiveZoteroPane: () => other }
  const win = { ZoteroPane: { getSelectedItems: () => [4] } } as unknown as Window
  const items = [1]
  const scope = menuSelection(host, {} as Event, {
    window: win, items, collectionTreeRows: [{ isCollection: () => true, ref: 2 }],
    get collectionTreeRow(): never { throw new Error('multiple selection') },
  })
  items.push(3)
  expect(scope.win).toBe(win)
  expect(scope.items).toEqual([1])
  expect(scope.collections).toEqual([2])
  const empty = menuSelection(host, {} as Event, { window: win, items: [], collectionTreeRows: [] })
  expect(empty.items).toEqual([])
  expect(empty.collections).toEqual([])
})

it('reads each pane from its own library view even when that view is unloading', () => {
  const view = { itemsView: { getSelectedItems: vi.fn(() => [7]) }, collectionsView: { getSelectedCollections: () => [5] } }
  const body = { closest: () => view } as unknown as HTMLElement
  expect(panelSelection(body)).toEqual({ items: [7], collections: [5] })
  Object.assign(view, { itemsView: null, collectionsView: null })
  expect(panelSelection(body)).toEqual({ items: [], collections: [] })
})
