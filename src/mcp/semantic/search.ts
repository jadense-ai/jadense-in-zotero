import { z } from 'zod'
import { McpError, refSchema, tool, type Context, type Ref, type Tool } from '../types'
import { field, libraryIDs, link, lookup, pause, ref, tokenSchema } from '../reading/host'
import { recall, remember, sourceTargets } from '../reading/cursor'
import { catalog, currentVersion, description, keyOf, OcrCatalog, same, scanPages, type RecordEntry, type Unavailable } from './catalog'
import { compareHits, scorer, type Hit } from './ranking'
import type { SemanticIndex } from './service'
import { scopedOcr, type OcrPosition } from './scoped-ocr'

const filters = {
  limit:z.number().int().min(1).max(60).optional(), libraryID:refSchema.shape.libraryID.optional(),
  refs:z.array(refSchema).max(500).min(1).optional(),contextId:tokenSchema.optional(),
  language:z.string().trim().min(2).max(24).optional().describe('Target language, e.g. zh or en'),
  counter:z.boolean().optional().describe('Slightly prefer contrast and negation cues. Inspect originals before claiming disagreement.'),
}
const byQuery = z.strictObject({ ...filters, query:z.string().trim().min(1).max(600).optional(),
  cursor:tokenSchema.optional(), mode:z.enum(['keyword','hybrid','semantic']).optional(),phrase:z.boolean().optional() })
const byRef = z.strictObject({...filters,ref:refSchema})
type Input = z.infer<typeof byQuery>
type ResumeFile = {startFile?:string;startPage?:number;version?:string}
type Cursor = ResumeFile & {input:Input;offset:number;ocr?:OcrPosition;pending?:ResumeFile}
type GetIndex = (ctx:Context)=>SemanticIndex|undefined

function matchLanguage(paper:RecordEntry,language?:string) {
  if (!language) return true
  const actual = paper.language || (/\p{Script=Han}/u.test(paper.title) ? 'zh' : /^[\x20-\x7e]+$/.test(paper.title) ? 'en' : '')
  return actual.startsWith(language.toLowerCase())
}

async function validate(ctx: Context,hit:Hit,paper:RecordEntry) {
  const item = await lookup(ctx,hit.ref)
  if (description(item) !== paper.metadata.text) return false
  if (hit.attachmentKey) {
    if (await currentVersion(ctx,hit.ref,{...hit.ref,key:hit.attachmentKey}) !== hit.version) return false
  }
  return true
}

/** A direct PDF scan is paged independently of the optional vector index. */
async function fallback(ctx:Context,papers:RecordEntry[],cursor:Cursor) {
  const files = papers.flatMap(paper=>paper.attachments.map(file=>({paper,file,known:paper.files.get(file.key)})))
  const examined:unknown[] = []
  const ocr = new OcrCatalog()
  let i = cursor.startFile ? files.findIndex(({file})=>keyOf(file)===cursor.startFile) : 0
  if (i<0) throw new McpError('CURSOR_INVALID')
  const first = i
  let budget = 32
  // Later scans must not keep returning the same already indexed papers.
  if (cursor.startFile) for (const paper of papers) paper.files.clear()
  for (; i<files.length && budget>0 && examined.length<8; i++) {
    const {paper,file,known} = files[i]
    const resuming = i===first && cursor.version
    if (!resuming && known && known.indexed===known.total) continue
    const firstPage = resuming && cursor.startPage ? cursor.startPage : 1+(known?.indexed ?? 0)
    ctx.check(file.libraryID)
    try {
      const found = await scanPages(ctx,paper.ref,file,firstPage,ocr,Math.min(12,budget))
      if ((resuming && cursor.version!==found.version) || (known && known.version!==found.version)) throw new McpError('PDF_VERSION_CHANGED')
      examined.push({ref:paper.ref,attachmentKey:file.key,from:firstPage,through:found.indexed,total:found.total,unavailable:found.unavailable})
      budget -= found.indexed-firstPage+1
      if (known && !cursor.startFile) found.rows = known.rows.concat(found.rows)
      paper.files.set(file.key,found)
      if (found.indexed<found.total) return {examined,startFile:keyOf(file),startPage:found.indexed+1,version:found.version}
    } catch (error) {
      ctx.check()
      paper.files.delete(file.key)
      examined.push({ref:paper.ref,attachmentKey:file.key,error:error instanceof McpError ? error.code : 'SOURCE_UNAVAILABLE'})
    }
    ctx.progress(i+1,files.length)
  }
  return {examined,startFile:i<files.length?keyOf(files[i].file):undefined,startPage:1}
}

async function search(ctx:Context,index:SemanticIndex|undefined,args:Input,fulltext=false,seed?:RecordEntry,citations?:Map<string,string>) {
  const kind = fulltext?'fulltext':'semantic'
  if (args.cursor && Object.keys(args).length!==1) throw new McpError('INVALID_ARGUMENTS','Pass cursor alone')
  const cursor = args.cursor ? recall<Cursor>(ctx,kind,args.cursor) : {input:args,offset:0} as Cursor
  const { input,offset } = cursor
  const query = input.query
  if (!query) throw new McpError('INVALID_ARGUMENTS','Provide query')
  const sources = input.refs || input.contextId ? sourceTargets(ctx,input) : undefined
  const refs = sources?.map(s=>s.ref)
  const pins = new Map<string,Set<string>>()
  for (const {ref,attachmentKey} of sources ?? []) {
    if (!attachmentKey) continue
    const key=keyOf(ref)
    const versions=pins.get(key) ?? new Set<string>()
    versions.add(attachmentKey)
    pins.set(key,versions)
  }
  const allowed = libraryIDs(ctx,input.libraryID)
  if (refs?.some(r=>!allowed.includes(r.libraryID))) throw new McpError('INVALID_ARGUMENTS')
  const filter = refs && new Set(refs.map(keyOf))
  const mode = fulltext ? 'keyword' : input.mode ?? 'hybrid'
  const limit = input.limit ?? 10
  let vector:Float32Array|undefined
  const generation=index?.version
  let fallbackReason:string|undefined
  if (mode !== 'keyword') {
    try { vector = await index?.query(ctx,query) }
    catch (error) { ctx.check(); fallbackReason = error instanceof McpError ? error.code : 'MODEL_UNAVAILABLE' }
    if (!vector) fallbackReason ??= 'INDEX_NOT_READY'
  }
  const unavailable:Unavailable[]=[]
  const active = index?.papers.size ? new Map(index.papers) : await catalog(ctx,allowed,refs,unavailable)
  const missing = refs?.filter(r=>!active.has(keyOf(r)))
  if (index?.papers.size && missing?.length) for (const [key,paper] of await catalog(ctx,allowed,missing,unavailable)) active.set(key,paper)
  const papers:RecordEntry[] = []
  for (const paper of active.values()) {
    if (!allowed.includes(paper.ref.libraryID) || (filter && !filter.has(keyOf(paper.ref)))) continue
    if (!matchLanguage(paper,input.language) || (seed && same(seed.ref,paper.ref))) continue
    if (filter) index?.prefer(paper.ref)
    const versions=pins.get(keyOf(paper.ref))
    if (versions) {
      const attachments=paper.attachments.filter(file=>versions.has(file.key))
      if (attachments.length<versions.size) unavailable.push({ref:paper.ref,error:'PDF_UNAVAILABLE'})
      const files=new Map([...paper.files].filter(([key])=>versions.has(key)))
      papers.push({...paper,attachments,files,missing:versions.size-attachments.length})
    } else papers.push(fulltext?{...paper,files:new Map(paper.files)}:paper)
  }
  if (vector && index?.version!==generation) throw new McpError('MODEL_CHANGED')
  const extra=fulltext && !cursor.ocr ? await fallback(ctx,papers,cursor) : undefined
  if (cursor.ocr) for (const [i,p] of papers.entries()) papers[i]={...p,files:new Map()}
  const overlay=ctx.policy?.ocr && !cursor.startFile ? await scopedOcr(ctx,papers,index,vector?generation:undefined,cursor.ocr) : undefined
  const grade = scorer({query,vector,mode,phrase:input.phrase,fulltext:fulltext || !!cursor.ocr,counter:input.counter,seed,citations})
  const candidates: Hit[] = []
  let sinceYield = Date.now()
  for (const paper of papers) {
    if (Date.now()-sinceYield>12) { await pause(); ctx.check(); sinceYield=Date.now() }
    const result = grade(paper)
    if (result) candidates.push(result)
  }
  candidates.sort(compareHits)
  const hits = [], invalid:Ref[] = []
  let end = offset
  for (;end<candidates.length && hits.length<limit && invalid.length<20;end++) {
    const hit = candidates[end]
    ctx.check(hit.ref.libraryID)
    const paper = active.get(keyOf(hit.ref))!
    if (!await validate(ctx,hit,paper).catch(()=>false)) {
      ctx.check()
      index?.invalidate(hit.ref,hit.attachmentKey)
      invalid.push(hit.ref)
      unavailable.push({ref:hit.ref,error:hit.attachmentKey?'PDF_VERSION_CHANGED':'ITEM_CHANGED'})
      continue
    }
    if (hit.attachmentKey && hit.version) await ctx.observe?.({ref:hit.ref,attachmentKey:hit.attachmentKey,version:hit.version})
    hits.push({...hit,score:Number(hit.score.toFixed(5)),
      link:link(ctx,hit.attachmentKey?{...hit.ref,key:hit.attachmentKey}:hit.ref,hit.page)})
    index?.prefer(paper.ref)
  }
  ctx.check()
  const pending=cursor.pending ?? (extra?.startFile ? {startFile:extra.startFile,startPage:extra.startPage,version:extra.version} : undefined)
  const next = end<candidates.length ? {...cursor,offset:end}
    : overlay?.next ? {input,offset:0,ocr:overlay.next,pending} : pending ? {input,offset:0,...pending} : undefined
  return {
    hits, invalid, unavailable,examined:extra?.examined, scope:papers.length, mode:vector?mode:'keyword', fallbackReason,warning:fallbackReason,
    nextCursor:next && !seed ? remember(ctx,kind,next) : undefined,
    coverage:index?.summary(allowed,papers) ?? {enabled:false,partial:true}, scopedOCR:overlay?.coverage,
    nextStep:'Candidates only. Verify quotes against read_source with ref, attachmentKey and physical page. OCR text is provisional.',
  }
}

export function searchTools(get:GetIndex):Tool[] {
  const related = async (ctx:Context,{ref:target,...options}:z.infer<typeof byRef>,includeCitations=false) => {
    const item = await lookup(ctx,target)
    const index = get(ctx)
    const seed = index?.papers.get(keyOf(item)) ?? (await catalog(ctx,[item.libraryID],[ref(item)])).get(keyOf(item))
    if (!seed) throw new McpError('ITEM_UNAVAILABLE')
    const query = description(item).slice(0,600) || field(item,'DOI')
    const citations = new Map<string,string>()
    let citationStatus
    if (includeCitations) {
      try {
        const graph = await ctx.call('get_citation_graph',{refs:[target]})
        for (const edge of graph.edges as {to?:Ref;source:string}[]) {
          if (edge.to && ctx.libraries.includes(edge.to.libraryID)) citations.set(keyOf(edge.to),edge.source)
        }
        citationStatus = graph.sources
      } catch { ctx.check(); citationStatus = 'REFERENCES_UNAVAILABLE' }
    }
    return {...await search(ctx,index,{...options,query},false,seed,citations),citationStatus}
  }
  return [
    tool('semantic_search','Cross-language search of metadata and indexed PDF passages. Default hybrid combines local vectors and terms. Pass query or a cursor alone.',byQuery,(ctx,input)=>search(ctx,get(ctx),input)),
    tool('search_fulltext','Keyword or exact phrase in PDF text and cached OCR. Also scans unindexed PDFs in bounded pages. Follow nextCursor until coverage is sufficient.',byQuery.omit({mode:true}),(ctx,input)=>search(ctx,get(ctx),input,true)),
    tool('find_similar','Rank other papers by topic, title and explicit Zotero relations, restricted to authorized libraries.',byRef,related),
    tool('get_related_papers','Rank by topic, explicit Zotero relations and uniquely matched references. Inspect get_citation_graph to verify citations.',byRef,(ctx,args)=>related(ctx,args,true)),
    tool('get_index_status','Inspect authorized local vector and PDF coverage, unavailable pages and pending work.',z.strictObject({libraryID:refSchema.shape.libraryID.optional()}),
      async(ctx,{libraryID}) => {
        const allowed=libraryIDs(ctx,libraryID)
        return get(ctx)?.summary(allowed) ?? {enabled:false,keywordAvailable:true,partial:true,nextStep:'Enable a local model in Jadense MCP settings'}
      }),
  ]
}
