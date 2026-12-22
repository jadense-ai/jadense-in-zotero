import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from '@/zotero/runtime'
import { DocumentStore, type DocumentTask } from '@/zotero/document-store'
import { McpError, type Store, type Context } from '../types'
import type { NativeItem } from '../reading/host'
import { remember } from '../reading/cursor'
import * as evidence from '../reading/evidence'
import { OcrCatalog, scanPages } from './catalog'
import { searchTools } from './search'
import { resultKey } from './scoped-ocr'
import { SemanticIndex } from './service'
import { LoopbackEngine, reserveDisk, verifyPart } from './model'
import { quantize, scorer, splitFragments, type Paper } from './ranking'
import { Shards } from './storage'

const running:SemanticIndex[] = []
afterEach(()=>{
  for (const index of running.splice(0)) index.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function paper(libraryID:number, key:string,title:string):NativeItem {
  return {libraryID,key,id:libraryID*1000+Number(key.at(-1)),itemTypeID:1,
    isRegularItem:()=>true, getField:name=>name==='title'?title:'', getAttachments:()=>[]}
}
function fixture() {
  const items = [
    paper(1,'SHARED01','Marine biology'),
    paper(1,'SHARED02','Solar cells'),
    paper(2,'SHARED01','Alpha private library'),
    paper(3,'SHARED01','Beta private library'),
  ]
  const disk = new Map<string,unknown>()
  const store:Store = {
    async get<T>(key:string){ return structuredClone(disk.get(key)) as T|undefined },
    async set(key,value) { disk.set(key,JSON.parse(JSON.stringify(value))) },
    async keys(prefix){ return Array.from(disk.keys()).filter(k=>k.startsWith(prefix)) },
    async delete(key){disk.delete(key)},
  }
  const sent:string[][] = []
  const state = {owner:1, libraries:[1,2,3], dimensions:3, fail:false, mutate:false}
  const fetch = vi.fn(async (url:string,init:RequestInit)=>{
    const input = JSON.parse(init.body as string).input as string[]
    expect(init.redirect).toBe('error')
    expect(init.credentials).toBe('omit')
    if (state.fail) return new Response(null,{status:503})
    sent.push(input)
    const embeddings = input.map(text=>{
      const result=Array.from({length:state.dimensions},()=>0)
      const index = state.mutate || /solar|太阳能/i.test(text) ? 1 : /private/.test(text) ? 2 : 0
      result[index]=1
      return result
    })
    const data = embeddings.map((embedding,index)=>({embedding,index})).reverse()
    return Response.json(url.endsWith('/v1/embeddings')?{data}:{embeddings})
  })
  const host = {
    Libraries:{userLibraryID:1}, Users:{getCurrentUserID:()=>state.owner},
    Items:{
      getAll:(lib:number)=>items.filter(i=>i.libraryID===lib&&!i.deleted),
      getByLibraryAndKeyAsync:async(lib:number,key:string)=>items.find(i=>i.libraryID===lib&&i.key===key),
    },
    getMainWindow:()=>({fetch,atob,btoa,crypto}),
  } as unknown as ZoteroLike
  const create = async()=>{
    const index=new SemanticIndex(host,store,()=>state.libraries)
    running.push(index)
    await index.start()
    return index
  }
  let counter=0
  const ctx = (libraries:number[],scope:string='a'): Context => ({
    zotero:host,store,libraries,scope,personal:1,signal:new AbortController().signal,connectionID:scope,
    call:async()=>({edges:[]}),fork:async()=>({}),progress:()=>{},id:()=>String(++counter).padStart(32,'0'),
    check(id) { if (id && (!libraries.includes(id) || !state.libraries.includes(id))) throw new McpError('ACCESS_DENIED') },
  })
  const connect = (index:SemanticIndex|undefined,context:Context) => {
    const tools = searchTools(()=>index?.current()?index:undefined)
    return async (name:string,input:Record<string,unknown>)=>tools.find(t=>t.name===name)!.run(context,input)
  }
  const setup = async()=>{
    const index = await create()
    await index.control('configure',{provider:'ollama',model:'local'})
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    return index
  }
  return {items,ctx,connect,create,setup,sent,disk,state,host,fetch}
}

describe('scope first retrieval',()=>{
  it('keeps available hits when one explicitly targeted paper has been removed',async()=>{
    const f=fixture()
    f.items[0].deleted=true
    const refs=[{libraryID:1,key:'SHARED01'},{libraryID:1,key:'SHARED02'}]
    expect(await f.connect(undefined,f.ctx([1]))('semantic_search',{query:'Solar',refs})).toMatchObject({
      hits:[{ref:refs[1]}],unavailable:[{ref:refs[0],error:'ITEM_UNAVAILABLE'}],
    })
  })
  it('does not use any model before opt-in and validates restricted status and cursors',async()=>{
    const f=fixture()
    const read=f.connect(undefined,f.ctx([1,2]))
    const other=f.connect(undefined,f.ctx([1,3],'b'))
    const response = await read('semantic_search',{query:'private library'})
    expect(response.hits).toMatchObject([{ref:{libraryID:2,key:'SHARED01'}}])
    expect(f.sent).toHaveLength(0)
    await expect(read('get_index_status',{libraryID:3})).rejects.toMatchObject({code:'ACCESS_DENIED'})
    const page=await read('semantic_search',{query:'marine solar',limit:1})
    expect(page.nextCursor).toBeTruthy()
    await expect(other('semantic_search',{cursor:page.nextCursor})).rejects.toMatchObject({code:'CURSOR_INVALID'})
  })
  it('restricts metadata, counts and same-key hits, and rechecks live records at delivery',async()=>{
    const f=fixture()
    const index=await f.setup()
    const a=f.connect(index,f.ctx([1,2]))
    const b=f.connect(index,f.ctx([1,3],'b'))
    expect(await a('get_index_status',{})).toMatchObject({indexed:3,total:3})
    const first=await a('semantic_search',{query:'太阳能',limit:1})
    expect(first.hits).toMatchObject([{ref:{libraryID:1,key:'SHARED02'}}])
    const query={query:'private',mode:'keyword'}
    expect((await a('semantic_search',query)).hits).toMatchObject([{ref:{libraryID:2}}])
    expect((await b('semantic_search',query)).hits).toMatchObject([{ref:{libraryID:3}}])
    await expect(a('semantic_search',{query:'secret',refs:[{libraryID:3,key:'SHARED01'}]})).rejects.toMatchObject({code:'ACCESS_DENIED'})
    f.state.libraries=[1,3]
    index.refresh()
    expect(index.summary([1,2]).total).toBe(2)
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    f.items[3].deleted=true
    const stale=await b('semantic_search',query)
    expect(stale.hits).toEqual([])
    expect(stale.invalid).toEqual([{libraryID:3,key:'SHARED01'}])
  })
  it('uses verified local citation edges and filters unauthorized targets',async()=>{
    const f=fixture(),ctx=f.ctx([1,2])
    ctx.call=async()=>({edges:[{to:{libraryID:2,key:'SHARED01'},source:'pdf-tail'},{to:{libraryID:3,key:'SHARED01'},source:'pdf-tail'}]})
    const r=await f.connect(undefined,ctx)('get_related_papers',{ref:{libraryID:1,key:'SHARED01'}})
    expect(r.hits).toMatchObject([{ref:{libraryID:2,key:'SHARED01'},reasons:['cited:pdf-tail']}])
  })
  it('does not return text when a cached attachment is replaced',async()=>{
    const f=fixture()
    const index=await f.setup()
    const file={...paper(1,'PDFTEST1','PDF'),parentID:1001,isRegularItem:()=>false,isPDFAttachment:()=>true,getFilePathAsync:async()=>'/fixture'}
    f.items.push(file)
    const p=index.papers.get('1_SHARED01')!
    p.attachments.push({libraryID:1,key:file.key})
    p.files.set(file.key,{version:'old',indexed:1,total:1,unavailable:[],rows:[{
      source:'pdf',text:'A special sample size of 350.',version:'old',page:1,attachmentKey:file.key,
    }]})
    vi.stubGlobal('IOUtils',{computeHexDigest:async()=>'new'})
    const result = await f.connect(index,f.ctx([1]))('search_fulltext',{query:'sample size',phrase:true})
    expect(result.hits).toEqual([])
    expect(result.invalid).toHaveLength(1)
    expect(p.files.has(file.key)).toBe(false)
  })
  it('filters indexed PDF versions before ranking without mutating the shared index',async()=>{
    const f=fixture(),index=await f.setup(),ctx=f.ctx([1])
    const parent=index.papers.get('1_SHARED01')!
    const keys=['PDFTEST4','PDFTEST5']
    for (const key of keys) {
      f.items.push({...paper(1,key,'PDF'),parentID:1001,isRegularItem:()=>false,isPDFAttachment:()=>true,getFilePathAsync:async()=>key})
      parent.attachments.push({libraryID:1,key})
      parent.files.set(key,{version:key,indexed:1,total:1,unavailable:[],rows:[{
        source:'pdf',text:key===keys[0]?'First edition':'Revised',version:key,page:1,attachmentKey:key,
      }]})
    }
    vi.stubGlobal('IOUtils',{computeHexDigest:async(path:string)=>path})
    const contextId=remember(ctx,'selection',[{ref:parent.ref,attachmentKey:keys[0]}])
    const read=f.connect(index,ctx)
    expect(await read('semantic_search',{contextId,query:'Revised',mode:'keyword'})).toMatchObject({hits:[],coverage:{attachments:1}})
    expect(await read('search_fulltext',{contextId,query:'Revised'})).toMatchObject({hits:[],coverage:{attachments:1}})
    expect(await read('search_fulltext',{contextId,query:'First'})).toMatchObject({hits:[{attachmentKey:keys[0]}]})
    expect(await read('search_fulltext',{refs:[parent.ref],query:'Revised'})).toMatchObject({hits:[{attachmentKey:keys[1]}]})
  })
  it('searches MCP OCR only inside the originating grant, model and current attachment version',async()=>{
    const f=fixture(),index=await f.setup(),ctx=f.ctx([1]),other=f.ctx([1],'b')
    ctx.policy=other.policy={ocr:{signature:'synthetic',limit:2}}
    const source={libraryID:1,attachmentKey:'PDFTEST7',version:'a'.repeat(64)}
    const parent=index.papers.get('1_SHARED01')!
    const attachment=source.attachmentKey
    f.items.push({...paper(1,attachment,'PDF'),parentID:1001,isRegularItem:()=>false,isPDFAttachment:()=>true,getFilePathAsync:async()=>attachment})
    parent.attachments.push({libraryID:1,key:attachment})
    parent.files.set(attachment,{version:source.version,total:2,indexed:2,unavailable:[1,2],rows:[]})
    let digest=source.version
    vi.stubGlobal('IOUtils',{computeHexDigest:async()=>digest})
    f.disk.set(resultKey(ctx,source,'ocr',1),{page:1,text:'Solar exposure N = 125'})
    f.disk.set(resultKey(ctx,{...source,libraryID:2},'ocr',2),{page:2,text:'Solar private N = 111'})
    const read=f.connect(index,ctx),unrelated=f.connect(index,other)
    const refs=[parent.ref]
    const args={query:'N = 125',phrase:true,refs}
    expect(await read('search_fulltext',args)).toMatchObject({hits:[{source:'ocr',page:1}],scopedOCR:{examined:1}})
    expect((await unrelated('search_fulltext',args)).hits).toEqual([])
    const semantic={query:'太阳能',mode:'semantic',refs}
    for (let i=0;i<2;i++) {
      expect((await read('semantic_search',semantic)).hits).toMatchObject([{source:'ocr',page:1,reasons:['semantic']}])
    }
    expect(f.sent.flat().filter(t=>t.includes('N ='))).toEqual(['Solar exposure N = 125'])
    expect((await unrelated('semantic_search',semantic)).hits).toEqual([])
    expect(parent.files.get(attachment)?.rows).toEqual([])
    digest='b'.repeat(64)
    expect(await read('search_fulltext',args)).toMatchObject({hits:[],scopedOCR:{skipped:1}})
    digest=source.version
    ctx.scope='new-grant'
    expect((await read('search_fulltext',args)).hits).toEqual([])
  })
  it('reuses only current OCR data and reports the unrecognized pages without launching services',async()=>{
    const f=fixture(),ctx=f.ctx([1])
    const ref={libraryID:1,key:'SHARED01'},file={libraryID:1,key:'PDFTEST7'}
    f.items.push({...paper(1,file.key,'PDF'),attachmentModificationTime:200,isRegularItem:()=>false,isPDFAttachment:()=>true})
    const source={ref,libraryID:1,itemKey:ref.key,attachmentID:1007,attachmentKey:file.key,version:'digest'}
    const raw={source,pageCount:1,pages:[{page:1,pageLabel:'1',labelSource:'physical' as const,textAvailable:false,paragraphs:[]}]}
    vi.spyOn(evidence,'readSnapshotPages').mockResolvedValue(raw)
    const task:DocumentTask={version:1,id:'ocr',kind:'extraction',createdAt:'',status:'complete',totalPages:1,
      source:{itemID:1007,libraryID:1,itemKey:file.key,modificationTime:200,title:'PDF'},
      completed:1,total:1,models:[],warnings:[]}
    vi.spyOn(DocumentStore.prototype,'list').mockResolvedValue([
      {...task,id:'group',source:{...task.source,libraryID:2}},
      {...task,id:'older',source:{...task.source,modificationTime:100}},
      {...task,id:'failed',status:'error'},task,
    ])
    const saved=vi.spyOn(DocumentStore.prototype,'extraction').mockResolvedValue({
      version:1,markdown:'',assets:[],ocrVersion:1,pages:[{pageIndex:0,pageLabel:'1',lines:[],paragraphs:[
        {id:'line',pageIndex:0,pageLabel:'1',lineIDs:[],rects:[],text:'N = 125'},
      ]}],
    })
    const catalog=new OcrCatalog()
    expect(await scanPages(ctx,ref,file,1,catalog)).toMatchObject({unavailable:[],rows:[{source:'ocr',text:'N = 125',page:1}]})
    f.items.at(-1)!.attachmentModificationTime=300
    expect(await scanPages(ctx,ref,file,1,catalog)).toMatchObject({unavailable:[1],rows:[]})
    expect(saved.mock.calls).toEqual([['ocr']])
    expect(f.sent).toEqual([])
  })
  it('resumes a bounded direct scan without disclosing stale or cross-connection passages',async()=>{
    const f=fixture()
    const index=await f.setup()
    const a=f.connect(index,f.ctx([1]))
    const b=f.connect(index,f.ctx([1],'b'))
    const p=index.papers.get('1_SHARED01')!
    const file={libraryID:1,key:'PDFTEST7'}
    p.attachments.push(file)
    f.items.push({...paper(1,file.key,'PDF'),parentID:1001,isRegularItem:()=>false,isPDFAttachment:()=>true,getFilePathAsync:async()=>'/fixture'})
    let version='v1'
    vi.stubGlobal('IOUtils',{computeHexDigest:async()=>version})
    vi.spyOn(evidence,'readSnapshotPages').mockImplementation(async(_ctx,_input,pages)=>({
      source:{ref:p.ref,libraryID:1,itemKey:p.ref.key,attachmentID:1007,attachmentKey:file.key,version},
      pageCount:13,pages:pages.filter(n=>n<=13).map(page=>({
        page,pageLabel:String(page),labelSource:'pdf',textAvailable:true,paragraphs:[{
          text:page===13?'final row':'other',rects:[],
        }],
      })),
    }))
    const first=await a('search_fulltext',{query:'final row',phrase:true})
    expect(first).toMatchObject({hits:[],examined:[{from:1,through:12,total:13}]})
    const input={cursor:first.nextCursor}
    await expect(b('search_fulltext',input)).rejects.toMatchObject({code:'CURSOR_INVALID'})
    expect(await a('search_fulltext',input)).toMatchObject({hits:[{page:13,version:'v1'}]})
    version='v2'
    expect(await a('search_fulltext',input)).toMatchObject({hits:[],examined:[{error:'PDF_VERSION_CHANGED'}]})
  })
})

describe('local index recovery',()=>{
  it('abandons an idle download without enabling inference or touching user documents',async()=>{
    vi.useFakeTimers()
    const f=fixture()
    vi.stubGlobal('IOUtils',{makeDirectory:async()=>{},stat:async()=>{throw new Error('missing')}})
    vi.stubGlobal('PathUtils',{profileDir:'/synthetic',join:(...args:string[])=>args.join('/')})
    f.fetch.mockImplementation(async(_url,init)=>new Promise<Response>((_resolve,reject)=>{
      init.signal?.addEventListener('abort',()=>reject(new Error('cancelled')))
    }))
    const index=await f.create()
    const failed=expect(index.control('install',{})).rejects.toMatchObject({code:'MODEL_DOWNLOAD'})
    await vi.advanceTimersByTimeAsync(90_001)
    await failed
    expect(f.fetch).toHaveBeenCalledTimes(1)
    expect(f.fetch.mock.calls[0][1].credentials).toBe('omit')
    expect(index.status()).toMatchObject({enabled:false,error:'MODEL_DOWNLOAD'})
    expect(f.disk.size).toBe(0)
  })
  it('releases idle inference resources and resumes serving a hot snapshot after inactivity',async()=>{
    vi.useFakeTimers()
    const f=fixture()
    const close=vi.spyOn(LoopbackEngine.prototype,'close')
    const index=await f.setup()
    const version=index.summary([1]).version
    await vi.advanceTimersByTimeAsync(181_000)
    expect(close).toHaveBeenCalledTimes(1)
    expect(await index.query(f.ctx([1]),'Solar')).toEqual(new Float32Array([0,1,0]))
    expect(index.summary([1]).version).toBe(version)
    index.stop()
    expect(close).toHaveBeenCalledTimes(2)
  })
  it('reuses unchanged PDF snapshots during unrelated edits and verifies the digest on edits and every delivery',async()=>{
    const f=fixture()
    let observer!:{notify(event:string,type:string,ids:number[]):void}
    Object.assign(f.host,{Notifier:{
      registerObserver(o:typeof observer){observer=o;return 'observer'},
      unregisterObserver(){},
    }})
    const file={...paper(1,'PDFTEST7','PDF'),parentID:1001,isRegularItem:()=>false,isPDFAttachment:()=>true,getFilePathAsync:async()=>'/fixture'}
    f.items.push(file)
    f.items[0].getAttachments=()=>[file.id]
    Object.assign(f.host.Items!,{
      get:(id:number)=>f.items.find(i=>i.id===id),
      getAll:(lib:number)=>f.items.filter(i=>i.libraryID===lib&&!i.parentID),
    })
    const version='a'.repeat(64)
    const source={ref:{libraryID:1,key:'SHARED01'},libraryID:1,itemKey:'SHARED01',attachmentID:file.id,attachmentKey:file.key,version}
    const read=vi.spyOn(evidence,'readSnapshotPages').mockResolvedValue({source,pageCount:1,pages:[{
      page:1,pageLabel:'1',labelSource:'pdf',textAvailable:true,paragraphs:[{text:'Trees',rects:[]}],
    }]})
    const computeHexDigest=vi.fn(async()=>version)
    const stat=vi.fn(async()=>({size:45000,lastModified:159}))
    vi.stubGlobal('IOUtils',{computeHexDigest,stat})
    const index=await f.setup()
    expect(index.status().fulltext).toBe(1)
    const completed=stat.mock.calls.length
    observer.notify('modify','item',[1002])
    index.refresh()
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    expect(stat).toHaveBeenCalledTimes(completed)
    expect(computeHexDigest).not.toHaveBeenCalled()
    observer.notify('modify','item',[file.id])
    index.refresh()
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    expect(computeHexDigest).toHaveBeenCalledTimes(1)
    index.stop()
    const restored=await f.create()
    await vi.waitFor(()=>expect(restored.status().phase).toBe('ready'))
    expect(read).toHaveBeenCalledTimes(1)
    expect(computeHexDigest).toHaveBeenCalledTimes(1)
    computeHexDigest.mockResolvedValue('b'.repeat(64))
    const result=await f.connect(restored,f.ctx([1]))('search_fulltext',{query:'Trees'})
    expect(result.hits).toEqual([])
    expect(computeHexDigest).toHaveBeenCalledTimes(2)
  })
  it('reuses complete shards, rebuilds damaged ones, honors manual pause and clears only the index',async()=>{
    const f=fixture()
    const first=await f.setup()
    await first.control('pause',{})
    first.stop()
    f.sent.length=0
    const restored=await f.create()
    expect(restored.status().paused).toBe(true)
    expect(f.sent).toEqual([])
    const key=[...f.disk.keys()].find(k=>k.endsWith('-1_SHARED01'))!
    expect(key).toBeTruthy()
    f.disk.set(key,{checksum:'corrupt',value:{}})
    await restored.control('resume',{})
    await vi.waitFor(()=>expect(restored.status().phase).toBe('ready'))
    expect(f.sent.flat().filter(t=>t!=='local model validation')).toEqual(['Marine biology'])
    f.disk.set('other',{unrelated:true})
    await restored.control('clear',{})
    expect([...f.disk.keys()].some(k=>k.startsWith('semantic-index-'))).toBe(false)
    expect(f.disk.get('other')).toEqual({unrelated:true})
  })
  it('rejects an unverified model, uses distinct generations and blocks silent service changes',async()=>{
    const f=fixture()
    const index=await f.setup(),ctx=f.ctx([1])
    const version=index.summary([1]).version
    f.state.fail=true
    await expect(index.control('configure',{provider:'openai',model:'offline'})).rejects.toMatchObject({code:'LOCAL_MODEL_OFFLINE'})
    expect(index.summary([1]).version).toBe(version)
    f.state.fail=false
    f.state.mutate=true
    await expect(index.query(ctx,'Solar')).rejects.toMatchObject({code:'MODEL_CHANGED'})
    f.state.mutate=false
    f.state.dimensions=4
    await index.control('configure',{provider:'openai',model:'revised'})
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    expect(index.summary([1]).version).not.toBe(version)
    expect(index.summary([1]).dimensions).toBe(4)
    f.state.owner=2
    expect(index.current()).toBe(false)
    expect(await index.query(ctx,'Solar')).toBeUndefined()
  })
  it('retains a usable model and stored settings when migration fails during indexing',async()=>{
    const f=fixture()
    const index=await f.setup(),ctx=f.ctx([1])
    const before=index.summary([1])
    const original=f.fetch.getMockImplementation()!
    let fail!:()=>void
    const pending=new Promise<void>(resolve=>{fail=resolve})
    f.fetch.mockImplementation(async(url,init)=>{
      const {model,input}=JSON.parse(String(init.body))
      if (model==='candidate' && input.length>1) {
        await pending
        return new Response(null,{status:503})
      }
      return original(url,init)
    })
    await index.control('configure',{provider:'openai',model:'candidate'})
    expect(index.status().upgrading).toBe(true)
    expect(index.summary([1])).toEqual(before)
    expect(await index.query(ctx,'Solar')).toEqual(new Float32Array([0,1,0]))
    fail()
    await vi.waitFor(()=>expect(index.status()).toMatchObject({upgrading:false,model:'local',error:'LOCAL_MODEL_OFFLINE'}))
    expect(index.summary([1])).toEqual(before)
    expect(f.disk.get('semantic-settings')).toMatchObject({model:'local',provider:'ollama'})
    expect(await index.query(ctx,'Solar')).toEqual(new Float32Array([0,1,0]))
  })
  it('stops uncommitted work on revocation',async()=>{
    const f=fixture()
    const index=await f.create()
    const original=f.fetch.getMockImplementation()!
    let released!:()=>void
    let started!:()=>void
    const pending=new Promise<void>(resolve=>{released=resolve})
    const entered=new Promise<void>(resolve=>{started=resolve})
    f.fetch.mockImplementation(async(url,init)=>{
      if(JSON.parse(String(init.body)).input.includes('Alpha private library')) {started();await pending}
      return original(url,init)
    })
    await index.control('configure',{provider:'ollama',model:'local'})
    await entered
    f.state.libraries=[1,3]
    index.refresh()
    released()
    await vi.waitFor(()=>expect(index.status().phase).toBe('ready'))
    expect([...f.disk.keys()].some(k=>k.endsWith('-2_SHARED01'))).toBe(false)
    expect(index.summary([2]).total).toBe(0)
  })
  it('checks model digests, handles low disk, quota and provider endpoint restrictions',async()=>{
    const f=fixture()
    await expect(verifyPart(f.host,{id:'model',bytes:2,sha256:'wrong',path:'file'},new Uint8Array(2))).rejects.toMatchObject({code:'MODEL_CHECKSUM'})
    const engine=new LoopbackEngine(f.host,{provider:'ollama',port:NaN,model:'local'})
    await expect(engine.embed(['synthetic'],'query',new AbortController().signal)).rejects.toMatchObject({code:'LOCAL_MODEL_CONFIG'})
    expect(f.sent).toHaveLength(0)
    vi.stubGlobal('Components',{classes:{'@mozilla.org/file/local;1':{createInstance:()=>({initWithPath:()=>{},diskSpaceAvailable:10})}},interfaces:{}})
    vi.stubGlobal('PathUtils',{profileDir:'/test'})
    expect(()=>reserveDisk(20)).toThrow(McpError)
    const index=await f.create()
    await index.control('configure',{provider:'ollama',model:'local'})
    await vi.waitFor(()=>expect(index.status()).toMatchObject({paused:true,error:'INDEX_DISK_LOW'}))
    const shards=new Shards(f.ctx([1]),'index-',384,0)
    await expect(shards.write(1,'x',{version:'1',rows:[],total:0,indexed:0,unavailable:[]})).rejects.toMatchObject({code:'INDEX_LIMIT'})
    const older=new Shards(f.ctx([1]),'new-',384,1,new Map([['old-2',1048576]]))
    await expect(older.write(1,'new',{version:'1',rows:[],total:0,indexed:0,unavailable:[]})).rejects.toMatchObject({code:'INDEX_LIMIT'})
  })
})

it('retains exact numerical evidence and marks counterexample candidates without treating them as conclusions',()=>{
  const p:Paper={ref:{libraryID:1,key:'SAMPLE01'},title:'Example',metadata:{source:'metadata',text:'Example'},files:new Map(),related:[]}
  p.files.set('PDFTEST1',{version:'v',total:2,indexed:2,unavailable:[],rows:[
    {text:'We found a 12.5% change.',source:'pdf',page:1,vector:quantize(new Float32Array([1,0]))},
    {text:'There was no 12.5% change.',source:'pdf',page:2,vector:quantize(new Float32Array([1,0]))},
  ]})
  expect(scorer({query:'12.5%',mode:'hybrid',vector:new Float32Array([1,0]),counter:true})(p))
    .toMatchObject({page:2,reasons:expect.arrayContaining(['possible-counterexample'])})
  expect(splitFragments('a'.repeat(410)+'12.5% change was uncertain')).toEqual(expect.arrayContaining([expect.stringContaining('12.5% change')]))
})
