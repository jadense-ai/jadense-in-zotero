import { z } from 'zod'
import { normalizeDoi } from '@/chat/reference-list'
import { isLiveDocumentReader } from '@/zotero/pdf-document'
import { McpError, refSchema, tool, type Context, type Tool } from '../types'
import { recall, remember, targets, type SelectedSource } from './cursor'
import {
  attachments, available, byID, errorCode, field, host, libSchema, libraryIDs, link, load, lookup, normalize, parentID, pause, ref, tokenSchema,
  type NativeCollection, type NativeItem, type Reader,
} from './host'

const details = ['creators','itemData','tags','collections','childItems']
function creators(ctx:Context,item:NativeItem) {
  return (item.getCreators?.() ?? []).map(row=>({
    name:(row.name || [row.firstName,row.lastName].filter(Boolean).join(' ')).slice(0,300),
    role:row.creatorType || (row.creatorTypeID && host(ctx).CreatorTypes?.getName(row.creatorTypeID)) || undefined,
  }))
}
function itemType(ctx:Context,item:NativeItem) { return host(ctx).ItemTypes?.getName(item.itemTypeID) || (item.isAttachment?.() ? 'attachment' : 'item') }
function summary(ctx:Context,item:NativeItem) {
  ctx.check(item.libraryID)
  return {ref:ref(item),title:field(item,'title').slice(0,600),itemType:itemType(ctx,item),year:field(item,'year'),
    authors:creators(ctx,item).slice(0,8).map(c=>c.name),doi:field(item,'DOI').slice(0,256),journal:field(item,'publicationTitle').slice(0,300),
    link:link(ctx,item),dateModified:item.dateModified,dateAdded:item.dateAdded,version:item.version,
    ...(item.isPDFAttachment?.() ? {pdf:parentID(item)?'child':'standalone'} : {})}
}
function collectionInfo(value:NativeCollection) { return {objectType:'collection',ref:ref(value),name:value.name.slice(0,512)} }
async function metadata(ctx:Context,item:NativeItem) {
  await load(ctx,[item],details)
  const parent = parentID(item)
  const paper = parent ? await byID(ctx,item.libraryID,parent) : undefined
  if (parent && !paper) throw new McpError('ITEM_UNAVAILABLE')
  const collections = []
  for (const id of item.getCollections?.() ?? []) {
    const collection = await host(ctx).Collections?.get?.(id)
    if (collection && collection.libraryID===item.libraryID && !collection.deleted) collections.push(collectionInfo(collection))
  }
  const files = []
  for (const file of await attachments(ctx,item)) {
    ctx.check(file.libraryID)
    let modificationTime
    if (file.isPDFAttachment?.()) {
      try { modificationTime = await file.attachmentModificationTime } catch { /* unavailable locally */ }
    }
    files.push({ref:ref(file),attachmentKey:file.key,pdf:Boolean(file.isPDFAttachment?.()),title:field(file,'title').slice(0,500),
      contentType:file.attachmentContentType,modificationTime,link:link(ctx,file)})
  }
  const abstract = field(item,'abstractNote')
  const fields:Record<string,unknown> = {}
  if (item.isRegularItem?.()) {
    for (const name of ['title','date','abstractNote','DOI','ISBN','publicationTitle','proceedingsTitle','volume','issue','pages','publisher','place','edition','language','citationKey']) {
      try {
        const value = String(item.getField?.(name,false,true) ?? '')
        if (value.length<=65535) fields[name]=value
      } catch { /* A host version can lack a field, including citationKey. */ }
    }
    fields.creators = item.getCreatorsJSON?.()
  }
  return {...summary(ctx,item),parent:paper ? ref(paper) : undefined,creators:creators(ctx,item).slice(0,150),
    fields,abstract:abstract.slice(0,16000),abstractTruncated:abstract.length>16000,tags:item.getTags?.().map(row=>row.tag) ?? [],collections,
    date:field(item,'date'),volume:field(item,'volume'),issue:field(item,'issue'),pages:field(item,'pages'),
    publisher:field(item,'publisher'),language:field(item,'language'),isbn:field(item,'ISBN'),issn:field(item,'ISSN'),
    citationKey:field(item,'citationKey'),attachments:files}
}

const windows = new WeakMap<object,string>()
function pin(ctx:Context,item:NativeItem,activeID?:number):SelectedSource {
  const target=ref(item)
  if (item.isPDFAttachment?.()) return {ref:target,attachmentKey:target.key}
  if (!item.isRegularItem?.()) return {ref:target}
  try {
    // Collect native cached identities synchronously, so a subsequent Reader
    // switch or newly attached version cannot retarget the active comparison.
    const pdfs = (item.getAttachments?.() ?? []).map(id=>host(ctx).Items?.get?.(id))
      .filter((file):file is NativeItem=>available(ctx,file,item.libraryID) && parentID(file)===item.id && Boolean(file.isPDFAttachment?.()))
    const file = pdfs.length===1 ? pdfs[0] : pdfs.find(f=>f.id===activeID)
    if (file) return {ref:target,attachmentKey:file.key}
  } catch { /* Unloaded attachment lists are resolved by explicit get_items. */ }
  return {ref:target}
}
function currentReader(ctx:Context) {
  const win = host(ctx).getMainWindow?.()
  const readers = host(ctx).Reader?._readers?.filter(isLiveDocumentReader)
  const selected = win?.Zotero_Tabs?.selectedID
  const focused = (globalThis as {Services?:{focus?:{activeWindow?:Window}}}).Services?.focus?.activeWindow
  const detached = focused && focused !== win ? readers?.find(r=>r._window === focused && !r.tabID) : undefined
  const tab = selected ? readers?.find(r=>r.tabID===selected && (!r._window || r._window===win)) : undefined
  return detached ?? tab
}
function readerSnapshot(ctx:Context,reader:Reader) {
  const item = host(ctx).Items?.get?.(reader.itemID)
  if (!available(ctx,item) || item.id !== reader.itemID || !item.isPDFAttachment?.()) return undefined
  ctx.check(item.libraryID)
  const internal = reader._internalReader
  const second = internal?._lastViewPrimary === false
  const view = second ? internal?._secondaryView : internal?._primaryView
  const popup = (second ? internal?._state?.secondaryViewSelectionPopup : internal?._state?.primaryViewSelectionPopup)?.annotation
  const viewer = view?._iframeWindow?.PDFViewerApplication
  const page = viewer?.pdfViewer?.currentPageNumber
  const ranges = view?._selectionRanges?.filter(row=>row.text?.trim()) ?? []
  let remaining = 16000
  const selection = (ranges.length ? ranges : popup?.text ? [popup] : []).slice(0,40).map(range=>{
    const text = (range.text ?? '').slice(0,remaining)
    remaining -= text.length
    return {text,page:range.position?.pageIndex === undefined ? page : range.position.pageIndex+1}
  }).filter(row=>row.text)
  return {ref:ref(item),page,pageCount:viewer?.pdfDocument?.numPages,selection,selectionTruncated:remaining===0 || ranges.length>40,
    link:link(ctx,item,page),sourceType:'reader-selection'}
}

const context = tool('get_context','Capture authorized Zotero selection, collections and active Reader excerpt. Reuse refs or contextId to pin papers across window switches.',
  z.strictObject({}),async ctx=>{
    // Capture keys and Reader selections before any promise can yield to another window.
    const win = host(ctx).getMainWindow?.()
    const pane = host(ctx).getActiveZoteroPane?.() ?? win?.ZoteroPane_Local ?? win?.ZoteroPane
    const selected = (pane?.getSelectedItems?.() ?? []).filter(item=>available(ctx,item))
    let chosen:NativeCollection[] = []
    if (pane?.getSelectedCollections) chosen = pane.getSelectedCollections()
    else {
      const collection = pane?.getSelectedCollection?.()
      if (collection) chosen = [collection]
    }
    const collections = chosen.filter(c=>c && !c.deleted && ctx.libraries.includes(c.libraryID)).map(collectionInfo)
    const active = currentReader(ctx)
    const reader = active ? readerSnapshot(ctx,active) : undefined
    const origin = active?._window ?? win
    if (origin && !windows.has(origin)) windows.set(origin,ctx.id())
    const sources = selected.slice(0,1000).map(item=>pin(ctx,item,active?.itemID))
    if (reader && !sources.length) sources.push({ref:reader.ref,attachmentKey:reader.ref.key})
    const refs = sources.map(s=>s.ref)
    const contextId = remember(ctx,'selection',sources)
    const items = []
    for (const target of refs.slice(0,50)) {
      try {
        const item = await lookup(ctx,target)
        await load(ctx,[item],['creators','itemData'])
        items.push(summary(ctx,item))
      } catch (error) { items.push({ref:target,error:errorCode(ctx,error)}) }
    }
    return {contextId,windowId:origin && windows.get(origin),refs,sources,items,reader,collections,collection:collections[0],selectionTruncated:selected.length>refs.length,
      libraries:ctx.libraries.map(libraryID=>({libraryID,personal:libraryID===ctx.personal}))}
  })

const pageFields = {limit:z.number().int().min(1).max(100).optional(),cursor:tokenSchema.optional().describe('Pass alone to continue')}
type PageInput = {limit?:number;cursor?:string}
type Cursor<T> = {input:T;offset:number}
export function pageInput<T extends PageInput>(ctx:Context,kind:string,args:T):Cursor<T> {
  if (!args.cursor) return {input:args,offset:0}
  if (Object.keys(args).some(k=>k!=='cursor')) throw new McpError('INVALID_ARGUMENTS','Pass cursor alone')
  return recall(ctx,kind,args.cursor)
}
export function nextPage<T extends PageInput>(ctx:Context,kind:string,input:T,end:number,total:number) {
  if (end<total) return remember(ctx,kind,{input,offset:end})
}
const getItems = tool('get_items','Read bibliographic data, tags, collections and individual PDF versions. Pass refs or contextId. Continue with cursor alone.',
  z.strictObject({refs:z.array(refSchema).min(1).max(500).optional(),contextId:tokenSchema.optional(),...pageFields}),
  async(ctx,args)=>{
    const {input,offset} = pageInput(ctx,'items',args)
    const refs = targets(ctx,input)
    const items = []
    let budget=64000
    for (const target of refs.slice(offset,offset+(input.limit ?? 20))) {
      let row
      try { row = await metadata(ctx,await lookup(ctx,target)) }
      catch (error) { row = {ref:target,error:errorCode(ctx,error)} }
      budget-=JSON.stringify(row).length
      if (items.length && budget<0) break
      items.push(row)
    }
    return {items,total:refs.length,nextCursor:nextPage(ctx,'items',input,offset+items.length,refs.length)}
  })

export async function folders(ctx:Context,libraryID:number) {
  ctx.check(libraryID)
  const rows = await host(ctx).Collections?.getByLibrary?.(libraryID,true)
  ctx.check(libraryID)
  if (!rows) throw new McpError('COLLECTIONS_UNAVAILABLE')
  return new Map(rows.filter(c=>c.libraryID===libraryID && !c.deleted).map(c=>[c.id,c]))
}
function ancestors(all:Map<number,NativeCollection>,row:NativeCollection) {
  const chain = [row]
  const visited = new Set([row.id])
  while (row.parentID && all.has(row.parentID) && !visited.has(row.parentID)) {
    row=all.get(row.parentID)!
    visited.add(row.id)
    chain.unshift(row)
  }
  return chain
}
const list = tool('list_collections','Browse authorized collection hierarchies. Pass a parent ref to restrict results or a cursor alone.',
  z.strictObject({libraryID:libSchema.optional(),parent:refSchema.optional(),recursive:z.boolean().optional(),...pageFields}),
  async(ctx,args)=>{
    const {input,offset} = pageInput(ctx,'collections',args)
    const output = []
    for (const libraryID of libraryIDs(ctx,input.parent?.libraryID ?? input.libraryID)) {
      const all = await folders(ctx,libraryID)
      for (const row of all.values()) {
        const chain = ancestors(all,row)
        const parent = chain.at(-2)
        if (input.parent) {
          if (input.recursive ? !chain.slice(0,-1).some(c=>c.key===input.parent!.key) : parent?.key !== input.parent.key) continue
        } else if (input.recursive===false && parent) continue
        output.push({...collectionInfo(row),parent:parent ? ref(parent) : undefined,path:chain.map(c=>c.name)})
      }
    }
    const collections = output.slice(offset,offset+(input.limit ?? 50))
    return {collections,total:output.length,nextCursor:nextPage(ctx,'collections',input,offset+collections.length,output.length)}
  })

const text = z.string().trim().min(1).max(500)
const year = z.number().int().min(1).max(9999)
const searchFields = {
  ...pageFields,libraryID:libSchema.optional(),collection:refSchema.optional(),includeChildren:z.boolean().optional(),
  query:text.optional(),title:text.optional(),author:text.optional(),journal:text.optional(),
  year:year.optional(),yearFrom:year.optional(),yearTo:year.optional(),itemType:text.optional(),doi:text.optional(),
  tags:z.array(text).min(1).max(20).optional(),includeAbstract:z.boolean().optional(),
}
const searchSchema = z.strictObject(searchFields)
type Filters = z.infer<typeof searchSchema> & {sortBy?:'modified'|'added'|'read'}
function selector(ctx:Context,input:Filters,folders?:Set<number>) {
  const query = normalize(input.query ?? '').split(' ').filter(Boolean)
  const title = normalize(input.title ?? ''), author = normalize(input.author ?? ''), journal = normalize(input.journal ?? '')
  const type = normalize(input.itemType ?? ''), doi = normalizeDoi(input.doi ?? '')
  if (input.doi && !doi) throw new McpError('INVALID_ARGUMENTS','Invalid DOI')
  const tags = input.tags?.map(normalize)
  return (item:NativeItem)=>{
    if (folders && !item.getCollections?.().some(id=>folders.has(id))) return false
    if (type && type !== normalize(itemType(ctx,item))) return false
    if (doi && normalizeDoi(field(item,'DOI'))!==doi) return false
    if (title && !normalize(field(item,'title')).includes(title)) return false
    if (journal && !normalize(field(item,'publicationTitle')).includes(journal)) return false
    if (input.year || input.yearFrom || input.yearTo) {
      const year = Number(field(item,'year'))
      if (!year || (input.year && year!==input.year) || (input.yearFrom && year<input.yearFrom) || (input.yearTo && year>input.yearTo)) return false
    }
    if (tags) {
      const current = new Set(item.getTags?.().map(t=>normalize(t.tag)))
      if (tags.some(t=>!current.has(t))) return false
    }
    if (author && !creators(ctx,item).some(c=>normalize(c.name).includes(author))) return false
    if (query.length) {
      const searchable = normalize([field(item,'title'), field(item,'DOI'),field(item,'year'),field(item,'publicationTitle'),
        ...creators(ctx,item).map(c=>c.name),...(item.getTags?.().map(t=>t.tag) ?? []),
        input.includeAbstract ? field(item,'abstractNote') : ''].join(' '))
      if (!query.every(word=>searchable.includes(word))) return false
    }
    return true
  }
}
async function search(ctx:Context,args:Filters,kind:string) {
  const {input,offset} = pageInput(ctx,kind,args)
  if (kind==='collection' && !input.collection) throw new McpError('INVALID_ARGUMENTS','Supply collection')
  if (input.collection && input.libraryID && input.libraryID!==input.collection.libraryID) throw new McpError('INVALID_ARGUMENTS')
  const results:Array<{item:NativeItem;read?:number}> = []
  const types=['creators','itemData','tags',...(input.collection?['collections']:[]),...(input.sortBy==='read'?['childItems']:[])]
  const incomplete:number[] = []
  for (const libraryID of libraryIDs(ctx,input.collection?.libraryID ?? input.libraryID)) {
    let within:Set<number>|undefined
    if (input.collection) {
      const all = await folders(ctx,libraryID)
      const root = [...all.values()].find(c=>c.key===input.collection!.key)
      if (!root) throw new McpError('COLLECTION_UNAVAILABLE')
      within=new Set([root.id])
      if (input.includeChildren) for (const child of all.values()) if (ancestors(all,child).includes(root)) within.add(child.id)
    }
    const match = selector(ctx,input,within)
    ctx.check(libraryID)
    let lastPause = Date.now()
    try {
      const raw = await host(ctx).Items?.getAll?.(libraryID,true,false)
      ctx.check(libraryID)
      if (!raw) throw new McpError('LIBRARY_UNAVAILABLE')
      for (let i=0;i<raw.length;i+=300) {
        const batch = raw.slice(i,i+300).filter(item=>available(ctx,item,libraryID) && !parentID(item) && (item.isRegularItem?.() || item.isPDFAttachment?.()))
        await load(ctx,batch,types)
        for (const item of batch) {
          if (!available(ctx,item,libraryID) || !match(item)) continue
          if (input.sortBy==='read') {
            if (!item.getItemLastRead) throw new McpError('RECENT_READ_UNAVAILABLE')
            const read=item.getItemLastRead()
            if (read) results.push({item,read})
          } else results.push({item})
        }
        if (Date.now()-lastPause>=15) { await pause(); ctx.check(libraryID); lastPause=Date.now() }
      }
    } catch (error) {
      ctx.check(libraryID)
      if (error instanceof McpError) throw error
      incomplete.push(libraryID)
    }
  }
  const sort = input.sortBy
  if (sort==='read') results.sort((a,b)=>b.read!-a.read!)
  else if (sort) {
    const key=sort==='added'?'dateAdded':'dateModified'
    results.sort((a,b)=>String(b.item[key] ?? '').localeCompare(String(a.item[key] ?? '')))
  }
  const items = results.slice(offset,offset+(input.limit ?? 20)).map(({item,read})=>({...summary(ctx,item),lastRead:read}))
  return {items,total:results.length,incompleteLibraries:incomplete,nextCursor:nextPage(ctx,kind,input,offset+items.length,results.length)}
}
export const libraryTools:Tool[] = [
  context,getItems,list,
  tool('search_library','Search authorized metadata. Filters and query words are combined with AND. Tags match exactly. Continue with cursor alone.',
    searchSchema,(ctx,args)=>search(ctx,args,'search')),
  tool('get_collection_items','List items for a collection ref, optionally including descendants. Continue with cursor alone.',
    z.strictObject({collection:refSchema.optional(),includeChildren:z.boolean().optional(),...pageFields}),(ctx,args)=>search(ctx,args,'collection')),
  tool('get_recent_items','Recently modified, added or read works. Reading times require Zotero support and use Unix seconds.',
    z.strictObject({libraryID:libSchema.optional(),sortBy:z.enum(['modified','added','read']).optional(),...pageFields}),
    (ctx,args)=>search(ctx,args.cursor ? args : {...args,sortBy:args.sortBy ?? 'modified'},'recent')),
]
