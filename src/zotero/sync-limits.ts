/** Zotero Data Server 的同步边界。按 UTF-8 字节 / Unicode 码点检查，不改变用户内容。 */
import { uiText } from './ui-preferences'

export const ZOTERO_SYNC_LIMITS = {
  fieldBytes: 65_535, nameCharacters: 255, annotationTextCharacters: 7_500,
  annotationPageLabelBytes: 50, annotationPositionBytes: 65_535,
  attachmentBytes: 4_000_000_000,
} as const

export const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength

export class ZoteroSyncLimitError extends Error {
  readonly code = 'ZOTERO_SYNC_LIMIT'
  constructor(readonly field: string, readonly actual: number, readonly limit: number, readonly unit: 'bytes' | 'characters') {
    super(uiText(
      `未保存：${field} 长度为 ${actual} ${unit === 'bytes' ? '字节' : '字符'}，超过 Zotero 同步上限 ${limit}。请缩短后重试。`,
      `Not saved: ${field} is ${actual} ${unit}, exceeding Zotero's sync limit of ${limit}. Shorten it and retry.`,
    ))
  }
}

function assertLength(field: string, value: string, limit: number, unit: 'bytes' | 'characters') {
  const actual = unit === 'bytes' ? utf8Bytes(value) : Array.from(value).length
  if (actual > limit) throw new ZoteroSyncLimitError(field, actual, limit, unit)
}

export function assertZoteroField(field: string, value: string) {
  assertLength(field, value, ZOTERO_SYNC_LIMITS.fieldBytes, 'bytes')
}

export function assertZoteroName(field: string, value: string) {
  assertLength(field, value, ZOTERO_SYNC_LIMITS.nameCharacters, 'characters')
}

export function assertZoteroCreators(creators: readonly { firstName?: string | null; lastName?: string | null; name?: string | null }[]) {
  for (const creator of creators) {
    for (const field of ['firstName', 'lastName', 'name'] as const) {
      if (creator[field]) assertZoteroName(`creator.${field}`, creator[field])
    }
  }
}

export function assertZoteroTags(tags: readonly { tag?: string; name?: string }[]) {
  for (const tag of tags) assertZoteroName('tag', tag.tag ?? tag.name ?? '')
}

export function assertZoteroAnnotation(value: { text: string; pageLabel: string; position: unknown; tags?: readonly { name: string }[] }) {
  assertLength('annotationText', value.text, ZOTERO_SYNC_LIMITS.annotationTextCharacters, 'characters')
  assertLength('pageLabel', value.pageLabel, ZOTERO_SYNC_LIMITS.annotationPageLabelBytes, 'bytes')
  assertLength('position', JSON.stringify(value.position), ZOTERO_SYNC_LIMITS.annotationPositionBytes, 'bytes')
  assertZoteroTags(value.tags ?? [])
}

export function assertZoteroAttachmentSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid attachment size')
  if (size > ZOTERO_SYNC_LIMITS.attachmentBytes) throw new ZoteroSyncLimitError('attachment', size, ZOTERO_SYNC_LIMITS.attachmentBytes, 'bytes')
}
