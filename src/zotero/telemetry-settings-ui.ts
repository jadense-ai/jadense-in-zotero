/** 工作台与原生偏好共用的“产品改进计划”常规设置控件：默认关闭、跨窗口同步、透明样本预览。 */
import { copyTextToClipboard } from './connection-display'
import { afterSettingsWrite } from './settings-save'
import {
  buildTelemetrySamplePayload,
  observeTelemetryEnabled,
  probeTelemetryPdfEngineReady,
  readTelemetryEnabled,
  saveTelemetryEnabled,
  TELEMETRY_INSTALL_ID_PREF,
  type TelemetryStateHost,
} from './telemetry-state'
import { settingsPrefs } from './settings-store'
import { createChevron } from './ui/chevron'
import { THEME_PREF, uiText } from './ui-preferences'

const HTML_NS = 'http://www.w3.org/1999/xhtml'
let mountSequence = 0

export function wireTelemetrySettings(host: TelemetryStateHost | null, container: HTMLElement): () => void {
  const doc = container.ownerDocument
  const seq = ++mountSequence
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
    const node = doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K]
    if (className) node.className = className
    if (text) node.textContent = text
    return node
  }

  const root = el('section', 'jdx-telemetry-settings jdx-feature-model-row')
  root.dataset.telemetrySettings = 'true'

  const header = el('div', 'jdx-telemetry-header')
  const heading = el('h3', '', uiText('产品改进计划', 'Product Improvement Program'))
  heading.id = `jadense-telemetry-heading-${seq}`
  const help = el(
    'p',
    '',
    uiText(
      '默认关闭。开启后仅向攻玉发送匿名使用与错误统计，用于优化高频功能和排查故障；不影响任何插件功能，随时可关闭。',
      'Off by default. When enabled, sends only anonymous usage and error metrics to Jadense to prioritize features and fix bugs. Leaving it off does not limit any feature, and you can turn it off anytime.',
    ),
  )
  help.id = `jadense-telemetry-help-${seq}`
  header.append(heading, help)

  const controls = el('div', 'jdx-settings-controls jdx-telemetry-controls')
  const toggle = el('button', 'jdx-telemetry-switch')
  toggle.type = 'button'
  toggle.setAttribute('role', 'switch')
  toggle.setAttribute('aria-checked', String(readTelemetryEnabled(host)))
  toggle.setAttribute('aria-labelledby', heading.id)
  toggle.setAttribute('aria-describedby', help.id)
  toggle.dataset.telemetryToggle = 'true'
  if (!host) toggle.disabled = true

  const track = el('span', 'jdx-telemetry-track')
  track.setAttribute('aria-hidden', 'true')
  track.append(el('span', 'jdx-telemetry-thumb'))
  const toggleLabel = el(
    'span',
    'jdx-telemetry-switch-label',
    uiText('加入产品改进计划（发送匿名使用与错误统计）', 'Join Product Improvement Program (send anonymous usage & error metrics)'),
  )
  toggle.append(track, toggleLabel)

  const status = el('div', 'jdx-manager-inline-status jdx-telemetry-status')
  status.setAttribute('role', 'status')
  status.dataset.telemetryStatus = 'true'

  const scope = el('div', 'jdx-telemetry-scope')
  const buildScopeGroup = (titleText: string, items: readonly string[], kind: 'included' | 'excluded') => {
    const group = el('div', 'jdx-telemetry-scope-group')
    group.dataset.telemetryScope = kind
    group.append(el('h4', '', titleText))
    const list = el('ul')
    for (const item of items) list.append(el('li', '', item))
    group.append(list)
    return group
  }
  scope.append(
    buildScopeGroup(
      uiText('仅采集的匿名信息', 'Shared (anonymous only)'),
      [
        uiText('独立随机安装 ID（与攻玉账号完全隔离；关闭即清除）', 'Separate random install ID (never linked to your Jadense account; cleared on opt-out)'),
        uiText('插件与 Zotero 版本、系统平台、界面语言、引擎就绪与接入类别', 'Plugin & Zotero versions, OS, UI language, engine readiness, and connection types'),
        uiText('核心功能使用次数、结果状态与量化耗时区间', 'Core feature usage counts, outcomes, and coarse duration buckets'),
        uiText('脱敏错误码、失败阶段与 HTTP 状态码', 'Sanitized error codes, failure stages, and HTTP status codes'),
      ],
      'included',
    ),
    buildScopeGroup(
      uiText('绝不采集的内容', 'Never collected'),
      [
        uiText('文献标题、全文、批注、参考文献、对话与译文内容', 'Paper titles, full text, annotations, references, chat prompts, or translations'),
        uiText('API 密钥、访问令牌、自定义接口地址或模型名称', 'API keys, access tokens, custom endpoints, or model names'),
        uiText('本机文件路径、Zotero 或攻玉账号身份信息', 'Local file paths or Zotero / Jadense account identities'),
      ],
      'excluded',
    ),
  )

  const previewWrap = el('div', 'jdx-telemetry-preview-wrap')
  const previewPanelId = `jadense-telemetry-preview-panel-${seq}`
  const previewToggle = el('button', 'jdx-telemetry-preview-toggle')
  previewToggle.type = 'button'
  previewToggle.setAttribute('aria-expanded', 'false')
  previewToggle.setAttribute('aria-controls', previewPanelId)
  previewToggle.dataset.telemetryPreviewToggle = 'true'
  previewToggle.append(
    createChevron(doc, 'jdx-telemetry-chevron', 'right', 14),
    el('span', '', uiText('查看上报样本', 'Preview sample payload')),
  )

  const previewPanel = el('div', 'jdx-telemetry-preview-panel')
  previewPanel.id = previewPanelId
  previewPanel.hidden = true
  previewPanel.dataset.telemetryPreviewPanel = 'true'

  const previewNote = el(
    'p',
    'jdx-telemetry-preview-note',
    uiText(
      '以下为按当前环境在本地生成的 JSON 上报结构样本；未开启开关前不会发起任何网络请求。',
      'Locally generated JSON sample for your current environment. No network request is sent while the toggle is off.',
    ),
  )
  const previewPre = el('pre', 'jdx-telemetry-preview')
  previewPre.dataset.telemetryPreview = 'true'
  const previewCode = el('code')
  previewPre.append(previewCode)

  const previewActions = el('div', 'jdx-manager-actions jdx-telemetry-preview-actions')
  const copyButton = el('button', '', uiText('复制样本', 'Copy sample'))
  copyButton.type = 'button'
  copyButton.dataset.telemetryCopySample = 'true'
  const copyStatus = el('span', 'jdx-manager-inline-status jdx-telemetry-copy-status')
  copyStatus.setAttribute('role', 'status')
  copyStatus.dataset.telemetryCopyStatus = 'true'
  previewActions.append(copyButton, copyStatus)

  previewPanel.append(previewNote, previewPre, previewActions)
  previewWrap.append(previewToggle, previewPanel)
  controls.append(toggle, status, scope, previewWrap)
  root.append(header, controls)

  const target = container.matches('.jdx-manager-settings-card, .jdx-pref-card, [data-settings-section="general"]')
    ? container
    : container.querySelector<HTMLElement>('.jdx-manager-settings-card, .jdx-pref-card, [data-settings-section="general"]') ?? container
  const anchor = target.querySelector<HTMLElement>(':scope > #jadense-general-status, :scope > #jadense-in-zotero-general-status, :scope > [role="status"]')
  if (anchor && anchor.parentElement === target) target.insertBefore(root, anchor)
  else target.append(root)

  let disposed = false
  let lastPreviewJson = ''

  const renderPreview = () => {
    if (previewPanel.hidden) return
    lastPreviewJson = JSON.stringify(buildTelemetrySamplePayload(host), null, 2)
    previewCode.textContent = lastPreviewJson
  }

  const sync = (enabled: boolean) => {
    toggle.setAttribute('aria-checked', String(enabled))
    root.dataset.telemetryEnabled = String(enabled)
    if (!previewPanel.hidden) renderPreview()
  }

  toggle.addEventListener('click', () => {
    if (!host) return
    const next = !readTelemetryEnabled(host)
    afterSettingsWrite(saveTelemetryEnabled(host, next), saved => {
      if (disposed) return
      const actual = readTelemetryEnabled(host)
      sync(actual)
      if (!saved) {
        status.dataset.kind = 'error'
        status.textContent = uiText('设置未能保存，请重试。', 'Could not save settings. Please try again.')
        return
      }
      status.dataset.kind = 'success'
      status.textContent = actual
        ? uiText('已加入产品改进计划，感谢支持。', 'Joined the Product Improvement Program. Thank you.')
        : uiText('已退出产品改进计划，本地匿名 ID 已清除。', 'Left the Product Improvement Program and cleared the local anonymous ID.')
    })
  })

  previewToggle.addEventListener('click', () => {
    const nextExpanded = previewPanel.hidden
    previewPanel.hidden = !nextExpanded
    previewToggle.setAttribute('aria-expanded', String(nextExpanded))
    copyStatus.textContent = ''
    delete copyStatus.dataset.kind
    if (nextExpanded) {
      renderPreview()
      if (host) {
        void probeTelemetryPdfEngineReady(host).then(() => {
          if (!disposed && !previewPanel.hidden) renderPreview()
        }).catch(() => undefined)
      }
    }
  })

  copyButton.addEventListener('click', () => {
    if (!lastPreviewJson) renderPreview()
    void copyTextToClipboard(host, lastPreviewJson).then(copied => {
      if (disposed) return
      copyStatus.dataset.kind = copied ? 'success' : 'error'
      copyStatus.textContent = copied
        ? uiText('已复制样本 JSON。', 'Sample JSON copied.')
        : uiText('未能自动复制，请手动选择上方内容复制。', 'Could not copy automatically. Select and copy the sample above.')
    })
  })

  const stopObserver = observeTelemetryEnabled(host, sync)
  const extraObservers: unknown[] = []
  const prefs = settingsPrefs(host)
  if (prefs) {
    for (const key of [THEME_PREF, TELEMETRY_INSTALL_ID_PREF]) {
      try {
        const id = prefs.registerObserver(key, renderPreview, true)
        if (id !== undefined) extraObservers.push(id)
      } catch { /* 可选预览刷新监听不阻断设置页。 */ }
    }
  }

  return () => {
    if (disposed) return
    disposed = true
    stopObserver()
    for (const id of extraObservers) {
      try { prefs?.unregisterObserver?.(id) } catch { /* 卸载无需阻断。 */ }
    }
    root.remove()
  }
}
