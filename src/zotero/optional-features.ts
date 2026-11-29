/** 工作台和 Zotero 生命周期共用的前沿雷达入口。 */
import { tracking, shutdownTracking } from '../literature-tracking/runtime'
import { mountTracking } from '../literature-tracking/ui'
import type { ZoteroLike } from './runtime'
import type { ManagerNavigationIconId } from './manager-navigation-icons'
export type OptionalPageContext = {
  host: ZoteroLike
  document: Document
  registerPage(id: string, label: string, icon: ManagerNavigationIconId): { section: HTMLElement; button: HTMLButtonElement; open(): void }
}

export function startOptionalFeatures(host: ZoteroLike) { tracking(host).startScheduler() }
export function stopOptionalFeatures(host: ZoteroLike) { shutdownTracking(host) }
export function mountOptionalFeatures(context: OptionalPageContext) { return mountTracking(context) }
