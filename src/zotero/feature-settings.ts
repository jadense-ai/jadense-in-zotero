import { settingsPrefs } from "./settings-store"
import { selectSettingsGroup, wireSettingsNavigation } from './settings-navigation'
/** 两个设置宿主共用用途控件；仅显式开启全文增强时检查引擎，状态摘要不发请求。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
import { wireSelectionSettings } from './selection-settings'
import { wireTranslationInterface } from './translation-interface'
import { wireReferenceAISetting } from './reference-ai-settings'
import { wireAnalysisSettings } from './analysis-settings'
import { mountClassificationSettings } from './classification-ui'
import { DOCUMENT_OCR_PREF, MARKDOWN_OCR_PREF, ANALYSIS_OCR_PREF, analysisOCREnabled } from './document-extraction'
import { checkOCREngine } from './cloud-ocr'
import { CLOUD_OCR_SERVICES, OCR_ENGINE_PREF, ocrEngine } from './cloud-ocr-config'
import { cachedOCR, OCR_READY_PREF, isLocalOCRPreparing, observeOCRProgress } from './local-ocr'
import { migrateTranslationConfiguration } from './translation-config-migration'
import { aiModelMigrationFailed } from './ai-settings'
import { wirePDFTranslationSettings } from './pdf-translation-settings'
import { createJdxSelect } from './custom-select'
import { CHAT_DOCUMENT_MODE_PREF_KEY, readChatDocumentMode, saveChatDocumentMode } from './chat-document-policy'
import { bindChatQuickCommandSettings } from './chat-quick-commands-ui'
import { observeOutlineTranslationMode, OUTLINE_TRANSLATION_MODE_PREF, readOutlineTranslationMode } from './outline-translation-mode'
import { mountItemManagementSettings } from './item-management/settings-ui'
import { mountLineageSettings } from './lineage-settings'
import { mountMcpSettings } from '@/mcp/settings'
import { wireWebDAV } from './webdav-settings'

export function wireFeatureSettings(host: ZoteroLike | null, root: HTMLElement, ocrRoot: HTMLElement, show: (ocr: boolean) => void) {
  if (!host) return () => {}
  void migrateTranslationConfiguration(host)
  const doc = root.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.textContent = text; return node
  }
  const stops = [
    wireSelectionSettings(host, root.querySelector('[data-selection-settings-host]')),
    wireTranslationInterface(host, root.querySelector('[data-translation-scope="selection"]'), 'selection'),
    wireTranslationInterface(host, root.querySelector('[data-translation-scope="document"]'), 'document'),
    wirePDFTranslationSettings(host, root.querySelector('[data-translation-scope="document"]'), () => { show(true); selectSettingsGroup(ocrRoot, 'layout'); ocrRoot.querySelector<HTMLElement>('[data-pdf-engine-settings]')?.scrollIntoView?.({ block: 'start' }); ocrRoot.querySelector<HTMLElement>('[data-pdf-engine-settings] button')?.focus() }),
    wireAnalysisSettings(host, root.querySelector('[data-feature-group="analysis"]')),
    wireReferenceAISetting(host, root.querySelector('[data-feature-group="analysis"]')),
    mountItemManagementSettings(host, root.querySelector('[data-item-management-settings]')),
    mountLineageSettings(host, root.querySelector('[data-lineage-settings-host]')),
    mountMcpSettings(host, root.querySelector('[data-mcp-settings]')),
    mountClassificationSettings(root.querySelector<HTMLElement>('[data-classification-settings-host]'), () => {
      selectSettingsGroup(root, 'chat')
      const model = root.querySelector<HTMLElement>('[id$="feature-chat-model"] .jdx-select-trigger')
      model?.scrollIntoView?.({ block: 'center' })
      model?.focus()
    }),
  ]
  const commandControls = root.querySelector<HTMLElement>('[data-chat-quick-commands-settings]')
  if (commandControls) stops.push(bindChatQuickCommandSettings(commandControls, host))
  const outlineSettings = root.querySelector<HTMLElement>('[data-outline-translation-settings]')
  if (outlineSettings) {
    const row = make('div'); row.className = 'jdx-feature-model-row'
    const heading = make('div'), title = make('h3', uiText('feature-settings.outline-translation'))
    const controls = make('div'), selectHost = make('div')
    const help = make('p', uiText('feature-settings.automatic-mode-translates-new-pdf-outlines-in'))
    help.className = 'jdx-manager-settings-note jdx-pref-card-note'
    const status = make('p'); status.setAttribute('role', 'status')
    heading.append(title); controls.append(selectHost, help, status); row.append(heading, controls); outlineSettings.append(row)
    const select = createJdxSelect(selectHost, { ariaLabel: title.textContent || '' })
    const options = [
      { value: 'automatic', label: uiText('feature-settings.automatic') },
      { value: 'manual', label: uiText('feature-settings.manual') },
    ]
    const sync = () => select.setOptions(options, readOutlineTranslationMode(host))
    select.onChange(async value => {
      try {
        if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
        await settingsPrefs(host)?.set(OUTLINE_TRANSLATION_MODE_PREF, value === 'manual' ? 'manual' : 'automatic', true)
        status.textContent = ''
      } catch { status.textContent = uiText('feature-settings.could-not-save-the-setting-try-again') }
      sync()
    })
    sync()
    const stop = observeOutlineTranslationMode(host, sync)
    stops.push(() => { stop(); select.destroy(); row.remove() })
  }
  if (aiModelMigrationFailed(host)) {
    const warning = make('p', uiText('feature-settings.model-settings-migration-could-not-be-saved'))
    warning.setAttribute('role', 'status'); root.querySelector('[data-settings-task="chat"]')?.append(warning); stops.push(() => warning.remove())
  }
  const chatTask = root.querySelector<HTMLElement>('[data-settings-task="chat"]')
  if (chatTask) {
    const row = make('div'); row.className = 'jdx-feature-model-row'
    const description = make('div'), title = make('h3', uiText('feature-settings.linked-pdf-long-text'))
    const control = make('div'), selectHost = make('div')
    selectHost.dataset.chatDocumentMode = 'chat'
    const note = make('p', uiText('feature-settings.by-default-source-text-is-cut-to'))
    note.className = 'jdx-manager-settings-note jdx-pref-card-note'
    const status = make('p'); status.setAttribute('role', 'status')
    description.append(title); control.append(selectHost, note, status); row.append(description, control); chatTask.append(row)
    const select = createJdxSelect(selectHost, { ariaLabel: title.textContent || '' })
    const options = [
      { value: 'truncate', label: uiText('feature-settings.cut-to-fit-default') },
      { value: 'summarize', label: uiText('feature-settings.summarize-the-full-text-in-batches') },
    ]
    const sync = () => select.setOptions(options, readChatDocumentMode(host))
    select.onChange(async value => {
      try { await saveChatDocumentMode(host, value === 'summarize' ? 'summarize' : 'truncate'); status.textContent = uiText('feature-settings.saved-for-the-next-request') }
      catch { status.textContent = uiText('analysis-settings.could-not-save-the-setting-retry') }
      sync()
    })
    sync()
    let observer: unknown
    try { observer = settingsPrefs(host)?.registerObserver?.(CHAT_DOCUMENT_MODE_PREF_KEY, sync, true) } catch { /* 设置页仍可手动保存。 */ }
    stops.push(() => { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); select.destroy(); row.remove() })
  }
  const sections = [
    { section: root.querySelector<HTMLElement>('[data-analysis-ocr-host]')!, key: ANALYSIS_OCR_PREF, name: 'analysis', read: analysisOCREnabled,
      label: uiText('feature-settings.enhance-analysis-and-reference-extraction-with-ocr'),
      help: uiText('feature-settings.shares-one-ocr-choice-for-literature-analysis') },
  ]
  const syncControls: ((key?: string) => void)[] = []
  let disposed = false
  for (const config of sections) {
    const { section } = config
    const label = make('label'), enabled = make('input'); enabled.type = 'checkbox'; enabled.dataset.ocrSetting = config.name
    label.className = 'jdx-manager-checkbox jdx-pref-checkbox'
    label.append(enabled, make('span', config.label))
    const help = make('p', config.help)
    help.className = 'jdx-manager-settings-note jdx-pref-card-note'
    const status = make('p'); status.setAttribute('role', 'status')
    const ocrRow = make('div'); ocrRow.className = 'jdx-feature-model-row'
    const description = make('div'); description.append(make('h3', uiText('feature-settings.content-extraction')))
    const controls = make('div'); controls.append(label, help, status); controls.dataset.ocrSummaryHost = ''
    ocrRow.append(description, controls); section.append(ocrRow)
    let generation = 0
    const syncEnabled = () => { enabled.checked = config.read(host) }
    syncControls.push(key => {
      if (!enabled.disabled && (key === config.key || key === OCR_ENGINE_PREF)) status.textContent = ''
      syncEnabled()
    })
    enabled.addEventListener('change', () => { void (async () => {
      const current = ++generation, requested = enabled.checked, engine = ocrEngine(host)
      enabled.disabled = true
      status.textContent = requested ? uiText('feature-settings.checking-the-selected-ocr-engine') : ''
      try {
        if (requested) await checkOCREngine(host)
        if (disposed || current !== generation) return
        if (engine !== ocrEngine(host)) { status.textContent = uiText('feature-settings.the-engine-changed-enable-again'); return }
        if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
        await settingsPrefs(host)?.set(config.key, requested, true)
        status.textContent = requested ? uiText('feature-settings.enabled-for-the-next-extraction') : ''
      } catch { if (!disposed) status.textContent = uiText('feature-settings.could-not-enable-or-save-check-ocr') }
      finally { if (!disposed && current === generation) { enabled.disabled = false; syncEnabled() } }
    })() })
    stops.push(() => { generation++; ocrRow.remove() })
  }
  const summaries: HTMLElement[] = []
  for (const parent of [root.querySelector<HTMLElement>('[data-selection-settings-host]')!, ...sections.map(config => config.section)]) {
    const row = make('div'); row.className = 'jdx-ocr-summary'
    const summary = make('span'); summary.setAttribute('role', 'status'); summaries.push(summary)
    const button = make('button', uiText('feature-settings.configure-ocr')); button.type = 'button'; button.className = 'jdx-button'
    button.addEventListener('click', () => { show(true); selectSettingsGroup(ocrRoot, 'ocr'); ocrRoot.scrollIntoView?.({ block: 'start' }); ocrRoot.querySelector<HTMLElement>('button, input, select')?.focus() })
    row.append(summary, button); (parent.querySelector('[data-ocr-summary-host]') || parent).append(row)
    stops.push(() => row.remove())
  }
  const syncSummary = () => {
    const engine = ocrEngine(host), name = engine === 'local' ? uiText('feature-settings.local') : engine === 'jadense' ? uiText('cloud-ocr-settings.jadense-academic') : CLOUD_OCR_SERVICES[engine].name
    const localState = ocrRoot.querySelector<HTMLElement>('[data-ocr-state]')
    const cloudState = ocrRoot.querySelector<HTMLElement>(`[data-ocr-engine="${engine}"]`)?.dataset.ocrSummaryState
    const cloudLabels: Record<string, string> = { configured: uiText('feature-settings.configured-not-tested'), verified: uiText('feature-settings.test-passed'), checking: uiText('feature-settings.checking'), error: uiText('feature-settings.check-failed') }
    const state = engine === 'local'
      ? isLocalOCRPreparing(host) ? uiText('feature-settings.preparing') : cachedOCR(host) ? uiText('feature-settings.ready') : localState?.textContent || uiText('feature-settings.not-checked')
      : cloudLabels[cloudState || ''] || uiText('feature-settings.not-checked')
    for (const summary of summaries) summary.textContent = `OCR：${name} · ${state}`
  }
  const observers: unknown[] = []
  for (const key of [DOCUMENT_OCR_PREF, MARKDOWN_OCR_PREF, ANALYSIS_OCR_PREF, OCR_ENGINE_PREF, OCR_READY_PREF]) {
    try { const id = settingsPrefs(host)?.registerObserver?.(key, () => { syncControls.forEach(sync => sync(key)); syncSummary() }, true); if (id !== undefined) observers.push(id) } catch { /* 可选同步不得阻断设置。 */ }
  }
  const Observer = doc.defaultView?.MutationObserver
  const observer = Observer ? new Observer(syncSummary) : null
  observer?.observe(ocrRoot, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-ocr-state', 'data-ocr-summary-state', 'data-ocr-engine'] })
  stops.push(observeOCRProgress(host, syncSummary))
  // 说明跟随所属控件，避免长说明撑宽标签列。
  for (const row of Array.from(root.querySelectorAll<HTMLElement>('.jdx-feature-model-row'))) {
    const [labelColumn, existingControl] = Array.from(row.children)
    if (labelColumn?.tagName.toLowerCase() !== 'div' || !existingControl) continue
    let controlColumn = existingControl
    if (existingControl.tagName.toLowerCase() === 'label') {
      controlColumn = make('div'); existingControl.replaceWith(controlColumn); controlColumn.append(existingControl)
    }
    for (const note of Array.from(labelColumn.querySelectorAll(':scope > p'))) controlColumn.append(note)
  }
  const follow = root.querySelector('[id$="auto-follow-chat-model"]')?.closest('label')
  const followRow = follow?.closest('.jdx-feature-model-row')
  if (follow && followRow?.firstElementChild === follow.parentElement) {
    followRow.lastElementChild?.prepend(follow)
    followRow.firstElementChild?.append(make('h3', uiText('feature-settings.model-defaults')))
  }
  const pdfScope = root.querySelector('[data-translation-scope="document"]')
  const pdfExtractionNote = make('p', uiText('feature-settings.this-feature-reads-the-pdf-text-layer'))
  pdfExtractionNote.className = 'jdx-manager-settings-note jdx-pref-card-note'
  pdfScope?.append(pdfExtractionNote)
  stops.push(() => pdfExtractionNote.remove())
  const capacity = pdfScope?.querySelector(':scope > details')
  if (capacity) pdfScope?.append(capacity)
  for (const note of Array.from(root.querySelectorAll<HTMLElement>('[data-model-follow]'))) {
    note.textContent = uiText('feature-settings.follows-the-current-chat-model')
    const change = make('button', uiText('feature-settings.change-follow-settings')); change.type = 'button'; change.className = 'jdx-settings-link'
    change.addEventListener('click', () => { selectSettingsGroup(root, 'chat'); root.querySelector<HTMLElement>('[id$="auto-follow-chat-model"]')?.focus() })
    note.append(doc.createTextNode(' '), change)
    stops.push(() => change.remove())
  }
  stops.push(wireWebDAV(host, chatTask))
  stops.push(wireSettingsNavigation(root, '[data-settings-task]', 'chat'))
  syncControls.forEach(sync => sync()); syncSummary()
  return () => {
    disposed = true; observer?.disconnect()
    for (const id of observers) settingsPrefs(host)?.unregisterObserver?.(id)
    stops.forEach(stop => stop())
  }
}
