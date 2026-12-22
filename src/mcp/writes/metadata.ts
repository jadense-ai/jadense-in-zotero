import { parseDOI } from '@/item-management/identifiers'
import { publicationYear } from '@/item-management/matching'
import { refKey } from '@/item-management/model'
import { CitationKeyAccess } from '@/zotero/item-management/citation-keys'
import { findLibraryDuplicates, isbnKeys } from '@/zotero/item-management/duplicates'
import { ItemManagementHost } from '@/zotero/item-management/host'
import { assertZoteroCreators, assertZoteroField } from '@/zotero/sync-limits'
import { usableCitationKey } from '../citations'
import { McpError, type Context, type Ref } from '../types'
import { native, type Item } from './native'
import { fields, metadata, requireWrite, same, type Fields, type Metadata } from './schema'

const normal = (s: string) => s.normalize('NFC').trim()
export function canonicalDOI(value: string) {
  const doi = parseDOI(value)
  requireWrite(doi.kind === 'long' || doi.kind === 'short', 'INVALID_DOI')
  return doi.canonical
}
export function canonicalISBN(value: string) {
  const ids = isbnKeys(value)
  requireWrite(ids.length === 1, 'INVALID_ISBN')
  return ids[0]
}
export function normalize(data: Fields, writing?:Context): Fields {
  const out: Fields = {}
  for (const [field, value] of Object.entries(data)) {
    if (value === undefined) continue
    if (field === 'creators' && Array.isArray(value)) {
      assertZoteroCreators(value)
      out.creators = value.map(creator => {
        const creatorType = creator.creatorType || 'author'
        if (creator.name) {
          requireWrite(!creator.lastName && !creator.firstName, 'INVALID_CREATOR')
          return { creatorType, name: normal(creator.name) }
        }
        requireWrite(creator.lastName, 'INVALID_CREATOR')
        return { creatorType, lastName: normal(creator.lastName), firstName: normal(creator.firstName ?? '') }
      })
    } else {
      requireWrite(typeof value === 'string' && Object.hasOwn(fields.shape, field), 'INVALID_METADATA')
      assertZoteroField(field, value)
      Object.assign(out, { [field]: normal(value) })
    }
  }
  // Zotero's Item.setField hyphenates the ISBN before storing it. Predict the exact
  // value, without weakening the equality check for manual edits or undo.
  if (writing && out.ISBN) out.ISBN=native(writing).Utilities?.Internal?.hyphenateISBN(out.ISBN) || out.ISBN
  return out
}
export function fieldID(ctx: Context, item: Item, name: string) {
  requireWrite(Object.hasOwn(fields.shape, name) && name !== 'creators', 'UNSUPPORTED_FIELD')
  const fieldsAPI = native(ctx).ItemFields
  const base = fieldsAPI.getID(name)
  requireWrite(base, 'UNSUPPORTED_FIELD')
  if (fieldsAPI.isValidForType(base, item.itemTypeID)) return base
  const mapped = fieldsAPI.getFieldIDFromTypeAndBase(item.itemTypeID, base)
  requireWrite(mapped && fieldsAPI.isValidForType(mapped, item.itemTypeID), 'UNSUPPORTED_FIELD')
  return mapped
}
export function currentFields(ctx: Context, item: Item, desired: Fields): Fields {
  const values: Fields = {}
  for (const name of Object.keys(desired)) {
    if (name === 'creators') values.creators = item.getCreatorsJSON()
    else Object.assign(values, { [name]: String(item.getField(fieldID(ctx, item, name)) ?? '') })
  }
  return values
}
export async function validateFields(ctx: Context, ref: Ref, item: Item, desired: Fields, undo = false) {
  requireWrite(item.isRegularItem(), 'EXPECTED_DOCUMENT')
  const ids = new Set<number>()
  for (const key of Object.keys(desired)) {
    if (key === 'creators') continue
    const id = fieldID(ctx, item, key)
    requireWrite(!ids.has(id), 'FIELD_ALIAS')
    ids.add(id)
  }
  if (!undo) {
    if (desired.DOI) canonicalDOI(desired.DOI)
    if (desired.ISBN) canonicalISBN(desired.ISBN)
    if (desired.citationKey) requireWrite(usableCitationKey(desired.citationKey), 'INVALID_CITATION_KEY')
  }
  if (desired.citationKey !== undefined) {
    const problem = await new CitationKeyAccess(ctx.zotero).validate({libraryID:ref.libraryID, itemKey:ref.key}, desired.citationKey)
    requireWrite(!problem, problem === 'citation-key-used' ? 'CITATION_KEY_USED' : 'CITATION_KEY_OWNER')
  }
}
export function assignFields(ctx: Context, item: Item, desired: Fields) {
  for (const [name, value] of Object.entries(desired)) {
    if (Array.isArray(value)) item.setCreators(value, { strict: true })
    else item.setField(fieldID(ctx, item, name), value)
  }
}

export async function duplicates(ctx: Context, refs: Ref[]) {
  const snapshots = []
  const management = new ItemManagementHost(ctx.zotero)
  for (const {libraryID, key} of refs) {
    ctx.check(libraryID)
    const item = await management.snapshot({ libraryID, itemKey: key })
    if (item) snapshots.push(item)
  }
  ctx.check()
  const result = await findLibraryDuplicates(ctx.zotero, snapshots, ctx.signal)
  ctx.check()
  return {results:refs.map(ref => {
    ctx.check(ref.libraryID)
    const rows = result.get(refKey({libraryID:ref.libraryID,itemKey:ref.key})) ?? []
    return { ref, count:rows.length, candidates:rows.slice(0,20).map(candidate => ({...candidate,
      ref: {libraryID:candidate.ref.libraryID,key:candidate.ref.itemKey},
    })) }
  })}
}

type Identifiers = {doi?:string; isbn?:string} & Partial<Pick<Metadata,
  'title'|'date'|'itemType'|'edition'|'archiveID'|'reportNumber'>>
const titleKey = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')
  .replace(/[‘’]/gu,"'").replace(/[“”]/gu,'"').replace(/[‐‑]/gu,'-')
export function identifiers(data: Metadata): Identifiers {
  return { doi:data.DOI ? canonicalDOI(data.DOI) : undefined, isbn:data.ISBN ? canonicalISBN(data.ISBN) : undefined,
    title:data.title, date:data.date, itemType:data.itemType, edition:data.edition, archiveID:data.archiveID, reportNumber:data.reportNumber }
}

/** A shared DOI/ISBN is only a candidate when the caller also supplied bibliographic evidence. */
export function verifyImportTarget(ctx:Context, item:Item, query:Identifiers) {
  const field = (name:string) => String(item.getField(name,false,true) || '')
  requireWrite(item.isRegularItem() && !item.deleted && !item.isFeedItem,'MISSING_OBJECT')
  if (query.doi) requireWrite(canonicalDOI(field('DOI'))===query.doi,'IDENTIFIER_MISMATCH')
  if (query.isbn) requireWrite(isbnKeys(field('ISBN')).includes(query.isbn),'IDENTIFIER_MISMATCH')
  if (!query.title) return
  requireWrite(titleKey(field('title'))===titleKey(query.title),'IMPORT_METADATA_CONFLICT')
  const actualYear=publicationYear(field('date')), expectedYear=publicationYear(query.date ?? '')
  requireWrite(!expectedYear || !actualYear || expectedYear===actualYear,'IMPORT_METADATA_CONFLICT')
  requireWrite(!query.itemType || native(ctx).ItemTypes.getName(item.itemTypeID)===query.itemType,'IMPORT_METADATA_CONFLICT')
  for (const name of ['edition','archiveID','reportNumber'] as const) {
    if (query[name] && field(name)) requireWrite(titleKey(field(name))===titleKey(query[name]),'IMPORT_METADATA_CONFLICT')
  }
}

/** Restrict before matching, include only a live document, and don't merge versions on weak evidence. */
export async function existing(ctx: Context, libraryID: number, query: Identifiers): Promise<Ref | undefined> {
  ctx.check(libraryID)
  const api = native(ctx).Items
  const all = await api.getAll(libraryID, true, false)
  ctx.check(libraryID)
  const items = all.filter(item => item.libraryID === libraryID && !item.deleted && item.isRegularItem() && !item.isFeedItem)
  const year = publicationYear(query.date ?? '')
  let found: Ref | undefined
  let ambiguous = false
  for (let i = 0; i < items.length; i += 250) {
    const slice = items.slice(i,i+250)
    await api.loadDataTypes(slice, ['itemData'])
    ctx.check(libraryID)
    for (const item of slice) {
      if (item.deleted) continue
      const field = (name: string) => String(item.getField(name, false, true) || '')
      const doi = query.doi && parseDOI(field('DOI'))
      const byDOI = doi && (doi.kind === 'long' || doi.kind === 'short') && doi.canonical === query.doi
      const byISBN = query.isbn && isbnKeys(field('ISBN')).includes(query.isbn)
      if (byDOI || byISBN) {
        if (found || query.doi && !byDOI || query.isbn && !byISBN) throw new McpError('AMBIGUOUS_IDENTIFIER')
        requireWrite(!item.hasChanged(), 'UNSAVED_EDITS')
        verifyImportTarget(ctx,item,query)
        found = {libraryID,key:item.key}
      } else if (query.title && titleKey(field('title')) === titleKey(query.title) &&
        (!year || !publicationYear(field('date')) || year===publicationYear(field('date')))) {
        ambiguous = true
      }
    }
    if (i + 250 < items.length) await new Promise<void>(resolve => setTimeout(resolve, 0))
  }
  if (ambiguous && !found) throw new McpError('AMBIGUOUS_TITLE')
  return found
}

/** Map common source aliases to the actual Zotero fields before validating the new item. */
export function importFields(itemType:string, data:Fields) {
  const fields={...data}
  const alias=(source:'publisher'|'publicationTitle',target:'repository'|'proceedingsTitle'|'bookTitle')=>{
    const value=fields[source]
    if (!value) return
    requireWrite(!fields[target] || titleKey(fields[target])===titleKey(value),'FIELD_ALIAS')
    fields[target] ||= value
    delete fields[source]
  }
  if (itemType==='preprint') {
    alias('publicationTitle','repository')
    alias('publisher','repository')
  }
  if (itemType==='conferencePaper') alias('publicationTitle','proceedingsTitle')
  if (itemType==='bookSection') alias('publicationTitle','bookTitle')
  return fields
}

type Translator = {
  setTranslator(id: string): boolean | undefined
  setString(value: string): void
  translate(options: {libraryID:false; saveAttachments:false; linkFiles:false}): Promise<Record<string, unknown>[]>
}

export function projectMetadata(input: unknown): Metadata {
  const source = input as Record<string, unknown>
  requireWrite(source && typeof source === 'object', 'INVALID_METADATA')
  // Never carry translator files, paths, relations, tags, notes, URLs or callbacks into Zotero.
  const data = Object.fromEntries(Object.keys(metadata.shape).filter(key => Object.hasOwn(source,key)).map(key => [key,source[key]]))
  if (Array.isArray(data.creators)) data.creators = data.creators.map(c => c.fieldMode
    ? {name:c.lastName, creatorType:c.creatorType}
    : {name:c.name,firstName:c.firstName,lastName:c.lastName,creatorType:c.creatorType})
  const parsed = metadata.safeParse(data)
  requireWrite(parsed.success, 'INVALID_METADATA')
  return parsed.data
}

export async function bibtex(ctx: Context, text: string): Promise<Metadata[]> {
  const host = ctx.zotero as unknown as {Translate?: {Import?: new () => Translator}}
  requireWrite(host.Translate?.Import, 'BIBTEX_UNAVAILABLE')
  const translation = new host.Translate.Import()
  translation.setString(text)
  requireWrite(translation.setTranslator('9cb70025-a888-4a29-a210-93ec52da40d4') !== false, 'BIBTEX_UNAVAILABLE')
  const items = await translation.translate({ libraryID:false, saveAttachments:false, linkFiles:false })
  ctx.check()
  requireWrite(items.length && items.length <= 100, 'BIBTEX_BATCH_SIZE')
  return items.map(projectMetadata)
}

export function changedFields(before: Fields, after: Fields) {
  requireWrite(same(Object.keys(before).sort(), Object.keys(after).sort()), 'BEFORE_REQUIRED')
  const diff = (source: Fields) => Object.fromEntries((Object.keys(source) as (keyof Fields)[])
    .filter(key => !same(before[key],after[key])).map(key => [key,source[key]]))
  return { before:diff(before) as Fields, after:diff(after) as Fields }
}
