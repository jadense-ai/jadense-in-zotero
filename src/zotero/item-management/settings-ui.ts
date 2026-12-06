import { afterSettingsWrite, trySettingsWrite } from "../settings-save"
import { settingsPrefs } from "../settings-store"
import { defaultItemRule, nativeRequiredFields, type ItemRule } from '@/item-management/rule-settings'
import type { ManagedField } from '@/item-management/model'
import { createJdxSelect } from '../ui/select'
import { uiText } from '../ui-preferences'
import type { ZoteroLike } from '../runtime'
import { fieldText, typeText } from './copy'
import { ITEM_IMPORT_HINTS_PREF, ITEM_RULES_PREF, itemImportHintsEnabled, readItemRules, saveItemRules } from './settings'

type ItemSchema = {
  ItemTypes?: { getTypes?(): { id: number; name: string }[]; getLocalizedString?(id: number): string }
  ItemFields?: {
    getID(name: string): number | false
    isValidForType(field: number, type: number): boolean
    getFieldIDFromTypeAndBase?(type: number, field: number): number | false
  }
}

export function mountItemManagementSettings(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, copy = '') => {
    const element = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    if (copy) element.textContent = copy
    return element
  }
  const schema = host as ZoteroLike & ItemSchema
  const types = (schema.ItemTypes?.getTypes?.() ?? []).filter(({ name }) => !['note', 'attachment', 'annotation'].includes(name))
  const section = node('section')
  const heading = node('h4', uiText('条目检查规则', 'Item check rules'))
  const intro = node('p', uiText('按文献类型设置必填字段和格式检查。从下次预览开始生效。', 'Set required fields and formatting checks per item type. Changes take effect in the next preview.'))
  intro.className = 'jdx-manager-settings-note jdx-pref-card-note'
  const chooser = node('div')
  const name = uiText('文献类型', 'Item type')
  const select = createJdxSelect(chooser, { ariaLabel: name })
  let selectedType = types.find(type => type.name === 'journalArticle')?.name ?? types[0]?.name ?? ''
  select.setOptions(types.map(type => ({ value: type.name,
    label: typeText(type.name) === type.name ? schema.ItemTypes?.getLocalizedString?.(type.id) || type.name : typeText(type.name),
  })), selectedType)
  const fields = node('fieldset')
  fields.dataset.itemRuleFields = ''
  const status = node('p')
  status.setAttribute('role', 'status')
  const reset = node('button', uiText('恢复此类型的默认规则', 'Reset rules for this type'))
  reset.type = 'button'
  const hint = node('input'); hint.type = 'checkbox'
  hint.dataset.itemImportHints = ''
  const hintLabel = node('label')
  hintLabel.className = 'jdx-manager-checkbox jdx-pref-checkbox'
  hintLabel.append(hint, node('span', uiText('添加文献后提示检查（仅本机）', 'Suggest checking newly added items (local only)')))
  const actions = node('div'); actions.className = 'jdx-manager-actions jdx-pref-actions'; actions.append(reset)
  section.append(heading, intro)
  if (types.length) section.append(chooser, fields, actions)
  section.append(hintLabel, status)
  root.append(section)

  const save = (operate: () => void | Promise<void>) => {
    afterSettingsWrite(trySettingsWrite(operate), saved => {
      status.textContent = saved ? uiText('已保存。', 'Saved.') : uiText('无法保存。请重试。', 'Could not save. Try again.')
      render()
    })
  }
  const change = (edit: (rule: ItemRule) => void) => save(() => {
    const rules = readItemRules(host)
    const rule = rules[selectedType] ?? defaultItemRule(selectedType)
    edit(rule)
    return saveItemRules(host, { ...rules, [selectedType]: rule })
  })
  const check = (copy: string, enabled: boolean, edit: (checked: boolean) => void) => {
    const input = node('input'); input.type = 'checkbox'; input.checked = enabled
    const label = node('label')
    label.className = 'jdx-manager-checkbox jdx-pref-checkbox'
    label.append(input, node('span', copy))
    input.addEventListener('change', () => {
      const position = Array.from(fields.querySelectorAll('input')).indexOf(input)
      edit(input.checked)
      fields.querySelectorAll('input')[position]?.focus()
    })
    return label
  }
  const supportsField = (field: ManagedField) => {
    const itemType = types.find(type => type.name === selectedType)?.id
    const fieldID = schema.ItemFields?.getID(field)
    if (!itemType || !fieldID || !schema.ItemFields) return false
    if (schema.ItemFields.isValidForType(fieldID, itemType)) return true
    return field === 'date' && Boolean(schema.ItemFields.getFieldIDFromTypeAndBase?.(itemType, fieldID))
  }
  function render() {
    hint.checked = itemImportHintsEnabled(host)
    if (!selectedType) return
    const rule = readItemRules(host)[selectedType] ?? defaultItemRule(selectedType)
    const legend = node('legend', uiText('必填字段和格式检查', 'Required fields and formatting checks'))
    const checkboxes = nativeRequiredFields(selectedType, supportsField).map(field =>
      check(fieldText(field), rule.required.includes(field), enabled => change(next => {
        next.required = enabled ? [...next.required, field] : next.required.filter(value => value !== field)
      })))
    checkboxes.push(
      check(uiText('核对 DOI 格式和线索', 'Check DOI format and clues'), rule.doi, value => change(next => { next.doi = value })),
      check(uiText('核对语言代码', 'Check language tags'), rule.language, value => change(next => { next.language = value })),
    )
    fields.replaceChildren(legend, ...checkboxes)
  }
  select.onChange(value => { selectedType = value; status.textContent = ''; render() })
  hint.addEventListener('change', () => save(() => {
    if (!settingsPrefs(host)) throw new Error('item-management-preferences-unavailable')
    return settingsPrefs(host)?.set(ITEM_IMPORT_HINTS_PREF, hint.checked, true)
  }))
  reset.addEventListener('click', () => save(() => {
    const rules = readItemRules(host)
    delete rules[selectedType]
    return saveItemRules(host, rules)
  }))
  const observers: unknown[] = []
  for (const name of [ITEM_RULES_PREF, ITEM_IMPORT_HINTS_PREF]) {
    try { if (settingsPrefs(host)?.registerObserver) observers.push(settingsPrefs(host)?.registerObserver(name, render, true)) } catch { /* Reopening reloads preferences. */ }
  }
  render()
  return () => {
    for (const id of observers) settingsPrefs(host)?.unregisterObserver?.(id)
    select.destroy()
    section.remove()
  }
}
