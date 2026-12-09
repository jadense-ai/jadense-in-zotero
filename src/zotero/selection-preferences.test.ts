/** 选文偏好兼容性与展示存储失败隔离。 */
import { expect, it } from 'vitest'
import {
  readSelectionAnnotationStyle,
  readSelectionPreferences,
  saveSelectionAnnotationStyle,
  saveSelectionPreferences,
  SELECTION_ANNOTATION_COLORS,
} from './selection-preferences'

it('defaults to waiting and auto-dismissal and preserves independent window preferences', () => {
  let value = ''
  const host = { Prefs: { get: () => value, set: (_key: string, next: unknown) => { value = String(next) } } }
  expect(readSelectionPreferences(host)).toEqual({ placement: 'remember', behavior: 'wait', pinned: false, heightMode: 'auto' })
  const geometry = { left: 30, top: 40, width: 500, height: 300 }
  value = JSON.stringify({ behavior: 'quote', placement: 'selection', heightMode: 'manual', geometry, future: true })
  expect(readSelectionPreferences(host)).toEqual({ behavior: 'quote', placement: 'selection', heightMode: 'manual', geometry, pinned: false })
  saveSelectionPreferences(host, { pinned: true })
  expect(readSelectionPreferences(host)).toEqual({ behavior: 'quote', placement: 'selection', heightMode: 'manual', geometry, pinned: true })
  value = JSON.stringify({ pinned: 'true' })
  expect(readSelectionPreferences(host).pinned).toBe(false)
  value = '{broken'
  expect(readSelectionPreferences(host).behavior).toBe('wait')
  expect(() => saveSelectionPreferences({ Prefs: { get: () => { throw Error() }, set: () => { throw Error() } } }, { behavior: 'translate' })).not.toThrow()
})

it('validates and remembers the native selection annotation style independently', () => {
  let value = ''
  const host = { Prefs: { get: () => value, set: (_key: string, next: unknown) => { value = String(next) } } }
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'highlight', color: '#ffd400' })

  value = JSON.stringify({ type: 'underline', color: '#a28ae5' })
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'underline', color: '#a28ae5' })
  expect(saveSelectionAnnotationStyle(host, { type: 'highlight', color: '#5fb236' })).toBe(true)
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'highlight', color: '#5fb236' })

  value = JSON.stringify({ type: 'unknown', color: '#123456' })
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'highlight', color: '#ffd400' })
  value = JSON.stringify({ type: 'underline' })
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'underline', color: '#ffd400' })
  value = '{broken'
  expect(readSelectionAnnotationStyle(host)).toEqual({ type: 'highlight', color: '#ffd400' })
  expect(SELECTION_ANNOTATION_COLORS).toHaveLength(8)

  const failing = {
    Prefs: {
      get: () => value,
      set: () => { throw new Error('read-only preference') },
    },
  }
  expect(saveSelectionAnnotationStyle(failing, { type: 'underline', color: '#ff6666' })).toBe(false)
  expect(saveSelectionAnnotationStyle({}, { type: 'underline', color: '#ff6666' })).toBe(false)
})
