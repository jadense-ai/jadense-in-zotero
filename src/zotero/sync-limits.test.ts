import { expect, it } from 'vitest'
import { assertZoteroField, assertZoteroName, assertZoteroCreators, assertZoteroTags, assertZoteroAnnotation, assertZoteroAttachmentSize } from './sync-limits'

it('checks UTF-8 bytes rather than JS string length at the exact item field boundary', () => {
  expect(() => assertZoteroField('abstractNote', '中'.repeat(21_845))).not.toThrow()
  expect(() => assertZoteroField('abstractNote', '中'.repeat(21_846))).toThrow(/65535|65,535/u)
  expect(() => assertZoteroField('title', '😀'.repeat(16_383) + 'abc')).not.toThrow()
  expect(() => assertZoteroField('title', '😀'.repeat(16_384))).toThrow()
})

it('counts names in Unicode code points and checks creators, tags and collections', () => {
  expect(() => assertZoteroName('collection.name', '😀'.repeat(255))).not.toThrow()
  expect(() => assertZoteroName('collection.name', '😀'.repeat(256))).toThrow()
  expect(() => assertZoteroCreators([{ lastName: '中'.repeat(256) }])).toThrow(/creator.lastName/u)
  expect(() => assertZoteroTags([{ tag: '中'.repeat(256) }])).toThrow(/tag/u)
})

it('checks annotation source, byte-limited labels and JSON positions independently', () => {
  const annotation = { text: '😀'.repeat(7500), pageLabel: '中'.repeat(16) + '12', position: { pageIndex: 0, rects: [[1, 2, 3, 4]] } }
  expect(() => assertZoteroAnnotation(annotation)).not.toThrow()
  expect(() => assertZoteroAnnotation({ ...annotation, text: annotation.text + 'a' })).toThrow(/annotationText/u)
  expect(() => assertZoteroAnnotation({ ...annotation, pageLabel: '中'.repeat(17) })).toThrow(/pageLabel/u)
  expect(() => assertZoteroAnnotation({ ...annotation, position: { rects: Array.from({ length: 10_000 }, () => [1, 2, 3, 4]) } })).toThrow(/position/u)
})

it('uses the data server decimal 4 GB attachment boundary', () => {
  expect(() => assertZoteroAttachmentSize(4_000_000_000)).not.toThrow()
  expect(() => assertZoteroAttachmentSize(4_000_000_001)).toThrow()
})
