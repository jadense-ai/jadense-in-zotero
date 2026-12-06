import type { ItemRef } from '@/item-management/model'

export type AttachmentReceipt = {
  id: string
  createdAt: string
  operation: 'reparent' | 'create-parent' | 'copy'
  status: 'pending' | 'applied' | 'undo-pending' | 'undone' | 'verify' | 'reviewed' | 'failed'
  fileName: string
  parent?: ItemRef
  attachment?: ItemRef
  sourceCollections: number[]
  parentCollections: number[]
  childrenBefore: number[]
  attachmentSignature?: string
  parentSignature?: string
  fileHash: string
  reason?: string
}

type PathOps = { profileDir: string; join(...parts: string[]): string; filename(path: string): string }
type FileOps = {
  exists(path: string): Promise<boolean>
  makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
  readUTF8(path: string): Promise<string>
  read(path: string, options: { maxBytes: number }): Promise<Uint8Array>
  writeUTF8(path: string, value: string, options: { tmpPath: string; flush: boolean }): Promise<unknown>
  getChildren(path: string): Promise<string[]>
  stat(path: string): Promise<{ type: string; size: number; lastModified: number }>
  copy(source: string, target: string, options: { noOverwrite: boolean }): Promise<void>
  remove(path: string, options: { ignoreAbsent: boolean }): Promise<void>
}

export type AttachmentFilePlatform = { IOUtils?: FileOps; PathUtils?: PathOps }
const statuses = ['pending', 'applied', 'undo-pending', 'undone', 'verify', 'reviewed', 'failed']
const operations = ['reparent', 'create-parent', 'copy']
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const positive = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const idList = (value: unknown) => Array.isArray(value) && value.every(positive)
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const ref = (value: unknown): value is ItemRef => object(value) && positive(value.libraryID) && typeof value.itemKey === 'string' &&
  /^[A-Z0-9]{8}$/.test(value.itemKey) && (value.itemID === undefined || positive(value.itemID))
const md5 = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{32}$/i.test(value)
const signature = (value: unknown) => value === undefined || (typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value))
const uncertain = (receipt: AttachmentReceipt) => ['pending', 'undo-pending', 'verify'].includes(receipt.status)

function validReceipt(value: unknown): value is AttachmentReceipt {
  return object(value) && typeof value.id === 'string' && uuid.test(value.id) && typeof value.createdAt === 'string'
    && Number.isFinite(Date.parse(value.createdAt)) && operations.includes(String(value.operation)) && statuses.includes(String(value.status))
    && typeof value.fileName === 'string'
    && (ref(value.parent) || value.operation === 'create-parent' && value.parent === undefined && ref(value.attachment))
    && (value.attachment === undefined || ref(value.attachment) && (!ref(value.parent) ||
      value.attachment.libraryID === value.parent.libraryID && value.attachment.itemKey !== value.parent.itemKey))
    && idList(value.sourceCollections) && idList(value.parentCollections) && idList(value.childrenBefore)
    && signature(value.parentSignature) && signature(value.attachmentSignature) && md5(value.fileHash)
    && (value.reason === undefined || typeof value.reason === 'string')
    && (!['applied', 'undo-pending', 'undone'].includes(String(value.status)) ||
      Boolean(value.attachment && value.parent) && (value.operation !== 'copy' || Boolean(value.attachmentSignature)) &&
      (value.operation !== 'create-parent' || Boolean(value.parentSignature)))
}

export class AttachmentReceiptStore {
  private rows: AttachmentReceipt[] = []
  private healthy = false
  constructor(private readonly platform: AttachmentFilePlatform = globalThis as AttachmentFilePlatform) {}

  get available() { return this.healthy }
  list() { return structuredClone(this.rows) }

  files() {
    const { IOUtils: io, PathUtils: paths } = this.platform
    if (!io || !paths?.profileDir) throw new Error('attachment-files-unavailable')
    const folder = paths.join(paths.profileDir, 'jadense-item-management')
    return { io, paths, folder, catalog: paths.join(folder, 'attachment-receipts.json'), staging: paths.join(folder, 'attachment-staging') }
  }

  async load() {
    try {
      const { io, catalog, staging, paths } = this.files()
      if (await io.exists(catalog)) {
        const value: unknown = JSON.parse(await io.readUTF8(catalog))
        if (!object(value) || value.version !== 1 || !Array.isArray(value.receipts) || !value.receipts.every(validReceipt)
            || new Set(value.receipts.map(row => row.id)).size !== value.receipts.length) {
          throw new Error('unsupported-attachment-receipts')
        }
        this.rows = value.receipts
      }
      if (await io.exists(staging)) {
        for (const path of await io.getChildren(staging)) {
          const name = paths.filename(path)
          if (name.endsWith('.pdf') && uuid.test(name.slice(0, -4))) await io.remove(path, { ignoreAbsent: true })
        }
      }
      this.healthy = true
      // Verifying current data belongs to the user when a process was interrupted mid-operation.
      for (const receipt of this.list().filter(row => row.status === 'pending' || row.status === 'undo-pending')) {
        await this.save({ ...receipt, status: 'verify', reason: receipt.status === 'undo-pending' ? 'interrupted-undo' : 'interrupted-write' })
      }
    } catch {
      this.healthy = false
    }
  }

  async save(receipt: AttachmentReceipt) {
    if (!this.healthy) throw new Error('attachment-receipts-unavailable')
    const current = [receipt, ...this.rows.filter(row => row.id !== receipt.id)]
    const retained = current.filter((row, index) => uncertain(row) || index < 100)
    try {
      const { io, folder, catalog } = this.files()
      await io.makeDirectory(folder, { ignoreExisting: true })
      await io.writeUTF8(catalog, JSON.stringify({ version: 1, receipts: retained }), { tmpPath: `${catalog}.tmp`, flush: true })
      this.rows = retained
    } catch {
      this.healthy = false
      throw new Error('attachment-receipts-unavailable')
    }
  }
}
