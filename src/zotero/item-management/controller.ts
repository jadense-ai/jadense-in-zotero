import { refKey, type ChangePlan, type ItemRef, type ItemSnapshot, type LookupResult } from '@/item-management/model'
import { buildChangePlan } from '@/item-management/plan'
import { describeLookup, ItemMetadataProvider, type LookupOptions as ProviderLookupOptions } from '@/item-management/providers'
import type { RuleSettings } from '@/item-management/rule-settings'
import { searchNativeDOI, type DOITranslationHost } from '../doi-search'
import type { ZoteroManagerWindow } from '../manager-window'
import type { ZoteroLike, ZoteroMenuContext } from '../runtime'
import { captureItemScope, ItemManagementHost } from './host'
import type { BatchReceipt } from './receipts'
import { ItemManagementWriter, type ItemWrite, type WriteOptions } from './writer'
import { captureCollectionScope, collectCollectionItems, type CollectionScopeRef } from './scope'
import { findLibraryDuplicates, openNativeDuplicates, type DuplicateCandidate } from './duplicates'
import { readItemRules } from './settings'
import { startItemImportHints } from './import-hints'
import { CitationKeyAccess, type CitationKeyStatus } from './citation-keys'
import type { CitationKeyProposal } from '@/item-management/citation-keys'
import { attachmentManagement, type AttachmentManagement } from './attachments'
import { recordTelemetryError, recordTelemetryFeature } from '../telemetry-runtime'

export type LookupOptions = ProviderLookupOptions & { itemKey?: string }
type ItemManagementPhase = 'scanning' | 'ready' | 'looking-up' | 'applying' | 'undoing' | 'checking-duplicates'
type ItemManagementError = 'storage' | 'scan' | 'lookup' | 'apply' | 'undo' | 'stale' | 'open-item' | 'duplicates'
type CollectionSelection = { refs: CollectionScopeRef[]; includeChildren: boolean }

export type ItemManagementState = {
  phase: ItemManagementPhase
  plan: ChangePlan
  scopeCount: number
  libraries: { id: number; name: string }[]
  batches: BatchReceipt[]
  lastReceipt?: BatchReceipt
  progress?: { done: number; total: number }
  error?: ItemManagementError
  storageAvailable: boolean
  collections?: CollectionSelection
  duplicates?: ReadonlyMap<string, DuplicateCandidate[]>
  citationKeys?: { version: number; status: CitationKeyStatus; proposals: CitationKeyProposal[] }
}

type ItemTask = { aborter: AbortController; promise: Promise<void> }
type Services = {
  host: Pick<ItemManagementHost, 'snapshot' | 'libraryName' | 'openItem'>
  writer: Pick<ItemManagementWriter, 'ready' | 'storageAvailable' | 'list' | 'apply' | 'undo' | 'acknowledge'>
  provider: Pick<ItemMetadataProvider, 'lookup'>
  receiptsChanged: () => void
  readRules?: () => RuleSettings
  readCollections?: (collections: CollectionSelection, signal: AbortSignal) => Promise<ItemRef[]>
  findDuplicates?: (items: ItemSnapshot[], signal: AbortSignal) => Promise<Map<string, DuplicateCandidate[]>>
  citationKeys?: Pick<CitationKeyAccess, 'preview'>
  applyCitationKeys?: (proposals: readonly CitationKeyProposal[], options: WriteOptions) => Promise<BatchReceipt>
  attachments?: AttachmentManagement
  zotero?: ZoteroLike
}

/** 每个窗口保留冻结的选区和自己的计划，宿主 I/O 由进程内共享服务协调。 */
export class ItemManagementController {
  private state: ItemManagementState = {
    phase: 'ready', plan: { version: 0, items: [] }, scopeCount: 0, libraries: [], batches: [], storageAvailable: false,
  }
  private snapshots: ItemSnapshot[] = []
  private lookups = new Map<string, LookupResult>()
  private chosen = new Map<string, string>()
  private listeners = new Set<() => void>()
  private task?: ItemTask
  private disposed = false
  private rules: RuleSettings = {}
  private expandCollections = false

  constructor(
    private services: Services,
    private window: ZoteroManagerWindow,
    private refs: ItemRef[],
    private onDispose: () => void,
    collections?: CollectionScopeRef[],
    readonly standalonePDFs: readonly ItemRef[] = [],
  ) {
    this.refs = refs.map(ref => ({ ...ref }))
    if (collections) {
      this.state.collections = { refs: collections.map(ref => ({ ...ref })), includeChildren: false }
      this.expandCollections = true
    }
    void services.writer.ready.then(() => this.updateReceipts(), () => this.publish({ error: 'storage' }))
    void this.repreview()
  }

  getState() { return this.state }
  getSourceWindow() { return this.window }
  getMetadataProvider() { return this.services.provider }
  getAttachmentService() { return this.services.attachments }
  getItemRefs() { return this.snapshots.map(({ libraryID, itemKey, itemID }) => ({ libraryID, itemKey, itemID })) }

  exportScope() {
    const collections = this.state.collections
    return collections
      ? { kind: 'collections' as const, refs: collections.refs, includeChildren: collections.includeChildren, snapshot: this.getItemRefs() }
      : { kind: 'items' as const, refs: this.getItemRefs() }
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  updateReceipts() {
    const { writer } = this.services
    this.publish({
      storageAvailable: writer.storageAvailable,
      batches: writer.list(this.state.libraries.map(library => library.id)),
    })
  }

  refresh() {
    if (this.disposed || this.task) return this.task?.promise ?? Promise.resolve()
    if (this.state.collections) {
      this.expandCollections = true
      this.publish({ collections: { ...this.state.collections, refs: captureCollectionScope(this.window) } })
    } else this.refs = captureItemScope(this.window)
    this.publish({ lastReceipt: undefined })
    return this.repreview()
  }

  repreview() {
    return this.run('scanning', 'scan', async signal => {
      this.rules = this.services.readRules?.() ?? {}
      this.lookups.clear()
      this.chosen.clear()
      this.snapshots = []
      this.rebuild()
      this.publish({ duplicates: undefined })
      const collections = this.state.collections
      if (collections && this.expandCollections && this.services.readCollections) {
        this.refs = []
        this.publish({ scopeCount: 0 })
        this.refs = await this.services.readCollections(collections, signal)
        this.expandCollections = false
      }
      const ids = [...new Set((collections?.refs ?? this.refs).map(ref => ref.libraryID))]
      this.publish({
        scopeCount: this.refs.length,
        libraries: ids.map(id => ({ id, name: this.services.host.libraryName(id) })),
        progress: { done: 0, total: this.refs.length },
      })
      this.updateReceipts()
      await this.scan(signal)
    })
  }

  includeChildren(include: boolean) {
    if (this.disposed || this.task || !this.state.collections || this.state.collections.includeChildren === include) return
    this.expandCollections = true
    this.publish({ collections: { ...this.state.collections, includeChildren: include }, lastReceipt: undefined })
    void this.repreview()
  }

  checkDuplicates() {
    return this.run('checking-duplicates', 'duplicates', async signal => {
      const duplicates = await this.services.findDuplicates?.(this.snapshots, signal)
      if (!signal.aborted) this.publish({ duplicates })
    })
  }

  async openDuplicates(libraryID: number) {
    if (this.disposed || !this.state.libraries.some(library => library.id === libraryID)) return
    try { await openNativeDuplicates(this.window, libraryID) }
    catch { this.publish({ error: 'duplicates' }) }
  }

  previewCitationKeys() {
    return this.run('scanning', 'scan', async signal => {
      const result = await this.services.citationKeys?.preview(this.snapshots, signal)
      if (result && !signal.aborted) this.publish({ citationKeys: { ...result, version: this.state.plan.version } })
    })
  }

  applyCitationKeys(version: number, selected: readonly string[]) {
    if (this.disposed || this.task) return this.task?.promise ?? Promise.resolve()
    if (!this.state.storageAvailable) { this.publish({ error: 'storage' }); return Promise.resolve() }
    const { citationKeys, plan } = this.state
    const ids = new Set(selected)
    const proposals = citationKeys?.proposals.filter(proposal => ids.has(refKey(proposal.snapshot))) ?? []
    const apply = this.services.applyCitationKeys
    if (!apply || citationKeys?.version !== version || plan.version !== version || proposals.length !== selected.length || !ids.size) {
      this.publish({ error: 'stale' })
      return Promise.resolve()
    }
    return this.write('applying', 'apply', options => apply(proposals, options))
  }

  describeLookup(options: LookupOptions = {}) {
    return this.lookupRows(options).flatMap(snapshot => {
      const query = describeLookup(snapshot, options)
      const { libraryID, itemKey, itemID } = snapshot
      return query ? [{ ref: { libraryID, itemKey, itemID }, ...query }] : []
    })
  }

  lookup(options: LookupOptions = {}) {
    return this.run('looking-up', 'lookup', async signal => {
      const rows = this.lookupRows(options).filter(snapshot => describeLookup(snapshot, options))
      let next = 0
      let done = 0
      this.publish({ progress: { done, total: rows.length } })
      const lookupNext = async () => {
        while (!signal.aborted && next < rows.length) {
          const snapshot = rows[next++]
          const key = refKey(snapshot)
          try {
            const result = await this.services.provider.lookup(snapshot, signal, options)
            if (signal.aborted) return
            this.lookups.set(key, result)
            this.chosen.delete(key)
          } catch {
            if (signal.aborted) return
            this.publish({ error: 'lookup' })
          }
          this.publish({ progress: { done: ++done, total: rows.length } })
        }
      }
      await Promise.all([lookupNext(), lookupNext()])
      this.rebuild()
    })
  }

  chooseCandidate(itemKey: string, candidateID: string | null) {
    if (this.disposed || this.task) return
    const item = this.state.plan.items.find(row => refKey(row.snapshot) === itemKey)
    if (!item || (candidateID !== null && !item.candidates.some(row => row.candidate.id === candidateID))) return
    if (candidateID === null) this.chosen.delete(itemKey)
    else this.chosen.set(itemKey, candidateID)
    this.rebuild()
  }

  apply(version: number, selectionIDs: readonly string[]) {
    if (this.disposed || this.task) return this.task?.promise ?? Promise.resolve()
    const { plan, storageAvailable } = this.state
    if (!storageAvailable) { this.publish({ error: 'storage' }); return Promise.resolve() }
    const selected = new Set(selectionIDs)
    if (!selected.size) return Promise.resolve()
    const writes: ItemWrite[] = []
    let chosenCount = 0
    for (const item of plan.items) {
      if (!item.snapshot.editable) continue
      const changes = item.changes.filter(change => selected.has(change.id))
      if (!changes.length) continue
      if (new Set(changes.map(change => change.field)).size !== changes.length) break
      chosenCount += changes.length
      writes.push({ snapshot: item.snapshot, changes })
    }
    if (version !== plan.version || chosenCount !== selected.size || chosenCount !== selectionIDs.length) {
      this.publish({ error: 'stale' })
      return Promise.resolve()
    }
    return this.write('applying', 'apply', options => this.services.writer.apply(writes, options))
  }

  undo(batchID: string) {
    if (this.disposed || this.task) return this.task?.promise ?? Promise.resolve()
    if (!this.state.storageAvailable) { this.publish({ error: 'storage' }); return Promise.resolve() }
    if (!this.state.batches.some(batch => batch.id === batchID && batch.results.some(item => item.canUndo))) {
      this.publish({ error: 'stale' })
      return Promise.resolve()
    }
    return this.write('undoing', 'undo', options => this.services.writer.undo(batchID, options))
  }

  async acknowledge(batchID: string, ref: ItemRef) {
    if (this.disposed || this.task) return
    try {
      if (!await this.services.writer.acknowledge(batchID, ref) && !this.services.writer.storageAvailable) this.publish({ error: 'storage' })
    }
    catch { this.publish({ error: 'storage' }) }
    finally { this.services.receiptsChanged() }
  }

  async openItem(ref: ItemRef) {
    if (this.disposed) return
    try { await this.services.host.openItem(ref, this.window) }
    catch { this.publish({ error: 'open-item' }) }
  }

  cancel() { this.task?.aborter.abort() }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.cancel()
    this.listeners.clear()
    this.onDispose()
  }

  private async scan(signal?: AbortSignal) {
    const snapshots: ItemSnapshot[] = []
    const total = this.refs.length
    for (const [index, ref] of this.refs.entries()) {
      if (signal?.aborted || this.disposed) break
      try {
        const snapshot = await this.services.host.snapshot(ref)
        if (snapshot) snapshots.push(snapshot)
      } catch {
        this.publish({ error: 'scan' })
      }
      if (this.state.phase === 'scanning' && (index + 1) % 20 === 0 && index + 1 < total) {
        this.publish({ progress: { done: index + 1, total } })
        await new Promise(resolve => setTimeout(resolve, 0))
      }
    }
    this.snapshots = snapshots
    this.rebuild()
  }

  private lookupRows({ itemKey }: LookupOptions) {
    return itemKey === undefined ? this.snapshots : this.snapshots.filter(row => refKey(row) === itemKey)
  }

  private write(phase: 'applying' | 'undoing', error: 'apply' | 'undo', perform: (options: WriteOptions) => Promise<BatchReceipt>) {
    return this.run(phase, error, async signal => {
      let receipt: BatchReceipt | undefined
      try {
        receipt = await perform({ signal, onProgress: (done, total) => this.publish({ progress: { done, total } }) })
        this.publish({ lastReceipt: receipt })
      } finally {
        this.services.receiptsChanged()
        this.publish({ duplicates: undefined })
        // Keep suggestions for untouched rows. Recheck changed rows before enabling any new write.
        for (const result of receipt?.results ?? []) {
          if (result.status === 'cancelled') continue
          const key = refKey(result.ref)
          this.lookups.delete(key)
          this.chosen.delete(key)
        }
        await this.scan()
      }
    })
  }

  private run(phase: Exclude<ItemManagementPhase, 'ready'>, error: ItemManagementError, work: (signal: AbortSignal) => Promise<void>) {
    if (this.disposed || this.task) return this.task?.promise ?? Promise.resolve()
    const aborter = new AbortController()
    const track = phase !== 'scanning'
    const startedAt = Date.now()
    const mode = phase === 'looking-up' ? 'online' : 'local'
    const promise = Promise.resolve().then(() => work(aborter.signal)).then(() => {
      if (!track) return
      recordTelemetryFeature(this.services.zotero, {
        feature: 'item_management',
        outcome: aborter.signal.aborted ? 'cancelled' : 'success',
        mode,
        elapsedMs: Date.now() - startedAt,
      })
    }).catch((err: unknown) => {
      if (!aborter.signal.aborted) this.publish({ error: this.services.writer.storageAvailable ? error : 'storage' })
      if (!track) return
      const elapsedMs = Date.now() - startedAt
      if (aborter.signal.aborted) {
        recordTelemetryFeature(this.services.zotero, { feature: 'item_management', outcome: 'cancelled', mode, elapsedMs })
      } else {
        recordTelemetryFeature(this.services.zotero, { feature: 'item_management', outcome: 'error', mode, elapsedMs })
        recordTelemetryError(this.services.zotero, { feature: 'item_management', stage: error, error: err, elapsedMs })
      }
    }).finally(() => {
      this.task = undefined
      this.publish({ phase: 'ready', progress: undefined })
    })
    this.task = { aborter, promise }
    this.publish({ phase, error: undefined, progress: undefined })
    return promise
  }

  private rebuild() {
    this.publish({ plan: buildChangePlan(this.state.plan.version + 1, this.snapshots, this.lookups, this.chosen, this.rules), citationKeys: undefined })
  }

  private publish(patch: Partial<ItemManagementState>) {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}

type Runtime = {
  host: ItemManagementHost
  writer: ItemManagementWriter
  provider: ItemMetadataProvider
  sessions: Set<ItemManagementController>
  stopHints: () => void
  citationKeys: CitationKeyAccess
  attachments: AttachmentManagement
}
const runtimes = new WeakMap<ZoteroLike, Runtime>()

export function itemManagementInvocation(zotero: ZoteroLike, event: Event, context: ZoteroMenuContext) {
  const eventNode = (event.currentTarget ?? event.target) as Element | null
  const window = context.window ?? context.menuElem?.ownerDocument.defaultView
    ?? eventNode?.ownerDocument?.defaultView ?? zotero.getMainWindow?.()
  const main = (window ?? undefined) as ZoteroManagerWindow | undefined
  return { main, refs: captureItemScope(main, context.items), collections: captureCollectionScope(main, context) }
}

export function startItemManagement(zotero: ZoteroLike): Runtime {
  const previous = runtimes.get(zotero)
  if (previous) return previous
  const host = new ItemManagementHost(zotero)
  const provider = new ItemMetadataProvider((input, init) => {
    const main = zotero.getMainWindow?.()
    if (!main?.fetch) return Promise.reject(new Error('Metadata transport unavailable'))
    return main.fetch(input, init)
  }, doi => searchNativeDOI(zotero as DOITranslationHost, doi))
  const citationKeys = new CitationKeyAccess(zotero)
  const runtime = { host, provider, writer: new ItemManagementWriter(host, undefined, citationKeys), sessions: new Set<ItemManagementController>(),
    stopHints: startItemImportHints(zotero, host), citationKeys, attachments: attachmentManagement(zotero, provider) }
  runtimes.set(zotero, runtime)
  return runtime
}

export function openItemManagementSession(zotero: ZoteroLike, main: ZoteroManagerWindow, refs: ItemRef[], options?: {
  collections?: CollectionScopeRef[]; standalonePDFs?: readonly ItemRef[]
}) {
  const runtime = startItemManagement(zotero)
  const session = new ItemManagementController({
    ...runtime,
    zotero,
    receiptsChanged: () => { for (const open of runtime.sessions) open.updateReceipts() },
    readRules: () => readItemRules(zotero),
    readCollections: (scope, signal) => collectCollectionItems(zotero, scope.refs, { includeChildren: scope.includeChildren, signal }),
    findDuplicates: (items, signal) => findLibraryDuplicates(zotero, items, signal),
    applyCitationKeys: (proposals, options) => runtime.writer.applyCitationKeys(proposals, options),
  }, main, refs, () => runtime.sessions.delete(session), options?.collections, options?.standalonePDFs)
  runtime.sessions.add(session)
  return session
}

export async function stopItemManagement(zotero: ZoteroLike) {
  const runtime = runtimes.get(zotero)
  if (!runtime) return
  runtime.stopHints()
  for (const session of runtime.sessions) session.dispose()
  await runtime.writer.waitForIdle()
  runtimes.delete(zotero)
}
