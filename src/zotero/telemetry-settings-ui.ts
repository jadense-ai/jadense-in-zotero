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
  const heading = el('h3', '', uiText('telemetry-settings-ui.product-improvement-program'))
  heading.id = `jadense-telemetry-heading-${seq}`
  const help = el(
    'p',
    '',
    uiText('telemetry-settings-ui.off-by-default-when-enabled-sends-only'),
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
    uiText('telemetry-settings-ui.join-product-improvement-program-send-anonymous-usage'),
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
      uiText('telemetry-settings-ui.shared-anonymous-only'),
      [
        uiText('telemetry-settings-ui.separate-random-install-id-never-linked-to'),
        uiText('telemetry-settings-ui.plugin-zotero-versions-os-ui-language-engine'),
        uiText('telemetry-settings-ui.core-feature-usage-counts-outcomes-and-coarse'),
        uiText('telemetry-settings-ui.sanitized-error-codes-failure-stages-and-http'),
      ],
      'included',
    ),
    buildScopeGroup(
      uiText('telemetry-settings-ui.never-collected'),
      [
        uiText('telemetry-settings-ui.paper-titles-full-text-annotations-references-chat'),
        uiText('telemetry-settings-ui.api-keys-access-tokens-custom-endpoints-or'),
        uiText('telemetry-settings-ui.local-file-paths-or-zotero-jadense-account'),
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
    el('span', '', uiText('telemetry-settings-ui.preview-sample-payload')),
  )

  const previewPanel = el('div', 'jdx-telemetry-preview-panel')
  previewPanel.id = previewPanelId
  previewPanel.hidden = true
  previewPanel.dataset.telemetryPreviewPanel = 'true'

  const previewNote = el(
    'p',
    'jdx-telemetry-preview-note',
    uiText('telemetry-settings-ui.locally-generated-json-sample-for-your-current'),
  )
  const previewPre = el('pre', 'jdx-telemetry-preview')
  previewPre.dataset.telemetryPreview = 'true'
  const previewCode = el('code')
  previewPre.append(previewCode)

  const previewActions = el('div', 'jdx-manager-actions jdx-telemetry-preview-actions')
  const copyButton = el('button', '', uiText('telemetry-settings-ui.copy-sample'))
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
        status.textContent = uiText('telemetry-settings-ui.could-not-save-settings-please-try-again')
        return
      }
      status.dataset.kind = 'success'
      status.textContent = actual
        ? uiText('telemetry-settings-ui.joined-the-product-improvement-program-thank-you')
        : uiText('telemetry-settings-ui.left-the-product-improvement-program-and-cleared')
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
        ? uiText('telemetry-settings-ui.sample-json-copied')
        : uiText('telemetry-settings-ui.could-not-copy-automatically-select-and-copy')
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
