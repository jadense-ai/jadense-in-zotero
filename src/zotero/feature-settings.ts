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
    const heading = make('div'), title = make('h3', uiText('大纲翻译', 'Outline translation'))
    const controls = make('div'), selectHost = make('div')
    const help = make('p', uiText('自动模式在导入新 PDF 后静默翻译。手动模式下，点击阅读器大纲中的翻译图标。大纲标题发送到选文翻译所用的服务。', 'Automatic mode translates new PDF outlines in the background. In manual mode, use the translation icon in the reader outline. Outline headings go to the service configured for selection translation.'))
    help.className = 'jdx-manager-settings-note jdx-pref-card-note'
    const status = make('p'); status.setAttribute('role', 'status')
    heading.append(title); controls.append(selectHost, help, status); row.append(heading, controls); outlineSettings.append(row)
    const select = createJdxSelect(selectHost, { ariaLabel: title.textContent || '' })
    const options = [
      { value: 'automatic', label: uiText('自动', 'Automatic') },
      { value: 'manual', label: uiText('手动', 'Manual') },
    ]
    const sync = () => select.setOptions(options, readOutlineTranslationMode(host))
    select.onChange(async value => {
      try {
        if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
        await settingsPrefs(host)?.set(OUTLINE_TRANSLATION_MODE_PREF, value === 'manual' ? 'manual' : 'automatic', true)
        status.textContent = ''
      } catch { status.textContent = uiText('设置保存失败，请重试。', 'Could not save the setting. Try again.') }
      sync()
    })
    sync()
    const stop = observeOutlineTranslationMode(host, sync)
    stops.push(() => { stop(); select.destroy(); row.remove() })
  }
  if (aiModelMigrationFailed(host)) {
    const warning = make('p', uiText('模型设置迁移未能保存，当前继续使用旧配置；重新打开设置可重试。', 'Model settings migration could not be saved. Existing settings remain active; reopen settings to retry.'))
    warning.setAttribute('role', 'status'); root.querySelector('[data-settings-task="chat"]')?.append(warning); stops.push(() => warning.remove())
  }
  const chatTask = root.querySelector<HTMLElement>('[data-settings-task="chat"]')
  if (chatTask) {
    const row = make('div'); row.className = 'jdx-feature-model-row'
    const description = make('div'), title = make('h3', uiText('关联 PDF 长文处理', 'Linked PDF long text'))
    const control = make('div'), selectHost = make('div')
    selectHost.dataset.chatDocumentMode = 'chat'
    const note = make('p', uiText('默认按本轮容量截取原文；图片解读也沿用此设置。分批概括全文会增加等待时间和模型请求，只在关联 PDF 超出容量时运行。', 'By default, source text is cut to fit this request; image interpretation uses the same setting. Summarizing the full PDF adds model requests and waiting time, and runs only when linked PDF text exceeds capacity.'))
    note.className = 'jdx-manager-settings-note jdx-pref-card-note'
    const status = make('p'); status.setAttribute('role', 'status')
    description.append(title); control.append(selectHost, note, status); row.append(description, control); chatTask.append(row)
    const select = createJdxSelect(selectHost, { ariaLabel: title.textContent || '' })
    const options = [
      { value: 'truncate', label: uiText('按容量截取（默认）', 'Cut to fit (default)') },
      { value: 'summarize', label: uiText('分批概括全文', 'Summarize the full text in batches') },
    ]
    const sync = () => select.setOptions(options, readChatDocumentMode(host))
    select.onChange(async value => {
      try { await saveChatDocumentMode(host, value === 'summarize' ? 'summarize' : 'truncate'); status.textContent = uiText('已保存，下次发送生效。', 'Saved for the next request.') }
      catch { status.textContent = uiText('设置保存失败，请重试。', 'Could not save the setting. Retry.') }
      sync()
    })
    sync()
    let observer: unknown
    try { observer = settingsPrefs(host)?.registerObserver?.(CHAT_DOCUMENT_MODE_PREF_KEY, sync, true) } catch { /* 设置页仍可手动保存。 */ }
    stops.push(() => { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); select.destroy(); row.remove() })
  }
  const sections = [
    { section: root.querySelector<HTMLElement>('[data-analysis-ocr-host]')!, key: ANALYSIS_OCR_PREF, name: 'analysis', read: analysisOCREnabled,
      label: uiText('文献解析与参考文献识别 OCR 增强', 'Enhance analysis and reference extraction with OCR'),
      help: uiText('统一控制文献解析与参考文献提取的原文识别。关闭时使用文字层，OCR 失败时回退；定位批注还需要有效页坐标。参考文献核验无需 OCR；下方 AI 开关只控制未识别条目的模型补充识别。', 'Shares one OCR choice for literature analysis and reference extraction. Uses the text layer when off or on OCR failure; annotations also require page coordinates. Reference verification needs no OCR; the AI switch below only controls model assistance for unresolved references.') },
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
    const description = make('div'); description.append(make('h3', uiText('内容提取', 'Content extraction')))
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
      status.textContent = requested ? uiText('正在检查所选 OCR 引擎…', 'Checking the selected OCR engine…') : ''
      try {
        if (requested) await checkOCREngine(host)
        if (disposed || current !== generation) return
        if (engine !== ocrEngine(host)) { status.textContent = uiText('引擎已变更，请重新开启。', 'The engine changed. Enable again.'); return }
        if (!settingsPrefs(host)?.set) throw new Error('Preferences unavailable')
        await settingsPrefs(host)?.set(config.key, requested, true)
        status.textContent = requested ? uiText('已开启，下次提取生效。', 'Enabled for the next extraction.') : ''
      } catch { if (!disposed) status.textContent = uiText('未能开启或保存，请在 OCR 配置检查引擎后重试。', 'Could not enable or save. Check OCR configuration and retry.') }
      finally { if (!disposed && current === generation) { enabled.disabled = false; syncEnabled() } }
    })() })
    stops.push(() => { generation++; ocrRow.remove() })
  }
  const summaries: HTMLElement[] = []
  for (const parent of [root.querySelector<HTMLElement>('[data-selection-settings-host]')!, ...sections.map(config => config.section)]) {
    const row = make('div'); row.className = 'jdx-ocr-summary'
    const summary = make('span'); summary.setAttribute('role', 'status'); summaries.push(summary)
    const button = make('button', uiText('配置 OCR', 'Configure OCR')); button.type = 'button'; button.className = 'jdx-button'
    button.addEventListener('click', () => { show(true); selectSettingsGroup(ocrRoot, 'ocr'); ocrRoot.scrollIntoView?.({ block: 'start' }); ocrRoot.querySelector<HTMLElement>('button, input, select')?.focus() })
    row.append(summary, button); (parent.querySelector('[data-ocr-summary-host]') || parent).append(row)
    stops.push(() => row.remove())
  }
  const syncSummary = () => {
    const engine = ocrEngine(host), name = engine === 'local' ? uiText('本机', 'Local') : engine === 'jadense' ? uiText('攻玉学术', 'Jadense Academic') : CLOUD_OCR_SERVICES[engine].name
    const localState = ocrRoot.querySelector<HTMLElement>('[data-ocr-state]')
    const cloudState = ocrRoot.querySelector<HTMLElement>(`[data-ocr-engine="${engine}"]`)?.dataset.ocrSummaryState
    const cloudLabels: Record<string, string> = { configured: uiText('已配置 · 尚未测试', 'Configured · Not tested'), verified: uiText('测试通过', 'Test passed'), checking: uiText('正在检查', 'Checking'), error: uiText('检查失败', 'Check failed') }
    const state = engine === 'local'
      ? isLocalOCRPreparing(host) ? uiText('正在准备', 'Preparing') : cachedOCR(host) ? uiText('已就绪', 'Ready') : localState?.textContent || uiText('尚未检查', 'Not checked')
      : cloudLabels[cloudState || ''] || uiText('尚未检查', 'Not checked')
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
    followRow.firstElementChild?.append(make('h3', uiText('模型跟随', 'Model defaults')))
  }
  const pdfScope = root.querySelector('[data-translation-scope="document"]')
  const pdfExtractionNote = make('p', uiText('此功能读取 PDF 文字层，并由版面解析引擎生成保留版面的译文 PDF，不使用 OCR 增强设置。OCR 负责从图像识字，不能替代译文排版。当前未提供引擎失败后自动切换为纯文本对照的功能；扫描页保留原文。', 'This feature reads the PDF text layer and uses the layout engine to typeset a translated PDF. It does not use OCR enhancement settings. OCR recognizes image text and cannot replace typesetting. Automatic fallback to text-only comparison is not currently available; scanned pages retain the original.'))
  pdfExtractionNote.className = 'jdx-manager-settings-note jdx-pref-card-note'
  pdfScope?.append(pdfExtractionNote)
  stops.push(() => pdfExtractionNote.remove())
  const capacity = pdfScope?.querySelector(':scope > details')
  if (capacity) pdfScope?.append(capacity)
  for (const note of Array.from(root.querySelectorAll<HTMLElement>('[data-model-follow]'))) {
    note.textContent = uiText('跟随当前对话模型。', 'Follows the current Chat model.')
    const change = make('button', uiText('调整跟随规则', 'Change follow settings')); change.type = 'button'; change.className = 'jdx-settings-link'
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
