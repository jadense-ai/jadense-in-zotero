import { normalizeDoi } from '@/chat/reference-list'
import { addEdge, addWork, type LineageGraph, type Work } from '@/lineage/model'
import { DocumentStore } from './document-store'
import type { ZoteroLike } from './runtime'

type HostItem = { id: number; key?: string; libraryID?: number; deleted?: boolean; parentID?: number; parentItemID?: number; isRegularItem?(): boolean; getAttachments?(): number[]; getField?(field: string): unknown; getCreators?(): { firstName?: string; lastName?: string; name?: string }[] }
type Collection = { getChildItems?(asIDs?: boolean): unknown[] }
export const LINEAGE_MAX_SEEDS = 100
export function lineageItemID(value: unknown) {
  const item = value as HostItem | undefined
  if (!item || item.deleted) return undefined
  return item.isRegularItem?.() ? item.id : item.parentID || item.parentItemID || undefined
}
export function selectedLineageIDs(host: ZoteroLike, items = host.getActiveZoteroPane?.()?.getSelectedItems?.() ?? []) {
  return items.map(lineageItemID).filter((id): id is number => Boolean(id))
}
export function selectedLineageCollectionIDs(host: ZoteroLike, collections = host.getActiveZoteroPane?.()?.getSelectedCollections?.()) {
  const selected = collections as Collection[] | undefined
  return (selected ?? []).flatMap(row => row.getChildItems?.(true) ?? []).map(value => typeof value === 'number' ? value : lineageItemID(value)).filter((id): id is number => Boolean(id))
}
function asWork(item: HostItem): Work | undefined {
  const title = String(item.getField?.('title') || '').trim()
  if (!title || item.deleted || !item.isRegularItem?.()) return undefined
  const doi = normalizeDoi(String(item.getField?.('DOI') || '')) || undefined
  const year = Number(String(item.getField?.('date') || '').match(/\b\d{4}\b/u)?.[0]) || undefined
  return { id: 'zotero:' + item.id, title, doi, year, itemID: item.id, url: String(item.getField?.('url') || '') || undefined,
    authors: (item.getCreators?.() ?? []).map(c => c.name || [c.firstName, c.lastName].filter(Boolean).join(' ')).filter(Boolean) }
}
export async function localLineage(host: ZoteroLike, ids: number[], signal: AbortSignal, store = new DocumentStore()): Promise<LineageGraph> {
  const graph: LineageGraph = { nodes: [], edges: [] }
  const inputs = await Promise.all([...new Set(ids)].slice(0, LINEAGE_MAX_SEEDS).map(async id => await host.Items?.get?.(id) as HostItem | undefined))
  const items = await Promise.all(inputs.map(async item => item?.isRegularItem?.() ? item : await host.Items?.get?.(lineageItemID(item) ?? 0) as HostItem | undefined))
  const seedKeys = new Map<number, string>()
  for (const item of items) {
    const work = item && asWork(item)
    if (work) seedKeys.set(item!.id, addWork(graph, { ...work, seed: true })!)
  }
  signal.throwIfAborted()
  const libraries = new Set(items.flatMap(item => item?.libraryID ? [item.libraryID] : []))
  const byDoi = new Map<string, HostItem>(), byTitle = new Map<string, HostItem | null>()
  const titleKey = (title: string, year: number) => title.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase() + ':' + year
  for (const library of libraries) {
    const entries = await host.Items?.getAll?.(library, true, false) as HostItem[] | undefined
    for (const item of entries ?? []) {
      const work = asWork(item)
      if (!work) continue
      if (work.doi && !byDoi.has(work.doi)) byDoi.set(work.doi, item)
      if (work.year) {
        const key = titleKey(work.title, work.year)
        byTitle.set(key, byTitle.has(key) ? null : item)
      }
    }
    signal.throwIfAborted()
  }
  const tasks = (await store.list()).filter(task => task.kind === 'references' && (task.status === 'complete' || task.status === 'partial'))
  const latest = new Map<number, string>()
  for (const task of tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) latest.set(Number(task.source.itemID), task.id)
  for (const item of items) if (item && seedKeys.has(item.id)) {
    for (const attachmentID of item.getAttachments?.() ?? []) {
      signal.throwIfAborted()
      const task = latest.get(attachmentID)
      if (!task) continue
      for (const reference of await store.references(task)) {
        const metadata = reference.verified ?? reference.fields
        if (!metadata.title?.trim()) continue
        const doi = metadata.doi ? normalizeDoi(metadata.doi) || undefined : undefined
        const imported = reference.imported?.itemID
        const year = Number(metadata.year) || undefined
        const local = (imported ? await host.Items?.get?.(imported) as HostItem | undefined : undefined)
          ?? (doi ? byDoi.get(doi) : (year ? byTitle.get(titleKey(metadata.title, year)) : undefined))
        const record = local && asWork(local)
        const id = addWork(graph, record || { id: doi ? 'doi:' + doi : 'reference:' + task + '/' + reference.id, title: metadata.title, authors: metadata.authors ?? [], doi, year: Number(metadata.year) || undefined })
        addEdge(graph, seedKeys.get(item.id), id)
      }
    }
  }
  return graph
}
