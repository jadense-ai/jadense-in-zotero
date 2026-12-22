import {afterEach,describe,it,expect,vi} from 'vitest'
import {z} from 'zod'
import {Runtime,startMcp} from './runtime'
import {HttpReader} from './http'
import {tool,type Store} from './types'
import {taskTools} from './tasks'
import {libraryTools} from './reading/library'
import {captureTaskSelection,remember,restoreTaskSelection,recall,selectedSources} from './reading/cursor'
import type {Context} from './types'
import {openStore} from './store'
import type {ZoteroLike} from '@/zotero/runtime'

vi.mock('./semantic',()=>({
  semanticTools:[],semanticStatus:()=>({}),stopSemantic:vi.fn(),startSemantic:vi.fn(async()=>{}),refreshSemantic:vi.fn(),
}))
vi.mock('./store',async original=>({...await original<typeof import('./store')>(),openStore:vi.fn()}))
afterEach(()=>vi.restoreAllMocks())

function storeFixture() {
  const rows=new Map<string,unknown>()
  const store:Store={
    async get<T>(k:string){return structuredClone(rows.get(k)) as T},
    async set(k,v){rows.set(k,structuredClone(v))},
    async delete(k){rows.delete(k)},
    async keys(prefix){return [...rows.keys()].filter(k=>k.startsWith(prefix))},
  }
  return {rows,store}
}
const g={groupID:101,libraryID:2,name:'Demo'}
function fixture() {
  const {rows,store}=storeFixture()
  let user=1
  let groups=[g]
  const host={Libraries:{userLibraryID:1},Groups:{getAll:()=>groups},Users:{getCurrentUserID:()=>user}} as unknown as ZoteroLike
  const held=Promise.withResolvers<void>()
  const started=Promise.withResolvers<void>()
  const closed=vi.fn()
  const bind=vi.fn(()=>closed)
  const schema=z.strictObject({})
  const check=tool('sample','',schema,async ctx=>({libraries:ctx.libraries,scope:ctx.scope}))
  const write=tool('edit','',schema,async()=>({}),'write')
  const error=tool('throw_error','',schema,async()=>{throw new Error('Bearer secret /home/private')})
  const slow=tool('slow','',schema,async ctx=>{
    started.resolve()
    await Promise.race([held.promise,new Promise(resolve=>ctx.signal.addEventListener('abort',resolve,{once:true}))])
    ctx.check()
    return {sensitive:true}
  })
  const create=()=>new Runtime(host,store,[check,write,error,slow,...taskTools,...libraryTools],bind)
  const api=create()
  const grant=(full=true)=>api.grant({client:'isolated',full,groups:[2]})
  const request=async(token:string,name='sample',args={},id=1)=>{
    const result=await api.handle({headers:{authorization:'Bearer '+token},
      body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})})
    const response=result.json as {result?:{structuredContent:Record<string,unknown>};error?:{code:number}}|undefined
    return {status:result.status,data:response?.result?.structuredContent,error:response?.error?.code}
  }
  return {api,bind,closed,grant,request,rows,host,started,held,create,store,
    switchOwner(){user++},replaceGroup(){groups=[{...g,groupID:102}]}}
}

describe('listener trust boundary',()=>{
  const base='POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:28767\r\nContent-Type: application/json\r\nAuthorization: Bearer '+'a'.repeat(64)+'\r\n'
  const feed=(extra:string,raw=base)=>new HttpReader(28767).feed(raw+extra+'\r\n\r\n{}')
  it('accepts split UTF-8 and rejects ambiguous, oversized, cross-origin and non-loopback requests',()=>{
    const reader=new HttpReader(28767)
    const payload=Buffer.from('{"query":"文献"}').toString('latin1')
    expect(reader.feed(base+'Content-Length: '+payload.length+'\r\n\r\n'+payload.slice(0,11))).toBeUndefined()
    expect(reader.feed(payload.slice(11))).toMatchObject({body:'{"query":"文献"}'})
    const length='Content-Length: 2'
    for(const attack of ['Transfer-Encoding: chunked','Content-Length: 2',' x: a','Host: 127.0.0.1:28767']) {
      expect(feed(attack+'\r\n'+length)).toEqual({status:400})
    }
    expect(feed('Content-Length: 2097153')).toEqual({status:413})
    expect(feed('Origin: https://localhost\r\n'+length)).toEqual({status:403})
    expect(feed(length,base.replace('127.0.0.1','example.org'))).toEqual({status:403})
    expect(feed(length,base.replace('Bearer','Basic'))).toEqual({status:401})
    expect(feed(length,base.replace('POST','GET'))).toEqual({status:405})
    expect(feed(length,base.replace('/mcp','/mcp?key=x'))).toEqual({status:404})
    expect(feed('X: '+'x'.repeat(16384))).toEqual({status:431})
    const chunked=new HttpReader(28767)
    expect(chunked.feed(base+'Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n1\r')).toBeUndefined()
    expect(chunked.feed('\n}\r\n0\r\n\r\n')).toMatchObject({body:'{}'})
  })
  it('does not issue tokens or leave an orphaned listener on a port conflict or aborted startup',async()=>{
    const {bind,api,grant,host,store}=fixture()
    await api.restore()
    expect(bind).not.toHaveBeenCalled()
    bind.mockImplementationOnce(()=>{throw new Error('address already in use')})
    await expect(grant()).rejects.toMatchObject({code:'PORT_UNAVAILABLE'})
    expect(api.status()).toMatchObject({listening:false,grants:[]})
    const close=vi.fn(async()=>{})
    vi.mocked(openStore).mockResolvedValueOnce({...store,close})
    let active=true
    const opening=startMcp(host,()=>active)
    active=false
    await opening
    expect(close).toHaveBeenCalledOnce()
    expect(host).not.toHaveProperty('__jadenseMcp')
  })
  it('requires modern parameter/header agreement and keeps arbitrary diagnostics private',async()=>{
    const {api,grant,request}=fixture()
    const {token}=await grant()
    const version='2026-07-28'
    const params={name:'sample',arguments:{},_meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{}}}
    const headers={authorization:'Bearer '+token,'mcp-protocol-version':version,'mcp-method':'tools/call','mcp-name':'sample'}
    const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params})
    expect(await api.handle({headers,body})).toMatchObject({status:200,json:{result:{resultType:'complete'}}})
    expect(await api.handle({headers:{...headers,'mcp-name':'edit'},body})).toMatchObject({status:400,json:{error:{code:-32020}}})
    expect(await api.handle({headers:{...headers,'mcp-protocol-version':'2099-12-01'},body})).toMatchObject({status:400,json:{error:{code:-32022}}})
    expect((await request(token,'throw_error')).data).toEqual({error:'TOOL_FAILED'})
    expect(JSON.stringify(api.status())).not.toContain(token)
    await api.stop()
  })
  it('isolates current group membership, owners, read-only jobs, rotations and in-flight deliveries',async()=>{
    const {api,grant,request,rows,create,started,held,replaceGroup,switchOwner}=fixture()
    const a=await grant(),b=await grant(false)
    expect((await request(b.token,'edit')).error).toBe(-32602)
    expect((await request(b.token,'start_task',{name:'edit',input:{}})).data).toMatchObject({error:'ACCESS_DENIED'})
    const work=request(a.token,'slow')
    await started.promise
    await api.change(a.id,'pause')
    held.resolve()
    expect(await work).toMatchObject({status:403,data:undefined})
    expect((await request(b.token)).data?.libraries).toEqual([1,2])
    await api.change(a.id,'resume')
    const token=await api.change(a.id,'rotate')
    expect((await request(a.token)).status).toBe(401)
    expect(JSON.stringify([...rows])).not.toContain(token)
    await api.stop()
    const restarted=create()
    await restarted.restore()
    expect(restarted.status().listening).toBe(true)
    replaceGroup()
    const send=()=>restarted.handle({headers:{authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sample'}})})
    expect(await send()).toMatchObject({json:{result:{structuredContent:{libraries:[1]}}}})
    switchOwner()
    expect((await send()).status).toBe(403)
    await restarted.stop()
  })
  it('serializes a restartable job and drains cancelled work on shutdown',async()=>{
    const {api,grant,request,rows,started,closed}=fixture()
    const {token}=await grant()
    const job=(await request(token,'start_task',{name:'slow',input:{}})).data!
    await started.promise
    await api.stop()
    expect(closed).toHaveBeenCalledOnce()
    expect(rows.get('task_'+job.taskID)).toMatchObject({state:'cancelled'})
  })
  it('keeps a stale settings window from restoring a revoked group',async()=>{
    const {api,grant,request}=fixture()
    const {id,token}=await grant()
    const expectedRevision=api.status().grants[0].revision
    const edit={client:'isolated',full:true,groups:[],expectedRevision}
    await api.change(id,'edit',edit)
    await expect(api.change(id,'edit',{...edit,groups:[2]})).rejects.toMatchObject({code:'CONNECTION_CHANGED'})
    expect((await request(token)).data?.libraries).toEqual([1])
    await api.stop()
  })
  it('validates task collection references in their own namespace',async()=>{
    const {api,grant,request,host}=fixture()
    const folder={libraryID:1,key:'FOLDER01',name:'Demo',id:40,deleted:false}
    Object.assign(host,{Collections:{getByLibrary:()=>[folder]}})
    const {token}=await grant()
    const job=(await request(token,'start_task',{name:'list_collections',input:{libraryID:1}})).data!
    const read=async()=>(await request(token,'get_task',{taskID:job.taskID})).data
    await vi.waitFor(async()=>expect(await read()).toMatchObject({state:'complete',result:{collections:[{ref:{key:folder.key}}]}}))
    folder.deleted=true
    expect(await read()).toMatchObject({error:'COLLECTION_UNAVAILABLE'})
    await api.stop()
  })
  it('reconstructs a private paged selection with a fresh cursor in a new runtime',()=>{
    let seq=0
    const make=()=>({id:()=>String(++seq),scope:'test',zotero:{},check:vi.fn()}) as unknown as Context
    const before=make(),after=make()
    const sources=[{ref:{libraryID:1,key:'PAPERS01'},attachmentKey:'SOURCE01'}]
    const contextId=remember(before,'selection',sources)
    const cursor=remember(before,'items',{offset:30,input:{contextId}})
    const snapshot=captureTaskSelection(before,{cursor})
    const restored=restoreTaskSelection(after,{cursor},structuredClone(snapshot)) as {cursor:string}
    const page=recall<{offset:number;input:{contextId:string}}>(after,'items',restored.cursor)
    expect(page.offset).toBe(30)
    expect(selectedSources(after,page.input.contextId)).toEqual(sources)
    expect(()=>recall(after,'items',cursor)).toThrow()
    expect(()=>selectedSources({...after,scope:'changed'},page.input.contextId)).toThrow()
  })
})
