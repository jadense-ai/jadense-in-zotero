import { managedFields, refKey, type ItemRef, type ManagedField } from '@/item-management/model'

export type ReceiptChange = {
  field: ManagedField | 'citationKey'
  before: string
  after: string
  ruleOrSource: string
  actual?: string
}

const statuses = ['pending', 'applied', 'unchanged', 'skipped', 'failed', 'review', 'reviewed', 'cancelled', 'repreview'] as const
const reasons = ['missing', 'read-only', 'type-changed', 'field-changed', 'context-changed', 'unsupported-field',
  'unsaved-edits', 'save-failed', 'storage-unavailable', 'unconfirmed', 'cancelled', 'citation-key-owner', 'citation-key-used', 'sync-limit'] as const

export type WriteReason = typeof reasons[number]
export type ItemWriteResult = {
  ref: ItemRef
  itemType: string
  changes: ReceiptChange[]
  status: typeof statuses[number]
  reason?: WriteReason
  canUndo: boolean
}

export type BatchReceipt = {
  version: 1
  id: string
  createdAt: string
  operation: 'apply' | 'undo'
  sourceBatchID?: string
  results: ItemWriteResult[]
}

type Catalog = { version: 1; batches: BatchReceipt[] }
type ReceiptIO = {
  exists(path: string): Promise<boolean>
  makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
  readUTF8(path: string): Promise<string>
  writeUTF8(path: string, value: string, options: { tmpPath: string; flush: boolean }): Promise<unknown>
}
type ReceiptPlatform = {
  IOUtils?: ReceiptIO
  PathUtils?: { profileDir: string; join(...parts: string[]): string }
}

const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const integerID = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function validRef(value: unknown): value is ItemRef {
  return object(value) && integerID(value.libraryID) && nonempty(value.itemKey) &&
    (value.itemID === undefined || integerID(value.itemID))
}

function validChange(value: unknown): value is ReceiptChange {
  return object(value) && (value.field === 'citationKey' || managedFields.includes(value.field as ManagedField)) && typeof value.before === 'string' &&
    typeof value.after === 'string' && value.before !== value.after && nonempty(value.ruleOrSource) &&
    (value.actual === undefined || typeof value.actual === 'string')
}

function validResult(value: unknown): value is ItemWriteResult {
  if (!object(value) || !validRef(value.ref) || !nonempty(value.itemType) ||
      !statuses.includes(value.status as ItemWriteResult['status']) ||
      (value.reason !== undefined && !reasons.includes(value.reason as WriteReason)) || typeof value.canUndo !== 'boolean' ||
      !Array.isArray(value.changes) || !value.changes.every(validChange)) return false
  if (new Set(value.changes.map(field => field.field)).size !== value.changes.length) return false
  if ((value.status === 'pending' || value.status === 'review') && !value.changes.length) return false
  return !value.canUndo || (value.status === 'applied' && value.changes.length > 0 &&
    value.changes.every(field => typeof field.actual === 'string' && field.actual !== field.before))
}

function validBatch(value: unknown): value is BatchReceipt {
  return object(value) && value.version === 1 && nonempty(value.id) && typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    ((value.operation === 'apply' && value.sourceBatchID === undefined) ||
      (value.operation === 'undo' && nonempty(value.sourceBatchID) && value.sourceBatchID !== value.id)) &&
    Array.isArray(value.results) && value.results.every(validResult) &&
    new Set(value.results.map(result => refKey(result.ref))).size === value.results.length &&
    (value.operation === 'apply' || !value.results.some(result => result.canUndo))
}

export const unresolved = (result: ItemWriteResult) => result.status === 'pending' || result.status === 'review'
const retentionMs = 30 * 24 * 60 * 60 * 1000
const retentionBatches = 20

function retained(batches: BatchReceipt[], now: number): BatchReceipt[] {
  const counts = new Map<number, number>()
  const sorted = [...batches].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const pinned = new Map<string, Set<string>>()
  for (const batch of sorted) {
    if (!batch.sourceBatchID) continue
    const refs = pinned.get(batch.sourceBatchID) ?? new Set<string>()
    for (const result of batch.results.filter(unresolved)) refs.add(refKey(result.ref))
    if (refs.size) pinned.set(batch.sourceBatchID, refs)
  }
  return sorted.flatMap(batch => {
    const withinAge = now - Date.parse(batch.createdAt) <= retentionMs
    const libraries = new Set(batch.results.map(result => result.ref.libraryID))
    const retainedLibraries = new Set<number>()
    if (withinAge) {
      for (const library of libraries) {
        const count = counts.get(library) ?? 0
        if (count < retentionBatches) retainedLibraries.add(library)
        counts.set(library, count + 1)
      }
    }
    const results = batch.results.filter(result => retainedLibraries.has(result.ref.libraryID) ||
      unresolved(result) || pinned.get(batch.id)?.has(refKey(result.ref)))
    return results.length ? [{ ...batch, results }] : []
  })
}

/** A single atomically replaced catalog also commits undo history and changes to its source batch together. */
export class ItemReceiptStore {
  private readonly platform: ReceiptPlatform
  private readonly now: () => number
  private batches: BatchReceipt[] = []
  private healthy = false

  constructor(platform: ReceiptPlatform = globalThis as ReceiptPlatform, now: () => number = Date.now) {
    this.platform = platform
    this.now = now
  }

  get available(): boolean {
    return this.healthy
  }

  private location() {
    const { IOUtils: io, PathUtils: paths } = this.platform
    if (!io || !paths?.profileDir) throw new Error('item-management-receipts-unavailable')
    const directory = paths.join(paths.profileDir, 'jadense-item-management')
    return { io, directory, file: paths.join(directory, 'receipts.json') }
  }

  async load(): Promise<void> {
    try {
      const { io, file } = this.location()
      if (await io.exists(file)) {
        const value: unknown = JSON.parse(await io.readUTF8(file))
        if (!object(value) || value.version !== 1 || !Array.isArray(value.batches) || !value.batches.every(validBatch) ||
            new Set(value.batches.map(batch => batch.id)).size !== value.batches.length) throw new Error('invalid-receipts')
        this.batches = retained(value.batches, this.now())
      }
      this.healthy = true
    } catch {
      // Keep unknown versions and damaged files in place. No new item writes can proceed.
      this.healthy = false
    }
  }

  list(): BatchReceipt[] {
    return this.retain(this.batches)
  }

  retain(batches: BatchReceipt[]): BatchReceipt[] {
    return retained(batches, this.now())
  }

  async save(batches: BatchReceipt[]): Promise<boolean> {
    if (!this.healthy) return false
    try {
      const next = this.retain(batches)
      const { io, directory, file } = this.location()
      const catalog: Catalog = { version: 1, batches: next }
      await io.makeDirectory(directory, { ignoreExisting: true })
      await io.writeUTF8(file, JSON.stringify(catalog), { tmpPath: `${file}.tmp`, flush: true })
      this.batches = next
      return true
    } catch {
      this.healthy = false
      return false
    }
  }
}
