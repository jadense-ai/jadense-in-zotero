import { settingsPrefs } from "./settings-store"
/** 全文翻译的首次成本与稳定性提示；Reader 和 Manager 共用 profile 确认记录。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

export const TRANSLATION_WARNING_PREF = 'extensions.jadenseInZotero.fullTranslationWarningAcknowledged'

/** 全文翻译入口共用首次告知，取消发生在原文提取和翻译请求之前。 */
export function confirmFirstFullTranslation(host: ZoteroLike, win = host.getMainWindow?.()) {
  if (settingsPrefs(host)?.get(TRANSLATION_WARNING_PREF, true) !== true) {
    const accepted = win?.confirm(uiText('translation-warning.full-translation-is-not-recommended-it-can'))
    if (!accepted) return false
    try { void Promise.resolve(settingsPrefs(host)?.set(TRANSLATION_WARNING_PREF, true, true)).catch(() => {}) } catch { /* 当前翻译已获确认。 */ }
  }
  return true
}
