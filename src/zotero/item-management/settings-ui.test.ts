// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from '../runtime'
import { ITEM_IMPORT_HINTS_PREF, readItemRules } from './settings'
import { mountItemManagementSettings } from './settings-ui'

describe('item management feature settings', () => {
  it('edits and resets only the chosen item type and keeps import notices off until enabled', () => {
    const values = new Map<string, unknown>()
    const host = {
      Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => values.set(key, value), clear: vi.fn() },
      ItemTypes: { getTypes: () => [{ id: 1, name: 'journalArticle' }, { id: 2, name: 'book' }] },
      ItemFields: { getID: (field: string) => field === 'DOI' ? 37 : false, isValidForType: () => true },
    } as unknown as ZoteroLike
    const root = document.createElement('div')
    document.body.append(root)
    const cleanup = mountItemManagementSettings(host, root)
    try {
      const doiLabel = Array.from(root.querySelectorAll('fieldset label')).find(label => label.textContent === 'DOI')
      const doiRequired = doiLabel!.querySelector('input')!
      expect(doiRequired.checked).toBe(true)
      doiRequired.click()
      expect(readItemRules(host).journalArticle?.required).not.toContain('DOI')
      expect(readItemRules(host).book).toBeUndefined()
      expect(document.activeElement?.closest('label')?.textContent).toBe('DOI')
      const optIn = root.querySelector<HTMLInputElement>('[data-item-import-hints]')!
      expect(optIn.checked).toBe(false)
      optIn.click()
      expect(values.get(ITEM_IMPORT_HINTS_PREF)).toBe(true)
      const reset = Array.from(root.querySelectorAll('button')).find(button => /默认规则|Reset rules/u.test(button.textContent || ''))!
      reset.click()
      expect(readItemRules(host)).toEqual({})
    } finally { cleanup(); root.remove() }
  })
})
