import { McpError, type Context, type Ref } from '../types'

// Opaque, session-only pointers. Never encode a query, document text, or authorization
// in the pointer itself. Filter values remain in memory until expiry or eviction.
type Entry = { scope:string; kind:string; expires:number; value:unknown }
const sessions = new WeakMap<object,Map<string,Entry>>()
const ttl = 60 * 60 * 1000
export function remember(ctx:Context, kind:string, value:unknown) {
  ctx.check()
  const cache = sessions.get(ctx.zotero) ?? new Map<string,Entry>()
  sessions.set(ctx.zotero,cache)
  const now = Date.now()
  for (const [key,row] of cache) if (row.expires <= now) cache.delete(key)
  const keys = [...cache].filter(([,row])=>row.scope === ctx.scope)
  if (keys.length >= 128) cache.delete(keys[0][0])
  if (cache.size >= 1024) cache.delete(cache.keys().next().value!)
  const id = ctx.id()
  cache.set(id,{kind, scope:ctx.scope, value, expires:now+ttl})
  return id
}
export function recall<T>(ctx:Context, kind:string, id:string):T {
  ctx.check()
  const row = sessions.get(ctx.zotero)?.get(id)
  if (!row || row.kind !== kind || row.scope !== ctx.scope || row.expires <= Date.now()) {
    throw new McpError('CURSOR_INVALID', 'Request the original selection or query again')
  }
  return row.value as T
}
export type SelectedSource = {ref:Ref;attachmentKey?:string}
type PagePointer = {kind:string; value:Record<string,unknown> & {input?:Record<string,unknown>}}
export type TaskSelection = {sources?:SelectedSource[];page?:PagePointer}
/** A long task owns the resolved selection, never the transient window pointer.
 * Public cursors remain session-bound. Replays mint new, scope-checked pointers. */
export function captureTaskSelection(ctx:Context,input:Record<string,unknown>):TaskSelection {
  let page:PagePointer|undefined
  if(typeof input.cursor==='string') {
    const kind=sessions.get(ctx.zotero)?.get(input.cursor)?.kind
    if(!kind || kind==='selection') throw new McpError('CURSOR_INVALID')
    page={kind,value:recall<PagePointer['value']>(ctx,kind,input.cursor)}
  }
  const id=page?.value.input?.contextId??input.contextId
  return {page,sources:typeof id==='string'?selectedSources(ctx,id):undefined}
}
export function restoreTaskSelection(ctx:Context,input:Record<string,unknown>,selection:TaskSelection) {
  const {sources,page}=selection
  for(const s of sources??[]) ctx.check(s.ref.libraryID)
  const contextId=sources?remember(ctx,'selection',sources):undefined
  if(page) {
    const value=contextId?{...page.value,input:{...page.value.input,contextId}}:page.value
    return {...input,cursor:remember(ctx,page.kind,value)}
  }
  return contextId?{...input,contextId}:input
}
export function selectedSources(ctx:Context,id:string) {
  const rows=recall<SelectedSource[]>(ctx,'selection',id)
  for (const libraryID of new Set(rows.map(row=>row.ref.libraryID))) ctx.check(libraryID)
  return rows
}
/** Retrieval of PDF content must retain a Reader's attachment, even if the parent has other versions. */
export function sourceTargets(ctx:Context, input:{refs?:Ref[]; contextId?:string}):SelectedSource[] {
  if (!!input.refs === !!input.contextId) throw new McpError('INVALID_ARGUMENTS','Supply exactly one of refs or contextId')
  if (input.contextId) return selectedSources(ctx,input.contextId)
  const refs = input.refs!
  for (const libraryID of new Set(refs.map(ref=>ref.libraryID))) ctx.check(libraryID)
  return refs.map(ref=>({ref}))
}

/** For item-level metadata only. */
export function targets(ctx:Context, input:{refs?:Ref[]; contextId?:string}) {
  return sourceTargets(ctx,input).map(s=>s.ref)
}
