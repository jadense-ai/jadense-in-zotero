/**
 * Manager「文献同步」工作台视图控制器。
 * 上游接收 manager-page.ts 的连接态、Zotero 分类列表、攻玉收藏夹缓存、持久绑定与运行态快照；
 * 下游驱动概览指标带、多组收藏夹连接列表、内联编辑器及结构化预览/同步结果卡片，
 * 不直接持有凭据或发起独立网络请求。
 */
import { formatRelativeTime } from "../connection-display"
import { createJdxSelect, type JdxSelect, type JdxSelectOption } from "../custom-select"
import type {
  FavoriteFolderOption,
  ZoteroCollectionUploadItemResult,
  ZoteroCollectionUploadPreview,
} from "../runtime"
import {
  evaluateCollectionSyncLinkHealth,
  formatFavoriteFolderPath,
  zoteroCollectionStorageKey,
  type CollectionSyncLink,
  type CollectionSyncLinkDraft,
  type ZoteroCollectionOption,
} from "../sync-links"
import { formatJadenseSyncResult } from "../sync-result"
import { getUiLocale, uiText } from "../ui-preferences"
import { createChevron } from "./chevron"

export type SyncWorkspaceAuthState = "connected" | "legacy" | "disconnected" | "pending" | "locked" | "invalid"

export type SyncWorkspaceActiveRun = {
  kind: "single-link" | "all-links" | "quick-items" | "quick-collection" | "preview"
  linkId?: string
  completed?: number
  total?: number
  currentTitle?: string
  message?: string
}

export type SyncWorkspaceSnapshot = {
  authState: SyncWorkspaceAuthState
  hostLabel: string
  links: CollectionSyncLink[]
  zoteroCollections: ZoteroCollectionOption[]
  jadenseFolders: FavoriteFolderOption[]
  foldersLoaded: boolean
  foldersLoading: boolean
  defaultFolderId: string
  includePdfDefault: boolean
  currentZoteroCollectionKey: string | null
  pendingPdfCountsByFolder: Record<string, number>
  totalPendingPdfCount: number
  activeRun: SyncWorkspaceActiveRun | null
  hostUnavailable?: boolean
}

export type SyncWorkspaceActions = {
  onOpenConnection: () => void
  onOpenJadenseFavorites: (folderId?: string) => void
  onSaveLink: (draft: CollectionSyncLinkDraft) => void | boolean | Promise<boolean>
  onDeleteLink: (linkId: string) => void | boolean | Promise<boolean>
  onSyncLink: (linkId: string) => void
  onSyncAll: () => void
  onStopSync: () => void
  onPreviewLink: (linkId: string) => void
}

export type SyncResultMeta = {
  title: string
  sourceLabel?: string
  targetLabel?: string
  targetFolderId?: string
  timestamp?: string
}

export type SyncUploadResultData = {
  collectionName?: string
  totalCount?: number
  importedCount?: number
  skippedCount?: number
  failedCount?: number
  pdfUploadedCount?: number
  pdfSkippedCount?: number
  pdfFailedCount?: number
  pdfSavedCount?: number
  pdfAssociationPendingCount?: number
  items?: ZoteroCollectionUploadItemResult[]
}

export type SyncWorkspaceController = {
  render: (snapshot: SyncWorkspaceSnapshot) => void
  setLinksStatus: (message: string, kind?: "idle" | "success" | "error") => void
  showRunning: (message: string, meta?: Partial<SyncResultMeta>, progress?: { completed?: number; total?: number; currentTitle?: string }) => void
  showPreview: (preview: ZoteroCollectionUploadPreview, meta: SyncResultMeta) => void
  showUploadResult: (result: SyncUploadResultData, meta: SyncResultMeta) => void
  showError: (message: string, meta?: Partial<SyncResultMeta>) => void
  clearResult: () => void
  resetSessionState: () => void
  openEditorForNew: () => void
  closeEditor: () => void
  setHostUnavailable: () => void
  destroy: () => void
}

const XHTML_NS = "http://www.w3.org/1999/xhtml"
const SVG_NS = "http://www.w3.org/2000/svg"
const INITIAL_VISIBLE_RESULT_ITEMS = 8

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS(XHTML_NS, tag) as HTMLElementTagNameMap[K]
  if (className) node.className = className
  return node
}

function createSvgIcon(doc: Document, paths: string[], size = 14, className = "jdx-sync-svg"): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg")
  svg.setAttribute("class", className)
  svg.setAttribute("xmlns", SVG_NS)
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("width", String(size))
  svg.setAttribute("height", String(size))
  svg.setAttribute("fill", "none")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", "1.9")
  svg.setAttribute("stroke-linecap", "round")
  svg.setAttribute("stroke-linejoin", "round")
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("focusable", "false")
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, "path")
    path.setAttribute("d", d)
    svg.append(path)
  }
  return svg
}

const ICON_ARROW_RIGHT = ["M5 12h14", "m13 6 6 6-6 6"]
const ICON_EXTERNAL = ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"]

function formatNumber(value: number): string {
  return new Intl.NumberFormat(getUiLocale()).format(value)
}

function formatFreshness(iso: string): string {
  const relative = formatRelativeTime(iso, getUiLocale())
  if (!relative) return ""
  return relative === "刚刚" ? "刚刚" : relative
}

function itemResultPriority(item: ZoteroCollectionUploadItemResult): number {
  if (item.metadataStatus === "failed" || item.pdf.status === "failed") return 0
  if (item.metadataStatus === "imported" || item.pdf.status === "uploaded") return 1
  return 2
}

/** 构造可供可搜索下拉复用的攻玉收藏夹选项（保留层级路径与条目数量）。 */
export function buildFavoriteFolderSelectOptions(
  folders: FavoriteFolderOption[],
  selectedId: string,
  placeholder?: string,
): JdxSelectOption[] {
  const emptyLabel = placeholder
    ?? (folders.length > 0
      ? uiText('sync-workspace.choose-a-jadense-folder')
      : uiText('sync-workspace.jadense-folders-not-loaded'))
  const options: JdxSelectOption[] = [{ value: "", label: emptyLabel }]
  for (const folder of folders) {
    const pathLabel = formatFavoriteFolderPath(folder)
    options.push({
      value: folder.id,
      label: pathLabel || folder.name,
      meta: folder.isDefault
        ? uiText('ui-preferences.default')
        : uiText('sync-workspace.items', { value: formatNumber(folder.itemCount) }),
      ...(pathLabel && pathLabel !== folder.name ? { description: folder.name } : {}),
    })
  }
  if (selectedId && !folders.some(folder => folder.id === selectedId)) {
    options.push({
      value: selectedId,
      label: uiText('sync-workspace.saved-folder', { selectedId }),
    })
  }
  return options
}

function buildZoteroCollectionSelectOptions(
  collections: ZoteroCollectionOption[],
  selectedKey: string,
  fallbackLabel?: string,
): JdxSelectOption[] {
  const multiLibrary = new Set(collections.map(item => String(item.libraryID))).size > 1
  const options: JdxSelectOption[] = [
    {
      value: "",
      label: collections.length > 0
        ? uiText('sync-workspace.choose-a-zotero-collection')
        : uiText('sync-workspace.no-zotero-collections-found'),
    },
    ...collections.map((item) => ({
      value: item.storageKey,
      label: item.path,
      ...(multiLibrary ? { group: item.libraryName, meta: item.libraryName } : {}),
    })),
  ]
  if (selectedKey && !collections.some(item => item.storageKey === selectedKey)) {
    options.push({
      value: selectedKey,
      label: fallbackLabel
        ? `${fallbackLabel}（${uiText('sync-workspace.missing-locally')}）`
        : uiText('sync-workspace.saved-collection', { selectedKey }),
    })
  }
  return options
}

/** 绑定 Manager「文献同步」区块 DOM；局部夹具缺少该区域时安全退化为空操作。 */
export function createSyncWorkspaceController(
  section: HTMLElement | null | undefined,
  actions: SyncWorkspaceActions,
): SyncWorkspaceController {
  const panel = section?.querySelector<HTMLElement>("#jadense-connection-panel-sync") ?? null
  if (!section || !panel) {
    return {
      render: () => {},
      setLinksStatus: () => {},
      showRunning: () => {},
      showPreview: () => {},
      showUploadResult: () => {},
      showError: () => {},
      clearResult: () => {},
      resetSessionState: () => {},
      openEditorForNew: () => {},
      closeEditor: () => {},
      setHostUnavailable: () => {},
      destroy: () => {},
    }
  }

  const doc = section.ownerDocument
  const q = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)

  const openFavoritesBtn = q<HTMLButtonElement>("#jadense-sync-open-favorites")
  const authBanner = q<HTMLElement>("#jadense-sync-auth-banner")
  const authTitle = q<HTMLElement>("#jadense-sync-auth-title")
  const authDesc = q<HTMLElement>("#jadense-sync-auth-desc")
  const openConnectionBtn = q<HTMLButtonElement>("#jadense-sync-open-connection")

  const metricLinks = q<HTMLElement>("#jadense-sync-metric-links")
  const metricLinksNote = q<HTMLElement>("#jadense-sync-metric-links-note")
  const metricFolders = q<HTMLElement>("#jadense-sync-metric-folders")
  const metricFoldersNote = q<HTMLElement>("#jadense-sync-metric-folders-note")
  const metricDefault = q<HTMLElement>("#jadense-sync-metric-default")
  const metricDefaultNote = q<HTMLElement>("#jadense-sync-metric-default-note")
  const metricLast = q<HTMLElement>("#jadense-sync-metric-last")
  const metricLastNote = q<HTMLElement>("#jadense-sync-metric-last-note")

  const syncAllBtn = q<HTMLButtonElement>("#jadense-sync-all-btn")
  const stopSyncBtn = q<HTMLButtonElement>("#jadense-sync-stop-btn")
  const addLinkBtn = q<HTMLButtonElement>("#jadense-sync-add-link")
  const linksStatus = q<HTMLElement>("#jadense-sync-links-status")

  const editorHost = q<HTMLElement>("#jadense-sync-link-editor")
  const editorTitle = q<HTMLElement>("#jadense-sync-editor-title")
  const useCurrentBtn = q<HTMLButtonElement>("#jadense-sync-use-current")
  const zoteroSelectEl = q<HTMLElement>("#jadense-sync-link-zotero-select")
  const jadenseSelectEl = q<HTMLElement>("#jadense-sync-link-jadense-select")
  const editorIncludePdf = q<HTMLInputElement>("#jadense-sync-link-include-pdf")
  const editorNote = q<HTMLElement>("#jadense-sync-editor-note")
  const editorSaveBtn = q<HTMLButtonElement>("#jadense-sync-link-save")
  const editorCancelBtn = q<HTMLButtonElement>("#jadense-sync-link-cancel")
  const editorDeleteBtn = q<HTMLButtonElement>("#jadense-sync-link-delete")

  const linkList = q<HTMLElement>("#jadense-sync-link-list")
  const emptyState = q<HTMLElement>("#jadense-sync-link-empty")
  const emptyAddBtn = q<HTMLButtonElement>("#jadense-sync-empty-add")
  const emptyBindCurrentBtn = q<HTMLButtonElement>("#jadense-sync-empty-bind-current")

  const resultCard = q<HTMLElement>("#jadense-sync-result-card")
  const resultDot = q<HTMLElement>("#jadense-sync-result-tone-dot")
  const resultTitle = q<HTMLElement>("#jadense-sync-result-title")
  const resultTime = q<HTMLElement>("#jadense-sync-result-time")
  const resultMeta = q<HTMLElement>("#jadense-sync-result-meta")
  const resultOpenFolderBtn = q<HTMLButtonElement>("#jadense-sync-result-open-folder")
  const resultClearBtn = q<HTMLButtonElement>("#jadense-sync-result-clear")
  const resultProgress = q<HTMLElement>("#jadense-sync-result-progress")
  const resultProgressFill = q<HTMLElement>("#jadense-sync-result-progress-fill")
  const resultProgressText = q<HTMLElement>("#jadense-sync-result-progress-text")
  const resultPills = q<HTMLElement>("#jadense-sync-result-pills")
  const resultPendingNote = q<HTMLElement>("#jadense-sync-result-pending-note")
  const resultItems = q<HTMLElement>("#jadense-sync-result-items")
  const resultToggleAllBtn = q<HTMLButtonElement>("#jadense-sync-result-toggle-all")
  const resultRawDetails = q<HTMLDetailsElement>("#jadense-sync-result-raw-details")
  const resultRawChevron = q<HTMLElement>("#jadense-sync-result-raw-chevron")
  const migrationStatus = q<HTMLElement>("#jadense-manager-migration-status")

  // 披露图标严格复用共用 SVG chevron，不使用任何文本符号。
  if (resultRawChevron && resultRawChevron.childElementCount === 0) {
    resultRawChevron.append(createChevron(doc, "jdx-sync-raw-chevron-svg", "right", 14))
  }

  const zoteroSelect: JdxSelect | null = zoteroSelectEl
    ? createJdxSelect(zoteroSelectEl, {
      ariaLabel: uiText('sync-workspace.source-zotero-collection'),
      searchPlaceholder: uiText('sync-workspace.search-zotero-collections'),
    })
    : null

  const jadenseSelect: JdxSelect | null = jadenseSelectEl
    ? createJdxSelect(jadenseSelectEl, {
      ariaLabel: uiText('sync-workspace.destination-jadense-folder'),
      searchPlaceholder: uiText('manager.search-jadense-folders'),
    })
    : null

  const editorDefaultAnchor = editorHost?.parentElement ?? null
  let latestSnapshot: SyncWorkspaceSnapshot | null = null
  let editorMode: { kind: "new" } | { kind: "edit"; linkId: string } | null = null
  let editorReturnFocus: HTMLElement | null = null
  let latestResultFolderId = ""
  let latestResultSummary: { syncedAt: string; label: string; tone: "normal" | "positive" | "warning" | "error"; note: string } | null = null
  let resultExpanded = false
  let lastRenderedPreview: { preview: ZoteroCollectionUploadPreview; meta: SyncResultMeta } | null = null
  let lastRenderedUpload: { result: SyncUploadResultData; meta: SyncResultMeta } | null = null

  const isConnectedState = (state: SyncWorkspaceAuthState) => state === "connected" || state === "legacy"

  const updateEditorNoticeAndButtons = () => {
    if (!latestSnapshot || !editorMode) return
    const selectedZotero = zoteroSelect?.getValue() ?? ""
    const selectedJadense = jadenseSelect?.getValue() ?? ""
    const busy = Boolean(latestSnapshot.activeRun) || Boolean(latestSnapshot.hostUnavailable)
    if (editorSaveBtn) editorSaveBtn.disabled = busy || !selectedZotero || !selectedJadense
    if (editorDeleteBtn) {
      editorDeleteBtn.hidden = editorMode.kind !== "edit"
      editorDeleteBtn.disabled = busy
    }
    if (useCurrentBtn) {
      const currentKey = latestSnapshot.currentZoteroCollectionKey
      const hasCurrent = Boolean(currentKey && latestSnapshot.zoteroCollections.some(item => item.storageKey === currentKey))
      useCurrentBtn.disabled = busy || !hasCurrent
      useCurrentBtn.hidden = !hasCurrent
    }
    if (editorNote) {
      const conflict = selectedZotero
        ? latestSnapshot.links.find(link =>
          zoteroCollectionStorageKey(link.zoteroLibraryID, link.zoteroCollectionKey) === selectedZotero
          && (editorMode!.kind !== "edit" || link.id !== editorMode!.linkId),
        )
        : undefined
      if (conflict) {
        const targetName = conflict.jadenseFolderPath || conflict.jadenseFolderName
        editorNote.textContent = uiText('sync-workspace.this-zotero-collection-is-already-linked-to', { targetName })
        editorNote.hidden = false
      } else {
        editorNote.textContent = ""
        editorNote.hidden = true
      }
    }
  }

  const placeEditor = () => {
    if (!editorHost || !editorDefaultAnchor) return
    if (!editorMode) {
      editorHost.hidden = true
      delete editorHost.dataset.mode
      return
    }
    editorHost.hidden = false
    editorHost.dataset.mode = editorMode.kind
    if (editorMode.kind === "edit" && linkList) {
      const row = linkList.querySelector<HTMLElement>(`.jdx-sync-link-row[data-link-id="${editorMode.linkId}"]`)
      if (row) {
        row.after(editorHost)
        return
      }
    }
    if (linkList && editorHost.nextElementSibling !== linkList) {
      linkList.before(editorHost)
    }
  }

  const syncEditorSelectOptions = (selectedZotero: string, selectedJadense: string, editingLink?: CollectionSyncLink) => {
    if (!latestSnapshot) return
    zoteroSelect?.setOptions(
      buildZoteroCollectionSelectOptions(latestSnapshot.zoteroCollections, selectedZotero, editingLink?.zoteroCollectionPath),
      selectedZotero,
    )
    jadenseSelect?.setOptions(
      buildFavoriteFolderSelectOptions(
        latestSnapshot.jadenseFolders,
        selectedJadense,
        latestSnapshot.jadenseFolders.length > 0
          ? uiText('sync-workspace.choose-destination-jadense-folder')
          : uiText('sync-workspace.connect-jadense-and-refresh-folders-first'),
      ),
      selectedJadense,
    )
    const disabled = Boolean(latestSnapshot.activeRun) || Boolean(latestSnapshot.hostUnavailable)
    zoteroSelect?.setDisabled(disabled)
    jadenseSelect?.setDisabled(disabled)
  }

  const openEditor = (mode: { kind: "new" } | { kind: "edit"; linkId: string }, trigger?: HTMLElement | null) => {
    if (!latestSnapshot || !editorHost) return
    editorMode = mode
    editorReturnFocus = trigger ?? addLinkBtn
    const editingLink = mode.kind === "edit"
      ? latestSnapshot.links.find(link => link.id === mode.linkId)
      : undefined
    if (mode.kind === "edit" && !editingLink) {
      editorMode = null
      placeEditor()
      return
    }
    if (editorTitle) {
      editorTitle.textContent = mode.kind === "edit"
        ? uiText('sync-workspace.edit-folder-connection')
        : uiText('sync-workspace.add-folder-connection')
    }
    const defaultZotero = editingLink
      ? zoteroCollectionStorageKey(editingLink.zoteroLibraryID, editingLink.zoteroCollectionKey)
      : (latestSnapshot.currentZoteroCollectionKey
        && latestSnapshot.zoteroCollections.some(item => item.storageKey === latestSnapshot!.currentZoteroCollectionKey)
        ? latestSnapshot.currentZoteroCollectionKey
        : "")
    const defaultJadense = editingLink
      ? editingLink.jadenseFolderId
      : (latestSnapshot.defaultFolderId || latestSnapshot.jadenseFolders.find(folder => folder.isDefault)?.id || "")

    syncEditorSelectOptions(defaultZotero, defaultJadense, editingLink)
    if (editorIncludePdf) {
      editorIncludePdf.checked = editingLink ? editingLink.includePdf : latestSnapshot.includePdfDefault
    }
    if (emptyState) emptyState.hidden = true
    placeEditor()
    updateEditorNoticeAndButtons()
    zoteroSelectEl?.querySelector<HTMLButtonElement>(".jdx-select-trigger")?.focus()
  }

  const closeEditor = (restoreFocus = false) => {
    if (!editorMode) return
    const focusTarget = editorReturnFocus
    editorMode = null
    editorReturnFocus = null
    zoteroSelect?.close()
    jadenseSelect?.close()
    placeEditor()
    if (latestSnapshot && emptyState) {
      emptyState.hidden = latestSnapshot.links.length > 0
    }
    if (restoreFocus && focusTarget?.isConnected) {
      focusTarget.focus()
    }
  }

  const setLinksStatus = (message: string, kind: "idle" | "success" | "error" = "idle") => {
    if (!linksStatus) return
    linksStatus.textContent = message
    linksStatus.dataset.kind = kind
  }

  const renderOverview = (snapshot: SyncWorkspaceSnapshot) => {
    const connected = isConnectedState(snapshot.authState)
    const healths = snapshot.links.map(link => ({
      link,
      health: evaluateCollectionSyncLinkHealth(
        link,
        snapshot.zoteroCollections,
        snapshot.jadenseFolders,
        snapshot.foldersLoaded,
        snapshot.pendingPdfCountsByFolder[link.jadenseFolderId] ?? 0,
      ),
    }))
    const warningCount = healths.filter(entry => entry.health.status !== "ready").length

    if (metricLinks && metricLinksNote) {
      metricLinks.textContent = uiText('sync-workspace.symbol', { value: formatNumber(snapshot.links.length) })
      metricLinks.dataset.tone = snapshot.links.length > 0 ? "normal" : "muted"
      if (snapshot.links.length === 0) {
        metricLinksNote.textContent = uiText('sync-workspace.link-collections-for-one-click-sync')
      } else if (warningCount > 0) {
        metricLinksNote.textContent = uiText('sync-workspace.need-attention', { value: formatNumber(warningCount) })
      } else if (snapshot.totalPendingPdfCount > 0) {
        metricLinksNote.textContent = uiText('sync-workspace.pdfs-awaiting-association', { value: formatNumber(snapshot.totalPendingPdfCount) })
      } else {
        metricLinksNote.textContent = uiText('sync-workspace.all-links-ready')
      }
    }

    if (metricFolders && metricFoldersNote) {
      if (snapshot.foldersLoading) {
        metricFolders.textContent = uiText('sync-workspace.refreshing')
        metricFolders.dataset.tone = "muted"
        metricFoldersNote.textContent = uiText('sync-workspace.syncing-jadense-folders')
      } else if (snapshot.foldersLoaded) {
        metricFolders.textContent = uiText('sync-workspace.symbol-2', { value: formatNumber(snapshot.jadenseFolders.length) })
        metricFolders.dataset.tone = "normal"
        const totalPapers = snapshot.jadenseFolders.reduce((sum, folder) => sum + (folder.itemCount || 0), 0)
        metricFoldersNote.textContent = uiText('sync-workspace.saved-papers-total', { value: formatNumber(totalPapers) })
      } else if (!connected) {
        metricFolders.textContent = "—"
        metricFolders.dataset.tone = "muted"
        metricFoldersNote.textContent = uiText('sync-workspace.loads-after-connecting-jadense')
      } else {
        metricFolders.textContent = "—"
        metricFolders.dataset.tone = "muted"
        metricFoldersNote.textContent = uiText('sync-workspace.click-refresh-folders-to-load')
      }
    }

    if (metricDefault && metricDefaultNote) {
      const matchedDefault = snapshot.defaultFolderId
        ? snapshot.jadenseFolders.find(folder => folder.id === snapshot.defaultFolderId)
        : undefined
      const label = matchedDefault
        ? formatFavoriteFolderPath(matchedDefault) || matchedDefault.name
        : snapshot.defaultFolderId
          ? uiText('account-connection.saved-folder')
          : uiText('sync-panel.not-selected')
      metricDefault.textContent = label
      metricDefault.title = label
      metricDefault.dataset.tone = snapshot.defaultFolderId ? "normal" : "muted"
      metricDefaultNote.textContent = snapshot.defaultFolderId
        ? snapshot.includePdfDefault
          ? uiText('sync-workspace.quick-upload-with-readable-pdfs')
          : uiText('sync-workspace.quick-upload-metadata-only')
        : uiText('sync-workspace.select-in-quick-upload-below')
    }

    if (metricLast && metricLastNote) {
      if (snapshot.activeRun) {
        metricLast.textContent = uiText('manager.syncing')
        metricLast.dataset.tone = "positive"
        const progress = snapshot.activeRun.total
          ? `${formatNumber(snapshot.activeRun.completed ?? 0)} / ${formatNumber(snapshot.activeRun.total)}`
          : ""
        metricLastNote.textContent = [progress, snapshot.activeRun.currentTitle || snapshot.activeRun.message].filter(Boolean).join(" · ")
          || uiText('sync-workspace.keep-this-window-open')
        return
      }
      const mostRecentLinkSync = snapshot.links
        .filter(link => Boolean(link.lastSync?.syncedAt))
        .sort((a, b) => (b.lastSync?.syncedAt ?? "").localeCompare(a.lastSync?.syncedAt ?? ""))[0]

      if (latestResultSummary && (!mostRecentLinkSync?.lastSync || latestResultSummary.syncedAt >= mostRecentLinkSync.lastSync.syncedAt)) {
        metricLast.textContent = latestResultSummary.label
        metricLast.dataset.tone = latestResultSummary.tone
        metricLastNote.textContent = latestResultSummary.note
      } else if (mostRecentLinkSync?.lastSync) {
        const summary = mostRecentLinkSync.lastSync
        const freshness = formatFreshness(summary.syncedAt)
        metricLast.textContent = summary.status === "error"
          ? uiText('sync-workspace.last-sync-failed')
          : summary.status === "partial"
            ? uiText('sync-workspace.partially-synced')
            : uiText('sync-workspace.last-sync-succeeded')
        metricLast.dataset.tone = summary.status === "error" ? "error" : summary.status === "partial" ? "warning" : "positive"
        metricLastNote.textContent = [
          freshness,
          uiText('sync-workspace.imported-skipped', { value: formatNumber(summary.importedCount), value2: formatNumber(summary.skippedCount) }),
        ].filter(Boolean).join(" · ")
      } else {
        metricLast.textContent = uiText('sync-workspace.not-synced-yet')
        metricLast.dataset.tone = "muted"
        metricLastNote.textContent = uiText('sync-workspace.one-way-sync-never-modifies-zotero')
      }
    }
  }

  const renderAuthBanner = (snapshot: SyncWorkspaceSnapshot) => {
    if (!authBanner || !authTitle || !authDesc || !openConnectionBtn) return
    const state = snapshot.authState
    if (state === "connected" || state === "legacy") {
      authBanner.hidden = true
      return
    }
    authBanner.hidden = false
    if (state === "invalid") {
      authBanner.dataset.tone = "error"
      authTitle.textContent = uiText('connection-panel.jadense-authorization-expired')
      authDesc.textContent = uiText('sync-workspace.credentials-for-are-no-longer-valid-literature', { hostLabel: snapshot.hostLabel })
      openConnectionBtn.textContent = uiText('sync-workspace.reconnect-jadense')
    } else if (state === "locked") {
      authBanner.dataset.tone = "warning"
      authTitle.textContent = uiText('connection-panel.saved-jadense-account-is-locked')
      authDesc.textContent = uiText('sync-workspace.unlock-zotero-s-password-manager-and-restore')
      openConnectionBtn.textContent = uiText('sync-workspace.restore-connection')
    } else if (state === "pending") {
      authBanner.dataset.tone = "pending"
      authTitle.textContent = uiText('sync-workspace.waiting-for-browser-authorization')
      authDesc.textContent = uiText('sync-workspace.once-confirmed-in-your-browser-your-jadense')
      openConnectionBtn.textContent = uiText('sync-workspace.view-connection')
    } else {
      authBanner.dataset.tone = "info"
      authTitle.textContent = uiText('sync-workspace.jadense-account-not-connected')
      authDesc.textContent = uiText('sync-workspace.authorize-your-account-in-settings-connect-jadense')
      openConnectionBtn.textContent = uiText('sync-workspace.connect-jadense')
    }
    openConnectionBtn.disabled = Boolean(snapshot.hostUnavailable)
  }

  const renderLinksList = (snapshot: SyncWorkspaceSnapshot) => {
    if (!linkList) return
    const connected = isConnectedState(snapshot.authState)
    const busy = Boolean(snapshot.activeRun) || Boolean(snapshot.hostUnavailable)
    const multiLibrary = new Set(snapshot.zoteroCollections.map(item => String(item.libraryID))).size > 1

    const readyLinksCount = snapshot.links.filter(link => {
      const health = evaluateCollectionSyncLinkHealth(
        link,
        snapshot.zoteroCollections,
        snapshot.jadenseFolders,
        snapshot.foldersLoaded,
      )
      return health.status === "ready"
    }).length

    if (syncAllBtn) {
      syncAllBtn.hidden = snapshot.links.length === 0 || Boolean(snapshot.activeRun?.kind === "all-links")
      syncAllBtn.disabled = busy || !connected || readyLinksCount === 0
    }
    if (stopSyncBtn) {
      stopSyncBtn.hidden = !snapshot.activeRun || snapshot.activeRun.kind === "preview"
      stopSyncBtn.disabled = Boolean(snapshot.hostUnavailable)
    }
    if (addLinkBtn) {
      addLinkBtn.disabled = busy
      // 空态下主 CTA 在空态卡片内，页眉按钮降为次级样式避免双绿色主按钮并列。
      const hasLinks = snapshot.links.length > 0
      addLinkBtn.classList.toggle("jdx-manager-primary", hasLinks)
      addLinkBtn.classList.toggle("jdx-sync-secondary-btn", !hasLinks)
    }
    if (openFavoritesBtn) {
      openFavoritesBtn.disabled = Boolean(snapshot.hostUnavailable)
    }

    // 编辑态若所编辑的连接已被删除，自动关闭编辑器。
    if (editorMode?.kind === "edit") {
      const activeEditId = editorMode.linkId
      if (!snapshot.links.some(link => link.id === activeEditId)) {
        editorMode = null
      }
    }

    if (emptyState) {
      emptyState.hidden = snapshot.links.length > 0 || Boolean(editorMode)
      if (emptyAddBtn) emptyAddBtn.disabled = busy
      if (emptyBindCurrentBtn) {
        const currentCollection = snapshot.currentZoteroCollectionKey
          ? snapshot.zoteroCollections.find(item => item.storageKey === snapshot.currentZoteroCollectionKey)
          : undefined
        const targetFolder = snapshot.jadenseFolders.find(folder => folder.id === snapshot.defaultFolderId)
          ?? snapshot.jadenseFolders.find(folder => folder.isDefault)
          ?? snapshot.jadenseFolders[0]
        if (connected && currentCollection && targetFolder) {
          emptyBindCurrentBtn.hidden = false
          emptyBindCurrentBtn.disabled = busy
          emptyBindCurrentBtn.textContent = uiText('sync-workspace.quick-link', { name: currentCollection.name, name2: targetFolder.name })
        } else {
          emptyBindCurrentBtn.hidden = true
        }
      }
    }

    // 保留 editorHost 不被 replaceChildren 误删，先暂离 DOM 再按位置挂载。
    if (editorHost && editorHost.parentElement === linkList) {
      editorHost.remove()
    }

    const rows = snapshot.links.map((link) => {
      const pendingCount = snapshot.pendingPdfCountsByFolder[link.jadenseFolderId] ?? 0
      const health = evaluateCollectionSyncLinkHealth(
        link,
        snapshot.zoteroCollections,
        snapshot.jadenseFolders,
        snapshot.foldersLoaded,
        pendingCount,
      )
      const isRowSyncing = snapshot.activeRun?.linkId === link.id
      const row = el(doc, "article", "jdx-sync-link-row")
      row.setAttribute("role", "listitem")
      row.dataset.linkId = link.id
      row.dataset.health = health.status
      row.dataset.busy = String(isRowSyncing)
      row.dataset.editing = String(editorMode?.kind === "edit" && editorMode.linkId === link.id)

      const main = el(doc, "div", "jdx-sync-link-main")

      // 路径桥接行：状态点 + Zotero 分类 → 攻玉收藏夹
      const bridge = el(doc, "div", "jdx-sync-bridge")
      const dot = el(doc, "span", "jdx-sync-status-dot")
      dot.setAttribute("aria-hidden", "true")
      dot.dataset.tone = isRowSyncing
        ? "pending"
        : health.status !== "ready"
          ? "warning"
          : link.lastSync?.status === "error"
            ? "error"
            : link.lastSync?.status === "partial" || health.pendingPdfCount > 0
              ? "warning"
              : "ready"

      const sourceSpan = el(doc, "span", "jdx-sync-endpoint jdx-sync-endpoint-source")
      const sourcePath = health.zoteroCollection?.path ?? link.zoteroCollectionPath
      const sourceText = multiLibrary ? `${health.zoteroCollection?.libraryName ?? link.zoteroLibraryName} · ${sourcePath}` : sourcePath
      sourceSpan.textContent = sourceText
      sourceSpan.title = sourceText
      if (health.status === "missing-source" || health.status === "missing-both") {
        sourceSpan.dataset.missing = "true"
      }

      const arrow = createSvgIcon(doc, ICON_ARROW_RIGHT, 14, "jdx-sync-bridge-arrow")

      const targetSpan = el(doc, "span", "jdx-sync-endpoint jdx-sync-endpoint-target")
      const targetPath = health.jadenseFolder
        ? formatFavoriteFolderPath(health.jadenseFolder)
        : (link.jadenseFolderPath || link.jadenseFolderName)
      targetSpan.textContent = targetPath
      targetSpan.title = targetPath
      if (health.status === "missing-target" || health.status === "missing-both") {
        targetSpan.dataset.missing = "true"
      }

      bridge.append(dot, sourceSpan, arrow, targetSpan)

      // 元信息行：PDF 策略徽标 + 健康提醒 + 待续传提示 + 最近同步摘要
      const metaRow = el(doc, "div", "jdx-sync-link-meta")

      const pdfBadge = el(doc, "span", "jdx-sync-chip")
      pdfBadge.dataset.kind = link.includePdf ? "pdf" : "meta-only"
      pdfBadge.textContent = link.includePdf ? uiText('sync-workspace.with-pdfs') : uiText('manager.metadata-only')
      metaRow.append(pdfBadge)

      if (health.status === "missing-source") {
        const alertChip = el(doc, "span", "jdx-sync-chip jdx-sync-chip-warning")
        alertChip.textContent = uiText('sync-workspace.zotero-collection-missing')
        metaRow.append(alertChip)
      } else if (health.status === "missing-target") {
        const alertChip = el(doc, "span", "jdx-sync-chip jdx-sync-chip-warning")
        alertChip.textContent = uiText('sync-workspace.jadense-folder-missing')
        metaRow.append(alertChip)
      } else if (health.status === "missing-both") {
        const alertChip = el(doc, "span", "jdx-sync-chip jdx-sync-chip-error")
        alertChip.textContent = uiText('sync-workspace.source-target-missing')
        metaRow.append(alertChip)
      }

      if (health.pendingPdfCount > 0) {
        const pendingChip = el(doc, "span", "jdx-sync-chip jdx-sync-chip-warning")
        pendingChip.textContent = uiText('sync-workspace.pdfs-awaiting-association-2', { value: formatNumber(health.pendingPdfCount) })
        metaRow.append(pendingChip)
      }

      const statusText = el(doc, "span", "jdx-sync-link-last")
      if (isRowSyncing) {
        const active = snapshot.activeRun!
        const counter = active.total
          ? `${formatNumber(active.completed ?? 0)}/${formatNumber(active.total)}`
          : ""
        statusText.textContent = [
          uiText('sync-workspace.syncing'),
          counter,
          active.currentTitle,
        ].filter(Boolean).join(" · ")
        statusText.dataset.tone = "busy"
      } else if (link.lastSync) {
        const freshness = formatFreshness(link.lastSync.syncedAt)
        if (link.lastSync.status === "error") {
          statusText.textContent = [
            freshness ? uiText('sync-workspace.failed', { freshness }) : uiText('sync-workspace.last-failed'),
            link.lastSync.error,
          ].filter(Boolean).join(" · ")
          statusText.dataset.tone = "error"
        } else {
          const parts = [
            freshness ? uiText('sync-workspace.synced', { freshness }) : uiText('onboarding-library-examples.synced'),
            uiText('sync-workspace.imported-skipped-2', { value: formatNumber(link.lastSync.importedCount), value2: formatNumber(link.lastSync.skippedCount) }),
          ]
          if (link.lastSync.pdfUploadedCount > 0) {
            parts.push(uiText('sync-workspace.pdfs', { value: formatNumber(link.lastSync.pdfUploadedCount) }))
          }
          if (link.lastSync.failedCount > 0 || link.lastSync.pdfFailedCount > 0) {
            parts.push(uiText('sync-workspace.failed-2', { value: formatNumber(Math.max(link.lastSync.failedCount, link.lastSync.pdfFailedCount)) }))
            statusText.dataset.tone = "warning"
          }
          statusText.textContent = parts.join(" · ")
        }
      } else {
        statusText.textContent = uiText('sync-workspace.not-synced-yet')
      }
      metaRow.append(statusText)
      main.append(bridge, metaRow)

      // 行内操作按钮组
      const actionsRow = el(doc, "div", "jdx-sync-link-actions")
      const makeBtn = (actionName: string, label: string, extraClass?: string, disabled = false, title?: string) => {
        const btn = el(doc, "button", extraClass ? `jdx-sync-row-btn ${extraClass}` : "jdx-sync-row-btn")
        btn.type = "button"
        btn.dataset.linkAction = actionName
        btn.dataset.linkId = link.id
        btn.textContent = label
        btn.disabled = disabled
        if (title) btn.title = title
        return btn
      }

      const canSyncRow = !busy && connected && health.status === "ready"
      const syncBtn = makeBtn(
        "sync",
        isRowSyncing ? uiText('sync-workspace.syncing-2') : uiText('sync-workspace.sync'),
        "jdx-sync-row-primary",
        !canSyncRow,
        uiText('sync-workspace.sync-to', { sourcePath, targetPath }),
      )
      const previewBtn = makeBtn(
        "preview",
        uiText('sync-workspace.preview'),
        undefined,
        busy || health.status === "missing-source" || health.status === "missing-both",
        uiText('sync-workspace.preview-uploadable-items-and-pdfs-in-this'),
      )
      const editBtn = makeBtn("edit", uiText('chat-quick-commands-ui.edit-2'), undefined, busy)
      const openBtn = el(doc, "button", "jdx-sync-row-btn jdx-sync-row-open")
      openBtn.type = "button"
      openBtn.dataset.linkAction = "open"
      openBtn.dataset.linkId = link.id
      openBtn.disabled = Boolean(snapshot.hostUnavailable)
      openBtn.title = uiText('sync-workspace.open-on-jadense', { targetPath })
      openBtn.setAttribute("aria-label", openBtn.title)
      openBtn.append(createSvgIcon(doc, ICON_EXTERNAL, 13, "jdx-sync-svg"))

      actionsRow.append(syncBtn, previewBtn, editBtn, openBtn)
      row.append(main, actionsRow)
      return row
    })

    linkList.replaceChildren(...rows)
    linkList.hidden = rows.length === 0 && !editorMode

    if (editorMode) {
      const currentZoteroVal = zoteroSelect?.getValue() ?? ""
      const currentJadenseVal = jadenseSelect?.getValue() ?? ""
      const editLinkId = editorMode.kind === "edit" ? editorMode.linkId : null
      const editingLink = editLinkId
        ? snapshot.links.find(link => link.id === editLinkId)
        : undefined
      syncEditorSelectOptions(currentZoteroVal, currentJadenseVal, editingLink)
      placeEditor()
      updateEditorNoticeAndButtons()
    } else if (editorHost && editorDefaultAnchor && !editorHost.isConnected) {
      linkList.before(editorHost)
      editorHost.hidden = true
    }
  }

  const render = (snapshot: SyncWorkspaceSnapshot) => {
    latestSnapshot = snapshot
    renderAuthBanner(snapshot)
    renderOverview(snapshot)
    renderLinksList(snapshot)
  }

  const setResultHeader = (
    tone: "pending" | "success" | "warning" | "error",
    title: string,
    metaText: string,
    options: { timestamp?: string; targetFolderId?: string } = {},
  ) => {
    if (!resultCard) return
    resultCard.hidden = false
    resultCard.dataset.tone = tone
    if (resultDot) resultDot.dataset.tone = tone
    if (resultTitle) resultTitle.textContent = title
    if (resultMeta) resultMeta.textContent = metaText
    if (resultTime) {
      const stamp = options.timestamp ? formatFreshness(options.timestamp) : ""
      resultTime.textContent = stamp
      resultTime.hidden = !stamp
    }
    latestResultFolderId = options.targetFolderId?.trim() ?? ""
    if (resultOpenFolderBtn) {
      resultOpenFolderBtn.hidden = !latestResultFolderId
    }
  }

  const makePill = (label: string, value: number | string, tone: "neutral" | "positive" | "warning" | "error" = "neutral") => {
    const pill = el(doc, "span", "jdx-sync-pill")
    pill.dataset.tone = tone
    const name = el(doc, "span", "jdx-sync-pill-label")
    name.textContent = label
    const num = el(doc, "strong", "jdx-sync-pill-value")
    num.textContent = typeof value === "number" ? formatNumber(value) : value
    pill.append(name, num)
    return pill
  }

  const renderPreviewItems = () => {
    if (!lastRenderedPreview || !resultItems || !resultToggleAllBtn) return
    const { items } = lastRenderedPreview.preview
    if (!items.length) {
      resultItems.replaceChildren()
      resultItems.hidden = true
      resultToggleAllBtn.hidden = true
      return
    }
    const visible = resultExpanded ? items : items.slice(0, INITIAL_VISIBLE_RESULT_ITEMS)
    resultItems.replaceChildren(...visible.map((item) => {
      const row = el(doc, "div", "jdx-sync-result-row")
      const main = el(doc, "div", "jdx-sync-result-row-main")
      const title = el(doc, "span", "jdx-sync-result-row-title")
      title.textContent = item.title
      title.title = item.title
      const path = el(doc, "span", "jdx-sync-result-row-sub")
      path.textContent = item.collectionPath
      main.append(title, path)
      const badge = el(doc, "span", "jdx-sync-chip")
      badge.dataset.kind = item.hasPdf ? "pdf" : "meta-only"
      badge.textContent = item.hasPdf ? uiText('onboarding-library-examples.pdf') : uiText('onboarding-library-examples.metadata')
      row.append(main, badge)
      return row
    }))
    resultItems.hidden = false
    if (items.length > INITIAL_VISIBLE_RESULT_ITEMS) {
      resultToggleAllBtn.hidden = false
      resultToggleAllBtn.textContent = resultExpanded
        ? uiText('sync-workspace.show-fewer-items')
        : uiText('sync-workspace.show-all-items', { value: formatNumber(items.length) })
    } else {
      resultToggleAllBtn.hidden = true
    }
  }

  const renderUploadItems = () => {
    if (!lastRenderedUpload || !resultItems || !resultToggleAllBtn) return
    const rawItems = lastRenderedUpload.result.items ?? []
    if (!rawItems.length) {
      resultItems.replaceChildren()
      resultItems.hidden = true
      resultToggleAllBtn.hidden = true
      return
    }
    const sorted = [...rawItems].sort((a, b) => itemResultPriority(a) - itemResultPriority(b))
    const visible = resultExpanded ? sorted : sorted.slice(0, INITIAL_VISIBLE_RESULT_ITEMS)
    resultItems.replaceChildren(...visible.map((item) => {
      const row = el(doc, "div", "jdx-sync-result-row")
      const isPending = item.pdf.status === "failed" && Boolean(item.pdf.assetFileId) && Boolean(item.pdf.retryAssociationOnly)
      const isFailed = !isPending && (item.metadataStatus === "failed" || item.pdf.status === "failed")
      row.dataset.outcome = isFailed ? "error" : isPending ? "warning" : item.metadataStatus === "imported" ? "success" : "neutral"

      const main = el(doc, "div", "jdx-sync-result-row-main")
      const title = el(doc, "span", "jdx-sync-result-row-title")
      title.textContent = item.title || uiText('sync-workspace.untitled-paper')
      title.title = title.textContent
      main.append(title)

      const detailError = (item.pdf.status === "failed" && item.pdf.error)
        || (item.metadataStatus === "failed" && item.metadataError)
        || (item.pdf.status === "uploaded" && item.pdf.warning)
        || ""
      if (detailError) {
        const err = el(doc, "span", "jdx-sync-result-row-error")
        err.textContent = detailError
        main.append(err)
      } else if (item.collectionPaths.length > 0) {
        const sub = el(doc, "span", "jdx-sync-result-row-sub")
        sub.textContent = item.collectionPaths[0]!
        main.append(sub)
      }

      const badges = el(doc, "div", "jdx-sync-result-row-badges")
      const metaBadge = el(doc, "span", "jdx-sync-chip")
      if (isPending) {
        metaBadge.classList.add("jdx-sync-chip-warning")
        metaBadge.textContent = uiText('sync-workspace.awaiting-association')
      } else if (item.metadataStatus === "failed") {
        metaBadge.classList.add("jdx-sync-chip-error")
        metaBadge.textContent = uiText('document-results.failed')
      } else if (item.metadataStatus === "imported") {
        metaBadge.dataset.kind = "pdf"
        metaBadge.textContent = uiText('sync-workspace.imported')
      } else {
        metaBadge.dataset.kind = "meta-only"
        metaBadge.textContent = uiText('sync-workspace.skipped')
      }
      badges.append(metaBadge)

      if (item.pdf.status === "uploaded") {
        const pdfBadge = el(doc, "span", "jdx-sync-chip")
        pdfBadge.dataset.kind = "pdf"
        pdfBadge.textContent = uiText('sync-workspace.pdf-uploaded')
        badges.append(pdfBadge)
      } else if (item.pdf.status === "failed" && !isPending) {
        const pdfBadge = el(doc, "span", "jdx-sync-chip jdx-sync-chip-error")
        pdfBadge.textContent = uiText('sync-workspace.pdf-failed')
        badges.append(pdfBadge)
      }

      row.append(main, badges)
      return row
    }))
    resultItems.hidden = false
    if (sorted.length > INITIAL_VISIBLE_RESULT_ITEMS) {
      resultToggleAllBtn.hidden = false
      resultToggleAllBtn.textContent = resultExpanded
        ? uiText('sync-workspace.show-fewer-items')
        : uiText('sync-workspace.show-all-items-2', { value: formatNumber(sorted.length) })
    } else {
      resultToggleAllBtn.hidden = true
    }
  }

  const showRunning = (
    message: string,
    meta: Partial<SyncResultMeta> = {},
    progress?: { completed?: number; total?: number; currentTitle?: string },
  ) => {
    lastRenderedPreview = null
    lastRenderedUpload = null
    resultExpanded = false
    const route = [meta.sourceLabel, meta.targetLabel].filter(Boolean).join(" → ")
    setResultHeader("pending", meta.title || uiText('manager.syncing'), route || message, {
      targetFolderId: meta.targetFolderId,
    })
    if (resultProgress && resultProgressFill && resultProgressText) {
      resultProgress.hidden = false
      const total = progress?.total ?? 0
      const completed = progress?.completed ?? 0
      if (total > 0) {
        const pct = Math.max(4, Math.min(100, Math.round((completed / total) * 100)))
        resultProgress.dataset.indeterminate = "false"
        resultProgressFill.style.width = `${pct}%`
        resultProgressText.textContent = [
          `${formatNumber(completed)} / ${formatNumber(total)}`,
          progress?.currentTitle,
        ].filter(Boolean).join(" · ")
      } else {
        resultProgress.dataset.indeterminate = "true"
        resultProgressFill.style.width = ""
        resultProgressText.textContent = message
      }
    }
    if (resultPills) resultPills.replaceChildren()
    if (resultPendingNote) { resultPendingNote.hidden = true; resultPendingNote.textContent = "" }
    if (resultItems) { resultItems.replaceChildren(); resultItems.hidden = true }
    if (resultToggleAllBtn) resultToggleAllBtn.hidden = true
    if (resultRawDetails) resultRawDetails.open = false
    if (migrationStatus) {
      migrationStatus.textContent = [message, route].filter(Boolean).join("\n")
      migrationStatus.dataset.kind = "idle"
    }
  }

  const showPreview = (preview: ZoteroCollectionUploadPreview, meta: SyncResultMeta) => {
    lastRenderedPreview = { preview, meta }
    lastRenderedUpload = null
    resultExpanded = false
    const now = meta.timestamp || new Date().toISOString()
    const route = [meta.sourceLabel || preview.collectionName, meta.targetLabel].filter(Boolean).join(" → ")
    setResultHeader("success", meta.title || uiText('manager.collection-preview'), route, {
      timestamp: now,
      targetFolderId: meta.targetFolderId,
    })
    if (resultProgress) resultProgress.hidden = true
    if (resultPendingNote) { resultPendingNote.hidden = true; resultPendingNote.textContent = "" }
    if (resultPills) {
      resultPills.replaceChildren(
        makePill(uiText('sync-workspace.uploadable'), preview.totalCount, preview.totalCount > 0 ? "positive" : "neutral"),
        makePill(uiText('sync-workspace.with-pdf'), preview.pdfCount, "neutral"),
        ...(preview.subcollectionCount > 0 ? [makePill(uiText('sync-workspace.subcollections'), preview.subcollectionCount, "neutral")] : []),
        ...(preview.skippedCount > 0 ? [makePill(uiText('sync-workspace.skipped-2'), preview.skippedCount, "warning")] : []),
      )
    }
    renderPreviewItems()
    if (resultRawDetails) resultRawDetails.open = false
    if (migrationStatus) {
      migrationStatus.textContent = [
        uiText('sync-workspace.collection', { collectionName: preview.collectionName }),
        uiText('sync-workspace.uploadable-items', { value: formatNumber(preview.totalCount) }),
        uiText('sync-workspace.items-with-pdf', { value: formatNumber(preview.pdfCount) }),
        ...(preview.subcollectionCount > 0 ? [uiText('sync-workspace.subcollections-2', { value: formatNumber(preview.subcollectionCount) })] : []),
        uiText('sync-workspace.skipped-beforehand', { value: formatNumber(preview.skippedCount) }),
      ].join("\n")
      migrationStatus.dataset.kind = "success"
    }
  }

  const showUploadResult = (result: SyncUploadResultData, meta: SyncResultMeta) => {
    lastRenderedPreview = null
    lastRenderedUpload = { result, meta }
    resultExpanded = false
    const now = meta.timestamp || new Date().toISOString()
    const importedCount = Number(result.importedCount ?? 0)
    const skippedCount = Number(result.skippedCount ?? 0)
    const failedCount = Number(result.failedCount ?? 0)
    const pdfUploadedCount = Number(result.pdfUploadedCount ?? 0)
    const pdfSkippedCount = Number(result.pdfSkippedCount ?? 0)
    const pdfFailedCount = Number(result.pdfFailedCount ?? 0)
    const pendingCount = Number(result.pdfAssociationPendingCount ?? 0)
    const hasErrors = failedCount > 0 || pdfFailedCount > 0
    const tone: "success" | "warning" | "error" = hasErrors && importedCount === 0 && pdfUploadedCount === 0
      ? "error"
      : hasErrors || pendingCount > 0
        ? "warning"
        : "success"

    const route = [meta.sourceLabel, meta.targetLabel].filter(Boolean).join(" → ")
    setResultHeader(tone, meta.title || uiText('sync-workspace.sync-result'), route, {
      timestamp: now,
      targetFolderId: meta.targetFolderId,
    })

    if (resultProgress) resultProgress.hidden = true
    if (resultPills) {
      const pills: HTMLElement[] = [
        makePill(uiText('sync-workspace.imported-2'), importedCount, importedCount > 0 ? "positive" : "neutral"),
        makePill(uiText('sync-workspace.skipped-3'), skippedCount, "neutral"),
        ...(failedCount > 0 ? [makePill(uiText('sync-workspace.failed-3'), failedCount, "error")] : []),
        ...(pdfUploadedCount > 0 || pdfFailedCount > 0 || pdfSkippedCount > 0
          ? [makePill(uiText('sync-workspace.pdfs-uploaded'), pdfUploadedCount, pdfUploadedCount > 0 ? "positive" : "neutral")]
          : []),
        ...(pdfFailedCount > 0 ? [makePill(uiText('sync-result.pdfs-failed'), pdfFailedCount, "error")] : []),
        ...(pendingCount > 0 ? [makePill(uiText('sync-workspace.awaiting-association-2'), pendingCount, "warning")] : []),
      ]
      resultPills.replaceChildren(...pills)
    }

    if (resultPendingNote) {
      if (pendingCount > 0) {
        resultPendingNote.hidden = false
        resultPendingNote.textContent = uiText('sync-workspace.pdfs-are-saved-on-jadense-awaiting-folder', { value: formatNumber(pendingCount) })
      } else {
        resultPendingNote.hidden = true
        resultPendingNote.textContent = ""
      }
    }

    renderUploadItems()
    if (resultRawDetails) resultRawDetails.open = false
    const summaryText = formatJadenseSyncResult(result)
    if (migrationStatus) {
      migrationStatus.textContent = route ? `${route}\n${summaryText}` : summaryText
      migrationStatus.dataset.kind = hasErrors ? "error" : "success"
    }

    latestResultSummary = {
      syncedAt: now,
      label: hasErrors
        ? (importedCount > 0 || pdfUploadedCount > 0 ? uiText('sync-workspace.partially-synced') : uiText('sync-workspace.sync-failed'))
        : uiText('sync-workspace.sync-complete'),
      tone: hasErrors ? (importedCount > 0 ? "warning" : "error") : "positive",
      note: [
        formatFreshness(now),
        uiText('sync-workspace.imported-skipped-3', { formatNumber: formatNumber(importedCount), formatNumber2: formatNumber(skippedCount), value: pdfUploadedCount > 0 ? uiText('sync-workspace.pdfs-2', { formatNumber: formatNumber(pdfUploadedCount) }) : "" }),
      ].filter(Boolean).join(" · "),
    }
    if (latestSnapshot) renderOverview(latestSnapshot)
  }

  const showError = (message: string, meta: Partial<SyncResultMeta> = {}) => {
    lastRenderedPreview = null
    lastRenderedUpload = null
    resultExpanded = false
    const now = meta.timestamp || new Date().toISOString()
    const route = [meta.sourceLabel, meta.targetLabel].filter(Boolean).join(" → ")
    setResultHeader("error", meta.title || uiText('sync-workspace.sync-failed-2'), route || message, {
      timestamp: now,
      targetFolderId: meta.targetFolderId,
    })
    if (resultProgress) resultProgress.hidden = true
    if (resultPills) resultPills.replaceChildren()
    if (resultPendingNote) {
      resultPendingNote.hidden = false
      resultPendingNote.textContent = message
    }
    if (resultItems) { resultItems.replaceChildren(); resultItems.hidden = true }
    if (resultToggleAllBtn) resultToggleAllBtn.hidden = true
    if (resultRawDetails) resultRawDetails.open = false
    if (migrationStatus) {
      migrationStatus.textContent = message
      migrationStatus.dataset.kind = "error"
    }
  }

  const clearResult = () => {
    lastRenderedPreview = null
    lastRenderedUpload = null
    resultExpanded = false
    if (resultCard) resultCard.hidden = true
  }

  /** 断开连接或切换账号时清空本会话临时同步反馈与结果，防止残留旧账号状态。 */
  const resetSessionState = () => {
    latestResultSummary = null
    latestResultFolderId = ""
    clearResult()
    closeEditor(false)
    setLinksStatus("", "idle")
    if (migrationStatus) {
      migrationStatus.textContent = ""
      migrationStatus.dataset.kind = "idle"
    }
  }

  // 事件绑定
  openConnectionBtn?.addEventListener("click", () => actions.onOpenConnection())
  openFavoritesBtn?.addEventListener("click", () => actions.onOpenJadenseFavorites(latestSnapshot?.defaultFolderId || undefined))
  resultOpenFolderBtn?.addEventListener("click", () => actions.onOpenJadenseFavorites(latestResultFolderId || undefined))
  resultClearBtn?.addEventListener("click", () => clearResult())
  resultToggleAllBtn?.addEventListener("click", () => {
    resultExpanded = !resultExpanded
    if (lastRenderedPreview) renderPreviewItems()
    else if (lastRenderedUpload) renderUploadItems()
  })

  syncAllBtn?.addEventListener("click", () => actions.onSyncAll())
  stopSyncBtn?.addEventListener("click", () => actions.onStopSync())
  addLinkBtn?.addEventListener("click", () => openEditor({ kind: "new" }, addLinkBtn))
  emptyAddBtn?.addEventListener("click", () => openEditor({ kind: "new" }, emptyAddBtn))
  emptyBindCurrentBtn?.addEventListener("click", () => {
    if (!latestSnapshot || !latestSnapshot.currentZoteroCollectionKey) return
    const zoteroColl = latestSnapshot.zoteroCollections.find(item => item.storageKey === latestSnapshot!.currentZoteroCollectionKey)
    const targetFolder = latestSnapshot.jadenseFolders.find(folder => folder.id === latestSnapshot!.defaultFolderId)
      ?? latestSnapshot.jadenseFolders.find(folder => folder.isDefault)
      ?? latestSnapshot.jadenseFolders[0]
    if (!zoteroColl || !targetFolder) return
    actions.onSaveLink({
      zoteroLibraryID: zoteroColl.libraryID,
      zoteroLibraryName: zoteroColl.libraryName,
      zoteroCollectionKey: zoteroColl.collectionKey,
      zoteroCollectionID: zoteroColl.collectionID,
      zoteroCollectionName: zoteroColl.name,
      zoteroCollectionPath: zoteroColl.path,
      jadenseFolderId: targetFolder.id,
      jadenseFolderName: targetFolder.name,
      jadenseFolderPath: formatFavoriteFolderPath(targetFolder),
      includePdf: latestSnapshot.includePdfDefault,
    })
  })

  zoteroSelect?.onChange(() => updateEditorNoticeAndButtons())
  jadenseSelect?.onChange(() => updateEditorNoticeAndButtons())

  useCurrentBtn?.addEventListener("click", () => {
    if (!latestSnapshot?.currentZoteroCollectionKey) return
    zoteroSelect?.setValue(latestSnapshot.currentZoteroCollectionKey)
    updateEditorNoticeAndButtons()
  })

  editorCancelBtn?.addEventListener("click", () => closeEditor(true))
  editorHost?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    event.preventDefault()
    closeEditor(true)
  })
  // 若下拉弹层处于打开态，select.ts 会先消费 Escape 并 preventDefault；否则任何焦点下按 Escape 均可收起内联编辑器。
  const onDocumentKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || !editorMode || section.hidden) return
    event.preventDefault()
    closeEditor(true)
  }
  doc.addEventListener("keydown", onDocumentKeyDown)

  editorSaveBtn?.addEventListener("click", () => {
    if (!latestSnapshot || !editorMode) return
    const selectedZoteroKey = zoteroSelect?.getValue() ?? ""
    const selectedJadenseId = jadenseSelect?.getValue() ?? ""
    if (!selectedZoteroKey || !selectedJadenseId) return
    const editLinkId = editorMode.kind === "edit" ? editorMode.linkId : null
    const existingLink = editLinkId
      ? latestSnapshot.links.find(link => link.id === editLinkId)
      : undefined
    const matchedZotero = latestSnapshot.zoteroCollections.find(item => item.storageKey === selectedZoteroKey)
    const matchedJadense = latestSnapshot.jadenseFolders.find(folder => folder.id === selectedJadenseId)

    let zoteroLibraryID: string | number
    let zoteroLibraryName: string
    let zoteroCollectionKey: string
    let zoteroCollectionID: string | number | null
    let zoteroCollectionName: string
    let zoteroCollectionPath: string

    if (matchedZotero) {
      zoteroLibraryID = matchedZotero.libraryID
      zoteroLibraryName = matchedZotero.libraryName
      zoteroCollectionKey = matchedZotero.collectionKey
      zoteroCollectionID = matchedZotero.collectionID
      zoteroCollectionName = matchedZotero.name
      zoteroCollectionPath = matchedZotero.path
    } else if (existingLink && zoteroCollectionStorageKey(existingLink.zoteroLibraryID, existingLink.zoteroCollectionKey) === selectedZoteroKey) {
      zoteroLibraryID = existingLink.zoteroLibraryID
      zoteroLibraryName = existingLink.zoteroLibraryName
      zoteroCollectionKey = existingLink.zoteroCollectionKey
      zoteroCollectionID = existingLink.zoteroCollectionID
      zoteroCollectionName = existingLink.zoteroCollectionName
      zoteroCollectionPath = existingLink.zoteroCollectionPath
    } else {
      return
    }

    const draft: CollectionSyncLinkDraft = {
      ...(editorMode.kind === "edit" ? { id: editorMode.linkId } : {}),
      zoteroLibraryID,
      zoteroLibraryName,
      zoteroCollectionKey,
      zoteroCollectionID,
      zoteroCollectionName,
      zoteroCollectionPath,
      jadenseFolderId: selectedJadenseId,
      jadenseFolderName: matchedJadense?.name ?? existingLink?.jadenseFolderName ?? selectedJadenseId,
      jadenseFolderPath: matchedJadense
        ? formatFavoriteFolderPath(matchedJadense)
        : existingLink?.jadenseFolderPath,
      includePdf: Boolean(editorIncludePdf?.checked),
    }
    const editing = editorMode
    const saved = actions.onSaveLink(draft)
    if (typeof saved === "object") {
      if (editorSaveBtn) editorSaveBtn.disabled = true
      void saved.then(ok => {
        if (editorMode !== editing) return
        if (ok) closeEditor(true)
        else updateEditorNoticeAndButtons()
      }, () => { if (editorMode === editing) updateEditorNoticeAndButtons() })
    } else if (saved !== false) closeEditor(true)
  })

  editorDeleteBtn?.addEventListener("click", () => {
    if (editorMode?.kind !== "edit") return
    const editing = editorMode
    const removed = actions.onDeleteLink(editing.linkId)
    const finish = (ok: boolean | void) => {
      if (editorMode !== editing) return
      if (ok === false) { updateEditorNoticeAndButtons(); return }
      closeEditor(false)
      addLinkBtn?.focus()
    }
    if (typeof removed === "object") {
      if (editorDeleteBtn) editorDeleteBtn.disabled = true
      void removed.then(finish, () => finish(false))
    } else finish(removed)
  })

  linkList?.addEventListener("click", (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>("button[data-link-action]")
    if (!button || button.disabled) return
    const actionName = button.dataset.linkAction
    const linkId = button.dataset.linkId ?? ""
    if (!linkId) return
    if (actionName === "sync") {
      actions.onSyncLink(linkId)
    } else if (actionName === "preview") {
      actions.onPreviewLink(linkId)
    } else if (actionName === "edit") {
      if (editorMode?.kind === "edit" && editorMode.linkId === linkId) closeEditor(true)
      else openEditor({ kind: "edit", linkId }, button)
    } else if (actionName === "open") {
      const link = latestSnapshot?.links.find(item => item.id === linkId)
      if (link) actions.onOpenJadenseFavorites(link.jadenseFolderId)
    }
  })

  const setHostUnavailable = () => {
    for (const btn of [openFavoritesBtn, openConnectionBtn, syncAllBtn, stopSyncBtn, addLinkBtn, emptyAddBtn, emptyBindCurrentBtn, editorSaveBtn, editorDeleteBtn]) {
      if (btn) btn.disabled = true
    }
    zoteroSelect?.setDisabled(true)
    jadenseSelect?.setDisabled(true)
  }

  return {
    render,
    setLinksStatus,
    showRunning,
    showPreview,
    showUploadResult,
    showError,
    clearResult,
    resetSessionState,
    openEditorForNew: () => openEditor({ kind: "new" }, addLinkBtn),
    closeEditor: () => closeEditor(false),
    setHostUnavailable,
    destroy: () => {
      doc.removeEventListener("keydown", onDocumentKeyDown)
      zoteroSelect?.destroy()
      jadenseSelect?.destroy()
    },
  }
}
