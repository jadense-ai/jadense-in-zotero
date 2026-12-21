import { settingsPrefs } from "./settings-store"
import { readTranslationInterface, TRANSLATION_INTERFACE_PREFS } from './translation-interface'
import { machineServices } from '@/chat/machine-services'
/** Manager、原生偏好与 Reader 共用的上下文预算编辑；配置不触发翻译。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
import { READING_BUDGET_PREF, readingTranslationBudget, refreshTranslationLimits, saveReadingTranslationBudget, type ReadingBudgetMode } from './translation-budget'
import { element } from './ui/controls'
import { featureModelDescription, observeAiModelSettings } from './ai-settings'

export function wireReadingBudgetSettings(host: ZoteroLike, root: HTMLElement, modes: ReadingBudgetMode[] = ['pdf', 'simple']) {
  const doc = root.ownerDocument, container = element(doc, 'div'), inputs = new Map<ReadingBudgetMode, { input: HTMLInputElement; help: HTMLElement }>()
  container.dataset.readingBudgets = ''
  for (const mode of modes) {
    const row = element(doc, 'div', 'jdx-feature-model-row jdx-reading-budget-row'), label = element(doc, 'label'), input = element(doc, 'input'), help = element(doc, 'p', 'jdx-manager-settings-note jdx-pref-card-note')
    const title = element(doc, 'span', 'jdx-reading-budget-label')
    title.textContent = mode === 'pdf' ? uiText('translation-budget-settings.pdf-translation-context') : uiText('translation-budget-settings.reading-translation-context')
    input.type = 'number'; input.min = '1'; input.step = '1'; input.dataset.readingBudget = mode; input.style.cssText = 'display:block;width:100%;box-sizing:border-box;min-width:0'
    help.style.cssText = 'white-space:normal;font-size:12px;line-height:1.6'; label.append(title, input); row.append(label, help); container.append(row)
    input.addEventListener('change', async () => {
      try { await saveReadingTranslationBudget(host, mode, input.value ? Number(input.value) : undefined); sync() }
      catch { sync(); help.textContent = uiText('translation-budget-settings.could-not-save-the-budget-retry') }
    })
    inputs.set(mode, { input, help })
  }
  const summary = element(doc, 'div', 'jdx-reading-model-summary'), summaryLabel = element(doc, 'span', 'jdx-reading-budget-label'), summaryValue = element(doc, 'strong', 'jdx-reading-model-value'), summaryHint = element(doc, 'span', 'jdx-reading-model-hint')
  summary.append(summaryLabel, summaryValue, summaryHint); container.prepend(summary); root.append(container)
  const sync = () => {
    const service = readTranslationInterface(host, 'document')
    summaryLabel.textContent = service.kind === 'machine' ? uiText('translation-budget-settings.current-service') : uiText('manager-quick-start.translation-model')
    summaryValue.textContent = service.kind === 'machine' ? machineServices[service.service].name : featureModelDescription(host, 'translation')
    summaryHint.textContent = uiText('translation-budget-settings.free-services-settings-features-bilingual-pdf-translation')
    for (const [mode, { input, help }] of inputs) {
      input.disabled = service.kind === 'machine'
      const budget = readingTranslationBudget(host, mode)
      if (doc.activeElement !== input) input.value = budget.automatic ? '' : String(budget.contextWindow)
      input.placeholder = uiText('translation-budget-settings.automatic-tokens', { value: budget.contextWindow.toLocaleString() })
      if (budget.maximum) input.max = String(budget.maximum); else input.removeAttribute('max')
      help.textContent = uiText('translation-budget-settings.leave-blank-to-follow-the-model-automatically') + ' ' +
        (budget.maximum ? uiText('translation-budget-settings.model-limit-tokens', { value: budget.maximum.toLocaleString() }) : uiText('translation-budget-settings.model-capacity-is-unavailable-using-a-compatibility'))
    }
  }
  let disposed = false
  const refresh = () => { sync(); if (readTranslationInterface(host, 'document').kind === 'ai') void refreshTranslationLimits(host).then(() => { if (!disposed) sync() }) }
  const stopModels = observeAiModelSettings(host, refresh)
  refresh(); container.addEventListener('focusin', refresh)
  let serviceObserver: unknown
  try { serviceObserver = settingsPrefs(host)?.registerObserver?.(TRANSLATION_INTERFACE_PREFS.document, sync, true) } catch { /* Optional observer. */ }
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(READING_BUDGET_PREF, sync, true) } catch { /* 单窗口编辑仍然生效。 */ }
  return () => { disposed = true; stopModels(); if (serviceObserver !== undefined) settingsPrefs(host)?.unregisterObserver?.(serviceObserver); if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); container.remove() }
}
