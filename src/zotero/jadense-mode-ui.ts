/** 工作台连接设置中的模式开关。授权完成后才启用，临时反馈限时清理。 */
import { createJadenseBrandIcon } from './jadense-brand'
import type { ZoteroLike } from './runtime'
import { jadenseAiClient } from './jadense-ai'
import { localOCRReadiness } from './local-ocr'
import { modeEnabled, MODE_CONSENT_PREF, observeJadenseMode, saveJadenseMode } from './jadense-mode-state'
import { uiText } from './ui-preferences'
export function wireJadenseMode(host: ZoteroLike, root: HTMLElement, openConnection: () => void = () => {}) {
  const doc = root.ownerDocument, ns = 'http://www.w3.org/1999/xhtml'
  const wrap = doc.createElementNS(ns, 'div'); wrap.className = 'jdx-mode-control'
  const button = doc.createElementNS(ns, 'button') as HTMLButtonElement
  button.type = 'button'; button.className = 'jdx-mode-switch'; button.setAttribute('role', 'switch')
  button.setAttribute('aria-label', uiText('攻玉模式', 'Jadense mode'))
  const track = doc.createElementNS(ns, 'span'); track.className = 'jdx-mode-track'; track.setAttribute('aria-hidden', 'true')
  const thumb = doc.createElementNS(ns, 'span'); thumb.className = 'jdx-mode-thumb'
  const logo = createJadenseBrandIcon(doc, { size: 12, monochrome: true })
  logo.setAttribute('class', 'jdx-mode-logo')
  thumb.append(logo); track.append(thumb)
  const label = doc.createElementNS(ns, 'span'); label.className = 'jdx-mode-label'; label.textContent = uiText('攻玉模式', 'Jadense mode'); button.append(track, label)
  const description = doc.createElementNS(ns, 'p')
  description.id = 'jadense-connection-mode-description'
  description.className = 'jdx-conn-meta'
  description.textContent = uiText('开启后使用攻玉的 Jev 分类与前沿初筛。本机 OCR 未就绪时可使用攻玉 OCR。', 'Use Jadense for Jev classification and Frontier Radar screening, and for OCR when local OCR is unavailable.')
  button.setAttribute('aria-describedby', description.id)
  const status = doc.createElementNS(ns, 'div'); status.setAttribute('role', 'status'); status.className = 'jdx-mode-status jdx-manager-inline-status jdx-conn-status-banner'
  wrap.append(button, description, status); root.append(wrap)
  let pending = false, disposed = false, revision = 0, checking = false, retryAfterCheck = false
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  const clearStatus = () => { clearTimeout(statusTimer); statusTimer = undefined; status.textContent = '' }
  // 错误留出阅读时间，其余反馈短暂出现；新操作和卸载不能留下旧提示或定时器。
  const showStatus = (state: 'notice' | 'success' | 'error', text: string) => {
    clearStatus(); status.dataset.kind = state; status.textContent = text
    statusTimer = setTimeout(clearStatus, state === 'error' ? 5000 : 3000)
  }
  const dismissOutside = (event: Event) => { if (!wrap.contains(event.target as Node)) clearStatus() }
  const dismissEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') clearStatus() }
  doc.addEventListener('pointerdown', dismissOutside)
  doc.addEventListener('keydown', dismissEscape)
  const update = () => {
    button.setAttribute('aria-checked', String(modeEnabled(host)))
    button.title = pending ? uiText('攻玉模式：等待连接；点击取消开启', 'Jadense mode: waiting for connection; click to cancel') : uiText(`攻玉模式：${modeEnabled(host) ? '已开启' : '已关闭'}。接管 Jev；本机 OCR 未就绪时使用攻玉。当前任务保持原配置。`, `Jadense mode: ${modeEnabled(host) ? 'on' : 'off'}. Use Jadense for Jev and when local OCR is unprepared. Current tasks keep their configuration.`)
  }
  const stopMode = observeJadenseMode(host, update)
  const enable = async () => {
    if (!pending || checking || disposed) return
    checking = true; const current = revision
    try {
      const catalog = await jadenseAiClient(host).getZoteroAiCapabilities()
      if (!catalog.decision?.authorized || !catalog.ocr?.authorized) throw new Error(uiText('当前账号连接未获使用 Jev 和 OCR 的授权，请在「连接攻玉」中重新授权。', 'Your connection lacks access to Jev and OCR. Authorize it again in Connect Jadense.'))
      const ready = await localOCRReadiness(host)
      if (disposed || current !== revision || !pending) return
      saveJadenseMode(host, true, ready); pending = false
      showStatus(ready === null ? 'notice' : 'success', ready === null ? uiText('已开启；本机状态未确认，保留原 OCR 引擎。', 'Enabled; local readiness unknown, OCR selection retained.') : uiText('已开启', 'Enabled'))
    } catch (error) {
      if (!disposed && current === revision) { showStatus('error', error instanceof Error ? error.message : uiText('请先连接攻玉。', 'Connect Jadense first.')); openConnection() }
    } finally { checking = false; if (!disposed) { update(); if (retryAfterCheck) { retryAfterCheck = false; void enable() } } }
  }
  button.addEventListener('click', () => {
    clearStatus()
    if (modeEnabled(host)) { revision++; pending = false; saveJadenseMode(host, false); showStatus('success', uiText('已关闭，新任务使用原配置。', 'Disabled; new tasks use your original settings.')); update(); return }
    if (pending) { revision++; pending = false; showStatus('notice', uiText('已取消开启。', 'Activation canceled.')); update(); return }
    if (host.Prefs?.get(MODE_CONSENT_PREF, true) !== true) {
      const accepted = doc.defaultView?.confirm(uiText('开启攻玉模式，让攻玉为你提供 Jev 智能分类与 OCR 识别服务。\n\nJev 无需另配模型密钥；本机 OCR 未就绪时，攻玉可接力完成识别。你仍可自由选择 OCR 引擎。\n\n是否开启攻玉模式？', 'Let Jadense handle your Jev classification and OCR needs.\n\nJev works without a separate model API key. When local OCR is not ready, Jadense can take over recognition. You can still choose your preferred OCR engine.\n\nEnable Jadense mode?'))
      if (!accepted) return
      host.Prefs?.set(MODE_CONSENT_PREF, true, true)
    }
    status.textContent = ''; pending = true; revision++; update(); void enable()
  })
  // token 使用 Zotero 默认命名空间；不能误用 global=true。
  const tokenObserver = host.Prefs?.registerObserver?.('extensions.jadenseInZotero.token', () => { if (pending) { revision++; if (checking) retryAfterCheck = true; else void enable() } })
  return () => { disposed = true; revision++; pending = false; clearStatus(); doc.removeEventListener('pointerdown', dismissOutside); doc.removeEventListener('keydown', dismissEscape); stopMode(); if (tokenObserver !== undefined) host.Prefs?.unregisterObserver?.(tokenObserver); wrap.remove() }
}
