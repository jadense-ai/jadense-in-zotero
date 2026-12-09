import { refKey, type ItemRef } from '@/item-management/model'
import type { ZoteroLike } from '../runtime'
import { exportPathKey, ItemExportError, ItemExportFiles, type ExportErrorCode } from './exports-files'
import { ItemStyleLibrary } from './exports-styles'
import { ItemExportTranslators, type ConverterReview } from './exports-translators'
import { ItemManagementHost } from './host'
import { collectCollectionItems, resolveCollectionScope, type CollectionScopeRef } from './scope'
import { localRecords } from '../local-records'
import { utf8Bytes } from '../sync-limits'

export type ExportScope = { kind: 'items'; refs: readonly ItemRef[] } |
  { kind: 'collections'; refs: readonly CollectionScopeRef[]; includeChildren: boolean; snapshot?: readonly ItemRef[] }
export type ExportSchedule = { kind: 'changes' } | { kind: 'daily'; time: string }
export type ExportJob = {
  id: string
  scope: ExportScope
  translatorID: string
  translatorLabel: string
  translatorSignature: string
  outputPath: string
  expectedOutput: string | null
  schedule: ExportSchedule
  enabled: boolean
  pending: boolean
  error?: ExportErrorCode
  lastRun?: number
  itemCount?: number
}
type ExportHost = ZoteroLike & {
  Notifier?: { registerObserver(observer: { notify(event: string, type: string, ids: readonly unknown[]): void }, types: string[], id: string): string; unregisterObserver(id: string): void }
}
type InstanceOptions = {
  files?: ItemExportFiles
  readItems?: Pick<ItemManagementHost, 'read'>
  readCollection?: typeof resolveCollectionScope
  collectCollections?: typeof collectCollectionItems
  now?: () => number
}

export const ITEM_EXPORT_JOBS_PREF = 'extensions.jadenseInZotero.itemExportJobs'
export const EXPORT_LIMITS = { jobs: 100, scopeRefs: 50_000, jobBytes: 4 * 1024 ** 2, fallbackBytes: 768_000 } as const
const namespace = 'item-exports'
const changeDelay = 1200
const movementEvents = new Set(['add', 'modify', 'remove', 'delete', 'trash', 'move'])
const errors = new Set<unknown>(['platform', 'scope', 'empty', 'dirty', 'translator', 'translator-changed', 'output-changed',
  'output-in-use', 'output-invalid', 'write', 'storage', 'limit', 'interrupted', 'install-invalid', 'install-replaced'])
const digestPattern = /^[\da-f]{64}$/
const localTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const idNumber = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0

const validSchedule = (value: ExportSchedule) => value?.kind === 'changes' ||
  (value?.kind === 'daily' && typeof value.time === 'string' && localTime.test(value.time))

function copyScope(scope: ExportScope, scheduled = false): ExportScope {
  if (!scope || !scope.refs?.length || !Array.isArray(scope.refs)) throw new ItemExportError('empty')
  if (scope.refs.length > EXPORT_LIMITS.scopeRefs || (scope.kind === 'collections' && (scope.snapshot?.length ?? 0) > EXPORT_LIMITS.scopeRefs && !scheduled)) throw new ItemExportError('limit')
  if (scope.kind === 'items') {
    const unique = new Map<string, ItemRef>()
    for (const ref of scope.refs) {
      if (!ref || !idNumber(ref.libraryID) || typeof ref.itemKey !== 'string' || !ref.itemKey) throw new ItemExportError('scope')
      const { libraryID, itemKey, itemID } = ref
      unique.set(refKey(ref), { libraryID, itemKey, ...(idNumber(itemID) ? { itemID } : {}) })
    }
    return { kind: 'items', refs: [...unique.values()] }
  }
  if (scope.kind !== 'collections' || typeof scope.includeChildren !== 'boolean') throw new ItemExportError('scope')
  const unique = new Map<string, CollectionScopeRef>()
  for (const ref of scope.refs) {
    if (!ref || !idNumber(ref.libraryID) || typeof ref.collectionKey !== 'string' || !ref.collectionKey || typeof ref.name !== 'string') {
      throw new ItemExportError('scope')
    }
    const { libraryID, collectionKey, collectionID, name } = ref
    unique.set(`${libraryID}:${collectionKey}`, { libraryID, collectionKey, name, ...(idNumber(collectionID) ? { collectionID } : {}) })
  }
  const snapshot = !scheduled && scope.snapshot ? scope.snapshot.map(ref => ({ ...ref })) : undefined
  return { kind: 'collections', refs: [...unique.values()], includeChildren: scope.includeChildren, ...(snapshot ? { snapshot } : {}) }
}

function recoverJob(candidate: ExportJob, files: ItemExportFiles): ExportJob {
  if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
      typeof candidate.translatorID !== 'string' || !candidate.translatorID ||
      typeof candidate.translatorLabel !== 'string' || typeof candidate.translatorSignature !== 'string' ||
      !digestPattern.test(candidate.translatorSignature) ||
      typeof candidate.outputPath !== 'string' ||
      (candidate.expectedOutput !== null && (typeof candidate.expectedOutput !== 'string' || !digestPattern.test(candidate.expectedOutput))) ||
      !validSchedule(candidate.schedule) || typeof candidate.enabled !== 'boolean' || typeof candidate.pending !== 'boolean' ||
      (candidate.error !== undefined && !errors.has(candidate.error)) ||
      (candidate.lastRun !== undefined && (!Number.isFinite(candidate.lastRun) || candidate.lastRun < 0)) ||
      (candidate.itemCount !== undefined && (!Number.isSafeInteger(candidate.itemCount) || candidate.itemCount < 0))) {
    throw new ItemExportError('storage')
  }
  const { id, translatorID, translatorLabel, translatorSignature, expectedOutput, schedule, enabled, pending, error, lastRun, itemCount } = candidate
  return {
    id, translatorID, translatorLabel, translatorSignature, expectedOutput, schedule: { ...schedule },
    outputPath: files.path(candidate.outputPath), scope: copyScope(candidate.scope, true),
    enabled: enabled && !pending, pending: false, error: pending ? 'interrupted' : error, lastRun, itemCount,
  }
}

function nextDaily(now: number, time: string, lastRun?: number) {
  const [hours, minutes] = time.split(':').map(Number)
  const today = new Date(now)
  today.setHours(hours, minutes, 0, 0)
  if (lastRun === undefined || lastRun < today.getTime()) return today.getTime()
  today.setDate(today.getDate() + 1)
  return today.getTime()
}

export class ItemExportService {
  readonly ready: Promise<void>
  recoveryIssues = 0
  private readonly host: ExportHost
  private readonly files: ItemExportFiles
  private readonly translators: ItemExportTranslators
  private readonly readItems: Pick<ItemManagementHost, 'read'>
  private readonly readCollection: typeof resolveCollectionScope
  private readonly collectCollections: typeof collectCollectionItems
  readonly styles: ItemStyleLibrary
  private readonly now: () => number
  private readonly records = new Map<string, ExportJob>()
  private readonly listeners = new Set<() => void>()
  private readonly running = new Map<string, Promise<void>>()
  private readonly changesDue = new Map<string, number>()
  private observer?: string
  private timer?: ReturnType<typeof setTimeout>
  private queue: Promise<unknown> = Promise.resolve()
  private stopped = false
  private corrupt = false
  private restored = false
  private readonly cancelled = new Set<string>()
  private recordWrites: Promise<void> = Promise.resolve()

  constructor(zotero: ZoteroLike, options: InstanceOptions = {}) {
    this.host = zotero
    this.files = options.files ?? new ItemExportFiles()
    this.translators = new ItemExportTranslators(zotero, this.files)
    this.styles = new ItemStyleLibrary(zotero, this.files, undefined, path => this.checkOutput(path))
    this.readItems = options.readItems ?? new ItemManagementHost(zotero)
    this.readCollection = options.readCollection ?? resolveCollectionScope
    this.collectCollections = options.collectCollections ?? collectCollectionItems
    this.now = options.now ?? Date.now
    this.ready = this.restore().then(() => {
      this.restored = true
      for (const job of this.records.values()) {
        if (job.enabled && job.schedule.kind === 'changes') this.changesDue.set(job.id, this.now() + changeDelay)
      }
      this.publish()
      this.arm()
    })
  }

  get canSchedule() { return this.restored && !this.stopped && !this.corrupt && this.files.available && (localRecords(this.host)?.status === 'ready' || !localRecords(this.host) && !!this.host.Prefs?.set) }

  listTranslators() { return this.translators.list() }

  jobs(): ExportJob[] {
    return [...this.records.values()].map(job => ({ ...job, scope: copyScope(job.scope, true), schedule: { ...job.schedule } }))
  }

  isRunning(id: string) { return this.running.has(id) }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish() {
    for (const listener of this.listeners) {
      try { listener() } catch { /* A closed consumer cannot interrupt a file commit. */ }
    }
  }

  private enqueue<T>(work: () => Promise<T>) {
    const next = this.queue.then(() => {
      if (this.stopped) throw new ItemExportError('interrupted')
      return work()
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  async exportOnce(win: Window, scope: ExportScope | readonly ItemRef[], translatorID: string): Promise<boolean> {
    const frozen = copyScope(Array.isArray(scope) ? { kind: 'items', refs: scope } : scope as ExportScope)
    const format = await this.format(translatorID)
    const target = await this.files.chooseDestination(win, format)
    if (!target) return false
    await this.enqueue(async () => {
      this.checkOutput(target.path)
      const items = await this.resolve(frozen, false)
      const result = await this.translators.render(format.id, items)
      await this.files.replace(target.path, result, target.digest, () => !this.stopped && !win.closed)
    })
    return true
  }

  async register(win: Window, scope: ExportScope, translatorID: string, schedule: ExportSchedule = { kind: 'changes' }): Promise<ExportJob | undefined> {
    await this.ready
    if (!this.canSchedule) throw new ItemExportError('storage')
    const frozen = copyScope(scope, true)
    if (!validSchedule(schedule)) throw new ItemExportError('scope')
    const frequency = { ...schedule }
    const format = await this.format(translatorID)
    const target = await this.files.chooseDestination(win, format)
    if (!target) return
    const job = await this.enqueue(async () => {
      if (win.closed) throw new ItemExportError('interrupted')
      this.checkOutput(target.path)
      const job: ExportJob = {
        id: this.files.randomID(), scope: frozen, translatorID: format.id, translatorLabel: format.label,
        translatorSignature: await this.translators.signature(format.id),
        outputPath: target.path, expectedOutput: target.digest, schedule: frequency, enabled: true, pending: false,
      }
      if (this.records.size >= EXPORT_LIMITS.jobs) throw new ItemExportError('limit')
      await this.replaceRecord(job)
      return job
    })
    await this.runJob(job.id)
    return this.jobs().find(current => current.id === job.id)
  }

  async resumeJob(win: Window, id: string) {
    await this.ready
    const job = this.records.get(id)
    if (!job || job.enabled || this.running.has(id) || !this.canSchedule) return
    const format = await this.format(job.translatorID)
    const target = await this.files.chooseDestination(win, format)
    if (!target) return
    await this.enqueue(async () => {
      if (this.records.get(id) !== job || win.closed) throw new ItemExportError('interrupted')
      this.checkOutput(target.path, id)
      this.cancelled.delete(id)
      await this.replaceRecord({ ...job, outputPath: target.path, expectedOutput: target.digest, translatorLabel: format.label,
        translatorSignature: await this.translators.signature(format.id), enabled: true, pending: false, error: undefined })
    })
    await this.runJob(id)
  }

  async pauseJob(id: string) {
    this.cancelled.add(id)
    await this.ready
    const job = this.records.get(id)
    if (!job?.enabled) return
    this.changesDue.delete(id)
    await this.replaceRecord({ ...job, enabled: false, pending: false, error: job.pending ? 'interrupted' : job.error })
  }

  async removeJob(id: string) {
    this.cancelled.add(id)
    await this.ready
    if (!this.records.has(id)) return
    this.changesDue.delete(id)
    await this.persistRecord(id)
  }

  runJob(id: string): Promise<void> {
    if (!this.restored) return this.ready.then(() => this.runJob(id))
    const existing = this.running.get(id)
    if (existing) return existing
    const job = this.records.get(id)
    if (!job || !this.canSchedule) return Promise.resolve()
    this.cancelled.delete(id)
    this.changesDue.delete(id)
    const run = this.enqueue(() => this.exportJob(job)).finally(() => {
      this.running.delete(id)
      this.publish()
      this.arm()
    })
    this.running.set(id, run)
    this.publish()
    return run
  }

  reviewConverter(win: Window) { return this.translators.review(win) }
  installConverter(win: Window, review: ConverterReview) {
    return this.enqueue(() => this.translators.install(review, () => !this.stopped && !win.closed))
  }

  async exportConverter(win: Window, id: string) {
    const selection = await this.translators.chooseSourceExport(win, id)
    if (!selection) return false
    await this.enqueue(async () => {
      this.checkOutput(selection.target.path)
      await this.translators.saveSource(selection, () => !this.stopped && !win.closed)
    })
    return true
  }

  async stop() {
    this.stopped = true
    this.listeners.clear()
    this.arm()
    await this.styles.stop()
    await this.ready
    await this.queue
    await this.recordWrites
  }

  private async format(id: string) {
    const format = (await this.listTranslators()).find(row => row.id === id)
    if (!format) throw new ItemExportError('translator')
    return format
  }

  private checkOutput(path: string, id?: string) {
    if ([...this.records.values()].some(job => job.id !== id && exportPathKey(job.outputPath) === exportPathKey(path))) {
      throw new ItemExportError('output-in-use')
    }
  }

  private async resolve(scope: ExportScope, scheduled: boolean) {
    let refs: readonly ItemRef[]
    const declaredCollection = scope.kind === 'collections' && (scheduled || !scope.snapshot)
    if (scope.kind === 'items') refs = scope.refs
    else if (!declaredCollection && scope.snapshot) refs = scope.snapshot
    else {
      const found = await Promise.all(scope.refs.map(ref => this.readCollection(this.host, ref)))
      if (!found.every((ref): ref is CollectionScopeRef => ref !== undefined)) throw new ItemExportError('scope')
      refs = await this.collectCollections(this.host, found, { includeChildren: scope.includeChildren })
    }
    const unique = new Map<string, ItemRef>()
    for (const ref of refs) unique.set(refKey(ref), ref)
    const items: unknown[] = []
    for (const ref of unique.values()) {
      const current = await this.readItems.read(ref)
      if (!current) {
        if (!scheduled || declaredCollection) throw new ItemExportError('scope')
        continue
      }
      if (current.item.hasChanged?.()) throw new ItemExportError('dirty')
      items.push(current.item)
    }
    if (!items.length && !declaredCollection) throw new ItemExportError('empty')
    return items
  }

  private async exportJob(initial: ExportJob) {
    if (this.records.get(initial.id) !== initial) return
    let current = initial
    try {
      const items = await this.resolve(initial.scope, true)
      const text = await this.translators.render(initial.translatorID, items, initial.translatorSignature)
      if (this.stopped || this.cancelled.has(initial.id) || this.records.get(initial.id) !== current) return
      current = { ...initial, pending: true, error: undefined }
      await this.replaceRecord(current)
      const digest = await this.files.replace(current.outputPath, text, current.expectedOutput,
        () => !this.stopped && !this.cancelled.has(initial.id) && this.records.get(initial.id) === current)
      if (this.records.get(initial.id) === current) {
        await this.replaceRecord({ ...current, pending: false, expectedOutput: digest, lastRun: this.now(), itemCount: items.length })
      }
    } catch (error) {
      if (this.records.get(initial.id) === current) {
        await this.replaceRecord({ ...initial, pending: false, enabled: false, error: error instanceof ItemExportError ? error.code : 'write' })
      }
    }
  }

  private recover(payload: unknown) {
    const value = payload as { version?: number; jobs?: ExportJob[] }
    if (value?.version !== 1 || !Array.isArray(value.jobs)) throw new ItemExportError('storage')
    const outputs = new Set<string>(), records = new Map<string, ExportJob>()
    for (const candidate of value.jobs) {
      try {
        const job = recoverJob(candidate, this.files), path = exportPathKey(job.outputPath)
        if (records.has(job.id) || outputs.has(path) || records.size >= EXPORT_LIMITS.jobs || utf8Bytes(JSON.stringify(job)) > EXPORT_LIMITS.jobBytes) throw new ItemExportError('limit')
        records.set(job.id, job)
        outputs.add(path)
      } catch { this.recoveryIssues++ }
    }
    return records
  }

  private async restore() {
    try {
      const store = localRecords(this.host)
      if (store) {
        await store.migrate(namespace, ITEM_EXPORT_JOBS_PREF, value => ({ entries: [...this.recover(value)], rejected: this.recoveryIssues }))
        this.recoveryIssues = Math.max(this.recoveryIssues, store.issues.filter(issue => issue.namespace === namespace).reduce((sum, issue) => sum + issue.count, 0))
        const recovered = this.recover({ version: 1, jobs: store.entries(namespace).map(([, job]) => job) })
        for (const [id, job] of recovered) this.records.set(id, job)
        return
      }
      const raw = this.host.Prefs?.get(ITEM_EXPORT_JOBS_PREF, true)
      if (raw === undefined || raw === '' || raw === null) return
      if (typeof raw !== 'string') throw new ItemExportError('storage')
      for (const [id, job] of this.recover(JSON.parse(raw))) this.records.set(id, job)
    } catch {
      this.corrupt = true
      this.records.clear()
    }
  }

  private replaceRecord(job: ExportJob) { return this.persistRecord(job.id, job) }

  private persistRecord(id: string, job?: ExportJob) {
    const next = this.recordWrites.then(async () => {
      if (!this.canSchedule) throw new ItemExportError('storage')
      const store = localRecords(this.host)
      if (job && utf8Bytes(JSON.stringify(job)) > EXPORT_LIMITS.jobBytes) throw new ItemExportError('limit')
      try {
        if (store) {
          if (job) await store.set(namespace, id, job)
          else await store.remove(namespace, id)
        } else {
          const records = new Map(this.records)
          if (job) records.set(id, job)
          else records.delete(id)
          const value = JSON.stringify({ version: 1, jobs: [...records.values()] })
          if (utf8Bytes(value) > EXPORT_LIMITS.fallbackBytes) throw new ItemExportError('limit')
          this.host.Prefs!.set(ITEM_EXPORT_JOBS_PREF, value, true)
        }
      } catch (error) {
        throw error instanceof ItemExportError ? error : new ItemExportError('storage')
      }
      if (job) this.records.set(id, job)
      else { this.records.delete(id); this.cancelled.delete(id) }
      this.publish()
      this.arm()
    })
    this.recordWrites = next.catch(() => {})
    return next
  }

  private arm() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    const eligible = this.canSchedule ? [...this.records.values()].filter(job => job.enabled) : []
    const wantsEvents = eligible.some(job => job.schedule.kind === 'changes')
    if (!wantsEvents && this.observer !== undefined) {
      try { this.host.Notifier?.unregisterObserver(this.observer) } catch { /* Host could be shutting down. */ }
      this.observer = undefined
    }
    if (wantsEvents && this.observer === undefined) {
      try {
        this.observer = this.host.Notifier?.registerObserver({ notify: (event, type, ids) => this.changed(event, type, ids) },
          ['item', 'collection', 'collection-item'], 'jadense-item-export')
      } catch { /* Manual runs remain usable if the host notifier is unavailable. */ }
    }
    const due = eligible.filter(job => !this.running.has(job.id)).map(job => [job.id,
      job.schedule.kind === 'daily' ? nextDaily(this.now(), job.schedule.time, job.lastRun) : this.changesDue.get(job.id) ?? Infinity] as const)
    const next = Math.min(...due.map(([, time]) => time))
    if (!Number.isFinite(next)) return
    this.timer = setTimeout(() => {
      for (const [id, time] of due) {
        if (time <= this.now()) void this.runJob(id).catch(() => undefined)
      }
      this.arm()
    }, Math.max(0, next - this.now()))
  }

  private changed(event: string, type: string, ids: readonly unknown[]) {
    if (!movementEvents.has(event) || this.stopped) return
    for (const job of this.records.values()) {
      if (!job.enabled || job.schedule.kind !== 'changes') continue
      if (job.scope.kind === 'items') {
        if (type !== 'item') continue
        const allIDs = job.scope.refs.every(ref => ref.itemID !== undefined)
        if (allIDs && !job.scope.refs.some(ref => ids.some(id => Number(id) === ref.itemID))) continue
      }
      this.changesDue.set(job.id, this.now() + changeDelay)
    }
    this.arm()
  }
}

type SharedHost = ZoteroLike & { __jadenseItemExports?: ItemExportService }
export function startItemExports(zotero: ZoteroLike): ItemExportService {
  const host = zotero as SharedHost
  if (!host.__jadenseItemExports) {
    // Bootstrap and standalone windows use distinct bundles but share one exporter and destination queue.
    host.__jadenseItemExports = new ItemExportService(zotero)
  }
  return host.__jadenseItemExports
}

export const itemExports = startItemExports

export async function stopItemExports(zotero: ZoteroLike) {
  const host = zotero as SharedHost
  const service = host.__jadenseItemExports
  try { await service?.stop() }
  finally { if (host.__jadenseItemExports === service) delete host.__jadenseItemExports }
}
