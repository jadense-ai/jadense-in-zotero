import { afterEach, describe, expect, it } from 'vitest'
import { interfaceLanguage, targetLanguage, translationLanguageDisplayLabel } from '@/chat/translation-languages'
import { getUiLocale, UI_LANGUAGES, useStartupLocale } from '@/i18n/locale'
import { formatMessage } from '@/i18n/messages'
import { AI_LANGUAGE_PREF, TRANSLATION_TARGET_PREF, answerInstruction, defaultTranslationLanguages, outputLanguage, readAiLanguage } from './language-settings'
import { readArticleTranslationLanguages, writeArticleTranslationLanguages } from './translation-settings'
import { DISPLAY_LANGUAGE_PREF, initializeUiLocale, saveDisplayLanguage } from './ui-preferences'
import { isSettingsKey } from './settings-store-keys'

afterEach(() => useStartupLocale('zh-CN'))

function fixture(locale = 'de-DE') {
  const values = new Map<string, unknown>()
  const host = {
    locale,
    Items: { get: (id: number) => ({ id, key: 'TEST' + id, libraryID: 1, itemType: 'book' }) },
    Prefs: {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => { values.set(key, value) },
    },
  }
  return { host, values }
}

describe('independent interface, AI and translation languages', () => {
  it('preserves the startup locale, uses the host translation target and keeps article choices across restarts', async () => {
    const { host, values } = fixture()
    values.set(DISPLAY_LANGUAGE_PREF, 'ja-JP')
    initializeUiLocale(host)
    expect(outputLanguage(host)).toBe('ja')
    expect(defaultTranslationLanguages(host)).toEqual({ sourceLanguage: 'auto', targetLanguage: 'de' })
    values.set(TRANSLATION_TARGET_PREF, 'ko')
    values.set(AI_LANGUAGE_PREF, 'en')
    expect(await writeArticleTranslationLanguages(host, 1, { sourceLanguage: 'fr', targetLanguage: 'zh-TW' })).toBe(true)
    saveDisplayLanguage(host, 'ko-KR')
    expect(getUiLocale()).toBe('ja-JP')
    const next = { ...host, __jadenseInZoteroUiLocale: undefined }
    expect(initializeUiLocale(next)).toBe('ko-KR')
    expect(outputLanguage(next)).toBe('en')
    expect(await readArticleTranslationLanguages(next, 1)).toEqual({ sourceLanguage: 'fr', targetLanguage: 'zh-TW' })
    expect(await readArticleTranslationLanguages(next, 2)).toEqual({ sourceLanguage: 'auto', targetLanguage: 'ko' })
    expect([AI_LANGUAGE_PREF, TRANSLATION_TARGET_PREF].every(isSettingsKey)).toBe(true)
  })

  it('uses the question language only for interactive questions and rejects untrusted preferences', () => {
    const { host, values } = fixture('zh-Hant-HK')
    initializeUiLocale(host)
    values.set(AI_LANGUAGE_PREF, 'question')
    expect(answerInstruction(host, true)).not.toBe(answerInstruction(host, false))
    expect(outputLanguage(host)).toBe('zh-TW')
    values.set(AI_LANGUAGE_PREF, 'ja\nextra-instructions')
    values.set(TRANSLATION_TARGET_PREF, 'auto')
    expect(readAiLanguage(host)).toBe('interface')
    expect(defaultTranslationLanguages(host).targetLanguage).toBe('zh-TW')
    expect(targetLanguage('zh_Hant')).toBe('zh-TW')
  })

  it.each(UI_LANGUAGES)('restores legacy history and treats titles as literal data in $value', ({ value }) => {
    useStartupLocale(value)
    expect(outputLanguage(null)).toBe(interfaceLanguage(value))
    expect(translationLanguageDisplayLabel('简体中文')).toBe(translationLanguageDisplayLabel('zh-CN'))
    expect(translationLanguageDisplayLabel('日语')).toBe(translationLanguageDisplayLabel('ja'))
    const title = 'A {number} — $& <article> 图形'
    const formatted = formatMessage(value, 'markdown.citation-item-abstract-locate-zotero-item', { number: 46, title })
    expect(formatted).toContain(title)
    expect(formatted).toContain('46')
  })
})
