import {beforeEach,describe,expect,it,vi} from 'vitest'
import {OPENAI_OAUTH_TOKEN_URL} from '@/chat/openai-subscription'
import {referenceTools} from '../references'
import {researchTools} from './research'
import {McpError,type Context} from '../types'
import {approve,dispatch,network,operationState,usageKey} from './access'

const session=vi.hoisted(()=>({account:'demo',endpoint:'https://example.invalid/v1',subscription:false}))
vi.mock('@/zotero/ai-settings',()=>({
  featureModelState:()=>session.subscription?
    {ready:true,route:'subscription',subscription:{provider:'openai',model:'demo'}}:
    {ready:true,route:'byok',config:{protocol:'openai-chat-completions',baseUrl:session.endpoint,apiKey:'synthetic-bearer',maxOutputTokens:100,model:'demo'}},
}))
vi.mock('@/zotero/translation-interface',()=>({readTranslationInterface:()=>({kind:'ai'})}))
vi.mock('@/zotero/subscription-credential',()=>({readSubscriptionCredential:()=>({account:{userId:session.account}})}))
beforeEach(()=>Object.assign(session,{account:'demo',endpoint:'https://example.invalid/v1',subscription:false}))
function setup() {
  const fetcher=vi.fn<typeof fetch>()
  const control=new AbortController()
  const data=new Map<string,unknown>()
  const ctx:Context={
    zotero:{getMainWindow:()=>({fetch:fetcher,DOMParser:class{}}),Items:{getAll:async()=>[]}} as unknown as Context['zotero'],
    libraries:[1],personal:1,scope:'private',connectionID:'a',signal:control.signal,
    check:()=>{if(control.signal.aborted) throw new McpError('ACCESS_DENIED')},
    call:vi.fn(),id:()=>'',fork:vi.fn(),progress:vi.fn(),
    store:{
      async get<T>(k:string){return structuredClone(data.get(k)) as T},
      async set(k,v){data.set(k,structuredClone(v))},
      async delete(k){data.delete(k)},async keys(prefix){return [...data.keys()].filter(k=>k.startsWith(prefix))},
    },
  }
  const call=(name:string,input:unknown)=>[...referenceTools,...researchTools].find(tool=>tool.name===name)!.run(ctx,input)
  return {ctx,call,fetcher,data,control}
}
describe('authorized service dispatch',()=>{
  it('does not send without consent, with changed destinations or after an account change',async()=>{
    const {ctx,fetcher}=setup()
    const send=()=>dispatch(ctx,'analysis','paper',{page:1},guard=>network(ctx,guard)(session.endpoint))
    await expect(send()).rejects.toMatchObject({code:'SERVICE_NOT_AUTHORIZED'})
    ctx.policy=await approve(ctx.zotero,{analysis:2})
    session.endpoint='https://different.invalid/v1'
    await expect(send()).rejects.toMatchObject({code:'SERVICE_CHANGED'})
    session.subscription=true
    ctx.policy=await approve(ctx.zotero,{analysis:2})
    session.account='different'
    await expect(send()).rejects.toMatchObject({code:'SERVICE_CHANGED'})
    session.account=''
    await expect(approve(ctx.zotero,{analysis:2})).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'})
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('checks live authorization after reservation, immediately before actual fetch',async()=>{
    const {ctx,fetcher,control}=setup()
    ctx.policy=await approve(ctx.zotero,{analysis:3})
    const attempt=dispatch(ctx,'analysis','before',{},async guard=>{
      control.abort()
      return network(ctx,guard)(session.endpoint)
    })
    await expect(attempt).rejects.toMatchObject({code:'ACCESS_DENIED'})
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('allows one refresh and one model POST and refuses implicit provider retries',async()=>{
    const {ctx,fetcher}=setup()
    fetcher.mockImplementation(async()=>Response.json({}))
    const send=network(ctx,async()=>ctx.check(),false,true)
    await send(OPENAI_OAUTH_TOKEN_URL,{method:'POST'})
    await send(session.endpoint,{method:'POST'})
    await expect(send(session.endpoint,{method:'POST'})).rejects.toMatchObject({code:'RETRY_BLOCKED'})
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('does not double-dispatch concurrent or interrupted operations and preserves the daily ceiling',async()=>{
    const {ctx,data}=setup()
    ctx.policy=await approve(ctx.zotero,{analysis:3})
    const ready=Promise.withResolvers<void>(),release=Promise.withResolvers<void>()
    const send=vi.fn(async()=>{ready.resolve();await release.promise;return {text:'ok'}})
    const run=(v=1)=>dispatch(ctx,'analysis','job',{v},send)
    const pending=run()
    await ready.promise
    await expect(run()).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'})
    expect((await operationState(ctx,'analysis','job')).state).toBe('running')
    release.resolve()
    await pending
    await expect(run()).resolves.toEqual({text:'ok'})
    await expect(run(2)).rejects.toMatchObject({code:'OPERATION_CONFLICT'})
    expect(send).toHaveBeenCalledOnce()
    await expect(dispatch(ctx,'analysis','timeout',{},async()=>{throw new Error('payment uncertain')})).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'})
    await expect(dispatch({...ctx},'analysis','timeout',{},send)).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'})
    expect((await operationState(ctx,'analysis','timeout')).state).toBe('unknown')
    await expect(dispatch(ctx,'analysis','large',{},send,2)).rejects.toMatchObject({code:'USAGE_LIMIT'})
    expect(data.get(usageKey('a','analysis'))).toBe(2)
    await expect(operationState({...ctx,scope:'other'},'analysis','job')).rejects.toMatchObject({code:'OPERATION_UNAVAILABLE'})
    await expect(dispatch({...ctx,connectionID:'b'},'analysis','job',{v:1},send)).resolves.toEqual({text:'ok'})
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('recovers an existing OCR batch with GET only, without another reservation',async()=>{
    const {ctx,fetcher,data}=setup()
    const engine=await import('@/zotero/cloud-ocr-config')
    vi.spyOn(engine,'ocrEngine').mockReturnValue('local')
    ctx.policy=await approve(ctx.zotero,{ocr:1})
    await expect(dispatch(ctx,'ocr','pdf_1',{},async(_,id)=>{
      await ctx.store.set('ocr_batch_'+id,{batch:'remote-id'})
      throw new Error('network')
    })).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'})
    fetcher.mockResolvedValue(Response.json({complete:true}))
    await dispatch(ctx,'ocr','pdf_1',{},async(guard,_,batch)=>{
      expect(batch).toBe('remote-id')
      const read=network(ctx,guard,true,false,true)
      await expect(read(session.endpoint,{method:'POST'})).rejects.toMatchObject({code:'RETRY_BLOCKED'})
      return (await read(session.endpoint)).json()
    },1,true)
    expect(data.get(usageKey('a','ocr'))).toBe(1)
    expect(fetcher).toHaveBeenCalledOnce()
    vi.restoreAllMocks()
  })
  it('reports provider reconciliation after OCR uncertainty without returning raw service data',async()=>{
    const {ctx,call}=setup()
    const engine=await import('@/zotero/cloud-ocr-config')
    vi.spyOn(engine,'ocrEngine').mockReturnValue('local')
    ctx.policy=await approve(ctx.zotero,{ocr:2})
    await expect(dispatch(ctx,'ocr','verify_1',{},async()=>{
      throw Object.assign(new Error('private service failure'),{ocrStatus:{status:'completed',billingStatus:'reconciliation_required'}})
    })).rejects.toMatchObject({code:'OUTCOME_UNKNOWN'})
    const first=await call('get_service_status',{service:'ocr',operationID:'verify_1'})
    expect(first).toEqual({state:'unknown',resubmit:false,providerStatus:'completed',billing:'reconciliation_required'})
    await dispatch(ctx,'ocr','verify_2',{},async()=>({billing:'settled',text:'private paper'}))
    const second=await call('get_service_status',{service:'ocr',operationID:'verify_2'})
    expect(second).toEqual({state:'complete',resubmit:false,billing:'settled'})
    vi.restoreAllMocks()
  })
  it('reuses authorized translation, analysis, review and local OCR without a second model call',async()=>{
    const {ctx,call,fetcher,data}=setup()
    const evidence=await import('../reading/evidence')
    const pdf=await import('@/zotero/agent-pdf')
    const local=await import('@/zotero/local-ocr')
    const cloud=await import('@/zotero/cloud-ocr-config')
    const ref={libraryID:1,key:'AAAA0001'}
    const source={ref,libraryID:1,itemKey:ref.key,attachmentKey:'BBBB0002',attachmentID:2,version:'test'}
    vi.spyOn(evidence,'readSnapshotPages').mockResolvedValue({source,pages:[{paragraphs:[{text:'Sample size 135.'}]}]} as never)
    vi.spyOn(evidence,'withSnapshot').mockImplementation(async(_,__,use)=>use(source,{} as never))
    vi.spyOn(pdf,'inspectAgentPDF').mockResolvedValue({pageCount:1} as never)
    vi.spyOn(cloud,'ocrEngine').mockReturnValue('local')
    const ocr=vi.spyOn(local,'readOCRDocument').mockResolvedValue({pages:[{pageIndex:0,paragraphs:[{text:'scan'}]}]} as never)
    fetcher.mockImplementation(async()=>new Response('data: {"choices":[{"delta":{"content":"derived"},"finish_reason":"stop"}]}\n\n',{headers:{'content-type':'text/event-stream'}}))
    ctx.policy=await approve(ctx.zotero,{analysis:1,translation:1,review:1,ocr:1})
    for(const action of ['translation','analysis','review','ocr']) {
      const input={ref,operationID:'one',action,pages:[1]}
      const result=await call('run_research',input)
      expect(result).toMatchObject({sourceType:action,results:[{page:1,text:action==='ocr'?'scan':'derived'}]})
      await expect(call('run_research',input)).resolves.toEqual(result)
    }
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(ocr).toHaveBeenCalledOnce()
    expect(JSON.stringify([...data])).not.toContain('synthetic-bearer')
    vi.restoreAllMocks()
  })
  it('handles exact DOI, mismatch, upstream limit, missing ISBN and missing service as separate outcomes',async()=>{
    const {call,ctx,fetcher}=setup()
    const doi='10.5555/0180',title='Synthetic biology survey'
    const rows={operationID:'fixture',references:[{doi,title},{doi,title:'Other study'},{doi},{doi}]}
    await call('verify_references',rows)
    expect(fetcher).not.toHaveBeenCalled()
    ctx.policy=await approve(ctx.zotero,{crossref:4,openlibrary:1})
    const paper={message:{title:[title],DOI:doi,type:'journal-article',published:{'date-parts':[[2024]]}}}
    fetcher.mockResolvedValueOnce(Response.json(paper)).mockResolvedValueOnce(Response.json(paper))
      .mockResolvedValueOnce(new Response(null,{status:429})).mockResolvedValueOnce(new Response(null,{status:404}))
      .mockResolvedValueOnce(Response.json({}))
    const out=await call('verify_references',rows)
    expect(out.results).toMatchObject([{status:'verified'},{status:'version-conflict'},{error:'RATE_LIMIT'},{status:'missing'}])
    await expect(call('resolve_import',{isbn:'9780306406157',operationID:'book'})).rejects.toMatchObject({code:'ISBN_UNAVAILABLE'})
    expect(fetcher).toHaveBeenCalledTimes(5)
  })
  it('expands only the requested DOI with separate reference and citing records',async()=>{
    const {ctx,call,fetcher}=setup()
    const ref={libraryID:1,key:'SYNTH001'}
    const doi='10.5555/1234567'
    Object.assign(ctx.zotero.Items!,{getByLibraryAndKeyAsync:async()=>({...ref,id:1,getField:(key:string)=>key==='DOI'?doi:'Synthetic gas'})})
    const input={ref,operationID:'lineage'}
    await expect(call('expand_citation_graph',input)).rejects.toMatchObject({code:'SERVICE_NOT_AUTHORIZED'})
    expect(fetcher).not.toHaveBeenCalled()
    ctx.policy=await approve(ctx.zotero,{lineage:3})
    const result=(id:number,more={})=>Response.json({meta:{count:1},results:[{id:'https://openalex.org/W'+id,display_name:'Synthetic gas',...more}]})
    fetcher.mockResolvedValueOnce(result(1,{doi:'https://doi.org/'+doi,referenced_works:['https://openalex.org/W2']}))
      .mockResolvedValueOnce(result(2)).mockResolvedValueOnce(result(3))
    const graph=await call('expand_citation_graph',input)
    expect(graph.edges).toMatchObject([{from:'W1',to:'W2'},{from:'W3',to:'W1'}])
    await call('expand_citation_graph',input)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it('filters date-only preprint feeds before truncation and retains item type on partial failure',async()=>{
    const {ctx,call}=setup()
    const provider=await import('@/literature-tracking/source-search')
    const row={itemType:'preprint',published:'2025-05-31T13:10:20Z',title:'Optics',authors:[],abstract:''}
    vi.spyOn(provider,'fetchSourcePage').mockResolvedValueOnce({total:3,received:3,
      papers:[{...row,title:'Statistics'},{...row,published:'2024-01-01'},row]} as never).mockRejectedValueOnce(new Error('timeout'))
    ctx.policy=await approve(ctx.zotero,{frontier:2})
    const result=await call('search_frontier',{operationID:'fresh',keywords:'optics',from:'2025-05-01',to:'2025-05-31',
      sources:['biorxiv','pubmed'],limit:1})
    expect(result.results).toMatchObject([{matchedOnPage:1,papers:[{metadata:{itemType:'preprint',title:'Optics'}}]},{error:'OUTCOME_UNKNOWN'}])
    vi.restoreAllMocks()
  })
})
