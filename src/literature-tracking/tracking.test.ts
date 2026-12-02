import { browserAccount } from "../../test/browser-account"
/** 前沿雷达回归：输入/日期、执行中断、缓存/历史恢复、自动收费去重和真实原生导入边界。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultProfile, due, normalizeProfile, point, range } from './model'
import { query } from './arxiv'
import { TrackingStore } from './store'
import { TrackingRuntime, prepareSession, type Session } from './runtime'
import { demoPapers, makeDemo, playDemo } from './demo'
import { importPaper } from './import'
import type { ZoteroLike } from '@/zotero/runtime'
import { JadenseApiError, JadenseApiClient } from '@/jadense/api'
import { ReliableTemporaryChatClient } from '@/chat/reliable-temporary-chat'
import { ReliableByokChatClient } from '@/chat/reliable-byok-chat'
import { saveByokModel, saveByokProvider } from '@/zotero/ai-settings'
import { readRadarModel, saveRadarModel, radarSetupIssue, RADAR_MODEL_PREF } from './settings'
import { prepareSelfJev } from './self-jev'
import { parseReview, reviewResponseFormat } from './evaluation'
import { requestHash } from '@/chat/temporary-request-store'
import { paperIdentity } from './papers'

it('persists structured review sections and preserves old history with additive fields', async () => {
  const f=fixture(); await f.runtime.ready
  const result=parseReview(JSON.stringify({ overview:'研究概述正文',relevance:[{interestIndex:0,reason:'兴趣关联正文'}],highlights:[{title:'方法',detail:'亮点正文'}],score:8 }))
  vi.mocked(f.session.review).mockResolvedValue(result)
  await f.runtime.saveProfile({...defaultProfile(),keywords:['retrieval'],review:true})
  await f.runtime.start()
  expect(f.store.state.runs[0].candidates[0].reviewData).toEqual(result.reviewData)
  const reloaded=storeFixture(f.disk());await reloaded.store.load()
  expect(reloaded.store.state.runs[0].candidates[0]).toMatchObject({review:'complete',reviewData:result.reviewData,text:result.text})
  f.runtime.dispose()
})

function storeFixture(raw?: string) {
  let disk = raw
  const io={readUTF8:vi.fn(async()=>{if(disk===undefined)throw Object.assign(new Error('missing'),{code:'ENOENT'});return disk}),writeUTF8:vi.fn(async(_path:string,value:string)=>{disk=value})}
  const store=new TrackingStore(io,{profileDir:'fixture',join:(...parts)=>parts.join('/')})
  return {store,io,disk:()=>disk}
}
function fixture(raw?: string) {
  const prefs=new Map<string,unknown>([['extensions.jadenseInZotero.jadenseMode',true],['extensions.jadenseInZotero.token',browserAccount('fixture-token')],['extensions.jadenseInZotero.baseUrl','https://fixture.invalid']])
  const host={Prefs:{get:(key:string)=>prefs.get(key),set:(key:string,value:unknown)=>prefs.set(key,value),clear:(key:string)=>prefs.delete(key)}} as ZoteroLike
  const f=storeFixture(raw),session:Session={account:'owner',judge:vi.fn(async()=>({accepted:true})),translate:vi.fn(async()=> 'machine learning'),review:vi.fn(async()=> ({text:'基于标题与摘要：测试预评'}))}
  const search=vi.fn(async(input:Parameters<import('./runtime').Dependencies['search']>[0])=>{await input.onPage(demoPapers.slice(0,2),2)})
  const prepare=vi.fn(async()=>session)
  const runtime=new TrackingRuntime(host,f.store,{prepare,search,now:()=>new Date('2026-09-27T10:00:00')})
  return{...f,host,prefs,runtime,session,prepare,search}
}
beforeEach(()=>{vi.stubGlobal('DOMParser',class{})})
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks()})
describe('profile and query',()=>{
  it('accepts additive fields and uses new presets for invalid values without changing saved choices',()=>{expect(normalizeProfile({keywords:[' 中文 ','中文','neural networks'],days:0,limit:0,future:true})).toMatchObject({keywords:['中文','neural networks'],days:3,limit:30,review:false,automatic:false});expect(normalizeProfile({days:7,limit:80})).toMatchObject({days:7,limit:80})})
  it('defaults to a rolling three day window and 30 candidates',()=>{expect(defaultProfile().limit).toBe(30);expect(range(defaultProfile(),new Date('2026-09-27T12:30:00Z'))).toEqual({from:'2026-09-24T12:30:00.000Z',to:'2026-09-27T12:30:00.000Z'})})
  it('includes both custom calendar days and rejects reversed dates',()=>{const result=range({...defaultProfile(),customDates:true,from:'2026-09-01',to:'2026-09-02'},new Date());expect(new Date(result.from).getHours()).toBe(0);expect(new Date(result.to).getHours()).toBe(23);expect(()=>range({...defaultProfile(),customDates:true,from:'2026-09-02',to:'2026-09-01'},new Date())).toThrow()})
  it('keeps phrases and OR interests while neutralizing embedded query quotation',()=>{const value=query(['neural network','x" OR all:*'],'2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');expect(value).toContain('(ti:"neural network" OR abs:"neural network")');expect(value).toContain('submittedDate:[202601010000 TO 202601020000]');expect(value).not.toContain('x" OR')})
  it('has deterministic bounded radar coordinates',()=>{expect(point('x')).toEqual(point('x'));const p=point('x');expect(Math.hypot(p.x-50,p.y-50)).toBeLessThan(43)})
  it('schedules once per local day after selected time',()=>{const p={...defaultProfile(),automatic:true};expect(due(p,'',new Date('2026-09-27T08:59:00'))).toBe(false);expect(due(p,'2026-09-26',new Date('2026-09-27T12:00:00'))).toBe(true);expect(due(p,'2026-09-27',new Date('2026-09-27T12:00:00'))).toBe(false)})
})
describe('store',()=>{
  it('recovers interrupted runs without starting network requests',async()=>{const run=makeDemo();const f=storeFixture(JSON.stringify({profile:defaultProfile(),runs:[run],future:true}));await f.store.load();expect(f.store.state.runs[0].status).toBe('interrupted')})
  it('reads history from before the mode field as Jadense history',async()=>{const run=makeDemo();delete (run as Partial<typeof run>).mode;run.status='complete';const f=storeFixture(JSON.stringify({profile:defaultProfile(),runs:[run]}));await f.store.load();expect(f.store.state.runs[0].mode).toBe('jadense')})
  it('does not overwrite corrupt persisted history',async()=>{const f=storeFixture('{broken');await f.store.load();expect(f.store.writable).toBe(false);expect(f.io.writeUTF8).not.toHaveBeenCalled()})
  it('preserves in-memory results when disk fails',async()=>{const f=storeFixture();await f.store.load();f.io.writeUTF8.mockRejectedValue(new Error('full'));f.store.state.runs.push(makeDemo());expect(await f.store.save()).toBe(false);expect(f.store.state.runs).toHaveLength(1)})
})
describe('run lifecycle',()=>{
  it('isolates all-mode Jev requests while reusing the existing any-mode result',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','synthetic-mode-key')
    const fetcher=vi.fn(async()=>new Response(JSON.stringify({answers:{relevance:{choice:'accepted'},relevanceScore:{score:3}}})))
    const session=await prepareSelfJev(f.runtime.host,f.store,fetcher),profile={...defaultProfile(),keywords:['science']},signal=new AbortController().signal
    await session.judge(demoPapers[0],profile,signal);await session.judge(demoPapers[0],{...profile,searchMode:'all'},signal);await session.judge(demoPapers[0],profile,signal)
    expect(fetcher).toHaveBeenCalledTimes(2);expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body)).questions.relevance.instructions).toContain('EVERY interest')
  })
  async function configured(){const f=fixture();await f.runtime.ready;await f.runtime.saveProfile({...defaultProfile(),keywords:['研究','retrieval'],review:true});return f}
  it('runs translation, Jev and optional review without modifying chat preferences',async()=>{const f=await configured();await f.runtime.start();const run=f.store.state.runs[0];expect(run.status).toBe('complete');expect(run.keywords).toEqual(['machine learning','retrieval']);expect(f.session.judge).toHaveBeenCalledTimes(2);expect(run.candidates.every(row=>row.decision==='accepted'&&row.review==='complete')).toBe(true);expect([...f.prefs.keys()].filter(key=>key!==RADAR_MODEL_PREF)).toHaveLength(3)})

  it('keeps papers with missing abstracts but skips their optional abstract review',async()=>{const f=await configured();f.search.mockImplementation(async input=>{await input.onPage([{...demoPapers[0],abstract:''}],1)});await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(1);expect(f.session.review).not.toHaveBeenCalled();expect(f.store.state.runs[0].candidates[0]).toMatchObject({decision:'accepted',review:'unavailable'})})
  it('with review off still runs Jev, but never calls review',async()=>{const f=await configured();f.store.state.profile.review=false;await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(2);expect(f.session.review).not.toHaveBeenCalled()})
  it('rejected papers do not get reviews',async()=>{const f=await configured();vi.mocked(f.session.judge).mockResolvedValue({accepted:false});await f.runtime.start();expect(f.session.review).not.toHaveBeenCalled();expect(f.store.state.runs[0].candidates[0].decision).toBe('rejected')})
  it('review failure retains accepted papers',async()=>{const f=await configured();vi.mocked(f.session.review).mockRejectedValue(new Error('unavailable'));await f.runtime.start();expect(f.store.state.runs[0]).toMatchObject({status:'partial'});expect(f.store.state.runs[0].candidates[0]).toMatchObject({decision:'accepted',review:'failed'})})
  it('translation failure only omits the affected interest',async()=>{const f=await configured();vi.mocked(f.session.translate).mockRejectedValue(new Error('unavailable'));await f.runtime.start();expect(f.store.state.runs[0].keywords).toEqual(['retrieval']);expect(f.store.state.runs[0].warnings).toHaveLength(1)})
  it('all-keyword mode keeps failed translations instead of broadening the run',async()=>{const f=await configured();f.store.state.profile.searchMode='all';vi.mocked(f.session.translate).mockRejectedValue(new Error('unavailable'));await f.runtime.start();expect(f.store.state.runs[0].keywords).toEqual(['研究','retrieval']);expect(f.search).toHaveBeenCalledWith(expect.objectContaining({searchMode:'all',keywords:['研究','retrieval']}));expect(f.store.state.runs[0].warnings[0]).toContain('保留原关键词')})
  it('invalid Jev result is incomplete instead of rejected',async()=>{const f=await configured();vi.mocked(f.session.judge).mockRejectedValue(new Error('invalid'));await f.runtime.start();expect(f.store.state.runs[0].candidates.every(row=>row.decision==='failed')).toBe(true)})
  it('disabling mode stops dispatch after the in-flight call',async()=>{const f=await configured();vi.mocked(f.session.judge).mockImplementation(async()=>{f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);return {accepted:true}});await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(1);expect(f.session.review).not.toHaveBeenCalled();expect(f.store.state.runs[0].status).toBe('stopped')})
  it('changing accounts stops dispatch and does not review under new identity',async()=>{const f=await configured();vi.mocked(f.session.judge).mockImplementation(async()=>{f.prefs.set('extensions.jadenseInZotero.token',browserAccount('new-account'));return {accepted:true}});await f.runtime.start();expect(f.session.review).not.toHaveBeenCalled();expect(f.store.state.runs[0].status).toBe('stopped')})
  it('does not start while mode is off',async()=>{const f=await configured();f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);await expect(f.runtime.start()).rejects.toThrow();expect(f.search).not.toHaveBeenCalled()})
  it('keeps a run snapshot when interests change while searching',async()=>{const f=await configured();f.search.mockImplementation(async input=>{f.store.state.profile.keywords=['changed'];await input.onPage(demoPapers.slice(0,1),1)});await f.runtime.start();expect(f.store.state.runs[0].profile.keywords).toEqual(['研究','retrieval'])})
  it('persists one daily attempt even when retrieval fails',async()=>{const f=await configured();f.store.state.profile.automatic=true;f.search.mockRejectedValue(new Error('offline'));await f.runtime.tick();await f.runtime.tick();expect(f.search).toHaveBeenCalledTimes(1)})
  it('manual completion satisfies daily schedule, and runs stay separate',async()=>{const f=await configured();f.store.state.profile.automatic=true;await f.runtime.start();await f.runtime.tick();expect(f.search).toHaveBeenCalledTimes(1);await f.runtime.start();expect(f.store.state.runs).toHaveLength(2)})
  it('prevents overlapping runs',async()=>{const f=await configured();await Promise.all([f.runtime.start(),f.runtime.start()]);expect(f.search).toHaveBeenCalledTimes(1)})
  it('quota failures stop new cloud dispatch and preserve accepted paper',async()=>{const f=await configured();vi.mocked(f.session.review).mockRejectedValue(new JadenseApiError({status:402,body:'',message:'quota'}));await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(1);expect(f.store.state.runs[0].candidates[0].decision).toBe('accepted');expect(f.store.state.runs[0].status).toBe('partial')})
  it('suspends automatic execution if durable storage failed',async()=>{const f=await configured();f.store.state.profile.automatic=true;f.store.writable=false;await f.runtime.tick();expect(f.search).not.toHaveBeenCalled()})
})
describe('native import',()=>{
  function native(){
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('%PDF-1.7 synthetic fixture')))
    vi.stubGlobal('IOUtils',{write:vi.fn(async()=>{}),remove:vi.fn(async()=>{})})
    vi.stubGlobal('PathUtils',{tempDir:'fixture',join:(...parts:string[])=>parts.join('/')})
    const items=new Map<number,Record<string,unknown>>();let next=1
    const save=vi.fn(),download=vi.fn()
    class Item {
      id=0;key='';libraryID=1;deleted=false;fields:Record<string,string>={};attachments:number[]=[];collections:number[]=[]
      getField(name:string){return this.fields[name]}
      setField(name:string,value:string){this.fields[name]=value}
      setCreators(_value:unknown){}
      setCollections(ids:number[]){this.collections=ids}
      getCollections(){return this.collections}
      addToCollection(id:number){this.collections.push(id)}
      getAttachments(){return this.attachments}
      async saveTx(){save();if(!this.id){this.id=next++;this.key=`K${this.id}`}items.set(this.id,this as unknown as Record<string,unknown>)}
    }
    const host={Libraries:{get:()=>({editable:true,filesEditable:true})},Collections:{get:()=>({libraryID:1})},Items:{get:(id:number)=>items.get(id)},Item,Search:class{libraryID=1;addCondition(){}async search(){return [...items.keys()]}},Attachments:{importFromFile:async(input:{parentItemID:number})=>{download();const parent=items.get(input.parentItemID) as unknown as Item;const id=next++;items.set(id,{id,libraryID:1,attachmentContentType:'application/pdf',getField:()=>''});parent.attachments.push(id)}}}
    return{host:host as unknown as ZoteroLike,items,save,download}
  }
  it('imports metadata then PDF, reuses existing item and attachment',async()=>{const f=native(),receipt={libraryID:1};await importPaper(f.host,demoPapers[0],receipt,undefined,async()=>true);await importPaper(f.host,demoPapers[0],{libraryID:1},undefined,async()=>true);expect(f.save).toHaveBeenCalledTimes(1);expect(f.download).toHaveBeenCalledTimes(1);expect(receipt).toMatchObject({itemID:1,pdf:true,uncertain:false})})
  it('saves metadata even when no PDF is known',async()=>{const f=native(),receipt={libraryID:1};await importPaper(f.host,{...demoPapers[0],pdf:'',fullTexts:[]},receipt,undefined,async()=>true);expect(receipt).toMatchObject({itemID:1,pdf:false});expect(f.download).not.toHaveBeenCalled()})
  it('retains successful metadata when PDF fails and retries only PDF',async()=>{const f=native();f.download.mockImplementationOnce(()=>{throw new Error('network')});const receipt={libraryID:1};await importPaper(f.host,demoPapers[0],receipt,undefined,async()=>true);expect(receipt).toMatchObject({itemID:1,pdf:false});await importPaper(f.host,demoPapers[0],receipt,undefined,async()=>true);expect(f.save).toHaveBeenCalledTimes(1);expect(receipt).toMatchObject({pdf:true})})
  it('refuses unconfirmed duplicate creation and unavailable import journaling',async()=>{const f=native();await expect(importPaper(f.host,demoPapers[0],{libraryID:1,uncertain:true},undefined,async()=>true)).rejects.toThrow();await expect(importPaper(f.host,demoPapers[0],{libraryID:1},undefined,async()=>false)).rejects.toThrow();expect(f.save).not.toHaveBeenCalled()})
  it('checks collection ownership before any write',async()=>{const f=native();await expect(importPaper(f.host,demoPapers[0],{libraryID:2},1,async()=>true)).rejects.toThrow();expect(f.save).not.toHaveBeenCalled()})
  it('serializes simultaneous imports',async()=>{const f=native();await Promise.all([importPaper(f.host,demoPapers[0],{libraryID:1},undefined,async()=>true),importPaper(f.host,demoPapers[0],{libraryID:1},undefined,async()=>true)]);expect(f.save).toHaveBeenCalledTimes(1)})
  it('saves metadata without downloading PDF, then adds PDF on explicit request',async()=>{const f=native(),receipt={libraryID:1};await importPaper(f.host,demoPapers[0],receipt,undefined,async()=>true,false);expect(f.download).not.toHaveBeenCalled();expect(receipt).toMatchObject({itemID:1});await importPaper(f.host,demoPapers[0],receipt,undefined,async()=>true,true);expect(f.save).toHaveBeenCalledTimes(1);expect(f.download).toHaveBeenCalledTimes(1)})
  it('adds an existing paper to the requested collection without replacing metadata or old memberships',async()=>{const f=native(),receipt={libraryID:1};await importPaper(f.host,demoPapers[0],receipt,7,async()=>true,false);const item=f.items.get(1)!;const fields=item.fields as Record<string,string>;fields.title='User title';await importPaper(f.host,demoPapers[0],receipt,8,async()=>true,false);await importPaper(f.host,demoPapers[0],receipt,8,async()=>true,false);expect(item.collections).toEqual([7,8]);expect(fields.title).toBe('User title');expect(f.save).toHaveBeenCalledTimes(2);expect(f.download).not.toHaveBeenCalled()})
})
describe('demo',()=>{
  it('opens offline from an unconfigured profile and saves a replay without scheduling or paid requests',async()=>{
    vi.useFakeTimers()
    const f=storeFixture()
    const prepare=vi.fn(), search=vi.fn()
    const runtime=new TrackingRuntime({},f.store,{prepare,search})
    await runtime.ready
    const opened=vi.fn()
    const done=runtime.start('demo',opened)
    await vi.runAllTimersAsync()
    await done
    const [run]=f.store.state.runs
    expect(opened).toHaveBeenCalledWith(run.id)
    expect(run).toMatchObject({source:'demo',status:'complete'})
    expect(prepare).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(f.store.state.schedule.day).toBeFalsy()
    runtime.dispose()
  })

  it('plays complete stages with zero network requests',async()=>{vi.useFakeTimers();const network=vi.fn();vi.stubGlobal('fetch',network);const run=makeDemo();const stages:string[]=[];const playing=playDemo(run,new AbortController().signal,()=>stages.push(run.stage));await vi.runAllTimersAsync();await playing;expect(run.status).toBe('complete');expect(run.candidates.filter(row=>row.decision==='accepted')).toHaveLength(16);expect(stages.some(v=>v.includes('Jev'))).toBe(true);expect(network).not.toHaveBeenCalled()})
})
describe('gateway adapters',()=>{
  function gateway(){
    const f=fixture();let revision=1
    vi.spyOn(JadenseApiClient.prototype,'getZoteroAiCapabilities').mockImplementation(async()=>({userId:'owner',decision:{authorized:true,available:true,enabled:true,modelId:'jev',revision,displayName:'Jev',reason:null},ocr:{} as never}))
    vi.spyOn(JadenseApiClient.prototype,'getChatModels').mockResolvedValue({options:[{kind:'model',modelId:'text',displayName:'Text',description:'',locked:false,sortOrder:0,capabilities:['text']}],defaultSelection:{kind:'model',modelId:'text'}})
    const judge=vi.spyOn(JadenseApiClient.prototype,'zoteroAiRequest').mockResolvedValue({answers:{relevance:{choice:'accepted',future:true}},future:true})
    const send=vi.spyOn(ReliableTemporaryChatClient.prototype,'send').mockImplementation(async input=>input.messages[0].text.startsWith('Translate')?'machine learning':'基于标题与摘要：结果')
    return{...f,judge,send,rev:()=>revision++}
  }
  it('reuses complete results but invalidates Jev cache when binding revision changes',async()=>{
    const f=gateway();await f.runtime.ready;const profile={...defaultProfile(),keywords:['机器学习'],review:true},signal=new AbortController().signal
    let session=await prepareSession(f.host,f.store,profile,signal)
    for(let i=0;i<2;i++){expect(await session.judge(demoPapers[0],profile,signal)).toMatchObject({accepted:true});await session.translate('机器学习',signal);await session.review(demoPapers[0],signal,true)}
    expect(f.judge).toHaveBeenCalledTimes(1);expect(f.send).toHaveBeenCalledTimes(2)
    expect(f.send.mock.calls.find(([input])=>input.responseFormat)?.[0].responseFormat).toEqual(reviewResponseFormat)
    expect(f.send.mock.calls.find(([input])=>input.messages[0].text.startsWith('Translate'))?.[0].responseFormat).toBeUndefined()
    f.rev();session=await prepareSession(f.host,f.store,profile,signal);await session.judge(demoPapers[0],profile,signal);expect(f.judge).toHaveBeenCalledTimes(2)
    expect(f.judge.mock.calls[0][1]).toMatchObject({questions:{relevance:{type:'choice'}}});expect(f.judge.mock.calls[0][1]).not.toHaveProperty('modelId')
  })
  it('invalidates caches for changed interests and document versions',async()=>{const f=gateway();await f.runtime.ready;const signal=new AbortController().signal,profile={...defaultProfile(),keywords:['retrieval'],review:true};const first=await prepareSession(f.host,f.store,profile,signal);await first.review(demoPapers[0],signal,true);await first.review({...demoPapers[0],version:'1706.03762v6'},signal,true);const second=await prepareSession(f.host,f.store,{...profile,keywords:['attention']},signal);await second.review(demoPapers[0],signal,true);expect(f.send).toHaveBeenCalledTimes(3)})
  it('keeps screening available when optional model catalog is unavailable',async()=>{const f=gateway();await f.runtime.ready;vi.mocked(JadenseApiClient.prototype.getChatModels).mockRejectedValue(new Error('offline'));const profile={...defaultProfile(),review:true},signal=new AbortController().signal,session=await prepareSession(f.host,f.store,profile,signal);expect(await session.judge(demoPapers[0],profile,signal)).toMatchObject({accepted:true});await session.review(demoPapers[0],signal,true);expect(f.send).toHaveBeenCalledOnce()})
  it('never treats unknown model decision as rejection',async()=>{const f=gateway();await f.runtime.ready;f.judge.mockResolvedValue({answers:{relevance:{choice:'future'}}});const profile=defaultProfile(),signal=new AbortController().signal,session=await prepareSession(f.host,f.store,profile,signal);await expect(session.judge(demoPapers[0],profile,signal)).rejects.toThrow('Jev')})
  it('requests independent relevance score with Choice and caches its normalized integer result',async()=>{
    const f=gateway();await f.runtime.ready
    f.judge.mockResolvedValue({answers:{relevance:{choice:'accepted',confidence:.99},relevanceScore:{score:2.6}},future:true} as never)
    const profile=defaultProfile(),signal=new AbortController().signal,session=await prepareSession(f.host,f.store,profile,signal)
    expect(await session.judge(demoPapers[0],profile,signal)).toEqual({accepted:true,score:{value:7,source:'jev'}})
    expect(await session.judge(demoPapers[0],profile,signal)).toEqual({accepted:true,score:{value:7,source:'jev'}})
    expect(f.judge).toHaveBeenCalledTimes(1)
    expect(f.judge.mock.calls[0][1]).toMatchObject({questions:{relevance:{type:'choice'},relevanceScore:{type:'score',criteria:expect.any(Array)}}})
  })
  it('keeps acceptance when the score is invalid, and never persists provider explanations',async()=>{
    const f=gateway();await f.runtime.ready
    f.judge.mockResolvedValue({answers:{relevance:{choice:'accepted'},relevanceScore:{score:999}},reason:'unsolicited'} as never)
    const profile=defaultProfile(),signal=new AbortController().signal,session=await prepareSession(f.host,f.store,profile,signal)
    expect(await session.judge(demoPapers[0],profile,signal)).toEqual({accepted:true,score:undefined})
    expect(JSON.stringify(f.store.state.cache)).not.toContain('unsolicited')
  })
  it('ignores scores on rejected decisions and parses fallback review without another model call',async()=>{
    const f=gateway();await f.runtime.ready
    f.judge.mockResolvedValue({answers:{relevance:{choice:'rejected'},relevanceScore:{score:4}}} as never)
    f.send.mockResolvedValue('{"text":"基于标题与摘要：检索方法评析","score":7.5,"future":true}')
    const profile={...defaultProfile(),review:true},signal=new AbortController().signal,session=await prepareSession(f.host,f.store,profile,signal)
    expect(await session.judge(demoPapers[0],profile,signal)).toEqual({accepted:false,score:undefined})
    expect(await session.review(demoPapers[0],signal,true)).toEqual({text:'基于标题与摘要：检索方法评析',score:{value:8,source:'ai'}})
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(await session.review(demoPapers[0],signal,false)).toEqual({text:'基于标题与摘要：检索方法评析'})
  })
})

describe('score pipeline and history',()=>{
  async function configured(review=true){const f=fixture();await f.runtime.ready;await f.runtime.saveProfile({...defaultProfile(),keywords:['retrieval'],review});return f}
  it('completes each Jev decision before review and keeps its score over AI output',async()=>{
    const f=await configured(),events:string[]=[]
    vi.mocked(f.session.judge).mockImplementation(async paper=>{events.push(`judge:${paper.id}`);return {accepted:true,score:{value:8,source:'jev'}}})
    vi.mocked(f.session.review).mockImplementation(async(paper,_signal,needScore)=>{events.push(`review:${paper.id}`);expect(needScore).toBe(false);return {text:'基于标题与摘要：本文检索方法。',score:{value:10,source:'ai'}}})
    await f.runtime.start()
    expect(events).toEqual(demoPapers.slice(0,2).flatMap(p=>[`judge:${p.id}`,`review:${p.id}`]))
    expect(f.store.state.runs[0].candidates.every(row=>row.score?.source==='jev'&&row.score.value===8)).toBe(true)
  })
  it('fills missing Jev score in the existing review request only',async()=>{
    const f=await configured();vi.mocked(f.session.review).mockResolvedValue({text:'预评正文',score:{value:7.6,source:'ai'}})
    await f.runtime.start();expect(f.session.review).toHaveBeenCalledTimes(2)
    expect(vi.mocked(f.session.review).mock.calls.every(call=>call[2]===true)).toBe(true)
    expect(f.store.state.runs[0].candidates[0].score).toEqual({value:8,source:'ai'})
  })
  it('retains Jev scores with review off and never reviews rejected papers',async()=>{
    const f=await configured(false);vi.mocked(f.session.judge).mockResolvedValue({accepted:true,score:{value:0,source:'jev'}})
    await f.runtime.start();expect(f.session.review).not.toHaveBeenCalled();expect(f.store.state.runs[0].candidates[0].score?.value).toBe(0)
    f.store.state.profile.review=true;vi.mocked(f.session.judge).mockResolvedValue({accepted:false,score:{value:10,source:'jev'}})
    await f.runtime.start();expect(f.session.review).not.toHaveBeenCalled()
    expect(f.store.state.runs[0].candidates.every(row=>row.review==='off'&&!row.text&&!row.score)).toBe(true)
  })
  it('retains accepted paper when review has no text instead of marking score-only output complete',async()=>{
    const f=await configured();vi.mocked(f.session.review).mockResolvedValue({text:'',score:{value:8,source:'ai'}})
    await f.runtime.start();expect(f.store.state.runs[0].candidates[0]).toMatchObject({decision:'accepted',review:'failed',score:undefined})
  })
  it('restores legacy, valid and malformed optional score fields without re-evaluation',async()=>{
    const run=makeDemo();run.status='complete'
    run.candidates=[undefined,{value:7.5,source:'jev'},{value:100,source:'ai'},{value:8,source:'future'}].map(score=>({paper:demoPapers[0],decision:'accepted',review:'complete',text:'旧预评',imports:[],score})) as typeof run.candidates
    const f=storeFixture(JSON.stringify({runs:[run],future:true}));await f.store.load()
    expect(f.store.state.runs[0].candidates.map(r=>r.score)).toEqual([undefined,{value:8,source:'jev'},undefined,undefined])
    const restored=storeFixture(f.disk());await restored.store.load()
    expect(restored.store.state.runs[0].candidates.map(r=>r.score)).toEqual(f.store.state.runs[0].candidates.map(r=>r.score))
  })
})

it('searches the selected sources and freezes them in the run snapshot', async () => {
  const f = fixture(); await f.runtime.ready
  f.store.state.profile = { ...defaultProfile(), keywords: ['learning'], sources: ['crossref', 'openalex'] }
  await f.runtime.start()
  expect(f.search).toHaveBeenCalledWith(expect.objectContaining({ sources: ['crossref', 'openalex'] }))
  expect(f.store.state.runs[0].profile.sources).toEqual(['crossref', 'openalex'])
})

it('does not call paid services when no supported source is selected', async () => {
  const f = fixture(); await f.runtime.ready
  f.store.state.profile = { ...defaultProfile(), keywords: ['learning'], sources: ['unknown-source'] }
  await expect(f.runtime.start()).rejects.toThrow('请选择文献源')
  expect(f.store.state.profile.sources).toEqual(['unknown-source'])
  expect(f.prepare).not.toHaveBeenCalled()
  expect(f.search).not.toHaveBeenCalled()
})

it('skips automatic runs when no source is selected', async () => {
  const f = fixture(); await f.runtime.ready
  f.store.state.profile = { ...defaultProfile(), keywords: ['learning'], sources: [], automatic: true }
  await f.runtime.tick()
  expect(f.prepare).not.toHaveBeenCalled()
  expect(f.store.state.runs).toHaveLength(0)
})

describe('generic radar',()=>{
  it('retains the old arXiv scope until sources are confirmed in the interest profile',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    f.store.state.profile={...defaultProfile(),keywords:['learning'],sources:['crossref','openalex']}
    await f.runtime.start()
    expect(f.search).toHaveBeenCalledWith(expect.objectContaining({sources:['arxiv']}))
    expect(f.store.state.profile.sources).toEqual(['crossref','openalex'])
    expect(f.store.state.runs[0]).toMatchObject({mode:'generic',profile:{sources:['arxiv']},status:'complete'})
    await f.runtime.saveProfile({...f.store.state.profile,sourceSelectionConfirmed:true})
    await f.runtime.start()
    expect(f.search).toHaveBeenLastCalledWith(expect.objectContaining({sources:['crossref','openalex']}))
    expect(f.store.state.runs[0]).toMatchObject({mode:'generic',profile:{sources:['crossref','openalex'],sourceSelectionConfirmed:true},status:'complete'})
  })
  it('runs the daily task when the self Jev key is ready, then skips later attempts',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false)
    f.store.state.profile={...defaultProfile(),keywords:['learning'],automatic:true,sources:[]}
    await f.runtime.tick();expect(f.search).not.toHaveBeenCalled()
    f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    await f.runtime.saveProfile({...f.store.state.profile,sources:['arxiv','crossref'],sourceSelectionConfirmed:true})
    await f.runtime.tick();await f.runtime.tick()
    expect(f.search).toHaveBeenCalledTimes(1);expect(f.store.state.runs[0].mode).toBe('generic')
    expect(f.search).toHaveBeenCalledWith(expect.objectContaining({sources:['arxiv','crossref']}))
  })
  it('requires Jev and requires BYOK only for translation or review',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false)
    expect(radarSetupIssue(f.host,['learning'],false)).toContain('Jev')
    f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    expect(radarSetupIssue(f.host,['learning'],false)).toBe('')
    expect(radarSetupIssue(f.host,['中文'],false)).toContain('BYOK')
    expect(radarSetupIssue(f.host,['learning'],true)).toContain('BYOK')
  })
  it('stops a generic run when mode changes during Jev review',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    f.store.state.profile={...defaultProfile(),keywords:['learning']}
    vi.mocked(f.session.judge).mockImplementation(async()=>{f.prefs.set('extensions.jadenseInZotero.jadenseMode',true);return {accepted:true}})
    await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(1);expect(f.store.state.runs[0].status).toBe('stopped')
  })
  it('stops a generic run when its TypeSafe key changes during review',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    f.store.state.profile={...defaultProfile(),keywords:['learning']}
    vi.mocked(f.session.judge).mockImplementation(async()=>{f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','replacement-key');return {accepted:true}})
    await f.runtime.start();expect(f.session.judge).toHaveBeenCalledTimes(1);expect(f.store.state.runs[0].status).toBe('stopped')
  })
  it.each(['standard', 'premium'])('migrates the legacy profile route %s to Auto', async routeTier => {
    const f = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'route', routeTier } } }))
    await f.runtime.ready
    expect(f.store.state.profile.model).toEqual({ kind: 'auto' })
    const auto = { route: 'jadense', selection: { kind: 'auto' } }
    expect(readRadarModel(f.host)).toEqual(auto)
    expect(f.prefs.get(RADAR_MODEL_PREF)).toBe(JSON.stringify(auto))
  })
  it('migrates the independent radar route ahead of the older profile model', async () => {
    const f = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'model', modelId: 'older-model' } } }))
    f.prefs.set(RADAR_MODEL_PREF, JSON.stringify({ route: 'jadense', selection: { kind: 'route', routeTier: 'premium' } }))
    const auto = { route: 'jadense', selection: { kind: 'auto' } }
    expect(readRadarModel(f.host)).toEqual(auto)
    await f.runtime.ready
    expect(f.prefs.get(RADAR_MODEL_PREF)).toBe(JSON.stringify(auto))
    saveRadarModel(f.host,{route:'byok',modelId:'own-model',thinkingEffort:'medium'})
    expect(readRadarModel(f.host)).toEqual({route:'byok',modelId:'own-model',thinkingEffort:'medium'})
  })
  it.each([
    { route: 'jadense', selection: { kind: 'default' } },
    { route: 'jadense', selection: { kind: 'model', modelId: 'chosen-model', thinkingEffort: 'low' } },
    { route: 'jadense', selection: { kind: 'auto' } },
    { route: 'byok', modelId: 'own-model', thinkingEffort: 'medium' },
  ])('retains a current independent selection %j without rewriting it', async selection => {
    const f = fixture(JSON.stringify({ profile: { ...defaultProfile(), model: { kind: 'route', routeTier: 'premium' } } }))
    const saved = JSON.stringify({ ...selection, future: true })
    f.prefs.set(RADAR_MODEL_PREF, saved)
    await f.runtime.ready
    expect(readRadarModel(f.host)).toEqual(selection)
    expect(f.prefs.get(RADAR_MODEL_PREF)).toBe(saved)
  })
  it('keeps the default selection for a profile without a route', async () => {
    const f = fixture(JSON.stringify({ profile: { keywords: ['retrieval'] } }))
    await f.runtime.ready
    expect(readRadarModel(f.host)).toEqual({ route: 'jadense', selection: { kind: 'default' } })
  })
})

describe('self Jev and BYOK adapters',()=>{
  it('preserves the previous policy pending fence without dispatching the new prompt', async () => {
    const f=fixture(); await f.runtime.ready
    f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    const fetcher=vi.fn(), session=await prepareSelfJev(f.host,f.store,fetcher)
    const paper=demoPapers[0], profile={...defaultProfile(),keywords:['learning']}
    const state={title:paper.title,abstract:paper.abstract,interests:profile.keywords}
    const previous=await requestHash(JSON.stringify(['tracking-self-jev-v1',session.account.slice('typesafe:'.length),paperIdentity(paper),paper.version,state]))
    f.store.state.cache[previous]=JSON.stringify({status:'pending'})
    await expect(session.judge(paper,profile,new AbortController().signal)).rejects.toThrow('未确认')
    expect(fetcher).not.toHaveBeenCalled()
    f.runtime.dispose()
  })
  it('sends only research fields to TypeSafe and reuses the completed decision',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    const fetcher=vi.fn(async(_url:string,_init:RequestInit)=>new Response(JSON.stringify({answers:{relevance:{choice:'accepted'},relevanceScore:{score:3}}}),{status:200,headers:{'Content-Type':'application/json'}}))
    const session=await prepareSelfJev(f.host,f.store,fetcher as typeof fetch),signal=new AbortController().signal,profile={...defaultProfile(),keywords:['learning']}
    expect(await session.judge(demoPapers[0],profile,signal)).toEqual({accepted:true,score:{value:8,source:'jev'}})
    expect(await session.judge(demoPapers[0],profile,signal)).toMatchObject({accepted:true})
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url,init]=fetcher.mock.calls[0],body=JSON.parse(String(init.body))
    expect(url).toBe('https://api.typesafe.ai/v1/systemone')
    expect(body).toMatchObject({model:'jev-latest',state:{title:demoPapers[0].title,interests:['learning']},questions:{relevance:{type:'choice'},relevanceScore:{type:'score'}}})
    expect(body.state).not.toHaveProperty('pdf');expect(JSON.stringify(f.store.state.cache)).not.toContain('fixture-key')
  })
  it('does not redispatch an uncertain self Jev request',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    const fetcher=vi.fn(async()=>{throw new Error('connection lost')}) as unknown as typeof fetch
    const session=await prepareSelfJev(f.host,f.store,fetcher),signal=new AbortController().signal,profile={...defaultProfile(),keywords:['learning']}
    await expect(session.judge(demoPapers[0],profile,signal)).rejects.toThrow('未确认')
    await expect(session.judge(demoPapers[0],profile,signal)).rejects.toThrow('未确认')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('keeps an invalid successful TypeSafe response unconfirmed',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    const fetcher=vi.fn(async()=>new Response('<html>upstream error</html>',{status:200})) as unknown as typeof fetch
    const session=await prepareSelfJev(f.host,f.store,fetcher),signal=new AbortController().signal,profile={...defaultProfile(),keywords:['learning']}
    await expect(session.judge(demoPapers[0],profile,signal)).rejects.toThrow('未确认')
    await expect(session.judge(demoPapers[0],profile,signal)).rejects.toThrow('未确认')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('uses the radar BYOK model for translation and review in generic mode',async()=>{
    const f=fixture();await f.runtime.ready;f.prefs.set('extensions.jadenseInZotero.jadenseMode',false);f.prefs.set('extensions.jadenseInZotero.typesafeApiKey','fixture-key')
    saveByokProvider(f.host,{id:'own',name:'Own',protocol:'openai-chat-completions',baseUrl:'https://model.invalid/v1',apiKey:'model-key'})
    saveByokModel(f.host,{id:'own-model',providerId:'own',name:'Own model',model:'own-v1'})
    saveRadarModel(f.host,{route:'byok',modelId:'own-model',thinkingEffort:'high'})
    const efforts: (string | undefined)[] = []
    const send=vi.spyOn(ReliableByokChatClient.prototype,'send').mockImplementation(async function(input){
      efforts.push((this as unknown as {config:{thinkingEffort?:string}}).config.thinkingEffort)
      return input.messages[0].text.startsWith('Translate')?'machine learning':'{"text":"基于标题与摘要：测试评价"}'
    })
    const session=await prepareSession(f.host,f.store,{...defaultProfile(),keywords:['中文'],review:true},new AbortController().signal,'generic')
    expect(await session.translate('中文',new AbortController().signal)).toBe('machine learning')
    expect((await session.review(demoPapers[0],new AbortController().signal,true)).text).toContain('测试评价')
    expect(send).toHaveBeenCalledTimes(2)
    expect(efforts).toEqual(['high','high'])
  })
})
