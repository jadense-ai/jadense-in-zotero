import { chromeContentUrl } from './chrome-registration'
import type { ItemManagementController } from './item-management/controller'
import type { ZoteroManagerWindow } from './manager-window'
import type { ZoteroLike } from './runtime'

type ItemManagementContext = { zotero: ZoteroLike; controller: ItemManagementController }

export type ItemManagementWindow = Window & {
  arguments?: [ItemManagementContext]
  JadenseItemManagement?: ItemManagementContext
}

type OpenWindow = { source: ZoteroManagerWindow; page: ItemManagementWindow; dispose: () => void }
const windows = new WeakMap<ZoteroLike, Set<OpenWindow>>()
let sequence = 0

/** Each invocation has its own frozen selection and initiating Zotero window. */
export function openItemManagementWindow(host: ZoteroLike, main: ZoteroManagerWindow | null, controller: ItemManagementController) {
  if (!main?.openDialog) { controller.dispose(); return false }
  const context = { zotero: host, controller }
  let opened: ItemManagementWindow | null
  const url = chromeContentUrl('item-management.xhtml')
  try {
    const width = Math.min(1040, (main.screen?.availWidth || 1280) - 40)
    const height = Math.min(750, (main.screen?.availHeight || 900) - 80)
    opened = main.openDialog(url, `jadense-item-management-${++sequence}`,
      `chrome,dialog=no,titlebar,centerscreen,resizable,width=${width},height=${height}`, context) as ItemManagementWindow | null
  } catch {
    controller.dispose()
    return false
  }
  if (!opened || opened.closed) { controller.dispose(); return false }
  const page = opened
  page.JadenseItemManagement = context
  const owned = windows.get(host) ?? new Set<OpenWindow>()
  windows.set(host, owned)
  let disposed = false
  const attachUnload = () => {
    try { if (!page.location.href.startsWith(url)) return }
    catch { return }
    page.removeEventListener('load', attachUnload)
    page.addEventListener('unload', entry.dispose, { once: true })
  }
  const entry: OpenWindow = { source: main, page, dispose: () => {
    if (disposed) return
    disposed = true
    page.removeEventListener('load', attachUnload)
    const restoreFocus = owned.delete(entry)
    controller.dispose()
    if (restoreFocus && !main.closed) main.setTimeout(() => { if (!main.closed) main.focus() }, 0)
  } }
  owned.add(entry)
  // Wait for navigation away from about:blank before binding the preview's unload.
  page.addEventListener('load', attachUnload)
  attachUnload()
  page.focus()
  return true
}

export function closeItemManagementWindows(host: ZoteroLike, main?: ZoteroManagerWindow) {
  const owned = windows.get(host)
  if (!owned) return
  for (const entry of owned) {
    if (main && entry.source !== main) continue
    owned.delete(entry)
    entry.dispose()
    if (!entry.page.closed) entry.page.close()
  }
  if (!owned.size) windows.delete(host)
}
