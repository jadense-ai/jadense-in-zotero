import {McpError,type Context} from '../types'
import {dispatch,network} from './access'

type Platform={
  IOUtils:{write(path:string,data:Uint8Array,options:{mode:'create'}):Promise<unknown>; remove(path:string):Promise<void>}
  PathUtils:{tempDir:string;join(...parts:string[]):string}
}
// Only a DOI-resolved, known OA repository URL can be requested. No request
// argument, metadata URL or redirect may select a network destination.
export async function downloadPDF(ctx:Context,doi:string,operationID:string) {
  if(!/^10\.\d{4,9}\/\S+$/i.test(doi)) throw new McpError('INVALID_DOI')
  const url=await dispatch(ctx,'download',operationID+'-resolve',doi,async guard=>{
    const res=await network(ctx,guard)('https://api.openalex.org/works/https://doi.org/'+encodeURIComponent(doi),{signal:ctx.signal})
    if(!res.ok) throw new McpError('REFERENCE_UNAVAILABLE')
    const row=await res.json() as {doi?:string;locations?:{pdf_url?:string;is_oa?:boolean}[]}
    if(row.doi?.toLowerCase()!=='https://doi.org/'+doi.toLowerCase()) throw new McpError('DOI_MISMATCH')
    for(const source of row.locations??[]) {
      if(!source.is_oa||!source.pdf_url) continue
      const u=new URL(source.pdf_url)
      if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port &&
        ['arxiv.org','europepmc.org','pmc.ncbi.nlm.nih.gov','journals.plos.org','www.biorxiv.org','www.medrxiv.org','hal.science','zenodo.org'].includes(u.hostname)) return u.href
    }
    throw new McpError('OA_PDF_UNAVAILABLE')
  })
  const {IOUtils:io,PathUtils:paths}=globalThis as unknown as Platform
  const path=paths.join(paths.tempDir,'jadense-'+ctx.id()+'.pdf')
  const cleanup=async()=>io.remove(path)
  let written=false
  try {
    const completed=await dispatch(ctx,'download',operationID+'-file',url,async guard=>{
      const res=await network(ctx,guard)(url,{signal:ctx.signal})
      const max=64*1024*1024
      if(!res.ok || !res.body || Number(res.headers.get('Content-Length'))>max) throw new McpError('OA_PDF_UNAVAILABLE')
      const reader=res.body.getReader(),chunks:Uint8Array[]=[]
      let total=0
      try {
        while(true) {
          const {done,value}=await reader.read()
          if(done) break
          ctx.check()
          if((total+=value.byteLength)>max) throw new McpError('ATTACHMENT_TOO_LARGE')
          chunks.push(value)
        }
      } finally {await reader.cancel().catch(()=>{})}
      const data=new Uint8Array(total)
      let offset=0
      for(const chunk of chunks) {data.set(chunk,offset);offset+=chunk.length}
      if(new TextDecoder().decode(data.subarray(0,5))!=='%PDF-') throw new McpError('NOT_PDF')
      await guard()
      await io.write(path,data,{mode:'create'})
      written=true
      return true
    })
    if(!completed||!written) throw new McpError('CHECK_PREVIOUS_DOWNLOAD')
    return {path,cleanup}
  } catch(e) {if(written) await cleanup();throw e}
}
