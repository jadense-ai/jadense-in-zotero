import {z} from 'zod'
import {extractReferences,normalizedTitle,normalizeDoi,parseReferenceFields} from '@/chat/reference-list'
import {crossrefCore,crossrefRows} from '@/item-management/providers/records'
import {DocumentStore} from '@/zotero/document-store'
import {McpError,refSchema,tool,type Context,type Ref} from './types'
import {available,field,host,load,lookup,pause,ref,type NativeItem} from './reading/host'
import {evidenceBatch,publicSource,readSnapshotPages} from './reading/evidence'
import {coverage} from './reading/source'
import {dispatch,network} from './services/access'

export const operationID=z.string().min(1).max(200)
const reference=z.strictObject({raw:z.string().max(4000).optional(),title:z.string().max(1000).optional(),
  year:z.string().max(20).optional(),doi:z.string().max(256).optional()})
const matchArgs=z.strictObject({references:z.array(reference).min(1).max(200)})
type Reference=z.output<typeof reference>
export function fields(row:Reference) {
  const parsed=row.raw?parseReferenceFields(row.raw):undefined
  return {title:row.title||parsed?.title||'',doi:normalizeDoi(row.doi||parsed?.doi||''),year:row.year||parsed?.year||''}
}
type Candidate={ref:Ref;title:string;doi:string;year:string;itemType?:string|false}
export async function bibliography(ctx:Context) {
  const result=new Map<string,Candidate[]>()
  function index(token:string,row:Candidate) {
    if(!token) return
    const rows=result.get(token)
    if(rows) rows.push(row)
    else result.set(token,[row])
  }
  for(const lib of ctx.libraries) {
    ctx.check(lib)
    const all=await host(ctx).Items?.getAll?.(lib,true,false)
    if(!all) throw new McpError('LIBRARY_UNAVAILABLE')
    const items=all.filter(i=>available(ctx,i,lib)&&i.isRegularItem?.())
    for(let i=0;i<items.length;i+=500) {
      const chunk=items.slice(i,i+500)
      await load(ctx,chunk,['itemData'])
      for(const item of chunk) {
        const row={ref:ref(item),title:field(item,'title'),doi:normalizeDoi(field(item,'DOI')),
          year:field(item,'date').match(/\b\d{4}\b/)?.[0]??'',itemType:host(ctx).ItemTypes?.getName(item.itemTypeID)}
        if(row.doi) index('d/'+row.doi,row)
        const title=normalizedTitle(row.title)
        if(title) index('t/'+title,row)
      }
      if(i+500<items.length) await pause()
    }
  }
  return result
}
export function match(row:Reference,items:Map<string,Candidate[]>) {
  const query=fields(row)
  const title=normalizedTitle(query.title)
  const candidates=[]
  const found=new Set([...(items.get('d/'+query.doi)??[]),...(items.get('t/'+title)??[])])
  for(const item of found) {
    const doiMatch=query.doi && query.doi===item.doi
    const titleMatch=title && title===normalizedTitle(item.title)
    if(!doiMatch&&!titleMatch) continue
    const differences=[]
    if(query.doi && item.doi!==query.doi) differences.push('doi')
    if(title&&!titleMatch) differences.push('title')
    if(query.year && query.year!==item.year) differences.push('year')
    candidates.push({...item,basis:doiMatch?'doi':'title',differences})
  }
  const status=!candidates.length?'missing':candidates.length>1?'ambiguous':candidates[0].differences.length?'version-conflict':'matched'
  return {query,status,candidates:candidates.slice(0,20),total:candidates.length}
}
async function extractPDF(ctx:Context,target:Ref,attachmentKey?:string,tail=12) {
  const {source,pages,pageCount}=await readSnapshotPages(ctx,{ref:target,attachmentKey},[],undefined,tail)
  const receipts=evidenceBatch(ctx,source)
  const lines=new Map<string,string>()
  const converted=[]
  for(const p of pages) {
    const rows=[]
    for(const [index,paragraph] of p.paragraphs.entries()) {
      const id=p.page+'-'+index
      rows.push({...paragraph,id,pageIndex:p.page-1,pageLabel:p.pageLabel})
      lines.set(id,await receipts.issue(p,index))
    }
    converted.push({pageIndex:p.page-1,pageLabel:p.pageLabel,lines:rows,paragraphs:[]})
  }
  const references=extractReferences({source:{itemID:source.attachmentID,libraryID:source.libraryID,itemKey:source.attachmentKey,title:''},pages:converted})
    .map(r=>({raw:r.raw,fields:r.fields,uncertain:r.uncertain,evidenceIds:r.lines.map(l=>lines.get(l.id))}))
  await receipts.save()
  return {...publicSource(source),coverage:coverage(pageCount,pages,'searched'),references}
}
async function crossref(ctx:Context,row:Reference,id:string) {
  const {title,doi,year}=fields(row)
  if(!title && !doi || doi && !/^10\.\d{4,9}\/\S+$/.test(doi)) throw new McpError('INVALID_REFERENCE')
  return dispatch(ctx,'crossref',id,{title,doi,year},async guard=>{
    const path=doi?'/'+encodeURIComponent(doi):'?rows=5&query.title='+encodeURIComponent(title)
    const res=await network(ctx,guard)('https://api.crossref.org/works'+path,{signal:ctx.signal})
    if(res.status===404) return {status:'missing',candidates:[]}
    if(!res.ok) throw new McpError(res.status===429?'RATE_LIMIT':'SOURCE_UNAVAILABLE')
    const candidates=crossrefRows(await res.json()).map(value=>{
      const core=crossrefCore(value)
      const found=normalizeDoi(String(core.row.DOI??''))
      const date=String(core.dates.find(d=>d.length)?.[0]??'')
      const differences=[]
      if(doi && doi!==found) differences.push('doi')
      if(title && normalizedTitle(core.title)!==normalizedTitle(title)) differences.push('title')
      if(year && year!==date) differences.push('year')
      return {title:core.title,DOI:found,date,creators:core.authors.filter(a=>a.lastName).map(a=>({...a,creatorType:'author'})),
        itemType:core.itemType || 'journalArticle',publicationTitle:core.publication,differences}
    }).filter(c=>c.title)
    const exact=candidates.filter(c=>!c.differences.length)
    const status=exact.length===1?'verified':exact.length>1?'ambiguous':candidates.length?'version-conflict':'missing'
    const selected=exact.length===1?exact[0]:undefined
    const metadata=selected?{itemType:selected.itemType,title:selected.title,DOI:selected.DOI,date:selected.date,
      publicationTitle:selected.publicationTitle,creators:selected.creators}:undefined
    return {status,metadata,candidates}
  })
}
const resolve=tool('resolve_import','Resolve DOI via Crossref or ISBN via Open Library for a separate reversible import.',
  z.strictObject({doi:z.string().max(256).optional(),isbn:z.string().regex(/^[0-9X -]{10,20}$/).optional(),operationID}),
  async(ctx,{doi,isbn,operationID})=>{
    if(!!doi===!!isbn) throw new McpError('INVALID_REFERENCE')
    if(doi) return crossref(ctx,{doi},operationID)
    const digits=isbn!.replace(/[ -]/g,'')
    return dispatch(ctx,'openlibrary',operationID,digits,async guard=>{
      const res=await network(ctx,guard)('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=ISBN:'+digits,{signal:ctx.signal})
      if(!res.ok) throw new McpError('SOURCE_UNAVAILABLE')
      const book=(await res.json())['ISBN:'+digits]
      if(typeof book?.title!=='string') throw new McpError('ISBN_UNAVAILABLE')
      return {metadata:{title:book.title,ISBN:digits,itemType:'book',date:book.publish_date??'',publisher:book.publishers?.[0]?.name??'',
        creators:(book.authors??[]).map((a:{name:string})=>({name:a.name,creatorType:'author'}))}}
    })
  },'service')
async function graph(ctx:Context,refs:Ref[]) {
  const local=await bibliography(ctx)
  const edges=[],sources=[]
  const store=new DocumentStore()
  const tasks=await store.list()
  for(const seed of refs) {
    try {
      const item:NativeItem=await lookup(ctx,seed)
      await load(ctx,[item],['childItems'])
      const attachments=item.isPDFAttachment?.()?[item.id]:item.getAttachments?.()??[]
      const saved=tasks.filter(t=>t.kind==='references'&&t.source.libraryID===seed.libraryID && attachments.includes(t.source.itemID))
        .sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
      const references:Reference[]=[]
      for(const t of saved) {
        const file=await lookup(ctx,{libraryID:seed.libraryID,key:t.source.itemKey})
        if(file.id!==t.source.itemID || !t.source.modificationTime || t.source.modificationTime!==await file.attachmentModificationTime) continue
        const records=await store.references(t.id)
        for(const r of records) references.push(r.verified??r.fields)
        if(references.length) break
      }
      const source=references.length?'saved-references':'pdf-tail'
      if(!references.length) references.push(...(await extractPDF(ctx,seed)).references.map(r=>r.fields))
      for(const reference of references.slice(0,200)) {
        const m=match(reference,local)
        edges.push({from:seed,to:m.status==='matched'?m.candidates[0].ref:undefined,reference:m.query,status:m.status,source})
      }
      sources.push({ref:seed,source,count:references.length,truncated:references.length>200})
    } catch {ctx.check();sources.push({ref:seed,error:'REFERENCES_UNAVAILABLE'})}
    ctx.progress(sources.length,refs.length)
  }
  return {sources,edges}
}
export const referenceTools=[
  tool('extract_references','Extract citations from PDF tail with evidence, or parse a manuscript bibliography (one per line).',
    z.strictObject({ref:refSchema.optional(),attachmentKey:refSchema.shape.key.optional(),tail:z.number().int().min(1).max(50).optional(),text:z.string().max(200000).optional()}),
    async(ctx,{ref,attachmentKey,tail,text}):Promise<Record<string,unknown>>=>{
      if(ref && !text) return extractPDF(ctx,ref,attachmentKey,tail)
      if(!text || ref) throw new McpError('INVALID_ARGUMENTS')
      return {references:text.split(/\r?\n/).filter(Boolean).map(raw=>({raw,fields:parseReferenceFields(raw)}))}
    }),
  tool('match_references','Match DOI or title against authorized libraries. Preserve ambiguous versions for review.',matchArgs,async(ctx,{references})=>{
    const list=await bibliography(ctx)
    return {matches:references.map(row=>match(row,list))}
  }),
  tool('verify_references','Check references with authorized Crossref. Never silently accept the first candidate.',matchArgs.extend({operationID}),
    async(ctx,{references,operationID})=>{
      const results=[]
      for(const [i,row] of references.entries()) {
        try {results.push(await crossref(ctx,row,operationID+'_'+i))}
        catch(e) {ctx.check();results.push({error:e instanceof McpError?e.code:'SOURCE_UNAVAILABLE'})}
        ctx.progress(i+1,references.length)
      }
      return {results}
    },'service'),
  resolve,
  tool('get_citation_graph','Inspect outgoing references and unique authorized matches. Uses saved results then current PDF tails.',z.strictObject({refs:z.array(refSchema).min(1).max(20)}),
    (ctx,{refs})=>graph(ctx,refs)),
]
