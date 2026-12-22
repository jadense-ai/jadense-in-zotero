import { DocumentStore, type DocumentTask } from '@/zotero/document-store'
import type { Context, Ref } from '../types'
import { McpError } from '../types'
import { available, byID, field, host, load, lookup, parentID, pause, ref, type NativeItem } from '../reading/host'
import { readSnapshotPages, type Source } from '../reading/evidence'
import { splitFragments, type Fragment, type Paper, type Sheet } from './ranking'

type Attachment=Ref & {itemID?:number;modified?:string}
export type RecordEntry = Paper & { language: string; priority: number; attachments: Attachment[]; missing: number }
export type Unavailable={ref:Ref;error:string}
export const keyOf = (target: Ref) => target.libraryID + '_' + target.key
export const description = (item: NativeItem) => [field(item,'title'),field(item,'abstractNote')].filter(Boolean).join('\n').slice(0,5000)
export const same = (a: Ref,b: Ref) => a.libraryID === b.libraryID && a.key === b.key
export function isPaper(item: NativeItem) { return item.isRegularItem?.() || item.isPDFAttachment?.() }

async function specified(ctx:Context,refs:Ref[],unavailable:Unavailable[]) {
  const result:NativeItem[]=[]
  for (let i=0;i<refs.length;i+=32) {
    const entries=await Promise.all(refs.slice(i,i+32).map(async target=>{
      try {
        const item=await lookup(ctx,target)
        if (!isPaper(item)) throw new McpError('ITEM_UNAVAILABLE')
        return item
      } catch (error) {
        ctx.check(target.libraryID)
        unavailable.push({ref:target,error:error instanceof McpError ? error.code : 'ITEM_UNAVAILABLE'})
      }
    }))
    for (const item of entries) if (item) result.push(item)
    if (i+32<refs.length) await pause()
  }
  return result
}

export async function catalog(ctx: Context, libraries: readonly number[], refs?: Ref[],unavailable:Unavailable[]=[]) {
  const output = new Map<string,RecordEntry>()
  const active = new Set((host(ctx).getActiveZoteroPane?.()?.getSelectedItems?.() ?? [])
    .filter(item => available(ctx,item)).map(item => item.id))
  for (const reader of host(ctx).Reader?._readers ?? []) active.add(reader.itemID)
  for (const libraryID of libraries) {
    ctx.check(libraryID)
    const selected = refs?.filter(r => r.libraryID === libraryID)
    const all = selected ? await specified(ctx,selected,unavailable) : await host(ctx).Items?.getAll?.(libraryID,true,false)
    ctx.check(libraryID)
    if (!all) throw new McpError('LIBRARY_UNAVAILABLE')
    const papers = all.filter(item => available(ctx,item,libraryID) && isPaper(item))
    for (let i = 0; i < papers.length; i += 200) {
      const batch = papers.slice(i,i+200)
      await load(ctx,batch,['itemData','childItems'])
      for (const item of batch) {
        const files = []
        let priority = active.has(item.id) ? Number.MAX_SAFE_INTEGER : 0
        const ids = item.isPDFAttachment?.() ? [item.id] : item.getAttachments?.() ?? []
        for (const id of ids) {
          const file = host(ctx).Items?.get?.(id) ?? await byID(ctx,libraryID,id)
          if (!available(ctx,file,libraryID) || !file.isPDFAttachment?.() || (file.id !== item.id && parentID(file) !== item.id)) continue
          files.push({...ref(file),itemID:file.id,modified:file.dateModified})
          if (active.has(id)) priority = Number.MAX_SAFE_INTEGER
          else try { priority = Math.max(priority,Number(file.getItemLastRead?.() || 0)) } catch { /* Older Zotero versions. */ }
        }
        const text = description(item)
        let related: string[] = []
        try { related = (item as NativeItem & {relatedItems?: string[]}).relatedItems ?? [] } catch { /* Missing relation data. */ }
        output.set(keyOf(item), {
          ref:ref(item), title:field(item,'title').slice(0,600), priority, language:field(item,'language').toLowerCase(),
          metadata:{ text,source:'metadata' }, files:new Map(), attachments:files, related, missing:0,
        })
      }
      if (i + 200 < papers.length) await pause()
    }
  }
  ctx.check()
  return output
}

async function locate(ctx: Context,paper:Ref,file:Ref) {
  ctx.check(file.libraryID)
  if (paper.libraryID !== file.libraryID) throw new McpError('ACCESS_DENIED')
  const item = await lookup(ctx,file)
  if (!item.isPDFAttachment?.() || (!same(paper,file) && parentID(item) !== (await lookup(ctx,paper)).id)) throw new McpError('PDF_UNAVAILABLE')
  const path = await item.getFilePathAsync?.()
  ctx.check(file.libraryID)
  if (!path) throw new McpError('PDF_UNAVAILABLE')
  type IO = { IOUtils?: {
    computeHexDigest(path: string, algorithm:'sha256'): Promise<string>
    stat?(path:string):Promise<{size:number;lastModified:number}>
  } }
  const io = (globalThis as IO).IOUtils ?? (ctx.zotero.getMainWindow?.() as IO)?.IOUtils
  if (!io) throw new McpError('PDF_UNAVAILABLE')
  return {io,path,id:item.id}
}

/** A cheap idle refresh hint. Every delivered excerpt still requires currentVersion(). */
export async function fileStamp(ctx: Context,paper:Ref,file:Ref) {
  const {io,path,id}=await locate(ctx,paper,file)
  const stat=await io.stat?.(path)
  ctx.check(file.libraryID)
  if (!stat || !Number.isSafeInteger(stat.size) || !Number.isSafeInteger(stat.lastModified)) return
  return [id,stat.size,stat.lastModified].join('-')
}

export async function currentVersion(ctx: Context,paper:Ref,file:Ref) {
  const {io,path}=await locate(ctx,paper,file)
  const version = await io.computeHexDigest(path,'sha256')
  ctx.check(file.libraryID)
  return version
}

/** Reuse saved OCR only for the same attachment, parent library, and file modification time. */
export class OcrCatalog {
  private store = new DocumentStore()
  private tasks?: DocumentTask[]
  async pages(ctx: Context, source: Source) {
    const {libraryID,attachmentKey:key,attachmentID} = source
    const item = await lookup(ctx,{ libraryID,key })
    const modified = await item.attachmentModificationTime
    ctx.check(libraryID)
    if (!modified) return
    this.tasks ??= await this.store.list()
    for (const task of this.tasks) {
      if (task.kind !== 'extraction' || (task.status!=='complete' && task.status!=='partial')
          || task.source.itemID !== attachmentID || task.source.itemKey !== key
          || task.source.libraryID !== libraryID || task.source.modificationTime !== modified) continue
      ctx.check(libraryID)
      const saved = await this.store.extraction(task.id)
      ctx.check(libraryID)
      if (saved?.ocr || saved?.ocrVersion) return saved.pages
    }
  }
}

export async function scanPages(ctx: Context, paper: Ref, file: Ref, start: number, ocr: OcrCatalog, count = 8) {
  const data = await readSnapshotPages(ctx,{ref:paper,attachmentKey:file.key},Array.from({length:count},(_,i)=>start+i))
  const {version,attachmentKey} = data.source
  if (!data.pages.length || data.pages.some((p,i)=>p.page!==start+i)) throw new McpError('PDF_PAGE_UNAVAILABLE')
  const fallback = data.pages.some(p => !p.textAvailable) ? await ocr.pages(ctx,data.source).catch(() => undefined) : undefined
  ctx.check(paper.libraryID)
  const rows: Fragment[] = [], unavailable: number[] = []
  for (const p of data.pages) {
    const cached = fallback?.find(row=>row.pageIndex===p.page-1)
    const original = p.paragraphs.map(row=>row.text).join('\n').trim()
    const text = original || cached?.paragraphs.map(row=>row.text).join('\n').trim()
    if (!text) { unavailable.push(p.page); continue }
    const parts = splitFragments(text)
    for (const [part,text] of parts.entries()) {
      rows.push({text,source:original?'pdf':'ocr',version,attachmentKey,page:p.page,
        pageLabel:p.labelSource==='pdf'?p.pageLabel:undefined,part})
    }
  }
  const stamp=await fileStamp(ctx,paper,file).catch(()=>undefined)
  ctx.check(file.libraryID)
  const sheet: Sheet = {version,rows,total:data.pageCount,indexed:start-1+data.pages.length,unavailable,stamp}
  return sheet
}
