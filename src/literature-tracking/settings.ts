import { settingsPrefs } from "../zotero/settings-store"
import { createModelSelect } from '@/zotero/ui/model-select'
/** 雷达独立文本模型偏好与设置。 */
import type { ZoteroLike } from '@/zotero/runtime'
import type { JadenseChatSelection, JadenseChatModelCatalog } from '@/jadense/api'
import { isSubscriptionProviderId, type SubscriptionProviderId } from '@/chat/openai-subscription'
import { readConnection } from '@/zotero/runtime'
import { normalizeJadenseChatSelection, readByokConfigForModel, readSubscriptionConfigForSelection, type FeatureModelSelection } from '@/zotero/ai-settings'
import { allSubscriptionPrefKeys } from '@/zotero/subscription-credential'
import { bindModelSelectToast, buildFeatureModelSelectOptions, configureModelThinking, jadenseChatModelSelectionIssue, shouldRefreshModelCatalog } from '@/zotero/ai-model-select'
import { jadenseAiClient } from '@/zotero/jadense-ai'
import { uiText as t } from '@/zotero/ui-preferences'
import { element as el, button } from './dialog'
import { isLegacyRadarRoute } from './model'

export const RADAR_MODEL_PREF = 'extensions.jadenseInZotero.radarModel'
export type RadarModelSelection =
  | { route: 'jadense'; selection: JadenseChatSelection }
  | { route: 'byok'; modelId: string; thinkingEffort?: string }
  | { route: 'subscription'; provider: SubscriptionProviderId; modelId: string; thinkingEffort?: string }

function parseSelection(value: unknown): RadarModelSelection | undefined {
  if (!value || typeof value !== 'object') return
  const row = value as Record<string, unknown>
  if (row.route === 'byok' && typeof row.modelId === 'string' && row.modelId.trim()) return { route: 'byok', modelId: row.modelId.trim(),
    ...(typeof row.thinkingEffort === 'string' && row.thinkingEffort.trim() && row.thinkingEffort.trim() !== 'auto' ? { thinkingEffort: row.thinkingEffort.trim() } : {}) }
  if (row.route === 'subscription' && isSubscriptionProviderId(row.provider) && typeof row.modelId === 'string' && row.modelId.trim()) {
    return {
      route: 'subscription',
      provider: row.provider,
      modelId: row.modelId.trim(),
      ...(typeof row.thinkingEffort === 'string' && row.thinkingEffort.trim() && row.thinkingEffort.trim() !== 'auto' ? { thinkingEffort: row.thinkingEffort.trim() } : {}),
    }
  }
  if (row.route !== 'jadense') return
  const model = row.selection as Record<string, unknown> | undefined
  if (model?.kind === 'model' && typeof model.modelId === 'string' && model.modelId.trim()) return { route: 'jadense', selection: { kind: 'model', modelId: model.modelId.trim(), ...(typeof model.thinkingEffort === 'string' && model.thinkingEffort.trim() ? { thinkingEffort: model.thinkingEffort.trim() } : {}) } }
  if (model?.kind === 'auto' || isLegacyRadarRoute(model)) return { route: 'jadense', selection: normalizeJadenseChatSelection({ kind: 'auto' }) }
  return { route: 'jadense', selection: { kind: 'default' } }
}

export function readRadarModel(host: ZoteroLike, legacy: JadenseChatSelection = { kind: 'default' }): RadarModelSelection {
  try { return parseSelection(JSON.parse(String(settingsPrefs(host)?.get(RADAR_MODEL_PREF) ?? 'null'))) ?? { route: 'jadense', selection: legacy } }
  catch { return { route: 'jadense', selection: legacy } }
}

/** 独立偏好优先于旧档案，已保存的独立偏好只在使用旧路由时改写。 */
export function initializeRadarModel(host: ZoteroLike, legacy: JadenseChatSelection) {
  try {
    const raw = settingsPrefs(host)?.get(RADAR_MODEL_PREF)
    if (raw === undefined) {
      void Promise.resolve(saveRadarModel(host, { route: 'jadense', selection: legacy })).catch(() => {})
      return
    }
    const saved = JSON.parse(String(raw)) as { route?: unknown; selection?: unknown } | null
    const selection = saved?.selection as { kind?: unknown } | undefined
    if (saved?.route === 'jadense' && (isLegacyRadarRoute(saved.selection) || selection?.kind === 'auto')) {
      void Promise.resolve(saveRadarModel(host, { route: 'jadense', selection: normalizeJadenseChatSelection({ kind: 'auto' }) })).catch(() => {})
    }
  } catch { /* 偏好写入失败时仍可在读取时识别旧路由。 */ }
}

export function saveRadarModel(host: ZoteroLike, value: RadarModelSelection) {
  return settingsPrefs(host)?.set(RADAR_MODEL_PREF, JSON.stringify(value))
}

export function radarModelKey(value: RadarModelSelection) {
  if (value.route === 'byok') return `byok:${value.modelId}`
  if (value.route === 'subscription') return `sub:${value.provider}:${value.modelId}`
  return value.selection.kind === 'default' ? 'default' : value.selection.kind === 'model' ? `model:${value.selection.modelId}` : "auto"
}

export function radarModelFromKey(value: string): RadarModelSelection {
  if (value.startsWith('byok:')) return { route: 'byok', modelId: value.slice(5) }
  if (value.startsWith('sub:')) {
    const rest = value.slice(4)
    const separator = rest.indexOf(':')
    const provider = separator > 0 ? rest.slice(0, separator) : ''
    const modelId = separator > 0 ? rest.slice(separator + 1).trim() : ''
    if (isSubscriptionProviderId(provider) && modelId) return { route: 'subscription', provider, modelId }
  }
  if (value.startsWith('model:')) return { route: 'jadense', selection: { kind: 'model', modelId: value.slice(6) } }
  if (value === 'auto') return { route: 'jadense', selection: normalizeJadenseChatSelection({ kind: 'auto' }) }
  return { route: 'jadense', selection: { kind: 'default' } }
}

export function radarModelIssue(host: ZoteroLike, selection: RadarModelSelection) {
  if (selection.route === 'byok') return readByokConfigForModel(host, selection.modelId) ? '' : t('雷达所选 BYOK 模型未配置完整，请在功能配置或 BYOK 中修复。', 'The radar BYOK model is incomplete. Repair it in Feature settings or BYOK.')
  if (selection.route === 'subscription') return readSubscriptionConfigForSelection(host, selection).issue
  return readConnection(host).token ? '' : t('请先连接攻玉、登录订阅，或选择 BYOK 模型。', 'Connect Jadense, sign in to a subscription, or choose a BYOK model.')
}

export function radarSetupIssue(host: ZoteroLike, legacy?: JadenseChatSelection) {
  return radarModelIssue(host, readRadarModel(host, legacy))
}

export function mountRadarSettings(doc: Document, host: ZoteroLike, legacy: JadenseChatSelection) {
  const panel = doc.getElementById('jadense-settings-panel-features')
  if (!panel) return () => {}
  const section = el(doc, 'section', 'jdx-settings-task lt-settings')
  section.dataset.settingsTask = 'literature-radar'
  const title = el(doc, 'h3', '', t('发现前沿', 'Discover frontiers'))
  const row = el(doc, 'div', 'jdx-feature-model-row'), modelInfo = el(doc, 'div'), modelHost = el(doc, 'div')
  const modelTitle = el(doc, 'h3', '', t('文本模型', 'Text model'))
  modelTitle.id = 'jadense-radar-model-label'
  modelInfo.append(modelTitle, el(doc, 'p', '', t('单独选择用于相关性初筛、中文关键词翻译和可选 AI 评价的模型。实时追踪会使用所选模型的额度。', 'Choose the model for relevance screening, Chinese keyword translation, and optional AI review. Live tracking uses the selected model’s credits.')))
  const selectHost = el(doc, 'div');selectHost.id = 'jadense-radar-model';selectHost.setAttribute('aria-labelledby', modelTitle.id)
  const modelStatus = el(doc, 'p', 'jdx-manager-inline-status');modelStatus.setAttribute('role', 'status')
  modelHost.append(selectHost, modelStatus);row.append(modelInfo, modelHost)
  const configureByok = button(doc, t('配置 BYOK', 'Configure BYOK'), () => {
    doc.getElementById('jadense-manager-nav-settings')?.click()
    doc.getElementById('jadense-settings-tab-ai')?.click()
    doc.querySelector<HTMLElement>('[data-settings-section="byok"]')?.scrollIntoView({ block: 'center' })
  })
  const actions = el(doc, 'div', 'jdx-manager-actions')
  actions.append(configureByok)
  modelHost.append(actions)
  section.append(title,row)
  const before = panel.querySelector('[data-settings-task="organization"]');panel.insertBefore(section,before)
  const select = createModelSelect(selectHost, { ariaLabel: t('发现前沿 AI 模型', 'Discover frontiers AI model') })
  bindModelSelectToast(select)
  let catalog: JadenseChatModelCatalog = { options: [], defaultSelection: null }, disposed = false, catalogRevision = 0, catalogUpdatedAt = 0, catalogIdentity = '', catalogLoading = false
  const render = () => {
    if (disposed) return
    const selection = readRadarModel(host, legacy)
    const options = buildFeatureModelSelectOptions(host,catalog,selection as FeatureModelSelection)
    options.unshift({value:'default',label:t('攻玉默认模型','Jadense default model'),group:t('攻玉模型','Jadense models')})
    select.setOptions(options,radarModelKey(selection))
    configureModelThinking(select, host, catalog, () => readRadarModel(host, legacy), async value => {
      await saveRadarModel(host, value.route === 'jadense' ? { route: 'jadense', selection: value.selection ?? { kind: 'default' } } : value)
      render()
    })
    modelStatus.textContent = radarModelIssue(host,selection) || (selection.route === 'jadense' && selection.selection.kind !== 'default' && catalogUpdatedAt ? jadenseChatModelSelectionIssue(catalog, selection.selection) : '')
  }
  select.onChange(async value => { try { await saveRadarModel(host,radarModelFromKey(value));render() } catch { modelStatus.textContent=t('模型选择保存失败。','Could not save the model choice.') } })
  const loadCatalog=()=>{
    const connection=readConnection(host), identity=`${connection.baseUrl}\n${connection.token}`
    if ((catalogLoading && identity===catalogIdentity) || (identity===catalogIdentity && !shouldRefreshModelCatalog(catalogUpdatedAt))) return
    if (identity!==catalogIdentity) {catalog={options:[],defaultSelection:null};catalogUpdatedAt=0;catalogIdentity=identity}
    const revision=++catalogRevision
    if(!connection.token){render();return}
    catalogLoading=true
    void jadenseAiClient(host).getChatModels().then(value=>{if(!disposed&&revision===catalogRevision){catalog=value;catalogUpdatedAt=Date.now();render()}}).catch(()=>{if(!disposed&&revision===catalogRevision)render()}).finally(()=>{if(revision===catalogRevision)catalogLoading=false})
  }
  select.onOpen(loadCatalog)
  const watchedKeys: Array<readonly [string, boolean]> = [
    [RADAR_MODEL_PREF, false],
    ['extensions.jadenseInZotero.byokConfig', false],
    ['extensions.jadenseInZotero.token', false],
    ['extensions.jadenseInZotero.baseUrl', false],
    ...allSubscriptionPrefKeys().map((prefKey) => [prefKey, true] as const),
  ]
  const observers = watchedKeys.map(([key, global]) => settingsPrefs(host)?.registerObserver?.(key, key.endsWith('.token') || key.endsWith('.baseUrl') ? loadCatalog : render, global))
  loadCatalog()
  render()
  return () => {disposed=true;catalogRevision++;for(const id of observers)if(id!==undefined)settingsPrefs(host)?.unregisterObserver?.(id);select.destroy();section.remove()}
}
