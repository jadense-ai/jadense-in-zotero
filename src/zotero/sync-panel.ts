import { panelSelection } from "./library-selection"
import { settingsPrefs } from "./settings-store"
/** 原生条目面板使用启动语言；主题只覆盖插件自有正文，不覆盖 Zotero 标题与侧栏。 */
import { getUiLocale, observeTheme, uiText } from "./ui-preferences"
import { element } from "./ui/controls"
import {
  pushSelectedCollectionToJadense,
  pushSelectedItemsToJadense,
  readCollectionUploadIncludePdfDefault,
  readConnection,
  readFavoriteFoldersCache,
  selectedZoteroCollections,
  SYNC_PANEL_PREF_KEYS,
  type ZoteroLike,
} from "./runtime"
import type { BootstrapPluginContext } from "./native-preferences"
import { formatJadenseSyncResult } from "./sync-result"
import { renderNativeReaderSidebar, removeNativeReaderSidebar, removeReaderSidebars } from "./reader-sidebar"

export const JADENSE_SYNC_PANEL_ID = "jadense-in-zotero-sync-panel"

export type ZoteroSelectionSummary = {
  selectedItemCount: number
  hasSelectedCollection: boolean
  collectionName: string | null
}

export type SyncPanelState = {
  stage: "connect" | "folder" | "ready" | "no-selection"
  managerActionLabel: string
  connected: boolean
  baseUrl: string
  defaultFolderId: string
  includePdfDefault: boolean
  selection: ZoteroSelectionSummary
  hintLabel: string
  connectionLabel: string
  folderLabel: string
  selectionLabels: string[]
  canExportItems: boolean
  canExportCollection: boolean
}

export type SyncPanelCallbacks = {
  openManager?: () => void
  openConnection?: () => void
  openUploadDestination?: () => void
  openTranslationHistory?: () => void
}

function defaultPaneHandle(pluginID: string, paneID: string) {
  return `${pluginID}-${paneID}`
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function selectedCollectionName(collection: unknown) {
  if (!collection || typeof collection !== "object") return null
  const record = collection as Record<string, unknown>
  const direct = text(record.name)
  if (direct) return direct
  const getName = record.getName
  if (typeof getName === "function") return text(getName.call(collection)) || null
  return null
}

/** 工作台展示及上传共享一次读取的选择，避免跨窗口切换后扩大操作范围。 */
export function readUploadSelection(zotero: ZoteroLike) {
  return {
    items: [...(zotero.getActiveZoteroPane?.()?.getSelectedItems?.() ?? [])],
    collections: [...selectedZoteroCollections(zotero)],
  }
}

export function summarizeZoteroSelection(zotero: ZoteroLike, selection = readUploadSelection(zotero)): ZoteroSelectionSummary {
  const { items: selectedItems, collections } = selection
  const collection = collections[0] ?? null
  return {
    selectedItemCount: selectedItems.length,
    hasSelectedCollection: Boolean(collection),
    collectionName: collections.length > 1 ? uiText('sync-panel.collections', { length: collections.length }) : selectedCollectionName(collection),
  }
}

export function buildSyncPanelState(zotero: ZoteroLike, scope = readUploadSelection(zotero)): SyncPanelState {
  const connection = readConnection(zotero)
  const connected = Boolean(connection.token)
  const hasDefaultFolder = Boolean(connection.defaultFolderId)
  const selection = summarizeZoteroSelection(zotero, scope)
  // 收藏夹名称属于可选展示。旧缓存缺少名称时仍可按已保存的 ID 上传。
  const folder = hasDefaultFolder && readFavoriteFoldersCache(zotero)?.folders.find(entry => entry.id === connection.defaultFolderId)
  const stage = !connected ? "connect" : !hasDefaultFolder ? "folder"
    : selection.hasSelectedCollection || selection.selectedItemCount > 0 ? "ready" : "no-selection"

  return {
    stage,
    managerActionLabel: uiText('reader-sidebar.open-jadense-workspace'),
    connected,
    baseUrl: connection.baseUrl,
    defaultFolderId: connection.defaultFolderId,
    includePdfDefault: readCollectionUploadIncludePdfDefault(zotero),
    selection,
    hintLabel: stage === "connect" ? uiText('sync-panel.connect-your-account-to-upload-papers')
      : stage === "folder" ? uiText('sync-panel.choose-the-jadense-folder-that-will-receive')
      : stage === "no-selection" ? uiText('sync-panel.select-items-or-a-collection-in-your') : "",
    connectionLabel: connected ? uiText('sync-panel.connected-to', { baseUrl: connection.baseUrl }) : uiText('sync-panel.jadense-is-disconnected'),
    folderLabel: (folder && folder.name.trim()) || connection.defaultFolderId || uiText('sync-panel.not-selected'),
    selectionLabels: [
      selection.hasSelectedCollection
        ? selection.collectionName || uiText('sync-panel.untitled-collection')
        : uiText('sync-panel.none-selected'),
      selection.selectedItemCount > 0
        ? uiText(selection.selectedItemCount === 1 ? 'sync-panel.item' : 'sync-panel.items', { selectedItemCount: selection.selectedItemCount })
        : uiText('sync-panel.none-selected'),
    ],
    canExportItems: connected && hasDefaultFolder && selection.selectedItemCount > 0,
    canExportCollection: connected && hasDefaultFolder && selection.hasSelectedCollection,
  }
}

function setStatus(target: HTMLElement, message: string, kind: "idle" | "error" | "success" = "idle") {
  target.textContent = message
  target.dataset.kind = kind
}

const PANEL_STYLES = `
  @import url("chrome://jadense-in-zotero/content/theme.css");
  .jdx-sync-panel {
    --jdx-sync-bg: var(--jdx-background); --jdx-sync-text: var(--jdx-text); --jdx-sync-muted: var(--jdx-muted);
    --jdx-sync-line: var(--jdx-line); --jdx-sync-hover: var(--jdx-subtle); --jdx-sync-focus: var(--jdx-green-deep);
    --jdx-sync-success: var(--jdx-green-deep); --jdx-sync-error: var(--jdx-red);
    color-scheme: light; color: var(--jdx-sync-text); background: var(--jdx-sync-bg);
    font: calc(12px * var(--jdx-font-scale,1))/1.45 system-ui, sans-serif;
    display: grid; gap: 10px; min-width: 0; padding: 10px 12px; box-sizing: border-box;
    overflow-wrap: anywhere;
  }
  .jdx-sync-panel[data-theme="dark"] {
    color-scheme: dark;
  }
  .jdx-sync-panel [hidden] { display: none !important; }
  .jdx-sync-panel h2, .jdx-sync-panel p, .jdx-sync-panel dl, .jdx-sync-panel dd { margin: 0; }
  .jdx-sync-panel h2 { color: inherit; font: 650 1.16em/1.35 system-ui, sans-serif; }
  .jdx-sync-hint { color: var(--jdx-sync-muted); margin-top: 3px !important; }
  .jdx-sync-facts { display: grid; gap: 4px; }
  .jdx-sync-row { display: grid; grid-template-columns: minmax(0, 7em) minmax(0, 1fr); gap: 6px; }
  .jdx-sync-row dt { color: var(--jdx-sync-muted); }
  .jdx-sync-row dd { min-width: 0; }
  .jdx-sync-row[data-row="destination"] { grid-template-columns: auto minmax(0, 1fr); align-items: baseline; }
  .jdx-sync-destination { font-weight: 600; }
  .jdx-sync-action-scope { display: block; color: var(--jdx-sync-muted); font-size: .94em; font-weight: 400; }
  .jdx-sync-actions { display: grid; gap: 5px; }
  .jdx-sync-panel button {
    appearance: none; box-sizing: border-box; min-width: 0; margin: 0; cursor: pointer;
    background: var(--jdx-sync-bg); color: inherit; border: 1px solid var(--jdx-sync-line);
    border-radius: 6px; padding: 6px 10px; min-height: 32px; font: inherit;
    font-weight: 600; text-align: center; overflow-wrap: anywhere; white-space: normal;
  }
  .jdx-sync-panel button:hover:enabled { background: var(--jdx-sync-hover); }
  .jdx-sync-panel button:focus-visible { outline: 2px solid var(--jdx-sync-focus); outline-offset: 2px; }
  .jdx-sync-panel button:disabled { color: var(--jdx-sync-muted); opacity: .65; cursor: default; }
  .jdx-sync-panel button[data-primary="true"] {
    border: 0; background: var(--jdx-green); color: var(--jdx-on-accent); font-weight: 500;
  }
  .jdx-sync-panel button[data-primary="true"]:hover:enabled {
    background: var(--jdx-green-hover);
  }
  .jdx-sync-panel .jdx-sync-link {
    min-height: 24px; padding: 1px 3px; border: 0; background: transparent;
    color: var(--jdx-sync-muted); font-weight: 500; text-align: start;
    text-decoration: underline; text-underline-offset: 3px;
  }
  .jdx-sync-footer { border-top: 1px solid var(--jdx-sync-line); padding-top: 5px; }
  .jdx-sync-status { white-space: pre-wrap; color: var(--jdx-sync-muted); }
  .jdx-sync-status:empty { display: none; }
  .jdx-sync-status[data-kind="error"] { color: var(--jdx-sync-error); }
  .jdx-sync-status[data-kind="success"] { color: var(--jdx-sync-success); }
`

const panelCleanups = new WeakMap<HTMLElement, () => void>()

export function renderSyncPanel(input: {
  doc: Document
  body: HTMLDivElement
  zotero: ZoteroLike
  callbacks?: SyncPanelCallbacks
}) {
  const { doc, body, zotero, callbacks } = input
  panelCleanups.get(body)?.()
  const root = element(doc, "section", "jdx-sync-panel")
  const style = element(doc, "style", "", PANEL_STYLES)
  const header = element(doc, "header")
  const title = element(doc, "h2", "", uiText('sync-panel.upload-to-jadense'))
  const hint = element(doc, "p", "jdx-sync-hint")
  header.append(title, hint)
  const facts = element(doc, "dl", "jdx-sync-facts")
  const actions = element(doc, "div", "jdx-sync-actions")
  const status = element(doc, "div", "jdx-sync-status")
  status.setAttribute("role", "status")
  const footer = element(doc, "footer", "jdx-sync-footer")
  const field = (key: string, label: string) => {
    const row = element(doc, "div", "jdx-sync-row")
    row.dataset.row = key
    const value = element(doc, "span")
    value.dataset.syncField = key
    const cell = element(doc, "dd"); cell.append(value)
    row.append(element(doc, "dt", "", label), cell); facts.append(row)
    return value
  }
  const button = (key: string, label: string, onClick?: () => void) => {
    const control = element(doc, "button", "", label)
    control.type = "button"; control.dataset.syncAction = key
    if (onClick) control.addEventListener("click", onClick)
    else control.disabled = true
    return control
  }
  const destination = field("destination", uiText('sync-panel.upload-to'))
  destination.className = "jdx-sync-destination"
  const itemsValue = field("items", uiText('sync-panel.selected-items'))
  const collectionValue = field("collection", uiText('sync-panel.zotero-collection'))
  const pdf = field("pdf", uiText('sync-panel.include'))
  const connect = button("connect", uiText('connection-display.connect-jadense'), callbacks?.openConnection)
  const chooseFolder = button("folder", uiText('sync-panel.choose-destination-folder'), callbacks?.openUploadDestination)
  connect.dataset.primary = chooseFolder.dataset.primary = "true"
  const changeFolder = button("change-folder", uiText('sync-panel.change'), callbacks?.openUploadDestination)
  changeFolder.className = "jdx-sync-link"
  changeFolder.setAttribute("aria-label", uiText('sync-panel.change-upload-folder-and-pdf-settings'))
  destination.after(doc.createTextNode(" "), changeFolder)
  const manager = button("workspace", uiText('reader-sidebar.open-jadense-workspace'), callbacks?.openManager)
  manager.className = "jdx-sync-link"
  footer.append(manager)

  // 渲染和点击沿用同一份本地设置；跨窗口选择收藏夹/附件后立即更新原有控件与键盘焦点。
  const upload = async (scope: "items" | "collection") => {
    const selection = panelSelection(body) ?? readUploadSelection(zotero)
    const state = buildSyncPanelState(zotero, selection)
    const run = scope === "items" ? pushSelectedItemsToJadense : pushSelectedCollectionToJadense
    setStatus(status, uiText('sync-panel.uploading-to', { folderLabel: state.folderLabel }))
    try {
      const result = await run(zotero, { includePdf: state.includePdfDefault, selectedItems: selection.items, selectedCollections: selection.collections })
      setStatus(status, uiText('sync-panel.upload-to-finished', { folderLabel: state.folderLabel }) + formatJadenseSyncResult(result), "success")
    } catch (error) {
      setStatus(status, error instanceof Error ? error.message : uiText('bootstrap.upload-failed'), "error")
    }
  }
  const items = button("items", "", () => { void upload("items") })
  const collection = button("collection", "", () => { void upload("collection") })
  const collectionLabel = element(doc, "span")
  const collectionScope = element(doc, "span", "jdx-sync-action-scope")
  collection.append(collectionLabel, collectionScope)
  actions.append(items, collection)
  root.append(style, header, connect, chooseFolder, facts, actions, status, footer)
  body.replaceChildren(root)

  const refresh = () => {
    const state = buildSyncPanelState(zotero, panelSelection(body))
    root.dataset.state = state.stage
    const ready = state.stage === "ready"
    const count = state.selection.selectedItemCount
    title.textContent = ready && count ? uiText(count === 1 ? 'sync-panel.item-selected' : 'sync-panel.items-selected', { count })
      : ready ? uiText('sync-panel.selected-collection', { value: state.selectionLabels[0] })
      : uiText('sync-panel.upload-to-jadense')
    hint.textContent = state.hintLabel; hint.hidden = !state.hintLabel
    connect.hidden = state.stage !== "connect"; chooseFolder.hidden = state.stage !== "folder"
    itemsValue.textContent = state.selectionLabels[1]; collectionValue.textContent = state.selectionLabels[0]
    destination.textContent = state.folderLabel
    pdf.textContent = state.includePdfDefault ? uiText('sync-panel.metadata-and-readable-pdfs') : uiText('manager.metadata-only')
    for (const value of [itemsValue, collectionValue, pdf]) value.closest("div")!.hidden = ready
    changeFolder.hidden = !state.connected || !state.defaultFolderId
    actions.hidden = state.stage === "connect" || state.stage === "folder"
    const attachmentScope = state.includePdfDefault ? uiText('sync-panel.with-pdfs') : uiText('sync-panel.metadata-only')
    const uploadItems = count ? uiText(count === 1 ? 'sync-panel.upload-item' : 'sync-panel.upload-items', { count }) : uiText('manager.upload-selected-items')
    items.textContent = uploadItems + attachmentScope
    collectionLabel.textContent = uiText('sync-panel.upload-collection-and-subcollections') + attachmentScope
    collectionScope.textContent = state.selectionLabels[0]
    collectionScope.hidden = !state.canExportCollection || !state.canExportItems
    items.disabled = !state.canExportItems
    collection.disabled = !state.canExportCollection
    items.dataset.primary = String(state.canExportItems)
    collection.dataset.primary = String(!state.canExportItems && state.canExportCollection)
    const firstAction = state.canExportCollection && !state.canExportItems ? collection : items
    if (actions.firstElementChild !== firstAction) actions.prepend(firstAction)
  }
  refresh()
  const stopTheme = observeTheme(zotero, root)
  const prefs = settingsPrefs(zotero)
  const observerIDs: unknown[] = []
  if (prefs) {
    for (const key of SYNC_PANEL_PREF_KEYS) {
      try { observerIDs.push(prefs.registerObserver(key, refresh)) } catch { /* 旧宿主回到文库时更新。 */ }
    }
  }
  const win = doc.defaultView
  win?.addEventListener("focus", refresh)
  const cleanup = () => {
    stopTheme()
    for (const id of observerIDs) {
      try { prefs?.unregisterObserver?.(id) } catch { /* 窗口可能已关闭。 */ }
    }
    win?.removeEventListener("focus", refresh)
    win?.removeEventListener("unload", cleanup)
    panelCleanups.delete(body)
  }
  panelCleanups.set(body, cleanup)
  win?.addEventListener("unload", cleanup, { once: true })
}

export function registerSyncPanel(
  zotero: ZoteroLike,
  context: BootstrapPluginContext,
  callbacks: SyncPanelCallbacks = {},
) {
  if (!zotero.ItemPaneManager?.registerSection) return null
  const registeredID = zotero.ItemPaneManager.registerSection({
    paneID: JADENSE_SYNC_PANEL_ID,
    pluginID: context.pluginID,
    header: {
      l10nArgs: JSON.stringify({ language: getUiLocale() }),
      l10nID: "jadense-in-zotero-panel-header",
      icon: `${context.rootURI}icons/jadense-16.svg`,
    },
    sidenav: {
      l10nArgs: JSON.stringify({ language: getUiLocale() }),
      l10nID: "jadense-in-zotero-panel-sidenav",
      icon: `${context.rootURI}icons/jadense-20.svg`,
    },
    onItemChange: ({ setEnabled }) => {
      setEnabled(true)
    },
    onDestroy: ({ body }) => { panelCleanups.get(body)?.(); removeNativeReaderSidebar(body) },
    onRender: ({ doc, body, tabType }) => {
      if (tabType !== "library" && (tabType || (body.closest("item-details") as HTMLElement & { tabID?: string } | null)?.tabID)) {
        renderNativeReaderSidebar(body, zotero, callbacks.openTranslationHistory)
        panelCleanups.get(body)?.(); return
      }
      removeNativeReaderSidebar(body)
      renderSyncPanel({ doc, body, zotero, callbacks })
    },
  })
  if (registeredID === false) return null
  return typeof registeredID === "string" && registeredID.length > 0
    ? registeredID
    : defaultPaneHandle(context.pluginID, JADENSE_SYNC_PANEL_ID)
}

export function unregisterSyncPanel(zotero: ZoteroLike, paneID: string | null, _pluginID = "") {
  removeReaderSidebars(zotero)
  if (!paneID) return
  try {
    zotero.ItemPaneManager?.unregisterSection?.(paneID)
  } catch {
    // Continue unregistering fallback handles.
  }
}
