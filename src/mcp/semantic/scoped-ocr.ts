import type { Context } from '../types'
import { McpError } from '../types'
import { currentVersion, keyOf, type RecordEntry } from './catalog'
import { splitFragments, type Fragment } from './ranking'
import type { SemanticIndex } from './service'

const prefix = (ctx:Context) => 'research_'+ctx.scope+'_'
type Identity = {libraryID:number;attachmentKey:string;version:string}
export const resultKey = (ctx:Context,s:Identity,kind:string,page:number) =>
  prefix(ctx)+[s.libraryID,s.attachmentKey,s.version,kind,page].join('_')

export type OcrPosition = {key:string;part:number}

/**
 * Only inspect results created by this connection under this grant revision. The
 * returned fragments belong to the current request, never to a shared paper or shard.
 */
export async function scopedOcr(ctx:Context, papers:RecordEntry[], index?:SemanticIndex,
  generation?:string, start?:OcrPosition) {
  ctx.check()
  const base=prefix(ctx)
  const ids=await ctx.store.keys(base)
  ctx.check()
  if (!ids.length && !start) return
  const allowed=new Map<string,number>()
  for (const [i,p] of papers.entries()) for (const file of p.attachments) allowed.set(keyOf(file),i)
  const keys=ids.filter(id=>id.startsWith(base) && id.includes('_ocr_')).sort()
  const offset=start ? keys.indexOf(start.key) : 0
  if (offset<0) throw new McpError('CURSOR_INVALID')
  const versions=new Map<string,string|undefined>()
  let examined=0,skipped=0,fragments=0
  let next:OcrPosition|undefined
  let remaining=generation ? 12 : 256
  let vectorFailure:string|undefined
  for (let i=offset;i<keys.length;i++) {
    const key=keys[i]
    const match=/^([1-9]\d*)_([A-Z0-9]{8})_([a-f0-9]{64})_ocr_([1-9]\d{0,5})$/u.exec(key.slice(base.length))
    if (!match) continue
    const libraryID=Number(match[1]),attachmentKey=match[2],version=match[3],page=Number(match[4])
    const file={libraryID,key:attachmentKey}
    const position=allowed.get(keyOf(file))
    if (position===undefined) continue
    const part=i===offset ? start?.part ?? 0 : 0
    if (!remaining || examined>=32 || (versions.size>=8 && !versions.has(keyOf(file)))) {
      next={key,part}
      break
    }
    ctx.check(libraryID)
    const paper=papers[position]
    if (!versions.has(keyOf(file))) {
      const digest=await currentVersion(ctx,paper.ref,file).catch(()=>undefined)
      ctx.check(libraryID)
      versions.set(keyOf(file),digest)
    }
    examined++
    if (versions.get(keyOf(file))!==version) {skipped++;continue}
    const saved=await ctx.store.get<{page:number;text:string}>(key)
    ctx.check(libraryID)
    if (saved?.page!==page || !saved.text || typeof saved.text!=='string') {skipped++;continue}
    const chunks=splitFragments(saved.text)
    const rows:Fragment[]=chunks.slice(part,part+remaining).map((text,j)=>({
      text,source:'ocr',attachmentKey,version,page,part:part+j,
    }))
    if (index && generation && !vectorFailure) {
      try { await index.embedPrivate(ctx,libraryID,rows,generation) }
      catch (error) {ctx.check(libraryID);vectorFailure=error instanceof McpError ? error.code : 'MODEL_UNAVAILABLE'}
    }
    const files=new Map(paper.files)
    const current=files.get(attachmentKey)
    const sheet=current?.version===version ? current : {version,indexed:0,total:page,unavailable:[],rows:[]}
    files.set(attachmentKey,{...sheet,rows:sheet.rows.concat(rows)})
    papers[position]={...paper,files}
    fragments+=rows.length
    remaining-=rows.length
    if (part+rows.length<chunks.length) {
      next={key,part:part+rows.length}
      break
    }
  }
  return {next,coverage:{examined,skipped,fragments,vectorFailure,partial:!!next || !!vectorFailure || !!skipped}}
}
