import { settingsPrefs } from "./settings-store"
import { wireSettingsNavigation } from './settings-navigation'
/** OCR 共用设置：自动读取本机状态，一个入口完成依赖和模型准备。 */
import type { ZoteroLike } from './runtime'
import { checkLocalOCR, installLocalOCR, prepareLocalOCRModels, removeLocalOCR, observeOCRProgress, isLocalOCRPreparing, registerOCRSettingsOperation, cancelOCRSettingsOperations, ocrStorageBusyReason, stopIdleOCRForStorage, rebindOCRReady, movedOCRNeedsHealthCheck, validateMovedOCREngine, OCR_MODEL_SOURCE_PREF, readOCRModelSource, type OCREnvironment, type OCRProgress } from './local-ocr'
import { createJdxSelect } from './custom-select'
import { uiText } from './ui-preferences'
import { lifecycleTrace } from './lifecycle-diagnostics'
import { wireCloudOCRSettings } from './cloud-ocr-settings'
import { wirePDFEngineSettings } from './pdf-translation-settings'
import { wireEngineStorageSettings } from './engine-storage-settings'
import { appendOnboardingEngineHelp } from './onboarding-engine-help'

/** 卸载只停止 UI 更新，不取消其他窗口共享的准备任务。 */
export function wireOCRSettings(host: ZoteroLike | null, root: HTMLElement | null, rollback: (stop: () => void) => void = () => {}) {
  if (!host || !root) return () => {}
  const doc = root.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.textContent = text
    return node
  }
  const headingPage = make('h3', uiText('ocr-settings.external-dependencies'))
  const body = make('div'); body.className = 'jdx-ocr-settings jdx-settings-task'; body.dataset.externalDependency = 'ocr'
  const layout = make('section'); layout.className = 'jdx-settings-task'; layout.dataset.externalDependency = 'layout'
  root.append(headingPage, layout)
  const stopEngine = wirePDFEngineSettings(host, layout)
  rollback(stopEngine)
  const title = make('h3', uiText('ocr-settings.ocr-configuration'))
  const note = make('p', uiText('ocr-settings.extract-text-tables-and-layout-for-markdown'))
  const storageRoot = make('div')
  const overview = make('section'); overview.className = 'jdx-ocr-section'
  const heading = make('h4', uiText('cloud-ocr-settings.local-ocr'))
  const panel = make('div'); panel.className = 'jdx-runtime-status'
  const announcement = make('div'); announcement.setAttribute('role', 'status'); announcement.setAttribute('aria-live', 'polite'); announcement.setAttribute('aria-atomic', 'true')
  const state = make('p'); state.className = 'jdx-runtime-status-title'; state.dataset.ocrState = 'loading'
  const status = make('p'); status.className = 'jdx-runtime-status-description'
  const progressBar = make('progress'); progressBar.hidden = true; progressBar.setAttribute('aria-label', uiText('ocr-settings.local-ocr-setup-progress'))
  const stage = make('p'); stage.className = 'jdx-ocr-stage'; stage.hidden = true
  const metrics = make('dl'); metrics.className = 'jdx-ocr-metrics'; metrics.hidden = true
  const elapsed = make('p'); elapsed.className = 'jdx-ocr-elapsed'; elapsed.hidden = true
  const actions = make('div'); actions.className = 'jdx-actions'
  const install = make('button', uiText('ocr-settings.enable-local-ocr')); install.type = 'button'
  install.className = 'jdx-button jdx-button-primary'; install.dataset.ocrAction = 'install'
  const check = make('button', uiText('ocr-settings.check-again')); check.type = 'button'; check.className = 'jdx-button'; check.dataset.ocrAction = 'check'
  const repair = make('button', uiText('ocr-settings.repair-recognition-components')); repair.type = 'button'; repair.className = 'jdx-button'; repair.dataset.ocrAction = 'repair'
  const offline = make('button', uiText('ocr-settings.import-offline-package')); offline.type = 'button'; offline.className = 'jdx-button'; offline.dataset.ocrAction = 'import'
  const stop = make('button', uiText('ui.stop')); stop.type = 'button'; stop.className = 'jdx-button'; stop.dataset.ocrAction = 'stop'; stop.hidden = true
  repair.title = uiText('ocr-settings.synchronize-dependencies-and-verify-models-retaining-downloaded')
  announcement.append(state, status, stage); actions.append(install, check, repair, offline, stop); panel.append(announcement, progressBar, metrics, elapsed, actions); overview.append(heading, panel)
  const offlineHelp = appendOnboardingEngineHelp(doc, host, overview); offlineHelp.element.hidden = true
  rollback(offlineHelp.dispose)

  const source = make('section'); source.className = 'jdx-ocr-section'
  const sourceTitle = make('h4', uiText('ocr-settings.model-download-source'))
  const sourceRoot = make('div'); sourceRoot.dataset.ocrSetting = 'model-source'
  const sourceSelect = createJdxSelect(sourceRoot, { ariaLabel: sourceTitle.textContent || '', popupWidth: 300 })
  rollback(() => sourceSelect.destroy())
  const sourceHelp = make('p', uiText('ocr-settings.models-are-files-required-for-local-recognition'))
  const sourceStatus = make('p'); sourceStatus.className = 'jdx-manager-inline-status jdx-pref-status'; sourceStatus.setAttribute('role', 'status'); sourceStatus.setAttribute('aria-atomic', 'true')
  source.append(sourceTitle, sourceRoot, sourceHelp, sourceStatus)
  const tip = make('section'); tip.className = 'jdx-ocr-tip'
  const tipTitle = make('h4', uiText('ocr-settings.good-to-know'))
  tip.append(tipTitle, make('p', uiText('ocr-settings.set-up-online-or-import-a-matching')))

  const details = make('details'); details.className = 'jdx-ocr-section'
  details.append(make('summary', uiText('ocr-settings.environment-and-troubleshooting')))
  const environment = make('p', uiText('ocr-settings.reading-component-information'))
  const path = make('p'); path.className = 'jdx-ocr-path'
  const errorDetails = make('p'); errorDetails.className = 'jdx-ocr-path'; errorDetails.hidden = true
  const params = make('p', uiText('ocr-settings.python-and-uv-are-managed-by-the'))
  details.append(make('h4', uiText('ocr-settings.installation-tool-uv')), environment, make('h4', uiText('ocr-settings.runtime-and-parameters')), params, make('h4', uiText('ocr-settings.local-logs')), path, make('p', uiText('ocr-settings.repair-only-if-components-are-damaged-or')))
  details.append(errorDetails)
  const removal = make('section'); removal.className = 'jdx-ocr-removal'
  const remove = make('button', uiText('ocr-settings.remove-dependencies')); remove.type = 'button'; remove.className = 'jdx-button jdx-ocr-danger'; remove.dataset.ocrAction = 'remove'
  removal.append(make('h4', uiText('ocr-settings.remove-and-reinstall')), make('p', uiText('ocr-settings.if-repair-does-not-help-remove-the')), remove)
  const confirmation = make('div'); confirmation.className = 'jdx-ocr-remove-confirmation'; confirmation.hidden = true; confirmation.setAttribute('role', 'group'); confirmation.setAttribute('aria-labelledby', 'jdx-ocr-remove-title')
  const removalTitle = make('h4', uiText('ocr-settings.remove-ocr-dependencies')); removalTitle.id = 'jdx-ocr-remove-title'
  const scope = make('p', uiText('ocr-settings.removes-the-plugin-s-python-recognition-dependencies'))
  const modelOption = make('label'); modelOption.className = 'jdx-ocr-remove-models'
  const removeModels = make('input'); removeModels.type = 'checkbox'
  modelOption.append(removeModels, make('span', uiText('ocr-settings.also-remove-downloaded-models')))
  const modelHelp = make('p', uiText('ocr-settings.keep-the-model-cache-by-default-to')); modelHelp.className = 'jdx-ocr-removal-help'
  const confirmActions = make('div'); confirmActions.className = 'jdx-actions'
  const cancelRemove = make('button', uiText('dialog.cancel')); cancelRemove.type = 'button'; cancelRemove.className = 'jdx-button'
  const confirmRemove = make('button', uiText('ocr-settings.remove-dependencies-2')); confirmRemove.type = 'button'; confirmRemove.className = 'jdx-button jdx-ocr-danger'
  confirmActions.append(cancelRemove, confirmRemove)
  confirmation.append(removalTitle, scope, modelOption, modelHelp, confirmActions); removal.append(confirmation); details.append(removal)
  const cloudRoot = make('div')
  details.append(source)
  body.append(title, note, cloudRoot, overview, storageRoot, tip, details); layout.before(body)
  let disposed = false, busy = false, retryRead = false
  let migrationReady: OCREnvironment | undefined
  const stopStorage = wireEngineStorageSettings(host, storageRoot, 'ocr', {
    busy: () => { migrationReady = undefined; return busy ? uiText('ocr-settings.ocr-settings-are-checking-or-preparing-retry') : ocrStorageBusyReason(host) },
    stopIdle: () => stopIdleOCRForStorage(host),
    validate: async (target, signal) => { if (await movedOCRNeedsHealthCheck(host)) migrationReady = await validateMovedOCREngine(host, target, signal) },
    committed: () => rebindOCRReady(host, migrationReady),
  })
  rollback(stopStorage)
  // 单一状态出口：替换旧语义，保留可发现的手动兜底，不抑制进度播报。
  const showState = (kind: string, title: string, description: string) => {
    state.dataset.ocrState = kind; panel.dataset.state = kind
    state.textContent = title; status.textContent = description
    progressBar.hidden = !['loading', 'working'].includes(kind)
    progressBar.removeAttribute('value'); stage.hidden = true; metrics.hidden = true; elapsed.hidden = progressBar.hidden
  }
  const stages: Record<string, string> = {
    resources: uiText('ocr-settings.reading-bundled-setup-resources'),
    service_start: uiText('ocr-settings.starting-local-ocr-service'),
    environment: uiText('ocr-settings.1-5-checking-tools-and-runtime'),
    uv: uiText('ocr-settings.1-5-downloading-and-checking-uv'),
    dependencies: uiText('ocr-settings.2-5-installing-python-and-dependencies'),
    msvc: uiText('ocr-settings.microsoft-c-runtime-installation-required'),
    msvc_authorization: uiText('ocr-settings.approve-the-runtime-installation-in-windows'),
    restart_pending: uiText('ocr-settings.windows-requests-a-restart-rechecking-the-runtime'),
    imports: uiText('ocr-settings.2-5-checking-component-imports'),
    cache: uiText('ocr-settings.3-5-reading-cached-model-readiness'),
    offline: uiText('ocr-settings.3-5-verifying-cached-models-offline'),
    models: uiText('ocr-settings.4-5-loading-models-and-downloading-missing'),
    download: uiText('ocr-settings.downloading-engine-or-models'),
    extract: uiText('ocr-settings.extracting-engine-package'),
    retry: uiText('ocr-settings.download-interrupted-resuming'),
    checksum: uiText('ocr-settings.4-5-checking-model-file-integrity'),
    verify: uiText('ocr-settings.5-5-verifying-recognition-with-a-synthetic'),
  }
  const bytes = (value: number) => value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`
  const showProgress = (value: OCRProgress) => {
    if (disposed || !busy) return
    stage.textContent = stages[value.stage] ?? uiText('ocr-settings.preparing'); stage.hidden = false
    progressBar.removeAttribute('value'); metrics.replaceChildren(); metrics.hidden = true
    const metric = (label: string, text: string) => { const entry = make('div'); entry.append(make('dt', label), make('dd', text)); metrics.append(entry); metrics.hidden = false }
    if (value.file) metric(uiText('ocr-settings.current-file-batch'), value.file)
    if (value.unit === 'files' && value.total && value.completed !== undefined) {
      progressBar.max = value.total; progressBar.value = value.completed
      metric(uiText('ocr-settings.extracted-files'), `${value.completed} / ${value.total}`)
    }
    if (value.stage === 'download' && value.unit === 'B' && Number.isFinite(value.completed)) {
      const completed = Math.max(0, value.completed!)
      const total = Number.isFinite(value.total) && value.total! > 0 ? value.total! : undefined
      if (total) { progressBar.max = total; progressBar.value = Math.min(completed, total) }
      metric(uiText('ocr-settings.downloaded'), total ? `${bytes(completed)} / ${bytes(total)} (${Math.min(100, completed / total * 100).toFixed(0)}%)` : `${bytes(completed)} · ${uiText('ocr-settings.total-unknown')}`)
      metric(uiText('ocr-settings.average-speed'), Number.isFinite(value.speed) ? `${bytes(Math.max(0, value.speed!))}/s` : '—')
    }
  }
  let unobserve = () => {}
  let detachCheck = () => {}
  const syncSource = () => sourceSelect.setOptions([
    { value: 'default', label: uiText('ocr-settings.default-hugging-face-system-setting') },
    { value: 'hf-mirror', label: uiText('ocr-settings.hf-mirror-third-party-mirror') },
    { value: 'modelscope', label: uiText('ocr-settings.modelscope-china') },
  ], readOCRModelSource(host))
  sourceSelect.onChange(async value => {
    try {
      await settingsPrefs(host)?.set(OCR_MODEL_SOURCE_PREF, value === 'hf-mirror' || value === 'modelscope' ? value : 'default', true)
      sourceStatus.textContent = uiText('ocr-settings.source-saved-for-future-missing-files-ready')
      sourceStatus.dataset.kind = 'success'
    } catch { sourceStatus.textContent = uiText('ocr-settings.could-not-save-download-source-please-retry'); sourceStatus.dataset.kind = 'error' }
    syncSource()
  })
  syncSource()
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(OCR_MODEL_SOURCE_PREF, syncSource, true) } catch { /* 可选跨窗同步不阻断设置。 */ }
  const stopSourceObserver = () => { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver(observer) }
  rollback(stopSourceObserver)
  const render = (value: OCREnvironment) => {
    const ready = value.ready && value.modelsReady
    if (ready) offlineHelp.element.hidden = true
    showState(ready ? 'ready' : 'missing', ready ? uiText('ocr-settings.ready-you-can-start-full-document-tasks') : value.ready ? uiText('ocr-settings.components-installed-models-need-preparation') : uiText('ocr-settings.not-enabled'),
      ready ? uiText('ocr-settings.full-markdown-full-translation-and-reference-extraction') : value.ready ? uiText('ocr-settings.continue-downloading-and-verifying-models-existing-downloads') : uiText('ocr-settings.first-setup-installs-components-downloads-and-verifies'))
    if (!ready && value.issue) {
      showState('error', uiText('ocr-settings.local-verification-failed'), value.issue)
    }
    install.hidden = !!ready
    check.hidden = false
    install.textContent = value.ready ? uiText('ocr-settings.continue-setup') : uiText('ocr-settings.enable-local-ocr')
    if (value.removed) {
      showState('missing', uiText('ocr-settings.dependencies-removed-reinstall-to-use-ocr'), uiText('ocr-settings.saved-results-remain-readable-choose-reinstall-ocr'))
      install.textContent = uiText('ocr-settings.reinstall-ocr')
    }
    environment.textContent = value.uvPath ? `${value.uvVersion} · ${value.uvSource === 'user' ? uiText('ocr-settings.using-existing-installation') : uiText('ocr-settings.managed-by-the-plugin')}\n${value.uvPath}` : value.ready ? uiText('ocr-settings.using-the-confirmed-runtime-check-again-to') : uiText('ocr-settings.compatible-uv-not-found-setup-will-download')
    path.textContent = `${uiText('ocr-settings.installation-log')}${value.logPath}\n${uiText('ocr-settings.model-setup-log')}${value.logPath.replace(/install\.log$/u, 'models-prepare.log')}`
  }
  const run = async (setup = false, repairing = false, force = false, archive?: string) => {
    if (busy || disposed) return
    const trace = lifecycleTrace(host, 'ocr-settings', repairing ? 'repair' : setup ? 'prepare' : 'check')
    let restartPending = false
    let currentStage = 'environment', outcome: 'success' | 'error' | 'cancelled' = 'success'
    const controller = new AbortController(), unregister = registerOCRSettingsOperation(host, controller)
    detachCheck = () => { controller.abort(); unregister() }
    busy = true; retryRead = false; install.disabled = true; check.disabled = true; repair.disabled = true; offline.disabled = true; sourceSelect.setDisabled(true)
    stop.hidden = false; stop.disabled = false
    remove.disabled = true; confirmRemove.disabled = true; cancelRemove.disabled = true; removeModels.disabled = true; confirmation.hidden = true; remove.hidden = false
    const preparing = setup || isLocalOCRPreparing(host)
    errorDetails.hidden = true; errorDetails.textContent = ''
    showState(preparing ? 'working' : 'loading', preparing ? uiText('ocr-settings.setting-up-local-ocr') : uiText('ocr-settings.reading-local-status'), preparing ? uiText('ocr-settings.you-can-leave-this-page-while-setup') : uiText('ocr-settings.reading-saved-status-only-unconfirmed-environments-need'))
    unobserve = observeOCRProgress(host, value => { if (value.stage === 'restart_pending') restartPending = true; if (currentStage !== value.stage) { currentStage = value.stage; trace.event(currentStage) }; showProgress(value) })
    const started = Date.now()
    const tick = () => { if (!disposed) elapsed.textContent = `${uiText('ocr-settings.waiting')} ${Math.floor((Date.now() - started) / 60000)}:${String(Math.floor((Date.now() - started) / 1000) % 60).padStart(2, '0')} · ${preparing ? uiText('ocr-settings.components-and-models-up-to-30-minutes') : uiText('ocr-settings.environment-up-to-2-minutes-models-up')}` }
    tick(); const timer = setInterval(tick, 1000)
    try {
      // 阶段由结构化订阅更新；说明行稳定保留后台运行提示。
      const progress = () => {}
      if (repairing || archive) await installLocalOCR(host, progress, repairing, archive, controller.signal)
      if (setup) await prepareLocalOCRModels(host, progress, controller.signal)
      if (controller.signal.aborted) throw new DOMException('OCR stopped', 'AbortError')
      const value = await checkLocalOCR(host, force && !setup, controller.signal)
      if (controller.signal.aborted) throw new DOMException('OCR stopped', 'AbortError')
      if (!disposed) {
        render(value)
        if (restartPending) status.textContent += uiText('ocr-settings.restart-windows-when-convenient')
      }
    } catch (error) {
      const cancelled = controller.signal.aborted || (error as Error)?.name === 'AbortError'
      outcome = cancelled ? 'cancelled' : 'error'; trace.fail(error, currentStage)
      if (!disposed) {
        retryRead = !setup
        if (cancelled) {
          showState('missing', uiText('ocr-settings.ocr-setup-stopped'), uiText('ocr-settings.downloaded-content-is-retained-you-can-continue'))
          install.hidden = false; install.textContent = setup ? uiText('ocr-settings.continue-setup') : uiText('ocr-settings.read-status-again')
          check.hidden = retryRead
          if (doc.activeElement === stop) install.focus()
          return
        }
        const modelStage = currentStage === 'models'
        offlineHelp.element.hidden = false
        const guidance = modelStage ? uiText('ocr-settings.model-setup-failed-check-the-model-source') : uiText('ocr-settings.component-setup-failed-inspect-this-stage-and')
        showState('error', setup ? uiText('ocr-settings.setup-incomplete-downloads-are-retained') : uiText('ocr-settings.status-temporarily-unavailable'), setup ? guidance : uiText('ocr-settings.read-the-status-again-this-will-not'))
        errorDetails.textContent = `${uiText('ocr-settings.latest-error')}${error instanceof Error ? error.message : String(error)}`; errorDetails.hidden = false
        check.hidden = retryRead
        install.hidden = false; install.textContent = setup ? uiText('ocr-settings.continue-setup') : uiText('ocr-settings.read-status-again')
      }
    } finally {
      trace.end(outcome)
      clearInterval(timer)
      unobserve()
      unregister()
      detachCheck = () => {}
      busy = false
      if (!disposed) stop.hidden = true
      if (!disposed) { install.disabled = false; check.disabled = false; repair.disabled = false; offline.disabled = false; sourceSelect.setDisabled(false) }
      if (!disposed) { remove.disabled = false; confirmRemove.disabled = false; cancelRemove.disabled = false; removeModels.disabled = false }
    }
  }
  install.addEventListener('click', () => { void run(!retryRead) })
  stop.addEventListener('click', () => {
    if (!busy || disposed) return
    stop.disabled = true
    status.textContent = uiText('ocr-settings.stopping-ocr-setup')
    cancelOCRSettingsOperations(host)
  })
  check.addEventListener('click', () => { void run(false, false, true) })
  repair.addEventListener('click', () => { void run(true, true) })
  offline.addEventListener('click', async () => {
    if (busy || disposed) return
    try {
      const pickerHost = globalThis as unknown as { ChromeUtils: { importESModule(url: string): { FilePicker: new () => { init(win: Window, title: string, mode: number): void; modeOpen: number; returnCancel: number; appendFilter(label: string, pattern: string): void; show(): Promise<number>; file: string } } } }
      const { FilePicker } = pickerHost.ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
      const picker = new FilePicker()
      picker.init(host.getMainWindow?.() ?? doc.defaultView!, uiText('ocr-settings.choose-ocr-offline-engine-package'), picker.modeOpen)
      picker.appendFilter('ZIP', '*.zip')
      if (await picker.show() !== picker.returnCancel && picker.file) await run(true, false, true, picker.file)
    } catch (error) { if (!disposed) { showState('error', uiText('ocr-settings.offline-import-failed'), error instanceof Error ? error.message : String(error)); offlineHelp.element.hidden = false } }
  })
  remove.addEventListener('click', () => { confirmation.hidden = false; remove.hidden = true; removeModels.checked = false; cancelRemove.focus() })
  cancelRemove.addEventListener('click', () => { confirmation.hidden = true; remove.hidden = false; remove.focus() })
  confirmRemove.addEventListener('click', async () => {
    if (busy || disposed) return
    busy = true
    for (const button of [install, check, repair, offline, remove, confirmRemove, cancelRemove]) button.disabled = true
    removeModels.disabled = true; sourceSelect.setDisabled(true)
    errorDetails.hidden = true
    showState('working', uiText('ocr-settings.removing-ocr-dependencies'), uiText('ocr-settings.stopping-the-local-service-and-removing-selected'))
    elapsed.hidden = true
    try {
      await removeLocalOCR(host, removeModels.checked)
      if (!disposed) {
        retryRead = false; confirmation.hidden = true; remove.hidden = false
        render(await checkLocalOCR(host)); details.open = false; install.focus()
      }
    } catch (error) {
      if (!disposed) {
        showState('error', uiText('ocr-settings.dependencies-could-not-be-fully-removed'), uiText('ocr-settings.see-the-reason-below-if-files-are'))
        errorDetails.textContent = error instanceof Error ? error.message : String(error); errorDetails.hidden = false; details.open = true
      }
    } finally {
      busy = false
      if (!disposed) {
        for (const button of [install, check, repair, offline, remove, confirmRemove, cancelRemove]) button.disabled = false
        removeModels.disabled = false; sourceSelect.setDisabled(false)
        if (confirmation.hidden) install.focus()
      }
    }
  })
  // 回到窗口时重新投影，多个窗口共用进行中的读取；不定时轮询或自动下载。
  const refresh = () => { if (!overview.hidden && !busy && !disposed && confirmation.hidden) void run() }
  doc.defaultView?.addEventListener('focus', refresh)
  const stopRefresh = () => { disposed = true; detachCheck(); unobserve(); doc.defaultView?.removeEventListener('focus', refresh) }
  rollback(stopRefresh)
  const stopCloud = wireCloudOCRSettings(host, cloudRoot, engine => {
    for (const node of [storageRoot, overview, source, tip, details]) node.hidden = engine !== 'local'
    if (engine === 'local') refresh()
  })
  rollback(stopCloud)
  const stopNavigation = wireSettingsNavigation(root, '[data-external-dependency]', 'ocr')
  return () => {
    stopRefresh(); stopNavigation(); stopEngine(); stopStorage(); offlineHelp.dispose(); layout.remove(); headingPage.remove(); stopCloud(); stopSourceObserver(); sourceSelect.destroy(); body.remove()
  }
}
