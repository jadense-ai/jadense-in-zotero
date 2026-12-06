/** 设置入口共享的运行时属于插件启动层，窗口只临时订阅。 */
import { startEngineStorageRuntime, stopEngineStorageRuntime } from './engine-storage'
import { startOCRRuntime, stopOCRRuntime } from './local-ocr'
import { startModelCatalogRuntime, stopModelCatalogRuntime } from './model-catalog'
import { startFavoriteFoldersRuntime, stopFavoriteFoldersRuntime, type ZoteroLike } from './runtime'
import { startSubscriptionAuthRuntime, stopSubscriptionAuthRuntime } from './subscription-auth'
import { startSubscriptionUsageRuntime, stopSubscriptionUsageRuntime } from './subscription-usage'

export function startSettingsRuntime(host: ZoteroLike) {
  startEngineStorageRuntime(host)
  startOCRRuntime(host)
  startModelCatalogRuntime(host)
  startFavoriteFoldersRuntime(host)
  startSubscriptionAuthRuntime(host)
  startSubscriptionUsageRuntime(host)
}

export async function stopSettingsRuntime(host: ZoteroLike) {
  const stopped = await Promise.allSettled([
    stopOCRRuntime(host),
    stopModelCatalogRuntime(host),
    stopFavoriteFoldersRuntime(host),
    stopSubscriptionUsageRuntime(host),
    stopSubscriptionAuthRuntime(host),
  ])
  stopEngineStorageRuntime(host)
  const errors = stopped.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
  if (errors.length) throw new AggregateError(errors, 'Settings runtime shutdown failed')
}
