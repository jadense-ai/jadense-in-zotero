import { settingsPrefs } from "./settings-store"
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
  button.setAttribute('aria-label', uiText('jadense-mode-ui.jadense-mode'))
  const track = doc.createElementNS(ns, 'span'); track.className = 'jdx-mode-track'; track.setAttribute('aria-hidden', 'true')
  const thumb = doc.createElementNS(ns, 'span'); thumb.className = 'jdx-mode-thumb'
  const logo = createJadenseBrandIcon(doc, { size: 12, monochrome: true })
  logo.setAttribute('class', 'jdx-mode-logo')
  thumb.append(logo); track.append(thumb)
  const label = doc.createElementNS(ns, 'span'); label.className = 'jdx-mode-label'; label.textContent = uiText('jadense-mode-ui.jadense-mode'); button.append(track, label)
  const description = doc.createElementNS(ns, 'p')
  description.id = 'jadense-connection-mode-description'
  description.className = 'jdx-conn-meta'
  description.textContent = uiText('jadense-mode-ui.enable-this-mode-to-use-jadense-ocr')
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
    button.title = pending ? uiText('jadense-mode-ui.waiting-for-connection-click-to-cancel') : uiText('jadense-mode-ui.jadense-mode-is', { modeEnabled: modeEnabled(host) ? uiText('jadense-mode-ui.on') : uiText('jadense-mode-ui.off') })
  }
  const stopMode = observeJadenseMode(host, update)
  const enable = async () => {
    if (!pending || checking || disposed) return
    checking = true; const current = revision
    try {
      const catalog = await jadenseAiClient(host).getZoteroAiCapabilities()
      if (!catalog.ocr?.authorized) throw new Error(uiText('jadense-ai.your-connection-lacks-access-to-jadense-ocr'))
      const ready = await localOCRReadiness(host)
      if (disposed || current !== revision || !pending) return
      await saveJadenseMode(host, true, ready); pending = false
      showStatus(ready === null ? 'notice' : 'success', ready === null ? uiText('jadense-mode-ui.enabled-local-readiness-unknown-ocr-selection-retained') : uiText('jadense-mode-ui.enabled'))
    } catch (error) {
      if (!disposed && current === revision) { showStatus('error', error instanceof Error ? error.message : uiText('jadense-mode-ui.connect-jadense-first')); openConnection() }
    } finally { checking = false; if (!disposed) { update(); if (retryAfterCheck) { retryAfterCheck = false; void enable() } } }
  }
  button.addEventListener('click', async () => {
    clearStatus()
    if (modeEnabled(host)) {
      revision++; pending = false
      try { await saveJadenseMode(host, false); showStatus('success', uiText('jadense-mode-ui.disabled-new-tasks-use-your-original-settings')) }
      catch { showStatus('error', uiText('jadense-mode-ui.could-not-save-settings-retry')) }
      update(); return
    }
    if (pending) { revision++; pending = false; showStatus('notice', uiText('jadense-mode-ui.activation-canceled')); update(); return }
    if (settingsPrefs(host)?.get(MODE_CONSENT_PREF, true) !== true) {
      const accepted = doc.defaultView?.confirm(uiText('jadense-mode-ui.jadense-mode-provides-ocr-when-local-ocr'))
      if (!accepted) return
      try { await settingsPrefs(host)?.set(MODE_CONSENT_PREF, true, true) }
      catch { showStatus('error', uiText('jadense-mode-ui.could-not-save-settings-retry')); return }
    }
    status.textContent = ''; pending = true; revision++; update(); void enable()
  })
  // token 使用 Zotero 默认命名空间；不能误用 global=true。
  const tokenObserver = settingsPrefs(host)?.registerObserver?.('extensions.jadenseInZotero.token', () => { if (pending) { revision++; if (checking) retryAfterCheck = true; else void enable() } })
  return () => { disposed = true; revision++; pending = false; clearStatus(); doc.removeEventListener('pointerdown', dismissOutside); doc.removeEventListener('keydown', dismissEscape); stopMode(); if (tokenObserver !== undefined) settingsPrefs(host)?.unregisterObserver?.(tokenObserver); wrap.remove() }
}
