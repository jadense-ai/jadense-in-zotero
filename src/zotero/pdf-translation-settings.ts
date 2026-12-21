import { settingsPrefs } from "./settings-store"
/** 对照翻译偏好与外置版面引擎分别挂载；浏览设置不下载引擎或启动翻译。 */
import type { ZoteroLike } from './runtime'
import { PDF_ENGINE, checkPDFEngine, pdfPlatform, pdfRuntimeRoot, preparePDFEngine, type PDFEngineProgress } from './pdf-translation-runtime'
import { pdfTranslationJobs } from './pdf-translation-jobs'
import { wireEngineStorageSettings } from './engine-storage-settings'
import { documentationURL } from './manager-help'
import { uiText } from './ui-preferences'
import { readPDFTranslationMode, savePDFTranslationMode, pdfModeLabel, type PDFTranslationMode } from './pdf-translation-policy'
import { wireTranslationSpeedSettings } from './translation-speed-settings'
import { createJdxSelect } from './custom-select'
import { appendOnboardingEngineHelp } from './onboarding-engine-help'

export function wirePDFEngineSettings(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const doc = root.ownerDocument, element = <K extends keyof HTMLElementTagNameMap>(tag: K) => doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
  const row = element('div'), description = element('div'), controls = element('div'), title = element('h3'), note = element('p'), status = element('p')
  row.className = 'jdx-feature-model-row'; row.dataset.pdfEngineSettings = ''
  title.textContent = uiText('pdf-translation-settings.layout-parsing-engine')
  note.className = 'jdx-manager-settings-note jdx-pref-card-note'
  note.textContent = uiText('pdf-translation-settings.parses-pdf-layouts-and-typesets-translated-pdfs')
  status.setAttribute('role', 'status'); description.append(note, status)
  controls.className = 'jdx-settings-controls'
  const actions = element('div'); actions.className = 'jdx-manager-actions'
  const prepare = element('button'), repair = element('button'), cancel = element('button'), check = element('button'), offline = element('button')
  for (const button of [prepare, repair, cancel, check, offline]) button.type = 'button'
  check.textContent = uiText('pdf-translation-settings.check-installed-engine'); check.dataset.pdfEngineCheck = ''
  offline.textContent = uiText('ocr-settings.import-offline-package'); offline.dataset.pdfEngineImport = ''
  prepare.textContent = uiText('pdf-translation-settings.prepare-pdf-translation-engine'); repair.textContent = uiText('pdf-translation-reader.repair-engine'); cancel.textContent = uiText('dialog.cancel'); cancel.hidden = true
  const help = element('a'); help.textContent = uiText('pdf-translation-settings.github-downloads-and-manual-installation')
  help.href = documentationURL('pdf-engine'); help.target = '_blank'; help.rel = 'noopener noreferrer'
  help.addEventListener('click', event => {
    event.preventDefault()
    try {
      const open = (host as ZoteroLike & { launchURL?: (url: string) => void }).launchURL
      if (!open) throw new Error('System browser unavailable')
      open.call(host, help.href)
    } catch {
      status.textContent = uiText('pdf-translation-settings.could-not-open-the-browser-copy-the')
    }
  })
  const location = element('p'); location.className = 'jdx-manager-settings-note jdx-pref-card-note'; location.style.overflowWrap = 'anywhere'
  try { location.textContent = uiText('pdf-translation-settings.install-directory') + pdfRuntimeRoot(host) } catch { /* 不影响设置展示。 */ }
  actions.append(prepare, repair, offline, check, cancel); controls.append(actions, help, location); row.append(description, controls); root.append(title, row)
  const offlineHelp = appendOnboardingEngineHelp(doc, host, controls); offlineHelp.element.hidden = true
  const stopStorage = wireEngineStorageSettings(host, root, 'pdf', {
    busy: () => pdfTranslationJobs(host).storageBusyReason(),
    committed: target => { location.textContent = uiText('pdf-translation-settings.install-directory') + target },
    validate: async (target, signal) => {
      const paths = pdfPlatform().PathUtils, io = pdfPlatform().IOUtils
      if (!await io.exists(paths.join(pdfRuntimeRoot(host), PDF_ENGINE))) return
      try { await checkPDFEngine(host, signal, () => {}, target) }
      catch (error) {
        if (signal.aborted) throw error
        await preparePDFEngine(host, signal, () => {}, true, undefined, target)
        await checkPDFEngine(host, signal, () => {}, target)
      }
    },
  })
  let disposed = false, controller: AbortController | undefined
  let restartPending = false
  const progress: PDFEngineProgress = (stage, detail) => {
    if (disposed) return
    if (stage === 'restart_pending') restartPending = true
    const labels: Record<string, string> = {
      environment: uiText('pdf-translation-settings.checking-installation-environment'), uv: uiText('pdf-translation-runtime.downloading-the-uv-installer'),
      msvc: uiText('ocr-settings.microsoft-c-runtime-installation-required'),
    msvc_authorization: uiText('ocr-settings.approve-the-runtime-installation-in-windows'),
    restart_pending: uiText('ocr-settings.windows-requests-a-restart-rechecking-the-runtime'),
    imports: uiText('pdf-translation-runtime.loading-engine-dependencies'),
      download: uiText('pdf-translation-settings.downloading-engine-package'), retry: uiText('pdf-translation-settings.download-interrupted-retrying-with-retained-bytes'),
      verify: uiText('pdf-translation-settings.verifying-package'), extract: uiText('pdf-translation-settings.extracting-engine'), check: uiText('pdf-translation-settings.checking-models-fonts-and-pdf-rendering-offline'),
      assets: uiText('pdf-translation-settings.preparing-models-and-fonts'), installed: uiText('pdf-translation-settings.engine-installed-checking'),
    }
    const bytes = Number(detail?.bytes), total = Number(detail?.total)
    const amount = total > 0 ? stage === 'download' ? ` · ${(bytes / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB` : ` · ${Math.round(Number(detail?.completed ?? bytes) / total * 100)}%` : ''
    const label = stage === 'retry' && detail?.downloadStage === 'uv' ? uiText('pdf-translation-settings.installer-download-interrupted-retrying') : labels[stage]
    status.textContent = (label ?? uiText('pdf-translation-runtime.installing-python-and-engine-dependencies')) + amount + '…'
  }
  const run = async (operation: 'prepare' | 'repair' | 'check' | 'import') => {
    if (controller) return
    restartPending = false
    controller = new AbortController(); for (const button of [prepare, repair, check, offline]) button.disabled = true; cancel.hidden = false
    status.textContent = uiText('pdf-translation-settings.waiting-to-prepare-the-engine')
    try {
      let archive: string | undefined
      if (operation === 'import') {
        const platform = globalThis as unknown as { ChromeUtils: { importESModule(url: string): { FilePicker: new () => { init(win: Window, title: string, mode: number): void; modeOpen: number; returnCancel: number; appendFilter(label: string, pattern: string): void; show(): Promise<number>; file: string } } } }
        const { FilePicker } = platform.ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
        const picker = new FilePicker(); picker.init(host.getMainWindow?.() ?? doc.defaultView!, uiText('pdf-translation-settings.choose-official-offline-engine-package'), picker.modeOpen); picker.appendFilter('ZIP', '*.zip')
        if (await picker.show() === picker.returnCancel || !picker.file) { status.textContent = uiText('pdf-translation-settings.cancelled'); return }
        archive = picker.file
      }
      if (operation === 'check') await pdfTranslationJobs(host).checkEngine(controller.signal, progress)
      else await pdfTranslationJobs(host).prepare(controller.signal, progress, operation === 'repair', archive)
      if (!disposed) { status.textContent = uiText('pdf-translation-settings.pdf-translation-engine-ready') + (restartPending ? uiText('pdf-translation-settings.restart-windows-when-convenient') : ''); offlineHelp.element.hidden = true }
    } catch (error) {
      if (!disposed) {
        status.textContent = controller.signal.aborted ? uiText('pdf-translation-settings.cancelled-downloaded-bytes-retained-prepare-again-to') : error instanceof Error ? error.message : String(error)
        if (!controller.signal.aborted) offlineHelp.element.hidden = false
      }
    } finally { controller = undefined; for (const button of [prepare, repair, check, offline]) button.disabled = false; cancel.hidden = true }
  }
  prepare.addEventListener('click', () => { void run('prepare') }); repair.addEventListener('click', () => { void run('repair') }); check.addEventListener('click', () => { void run('check') }); offline.addEventListener('click', () => { void run('import') }); cancel.addEventListener('click', () => controller?.abort())
  void Promise.resolve().then(() => pdfPlatform().IOUtils.exists(pdfPlatform().PathUtils.join(pdfRuntimeRoot(host), PDF_ENGINE))).then(ready => { if (!disposed && !controller) status.textContent = ready ? uiText('pdf-translation-settings.an-installation-was-recorded-check-to-verify') : uiText('pdf-translation-settings.prepare-on-first-use-import-an-offline') }).catch(() => {})
  return () => { disposed = true; controller?.abort(); stopStorage(); offlineHelp.dispose(); title.remove(); row.remove() }
}

/** 功能偏好复用运行时现有键；不改变历史任务身份，范围用于新任务，同步滚动用于下次打开。 */
export function wirePDFTranslationSettings(host: ZoteroLike, root: HTMLElement | null, showDependencies: () => void) {
  if (!root) return () => {}
  const doc = root.ownerDocument, make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.textContent = text; return node
  }
  const body = make('div'); body.dataset.pdfTranslationSettings = ''
  const row = make('div'), description = make('div'), controls = make('div')
  row.className = 'jdx-feature-model-row'; controls.className = 'jdx-settings-controls'
  const title = make('h3', uiText('pdf-translation-settings.default-translation-scope'))
  const note = make('p', uiText('pdf-translation-settings.concise-translates-content-captions-and-academic-footnotes'))
  note.className = 'jdx-manager-settings-note jdx-pref-card-note'
  const selectRoot = make('div'); selectRoot.dataset.pdfTranslationMode = ''
  const select = createJdxSelect(selectRoot, { ariaLabel: title.textContent! })
  const status = make('p'); status.setAttribute('role', 'status')
  description.append(title, note); controls.append(selectRoot, status); row.append(description, controls)
  const linkedRow = make('div'); linkedRow.className = 'jdx-feature-model-row'
  const linkedDescription = make('div'), linkedLabel = make('label'), linked = make('input'); linked.type = 'checkbox'; linked.dataset.pdfLinkedScroll = ''
  linkedLabel.className = 'jdx-manager-checkbox jdx-pref-checkbox'
  linkedLabel.append(linked, make('span', uiText('pdf-translation-settings.synchronized-scrolling')))
  const linkedNote = make('p', uiText('pdf-translation-settings.applies-when-opening-the-next-bilingual-view')); linkedNote.className = note.className
  linkedDescription.append(make('h3', uiText('pdf-translation-settings.bilingual-reading')), linkedNote); linkedRow.append(linkedDescription, linkedLabel)
  const dependencyRow = make('div'); dependencyRow.className = 'jdx-feature-model-row'
  const button = make('button', uiText('pdf-translation-settings.configure-layout-engine')); button.type = 'button'; button.className = 'jdx-button'; button.addEventListener('click', showDependencies)
  const actions = make('div'); actions.className = 'jdx-manager-actions'; actions.append(button)
  dependencyRow.append(make('h3', uiText('pdf-translation-settings.external-dependencies')), actions)
  body.append(row, linkedRow, dependencyRow); root.append(body)
  const key = 'extensions.jadenseInZotero.pdfLinkedScroll'
  const sync = () => { select.setOptions((['concise', 'full'] as const).map(value => ({ value, label: pdfModeLabel(value) })), readPDFTranslationMode(host)); linked.checked = settingsPrefs(host)?.get(key, true) !== false }
  const save = async (work: () => void | Promise<void>) => { try { await work(); status.textContent = '' } catch { status.textContent = uiText('pdf-translation-settings.could-not-save-settings-please-retry') } sync() }
  select.onChange(value => save(() => savePDFTranslationMode(host, value as PDFTranslationMode)))
  linked.addEventListener('change', () => save(() => settingsPrefs(host)?.set(key, linked.checked, true)))
  const observers: unknown[] = []
  for (const pref of [key, 'extensions.jadenseInZotero.pdfTranslationMode']) {
    try { const id = settingsPrefs(host)?.registerObserver?.(pref, sync, true); if (id !== undefined) observers.push(id) } catch { /* 跨窗同步不可用不阻断设置。 */ }
  }
  const stopSpeed = wireTranslationSpeedSettings(host, body)
  sync()
  return () => { stopSpeed(); select.destroy(); observers.forEach(id => settingsPrefs(host)?.unregisterObserver?.(id)); body.remove() }
}
