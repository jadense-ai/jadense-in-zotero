/** 用户主动下载：无凭据获取公开 PDF，检查重定向与文件签名，再交给原生文件导入。 */
import type { ZoteroLike } from '@/zotero/runtime'
import type { Paper } from './model'
import { fullTexts, publicURL } from './papers'
type PDFHost = ZoteroLike & { Attachments: { importFromFile(input: {file: string; parentItemID: number; title: string; contentType: string}): Promise<unknown> } }
type FileGlobals = { IOUtils?: {write(path: string,bytes: Uint8Array): Promise<unknown>;remove(path: string,options: {ignoreAbsent: boolean}): Promise<unknown>};PathUtils?: {tempDir: string;join(...parts: string[]): string} }
const maxBytes=100*1024*1024
export function isPDF(bytes: Uint8Array) {
  return new TextDecoder('latin1').decode(bytes.slice(0,1024)).trimStart().startsWith('%PDF-')
}
/** 不允许跳转到本机资源，不接受登录页或 HTML 错误页，即使响应声称是 PDF。 */
export async function fetchPDF(url: string,fetcher: typeof fetch): Promise<Uint8Array> {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000)
  try {
    for(let hops=0;hops<6;hops++){
      if(!publicURL(url))throw new Error('Unsafe PDF address')
      const response=await fetcher(url,{credentials:'omit',redirect:'manual',signal:controller.signal})
      if([301,302,303,307,308].includes(response.status)){
        const location=response.headers.get('location');await response.body?.cancel();if(!location)throw new Error('PDF redirect unavailable');url=new URL(location,url).href;continue
      }
      if(!response.ok||Number(response.headers.get('content-length'))>maxBytes)throw new Error('PDF response unavailable')
      if(response.url&&!publicURL(response.url))throw new Error('Unsafe PDF response')
      const chunks: Uint8Array[]=[];let size=0
      if(response.body){const reader=response.body.getReader();try {for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>maxBytes){await reader.cancel();throw new Error('PDF too large')}chunks.push(part.value)}}finally{reader.releaseLock()}}
      else {const bytes=new Uint8Array(await response.arrayBuffer());size=bytes.length;chunks.push(bytes)}
      if(size>maxBytes)throw new Error('PDF too large')
      const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
      if(!isPDF(bytes))throw new Error('Not a PDF')
      return bytes
    }
    throw new Error('Too many PDF redirects')
  }finally{clearTimeout(timer)}
}
export async function downloadPaperPDF(host: ZoteroLike,paper: Paper,parentItemID: number, beforeImport: ()=>void = ()=>{}) {
  const candidates=fullTexts(paper).filter(f=>f.kind==='pdf'),globals=globalThis as unknown as FileGlobals
  if(!candidates.length)return false
  if(!globals.IOUtils||!globals.PathUtils)throw new Error('PDF file storage unavailable')
  const io=globals.IOUtils,paths=globals.PathUtils,win=host.getMainWindow?.(),fetcher=win?.fetch.bind(win)??globalThis.fetch.bind(globalThis)
  for(const candidate of candidates){
    const file=paths.join(paths.tempDir,`jadense-radar-${crypto.randomUUID()}.pdf`)
    let dispatched=false
    try {const bytes=await fetchPDF(candidate.url,fetcher);await io.write(file,bytes);beforeImport();dispatched=true;await (host as PDFHost).Attachments.importFromFile({file,parentItemID,title:paper.title,contentType:'application/pdf'});return true}
    catch(error) { if(dispatched)throw error; /* 只有下载尚未派发原生写入时才尝试其他版本，避免不确定副作用重复。 */ }
    finally {await io.remove(file,{ignoreAbsent:true}).catch(()=>{})}
  }
  throw new Error('PDF download incomplete')
}
