import { settingsPrefs } from "../settings-store"
import { normalizeRuleSettings, type RuleSettings } from '@/item-management/rule-settings'
import type { ZoteroLike } from '../runtime'

export const ITEM_RULES_PREF = 'extensions.jadenseInZotero.itemManagement.rules'
export const ITEM_IMPORT_HINTS_PREF = 'extensions.jadenseInZotero.itemManagement.importHints'

export function readItemRules(host: ZoteroLike): RuleSettings {
  try {
    const raw = settingsPrefs(host)?.get(ITEM_RULES_PREF, true)
    if (typeof raw !== 'string') return {}
    const data = JSON.parse(raw)
    return data?.version === 1 ? normalizeRuleSettings(data.rules) : {}
  } catch { return {} }
}

export function saveItemRules(host: ZoteroLike, rules: RuleSettings) {
  if (!settingsPrefs(host)) throw new Error('item-management-preferences-unavailable')
  return settingsPrefs(host)?.set(ITEM_RULES_PREF, JSON.stringify({ version: 1, rules: normalizeRuleSettings(rules) }), true)
}

export function itemImportHintsEnabled(host: ZoteroLike): boolean {
  try { return settingsPrefs(host)?.get(ITEM_IMPORT_HINTS_PREF, true) === true }
  catch { return false }
}
