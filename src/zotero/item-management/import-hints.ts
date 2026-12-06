import { inspectItem } from '@/item-management/rules'
import type { ItemRef } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import { uiText } from '../ui-preferences'
import { captureItemScope, type ItemManagementHost } from './host'
import { itemImportHintsEnabled, readItemRules } from './settings'

type Notice = {
  changeHeadline(title: string): void
  addDescription(copy: string): void
  show(): void
  startCloseTimer(ms: number): void
  close(): void
}
type AddItemsEvent = Record<string, unknown> & { skipAutoSync?: boolean; fromSync?: boolean }
type Observer = { notify(event: string, type: string, ids: readonly (number | string)[], extra?: AddItemsEvent): void }
type Host = ZoteroLike & {
  Notifier?: { registerObserver(observer: Observer, types: string[], name: string): string; unregisterObserver(id: string): void }
  ProgressWindow?: new (options: { window: Window; closeOnClick: boolean }) => Notice
}

export function startItemImportHints(zotero: ZoteroLike, items: Pick<ItemManagementHost, 'snapshot'>) {
  const host = zotero as Host
  let timer: ReturnType<typeof setTimeout> | undefined
  const queued = new Set<number>()
  let stopped = false
  let notice: Notice | undefined
  const show = (count: number) => {
    const main = host.getMainWindow?.()
    if (!main || main.closed || !host.ProgressWindow) return
    notice?.close()
    notice = new host.ProgressWindow({ window: main, closeOnClick: true })
    notice.changeHeadline(uiText('文献条目检查', 'Literature item checks'))
    notice.addDescription(uiText(
      `${count} 条新文献有字段需要检查。选中文献后，从「工具 → Jadense → 检查文献条目」查看。`,
      `${count} newly added ${count === 1 ? 'item has' : 'items have'} fields to review. Select the items and use Tools → Jadense → Check literature items.`,
    ))
    notice.show()
    notice.startCloseTimer(8000)
  }
  async function scan() {
    timer = undefined
    const ids = [...queued]
    queued.clear()
    if (stopped || !itemImportHintsEnabled(host)) return
    const rules = readItemRules(host)
    let count = 0
    for (const id of ids) {
      if (stopped || !itemImportHintsEnabled(host)) return
      let ref: ItemRef | undefined
      try {
        ref = captureItemScope(null, [await host.Items?.get?.(id)])[0]
        if (!ref) continue
        const snapshot = await items.snapshot(ref)
        if (snapshot && inspectItem(snapshot, rules[snapshot.itemType]).length) count++
      } catch { /* Deleted or unavailable items can disappear between notification and inspection. */ }
    }
    if (count && !stopped && itemImportHintsEnabled(host)) show(count)
  }
  const observer: Observer = {
    notify(event, type, ids, extra) {
      if (event !== 'add' || type !== 'item' || stopped || !itemImportHintsEnabled(host) || extra?.skipAutoSync || extra?.fromSync) return
      for (const raw of ids) {
        const id = Number(raw)
        const flags = extra?.[raw] as AddItemsEvent | undefined
        if (Number.isSafeInteger(id) && id > 0 && !flags?.fromSync && !flags?.skipAutoSync) queued.add(id)
      }
      if (!queued.size) return
      clearTimeout(timer)
      timer = setTimeout(() => { void scan().catch(() => {}) }, 900)
    },
  }
  let id: string | undefined
  try { id = host.Notifier?.registerObserver(observer, ['item'], 'jadense-item-management-import-hints') }
  catch { /* The optional notice must not block item inspection. */ }
  return () => {
    stopped = true
    clearTimeout(timer)
    queued.clear()
    try { if (id !== undefined) host.Notifier?.unregisterObserver(id) } catch { /* Host is shutting down. */ }
    try { notice?.close() } catch { /* Notification window is already gone. */ }
  }
}
