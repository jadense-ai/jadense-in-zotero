/** 使用真实 Zotero 分支语义验证模型偏好迁移与共享翻译的外部行为。 */
import { describe, expect, it, vi } from 'vitest'
import { effectiveFeatureModelSelection, initializeFeatureModelSelections, migrateAutoFollowChatModel100, migrateChatDefault0610, readAutoFollowChatModel, readFeatureModelSelection, saveFeatureModelSelection, saveAutoFollowChatModel, observeAiModelSettings } from './ai-settings'
import type { JadenseChatModelCatalog } from '@/jadense/api'
import type { ZoteroLike } from './runtime'

const key = 'extensions.jadenseInZotero.aiModelSettings'
const model = (id: string, thinkingEffort = 'low') => ({ route: 'jadense' as const, selection: { kind: 'model' as const, modelId: id, thinkingEffort } })
function fixture() {
  const values = new Map<string, unknown>()
  const physical = (k: string, global = false) => (global ? '' : 'extensions.zotero.') + k
  const host = { Prefs: { get: (k: string, global?: boolean) => values.get(physical(k, global)), set: vi.fn((k: string, v: unknown, global?: boolean) => { values.set(physical(k, global), v) }) } } as ZoteroLike
  return { host, values }
}

describe('canonical AI model storage', () => {
  it('runs 0.6.10 chat default migration once while preserving BYOK and retrying write failures', () => {
    const fresh = fixture()
    expect(migrateChatDefault0610(fresh.host, '0.6.10-first')).toBe(true)
    expect(readFeatureModelSelection(fresh.host, 'chat')).toEqual({ route: 'jadense', selection: { kind: 'model', modelId: 'qwen-3.8-flash' } })

    const { host } = fixture()
    saveFeatureModelSelection(host, 'chat', model('old-chat'))
    saveFeatureModelSelection(host, 'translation', model('translation'))
    expect(migrateChatDefault0610(host, '0.6.9-previous')).toBe(false)
    expect(migrateChatDefault0610(host, '0.6.10-20260930')).toBe(true)
    expect(readFeatureModelSelection(host, 'chat')).toEqual({ route: 'jadense', selection: { kind: 'model', modelId: 'qwen-3.8-flash' } })
    expect(readFeatureModelSelection(host, 'translation')).toEqual(model('translation'))
    saveFeatureModelSelection(host, 'chat', model('chosen-after-upgrade'))
    expect(migrateChatDefault0610({ Prefs: host.Prefs }, '0.6.10-restart')).toBe(true)
    expect(readFeatureModelSelection(host, 'chat')).toEqual(model('chosen-after-upgrade'))

    const byok = fixture()
    saveFeatureModelSelection(byok.host, 'chat', { route: 'byok', modelId: 'private-model' })
    const orig = byok.host.Prefs!.set
    byok.host.Prefs!.set = () => { throw new Error('disk') }
    expect(migrateChatDefault0610(byok.host, '0.6.10-first')).toBe(false)
    byok.host.Prefs!.set = orig
    expect(migrateChatDefault0610(byok.host, '0.6.10-retry')).toBe(true)
    expect(readFeatureModelSelection(byok.host, 'chat')).toEqual({ route: 'byok', modelId: 'private-model' })
  })

  it('restores default analysis follow once in 1.0.0, preserves opt-out and retries write failures', () => {
    const { host } = fixture()
    saveFeatureModelSelection(host, 'chat', model('chat'))
    saveAutoFollowChatModel(host, false)
    expect(migrateAutoFollowChatModel100(host, '0.8.5-previous')).toBe(false)
    expect(migrateAutoFollowChatModel100(host, '1.0.0-20261210')).toBe(true)
    expect(readAutoFollowChatModel(host)).toBe(true)
    saveAutoFollowChatModel(host, false)
    expect(migrateAutoFollowChatModel100({ Prefs: host.Prefs }, '1.0.0-restart')).toBe(true)
    expect(readAutoFollowChatModel(host)).toBe(false)

    const retry = fixture()
    retry.host.Prefs!.set('extensions.jadenseInZotero.autoFollowChatModel', false)
    const orig = retry.host.Prefs!.set
    retry.host.Prefs!.set = () => { throw new Error('disk') }
    expect(migrateAutoFollowChatModel100(retry.host, '1.0.0-first')).toBe(false)
    retry.host.Prefs!.set = orig
    expect(migrateAutoFollowChatModel100(retry.host, '1.0.0-retry')).toBe(true)
    expect(readAutoFollowChatModel(retry.host)).toBe(true)
  })

  it('migrates legacy prefs once, shares translation slots, keeps analysis following chat, and notifies observers', () => {
    const { host, values } = fixture()
    host.Prefs!.set('extensions.jadenseInZotero.chatModel', JSON.stringify(model('chat', 'high')))
    host.Prefs!.set('extensions.jadenseInZotero.fullTranslationModel', JSON.stringify(model('document')))
    expect(effectiveFeatureModelSelection(host, 'fullTranslation')).toEqual(model('chat', 'high'))
    initializeFeatureModelSelections(host)
    expect(values.has(key)).toBe(true)
    saveFeatureModelSelection(host, 'translation', model('translation'))
    saveAutoFollowChatModel(host, true)
    expect(effectiveFeatureModelSelection(host, 'fullTranslation')).toEqual(model('translation'))
    expect(effectiveFeatureModelSelection(host, 'analysis')).toEqual(model('chat', 'high'))
    saveFeatureModelSelection(host, 'fullTranslation', model('revised'))
    expect(readFeatureModelSelection(host, 'translation')).toEqual(model('revised'))

    const changed = vi.fn(), listeners = new Map<string, () => void>()
    host.Prefs!.registerObserver = vi.fn((k, callback, global) => { listeners.set(String(global) + k, callback); return k })
    host.Prefs!.unregisterObserver = vi.fn()
    const orig = host.Prefs!.set
    host.Prefs!.set = (k, value, global) => { orig(k, value, global); listeners.get(String(global) + k)?.() }
    const unsubscribe = observeAiModelSettings(host, changed)
    saveFeatureModelSelection({ Prefs: host.Prefs }, 'translation', model('cross-window'))
    expect(changed).toHaveBeenCalledOnce()
    unsubscribe(); expect(host.Prefs!.unregisterObserver).toHaveBeenCalledWith(key)
  })

  it('persists translation default efforts from catalog strengths and retains valid slots on damaged/failed writes', () => {
    for (const [efforts, fallback, expected] of [
      [['high', 'minimal', 'low'], 'high', 'low'],
      [['high', 'minimal'], 'high', 'minimal'],
      [['high'], 'high', 'high'],
      [[], undefined, 'auto'],
      [['none'], 'none', 'auto'],
    ] as const) {
      const { host, values } = fixture()
      const catalog = { options: [{ kind: 'model', modelId: 'new', displayName: 'New', defaultThinkingEffort: fallback, reasoningConfig: { reasoningEfforts: [...efforts] } }] } as JadenseChatModelCatalog
      saveFeatureModelSelection(host, 'translation', { route: 'jadense', selection: { kind: 'model', modelId: 'new' } }, catalog)
      expect(JSON.parse(String(values.get(key))).models.translation.selection.thinkingEffort).toBe(expected)
    }

    const { host, values } = fixture()
    saveFeatureModelSelection(host, 'translation', model('original'))
    const canonical = JSON.parse(String(values.get(key)))
    canonical.models.analysis = { invalid: true }
    values.set(key, JSON.stringify({ ...canonical, future: true }))
    host.Prefs!.set = () => { throw new Error('disk') }
    expect(() => saveFeatureModelSelection(host, 'translation', model('lost'))).toThrow()
    expect(readFeatureModelSelection(host, 'translation')).toEqual(model('original'))
  })
})
