import { chromeContentUrl } from './chrome-registration'
import type { ZoteroManagerWindow } from './manager-window'
import { PDFBookmarkFiles } from './pdf-bookmarks-files'
import type { ZoteroLike } from './runtime'

export type PDFBookmarkEditorContext = { zotero: ZoteroLike; files: PDFBookmarkFiles }
export type PDFBookmarkEditorWindow = Window & {
  arguments?: [PDFBookmarkEditorContext]
  JadensePDFBookmarks?: PDFBookmarkEditorContext
}
type Editor = { page: PDFBookmarkEditorWindow; files: PDFBookmarkFiles }
const byHost = new WeakMap<ZoteroLike, Map<number, Editor>>()

export function openPdfBookmarksEditor(host: ZoteroLike, itemID: number, source?: Window | null) {
  if (!Number.isSafeInteger(itemID) || itemID <= 0) return false
  const entries = byHost.get(host) ?? new Map<number, Editor>()
  byHost.set(host, entries)
  const current = entries.get(itemID)
  if (current && !current.page.closed) { current.page.focus(); return true }
  const caller = source as ZoteroManagerWindow | undefined
  const owner = caller?.openDialog ? caller : host.getMainWindow?.() as ZoteroManagerWindow | undefined
  if (!owner?.openDialog) return false
  const files = new PDFBookmarkFiles(host, itemID)
  const context = { zotero: host, files }
  const url = chromeContentUrl('pdf-bookmarks.xhtml')
  const page = owner.openDialog(url, '', 'chrome,dialog=no,titlebar,centerscreen,resizable,width=800,height=630', context) as PDFBookmarkEditorWindow | undefined
  if (!page || page.closed) { files.close(); return false }
  page.JadensePDFBookmarks = context
  entries.set(itemID, { page, files })
  const detach = () => {
    files.close()
    if (entries.get(itemID)?.page === page) entries.delete(itemID)
    if (caller && !caller.closed) caller.focus()
  }
  const attach = () => {
    if (!page.location.href.startsWith(url)) return
    page.removeEventListener('load', attach)
    page.addEventListener('unload', detach, { once: true })
  }
  page.addEventListener('load', attach)
  attach()
  page.focus()
  return true
}

export function closePdfBookmarkEditors(host: ZoteroLike) {
  for (const { page, files } of byHost.get(host)?.values() ?? []) {
    files.close()
    if (!page.closed) page.close()
  }
  byHost.delete(host)
}
