import { getUiLocale, type UiLocale } from './locale'
import { catalogs, type MessageId } from './catalogs'

export type { MessageId }
type Values = Record<string, unknown>
const en = catalogs['en-US']

export function isMessageId(id: string): id is MessageId {
  return Object.hasOwn(en, id)
}

/** Replace named values in one pass. A paper title containing braces is always literal. */
export function formatMessage(locale: UiLocale, id: MessageId, values?: Values): string {
  const text = catalogs[locale][id] ?? en[id]
  if (!values) return text
  return text.replace(/\{(\w+)\}/gu, (token, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : token)
}

// Older metadata tables carry bilingual pairs and are evaluated before the host
// provides its locale. Resolve them at presentation time, only for plugin copy.
let pairIndex: Map<string, MessageId> | undefined
export function localizePair(locale: UiLocale, zhText: string, enText: string): string {
  if (locale === 'zh-CN') return zhText
  if (locale === 'en-US') return enText
  // Identical English labels can represent different actions in another language.
  pairIndex ??= new Map((Object.keys(en) as MessageId[]).map(id => [catalogs['zh-CN'][id] + '\0' + en[id], id]))
  const id = pairIndex.get(zhText + '\0' + enText)
  return id ? formatMessage(locale, id) : enText
}

export function uiText(id: MessageId, values?: Values): string
export function uiText(zhText: string, enText: string): string
export function uiText(id: string, values?: Values | string): string {
  if (typeof values === 'string') return localizePair(getUiLocale(), id, values)
  return formatMessage(getUiLocale(), id as MessageId, values)
}
