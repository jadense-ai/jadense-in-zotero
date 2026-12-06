import { settingsPrefs } from "./settings-store"
/** 参考文献 AI 偏好与两处设置入口；缺失偏好始终关闭，不迁移旧模型设置。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

export const REFERENCE_AI_PREF = 'extensions.jadenseInZotero.referenceAIEnabled'
export function referenceAIEnabled(host: ZoteroLike) { return settingsPrefs(host)?.get(REFERENCE_AI_PREF, true) === true }

/** 原生页和 Manager 使用同一偏好；监听跨窗口修改并在卸载时移除。 */
export function wireReferenceAISetting(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const label = doc.createElementNS('http://www.w3.org/1999/xhtml', 'label') as HTMLLabelElement
  label.className = 'jdx-reference-ai-setting'
  const control = doc.createElementNS('http://www.w3.org/1999/xhtml', 'input') as HTMLInputElement
  control.type = 'checkbox'; control.dataset.referenceAi = ''
  const text = doc.createElementNS('http://www.w3.org/1999/xhtml', 'span')
  text.textContent = uiText('AI 参与参考文献识别', 'Use AI for reference identification')
  const help = doc.createElementNS('http://www.w3.org/1999/xhtml', 'p')
  help.textContent = uiText('默认关闭，开启后复用文献解析模型；核验不使用 AI。先按文献解析的 OCR 设置提取原文，再按 DOI 或标题查询；开启后仅将仍未解决的待定片段发送给 AI，可能消耗积分，不影响已匹配文献的使用。', 'Off by default; uses the literature analysis model when enabled. Verification does not use AI. Source extraction follows the analysis OCR setting, then references are looked up by DOI or title. AI only receives unresolved fragments, may consume points, and does not gate matched publications.')
  const status = doc.createElementNS('http://www.w3.org/1999/xhtml', 'p'); status.setAttribute('role', 'status')
  label.append(control, text, help, status); root.append(label)
  const sync = () => { control.checked = referenceAIEnabled(host) }
  control.addEventListener('change', () => { try { settingsPrefs(host)?.set(REFERENCE_AI_PREF, control.checked, true); status.textContent = '' } catch { status.textContent = uiText('设置保存失败，请重试。', 'Could not save settings. Retry.') } finally { sync() } })
  sync()
  const observer = settingsPrefs(host)?.registerObserver?.(REFERENCE_AI_PREF, sync, true)
  return () => { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); label.remove() }
}
