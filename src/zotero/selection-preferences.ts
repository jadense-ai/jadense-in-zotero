import { settingsPrefs } from "./settings-store"
import { trySettingsWrite } from "./settings-save"
/** 选文交互偏好：仅保存展示配置与用户几何，不保存选文或自动触发状态。 */
import type { UiPreferenceHost } from './ui-preferences'

export const SELECTION_PREF = 'extensions.jadenseInZotero.selectionExperience'
export const SELECTION_ANNOTATION_STYLE_PREF = 'extensions.jadenseInZotero.selectionAnnotationStyle'
export const SELECTION_ANNOTATION_COLORS = [
  '#ffd400',
  '#ff6666',
  '#5fb236',
  '#2ea8e5',
  '#a28ae5',
  '#e56eee',
  '#f19837',
  '#aaaaaa',
] as const
export type SelectionAnnotationType = 'highlight' | 'underline'
export type SelectionAnnotationColor = typeof SELECTION_ANNOTATION_COLORS[number]
export type SelectionAnnotationStyle = {
  type: SelectionAnnotationType
  color: SelectionAnnotationColor
}
export type SelectionToolbarStyle = 'native' | 'single-row'
export type SelectionPreferences = {
  placement: 'remember' | 'selection'
  behavior: 'wait' | 'translate' | 'quote'
  pinned: boolean
  heightMode: 'auto' | 'manual'
  toolbarStyle: SelectionToolbarStyle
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
    toolbarStyle: value.toolbarStyle === 'single-row' ? 'single-row' : 'native',
    ...(geometry && [geometry.left, geometry.top, geometry.width, geometry.height].every(Number.isFinite)
      && geometry.width > 0 && geometry.height > 0 ? { geometry } : {}),
  }
}
export function saveSelectionPreferences(host: UiPreferenceHost, patch: Partial<SelectionPreferences>) {
  try { return settingsPrefs(host)?.update(SELECTION_PREF, raw => JSON.stringify({ ...parseSelectionPreferences(raw), ...patch }), true) }
  catch { /* A legacy preference can be unavailable while the reader is still usable. */ }
}
export function readSelectionToolbarStyle(host: UiPreferenceHost | null): SelectionToolbarStyle {
  return host ? readSelectionPreferences(host).toolbarStyle : 'native'
}
export function saveSelectionToolbarStyle(host: UiPreferenceHost | null, value: unknown): boolean | Promise<boolean> {
  const prefs = settingsPrefs(host)
  if (!prefs?.writable(SELECTION_PREF)) return false
  const toolbarStyle: SelectionToolbarStyle = value === 'single-row' ? 'single-row' : 'native'
  return trySettingsWrite(() => prefs.update(SELECTION_PREF, raw => JSON.stringify({ ...parseSelectionPreferences(raw), toolbarStyle }), true))
}
const DEFAULT_SELECTION_ANNOTATION_STYLE: SelectionAnnotationStyle = {
  type: 'highlight',
  color: SELECTION_ANNOTATION_COLORS[0],
}

/** 选文标注样式独立于选文交互；损坏或未知字段局部回退，不阻断原生批注。 */
export function readSelectionAnnotationStyle(host: UiPreferenceHost): SelectionAnnotationStyle {
  try { return parseSelectionAnnotationStyle(settingsPrefs(host)?.get(SELECTION_ANNOTATION_STYLE_PREF, true)) }
  catch { return { ...DEFAULT_SELECTION_ANNOTATION_STYLE } }
}

function parseSelectionAnnotationStyle(raw: unknown): SelectionAnnotationStyle {
  let value: Partial<SelectionAnnotationStyle> = {}
  try {
    const parsed = JSON.parse(String(raw || '{}'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed
  } catch { /* 损坏偏好回到默认。 */ }
  return {
    type: value.type === 'underline' ? 'underline' : 'highlight',
    color: SELECTION_ANNOTATION_COLORS.includes(value.color as SelectionAnnotationColor)
      ? value.color as SelectionAnnotationColor
      : DEFAULT_SELECTION_ANNOTATION_STYLE.color,
  }
}

export function saveSelectionAnnotationStyle(host: UiPreferenceHost, style: SelectionAnnotationStyle): boolean {
  const normalized = parseSelectionAnnotationStyle(JSON.stringify(style))
  try {
    const prefs = settingsPrefs(host)
    if (!prefs?.set) return false
    prefs.set(SELECTION_ANNOTATION_STYLE_PREF, JSON.stringify(normalized), true)
    return true
  } catch { return false }
}
