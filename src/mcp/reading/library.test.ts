import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { corpus } from '../../../scripts/mcp-semantic-corpus.mjs'
import { rpc } from '../protocol'
import { McpError, type Context } from '../types'
import { libraryTools } from './library'
import type { NativeItem } from './host'

function makeClient(n:number) {
  const papers:NativeItem[] = corpus(n).map((title:string,index:number)=>{
    const fields:Record<string,string> = {
      title,year:String(2000+index%24),DOI:'10.5555/study.'+index,publicationTitle:'Example Biology',
      abstractNote:'Local synthetic research paper '+index,
    }
    return {
      libraryID:1,key:String(index).padStart(8,'0'),id:index+1,itemTypeID:1,isRegularItem:()=>true,
      getField:name=>fields[name],
      getTags:()=>[{tag:index%2?'survey':'trial'}],
      getCreators:()=>[{firstName:'Jane',lastName:'Author-'+index+'-J'}],
    }
  })
  const ctx = {
    zotero:{Items:{getAll:async()=>papers}},
    check:(id?:number)=>{if(id!==undefined && id!==1) throw new McpError('ACCESS_DENIED')},
    libraries:[1],personal:1,scope:'synthetic',id:()=>randomBytes(16).toString('hex'),
  } as Context
  const client={
    valid:()=>true,run:(_name:string,args:Record<string,unknown>)=>libraryTools.find(t=>t.name==='search_library')!.run(ctx,args),
    mark:()=>{},cancel:()=>{},tools:libraryTools,
  }
  return async (n:number)=>{
    const index = (n*97)%papers.length
    const title = papers[index].getField!('title')
    const filters = [
      {query:title},
      {doi:'10.5555/study.'+index},
      {author:'Author-'+index+'-J',journal:'biology',year:2000+index%24},
      {title,tags:[index%2?'survey':'trial']},
    ]
    const args={...filters[n%filters.length],limit:10}
    const body=JSON.stringify({jsonrpc:'2.0',id:n,method:'tools/call',params:{name:'search_library',arguments:args}})
    const start=performance.now()
    const reply=await rpc({headers:{},body},client)
    const serialized=JSON.stringify(reply.json)
    const elapsed=performance.now()-start
    const {structuredContent: result}=JSON.parse(serialized).result
    expect(result.items.some((p:{ref:{key:string}})=>p.ref.key===papers[index].key)).toBe(true)
    expect(result.incompleteLibraries).toEqual([])
    return elapsed
  }
}

describe('Bibliography retrieval through the MCP handler',()=>{
  it('returns expected records from combined filters on a synthetic bilingual corpus',async()=>{
    const query=makeClient(1000)
    for (let i=0;i<4;i++) await query(i)
  })
  // Opt-in for profiling: run this single file with JADENSE_MCP_BENCHMARK=1.
  if (process.env.JADENSE_MCP_BENCHMARK === '1') {
    for (const n of [1000,10000]) it('benchmarks 100 distinct queries at '+n,async()=>{
      const query=makeClient(n)
      const firstMs=await query(0)
      for (let i=1;i<4;i++) await query(i)
      const times=[]
      for (let i=0;i<100;i++) times.push(await query(i))
      times.sort((a,b)=>a-b)
      console.log(JSON.stringify({
        n,requests:times.length,firstMs,p50:times[49],p95:times[94],max:times[99],maxRSSKiB:process.resourceUsage().maxRSS,
        cpu:os.cpus()[0].model,bytesRAM:os.totalmem(),platform:os.platform(),release:os.release(),node:process.version,
      }))
    },180000)
  }
})
