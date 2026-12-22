import { requestHash } from '@/chat/request-hash'
import { AgentPDFError, readAgentPDFPages, type AgentPDFPage, type AgentPDFParagraph, type AgentPDFTarget } from '@/zotero/agent-pdf'
import { McpError, type Context, type Ref } from '../types'
import { attachments, byID, link, lookup, parentID, ref, sourceRef, type SourceInput, type NativeItem } from './host'

type Files = {
  read(path:string, options:{maxBytes:number}): Promise<Uint8Array>
  stat(path:string): Promise<{type:string; size:number}>
  computeHexDigest(path:string, algorithm:'sha256'): Promise<string>
}
type FilePlatform = { IOUtils?: Files }
const fileLimit = 256 * 1024 * 1024
let activeBytes = 0

export type Source = {
  ref: Ref; libraryID: number; itemKey: string; attachmentKey: string
  attachmentID: number; version: string
}
export type Page = {
  page: number; pageLabel:string; labelSource:'pdf'|'physical'
  paragraphs:AgentPDFParagraph[]; textAvailable:boolean
}
type ReadResult = {source: Source; pages: Page[]; pageCount: number}

export async function resolveAttachment(ctx:Context, input:SourceInput): Promise<{paper:NativeItem; file:NativeItem}> {
  const item = await lookup(ctx, sourceRef(ctx,input))
  if (item.isPDFAttachment?.()) {
    const parent = parentID(item)
    const paper = parent ? await byID(ctx, item.libraryID,parent) : item
    if (!paper || (parent && !paper.isRegularItem?.()) || (input.attachmentKey && item.key !== input.attachmentKey)) {
      throw new McpError('PDF_UNAVAILABLE')
    }
    return {paper, file:item}
  }
  if (!item.isRegularItem?.()) throw new McpError('PDF_UNAVAILABLE')
  if (input.attachmentKey) {
    const file = await lookup(ctx, {libraryID:item.libraryID, key:input.attachmentKey})
    if (!file.isPDFAttachment?.() || parentID(file) !== item.id) throw new McpError('PDF_UNAVAILABLE')
    return {paper:item,file}
  }
  const files = (await attachments(ctx,item)).filter(value => value.isPDFAttachment?.())
  if (!files.length) throw new McpError('PDF_UNAVAILABLE', 'Check local file availability in Zotero')
  if (files.length > 1) throw new McpError('MULTIPLE_PDFS', 'Choose an attachmentKey from get_items')
  return {paper:item, file:files[0]}
}

// A live Reader may still be displaying an older file with the same item key.
// Parse an immutable local snapshot and validate the current file again at delivery.
// Never accept a path from a caller, open a Reader or initiate a sync/download.
export async function withSnapshot<T>(ctx: Context, input:SourceInput, use:(source:Source, target:AgentPDFTarget)=>Promise<T>, expected?:Source):Promise<T> {
  const {paper,file} = await resolveAttachment(ctx,input)
  const io = (globalThis as FilePlatform).IOUtils ?? (ctx.zotero.getMainWindow?.() as FilePlatform | undefined)?.IOUtils
  if (!io) throw new McpError('PDF_UNAVAILABLE')
  const identity = {ref:ref(paper), libraryID:file.libraryID, itemKey:paper.key, attachmentKey:file.key, attachmentID:file.id}
  const {libraryID} = identity
  let reserved = 0
  try {
    const path = await file.getFilePathAsync?.()
    if (!path) throw new McpError('PDF_UNAVAILABLE')
    ctx.check(libraryID)
    const info = await io.stat(path)
    if (info.type !== 'regular' || !Number.isSafeInteger(info.size) || info.size < 1) throw new McpError('PDF_UNAVAILABLE')
    if (info.size > fileLimit) throw new McpError('PDF_TOO_LARGE')
    if (activeBytes + info.size > fileLimit) throw new McpError('PDF_BUSY','Retry after the active PDF request finishes')
    reserved = info.size
    activeBytes += reserved
    const bytes = await io.read(path, {maxBytes:reserved + 1})
    ctx.check(libraryID)
    if (bytes.length !== reserved) throw new McpError('PDF_VERSION_CHANGED')
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
    const version = Array.from(new Uint8Array(hash), n=>n.toString(16).padStart(2,'0')).join('')
    const source = {...identity, version}
    if (expected && (expected.version !== version || expected.attachmentID !== source.attachmentID
      || expected.attachmentKey !== source.attachmentKey || expected.itemKey !== source.itemKey || expected.libraryID !== libraryID)) {
      throw new McpError('PDF_VERSION_CHANGED')
    }
    ctx.check(libraryID)
    await ctx.observe?.(source)
    ctx.check(libraryID)
    const result = await use(source, {kind:'upload', name:'snapshot.pdf', bytes})
    ctx.check(libraryID)
    const after = await resolveAttachment(ctx,{ref:source.ref, attachmentKey:source.attachmentKey})
    if (after.file.id !== source.attachmentID || after.paper.id !== paper.id || await after.file.getFilePathAsync?.() !== path
      || await io.computeHexDigest(path,'sha256') !== version) throw new McpError('PDF_VERSION_CHANGED')
    ctx.check(libraryID)
    return result
  } catch (error) {
    ctx.check(libraryID)
    if (error instanceof McpError) throw error
    throw new McpError(error instanceof AgentPDFError ? error.code : 'PDF_UNAVAILABLE')
  } finally {
    activeBytes -= reserved
  }
}

export function publicSource(source:Source) {
  return {ref:source.ref, libraryID:source.libraryID, itemKey:source.itemKey, attachmentKey:source.attachmentKey, version:source.version}
}

export async function readSnapshotPages(ctx:Context, input:SourceInput, pages:readonly number[], expected?:Source, includeLast=0):Promise<ReadResult> {
  return withSnapshot(ctx,input,async (source,target)=>{
    const values = await readAgentPDFPages(ctx.zotero,target,pages,ctx.signal,{lineEvidence:true,clip:true,includeLast}) as AgentPDFPage[] & {totalPages:number}
    return {
      source, pageCount: values.totalPages,
      pages:values.map(row=>({
        page: row.pageIndex + 1, pageLabel:row.pageLabel,
        labelSource:row.hasPageLabel ? 'pdf' as const : 'physical' as const,
        paragraphs:row.paragraphs, textAvailable:row.textAvailable,
      })),
    }
  },expected)
}

export async function readPages(ctx:Context, input:SourceInput, pages:readonly number[]) {
  const result = await readSnapshotPages(ctx, input,pages)
  return {...publicSource(result.source),pageCount:result.pageCount,pages:result.pages}
}

type Address = {page:number; index:number; hash:string}
type EvidenceRecord = {scope:string; source:Source; addresses:Address[]}
export const evidencePattern = /^([a-f0-9]{32})-([0-9]{1,6})$/
const proof = (page:Page, index:number) => requestHash(JSON.stringify([
  page.page, page.pageLabel, page.labelSource, index, page.paragraphs[index]?.text, page.paragraphs[index]?.rects,
]))

// One compact receipt per response. It contains neither excerpts nor paths.
// Page-level evidence never confers permission to create a text highlight.
export function evidenceBatch(ctx:Context, source:Source) {
  const batch = ctx.id()
  const addresses:Address[] = []
  return {
    async issue(page:Page,index=-1) {
      ctx.check(source.libraryID)
      if (index !== -1 && !page.paragraphs[index]) throw new McpError('EVIDENCE_INVALID')
      const hash = await proof(page,index)
      const id = batch + '-' + addresses.length
      addresses.push({page:page.page,index,hash})
      return id
    },
    async save() {
      ctx.check(source.libraryID)
      if (addresses.length) await ctx.store.set<EvidenceRecord>('evidence-' + batch,{scope:ctx.scope,source,addresses})
      ctx.check(source.libraryID)
    },
  }
}

export async function verifyEvidence(ctx:Context, evidenceId:string) {
  ctx.check()
  const match = evidencePattern.exec(evidenceId)
  if (!match) throw new McpError('EVIDENCE_INVALID')
  const record = await ctx.store.get<EvidenceRecord>('evidence-' + match[1])
  if (!record || record.scope !== ctx.scope) throw new McpError('EVIDENCE_INVALID')
  const {source} = record
  ctx.check(source.libraryID)
  const address = record.addresses[Number(match[2])]
  if (!address) throw new McpError('EVIDENCE_INVALID')
  const {pages} = await readSnapshotPages(ctx,{ref:source.ref,attachmentKey:source.attachmentKey},[address.page],source)
  const page = pages[0]
  if (!page || await proof(page,address.index) !== address.hash) throw new McpError('EVIDENCE_CHANGED')
  ctx.check(source.libraryID)
  const row = page.paragraphs[address.index]
  const rects = row?.rects ?? []
  return {...source, pageIndex:page.page-1, page:page.page, pageLabel:page.pageLabel, labelSource:page.labelSource,
    text:row?.text ?? '', rects, link:pageLink(ctx,source,page.page)}
}
export function pageLink(ctx:Context, source:Source, page:number) {
  return link(ctx,{libraryID:source.libraryID,key:source.attachmentKey},page)
}
