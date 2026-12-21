import { interfaceLanguage, modelLanguageName, targetLanguage, type TargetLanguage, type TranslationLanguages } from '@/chat/translation-languages'
import { getUiLocale, matchUiLocale } from '@/i18n/locale'
import { settingsPrefs } from './settings-store'
import type { UiPreferenceHost } from './ui-preferences'

export const AI_LANGUAGE_PREF = 'extensions.jadenseInZotero.aiOutputLanguage'
export const TRANSLATION_TARGET_PREF = 'extensions.jadenseInZotero.translationTargetLanguage'
type LanguageHost = Pick<UiPreferenceHost, 'locale' | 'Prefs'> | null

function preference(host: LanguageHost, key: string) {
  try { return settingsPrefs(host)?.get(key, true) } catch { return undefined }
}

export function readAiLanguage(host: LanguageHost): 'interface' | 'question' | TargetLanguage {
  const saved = preference(host, AI_LANGUAGE_PREF)
  return saved === 'question' ? saved : targetLanguage(saved) ?? 'interface'
}

/** Analyses and scheduled reviews have no user question. Capture once per task. */
export function outputLanguage(host: LanguageHost): TargetLanguage {
  return targetLanguage(readAiLanguage(host)) ?? interfaceLanguage()
}

export function answerInstruction(host: LanguageHost, hasQuestion: boolean): string {
  const saved = readAiLanguage(host)
  const preferred = saved === 'question' && hasQuestion
    ? 'the language of the user’s question, ignoring the language of quoted material and attachments'
    : modelLanguageName(targetLanguage(saved) ?? interfaceLanguage())
  return `Unless the user requests a specific language, answer in ${preferred}. Preserve quotations, identifiers and technical notation.`
}

export function readTranslationTarget(host: LanguageHost) {
  return targetLanguage(preference(host, TRANSLATION_TARGET_PREF)) ?? 'system'
}

export function defaultTranslationLanguages(host: LanguageHost): TranslationLanguages {
  const saved = readTranslationTarget(host)
  let target = interfaceLanguage(getUiLocale())
  if (saved !== 'system') target = saved
  else if (host?.locale) {
    try {
      const locale = new Intl.Locale(host.locale.replaceAll('_', '-'))
      target = targetLanguage(locale.language === 'zh' ? matchUiLocale(host.locale) : locale.language) ?? target
    } catch { /* Keep the active language for an unavailable host locale. */ }
  }
  // Keep the legacy English source for Chinese readers. In particular an
  // English target must not default to a fixed English source.
  return { sourceLanguage: target === 'zh-CN' && saved === 'system' ? 'en' : 'auto', targetLanguage: target }
}
