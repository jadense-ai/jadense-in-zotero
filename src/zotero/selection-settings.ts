import { settingsPrefs } from "./settings-store"
/** 工作台与原生功能配置共用选文设置，沿用 Reader 已有偏好和跨窗口同步。 */
import type { ZoteroLike } from './runtime'
import { createJdxSelect } from './custom-select'
import { uiText } from './ui-preferences'
import { SELECTION_PREF, readSelectionPreferences, saveSelectionPreferences } from './selection-preferences'
import { OCR_SELECTION_PREF, readSelectionOCR } from './local-ocr'

/** 设置变化只保存偏好；不触发当前选文的翻译、引用或 OCR。 */
export function wireSelectionSettings(host: ZoteroLike | null, root: HTMLElement | null) {
  if (!host || !root) return () => {}
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = root.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    node.textContent = text
    return node
  }
  const body = make('div'); body.className = 'jdx-selection-settings'; body.dataset.selectionSettings = ''
  const behaviorRoot = make('div')
  const behavior = createJdxSelect(behaviorRoot, { ariaLabel: uiText('selection-settings.after-selecting-text'), popupWidth: 300 })
  const syncBehavior = () => behavior.setOptions([
    { value: 'wait', label: uiText('selection-settings.wait') },
    { value: 'translate', label: uiText('selection-settings.translate-automatically') },
    { value: 'quote', label: uiText('selection-settings.quote-in-a-new-chat') },
  ], readSelectionPreferences(host).behavior)
  behavior.onChange(async value => {
    try { await saveSelectionPreferences(host, { behavior: value === 'translate' || value === 'quote' ? value : 'wait' }) } catch { /* 报告后恢复已提交状态。 */ }
    syncBehavior()
    status.textContent = readSelectionPreferences(host).behavior === value ? '' : uiText('jadense-mode-ui.could-not-save-settings-retry')
  })
  const label = make('label'); label.className = 'jdx-manager-checkbox jdx-pref-checkbox'
  const selection = make('input'); selection.type = 'checkbox'; selection.dataset.ocrSetting = 'selection'
  const selectionTitle = uiText('selection-settings.enhance-selected-text-extraction-with-ocr')
  selection.setAttribute('aria-label', selectionTitle)
  label.append(selection, make('span', selectionTitle))
  const help = make('p', uiText('selection-settings.uses-the-pdf-text-layer-by-default'))
  help.className = 'jdx-manager-settings-note jdx-pref-card-note'
  const status = make('p'); status.setAttribute('role', 'status')
  const syncSelection = () => { selection.checked = readSelectionOCR(host) }
  selection.addEventListener('change', async () => {
    try { await settingsPrefs(host)?.set(OCR_SELECTION_PREF, selection.checked, true); status.textContent = '' }
    catch { status.textContent = uiText('selection-settings.could-not-save-selection-ocr-setting-please') }
    syncSelection()
  })
  const behaviorRow = make('div'); behaviorRow.className = 'jdx-feature-model-row'
  const behaviorLabel = make('div'); behaviorLabel.append(make('h3', uiText('selection-settings.after-selecting-text')))
  behaviorRow.append(behaviorLabel, behaviorRoot)
  const ocrRow = make('div'); ocrRow.className = 'jdx-feature-model-row'
  const description = make('div'); description.append(make('h3', uiText('selection-settings.text-extraction')))
  const controls = make('div'); controls.append(label, help, status); controls.dataset.ocrSummaryHost = ''
  ocrRow.append(description, controls)
  body.append(behaviorRow, ocrRow)
  root.append(body)
  syncBehavior(); syncSelection()
  const observers: unknown[] = []
  for (const [key, sync] of [[SELECTION_PREF, syncBehavior], [OCR_SELECTION_PREF, syncSelection]] as const) {
    try { const observer = settingsPrefs(host)?.registerObserver?.(key, sync, true); if (observer !== undefined) observers.push(observer) } catch { /* 可选跨窗同步不阻断设置。 */ }
  }
  return () => { observers.forEach(observer => settingsPrefs(host)?.unregisterObserver?.(observer)); behavior.destroy(); body.remove() }
}
