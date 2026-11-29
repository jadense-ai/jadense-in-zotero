import { createModelSelect } from '@/zotero/ui/model-select'
/** 雷达独立模型偏好与完整发行设置区块；只复用已有 BYOK 目录和 TypeSafe 密钥。 */
import type { ZoteroLike } from '@/zotero/runtime'
import type { JadenseChatSelection, JadenseChatModelCatalog } from '@/jadense/api'
import { readConnection } from '@/zotero/runtime'
import { readByokConfigForModel, type FeatureModelSelection } from '@/zotero/ai-settings'
import { bindModelSelectToast, buildFeatureModelSelectOptions, configureModelThinking, jadenseChatModelSelectionIssue, shouldRefreshModelCatalog } from '@/zotero/ai-model-select'
import { jadenseAiClient } from '@/zotero/jadense-ai'
import { modeEnabled, observeJadenseMode } from '@/zotero/jadense-mode-state'
import { readTypesafeKey, testTypesafeKey } from '@/zotero/classification'
import { uiText as t } from '@/zotero/ui-preferences'
import { element as el, button } from './dialog'
import { isLegacyRadarRoute } from './model'

export const RADAR_MODEL_PREF = 'extensions.jadenseInZotero.radarModel'
export type RadarModelSelection = { route: 'jadense'; selection: JadenseChatSelection } | { route: 'byok'; modelId: string; thinkingEffort?: string }

function parseSelection(value: unknown): RadarModelSelection | undefined {
  if (!value || typeof value !== 'object') return
  const row = value as Record<string, unknown>
  if (row.route === 'byok' && typeof row.modelId === 'string' && row.modelId.trim()) return { route: 'byok', modelId: row.modelId.trim(),
    ...(typeof row.thinkingEffort === 'string' && row.thinkingEffort.trim() && row.thinkingEffort.trim() !== 'auto' ? { thinkingEffort: row.thinkingEffort.trim() } : {}) }
  if (row.route !== 'jadense') return
  const model = row.selection as Record<string, unknown> | undefined
  if (model?.kind === 'model' && typeof model.modelId === 'string' && model.modelId.trim()) return { route: 'jadense', selection: { kind: 'model', modelId: model.modelId.trim(), ...(typeof model.thinkingEffort === 'string' && model.thinkingEffort.trim() ? { thinkingEffort: model.thinkingEffort.trim() } : {}) } }
  if (model?.kind === 'auto' || isLegacyRadarRoute(model)) return { route: 'jadense', selection: { kind: 'auto' } }
  return { route: 'jadense', selection: { kind: 'default' } }
}

export function readRadarModel(host: ZoteroLike, legacy: JadenseChatSelection = { kind: 'default' }): RadarModelSelection {
  try { return parseSelection(JSON.parse(String(host.Prefs?.get(RADAR_MODEL_PREF) ?? 'null'))) ?? { route: 'jadense', selection: legacy } }
  catch { return { route: 'jadense', selection: legacy } }
}

/** 独立偏好优先于旧档案，已保存的独立偏好只在使用旧路由时改写。 */
export function initializeRadarModel(host: ZoteroLike, legacy: JadenseChatSelection) {
  try {
    const raw = host.Prefs?.get(RADAR_MODEL_PREF)
    if (raw === undefined) {
      saveRadarModel(host, { route: 'jadense', selection: legacy })
      return
    }
    const saved = JSON.parse(String(raw)) as { route?: unknown; selection?: unknown } | null
    if (saved?.route === 'jadense' && isLegacyRadarRoute(saved.selection)) {
      saveRadarModel(host, { route: 'jadense', selection: { kind: 'auto' } })
    }
  } catch { /* 偏好写入失败时仍可在读取时识别旧路由。 */ }
}

export function saveRadarModel(host: ZoteroLike, value: RadarModelSelection) {
  host.Prefs?.set(RADAR_MODEL_PREF, JSON.stringify(value))
}

export function radarModelKey(value: RadarModelSelection) {
  return value.route === 'byok' ? `byok:${value.modelId}` : value.selection.kind === 'default' ? 'default' : value.selection.kind === 'model' ? `model:${value.selection.modelId}` : "auto"
}

export function radarModelFromKey(value: string): RadarModelSelection {
  if (value.startsWith('byok:')) return { route: 'byok', modelId: value.slice(5) }
  if (value.startsWith('model:')) return { route: 'jadense', selection: { kind: 'model', modelId: value.slice(6) } }
  if (value === 'auto') return { route: 'jadense', selection: { kind: 'auto' } }
  return { route: 'jadense', selection: { kind: 'default' } }
}

export function radarModelIssue(host: ZoteroLike, mode: 'generic' | 'jadense', selection: RadarModelSelection) {
  if (selection.route === 'byok') return readByokConfigForModel(host, selection.modelId) ? '' : t('雷达所选 BYOK 模型未配置完整，请在功能配置或 BYOK 中修复。', 'The radar BYOK model is incomplete. Repair it in Feature settings or BYOK.')
  if (mode === 'generic') return t('通用模式的关键词翻译和 AI 评价需要选择 BYOK 模型。', 'Choose a BYOK model for translation and AI review in generic mode.')
  return readConnection(host).token ? '' : t('请先连接攻玉，或选择 BYOK 模型。', 'Connect Jadense or choose a BYOK model.')
}

export function radarSetupIssue(host: ZoteroLike, keywords: string[], review: boolean, legacy: JadenseChatSelection = { kind: 'default' }) {
  const mode = modeEnabled(host) ? 'jadense' : 'generic'
  if (mode === 'generic' && !readTypesafeKey(host)) return t('请先在功能配置中设置自备 Jev 密钥。', 'Set up your own Jev key in Feature settings first.')
  if (mode === 'jadense' && !readConnection(host).token) return t('请先连接攻玉，才能使用雷达 Jev 审查。', 'Connect Jadense before using radar Jev screening.')
  if (review || keywords.some(word => /\p{Script=Han}/u.test(word))) return radarModelIssue(host, mode, readRadarModel(host, legacy))
  return ''
}

/** 设置只作本机状态展示；网络测试必须由用户明确触发。 */
export function mountRadarSettings(doc: Document, host: ZoteroLike, legacy: JadenseChatSelection) {
  const panel = doc.getElementById('jadense-settings-panel-features')
  if (!panel) return () => {}
  const section = el(doc, 'section', 'jdx-settings-task lt-settings')
  section.dataset.settingsTask = 'literature-radar'
  const title = el(doc, 'h3', '', t('发现前沿', 'Discover frontiers'))
  const row = el(doc, 'div', 'jdx-feature-model-row'), modelInfo = el(doc, 'div'), modelHost = el(doc, 'div')
  const modelTitle = el(doc, 'h3', '', t('AI 解析模型', 'AI analysis model'))
  modelTitle.id = 'jadense-radar-model-label'
  modelInfo.append(modelTitle, el(doc, 'p', '', t('用于中文关键词翻译和入选文献的可选 AI 评价；不跟随对话模型。', 'Used for Chinese keyword translation and optional AI review; independent of the Chat model.')))
  const selectHost = el(doc, 'div');selectHost.id = 'jadense-radar-model';selectHost.setAttribute('aria-labelledby', modelTitle.id)
  const modelStatus = el(doc, 'p', 'jdx-manager-inline-status');modelStatus.setAttribute('role', 'status')
  modelHost.append(selectHost, modelStatus);row.append(modelInfo, modelHost)
  const jev = el(doc, 'div', 'jdx-feature-model-row'), jevInfo = el(doc, 'div'), jevControls = el(doc, 'div')
  jevInfo.append(el(doc, 'h3', '', t('Jev 审查', 'Jev screening')), el(doc, 'p', '', t('通用模式使用本机保存的 TypeSafe 密钥；攻玉模式由攻玉提供。', 'Generic mode uses your saved TypeSafe key; Jadense mode provides Jev.')))
  const jevStatus = el(doc, 'p', 'jdx-manager-inline-status');jevStatus.setAttribute('role', 'status')
  const actions = el(doc, 'div', 'jdx-manager-actions')
  const navigate = (target: 'classification' | 'byok') => {
    doc.getElementById('jadense-manager-nav-settings')?.click()
    doc.getElementById(target === 'byok' ? 'jadense-settings-tab-ai' : 'jadense-settings-tab-features')?.click()
    if (target === 'classification') doc.querySelector<HTMLElement>('[data-settings-target="organization"]')?.click()
    doc.querySelector<HTMLElement>(target === 'byok' ? '[data-settings-section="byok"]' : '[data-feature-group="classification"]')?.scrollIntoView({ block: 'center' })
  }
  actions.append(button(doc, t('配置 Jev 密钥', 'Configure Jev key'), () => navigate('classification')), button(doc, t('配置 BYOK', 'Configure BYOK'), () => navigate('byok')))
  let testAbort: AbortController | undefined
  const test = button(doc, t('测试已保存密钥', 'Test saved key'), () => { void (async () => {
    const key = readTypesafeKey(host);if (!key) return
    testAbort?.abort();testAbort=new AbortController()
    test.disabled = true;jevStatus.textContent = t('正在测试 Jev 密钥…', 'Testing Jev key…')
    try { await testTypesafeKey(key,testAbort.signal);if(!disposed)jevStatus.textContent = t('本次测试通过。', 'Test passed in this session.') }
    catch (error) { if(!disposed)jevStatus.textContent = error instanceof Error ? error.message : t('测试未完成。', 'Test incomplete.') }
    finally { test.disabled = false }
  })() });actions.append(test)
  jevControls.append(jevStatus,actions);jev.append(jevInfo,jevControls);section.append(title,row,jev)
  const before = panel.querySelector('[data-settings-task="organization"]');panel.insertBefore(section,before)
  const select = createModelSelect(selectHost, { ariaLabel: t('发现前沿 AI 模型', 'Discover frontiers AI model') })
  bindModelSelectToast(select)
  let catalog: JadenseChatModelCatalog = { options: [], defaultSelection: null }, disposed = false, catalogRevision = 0, catalogUpdatedAt = 0, catalogIdentity = '', catalogLoading = false
  const render = () => {
    if (disposed) return
    const selection = readRadarModel(host, legacy), mode = modeEnabled(host) ? 'jadense' : 'generic'
    const options = buildFeatureModelSelectOptions(host,catalog,selection as FeatureModelSelection)
    options.unshift({value:'default',label:t('攻玉默认模型','Jadense default model'),group:t('攻玉模型','Jadense models')})
    select.setOptions(options,radarModelKey(selection))
    configureModelThinking(select, host, catalog, () => readRadarModel(host, legacy), value => {
      saveRadarModel(host, value.route === 'jadense' ? { route: 'jadense', selection: value.selection ?? { kind: 'default' } } : value)
      render()
    })
    modelStatus.textContent = radarModelIssue(host,mode,selection) || (selection.route === 'jadense' && catalogUpdatedAt ? jadenseChatModelSelectionIssue(catalog, selection.selection) : '')
    test.hidden = mode === 'jadense';test.disabled = mode === 'generic' && !readTypesafeKey(host);actions.children[0]?.toggleAttribute('hidden',mode === 'jadense')
    jevStatus.textContent = mode === 'jadense' ? t('由攻玉模式提供。','Provided by Jadense mode.') : readTypesafeKey(host) ? t('TypeSafe 密钥已保存；连通性需主动测试。','TypeSafe key saved; test explicitly to verify connectivity.') : t('尚未配置 TypeSafe 密钥，无法开始通用模式追踪。','TypeSafe key missing; generic tracking cannot start.')
  }
  select.onChange(value => { try { saveRadarModel(host,radarModelFromKey(value));render() } catch { modelStatus.textContent=t('模型选择保存失败。','Could not save the model choice.') } })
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
  const stopMode = observeJadenseMode(host,render)
  const observers = [RADAR_MODEL_PREF,'extensions.jadenseInZotero.byokConfig','extensions.jadenseInZotero.typesafeApiKey','extensions.jadenseInZotero.token'].map(key => host.Prefs?.registerObserver?.(key,key.endsWith('.token')?loadCatalog:render,key.endsWith('typesafeApiKey')))
  loadCatalog()
  render()
  return () => {disposed=true;catalogRevision++;testAbort?.abort();stopMode();for(const id of observers)if(id!==undefined)host.Prefs?.unregisterObserver?.(id);select.destroy();section.remove()}
}
