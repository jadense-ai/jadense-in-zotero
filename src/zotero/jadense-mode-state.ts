import { settingsPrefs } from "./settings-store"
/** 模式与引擎偏好的唯一所有者；只在显式切换时写入，页面读取不改变用户选择。 */
import type { ZoteroLike } from './runtime'
export const MODE_PREF = 'extensions.jadenseInZotero.jadenseMode'
export const OCR_ENGINE_PREF = 'extensions.jadenseInZotero.ocrEngine'
export const LAST_OCR_PREF = 'extensions.jadenseInZotero.lastNonJadenseOCR'
export const MODE_CONSENT_PREF = 'extensions.jadenseInZotero.jadenseModeConsent'
export function modeEnabled(host: ZoteroLike) {
  try { return settingsPrefs(host)?.get(MODE_PREF, true) === true } catch { return false }
}
export function saveOCREngine(host: ZoteroLike, engine: string) {
  const changes = [{ key: OCR_ENGINE_PREF, value: engine, global: true }]
  if (engine !== 'jadense') changes.unshift({ key: LAST_OCR_PREF, value: engine, global: true })
  return settingsPrefs(host)?.setMany(changes)
}
/** 就绪 unknown 不代表没有引擎；自动选择只发生在 off → on。 */
export function saveJadenseMode(host: ZoteroLike, enabled: boolean, ready: boolean | null = null) {
  const prefs = settingsPrefs(host)
  if (!prefs || modeEnabled(host) === enabled) return
  const engine = String(prefs.get(OCR_ENGINE_PREF, true) || 'local')
  const writes: { key: string; value: string | boolean; global: boolean }[] = [{ key: MODE_PREF, value: enabled, global: true }]
  if (enabled && engine !== 'jadense') writes.push({ key: LAST_OCR_PREF, value: engine, global: true })
  if (enabled && engine === 'local' && ready === false) writes.push({ key: OCR_ENGINE_PREF, value: 'jadense', global: true })
  if (!enabled && engine === 'jadense') writes.push({ key: OCR_ENGINE_PREF, value: String(prefs.get(LAST_OCR_PREF, true) || 'local'), global: true })
  return prefs.setMany(writes)
}
export function observeJadenseMode(host: ZoteroLike, callback: () => void) {
  let id: unknown
  try { id = settingsPrefs(host)?.registerObserver?.(MODE_PREF, callback, true) } catch { /* 可选同步不阻断原生工具栏。 */ }
  callback()
  return () => { if (id !== undefined) settingsPrefs(host)?.unregisterObserver?.(id) }
}
