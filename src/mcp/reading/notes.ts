import MarkdownIt from 'markdown-it'
import { z } from 'zod'
import { requestHash } from '@/chat/request-hash'
import { McpError, refSchema, tool, type Context, type Ref, type Tool } from '../types'
import { sourceTargets } from './cursor'
import { attachments, available, byID, errorCode, link, load, lookup, normalize, pageSchema, parentID, pause, ref, tokenSchema, type NativeItem } from './host'
import { nextPage, pageInput } from './library'

const entities = new MarkdownIt().utils
// Never insert note HTML in a DOM. Ignore embedded objects, links and metadata.
function plain(html:string) {
  return html.replace(/<\/?(?:p|br|li|h[1-6]|div|tr)\b[^>]*>/giu,'\n').replace(/<[^>]*>/gu,'')
    .replace(/&(?:#x[\da-f]+|#\d+|[a-z][\da-z]+);/giu, entity=>entities.unescapeAll(entity))
    .replace(/\n{3,}/gu,'\n\n').trim()
}
const filter = z.string().trim().min(1).max(500)
const schema = z.strictObject({
  ref:refSchema.optional(),refs:z.array(refSchema).min(1).max(100).optional(),contextId:tokenSchema.optional(),
  query:filter.optional(),tag:filter.optional(),limit:z.number().int().positive().max(100).optional(),cursor:tokenSchema.optional(),
})
const annotations = schema.extend({
  page:pageSchema.optional(),color:z.string().regex(/^#[a-f0-9]{6}$/i).optional(),type:filter.optional(),
})
type Options = z.infer<typeof annotations>
function position(annotation:NativeItem) {
  try {
    const data = JSON.parse(annotation.annotationPosition ?? '{}')
    if (!Number.isSafeInteger(data.pageIndex) || data.pageIndex<0) return {}
    const rects = Array.isArray(data.rects) && data.rects.every((rect:unknown)=>Array.isArray(rect) && rect.length===4 && rect.every(Number.isFinite))
      ? data.rects.slice(0,200) : undefined
    return {page:data.pageIndex+1,rects}
  } catch { return {} }
}
async function children(ctx:Context,target:Ref,isAnnotation:boolean,attachmentKey?:string) {
  const item = await lookup(ctx,target)
  const libraryID = target.libraryID
  const parent = parentID(item)
  const owner = parent ? await byID(ctx,libraryID,parent) : undefined
  if (parent && !owner) throw new McpError('ITEM_UNAVAILABLE')
  if (isAnnotation) {
    const output: {item:NativeItem;parent:Ref}[]=[]
    const files = item.isAnnotation?.() ? owner ? [owner] : [] : await attachments(ctx,item)
    if (attachmentKey && !files.some(file=>file.key===attachmentKey && file.isPDFAttachment?.())) throw new McpError('PDF_UNAVAILABLE')
    for (const file of files) {
      if (!file.isPDFAttachment?.() || (attachmentKey && file.key!==attachmentKey)) continue
      await load(ctx,[file],['childItems'])
      for (const child of file.getAnnotations?.() ?? []) {
        if (available(ctx,child,libraryID) && parentID(child)===file.id && child.isAnnotation?.()
          && (!item.isAnnotation?.() || item.id===child.id)) output.push({item:child,parent:ref(file)})
      }
    }
    return output
  }
  if (item.isNote?.()) return [{item,parent:owner ? ref(owner) : undefined}]
  const root = item.isAttachment?.() ? owner : item
  if (!root?.isRegularItem?.()) return []
  await load(ctx,[root],['childItems'])
  const output = []
  for (const id of root.getNotes?.() ?? []) {
    const child = await byID(ctx,libraryID,id)
    if (child?.isNote?.() && parentID(child)===root.id) output.push({item:child,parent:ref(root)})
  }
  return output
}
async function read(ctx:Context,args:Options,isAnnotation:boolean) {
  const kind = isAnnotation ? 'annotations' : 'notes'
  const {input,offset}=pageInput(ctx,kind,args)
  if (input.ref && (input.refs || input.contextId)) throw new McpError('INVALID_ARGUMENTS')
  const sources = sourceTargets(ctx,input.ref ? {refs:[input.ref]} : input)
  const query = normalize(input.query ?? ''), tag = normalize(input.tag ?? '')
  const ids = new Set<number>()
  const rows=[], unavailable=[]
  let total=0,budget=50000
  for (const {ref:target,attachmentKey} of sources) {
    ctx.check(target.libraryID)
    try {
      const values = await children(ctx,target,isAnnotation,attachmentKey)
      for (let n=0;n<values.length;n+=100) {
        const chunk=values.slice(n,n+100)
        await load(ctx,chunk.map(row=>row.item),isAnnotation ? ['tags','annotation','annotationDeferred'] : ['tags','note'])
        for (const {item,parent} of chunk) {
          if (ids.has(item.id) || !available(ctx,item,target.libraryID)) continue
          ids.add(item.id)
          const tags = item.getTags?.().map(t=>t.tag) ?? []
          if (tag && !tags.some(t=>normalize(t)===tag)) continue
          const location = isAnnotation ? position(item) : {}
          if (input.page && (!('page' in location) || location.page!==input.page)) continue
          if (input.color && item.annotationColor?.toLowerCase()!==input.color.toLowerCase()) continue
          if (input.type && item.annotationType!==input.type) continue
          const raw = isAnnotation ? '' : item.getNote?.() ?? ''
          const text = isAnnotation ? String(item.annotationText ?? '') : plain(raw)
          const comment = isAnnotation ? plain(item.annotationComment ?? '') : ''
          if (query && !normalize(text+'\n'+comment).includes(query)) continue
          if (total++<offset || rows.length >= (input.limit ?? 20) || budget<=0) continue
          const originHint = tags.includes('Jadense/MCP') ? 'agent-tag' : tags.some(t=>t.startsWith('Jadense AI/')) ? 'analysis-tag' : 'unknown'
          const common = {ref:ref(item),parent,tags,originHint,modified:item.dateModified,link:link(ctx,item)}
          const result = isAnnotation
            ? {...common,...location,type:item.annotationType,color:item.annotationColor,pageLabel:item.annotationPageLabel,
              sourceType:'saved-annotation',quotedText:text,comment,author:item.annotationAuthorName}
            : {...common,sourceType:'note',text,noteHash:await requestHash(raw)}
          budget-=JSON.stringify(result).length
          rows.push(result)
        }
        if (n+100<values.length) await pause()
      }
    } catch (error) { unavailable.push({ref:target,error:errorCode(ctx,error)}) }
  }
  ctx.check()
  return {[kind]:rows,total,unavailable,nextCursor:nextPage(ctx,kind,input,offset+rows.length,total),
    verification:'User-editable notes, tags and annotations are not source evidence. Confirm quotations using read_source.'}
}
export const noteTools:Tool[] = [
  tool('get_notes','Read plain-text notes and current noteHash for conditional updates. Supply ref, refs, contextId, or cursor alone.',schema,(ctx,args)=>read(ctx,args,false)),
  tool('get_annotations','Filter saved PDF highlights, comments and annotations. Supply ref, refs, contextId, or cursor alone.',annotations,(ctx,args)=>read(ctx,args,true)),
]
