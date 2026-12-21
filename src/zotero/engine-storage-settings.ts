import { settingsPrefs } from "./settings-store"
/** 版面与 OCR 共用的存储位置表单；各引擎的忙碌与健康检查仍由各自运行时负责。 */
import type { ZoteroLike } from './runtime'
import { changeEngineStorage, cleanupLegacyUVCache, engineStorageParent, engineStoragePrefKey, engineStorageRoot, previewEngineStorageRoot, retryEngineStorageCleanup, storageRecovery, type ChangeStorageOptions, type EngineStorageKind, type StorageProgress } from './engine-storage'
import { ocrStorageBusyReason } from './local-ocr'
import { pdfTranslationJobs } from './pdf-translation-jobs'
import { uiText } from './ui-preferences'

type StorageHandlers = Pick<ChangeStorageOptions, 'busy' | 'stopIdle' | 'validate' | 'committed'>

export function wireEngineStorageSettings(host: ZoteroLike, parent: HTMLElement, kind: EngineStorageKind, handlers: StorageHandlers) {
  const doc = parent.ownerDocument, make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const value = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    value.textContent = text; return value
  }
  const row = make('div'); row.className = 'jdx-feature-model-row'; row.dataset.engineStorage = kind
  const description = make('div'), controls = make('div'); controls.className = 'jdx-settings-controls'
  const title = make('h3'), label = make('label', uiText('engine-storage-settings.storage-location'))
  const input = make('input'); input.type = 'text'; input.className = 'jdx-engine-storage-input'; input.spellcheck = false; input.autocomplete = 'off'
  input.id = `jdx-${kind}-storage-${crypto.randomUUID()}`; label.htmlFor = input.id
  title.append(label)
  const note = make('p', uiText('engine-storage-settings.enter-a-storage-parent-folder-the-plugin'))
  note.className = 'jdx-manager-settings-note jdx-pref-card-note'; description.append(title, note)
  const inputRow = make('div'); inputRow.className = 'jdx-engine-storage-input-row'
  const browse = make('button', uiText('engine-storage-settings.browse')); browse.type = 'button'; browse.className = 'jdx-button'
  inputRow.append(input, browse)
  const current = make('p'), preview = make('p'); current.className = preview.className = 'jdx-manager-settings-note jdx-pref-card-note jdx-engine-storage-path'
  const actions = make('div'); actions.className = 'jdx-manager-actions'
  const save = make('button', uiText('engine-storage-settings.save-and-move')); save.type = 'button'; save.className = 'jdx-button jdx-button-primary'
  const reset = make('button', uiText('engine-storage-settings.use-default-location')); reset.type = 'button'; reset.className = 'jdx-button'
  const cancel = make('button', uiText('engine-storage-settings.cancel-move')); cancel.type = 'button'; cancel.className = 'jdx-button'; cancel.hidden = true
  const cleanup = make('button', uiText('engine-storage-settings.retry-old-folder-cleanup')); cleanup.type = 'button'; cleanup.className = 'jdx-button'; cleanup.hidden = true
  actions.append(save, reset, cancel, cleanup)
  const status = make('p'); status.className = 'jdx-manager-inline-status jdx-pref-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-atomic', 'true')
  if (kind === 'ocr') {
    const editor = make('details'); editor.className = 'jdx-storage-editor'
    const summary = make('summary', uiText('engine-storage-settings.change-storage-location'))
    const fields = make('div'); fields.className = 'jdx-settings-controls'
    fields.append(note, inputRow, preview, actions)
    editor.append(summary, fields)
    controls.append(current, editor, status)
    // 未完成迁移的恢复入口在折叠时也可见。
    controls.append(cleanup)
  } else {
    controls.append(inputRow, current, preview, actions, status)
  }
  row.append(description, controls); parent.append(row)
  let disposed = false, controller: AbortController | undefined, dirty = false
  const feedback = (message: string, type: 'info' | 'success' | 'error' = 'info') => { if (!disposed) { status.textContent = message; status.dataset.kind = type } }
  const legacyCacheIdle = () => !ocrStorageBusyReason(host) && !pdfTranslationJobs(host).storageBusyReason()
  const cleanLegacyCache = () => { void cleanupLegacyUVCache(host, legacyCacheIdle).catch(error => feedback(error instanceof Error ? error.message : String(error), 'error')) }
  const render = () => {
    if (disposed) return
    if (!dirty) input.value = engineStorageParent(host, kind) === (globalThis as unknown as { PathUtils: { profileDir: string } }).PathUtils.profileDir ? '' : engineStorageParent(host, kind)
    current.textContent = uiText('engine-storage-settings.current-folder') + engineStorageRoot(host, kind)
    try { preview.textContent = uiText('engine-storage-settings.destination') + previewEngineStorageRoot(host, kind, input.value) }
    catch { preview.textContent = uiText('engine-storage-settings.enter-an-absolute-folder-path') }
    save.disabled = !!controller || !dirty
  }
  input.addEventListener('input', () => { dirty = true; render(); feedback('') })
  browse.addEventListener('click', async () => {
    if (controller) return
    try {
      const pickerHost = globalThis as unknown as { ChromeUtils: { importESModule(url: string): { FilePicker: new () => { init(win: Window, title: string, mode: number): void; modeGetFolder: number; returnCancel: number; show(): Promise<number>; file: string } } } }
      const { FilePicker } = pickerHost.ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')
      const picker = new FilePicker()
      picker.init(host.getMainWindow?.() ?? doc.defaultView!, uiText('engine-storage-settings.choose-engine-storage-parent-folder'), picker.modeGetFolder)
      if (await picker.show() !== picker.returnCancel && picker.file && !disposed) { input.value = picker.file; dirty = true; render(); input.focus() }
    } catch (error) { feedback(error instanceof Error ? error.message : String(error), 'error') }
  })
  reset.addEventListener('click', () => { input.value = ''; dirty = true; render(); feedback(uiText('engine-storage-settings.default-location-selected-choose-save-and-move')) })
  cancel.addEventListener('click', () => { controller?.abort(); cancel.disabled = true; feedback(uiText('engine-storage-settings.stopping-the-move-and-retaining-the-original')) })
  const phaseLabels = {
    preflight: uiText('engine-storage-settings.checking-destination'), copy: uiText('engine-storage-settings.copying-files'),
    verify: uiText('engine-storage-settings.verifying-files'), check: uiText('engine-storage-settings.checking-moved-engine'),
    commit: uiText('engine-storage-settings.switching-storage-location'), cleanup: uiText('engine-storage-settings.removing-old-folder'),
  }
  const progress: StorageProgress = (phase, done, total) => {
    const amount = total ? ` · ${((done ?? 0) / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB` : ''
    feedback(`${phaseLabels[phase]}${amount}…`)
  }
  save.addEventListener('click', async () => {
    if (controller || !dirty) return
    controller = new AbortController(); browse.disabled = reset.disabled = save.disabled = true; cancel.hidden = false; cancel.disabled = false
    try {
      const result = await changeEngineStorage(host, kind, input.value, { ...handlers, signal: controller.signal, progress })
      dirty = false; render()
      if (result.cleanupError) { cleanup.hidden = false; feedback(uiText('engine-storage-settings.new-location-is-active-old-folder-could', { oldRoot: result.oldRoot, cleanupError: result.cleanupError }), 'error') }
      else feedback(result.moved ? uiText('engine-storage-settings.storage-moved-old-folder-removed') : uiText('engine-storage-settings.storage-location-is-unchanged'), 'success')
      if (!result.cleanupError) cleanLegacyCache()
    } catch (error) { feedback(error instanceof Error ? error.message : String(error), controller.signal.aborted ? 'info' : 'error') }
    finally { controller = undefined; browse.disabled = reset.disabled = false; cancel.hidden = true; render() }
  })
  cleanup.addEventListener('click', async () => {
    cleanup.disabled = true
    try { if (await retryEngineStorageCleanup(host, kind, handlers.busy)) { cleanup.hidden = true; feedback(uiText('engine-storage-settings.remaining-move-files-were-cleaned-up'), 'success') } }
    catch (error) { feedback(error instanceof Error ? error.message : String(error), 'error') }
    finally { cleanup.disabled = false }
  })
  void storageRecovery(kind).then(value => {
    if (disposed || !value) return
    cleanup.hidden = false
    if (value.to === engineStorageRoot(host, kind)) feedback(uiText('engine-storage-settings.previous-move-is-active-old-folder-still', { from: value.from }), 'error')
    else feedback(uiText('engine-storage-settings.a-previous-move-was-interrupted-clean-up'), 'error')
  }).catch(error => feedback(error instanceof Error ? error.message : String(error), 'error'))
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(engineStoragePrefKey(kind), () => { dirty = false; render() }, true) } catch { /* 跨窗口刷新为可选展示。 */ }
  render()
  cleanLegacyCache()
  return () => { disposed = true; controller?.abort(); if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); row.remove() }
}
