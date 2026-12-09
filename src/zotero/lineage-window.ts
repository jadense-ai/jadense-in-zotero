import type { ZoteroLike } from './runtime'
import type { ZoteroManagerWindow } from './manager-window'
import { chromeContentUrl } from './chrome-registration'
export type LineageContext = { zotero: ZoteroLike; itemIDs: number[] }
export type LineageWindow = Window & { JadenseLineage?: LineageContext; arguments?: [LineageContext]; receiveLineageSeeds?: (ids: number[]) => void }
const windows = new WeakMap<ZoteroLike, LineageWindow>()
export function openLineageWindow(host: ZoteroLike, main: ZoteroManagerWindow | null, itemIDs: number[]) {
  const context = { zotero: host, itemIDs }
  const previous = windows.get(host)
  if (previous && !previous.closed) {
    previous.JadenseLineage = context
    previous.receiveLineageSeeds?.(itemIDs)
    previous.focus()
    return true
  }
  const chromeWidth = main && main.outerWidth > main.innerWidth ? main.outerWidth - main.innerWidth : 16
  const chromeHeight = main && main.outerHeight > main.innerHeight ? main.outerHeight - main.innerHeight : 40
  const width = Math.min(1360, main?.screen?.availWidth ? Math.max(640, Math.floor(main.screen.availWidth - chromeWidth)) : 1320)
  const height = Math.min(860, main?.screen?.availHeight ? Math.max(520, Math.floor(main.screen.availHeight - chromeHeight)) : 820)
  const page = main?.openDialog?.(chromeContentUrl('lineage.xhtml'), 'jadense-in-zotero-lineage', `chrome,dialog=no,titlebar,toolbar,centerscreen,resizable,width=${width},height=${height}`, context) as LineageWindow | undefined
  if (!page) return false
  page.JadenseLineage = context
  windows.set(host, page)
  page.focus?.()
  return true
}
export function closeLineageWindow(host: ZoteroLike) { windows.get(host)?.close(); windows.delete(host) }
