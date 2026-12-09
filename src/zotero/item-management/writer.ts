import { managedFields, refKey, type FieldChange, type ItemRef, type ItemSnapshot } from '@/item-management/model'
import { ItemManagementHost, type NativeSnapshot } from './host'
import { ItemReceiptStore, unresolved, type BatchReceipt, type ItemWriteResult, type ReceiptChange, type WriteReason } from './receipts'
import { CITATION_KEY_RULE, type CitationKeyProposal } from '@/item-management/citation-keys'
import type { CitationKeyAccess } from './citation-keys'
import { assertZoteroField } from '../sync-limits'

export type ItemWrite = { snapshot: ItemSnapshot; changes: readonly FieldChange[] }
export type WriteOptions = { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }
type WriteEntry = { ref: ItemRef; itemType: string; changes: ReceiptChange[]; snapshot?: ItemSnapshot }
type Outcome = Pick<ItemWriteResult, 'status' | 'reason' | 'canUndo' | 'changes'>
const valueOf = (item: ItemSnapshot, field: ReceiptChange['field']) => field === 'citationKey' ? item.citationKey : item.fields[field]

function skipped(reason: WriteReason): Outcome {
  return { status: 'skipped', reason, canUndo: false, changes: [] }
}

function stableRef(snapshot: ItemSnapshot): ItemRef {
  return { libraryID: snapshot.libraryID, itemKey: snapshot.itemKey, itemID: snapshot.itemID }
}

function sameContext(before: ItemSnapshot, current: ItemSnapshot): boolean {
  return before.title === current.title && before.firstAuthor === current.firstAuthor && before.firstAuthorName === current.firstAuthorName && before.year === current.year &&
    before.extra === current.extra && before.fields.DOI === current.fields.DOI &&
    before.fields.publicationTitle === current.fields.publicationTitle &&
    before.fields.proceedingsTitle === current.fields.proceedingsTitle
}

function check(entry: WriteEntry, current?: NativeSnapshot): Outcome | undefined {
  if (!current) return skipped('missing')
  if (!current.snapshot.editable) return skipped('read-only')
  if (entry.itemType !== current.snapshot.itemType) return skipped('type-changed')
  if (current.item.hasChanged()) return skipped('unsaved-edits')
  const changes = entry.changes
  if (!changes.length) return { status: 'unchanged', canUndo: false, changes: [] }
  if (new Set(changes.map(change => change.field)).size !== changes.length ||
      changes.some(change => (change.field !== 'citationKey' && !managedFields.includes(change.field)) || current.fields[change.field] === undefined)) {
    return skipped('unsupported-field')
  }
  if (changes.some(change => valueOf(current.snapshot, change.field) !== change.before)) return skipped('field-changed')
  if (entry.snapshot && !sameContext(entry.snapshot, current.snapshot)) return skipped('context-changed')
  try { for (const change of changes) assertZoteroField(change.field, change.after) }
  catch { return skipped('sync-limit') }
}

function failed(reason: WriteReason, changes: ReceiptChange[] = []): Outcome {
  return { status: 'failed', reason, canUndo: false, changes }
}

function needsReview(changes: ReceiptChange[]): Outcome {
  return { status: 'review', reason: 'unconfirmed', canUndo: false, changes }
}

function cancelled(): Outcome {
  return { status: 'cancelled', reason: 'cancelled', canUndo: false, changes: [] }
}

function withReceipt(batches: BatchReceipt[], receipt: BatchReceipt): BatchReceipt[] {
  return [receipt, ...batches.filter(batch => batch.id !== receipt.id)]
}

function disableSourceUndo(batches: BatchReceipt[], receipt: BatchReceipt, refs: ReadonlySet<string>): BatchReceipt[] {
  if (!receipt.sourceBatchID || !refs.size) return batches
  return batches.map(batch => batch.id === receipt.sourceBatchID ? {
    ...batch, results: batch.results.map(result => refs.has(refKey(result.ref)) ? { ...result, canUndo: false } : result),
  } : batch)
}

export class ItemManagementWriter {
  readonly ready: Promise<void>
  private queue: Promise<void> = Promise.resolve()
  private batches: BatchReceipt[] = []
  private recovered = false

  constructor(private readonly host: ItemManagementHost, private readonly receipts = new ItemReceiptStore(),
    private readonly citationKeys?: Pick<CitationKeyAccess, 'validate'>) {
    this.ready = this.recover().then(() => { this.recovered = true }, () => {
      // Any unexpected recovery failure keeps the writer read-only for this process.
    })
  }

  applyCitationKeys(proposals: readonly CitationKeyProposal[], options: WriteOptions = {}): Promise<BatchReceipt> {
    return this.schedule(() => this.run('apply', proposals.map(({ snapshot, key }) => ({
      ref: stableRef(snapshot), itemType: snapshot.itemType, snapshot,
      changes: [{ field: 'citationKey', before: '', after: key, ruleOrSource: CITATION_KEY_RULE }],
    })), options))
  }

  get storageAvailable(): boolean {
    return this.recovered && this.receipts.available
  }

  async waitForIdle(): Promise<void> {
    await this.ready
    await this.queue
  }

  list(libraryIDs?: readonly number[]): BatchReceipt[] {
    const selected = libraryIDs ? new Set(libraryIDs) : undefined
    // Include the complete receipt for the Apply and Undo summaries.
    return this.receipts.retain(this.batches).filter(batch => !selected || batch.results.some(result => selected.has(result.ref.libraryID)))
      .filter(batch => batch.results.length).map(batch => ({
        ...batch,
        results: batch.results.map(result => ({
          ...result, ref: { ...result.ref }, changes: result.changes.map(change => ({ ...change })),
        })),
      }))
  }

  private schedule<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      await this.ready
      return work()
    })
    this.queue = next.then(() => {}, () => {})
    return next
  }

  apply(rows: readonly ItemWrite[], options: WriteOptions = {}): Promise<BatchReceipt> {
    const entries = new Map<string, WriteEntry>()
    for (const { snapshot, changes } of rows) {
      const ref = stableRef(snapshot)
      entries.set(refKey(ref), { ref, itemType: snapshot.itemType, snapshot,
        changes: changes.filter(change => change.before !== change.after).map(
          ({ field, before, after, ruleOrSource }) => ({ field, before, after, ruleOrSource }),
        ) })
    }
    return this.schedule(() => this.run('apply', [...entries.values()], options))
  }

  undo(batchID: string, options: WriteOptions = {}): Promise<BatchReceipt> {
    return this.schedule(() => {
      const batch = this.receipts.retain(this.batches).find(receipt => receipt.operation === 'apply' && receipt.id === batchID)
      const entries = (batch?.results ?? []).filter(result => result.canUndo).map(result => ({
        ref: result.ref, itemType: result.itemType,
        changes: result.changes.map(change => ({
          field: change.field, before: change.actual!, after: change.before, ruleOrSource: change.ruleOrSource,
        })),
      }))
      return this.run('undo', entries, options, batchID)
    })
  }

  acknowledge(batchID: string, ref: ItemRef): Promise<boolean> {
    return this.schedule(async () => {
      const batch = this.batches.find(value => value.id === batchID)
      if (!this.storageAvailable || !batch?.results.some(result => result.status === 'review' && refKey(result.ref) === refKey(ref))) return false
      const next: BatchReceipt = { ...batch, results: batch.results.map(result =>
        result.status === 'review' && refKey(result.ref) === refKey(ref) ? { ...result, status: 'reviewed' } : result) }
      return this.persist(withReceipt(this.batches, next))
    })
  }

  private async persist(batches: BatchReceipt[]): Promise<boolean> {
    if (await this.receipts.save(batches)) {
      this.batches = this.receipts.list()
      return true
    }
    // Keep an in-memory report visible even when the durable copy is still pending.
    this.batches = batches
    return false
  }

  private async recover(): Promise<void> {
    await this.receipts.load()
    this.batches = this.receipts.list()
    const pending = this.batches.filter(batch => batch.results.some(result => result.status === 'pending'))
    if (!pending.length) return
    let next = this.batches
    for (const batch of pending) {
      const results: ItemWriteResult[] = []
      const reviewed = new Set<string>()
      for (const result of batch.results) {
        if (result.status !== 'pending') {
          results.push(result)
          continue
        }
        let current: NativeSnapshot | undefined
        try { current = await this.host.read(result.ref) } catch { /* Keep inaccessible items eligible for manual review. */ }
        if (current && current.snapshot.itemType === result.itemType && current.item.hasChanged?.() === false &&
          result.changes.every(change => valueOf(current.snapshot, change.field) === change.before)) {
          results.push({ ...result, status: 'repreview', canUndo: false })
          continue
        }
        const changes = result.changes.map(change => ({ ...change,
          actual: current ? valueOf(current.snapshot, change.field) : undefined,
        }))
        results.push({ ...result, ...needsReview(changes) })
        reviewed.add(refKey(result.ref))
      }
      const receipt = { ...batch, results }
      next = disableSourceUndo(withReceipt(next, receipt), receipt, reviewed)
    }
    await this.persist(next)
  }

  private async run(operation: BatchReceipt['operation'], entries: WriteEntry[], options: WriteOptions, sourceBatchID?: string): Promise<BatchReceipt> {
    let receipt: BatchReceipt = { version: 1, id: crypto.randomUUID(), createdAt: new Date().toISOString(), operation, sourceBatchID, results: [] }
    const report = (done: number) => {
      try { options.onProgress?.(done, entries.length) } catch { /* A closed view cannot interrupt bookkeeping. */ }
    }
    report(0)
    for (const [index, entry] of entries.entries()) {
      const add = (outcome: Outcome) => {
        receipt = { ...receipt, results: [...receipt.results, { ref: entry.ref, itemType: entry.itemType, ...outcome }] }
      }
      if (options.signal?.aborted) add(cancelled())
      else if (!this.storageAvailable) add(failed('storage-unavailable'))
      else if (this.batches.some(batch => batch.results.some(result => unresolved(result) && refKey(result.ref) === refKey(entry.ref)))) {
        add(skipped('unconfirmed'))
      } else {
        let blocked: Outcome | undefined
        try { blocked = check(entry, await this.host.read(entry.ref)) } catch { blocked = failed('save-failed') }
        if (options.signal?.aborted) add(cancelled())
        else if (blocked) add(blocked)
        else {
          const pending: BatchReceipt = {
            ...receipt, results: [...receipt.results, {
              ref: entry.ref, itemType: entry.itemType, status: 'pending', changes: entry.changes, canUndo: false,
            }],
          }
          if (!await this.persist(withReceipt(this.batches, pending))) add(failed('storage-unavailable'))
          else if (options.signal?.aborted) add(cancelled())
          else add(await this.commit(entry, operation, options.signal))
        }
      }

      const latest = receipt.results.at(-1)!
      if (this.storageAvailable) {
        const next = withReceipt(this.batches, receipt)
        const resolvedUndo = new Set(operation === 'undo' && (latest.status === 'applied' || latest.status === 'review')
          ? [refKey(entry.ref)] : [])
        if (!await this.persist(disableSourceUndo(next, receipt, resolvedUndo)) && latest.status === 'applied') {
          receipt = { ...receipt, results: [...receipt.results.slice(0, -1), { ...latest, ...needsReview(latest.changes) }] }
        }
      }
      this.batches = withReceipt(this.batches, receipt)
      report(index + 1)
    }
    return receipt
  }

  private async commit(entry: WriteEntry, operation: BatchReceipt['operation'], signal?: AbortSignal): Promise<Outcome> {
    let touched: NativeSnapshot['item'] | undefined
    let bodyFailed = false
    try {
      return await this.host.transaction(async () => {
        try {
          let current = await this.host.read(entry.ref)
          if (signal?.aborted) return cancelled()
          const blocked = check(entry, current)
          if (blocked || !current) return blocked ?? skipped('missing')
          const citation = entry.changes.find(change => change.field === 'citationKey')
          if (citation) {
            if (!this.citationKeys) return skipped('citation-key-owner')
            const reason = await this.citationKeys.validate(entry.ref, citation.after)
            if (reason) return skipped(reason)
            current = await this.host.read(entry.ref)
            if (signal?.aborted) return cancelled()
            const rechecked = check(entry, current)
            if (rechecked || !current) return rechecked ?? skipped('missing')
          }

          touched = current.item
          for (const change of entry.changes) current.item.setField(current.fields[change.field]!, change.after)
          await current.item.save({ skipSelect: true })

          // Capture the native values within the transaction, before observers can commit edits of their own.
          const committed = await this.host.snapshot(entry.ref)
          if (!committed || committed.itemType !== entry.itemType) throw new Error('item-management-readback-failed')
          const changes = entry.changes.flatMap(change => {
            const actual = valueOf(committed, change.field)
            if (actual === undefined) throw new Error('item-management-readback-failed')
            return actual === change.before ? [] : [{ ...change, actual }]
          })
          // Undo is all-or-nothing, including a native setter that rejects or adjusts the old value.
          if (operation === 'undo' && changes.some(change => change.actual !== change.after)) throw new Error('item-management-undo-readback')
          if (operation === 'undo' && changes.length !== entry.changes.length) throw new Error('item-management-undo-incomplete')
          return changes.length
            ? { status: 'applied', canUndo: operation === 'apply', changes }
            : { status: 'unchanged', canUndo: false, changes: [] }
        } catch (error) {
          bodyFailed = true
          throw error
        }
      })
    } catch {
      if (!touched) return failed('save-failed')
      if (bodyFailed) {
        try {
          await touched.reload?.(['primaryData', 'itemData'], true)
          const restored = await this.host.read(entry.ref)
          if (restored && !restored.item.hasChanged() && restored.snapshot.itemType === entry.itemType &&
              entry.changes.every(change => valueOf(restored.snapshot, change.field) === change.before)) {
            return failed('save-failed', entry.changes)
          }
        } catch { /* A failed reload cannot establish what was committed. */ }
      }
      return needsReview(entry.changes)
    }
  }
}
