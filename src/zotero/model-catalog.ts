/** 模型目录的可选元数据缓存：同账号共享容量与思考能力，不承担模型准入。 */
import { JadenseApiClient, type JadenseChatModelCatalog } from '@/jadense/api'
import { featureModelState, readByokSettings, rememberAiModelCapabilities, type AiFeature, type FeatureModelSelection } from './ai-settings'
import { readConnection, type ZoteroLike } from './runtime'
import { readSubscriptionProviderState } from './subscription-credential'

type Cache = NonNullable<ZoteroLike['__jadenseModelCatalogCache']>
type CatalogHost = ZoteroLike & { __jadenseModelCatalogRuntime?: ReturnType<typeof createModelCatalogRuntime> }
const MODEL_CATALOG_SUCCESS_TTL_MS = 60_000
const MODEL_CATALOG_FAILURE_COOLDOWN_MS = 10_000
const MODEL_CATALOG_TIMEOUT_MS = 5_000
const caches = new WeakMap<ZoteroLike, Cache>()
function identity(host: ZoteroLike) { const connection = readConnection(host); return JSON.stringify([connection.baseUrl, connection.token]) }
function getCache(host: ZoteroLike) { return host.__jadenseModelCatalogCache ?? caches.get(host) }
function setCache(host: ZoteroLike, cache: Cache) {
  caches.set(host, cache)
  try { host.__jadenseModelCatalogCache = cache } catch { /* 测试用冻结宿主对象回退到模块级 WeakMap。 */ }
}

/** UI 已校验连接代次后可发布同一目录，预算无需重复请求。 */
export function rememberModelCatalog(host: ZoteroLike, catalog: JadenseChatModelCatalog) {
  const runtime = (host as CatalogHost).__jadenseModelCatalogRuntime
  if (runtime) runtime.remember(JSON.stringify(catalog))
  else rememberModelCatalogOwned(host, catalog)
}

function rememberModelCatalogOwned(host: ZoteroLike, catalog: JadenseChatModelCatalog) {
  rememberAiModelCapabilities(host, catalog)
  setCache(host, { identity: identity(host), catalog, fetchedAt: Date.now() })
}

export function cachedModelCatalog(host: ZoteroLike) {
  const cache = getCache(host)
  return cache?.identity === identity(host) ? cache.catalog : undefined
}

/** 当前连接在 60 秒冷却窗口内已有可用模型目录快照，可供跨 bundle 视图直接复用。 */
export function hasFreshModelCatalog(host: ZoteroLike) {
  const cache = getCache(host)
  return Boolean(
    cache
    && cache.identity === identity(host)
    && cache.catalog
    && cache.fetchedAt
    && Date.now() - cache.fetchedAt < MODEL_CATALOG_SUCCESS_TTL_MS,
  )
}

/** 失败只影响元数据显示，绝不把目录健康作为发送条件。 */
export async function refreshModelCatalog(host: ZoteroLike, feature: AiFeature, fetchImpl?: typeof fetch) {
  const runtime = (host as CatalogHost).__jadenseModelCatalogRuntime
  if (runtime) return runtime.refresh(feature, fetchImpl)
  return refreshModelCatalogOwned(host, feature, fetchImpl)
}

async function refreshModelCatalogOwned(host: ZoteroLike, feature: AiFeature, fetchImpl?: typeof fetch) {
  const modelState = featureModelState(host, feature)
  if (modelState.route !== 'jadense') return
  const connection = readConnection(host)
  if (!connection.token) return
  const key = identity(host)
  let cache = getCache(host)
  if (cache?.identity !== key) { cache = { identity: key }; setCache(host, cache) }
  if (cache.pending) return cache.pending
  if (cache.fetchedAt && Date.now() - cache.fetchedAt < MODEL_CATALOG_SUCCESS_TTL_MS) return
  if (cache.failedAt && Date.now() - cache.failedAt < MODEL_CATALOG_FAILURE_COOLDOWN_MS) return
  const current = cache
  current.pending = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), MODEL_CATALOG_TIMEOUT_MS)
    try {
      const win = host.getMainWindow?.()
      const catalog = await new JadenseApiClient({ ...connection, fetchImpl: fetchImpl ?? win?.fetch?.bind(win) }).getChatModels(controller.signal)
      if (identity(host) === key) {
        current.catalog = catalog
        current.fetchedAt = Date.now()
        current.failedAt = undefined
        rememberAiModelCapabilities(host, catalog)
      }
    } catch {
      /* 可选元数据不可用时沿用同连接快照或调用方本地回退，失败后使用较短冷却。 */
      if (identity(host) === key) current.failedAt = Date.now()
    }
    finally { clearTimeout(timer); current.pending = undefined }
  })()
  return current.pending
}

function createModelCatalogRuntime(host: ZoteroLike) {
  return {
    remember: (catalog: string) => rememberModelCatalogOwned(host, JSON.parse(catalog) as JadenseChatModelCatalog),
    refresh: (feature: AiFeature, fetchImpl?: typeof fetch) => refreshModelCatalogOwned(host, feature, fetchImpl),
  }
}

export function startModelCatalogRuntime(host: ZoteroLike) {
  // 热更新后旧窗口曾发布的目录可能来自已销毁的沙箱。
  delete host.__jadenseModelCatalogCache
  delete host.__jadenseAiModelCatalogs
  ;(host as CatalogHost).__jadenseModelCatalogRuntime = createModelCatalogRuntime(host)
}

export async function stopModelCatalogRuntime(host: ZoteroLike) {
  const pending = host.__jadenseModelCatalogCache?.pending
  await pending?.catch(() => {})
  delete (host as CatalogHost).__jadenseModelCatalogRuntime
  delete host.__jadenseModelCatalogCache
  delete host.__jadenseAiModelCatalogs
  caches.delete(host)
}

export function featureModelMetadata(host: ZoteroLike, feature: AiFeature) {
  return selectionModelMetadata(host, featureModelState(host, feature).selection)
}

/** 按实际选择读取能力，订阅、BYOK 与平台使用同一接缝；不回退到另一模型。 */
export function selectionModelMetadata(host: ZoteroLike, selection: FeatureModelSelection) {
  if (selection.route === 'byok') return readByokSettings(host).models.find(model => model.id === selection.modelId)
  if (selection.route === 'subscription') return readSubscriptionProviderState(host, selection.provider).models.find(model => model.id === selection.modelId)
  const catalog = cachedModelCatalog(host)
  const selected = selection.selection?.kind === 'default' || !selection.selection ? catalog?.defaultSelection : selection.selection
  const modelId = selected?.kind === "model" ? selected.modelId : catalog?.defaultSelection?.kind === "model" ? catalog.defaultSelection.modelId : undefined
  return catalog?.options.find(option => option.kind === "model" && option.modelId === modelId)
}
