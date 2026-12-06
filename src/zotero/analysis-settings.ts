import { settingsPrefs } from "./settings-store"
/** 文献解析的可选偏好，由工作台和 Zotero 原生设置共用。 */
import { normalizeAnnotationSuggestion } from '@/chat/paper-analysis'
import { createJdxSelect } from './custom-select'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
import { element } from './ui/controls'

export type AnalysisMode = 'chunked' | 'sampled'

export const ANALYSIS_MODE_PREF = 'extensions.jadenseInZotero.analysisMode'
export const ANALYSIS_ANNOTATION_SUGGESTION_PREF = 'extensions.jadenseInZotero.analysisSuggestedMaxAnnotations'
export const DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION = 30
export const ANALYSIS_REFERENCES_PREF = 'extensions.jadenseInZotero.analysisReferencesEnabled'

/** 缺失或未知值默认使用智能分块解析，不因坏偏好阻断解析。 */
export function normalizeAnalysisMode(value: unknown): AnalysisMode {
  return value === 'sampled' ? 'sampled' : 'chunked'
}

/** 读取当前文献解析方式；不可读时回退默认智能分块解析。 */
export function readAnalysisMode(host: ZoteroLike): AnalysisMode {
  try { return normalizeAnalysisMode(settingsPrefs(host)?.get(ANALYSIS_MODE_PREF, true)) } catch { return 'chunked' }
}

/** 保存文献解析方式；仅对后续新解析任务生效。 */
export function saveAnalysisMode(host: ZoteroLike, mode: AnalysisMode) {
  if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
  return settingsPrefs(host)?.set(ANALYSIS_MODE_PREF, normalizeAnalysisMode(mode), true)
}

/** 未配置或损坏时默认 30 条；用户明确清空为空字符串时按文献内容自动选择。 */
export function readAnalysisAnnotationSuggestion(host: ZoteroLike): number | undefined {
  try {
    const raw = settingsPrefs(host)?.get(ANALYSIS_ANNOTATION_SUGGESTION_PREF, true)
    if (raw === undefined || raw === null) return DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION
    if (typeof raw === 'string' && !raw.trim()) return undefined
    return normalizeAnnotationSuggestion(raw) ?? DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION
  } catch {
    return DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION
  }
}

/** 只有用户明确开启时才随文献解析自动提取参考文献。 */
export function readAnalysisReferencesEnabled(host: ZoteroLike): boolean {
  try { return settingsPrefs(host)?.get(ANALYSIS_REFERENCES_PREF, true) === true } catch { return false }
}

/** Manager 与原生设置共用输入、可访问名称及跨窗口同步；保存失败仅反馈在本控件。 */
export function wireAnalysisSettings(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const doc = root.ownerDocument

  const modeRow = element(doc, 'div', 'jdx-feature-model-row')
  const modeDescription = element(doc, 'div'), modeTitle = element(doc, 'h3')
  modeTitle.textContent = uiText('解析方式', 'Analysis mode'); modeDescription.append(modeTitle)
  const modeControl = element(doc, 'div'), modeSelectHost = element(doc, 'div')
  modeSelectHost.dataset.analysisMode = ''
  const modeHelp = element(doc, 'p', 'jdx-manager-settings-note jdx-pref-card-note')
  modeHelp.textContent = uiText(
    '默认「智能分块解析」按所选模型上下文自动规划输入：大多数文献单次完整解析，超长文献按章节分块并汇总。选择「抽样截断」后，长文献会均匀抽取代表页与原句在单次请求内完成，节省 Token，但不会覆盖全部正文。仅对新解析任务生效。',
    'Smart chunked analysis (default) plans input from the selected model’s context window: most papers finish in one full pass, and very long documents split by section and synthesize. Sampling truncation evenly samples representative pages and passages into a single request to save tokens without covering the full text. Applies to new analysis tasks.',
  )
  const modeStatus = element(doc, 'p')
  modeStatus.setAttribute('role', 'status')
  modeControl.append(modeSelectHost, modeHelp, modeStatus)
  modeRow.append(modeDescription, modeControl)
  root.append(modeRow)

  const modeSelect = createJdxSelect(modeSelectHost, { ariaLabel: modeTitle.textContent || '' })
  const modeOptions: Array<{ value: AnalysisMode; label: string }> = [
    { value: 'chunked', label: uiText('智能分块解析（默认）', 'Smart chunked analysis (default)') },
    { value: 'sampled', label: uiText('抽样截断', 'Sampling truncation') },
  ]
  const syncMode = () => modeSelect.setOptions(modeOptions, readAnalysisMode(host))
  modeSelect.onChange(async value => {
    try {
      await saveAnalysisMode(host, normalizeAnalysisMode(value))
      modeStatus.textContent = uiText('已保存，下次新解析生效。', 'Saved for new analysis tasks.')
    } catch {
      modeStatus.textContent = uiText('设置保存失败，请重试。', 'Could not save the setting. Retry.')
    }
    syncMode()
  })
  let modeObserver: unknown
  try { modeObserver = settingsPrefs(host)?.registerObserver?.(ANALYSIS_MODE_PREF, syncMode, true) } catch { /* 单窗口设置仍可用。 */ }
  syncMode()

  const row = element(doc, 'div', 'jdx-feature-model-row')
  const description = element(doc, 'div'), title = element(doc, 'h3')
  title.textContent = uiText('批注数量', 'Annotation count'); description.append(title)
  const control = element(doc, 'div'), label = element(doc, 'label'), text = element(doc, 'span'), input = element(doc, 'input')
  text.textContent = uiText('批注最大建议数', 'Suggested maximum annotations')
  input.type = 'number'; input.min = '1'; input.step = '1'; input.dataset.analysisAnnotationSuggestion = ''
  input.placeholder = uiText('自动 · 根据文献内容选择', 'Automatic · Based on paper content')
  input.style.cssText = 'display:block;width:100%;box-sizing:border-box;min-width:0'
  const help = element(doc, 'p', 'jdx-manager-settings-note jdx-pref-card-note'), status = element(doc, 'p')
  help.textContent = uiText(
    '默认 30 条，作为整篇文献的软性参考：优先重要内容、合并重复，必要时模型可超过，不会截断返回批注。清空后由模型按文献内容自动选择。仅对新解析任务生效。',
    'Defaults to 30 as a soft suggestion for the whole paper: prioritizes key evidence and merges duplicates; the model may exceed it when needed and returned annotations are not cut off. Clear the field to let the model choose automatically. Applies to new analysis tasks.',
  )
  status.setAttribute('role', 'status'); label.append(text, input); control.append(label, help, status); row.append(description, control); root.append(row)
  const referenceRow = element(doc, 'div', 'jdx-feature-model-row')
  const heading = element(doc, 'div')
  heading.append(element(doc, 'h3', '', uiText('参考文献', 'References')))
  const referenceControls = element(doc, 'div')
  const referenceLabel = element(doc, 'label', 'jdx-manager-checkbox jdx-pref-checkbox')
  const checkbox = element(doc, 'input')
  checkbox.type = 'checkbox'
  checkbox.dataset.analysisReferencesEnabled = ''
  referenceLabel.append(checkbox, element(doc, 'span', '', uiText('解析文献时自动提取参考文献', 'Automatically extract references during analysis')))
  const referenceHelp = element(doc, 'p', 'jdx-manager-settings-note jdx-pref-card-note',
    uiText('关闭时，仍可在解析详情的「参考文献」中手动提取。', 'When off, you can still extract references manually from the References tab in the analysis details.'))
  const referenceStatus = element(doc, 'p')
  referenceStatus.setAttribute('role', 'status')
  referenceControls.append(referenceLabel, referenceHelp, referenceStatus)
  referenceRow.append(heading, referenceControls)
  root.append(referenceRow)

  function bindPreference(key: string, field: HTMLInputElement, feedback: HTMLElement, sync: () => void, value: () => string | boolean, savedMessage: string) {
    const change = async () => {
      try {
        if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
        await settingsPrefs(host)?.set(key, value(), true)
        feedback.textContent = savedMessage
      } catch { feedback.textContent = uiText('设置保存失败，请重试。', 'Could not save the setting. Retry.') }
      sync()
    }
    field.addEventListener('change', change)
    let observer: unknown
    try { observer = settingsPrefs(host)?.registerObserver?.(key, sync, true) } catch { /* 单窗口设置仍可用。 */ }
    sync()
    return () => {
      field.removeEventListener('change', change)
      try { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer) } catch { /* 关闭宿主时容忍清理失败。 */ }
    }
  }
  const stopSuggestion = bindPreference(ANALYSIS_ANNOTATION_SUGGESTION_PREF, input, status,
    () => { input.value = String(readAnalysisAnnotationSuggestion(host) ?? '') },
    () => {
      const trimmed = input.value.trim()
      if (!trimmed) return ''
      return String(normalizeAnnotationSuggestion(trimmed) ?? DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION)
    },
    uiText('已保存，下次新解析生效。', 'Saved for new analysis tasks.'))
  const stopReferences = bindPreference(ANALYSIS_REFERENCES_PREF, checkbox, referenceStatus,
    () => { checkbox.checked = readAnalysisReferencesEnabled(host) }, () => checkbox.checked, uiText('已保存。', 'Saved.'))
  return () => {
    try { if (modeObserver !== undefined) settingsPrefs(host)?.unregisterObserver?.(modeObserver) } catch { /* 关闭宿主时容忍清理失败。 */ }
    modeSelect.destroy()
    stopSuggestion()
    stopReferences()
    modeRow.remove()
    row.remove()
    referenceRow.remove()
  }
}
