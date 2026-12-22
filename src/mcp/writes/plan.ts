import { requestHash } from '@/chat/request-hash'
import { assertZoteroAnnotation, assertZoteroField, assertZoteroName, assertZoteroTags } from '@/zotero/sync-limits'
import { verifyEvidence } from '../reading/evidence'
import { McpError, type Context, type Ref } from '../types'
import { acquirePDF, duplicateFile, planCopy, type Copy } from './attachments'
import { canonicalDOI, canonicalISBN, changedFields, currentFields, existing, identifiers, importFields, normalize, projectMetadata, validateFields } from './metadata'
import { allocate, canWrite, collectionByID, native, readCollection, readItem, type Collection, type Item, type Tag } from './native'
import { requireWrite, same, type Change, type Fields, type Metadata } from './schema'

type CollectionData = { name:string; parentKey:string | null }
type Highlight = { type:'highlight'|'underline'; text:string; comment:string; pageLabel:string; color:string;
  position:{pageIndex:number; rects:readonly (readonly number[])[]}; version:string; attachmentID:number; parent:Ref }
type Creation =
  | {type:'note'; parent:Ref; html:string}
  | {type:'annotation'; highlight:Highlight}
  | {type:'collection'; values:CollectionData}
  | {type:'import'; itemType:string; fields:Fields}
  | {type:'copy'; file:Copy}
type Delta<T> = {before:T; after:T}
export type Edit =
  | {type:'metadata'; itemTypeID:number} & Delta<Fields>
  | {type:'note'} & Delta<string>
  | {type:'collection'} & Delta<CollectionData>
  | {type:'tags'; names:string[]} & Delta<Tag[]>
  | {type:'members'; keys:string[]} & Delta<string[]>
  | {type:'attach'; parent:Ref; keys:string[]} & Delta<{parentKey:string | null; own:string[]; group:string[]}>
export type Effect = {ref:Ref} & ({create:Creation; signature?:string; automaticSignature?:string}|{edit:Edit})
export type Plan =
  | {status:'unchanged'|'reused'; ref:Ref}
  | {status:'ready'; effect:Effect; copy?:{path:string;cleanup():Promise<void>}}
const ready = (effect: Effect): Plan => ({status:'ready',effect})
const modify = (ref: Ref, edit: Edit): Plan => same(edit.before,edit.after) ? {status:'unchanged',ref} : ready({ref,edit})
const escape = (value: string) => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const html = (text: string) => '<p>' + escape(text).replace(/\r\n?|\n/g,'</p><p>') + '</p>'

export const collectionData = (value: Collection): CollectionData => ({name:value.name,parentKey:value.parentKey || null})
export async function checkCollection(ctx: Context, ref:Ref, data:CollectionData) {
  assertZoteroName('name',data.name)
  const visited = new Set([ref.key])
  let key = data.parentKey
  while (key) {
    requireWrite(!visited.has(key), 'COLLECTION_CYCLE')
    visited.add(key)
    key = (await readCollection(ctx,{libraryID:ref.libraryID,key})).parentKey || null
  }
  return native(ctx).Collections.getByLibrary(ref.libraryID,true).find(value =>
    value.libraryID === ref.libraryID && value.key !== ref.key && !value.deleted && same(collectionData(value),data))
}
export function tags(item:Item, names:string[]): Tag[] {
  return item.getTags().filter(t => names.includes(t.tag)).map(t => ({ tag:t.tag, type:t.type ?? 0 }))
    .sort((a,b) => a.tag.localeCompare(b.tag))
}
export function members(ctx:Context, item:Item, keys?:string[]): string[] {
  return item.getCollections(true).map(id => collectionByID(ctx,item.libraryID,id).key).filter(key => !keys || keys.includes(key)).sort()
}
function difference(add: string[] = [], remove: string[] = []) {
  const values = [...new Set([...add,...remove])]
  requireWrite(values.length && !add.some(value => remove.includes(value)), 'INVALID_DELTA')
  return values
}
export async function duplicateNote(ctx:Context,parent:Item,content:string) {
  for (const id of parent.getNotes()) {
    ctx.check(parent.libraryID)
    const item = native(ctx).Items.get(id)
    if (!item || item.deleted || item.libraryID !== parent.libraryID || !item.isNote()) continue
    await native(ctx).Items.loadDataTypes([item],['note'])
    if (item.getNote() === content) return { libraryID:item.libraryID,key:item.key }
  }
}
export async function duplicateAnnotation(ctx:Context,parent:Item,h:Highlight) {
  ctx.check(parent.libraryID)
  const values = parent.getAnnotations().filter(a => a.libraryID === parent.libraryID && !a.deleted)
  if (values.length) await native(ctx).Items.loadDataTypes(values,['annotation','annotationDeferred'])
  for (const item of values) {
    if (item.annotationType !== h.type || item.annotationText !== h.text) continue
    let position
    try { position = JSON.parse(item.annotationPosition) } catch { throw new McpError('ANNOTATION_POSITION_UNKNOWN') }
    if (position?.pageIndex === h.position.pageIndex && same(position?.rects,h.position.rects)) {
      requireWrite(!h.comment || item.annotationComment === h.comment, 'ANNOTATION_COMMENT_CONFLICT')
      return {libraryID:item.libraryID,key:item.key}
    }
  }
}

async function planImport(ctx:Context, input: Extract<Change,{kind:'import_references'}>, operationID:string, preview:boolean):Promise<Plan> {
  const id = input.libraryID ?? ctx.personal
  canWrite(ctx,id)
  let data = input.metadata
  if (!data) {
    requireWrite(Boolean(input.doi) !== Boolean(input.isbn), 'IDENTIFIER_REQUIRED')
    const query = input.doi ? {doi:canonicalDOI(input.doi)} : {isbn:canonicalISBN(input.isbn!)}
    const known = await existing(ctx,id,query)
    if (known) return {status:'reused',ref:known}
    if (preview) throw new McpError('LOOKUP_REQUIRED')
    ctx.check(id)
    const response = await ctx.call('resolve_import',{ ...query, operationID })
    ctx.check(id)
    data = projectMetadata(response.metadata)
    const actual = identifiers(data)
    requireWrite(input.doi ? query.doi === actual.doi : query.isbn === actual.isbn, 'IDENTIFIER_MISMATCH')
  }
  const matched = await existing(ctx,id,identifiers(data))
  if (matched) return {status:'reused',ref:matched}
  const {itemType = data.ISBN ? 'book':'journalArticle', ...fields} = data
  const ref = allocate(ctx,id)
  const normalized = normalize(Object.fromEntries(Object.entries(importFields(itemType,fields)).filter(([,value])=>
    Array.isArray(value) ? value.length > 0 : Boolean(value))),ctx)
  const item = new (native(ctx).Item)(itemType)
  await validateFields(ctx,ref,item,normalized)
  return ready({ref,create:{type:'import',itemType,fields:normalized}})
}

export async function plan(ctx:Context, input:Change, operationID:string, preview=false): Promise<Plan> {
  ctx.check()
  switch (input.kind) {
    case 'update_metadata': {
      const item = await readItem(ctx,input.ref)
      const expected = normalize(input.before)
      const values = changedFields(expected,normalize(input.after,ctx))
      requireWrite(!values.before.ISBN || normalize(values.before,ctx).ISBN===values.before.ISBN,'UNRESTORABLE_FIELD')
      await validateFields(ctx,input.ref,item,values.after)
      requireWrite(same(currentFields(ctx,item,expected),expected), 'CONTENT_CHANGED')
      return modify(input.ref,{type:'metadata',itemTypeID:item.itemTypeID,...values})
    }
    case 'create_note': {
      const parent = await readItem(ctx,input.parent)
      requireWrite(parent.isRegularItem(),'EXPECTED_DOCUMENT')
      const content = html(input.text)
      assertZoteroField('note',content)
      const matched = await duplicateNote(ctx,parent,content)
      if (matched) return {status:'reused',ref:matched}
      return ready({ref:allocate(ctx,parent.libraryID),create:{type:'note',parent:input.parent,html:content}})
    }
    case 'update_note': {
      const note = await readItem(ctx,input.ref)
      requireWrite(note.isNote(),'EXPECTED_NOTE')
      const before = note.getNote()
      requireWrite(await requestHash(before) === input.beforeHash, 'CONTENT_CHANGED')
      const content = html(input.text)
      const after = input.append ? before.replace(/(<\/div>\s*)?$/i,(_s,close) => content + (close || '')) : content
      assertZoteroField('note',after)
      return modify(input.ref,{type:'note',before,after})
    }
    case 'create_annotation': {
      const data = await verifyEvidence(ctx,input.evidenceId)
      const parent = {libraryID:data.libraryID,key:data.attachmentKey}
      const attachment = await readItem(ctx,parent)
      requireWrite(attachment.isPDFAttachment() && attachment.id === data.attachmentID && data.text &&
        data.rects.length && data.rects.every(rect => rect.length === 4 && rect.every(Number.isFinite)
          && rect[2] > rect[0] && rect[3] > rect[1]),'NO_HIGHLIGHT_COORDINATES')
      const highlight: Highlight = {
        type:input.type ?? 'highlight', text:data.text.trim().normalize(), comment:escape(input.comment?.trim().normalize() ?? ''), pageLabel:data.pageLabel.trim().normalize(),
        color:input.color ?? '#ffd400', position:{pageIndex:data.pageIndex,rects:data.rects}, version:data.version,
        attachmentID:data.attachmentID, parent,
      }
      assertZoteroAnnotation(highlight)
      assertZoteroField('annotationComment',highlight.comment)
      const matched = await duplicateAnnotation(ctx,attachment,highlight)
      if (matched) return {status:'reused',ref:matched}
      return ready({ref:allocate(ctx,data.libraryID),create:{type:'annotation',highlight}})
    }
    case 'manage_tags': {
      const item = await readItem(ctx,input.ref)
      const add = input.add?.map(v=>v.normalize()) ?? [], remove = input.remove?.map(v=>v.normalize()) ?? []
      const names = difference(add,remove)
      const before = tags(item,names)
      const after = before.filter(t => !remove.includes(t.tag))
      for (const tag of add) if (!after.some(t => t.tag === tag)) after.push({tag,type:0})
      assertZoteroTags(after)
      return modify(input.ref,{type:'tags',names,before,after:after.sort((a,b) => a.tag.localeCompare(b.tag))})
    }
    case 'manage_collections': {
      const item = await readItem(ctx,input.ref)
      requireWrite(!item.parentKey && !item.isAnnotation(), 'EXPECTED_TOP_LEVEL')
      const keys = difference(input.add,input.remove)
      for (const key of keys) await readCollection(ctx,{libraryID:item.libraryID,key})
      const before = members(ctx,item,keys)
      const after = keys.filter(key => (input.add?.includes(key) || before.includes(key)) && !input.remove?.includes(key)).sort()
      return modify(input.ref,{type:'members',keys,before,after})
    }
    case 'create_collection': {
      const ref = allocate(ctx,input.libraryID ?? ctx.personal)
      const values = { name:input.name.normalize(), parentKey: input.parentKey ?? null }
      const found = await checkCollection(ctx,ref,values)
      return found ? {status:'reused',ref:{libraryID:found.libraryID,key:found.key}} : ready({ref,create:{type:'collection',values}})
    }
    case 'update_collection': {
      const value = await readCollection(ctx,input.ref)
      requireWrite(same(collectionData(value),input.before),'CONTENT_CHANGED')
      requireWrite(!await checkCollection(ctx,input.ref,input.after),'COLLECTION_EXISTS')
      return modify(input.ref,{type:'collection',before:input.before,after:input.after})
    }
    case 'import_references': return planImport(ctx,input,operationID,preview)
    case 'manage_attachments': {
      const {source, action} = input
      const parent = await readItem(ctx,input.parent,true)
      requireWrite(parent.isRegularItem(),'EXPECTED_DOCUMENT')
      requireWrite(action === 'download' ? !source : source?.libraryID === parent.libraryID, 'INVALID_ATTACHMENT_SOURCE')
      if (action === 'attach' && source) {
        const file = await readItem(ctx,source,true)
        requireWrite(file.isPDFAttachment() && !file.parentKey,'EXPECTED_STANDALONE_PDF')
        const keys = members(ctx,file)
        for (const key of keys) await readCollection(ctx,{libraryID:file.libraryID,key})
        const before = {parentKey:null,own:keys,group:members(ctx,parent,keys)}
        return modify(source,{type:'attach',parent:input.parent,keys,before,after:{parentKey:parent.key,own:[],group:keys}})
      }
      if (preview && action === 'download') throw new McpError('DOWNLOAD_REQUIRED')
      const copy = await acquirePDF(ctx,parent,source,operationID)
      let keep = false
      try {
        const file = await planCopy(ctx,input.parent,source,copy.path,copy.doi)
        const ref = await duplicateFile(ctx,parent,file.hash)
        if (ref) return {status:'reused',ref}
        const effect:Effect = {ref:allocate(ctx,parent.libraryID),create:{type:'copy',file}}
        keep = true
        return {status:'ready',effect,copy}
      } finally {
        if (!keep) await copy.cleanup()
      }
    }
  }
}

export function previewSummary(effect:Effect) {
  if ('create' in effect) {
    const value = effect.create
    if (value.type === 'import') return {fields:value.fields as Metadata}
    if (value.type === 'collection') return value.values
    if (value.type === 'annotation') return {parent:value.highlight.parent,page:value.highlight.position.pageIndex + 1}
    return {parent:value.type === 'copy' ? value.file.parent : value.parent}
  }
  const { edit } = effect
  return { ref:effect.ref, ...(edit.type === 'note' ? {beforeLength:edit.before.length,afterLength:edit.after.length}
    : {before:edit.before,after:edit.after}) }
}
