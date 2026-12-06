import { settingsPrefs } from "./settings-store"
/** 启动时固定旧翻译配置；只补缺失用途，失败保留旧键供运行时读取。 */
import type { ZoteroLike } from './runtime'
import { initializeFeatureModelSelections, aiModelMigrationFailed } from './ai-settings'
import { readTranslationInterface, TRANSLATION_INTERFACE_PREFS } from './translation-interface'

export const TRANSLATION_CONFIG_MIGRATION_PREF = 'extensions.jadenseInZotero.translationConfigVersion'
export function migrateTranslationConfiguration(host: ZoteroLike) {
  const initialized = initializeFeatureModelSelections(host, true)
  const migrate = () => {
    const prefs = settingsPrefs(host)
    if (!prefs || prefs.get(TRANSLATION_CONFIG_MIGRATION_PREF, true) === 1) return !aiModelMigrationFailed(host)
    const legacy = JSON.stringify(readTranslationInterface(host))
    const writes = Object.values(TRANSLATION_INTERFACE_PREFS)
      .filter(key => prefs.get(key, true) == null)
      .map(key => ({ key: String(key), value: legacy as string | number, global: true }))
    writes.push({ key: TRANSLATION_CONFIG_MIGRATION_PREF, value: 1, global: true })
    try {
      const pending = prefs.setMany(writes)
      return pending ? pending.then(() => !aiModelMigrationFailed(host), () => false) : !aiModelMigrationFailed(host)
    } catch { return false }
  }
  return typeof initialized === 'object' && 'then' in initialized ? Promise.resolve(initialized).then(migrate, () => false) : migrate()
}
