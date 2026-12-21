import { settingsPrefs } from "./settings-store"
import { afterSettingsWrite, trySettingsWrite } from "./settings-save"
import { createJdxSelect } from "./custom-select"
import { SELECTION_PREF, readSelectionToolbarStyle, saveSelectionToolbarStyle } from "./selection-preferences"
import { getUiLocale, isUiLocale, matchUiLocale, useStartupLocale, type DisplayLanguage, type UiLocale } from "@/i18n/locale"
import { uiText } from "@/i18n/messages"
import { TRANSLATION_LANGUAGES, translationLanguageDisplayLabel } from "@/chat/translation-languages"
import { AI_LANGUAGE_PREF, readAiLanguage, readTranslationTarget, TRANSLATION_TARGET_PREF } from "./language-settings"

export { getUiLocale, uiText, type DisplayLanguage, type UiLocale }

/** 插件展示偏好的唯一入口：跨 bundle 共享启动语言，主题只作用于调用方拥有的 UI 容器。 */
export type UiTheme = "system" | "light" | "dark"
export type UiPreferenceHost = {
  locale?: string
  __jadenseInZoteroUiLocale?: UiLocale
  Prefs?: {
    get(key: string, global?: boolean): unknown
    set?(key: string, value: unknown, global?: boolean): void
    registerObserver?(key: string, handler: () => void, global?: boolean): unknown
    unregisterObserver?(id: unknown): void
  }
  getMainWindow?: () => (Window & typeof globalThis) | null
}

export const DISPLAY_LANGUAGE_PREF = "extensions.jadenseInZotero.displayLanguage"
export const THEME_PREF = "extensions.jadenseInZotero.theme"
export const FONT_SIZE_PREF = "extensions.jadenseInZotero.fontSize"
export const FONT_SCALE_PREF = "extensions.jadenseInZotero.fontScale"
export const TRANSLATION_STYLE_PREF = "extensions.jadenseInZotero.translationWindowStyle"
export const TRANSLATION_OPACITY_PREF = "extensions.jadenseInZotero.translationWindowOpacity"
export function readFontSize(zotero: UiPreferenceHost | null): number {
  const value = Number(preference(zotero, FONT_SIZE_PREF))
  return Number.isFinite(value) && value >= 12 && value <= 24 ? Math.round(value) : 13
}
export function saveFontSize(zotero: UiPreferenceHost | null, value: unknown) {
  const number = Number(value)
  return save(zotero, FONT_SIZE_PREF, String(Number.isFinite(number) ? Math.min(24, Math.max(12, Math.round(number))) : 13))
}
/** 百分比偏好优先；旧 px 设置按原 13px 基准兼容读取，不改写旧数据。 */
export function readFontScale(zotero: UiPreferenceHost | null): number {
  const value = preference(zotero, FONT_SCALE_PREF)
  return value === undefined || value === null ? Math.round(readFontSize(zotero) / 13 * 100) : normalizeFontScale(value)
}
function normalizeFontScale(value: unknown): number {
  const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN
  return Number.isFinite(number) ? Math.min(200, Math.max(80, Math.round(number))) : 100
}
export function saveFontScale(zotero: UiPreferenceHost | null, value: unknown) {
  return save(zotero, FONT_SCALE_PREF, String(normalizeFontScale(value)))
}
export function readTranslationStyle(zotero: UiPreferenceHost | null) { return preference(zotero, TRANSLATION_STYLE_PREF) === "glass" ? "glass" : "default" }
export function saveTranslationStyle(zotero: UiPreferenceHost | null, value: unknown) { return save(zotero, TRANSLATION_STYLE_PREF, value === "glass" ? "glass" : "default") }
/** 存储背景不透明度百分比；缺失/无效展示值局部回退，旧版毛玻璃首次获得可见透光。 */
function normalizeTranslationOpacity(value: unknown): number {
  const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN
  return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : 80
}
export function readTranslationOpacity(zotero: UiPreferenceHost | null): number { return normalizeTranslationOpacity(preference(zotero, TRANSLATION_OPACITY_PREF)) }
export function saveTranslationOpacity(zotero: UiPreferenceHost | null, value: unknown) { return save(zotero, TRANSLATION_OPACITY_PREF, String(normalizeTranslationOpacity(value))) }
const LEGACY_THEME_PREF = "extensions.jadenseInZotero.managerThemeDark"
const HOST_THEME_PREF = "browser.theme.toolbar-theme"

function preference(zotero: UiPreferenceHost | null, key: string, global = true) {
  try { return settingsPrefs(zotero)?.get(key, global) } catch { return undefined }
}

/** 无效展示偏好回退默认，不阻断连接、模型选择或任务执行。 */
export function readDisplayLanguage(zotero: UiPreferenceHost | null): DisplayLanguage {
  const value = preference(zotero, DISPLAY_LANGUAGE_PREF)
  return isUiLocale(value) ? value : "system"
}

/** 启动快照保存在 Zotero 单例；重开窗口、插件热重载均不会提前应用待重启语言。 */
export function initializeUiLocale(zotero: UiPreferenceHost | null): UiLocale {
  if (!zotero) return getUiLocale()
  if (!isUiLocale(zotero.__jadenseInZoteroUiLocale)) {
    const selected = readDisplayLanguage(zotero)
    zotero.__jadenseInZoteroUiLocale = selected === "system"
      ? matchUiLocale(zotero.locale)
      : selected
  }
  return useStartupLocale(zotero.__jadenseInZoteroUiLocale)
}

function save(zotero: UiPreferenceHost | null, key: string, value: string) {
  const prefs = settingsPrefs(zotero)
  return prefs ? trySettingsWrite(() => prefs.set(key, value, true)) : false
}

/** 仅保存下次启动语言，不更新当前会话快照。 */
export function saveDisplayLanguage(zotero: UiPreferenceHost | null, value: unknown) {
  return save(zotero, DISPLAY_LANGUAGE_PREF, isUiLocale(value) ? value : "system")
}

/** 设置窗口同步待重启的选项值；当前语言快照保持不变。 */
export function observeDisplayLanguage(zotero: UiPreferenceHost | null, onChange: (value: DisplayLanguage) => void): () => void {
  const update = () => onChange(readDisplayLanguage(zotero))
  update()
  const prefs = settingsPrefs(zotero)
  if (!prefs) return () => undefined
  try {
    const id = prefs.registerObserver(DISPLAY_LANGUAGE_PREF, update, true)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      try { prefs.unregisterObserver?.(id) } catch { /* 可选展示监听不阻断卸载。 */ }
    }
  } catch { return () => undefined }
}

export function readTheme(zotero: UiPreferenceHost | null): UiTheme {
  const value = preference(zotero, THEME_PREF)
  if (value === "system" || value === "light" || value === "dark") return value
  // 旧版调用省略 global=true，实际键在 extensions.zotero 分支；只在新偏好缺省时继承。
  if (value === undefined || value === null) {
    const old = preference(zotero, LEGACY_THEME_PREF, false)
    if (typeof old === "boolean") return old ? "dark" : "light"
  }
  return "system"
}

export function saveTheme(zotero: UiPreferenceHost | null, value: unknown) {
  return save(zotero, THEME_PREF, value === "light" || value === "dark" ? value : "system")
}

/** 在自有容器即时应用主题，监听宿主/插件偏好并返回幂等清理函数。 */
export function observeTheme(zotero: UiPreferenceHost | null, root: HTMLElement, onChange?: (dark: boolean) => void): () => void {
  if (root === root.ownerDocument?.documentElement) root.lang = getUiLocale()
  let media: MediaQueryList | undefined
  try {
    const win = zotero?.getMainWindow?.() ?? root.ownerDocument.defaultView
    media = win?.matchMedia?.("(prefers-color-scheme: dark)")
  } catch { /* 宿主主题检测是可选展示能力，缺失时使用浅色默认。 */ }
  const update = () => {
    const theme = readTheme(zotero)
    const hostTheme = preference(zotero, HOST_THEME_PREF)
    let systemDark = false
    try { systemDark = Boolean(media?.matches) } catch { /* 跨窗口媒体查询可能已销毁。 */ }
    const dark = theme === "dark" || (theme === "system" && (hostTheme === 0 || (hostTheme !== 1 && systemDark)))
    root.dataset.theme = dark ? "dark" : "light"
    root.style.colorScheme = dark ? "dark" : "light"
    root.style.setProperty?.("--jdx-font-scale", String(readFontScale(zotero) / 100))
    root.dataset.windowStyle = readTranslationStyle(zotero)
    root.style.setProperty?.("--jdx-window-opacity", `${readTranslationOpacity(zotero)}%`)
    root.style.setProperty?.("--jdx-translation-opacity", String(readTranslationOpacity(zotero) / 100))
    for (const select of Array.from(root.querySelectorAll?.<HTMLSelectElement>("select[data-jdx-translation-style]") || [])) select.value = root.dataset.windowStyle
    for (const range of Array.from(root.querySelectorAll?.<HTMLInputElement>("input[data-jdx-translation-opacity]") || [])) syncTranslationOpacityControl(zotero, range)
    onChange?.(dark)
  }
  const ids: unknown[] = []
  const prefs = settingsPrefs(zotero)
  if (prefs) {
    for (const key of [THEME_PREF, HOST_THEME_PREF, FONT_SIZE_PREF, FONT_SCALE_PREF, TRANSLATION_STYLE_PREF, TRANSLATION_OPACITY_PREF]) {
      try { ids.push(prefs.registerObserver(key, update, true)) } catch { /* 可选监听不影响当前主题。 */ }
    }
  }
  try { media?.addEventListener?.("change", update) } catch { /* 保留当前主题，不能阻断 Reader/Manager。 */ }
  update()
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    try { media?.removeEventListener?.("change", update) } catch { /* 宿主窗口可能已销毁。 */ }
    for (const id of ids) {
      try { prefs?.unregisterObserver?.(id) } catch { /* 宿主卸载时无需阻断清理。 */ }
    }
  }
}

/** 常规设置与原生设置使用相同控件及偏好；即时广播，失败仅显示保存提示。 */
export function wireReadingPreferences(host: UiPreferenceHost | null, container: HTMLElement) {
  const doc = container.ownerDocument
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K) => doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K]
  const root = element("div")
  root.className = "jdx-reading-preferences"
  const row = (label: string, description: string, control: HTMLElement) => {
    const item = element("div"); item.className = "jdx-reading-preference-row jdx-feature-model-row"
    const copy = element("div"), title = element("h3"), note = element("p")
    title.textContent = label; note.textContent = description; copy.append(title, note)
    item.append(copy, control); root.append(item)
  }
  const status = element("p")
  status.className = "jdx-reading-preferences-status"
  status.setAttribute("role", "status")
  const savedStatus = (saved: boolean) => { status.textContent = saved ? "" : uiText('telemetry-settings-ui.could-not-save-settings-please-try-again') }
  const choices = TRANSLATION_LANGUAGES.map(({ value }) => ({ value, label: translationLanguageDisplayLabel(value) }))
  const languageControl = (key: string, title: string, note: string, modes: { value: string; label: string }[], initial: string) => {
    const field = element('div')
    field.dataset.languagePreference = key
    const control = createJdxSelect(field, { ariaLabel: title })
    control.setOptions([...modes, ...choices], initial)
    control.onChange(value => afterSettingsWrite(save(host, key, value), saved => {
      savedStatus(saved)
      sync()
    }))
    row(title, note, field)
    return control
  }
  const aiLanguage = languageControl(AI_LANGUAGE_PREF, uiText('settings.ai-language'), uiText('settings.ai-language-help'), [
    { value: 'interface', label: uiText('settings.follow-ui') },
    { value: 'question', label: uiText('settings.follow-question') },
  ], readAiLanguage(host))
  const translationTarget = languageControl(TRANSLATION_TARGET_PREF, uiText('settings.translation-target'), uiText('settings.translation-target-help'), [
    { value: 'system', label: uiText('connection-display.follow-zotero') },
  ], readTranslationTarget(host))
  const fontControls = element("div"), slider = element("div"), fontOutput = element("output")
  fontControls.className = "jdx-reading-font-controls"; slider.className = "jdx-reading-opacity-controls jdx-reading-font-slider"
  const size = element("input")
  size.type = "range"; size.min = "80"; size.max = "200"; size.step = "1"; size.value = String(readFontScale(host))
  size.setAttribute("data-jdx-font-size", "")
  size.setAttribute("aria-label", uiText('ui-preferences.interface-font-size'))
  const update = (value: unknown) => afterSettingsWrite(saveFontScale(host, value), saved => { savedStatus(saved); sync() })
  size.id = "jdx-reading-font-scale"
  fontOutput.setAttribute("for", size.id)
  const reset = element("button")
  reset.type = "button"; reset.textContent = uiText('selection-translation-appearance.reset')
  reset.addEventListener("click", () => update(100))
  slider.append(size, fontOutput); fontControls.append(slider, reset)
  size.addEventListener("input", () => update(size.value))
  size.addEventListener("change", () => update(size.value))
  row(uiText('ui-preferences.interface-font-size'), uiText('ui-preferences.100-is-the-default-scale-the-interface'), fontControls)
  const styleHost = element("div")
  styleHost.id = "jdx-reading-translation-style"; styleHost.setAttribute("data-jdx-translation-style", "")
  const select = createJdxSelect(styleHost, { ariaLabel: uiText('ui-preferences.translation-window-style') })
  select.setOptions([{ value: "default", label: uiText('ui-preferences.default') }, { value: "glass", label: uiText('ui-preferences.frosted-glass') }], readTranslationStyle(host))
  select.onChange(value => afterSettingsWrite(saveTranslationStyle(host, value), saved => { savedStatus(saved); sync() }))
  row(uiText('ui-preferences.translation-window-style'), uiText('ui-preferences.shared-by-selection-and-full-text-translation'), styleHost)
  const opacityControls = element("div"), opacityOutput = element("output")
  opacityControls.className = "jdx-reading-opacity-controls"
  const opacity = translationOpacityControl(host, doc, savedStatus)
  opacity.id = "jdx-reading-translation-opacity"
  opacityOutput.setAttribute("for", opacity.id); opacityOutput.setAttribute("data-jdx-translation-opacity-value", "")
  opacityControls.append(opacity, opacityOutput)
  row(uiText('ui-preferences.window-background-transparency'), uiText('ui-preferences.higher-values-reveal-more-of-the-page'), opacityControls)
  const toolbarStyleHost = element("div")
  toolbarStyleHost.id = "jdx-reading-selection-toolbar-style"
  toolbarStyleHost.setAttribute("data-jdx-selection-toolbar-style", "")
  const toolbarStyleSelect = createJdxSelect(toolbarStyleHost, { ariaLabel: uiText('ui-preferences.selection-toolbar-style') })
  toolbarStyleSelect.setOptions([
    { value: "native", label: uiText('ui-preferences.native-style') },
    { value: "single-row", label: uiText('ui-preferences.single-row-toolbar') },
  ], readSelectionToolbarStyle(host))
  toolbarStyleSelect.onChange(value => afterSettingsWrite(saveSelectionToolbarStyle(host, value), saved => { savedStatus(saved); sync() }))
  row(
    uiText('ui-preferences.selection-toolbar-style'),
    uiText('ui-preferences.keeps-zotero-s-native-selection-popup-by'),
    toolbarStyleHost,
  )
  root.append(status)
  const target = container.querySelector<HTMLElement>(".jdx-manager-settings-card") ?? container
  target.insertBefore(root, target.querySelector<HTMLElement>("[role=status]"))
  function sync() {
    aiLanguage.setValue(readAiLanguage(host))
    translationTarget.setValue(readTranslationTarget(host))
    const value = readFontScale(host)
    size.value = String(value); fontOutput.textContent = `${value}%`; size.setAttribute("aria-valuetext", `${value}%`); reset.disabled = value === 100
    select.setValue(readTranslationStyle(host)); syncTranslationOpacityControl(host, opacity)
    toolbarStyleSelect.setValue(readSelectionToolbarStyle(host))
  }
  sync()
  const observers: unknown[] = []
  for (const key of [AI_LANGUAGE_PREF, TRANSLATION_TARGET_PREF, FONT_SIZE_PREF, FONT_SCALE_PREF, TRANSLATION_STYLE_PREF, TRANSLATION_OPACITY_PREF, SELECTION_PREF]) {
    try { observers.push(settingsPrefs(host)?.registerObserver?.(key, sync, true)) } catch { /* 首次渲染仍有效。 */ }
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    for (const id of observers) if (id !== undefined) {
      try { settingsPrefs(host)?.unregisterObserver?.(id) } catch { /* 窗口卸载后无需保留可选展示监听。 */ }
    }
    select.destroy()
    aiLanguage.destroy()
    translationTarget.destroy()
    toolbarStyleSelect.destroy()
    root.remove()
  }
}

function syncTranslationOpacityControl(host: UiPreferenceHost | null, range: HTMLInputElement) {
  range.value = String(100 - readTranslationOpacity(host))
  range.setAttribute("aria-valuetext", `${range.value}% ${uiText('ui-preferences.transparent')}`)
  const output = range.parentElement?.querySelector<HTMLElement>("[data-jdx-translation-opacity-value]")
  if (output) output.textContent = `${range.value}%`
}

/** 滑块使用用户习惯的透明度方向；同一偏好同时更新设置页和已打开的翻译浮窗。 */
export function translationOpacityControl(host: UiPreferenceHost | null, doc: Document, onSave?: (saved: boolean) => void): HTMLInputElement {
  const range = doc.createElementNS("http://www.w3.org/1999/xhtml", "input") as HTMLInputElement
  range.type = "range"; range.min = "0"; range.max = "100"; range.step = "1"
  range.setAttribute("data-jdx-translation-opacity", "")
  range.setAttribute("aria-label", uiText('ui-preferences.window-background-transparency'))
  syncTranslationOpacityControl(host, range)
  range.addEventListener("input", () => {
    afterSettingsWrite(saveTranslationOpacity(host, 100 - Number(range.value)), saved => {
      onSave?.(saved)
      syncTranslationOpacityControl(host, range)
    })
  })
  return range
}

export function translationStyleControl(host: UiPreferenceHost | null, doc: Document) {
  const select = doc.createElementNS("http://www.w3.org/1999/xhtml", "select") as HTMLSelectElement
  select.setAttribute("data-jdx-translation-style", "")
  select.setAttribute("aria-label", uiText('ui-preferences.translation-window-style'))
  for (const [value, text] of [["default", uiText('ui-preferences.default')], ["glass", uiText('ui-preferences.frosted-glass')]]) {
    const option = doc.createElementNS("http://www.w3.org/1999/xhtml", "option") as HTMLOptionElement
    option.value = value; option.textContent = text; select.append(option)
  }
  select.value = readTranslationStyle(host)
  select.addEventListener("change", () => afterSettingsWrite(saveTranslationStyle(host, select.value), () => { select.value = readTranslationStyle(host) }))
  return select
}
