import { z } from 'zod'
import { McpError, refSchema } from '../types'

const field = z.string().max(65535)
const name = z.string().trim().min(1).max(255)
const key = refSchema.shape.key
const list = <T extends z.ZodType>(item: T) => z.array(item).max(100).optional()
const creator = z.strictObject({
  creatorType: name.optional(), name: name.optional(), firstName: z.string().max(255).optional(), lastName: name.optional(),
})
export const fields = z.strictObject({
  title: field.optional(), creators: list(creator), date: field.optional(), abstractNote: field.optional(),
  DOI: field.optional(), ISBN: field.optional(), publicationTitle: field.optional(), proceedingsTitle: field.optional(),
  ISSN: field.optional(), conferenceName: field.optional(), repository: field.optional(), archiveID: field.optional(),
  bookTitle: field.optional(), institution: field.optional(), reportNumber: field.optional(), university: field.optional(),
  volume: field.optional(), issue: field.optional(), pages: field.optional(), publisher: field.optional(),
  place: field.optional(), edition: field.optional(), language: field.optional(), citationKey: field.optional(),
})
export type Fields = z.infer<typeof fields>
export const metadata = fields.extend({
  title: z.string().trim().min(1).max(65535),
  itemType: z.enum(['journalArticle', 'book', 'bookSection', 'conferencePaper', 'preprint', 'report', 'thesis', 'document']).optional(),
})
export type Metadata = z.infer<typeof metadata>
const text = z.string().trim().min(1).max(65535)
const defaults = { libraryID: refSchema.shape.libraryID.optional() }
const ref = { ref: refSchema }
export const rows = {
  create_note: z.strictObject({ parent: refSchema, text }),
  update_note: z.strictObject({ ...ref, beforeHash: z.string().regex(/^[0-9a-f]{64}$/), text, append: z.boolean().optional() }),
  create_annotation: z.strictObject({
    evidenceId: z.string().min(1).max(512), comment: field.optional(), color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
    type: z.enum(['highlight', 'underline']).optional(),
  }),
  update_metadata: z.strictObject({ ...ref, before: fields, after: fields }),
  manage_tags: z.strictObject({ ...ref, add: list(name), remove: list(name) }),
  manage_collections: z.strictObject({ ...ref, add: list(key), remove: list(key) }),
  create_collection: z.strictObject({ ...defaults, name, parentKey: key.optional() }),
  update_collection: z.strictObject({
    ...ref, before: z.strictObject({ name, parentKey: key.nullable() }),
    after: z.strictObject({ name, parentKey: key.nullable() }),
  }),
  import_references: z.strictObject({
    ...defaults, doi: name.optional(), isbn: name.optional(), metadata: metadata.optional(), bibtex: z.string().min(8).max(512000).optional(),
    collections: list(key), downloadPDF: z.boolean().optional(),
  }),
  manage_attachments: z.strictObject({
    parent: refSchema, action: z.enum(['copy', 'download', 'attach']), source: refSchema.optional(),
  }),
}

export type Kind = keyof typeof rows
export type Change = { [K in Kind]: {kind: K} & z.infer<(typeof rows)[K]> }[Kind]
export const changes = z.array(z.discriminatedUnion('kind', [
  rows.create_note.extend({ kind: z.literal('create_note') }),
  rows.update_note.extend({ kind: z.literal('update_note') }),
  rows.create_annotation.extend({ kind: z.literal('create_annotation') }),
  rows.update_metadata.extend({ kind: z.literal('update_metadata') }),
  rows.manage_tags.extend({ kind: z.literal('manage_tags') }),
  rows.manage_collections.extend({ kind: z.literal('manage_collections') }),
  rows.create_collection.extend({ kind: z.literal('create_collection') }),
  rows.update_collection.extend({ kind: z.literal('update_collection') }),
  rows.import_references.extend({ kind: z.literal('import_references') }),
  rows.manage_attachments.extend({ kind: z.literal('manage_attachments') }),
])).min(1).max(300)
export const taskID = z.string().min(1).max(96).regex(/^[a-zA-Z0-9_:.~-]+$/)
export const identity = { taskID: taskID.optional(), idempotencyKey: taskID }
export type Request = { taskID?: string; idempotencyKey: string }

export function requireWrite(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new McpError(reason)
}
export function reasonFor(error: unknown) {
  if (error instanceof McpError && /^[A-Z0-9_]{1,64}$/.test(error.code)) return error.code
  return error instanceof Error && error.name === 'ZoteroSyncLimitError' ? 'SYNC_LIMIT' : 'NATIVE_FAILURE'
}
/** Canonical serialization for replay across JSON key order and storage round trips. */
export function stable(value: unknown) {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    const row = v as Record<string, unknown>
    return Object.fromEntries(Object.keys(row).sort().filter(key => row[key] !== undefined).map(key => [key, row[key]]))
  })
}
export function same(a: unknown, b: unknown) {
  return stable(a) === stable(b)
}
