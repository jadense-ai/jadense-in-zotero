import { preloadAccountCredential } from './zotero/account-credential'
import { preloadSubscriptionCredentials } from './zotero/subscription-credential'
import { preloadByokCredentials } from './zotero/byok-credential'
import { clearLoginCache, initializeLoginCache } from './zotero/login-manager'
import { menuSelection } from './zotero/library-selection'
import { authorizeJadenseAccount, startAccountAuthorizationRuntime, stopAccountAuthorizationRuntime } from "./zotero/account-authorization"
import { cancelAllSubscriptionAuthorizations } from "./zotero/subscription-auth"
import { disconnectWithStatus } from "./zotero/ui/account-connection"
import { startOptionalFeatures, stopOptionalFeatures } from '@/zotero/optional-features'
import { startSettingsRuntime, stopSettingsRuntime } from '@/zotero/settings-runtime'
import { startCloud, stopCloud } from '@/cloud/runtime'
import { startMcp, stopMcp } from '@/mcp/runtime'
import { initializeSettingsStore, stopSettingsStore } from '@/zotero/settings-store'
import { initializeLocalRecords, localRecords, stopLocalRecords } from '@/zotero/local-records'
import { PdfUploadAttempts } from '@/sync/pdf-upload-attempts'
import { migrateTranslationConfiguration } from './zotero/translation-config-migration'
import { readByokMetadata, byokSettingsMigration, migrateAutoFollowChatModel100, migrateChatDefault0610 } from './zotero/ai-settings'
import { lifecycleTrace } from './zotero/lifecycle-diagnostics'
import { openLineageWindow, closeLineageWindow } from './zotero/lineage-window'
import { selectedLineageCollectionIDs, selectedLineageIDs } from './zotero/lineage-local'
import { selectedClassificationIDs } from './zotero/classification'
import { openClassificationWindow, closeClassificationWindow } from './zotero/classification-window'
import { closeItemManagementWindows, openItemManagementWindow } from './zotero/item-management-window'
import { itemManagementInvocation, openItemManagementSession, startItemManagement, stopItemManagement } from './zotero/item-management/controller'
import { captureStandalonePDFs, stopAttachmentManagement } from './zotero/item-management/attachments'
import { startItemExports, stopItemExports } from './zotero/item-management/exports'
import type { ItemRef } from './item-management/model'
import { closeChatHistoryWindow } from './zotero/chat-history-window'
declare const __JADENSE_BUILD_ID__: string
import { saveDiagnosticExport } from './zotero/diagnostics-panel'
import { analysisHistoryStore, stopAnalysisHistoryStore } from './zotero/analysis-history-store'
import { analysisRuntime, stopAnalysisRuntime } from './zotero/analysis-runtime'
import { diagnostics, stopDiagnostics } from "@/zotero/diagnostics"
import { startTelemetryRuntime, stopTelemetryRuntime } from "@/zotero/telemetry-runtime"
import { installedPluginVersion } from "@/zotero/manager-help"
import { chatRuntime, stopChatRuntime } from "@/zotero/chat-runtime"
import { chatDocuments, stopChatDocuments } from './zotero/chat-documents'
/** 插件生命周期与原生入口；就绪后固定会话语言，停止时清理窗口和宿主注册。 */
import { initializeUiLocale, uiText } from "@/zotero/ui-preferences"
import {
  previewSelectedCollectionUpload,
  pushSelectedCollectionToJadense,
  pushSelectedItemsToJadense,
  readCollectionUploadIncludePdfDefault,
  readConnection,
  refreshFavoriteFoldersCache,
  saveCollectionUploadIncludePdfDefault,
  type ZoteroLike,
} from "@/zotero/runtime"
import {
  openPreferencesPane,
  registerPreferencesPane,
  unregisterPreferencesPane,
  type BootstrapPluginContext,
} from "@/zotero/native-preferences"
import {
  registerNativeMenus,
  unregisterNativeMenus,
} from "@/zotero/native-menus"
import {
  registerSyncPanel,
  unregisterSyncPanel,
} from "@/zotero/sync-panel"
import {
  openManagerWindow,
  closeManagerWindow,
  type ManagerSection,
  type ZoteroManagerWindow,
} from "@/zotero/manager-window"
import { registerReaderTools, type ReaderAction } from "@/zotero/reader-tools"
import { registerReaderFigureTools } from "@/zotero/reader-figure-tools"
import { registerReaderOutlineTranslation } from "@/zotero/reader-outline-translation"
import { PDFOutlineTranslation } from "@/zotero/pdf-outline-translation"
import { documentJobs, stopDocumentJobs } from "@/zotero/document-jobs"
import { pdfTranslationJobs, stopPDFTranslationJobs } from "@/zotero/pdf-translation-jobs"
import { translateReaderSelection } from "@/zotero/reader-translation"
import { formatJadenseSyncResult } from "@/zotero/sync-result"
import {
  registerChromeContent,
  ensureJadenseLocalization,
  unregisterChromeContent,
  type JadenseMainWindow,
} from "@/zotero/chrome-registration"

declare const Zotero: ZoteroLike & {
  debug?: (message: string) => void
  getMainWindow?: () => Window & typeof globalThis
  uiReadyPromise?: Promise<unknown>
}

type BootstrapData = {
  id?: string
  rootURI?: string
  resourceURI?: { spec?: string }
}

const DEFAULT_PLUGIN_ID = "jadense-in-zotero@jadense.cn"
const SMOKE_OPEN_MANAGER_PREF = "extensions.jadenseInZotero.smokeOpenManager"

let pluginContext: BootstrapPluginContext = {
  pluginID: DEFAULT_PLUGIN_ID,
  rootURI: "",
}
let registeredMenuIDs: string[] = []
let registeredPreferencesPaneID: string | null = null
let registeredSyncPanelID: string | null = null
let registeredChromeContent: ReturnType<typeof registerChromeContent> = null
let smokeManagerOpened = false
let unregisterReaderTools: (() => void) | null = null
let unregisterReaderFigureTools: (() => void) | null = null
let unregisterReaderOutlineTranslation: (() => void) | null = null
let lifecycleGeneration = 0
let stopped = false
let cancelStartupWait: (() => void) | undefined

function smokeRequested() {
  try {
    return Zotero?.Prefs?.get(SMOKE_OPEN_MANAGER_PREF, true) === true
  } catch {
    return false
  }
}

function log(message: string) {
  try { Zotero?.debug?.(`[Jadense in Zotero] ${message}`) } catch { /* 可选日志不可阻断生命周期。 */ }
}

function recordInitializationError(stage: string, error: unknown) {
  const trace = lifecycleTrace(Zotero, 'initialization', stage); trace.fail(error, stage); trace.end('error')
}

function mainWindow() {
  return Zotero?.getMainWindow?.() ?? null
}

function loadLocalizationIntoWindow(win: JadenseMainWindow | null | undefined) {
  try {
    if (!ensureJadenseLocalization(win)) {
      log("Zotero main window Fluent loader was unavailable.")
      return
    }
    log("localization loaded")
  } catch (error) {
    recordInitializationError('localization_failed', error)
  }
}

function loadLocalizationIntoOpenWindows() {
  const windows = Zotero?.getMainWindows?.() ?? []
  const current = mainWindow()
  const seen = new Set<Window & typeof globalThis>()
  for (const win of windows) seen.add(win)
  if (current) seen.add(current)
  for (const win of seen) loadLocalizationIntoWindow(win)
}

function rootUriFromData(data: BootstrapData) {
  return data.rootURI ?? data.resourceURI?.spec ?? ""
}

/** Zotero 10 会在 collection tree 完成前调用插件 startup；窗口 UI 必须等到宿主明确就绪。 */
async function waitForMainWindowUi(active: () => boolean) {
  let cancel!: () => void
  const cancelled = new Promise<void>(resolve => { cancel = resolve })
  cancelStartupWait = cancel
  let slow = false
  const timer = setTimeout(() => { if (active()) { slow = true; log('host_wait_slow') } }, 10000)
  let removeLoad = () => {}
  try {
    await Promise.race([Promise.resolve(Zotero.uiReadyPromise).catch(() => undefined), cancelled])
    if (!active()) return
    const win = mainWindow()
    if (win?.document.readyState === 'loading') await Promise.race([new Promise<void>(resolve => {
      const loaded = () => resolve(); win.addEventListener('load', loaded, { once: true }); removeLoad = () => win.removeEventListener('load', loaded)
    }), cancelled])
  } finally { clearTimeout(timer); removeLoad(); if (cancelStartupWait === cancel) cancelStartupWait = undefined }
  return slow
}

function alertUser(message: string) {
  mainWindow()?.alert(message)
}

async function runCommand(operation: () => Promise<unknown>) {
  try {
    const result = await operation()
    alertUser(uiText('bootstrap.upload-completed', { value: formatJadenseSyncResult(result) }))
  } catch (error) {
    alertUser(error instanceof Error ? error.message : uiText('bootstrap.upload-failed'))
  }
}

async function runCollectionUploadFlow(win: Window & typeof globalThis, selectedCollections: unknown[]) {
  try {
    const preview = await previewSelectedCollectionUpload(Zotero, { selectedCollections })
    if (preview.totalCount === 0) {
      const skippedText = preview.skippedCount > 0
        ? uiText('bootstrap.items-were-skipped-because-required-metadata-was', { skippedCount: preview.skippedCount })
        : ""
      alertUser(uiText('bootstrap.and-its-subcollections-contain-no-uploadable-zotero', { collectionName: preview.collectionName, skippedText }))
      return
    }
    const shouldContinue = win.confirm(
      [
        uiText('bootstrap.upload-metadata-for-zotero-items-in-and', { collectionName: preview.collectionName, totalCount: preview.totalCount }),
        preview.skippedCount > 0 ? uiText('bootstrap.items-with-missing-required-metadata-will-be', { skippedCount: preview.skippedCount }) : null,
      ].filter(Boolean).join("\n"),
    )
    if (!shouldContinue) return
    const pdfDefault = readCollectionUploadIncludePdfDefault(Zotero)
    const includePdf = win.confirm(
      uiText('bootstrap.also-upload-readable-local-pdf-attachments', { value: pdfDefault ? uiText('bootstrap.metadata-pdf') : uiText('bootstrap.metadata-only') }),
    )
    await saveCollectionUploadIncludePdfDefault(Zotero, includePdf)
    await runCommand(() => pushSelectedCollectionToJadense(Zotero, { includePdf, selectedCollections }))
  } catch (error) {
    alertUser(error instanceof Error ? error.message : uiText('bootstrap.collection-upload-failed'))
  }
}

// 启动/配置完成后静默预热收藏夹缓存:面板打开即有数据,失败只进日志不打断用户。
function warmFavoriteFoldersCache() {
  try {
    if (!readConnection(Zotero).token) return
    void Promise.resolve(refreshFavoriteFoldersCache(Zotero)).catch((error: unknown) => {
      if (!stopped) recordInitializationError('favorite_cache_failed', error)
    })
  } catch (error) {
    recordInitializationError('favorite_cache_failed', error)
  }
}

function openManager(section: ManagerSection = "chat", action?: ReaderAction, focusChatModel = false) {
  const win = mainWindow()
  if (!win) {
    log("Main window was unavailable for opening the manager.")
    return false
  }
  return openManagerWindow({
    zotero: Zotero,
    win: win as ZoteroManagerWindow,
    context: pluginContext,
    section,
    action,
    focusChatModel,
  })
}

function configureConnection() {
  const win = mainWindow()
  if (!win) {
    log("Main window was unavailable for configuration.")
    return
  }
  if (openManager("settings-connection")) return
  if (openPreferencesPane(Zotero, win)) return
  void authorizeJadenseAccount(Zotero).then(warmFavoriteFoldersCache).catch(error =>
    alertUser(error instanceof Error ? error.message : uiText('bootstrap.authorization-did-not-finish')))
}

function registerMenus() {
  if (registeredMenuIDs.length) return
  try {
    registeredMenuIDs = registerNativeMenus(Zotero, pluginContext.pluginID, {
      openManager: () => {
        openManager()
      },
      configureConnection,
      classifySelectedItems: (event, context) => {
        const { win, items } = menuSelection(Zotero, event, context)
        openClassificationWindow(Zotero, win, selectedClassificationIDs(Zotero, items), () => { openManager('settings-features', undefined, true) })
      },
      canClassifySelectedItems: (event, context) => selectedClassificationIDs(Zotero, menuSelection(Zotero, event, context).items).length > 0,
      openLineage: (seed, event, context) => {
        const { win, items, collections } = menuSelection(Zotero, event, context)
        const ids = seed === 'item' ? selectedLineageIDs(Zotero, items) : seed === 'collection' ? selectedLineageCollectionIDs(Zotero, collections) : []
        openLineageWindow(Zotero, win, ids)
      },
      canOpenLineage: (seed, event, context) => {
        const { items, collections } = menuSelection(Zotero, event, context)
        return seed === 'item' ? selectedLineageIDs(Zotero, items).length > 0 : selectedLineageCollectionIDs(Zotero, collections).length > 0
      },
      inspectItems: {
        onShowing: (event, context) => {
          const { main, refs } = itemManagementInvocation(Zotero, event, context)
          context.setEnabled?.(Boolean(refs.length || captureStandalonePDFs(main, context.items).length))
        },
        onCommand: (event, context) => {
          const { main, refs } = itemManagementInvocation(Zotero, event, context)
          const standalonePDFs = captureStandalonePDFs(main, context.items)
          if (refs.length || standalonePDFs.length) openItemInspection(main, refs, { standalonePDFs })
        },
      },
      inspectCollections: {
        onShowing: (event, context) => context.setEnabled?.(itemManagementInvocation(Zotero, event, context).collections.length > 0),
        onCommand: (event, context) => {
          const { main, collections } = itemManagementInvocation(Zotero, event, context)
          if (collections.length) openItemInspection(main, [], { collections })
        },
      },
      exportDiagnostics: () => { void exportDiagnostics() },
      exportSelectedItems: (event, context) => {
        const { items } = menuSelection(Zotero, event, context)
        void runCommand(() => pushSelectedItemsToJadense(Zotero, {
          includePdf: readCollectionUploadIncludePdfDefault(Zotero), selectedItems: items,
        }))
      },
      exportSelectedCollection: (event, context) => {
        const { win, collections } = menuSelection(Zotero, event, context)
        if (win) void runCollectionUploadFlow(win, collections)
      },
      disconnect: () => {
        void disconnectWithStatus(Zotero).then(alertUser).catch(error =>
          alertUser(error instanceof Error ? error.message : uiText('bootstrap.disconnect-failed')))
      },
    })
    if (registeredMenuIDs.length === 0) {
      log("Zotero MenuManager was unavailable.")
    }
  } catch (error) {
    recordInitializationError('menu_registration_failed', error)
  }
}

function openItemInspection(main: ZoteroManagerWindow | undefined, refs: ItemRef[], options: Parameters<typeof openItemManagementSession>[3]) {
  if (!main?.openDialog) return
  const session = openItemManagementSession(Zotero, main, refs, options)
  try {
    if (!openItemManagementWindow(Zotero, main, session)) session.dispose()
  } catch (error) {
    session.dispose()
    recordInitializationError('item_management_window_failed', error)
  }
}

function unregisterMenus() {
  unregisterNativeMenus(Zotero, registeredMenuIDs, pluginContext.pluginID)
  registeredMenuIDs = []
}

/** 工具菜单直接导出安全投影，不依赖工作台页面成功加载。 */
async function exportDiagnostics() {
  const win = mainWindow()
  if (!win) return
  try {
    const store = diagnostics(Zotero)!
    await store.ready
    await saveDiagnosticExport(win, store.export())
  } catch {
    win.alert(uiText('bootstrap.could-not-export-diagnostics-use-debug-output'))
  }
}

async function startup(data: BootstrapData = {}) {
  const generation = ++lifecycleGeneration; stopped = false
  const active = () => !stopped && generation === lifecycleGeneration
  pluginContext = { pluginID: data.id?.trim() || DEFAULT_PLUGIN_ID, rootURI: rootUriFromData(data) }
  // 先补齐当前可用主窗口的 Web API，诊断在就绪之后初始化；等待过程保留原生日志。
  const startedAt = new Date().toISOString()
  log('initialization:wait_host')
  const slowHost = await waitForMainWindowUi(active)
  if (!active()) return
  const windowRuntime = mainWindow() as unknown as Record<string, unknown> | null
  const backgroundRuntime = globalThis as unknown as Record<string, unknown>
  if (windowRuntime) for (const name of ["AbortController", "AbortSignal", "DOMException", "TextDecoder", "TextEncoder", "URL", "URLSearchParams", "crypto", "structuredClone", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "atob", "btoa"]) {
    if (backgroundRuntime[name] !== undefined) continue
    const value = windowRuntime[name]
    backgroundRuntime[name] = typeof value === "function" && ["structuredClone", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "atob", "btoa"].includes(name) ? value.bind(windowRuntime) : value
  }

  const collector = (() => { try { return diagnostics(Zotero) } catch { return undefined } })()
  if (collector) {
    collector.environment = { zotero: String((Zotero as unknown as { version?: string }).version ?? 'unknown'), os: String((windowRuntime?.navigator as Navigator | undefined)?.platform ?? 'unknown'), plugin: 'unknown' }
    collector.environment.build = typeof __JADENSE_BUILD_ID__ === 'string' ? __JADENSE_BUILD_ID__ : 'development'
    void installedPluginVersion(pluginContext.pluginID).then(version => { if (active()) collector.environment.plugin = version }).catch(() => undefined)
  }
  const trace = lifecycleTrace(Zotero, 'initialization', 'startup', 'background', startedAt)
  if (slowHost) trace.event('host_wait_slow')
  trace.event('host_ready')
  let degraded = false
  const step = async (stage: string, run: () => unknown) => {
    if (!active()) return
    trace.event(stage)
    try { await run() } catch (error) { degraded = true; trace.fail(error, stage, 'STARTUP_COMPONENT_FAILED') }
  }
  await step('chrome_registration', () => {
    registeredChromeContent = registerChromeContent(pluginContext.rootURI)
    if (!registeredChromeContent) throw Object.assign(new Error('Chrome content unavailable'), { code: 'CHROME_UNAVAILABLE' })
  })
  await step('settings_storage', async () => {
    initializeLoginCache(Zotero)
    const state = await initializeSettingsStore(Zotero, { migrations: [byokSettingsMigration(Zotero)] })
    if (state !== 'ready') throw new Error('SETTINGS_STORAGE_UNAVAILABLE')
    await Promise.allSettled([
      preloadAccountCredential(Zotero),
      preloadSubscriptionCredentials(Zotero),
      preloadByokCredentials(Zotero, readByokMetadata(Zotero).providers.map(provider => provider.credentialRef)),
    ])
    await migrateTranslationConfiguration(Zotero)
    await migrateChatDefault0610(Zotero, typeof __JADENSE_BUILD_ID__ === 'string' ? __JADENSE_BUILD_ID__ : '')
    await migrateAutoFollowChatModel100(Zotero, typeof __JADENSE_BUILD_ID__ === 'string' ? __JADENSE_BUILD_ID__ : '')
  })
  await step('locale', () => { initializeUiLocale(Zotero); loadLocalizationIntoOpenWindows() })
  await step('telemetry', () => { startTelemetryRuntime(Zotero, { pluginID: pluginContext.pluginID }) })
  await step('settings_runtime', () => { startAccountAuthorizationRuntime(Zotero); startSettingsRuntime(Zotero) })
  await step('webdav', () => startCloud(Zotero))
  await step('item_management', () => { startItemManagement(Zotero) })
  await step('local_records', async () => {
    await initializeLocalRecords(Zotero)
    if (localRecords(Zotero)?.status !== 'ready') throw new Error('LOCAL_RECORDS_UNAVAILABLE')
    await new PdfUploadAttempts(Zotero).ready
  })
  await step('local_mcp', () => startMcp(Zotero,active))
  await step('item_exports', () => startItemExports(Zotero).ready)
  await step('menus', () => { registerMenus(); if (!registeredMenuIDs.length) throw new Error('Menus unavailable') })
  await step('preferences', async () => {
    const id = await registerPreferencesPane(Zotero, pluginContext)
    if (!active()) { unregisterPreferencesPane(Zotero, id); return }
    registeredPreferencesPaneID = id
    if (!id) throw new Error('Preferences unavailable')
  })
  await step('native_panel', () => {
    registeredSyncPanelID = registerSyncPanel(Zotero, pluginContext, {
      openTranslationHistory: () => { openManager('translations') }, openManager: () => { openManager() },
      openConnection: configureConnection,
      openUploadDestination: () => { openManager('migrate-sync') },
    })
    if (!registeredSyncPanelID) throw new Error('Native panel unavailable')
  })
  await step('document_runtime', () => {
    const jobs = documentJobs(Zotero)
    // 异步存储加载不能延迟 Reader 入口注册；失败仍有诊断。
    void jobs.ready.catch(error => { if (active()) { const failure = lifecycleTrace(Zotero, 'initialization', 'document_restore'); failure.fail(error, 'document_restore_failed'); failure.end('error') } })
  })
  await step('chat_runtime', () => { chatDocuments(Zotero); chatRuntime(Zotero) })
  await step('analysis_runtime', () => {
    void analysisHistoryStore(Zotero).ready.catch(error => {
      if (active()) { const failure = lifecycleTrace(Zotero, 'initialization', 'analysis_history'); failure.fail(error, 'analysis_history_failed'); failure.end('error') }
    })
    // 恢复以前明确运行的任务；异步磁盘/网络恢复不阻塞 Reader 注册。
    void analysisRuntime(Zotero).restore().catch(error => {
      if (active()) { const failure = lifecycleTrace(Zotero, 'initialization', 'analysis_restore'); failure.fail(error, 'analysis_restore_failed'); failure.end('error') }
    })
  })
  // 服务在插件后台 realm 创建；先在设置安装后关闭窗口，任务仍须可执行。
  // 恢复记录中的运行意图，旧记录和用户暂停的任务只读展示。
  await step('pdf_runtime', () => {
    void pdfTranslationJobs(Zotero).initialize().catch(error => {
      if (active()) { const failure = lifecycleTrace(Zotero, 'initialization', 'pdf_restore'); failure.fail(error, 'pdf_restore_failed'); failure.end('error') }
    })
  })
  await step('reader_tools', () => {
    unregisterReaderTools = registerReaderTools(Zotero, pluginContext.pluginID, (action, hooks) => {
      if (action.kind === "translate") {
        const win = mainWindow()
        if (!win) throw new Error(uiText('bootstrap.the-zotero-window-is-unavailable-for-translation'))
        return translateReaderSelection({
          zotero: Zotero,
          action,
          fetchImpl: win.fetch.bind(win),
          onTextDelta: hooks?.onTranslationText,
          onProgress: hooks?.onTranslationProgress, signal: hooks?.signal,
        }).then((record) => ({ translation: record.result.text }))
      }
      openManager(action.kind === "analyze" || action.kind === "references" ? "analysis" : action.kind === "fullTranslate" ? "translations" : "chat", action)
    }, (section) => {
      if (!openManager(section)) throw new Error(uiText('bootstrap.could-not-open-jadense-workspace'))
    })
  })
  await step('reader_figures', () => {
    unregisterReaderFigureTools = registerReaderFigureTools(Zotero, pluginContext.pluginID, action => {
      if (!openManager('chat', action)) throw new Error(uiText('bootstrap.the-zotero-window-is-unavailable-for-image'))
    })
  })
  await step('reader_outline_translation', () => {
    const runtime = new PDFOutlineTranslation(Zotero, pluginContext.pluginID)
    try {
      const removeReader = registerReaderOutlineTranslation(Zotero, pluginContext.pluginID, runtime)
      unregisterReaderOutlineTranslation = () => {
        try { removeReader() } finally { runtime.dispose() }
      }
    } catch (error) {
      runtime.dispose()
      throw error
    }
  })
  if (!active()) { trace.event('startup_cancelled'); trace.end('cancelled'); return }
  await step('smoke', () => { if (active()) openManagerForSmoke() })
  if (!active()) { trace.end('cancelled'); return }
  warmFavoriteFoldersCache()
  await step('optional', () => startOptionalFeatures(Zotero))
  trace.event(degraded ? 'startup_degraded' : 'startup_complete'); trace.end(degraded ? 'error' : 'success')
  log(degraded ? 'startup_degraded' : 'startup_complete'); log('started')
}

async function shutdown() {
  stopped = true; lifecycleGeneration++; cancelStartupWait?.(); cancelStartupWait = undefined
  const trace = lifecycleTrace(Zotero, 'initialization', 'shutdown')
  const cleanups: Array<[string, () => unknown]> = [
    ['local_mcp', () => stopMcp(Zotero)],
    ['webdav', () => stopCloud(Zotero)],
    ['authorization', () => stopAccountAuthorizationRuntime(Zotero)],
    ['subscription_authorization', () => cancelAllSubscriptionAuthorizations(Zotero)],
    ['optional', () => stopOptionalFeatures(Zotero)],
    ['analysis', () => stopAnalysisRuntime(Zotero)], ['analysis_history', () => stopAnalysisHistoryStore(Zotero)], ['chat', () => stopChatRuntime(Zotero)], ['documents', () => stopDocumentJobs(Zotero)],
    ['pdf', () => stopPDFTranslationJobs(Zotero)],
    ['outline_translation', () => { const remove = unregisterReaderOutlineTranslation; unregisterReaderOutlineTranslation = null; remove?.() }],
    ['figures', () => { const remove = unregisterReaderFigureTools; unregisterReaderFigureTools = null; remove?.() }],
    ['reader', () => { const remove = unregisterReaderTools; unregisterReaderTools = null; remove?.() }],
    ['classification', () => closeClassificationWindow(Zotero)],
    ['lineage', () => closeLineageWindow(Zotero)],
    ['item_management_windows', () => closeItemManagementWindows(Zotero)],
    ['item_attachments', () => stopAttachmentManagement(Zotero)],
    ['item_management', () => stopItemManagement(Zotero)],
    ['item_exports', () => stopItemExports(Zotero)],
    ['chat_history_window', () => closeChatHistoryWindow(Zotero)],
    ['manager', () => closeManagerWindow(Zotero)], ['chat_documents', () => stopChatDocuments(Zotero)], ['menus', unregisterMenus],
    ['preferences', () => { const id = registeredPreferencesPaneID; registeredPreferencesPaneID = null; unregisterPreferencesPane(Zotero, id) }],
    ['panel', () => { const id = registeredSyncPanelID; registeredSyncPanelID = null; unregisterSyncPanel(Zotero, id, pluginContext.pluginID) }],
    ['settings_runtime', () => stopSettingsRuntime(Zotero)],
    ['telemetry', () => stopTelemetryRuntime(Zotero)],
    ['settings_storage', () => stopSettingsStore(Zotero)],
    ['pdf_upload_recovery', () => new PdfUploadAttempts(Zotero).flush()],
    ['local_records', () => stopLocalRecords(Zotero)],
    ['chrome', () => { const handle = registeredChromeContent; registeredChromeContent = null; unregisterChromeContent(handle) }],
  ]
  let failed = false
  for (const [stage, cleanup] of cleanups) { trace.event(stage); try { await cleanup() } catch (error) { failed = true; trace.fail(error, stage, 'SHUTDOWN_COMPONENT_FAILED') } }
  trace.end(failed ? 'error' : 'success'); log('stopped')
  try { stopDiagnostics(Zotero) } catch { /* 诊断不能阻止卸载。 */ }
  clearLoginCache(Zotero)
  smokeManagerOpened = false
}

function onMainWindowLoad(data: { window?: Window & typeof globalThis } = {}) {
  if (stopped) return
  loadLocalizationIntoWindow(data.window ?? mainWindow())
  registerMenus()
  openManagerForSmoke()
}

/**
 * 冒烟辅助：隔离临时 profile 通过 pref 请求自动打开工作台，
 * 让安装版 XPI 冒烟能依赖 manager booted 标记证明窗口真实渲染而不是空白。
 */
function openManagerForSmoke() {
  if (smokeManagerOpened || !smokeRequested()) return
  smokeManagerOpened = true
  const opened = openManager("chat")
  log(`smoke manager open result: ${String(opened)}`)
}

function onMainWindowUnload(data: { window?: Window & typeof globalThis } = {}) {
  if (data.window) closeItemManagementWindows(Zotero, data.window)
}

function install() {
  log("installed")
}

function uninstall() {
  log("uninstalled")
}

Object.assign(globalThis, {
  startup,
  shutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  install,
  uninstall,
})
