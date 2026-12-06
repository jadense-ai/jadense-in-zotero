/** 选文偏好兼容性与展示存储失败隔离。 */
import { expect, it } from 'vitest'
import { readSelectionPreferences, saveSelectionPreferences } from './selection-preferences'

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
