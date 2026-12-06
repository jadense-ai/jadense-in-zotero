import { settingsPrefs } from "./settings-store"
/** 选文交互偏好：仅保存展示配置与用户几何，不保存选文或自动触发状态。 */
import type { UiPreferenceHost } from './ui-preferences'

export const SELECTION_PREF = 'extensions.jadenseInZotero.selectionExperience'
export type SelectionPreferences = {
  placement: 'remember' | 'selection'
  behavior: 'wait' | 'translate' | 'quote'
  pinned: boolean
  heightMode: 'auto' | 'manual'
  geometry?: { left: number; top: number; width: number; height: number }
}
export function readSelectionPreferences(host: UiPreferenceHost): SelectionPreferences {
  try { return parseSelectionPreferences(settingsPrefs(host)?.get(SELECTION_PREF, true)) }
  catch { return parseSelectionPreferences(undefined) }
}

function parseSelectionPreferences(raw: unknown): SelectionPreferences {
  let value: Partial<SelectionPreferences> = {}
  try { value = JSON.parse(String(raw || '{}')) || {} } catch { /* 损坏偏好回到默认。 */ }
  const geometry = value.geometry
  return {
    placement: value.placement === 'selection' ? 'selection' : 'remember',
    behavior: value.behavior === 'translate' || value.behavior === 'quote' ? value.behavior : 'wait',
    pinned: value.pinned === true,
    heightMode: value.heightMode === 'manual' ? 'manual' : 'auto',
    ...(geometry && [geometry.left, geometry.top, geometry.width, geometry.height].every(Number.isFinite)
      && geometry.width > 0 && geometry.height > 0 ? { geometry } : {}),
  }
}
export function saveSelectionPreferences(host: UiPreferenceHost, patch: Partial<SelectionPreferences>) {
  try { return settingsPrefs(host)?.update(SELECTION_PREF, raw => JSON.stringify({ ...parseSelectionPreferences(raw), ...patch }), true) }
  catch { /* A legacy preference can be unavailable while the reader is still usable. */ }
}
