import languages from '../../locale/languages.json'

/** Locale tags used by the plugin, independent of the language of a paper. */
export type UiLocale = keyof typeof languages
export const UI_LANGUAGES = (Object.keys(languages) as UiLocale[]).map(value => ({ value, label: languages[value].name }))
export type DisplayLanguage = 'system' | UiLocale

export function isUiLocale(value: unknown): value is UiLocale {
  return UI_LANGUAGES.some(option => option.value === value)
}

export function matchUiLocale(locale?: string): UiLocale {
  if (!locale) return 'en-US'
  try {
    const tag = new Intl.Locale(locale.replaceAll('_', '-'))
    if (tag.language === 'zh') return tag.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN'
    if (tag.language === 'ja') return 'ja-JP'
    if (tag.language === 'ko') return 'ko-KR'
  } catch { /* A malformed host tag should not prevent startup. */ }
  return 'en-US'
}

let activeLocale: UiLocale = 'zh-CN'

export function getUiLocale(): UiLocale {
  return activeLocale
}

export function useStartupLocale(locale: UiLocale) {
  activeLocale = locale
  return locale
}
