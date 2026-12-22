import { paneCollections, type ZoteroLike, type ZoteroMenuContext } from './runtime'
import type { ZoteroManagerWindow } from './manager-window'

type Pane = ReturnType<NonNullable<ZoteroLike['getActiveZoteroPane']>>
type LibraryView = { itemsView?: Pane; collectionsView?: Pane }
type LibraryWindow = ZoteroManagerWindow & { ZoteroPane?: Pane; ZoteroPane_Local?: Pane }

export function panelSelection(body: HTMLElement) {
  // Each library tab owns its own item pane, including background tabs.
  const view = body.closest('library-view') as LibraryView | null
  if (view) return {
    items: [...(view.itemsView?.getSelectedItems?.() ?? [])],
    collections: paneCollections(view.collectionsView),
  }
  const win = body.ownerDocument.defaultView as LibraryWindow | null
  const pane = win?.ZoteroPane_Local ?? win?.ZoteroPane
  if (pane) return { items: [...(pane.getSelectedItems?.() ?? [])], collections: paneCollections(pane) }
}

export function menuSelection(host: ZoteroLike, event: Event, context: ZoteroMenuContext) {
  const target = (event.currentTarget ?? event.target) as Element | null
  const win = (context.window ?? context.menuElem?.ownerDocument.defaultView
    ?? target?.ownerDocument?.defaultView ?? host.getMainWindow?.()) as LibraryWindow | null
  const pane = win?.ZoteroPane_Local ?? win?.ZoteroPane
  const items = [...(context.items ?? pane?.getSelectedItems?.() ?? [])]
  // The legacy single-row getter can throw on multi-selection.
  let rows = context.collectionTreeRows
  if (!rows) {
    try {
      const row = context.collectionTreeRow
      if (row !== undefined) rows = row ? [row] : []
    } catch { rows = [] }
  }
  const collections = rows ? rows.flatMap(value => {
    const row = value as { isCollection?(): boolean; ref?: unknown }
    return row?.isCollection?.() && row.ref ? [row.ref] : []
  }) : paneCollections(pane)
  return { win, items, collections }
}
