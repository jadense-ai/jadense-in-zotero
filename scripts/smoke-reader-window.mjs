// Zotero 11 reuses an existing tab for openInWindow, even with allowDuplicate.
// Open a second main window containing only the synthetic Reader tab.
export async function independentReader(Zotero, itemID) {
  const main = Zotero.getMainWindow()
  if (!main.Zotero_Tabs?.addLibraryTab) {
    return Zotero.Reader.open(itemID, undefined, { openInWindow: true, allowDuplicate: true })
  }
  const win = Zotero.openMainWindow({ readerTabState: { itemID } })
  await new Promise(resolve => win.addEventListener('load', resolve, { once: true }))
  await win.ZoteroPane.loadedPromise
  const id = win.Zotero_Tabs.selectedID
  await win.Zotero_Tabs.getLoadPromise(id)
  const reader = Zotero.Reader.getByTabID(id)
  if (!reader || reader._window !== win || reader.itemID !== itemID || win === main) {
    throw new Error('Expected a separate Reader for the synthetic attachment')
  }
  return reader
}
