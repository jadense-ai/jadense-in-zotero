import {z} from 'zod'
import {createOpenAlexProvider,OpenAlexError,type OpenAlexWork} from '@/lineage/openalex'
import {readLineageCredential} from '@/zotero/lineage-credential'
import {normalizeDoi,normalizedTitle} from '@/chat/reference-list'
import {McpError,refSchema,tool} from '../types'
import {bibliography,match,operationID} from '../references'
import {lookup,field,load} from '../reading/host'
import {dispatch,network} from './access'

function identity(work:OpenAlexWork) {
  return {openAlex:work.id,title:work.title,doi:work.doi,year:work.year?.toString(),citedBy:work.citedBy}
}
export const expandGraph=tool('expand_citation_graph',
  'Expand an authorized Zotero paper via OpenAlex. Sends only DOI and public work IDs. Use get_citation_graph first for local evidence.',
  z.strictObject({ref:refSchema,operationID,direction:z.enum(['references','citing','both']).default('both'),
    limit:z.number().int().min(1).max(50).default(15)}),
  async(ctx,input):Promise<Record<string,unknown>>=>{
    const item=await lookup(ctx,input.ref)
    await load(ctx,[item],['itemData'])
    const doi=normalizeDoi(field(item,'DOI'))
    if(!doi) throw new McpError('DOI_REQUIRED')
    const query={doi,limit:input.limit,direction:input.direction}
    const request=<T>(step:string,run:(provider:ReturnType<typeof createOpenAlexProvider>)=>Promise<T>)=>
      dispatch(ctx,'lineage',input.operationID+'_'+step,query,async guard=>{
        const key=await readLineageCredential(ctx.zotero)
        const provider=createOpenAlexProvider({
          isAllowed:()=>{ctx.check();return true},
          apiKey:()=>key,
          fetch:network(ctx,guard,true,false,true),
        })
        try {return await run(provider)}
        catch(error) {
          ctx.check()
          if(error instanceof OpenAlexError) throw new McpError('OPENALEX_'+error.kind.toUpperCase().replaceAll('-','_'))
          throw error
        }
      })
    const [seed]=await request('seed',p=>p.byDOIs([doi],ctx.signal))
    if(!seed) return {ref:input.ref,status:'unresolved',source:'OpenAlex'}
    const title=normalizedTitle(field(item,'title'))
    const base={ref:input.ref,work:identity(seed),source:'OpenAlex'}
    if(title && normalizedTitle(seed.title)!==title) return {...base,status:'version-conflict'}
    const local=await bibliography(ctx)
    const edges=[],coverage=[]
    for(const step of ['references','citing'] as const) {
      if(input.direction!=='both' && step!==input.direction) continue
      try {
        const result=await request(step,async p=>step==='citing'?p.citing(seed.id,input.limit,ctx.signal):{
          works:await p.byIDs(seed.references.slice(0,input.limit),ctx.signal),
          total:seed.references.length,capped:seed.references.length>input.limit,
        })
        for(const row of result.works) {
          const work=identity(row)
          edges.push({from:step==='references'?seed.id:row.id,to:step==='references'?row.id:seed.id,work,library:match(work,local)})
        }
        coverage.push({step,returned:result.works.length,total:result.total,capped:result.capped})
      } catch(e) {
        ctx.check()
        coverage.push({step,error:e instanceof McpError?e.code:'SOURCE_UNAVAILABLE'})
      }
      ctx.progress(coverage.length,input.direction==='both'?2:1)
    }
    return {...base,coverage,edges}
  },'service')
