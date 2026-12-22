import { z } from 'zod'
import { inspectAgentPDF, readAgentPDFPages, renderAgentPDFPage } from '@/zotero/agent-pdf'
import { navigateDocument, type DocumentHost } from '@/zotero/pdf-document'
import type { PDFOutlineEntry } from '@/zotero/pdf-outline-source'
import { McpError, tool, type Context, type Tool } from '../types'
import { recall, remember } from './cursor'
import { evidenceBatch, evidencePattern, pageLink, publicSource, readSnapshotPages, verifyEvidence, withSnapshot, type Source, type Page } from './evidence'
import { host, normalize, pageSchema, sourceFields, sourceRef, tokenSchema, type SourceInput } from './host'

export function coverage(count:number, pages:Page[], mode:'read'|'searched', partial?:number) {
  const unavailable = pages.filter(p=>!p.textAvailable).map(p=>p.page)
  const visited = pages.map(p=>p.page)
  const uncoveredRanges:Array<[number,number]> = []
  let start = 1
  for (const page of [...visited].sort((a,b)=>a-b)) {
    if (page > start) uncoveredRanges.push([start,page-1])
    start = page + 1
  }
  if (start <= count) uncoveredRanges.push([start,count])
  return {
    readPages:mode === 'read' ? visited.filter(p=>!unavailable.includes(p) && p!==partial) : [],
    searchedPages:mode === 'searched' ? visited : [],
    partialPages: partial ? [partial] : [], textUnavailablePages: unavailable, uncoveredRanges,
    ...(unavailable.length ? {nextStep:'render_pdf_page or authorized OCR'} : {}),
  }
}
function outline(entries:PDFOutlineEntry[]):unknown[] {
  return entries.map(row=>({ title:row.title, ...(row.pageIndex === undefined ? {} : {page:row.pageIndex+1}), items:outline(row.items) }))
}

const source = z.strictObject(sourceFields)
const inspect = tool('inspect_source','Inspect local PDF versions via get_items. Here read outline and 1-based physical page labels without navigating.',source,
  async (ctx,input)=>withSnapshot(ctx,input,async (identity,target)=>{
    const data = await inspectAgentPDF(ctx.zotero,target,ctx.signal)
    return {...publicSource(identity),pageCount:data.pageCount, labelSource:data.hasPageLabels ? 'pdf' : 'physical',
      pageLabels:data.hasPageLabels ? data.pageLabels.slice(0,2000) : undefined,
      labelsTruncated:Boolean(data.hasPageLabels && data.pageLabels.length > 2000), outline:outline(data.outline)}
  }))

const pageFields = {
  ...sourceFields,
  page:pageSchema.optional().describe('First physical page, 1-based.'),
  pages:z.array(pageSchema).min(1).max(12).optional().describe('Explicit physical pages. Omit page when using pages.'),
  cursor:tokenSchema.optional().describe('Pass alone to continue the same verified file.'),
}
type ReadCursor = {source: Source; pages:number[]; offset:number; sequential:boolean}
function checkCursor(input:object) {
  if (Object.entries(input).some(([key,value])=>key!=='cursor' && value !== undefined)) throw new McpError('INVALID_ARGUMENTS','Pass cursor alone')
}
const read = tool('read_source','Read exact PDF text with citable line evidence. Use ref and page or pages. Continue with cursor alone. labelSource=physical means no printed label was found.',
  z.strictObject(pageFields), async (ctx,input)=>{
    if (input.cursor) checkCursor(input)
    if (input.pages && input.page) throw new McpError('INVALID_ARGUMENTS')
    const previous = input.cursor ? recall<ReadCursor>(ctx,'read',input.cursor) : undefined
    const requested = previous?.pages ?? [...new Set(input.pages ?? [input.page ?? 1])]
    const sequential = previous?.sequential ?? !input.pages
    const {source,pages,pageCount} = await readSnapshotPages(ctx,previous ? publicInput(previous.source) : input,requested,previous?.source)
    if (!pages.length) throw new McpError('PAGE_OUT_OF_RANGE')
    const batch = evidenceBatch(ctx,source)
    const returned = [], visited:Page[] = []
    let partial:number | undefined
    let budget = 22000, remaining = 200, nextCursor:string|undefined
    for (const [pi,page] of pages.entries()) {
      const paragraphs = []
      const start = pi === 0 ? previous?.offset ?? 0 : 0
      for (let i=start; i<page.paragraphs.length; i++) {
        const row = page.paragraphs[i]
        if (row.text.length > budget || !remaining) {
          if (paragraphs.length) partial = page.page
          nextCursor = remember(ctx,'read',{source,pages:pages.slice(pi).map(p=>p.page), offset:i,sequential} satisfies ReadCursor)
          break
        }
        paragraphs.push({text:row.text, evidenceId:await batch.issue(page,i), position:row.rects.length ? 'line' : 'page'})
        budget -= row.text.length
        remaining--
      }
      if (paragraphs.length || !page.textAvailable) {
        visited.push(page)
        returned.push({page:page.page, pageLabel:page.pageLabel, labelSource:page.labelSource, textAvailable:page.textAvailable,
          link:pageLink(ctx,source,page.page), evidenceId:await batch.issue(page), paragraphs, startLine:start+1})
      }
      if (nextCursor) break
    }
    if (!nextCursor && sequential && pages.at(-1)!.page < pageCount) {
      nextCursor = remember(ctx,'read',{source,pages:[pages.at(-1)!.page+1],offset:0,sequential} satisfies ReadCursor)
    }
    await batch.save()
    return {...publicSource(source),sourceType:'pdf-text',pageCount,pages:returned,
      coverage:coverage(pageCount,visited,'read',partial),outOfRange:requested.filter(p=>p>pageCount),nextCursor}
  })

const caption = /^(?:figure|fig\.?|table|scheme|equation|eq\.?|图|圖|表|公式|式)\s*(?:[sS]?\d+|[ivxlcdm]+|[一二三四五六七八九十]+)/iu
const equation = /(?:[∑∫∞√∂≈≡∝]|[\p{L}\d)]\s*=\s*[^=].*\(\d+\)\s*$)/u
function figureType(text:string) {
  if (caption.test(text)) return /^(?:table|表)/iu.test(text) ? 'table' : /^(?:eq|式|公式)/iu.test(text) ? 'equation' : 'figure'
  if (equation.test(text)) return 'equation'
}
type SearchCursor = {source:Source; start:number; query?:string; maxPages:number; offset:number; match:'phrase'|'all'|'any'}
type SearchInput = SourceInput & {page?:number; query?:string; maxPages?:number; cursor?:string; match?:SearchCursor['match']}
function matches(text:string,query:string,match:SearchCursor['match']) {
  const value = normalize(text)
  if (!query || value.includes(query)) return true
  if (match === 'phrase') return false
  const words = query.split(' ')
  return match === 'all' ? words.every(w=>value.includes(w)) : words.some(w=>value.includes(w))
}
async function search(ctx:Context,input:SearchInput,figures:boolean) {
  const kind = figures ? 'figures' : 'find'
  if (input.cursor) checkCursor(input)
  const previous = input.cursor ? recall<SearchCursor>(ctx,kind,input.cursor) : undefined
  const start = previous?.start ?? input.page ?? 1
  const maxPages = previous?.maxPages ?? input.maxPages ?? 24
  const match = previous?.match ?? input.match ?? 'phrase'
  const query = previous?.query ?? normalize(input.query ?? '')
  if (!query && !figures) throw new McpError('INVALID_ARGUMENTS','Supply query or cursor')
  const physical = Array.from({length:maxPages},(_,i)=>start+i)
  const {source,pages,pageCount} = await readSnapshotPages(ctx,previous ? publicInput(previous.source) : input,physical,previous?.source)
  if (!pages.length) throw new McpError('PAGE_OUT_OF_RANGE')
  const batch = evidenceBatch(ctx,source)
  const hits = [], visited:Page[] = []
  let nextCursor:string|undefined, budget = 16000, partial:number|undefined
  const cursor = (page:number,offset:number)=>remember(ctx,kind,{source,start:page,query,maxPages,offset,match} satisfies SearchCursor)
  for (const page of pages) {
    visited.push(page)
    const from = page.page === start ? previous?.offset ?? 0 : 0
    for (let i=from;i<page.paragraphs.length;i++) {
      const row = page.paragraphs[i]
      const candidate = figures ? figureType(row.text) : 'text'
      if (!candidate) continue
      let end = i, text = row.text
      if (!matches(text,query,match)) {
        if (figures || !query || match !== 'phrase') continue
        // A phrase can wrap across several physical lines. Cite each whole line.
        while (end < i+3 && page.paragraphs[end+1] && text.length < 2400 && !matches(text,query,match)) {
          text += '\n' + page.paragraphs[++end].text
        }
        if (!matches(text,query,match) || matches(text.slice(row.text.length),query,match)) continue
      }
      if (hits.length >= 24 || text.length>budget) { nextCursor=cursor(page.page,i); partial=page.page; break }
      budget -= text.length
      const evidenceIds = []
      for (let line=i;line<=end;line++) evidenceIds.push(await batch.issue(page,line))
      hits.push({page:page.page,pageLabel:page.pageLabel,labelSource:page.labelSource,text,kind:candidate,
        ...(evidenceIds.length===1 ? {evidenceId:evidenceIds[0]} : {evidenceIds}),link:pageLink(ctx,source,page.page)})
    }
    if (nextCursor) break
  }
  if (!nextCursor && start+maxPages <= pageCount) nextCursor=cursor(start+maxPages,0)
  await batch.save()
  return {...publicSource(source),sourceType:'pdf-text',pageCount,hits,coverage:coverage(pageCount,visited,'searched',partial),nextCursor,
    ...(figures ? {scope:'Caption and equation candidates only. Use render_pdf_page for visual verification, uncaptioned figures and scans.'} : {})}
}
const searchFields = {
  ...sourceFields, page:pageSchema.optional(), maxPages:z.number().int().min(1).max(64).optional(),
  query:z.string().trim().min(1).max(500).optional(),cursor:tokenSchema.optional(),
}
const find = tool('search_source','Find exact phrases or words in a PDF, including across line breaks. Pass ref + query or cursor alone.',
  z.strictObject({...searchFields,match:z.enum(['phrase','all','any']).optional()}), (ctx,input)=>search(ctx,input,false))
const figures = tool('get_paper_figures','Find figure/table captions and possible equations with PDF evidence. Continue with cursor alone.',
  z.strictObject(searchFields), (ctx,input)=>search(ctx,input,true))

const render = tool('render_pdf_page','Render a full physical PDF page for scans, figures, tables and equations. Set image=false for text fallback.',
  z.strictObject({...sourceFields,page:pageSchema,image:z.boolean().optional()}),async(ctx,input)=>{
    const args = {ref:sourceRef(ctx,input),attachmentKey:input.attachmentKey,page:input.page}
    if (input.image === false) return read.run(ctx,args)
    try {
      const {source,image,page,pageCount} = await withSnapshot(ctx,input,async (source,target)=>{
        const rows = await readAgentPDFPages(ctx.zotero,target,[input.page],ctx.signal,{lineEvidence:true,clip:true})
        const row = rows[0]
        if (!row) throw new McpError('PAGE_OUT_OF_RANGE')
        const page:Page = {page:input.page,pageLabel:row.pageLabel,labelSource:row.hasPageLabel?'pdf':'physical',paragraphs:row.paragraphs,textAvailable:row.textAvailable}
        const image = await renderAgentPDFPage(ctx.zotero,target,input.page,row.pageLabel,ctx.signal)
        return {source,image,page,pageCount:(rows as AgentPDFPageCount).totalPages}
      })
      const batch = evidenceBatch(ctx,source)
      const evidenceId = await batch.issue(page)
      await batch.save()
      return {...publicSource(source),sourceType:'pdf-image',pageCount,page:page.page,pageLabel:page.pageLabel,labelSource:page.labelSource,
        evidenceId,link:pageLink(ctx,source,page.page),textAvailable:page.textAvailable,
        textPreview:page.paragraphs.map(p=>p.text).join('\n').slice(0,1200),
        images:[{data:image.dataUrl.slice(image.dataUrl.indexOf(',')+1),mimeType:image.mimeType}]}
    } catch (error) {
      if (!(error instanceof McpError) || !['PDF_RENDER_UNAVAILABLE','PDF_IMAGE_TOO_LARGE'].includes(error.code)) throw error
      return {...await read.run(ctx,args),imageError:error.code}
    }
  })
type AgentPDFPageCount = {totalPages?:number}
function publicInput(source:Source) { return {ref:source.ref,attachmentKey:source.attachmentKey} }
const evidenceSchema = z.strictObject({evidenceId:z.string().regex(evidencePattern)})
async function verify(ctx:Context,id:string,navigate=false) {
  const result = await verifyEvidence(ctx,id)
  if (navigate) {
    if (!host(ctx).Reader?.open) throw new McpError('NAVIGATION_UNAVAILABLE')
    ctx.check(result.libraryID)
    await navigateDocument(ctx.zotero as DocumentHost,{itemID:result.attachmentID,itemKey:result.attachmentKey,libraryID:result.libraryID,title:'PDF'},
      {pageIndex:result.pageIndex, rects:result.rects})
    ctx.check(result.libraryID)
  }
  return {...publicSource(result),page:result.page,pageLabel:result.pageLabel,labelSource:result.labelSource,link:result.link,
    text:result.text,rects:result.rects,evidenceId:id,opened:navigate,position:result.rects.length?'line':'page'}
}
export const sourceTools:Tool[] = [
  inspect, read, find, figures, render,
  tool('verify_evidence','Revalidate an evidence ID against current permissions, file bytes and position, without opening a Reader.',evidenceSchema,(ctx,input)=>verify(ctx,input.evidenceId)),
  tool('open_evidence','Only when explicitly asked to navigate, revalidate and open a verified passage or physical page in Zotero.',evidenceSchema,(ctx,input)=>verify(ctx,input.evidenceId,true),'navigate'),
]
