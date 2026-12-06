import { settingsPrefs } from "./settings-store"
import type { ZoteroLike } from './runtime'

export const OUTLINE_TRANSLATION_MODE_PREF = 'extensions.jadenseInZotero.outlineTranslationMode'
export type OutlineTranslationMode = 'automatic' | 'manual'

export function readOutlineTranslationMode(host: ZoteroLike): OutlineTranslationMode {
  try {
    if (settingsPrefs(host)?.get(OUTLINE_TRANSLATION_MODE_PREF, true) === 'manual') return 'manual'
  } catch { /* 缺省和旧 profile 同样使用自动模式。 */ }
  return 'automatic'
}

export function observeOutlineTranslationMode(host: ZoteroLike, listener: () => void) {
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(OUTLINE_TRANSLATION_MODE_PREF, listener, true) } catch { /* 当前窗口仍可读写设置。 */ }
  return () => {
    try { if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer) } catch { /* 宿主可能已关闭。 */ }
  }
}
