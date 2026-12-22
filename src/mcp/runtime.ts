import type { ZoteroLike } from '@/zotero/runtime'
import { requestHash } from '@/chat/request-hash'
import { z } from 'zod'
import { listen, portOccupied, type Handler } from './http'
import { rpc } from './protocol'
import { McpError, tool, type Context, type Store, type Tool } from './types'
import { openStore, randomID } from './store'
import { clearTaskCache, taskTools } from './tasks'
import { readTools } from './reading'
import { writeTools } from './writes'
import { citationTools } from './citations'
import { referenceTools } from './references'
import { researchTools } from './services/research'
import { approve, type Limits, type Policy, usageKey } from './services/access'
import { controlSemantic,refreshSemantic,semanticStatus,semanticTools,startSemantic,stopSemantic } from './semantic'

type Group = {libraryID:number; groupID:number; name:string}
type Native = {Groups?:{getAll():Group[]}; Users?:{getCurrentUserID():number|false}; DataDirectory?:{dir:string}}
type Host = ZoteroLike & Native & {__jadenseMcp?:Runtime}
type Grant = {id:string; client:string; digest:string; full:boolean; policy:Policy; groups:Omit<Group,'name'>[]; paused:boolean; scope:string; revision?:string; owner:string; previous?:{scope:string;groups:Omit<Group,'name'>[]}[]}
type State = {enabled:boolean; port:number; grants:Grant[]}
type Event = {connectionID:string; time:number; name:string; status:string}
type Stages = {authenticated?:number; discovered?:number; called?:number}
type Access = {client:string; groups:number[]; full:boolean; port?:number; limits?:Limits; expectedRevision?:string}
export const defaultPort = 28767
const baseTools = [
  tool('connection_status','Check this connection and available library scope without reading any documents.',z.strictObject({}),
    async ctx=>({connected:true,personal:ctx.personal,libraries:ctx.libraries})),
  ...taskTools,
  ...readTools,
  ...writeTools,...semanticTools,
  ...citationTools,...referenceTools,...researchTools,
]
export class Runtime {
  private state: State = {enabled:false,port:defaultPort,grants:[]}
  private closeServer?:()=>void
  private stages = new Map<string,Stages>()
  private active = new Map<AbortController,{id:string; request?:string|number}>()
  private stopped = false
  private pending = new Set<Promise<unknown>>()
  private changes = new Set<() => void>()
  subscribe(fn:()=>void) {
    this.changes.add(fn)
    return ()=>this.changes.delete(fn)
  }
  private announce() {
    for (const fn of this.changes) {
      try { fn() } catch { this.changes.delete(fn) }
    }
  }
  private track(work:Promise<unknown>) {
    this.pending.add(work)
    const done=()=>this.pending.delete(work)
    void work.then(done,done)
  }
  private semantic?:Promise<void>
  async controlSemantic(...args:Parameters<typeof controlSemantic>) {
    await this.semantic
    return controlSemantic(...args)
  }
  private failure?: string
  private log: Event[] = []
  private tail: Promise<unknown> = Promise.resolve()
  constructor(readonly host: Host, readonly store: Store, private registry: Tool[]=baseTools, private bind=listen) {}
  private owner() { return String(this.host.Users?.getCurrentUserID() || 0)+'/'+(this.host.DataDirectory?.dir ?? '') }
  private groups(): Group[] {
    return (this.host.Groups?.getAll() ?? []).map(g=>({libraryID:g.libraryID,groupID:g.groupID,name:g.name}))
  }
  private libraries(g:Grant) {
    const personal=Number(this.host.Libraries?.userLibraryID)
    if (!Number.isSafeInteger(personal) || personal<1 || g.owner!==this.owner() || g.paused) return []
    if (!g.groups.length) return [personal]
    const current=this.groups()
    return [personal,...g.groups.filter(s=>current.some(c=>s.libraryID===c.libraryID && s.groupID===c.groupID)).map(s=>s.libraryID)]
  }
  private union = () => this.stopped || !this.state.enabled ? [] : [...new Set(this.state.grants.flatMap(g=>this.libraries(g)))]
  private record(connectionID:string,name:string,status:string) {
    this.log=[{connectionID,name,status,time:Date.now()},...this.log].slice(0,200)
    this.track(this.store.set('events',this.log).catch(()=>{this.failure='LOG_UNAVAILABLE'}))
  }
  async restore() {
    const state = await this.store.get<State>('settings')
    this.log=await this.store.get<Event[]>('events') ?? []
    if (state && !this.stopped) { this.state=state; await this.sync() }
  }
  status() {
    return {enabled:this.state.enabled,listening:Boolean(this.closeServer),port:this.state.port,error:this.failure,
      log:this.log.slice(),groups:this.groups(),semantic:semanticStatus(),
      grants:this.state.grants.map(g=>({id:g.id,revision:g.revision??g.scope,client:g.client,full:g.full,paused:g.paused,
        limits:Object.fromEntries(Object.entries(g.policy).map(([name,p])=>[name,p.limit])),
        groups:g.groups.map(row=>row.libraryID), available:this.libraries(g).length>0, stages:{...this.stages.get(g.id)}}))}
  }
  async usage(id:string) {
    const g=this.state.grants.find(g=>g.id===id)
    if(!g) return {}
    return Object.fromEntries(await Promise.all((Object.keys(g.policy) as (keyof Policy)[]).map(async s=>[s,await this.store.get<number>(usageKey(g.id,s))??0])))
  }
  private async sync() {
    if (this.stopped || !this.state.enabled) {
      this.closeServer?.(); this.closeServer=undefined
      if (this.semantic) {stopSemantic();this.semantic=undefined}
      return
    }
    try {
      if(!this.closeServer && this.bind===listen && await portOccupied(this.host,this.state.port)) throw new Error('PORT_UNAVAILABLE')
      if(this.stopped || !this.state.enabled) return
      this.closeServer ??= this.bind(this.host,this.state.port,this.handle)
      if (!this.semantic) this.semantic=startSemantic(this.host,this.store,this.union).catch(()=>{this.failure='INDEX_UNAVAILABLE'})
      else refreshSemantic()
      this.failure=undefined
    } catch { this.failure='PORT_UNAVAILABLE' }
  }
  private interrupt(id?:string) {
    for (const [control,entry] of this.active) if (!id || entry.id===id) control.abort()
    clearTaskCache(id)
  }
  private update(change:(state:State)=>void) {
    const operation=this.tail.then(async()=>{
      if (this.stopped) throw new McpError('STOPPED')
      const previous=this.state
      const state={...previous,grants:previous.grants.slice()}
      change(state)
      if (!Number.isInteger(state.port) || state.port<1024 || state.port>65535) throw new McpError('PORT_INVALID')
      const rebind=!state.enabled || state.port!==previous.port
      if (rebind) { this.closeServer?.(); this.closeServer=undefined; this.interrupt() }
      for (const g of previous.grants) if (!state.grants.includes(g)) {
        this.interrupt(g.id); this.stages.delete(g.id)
      }
      this.state={...previous,grants:previous.grants.filter(g=>state.grants.includes(g)),enabled:previous.enabled && state.enabled}
      try { await this.store.set('settings',state) } catch {
        this.failure='STORAGE_UNAVAILABLE'; this.closeServer?.(); this.closeServer=undefined
        this.state.enabled=false; this.interrupt(); await this.sync(); this.announce(); throw new McpError(this.failure)
      }
      this.state=state
      await this.sync()
      this.announce()
    })
    this.tail=operation.catch(()=>undefined)
    return operation
  }
  private selected(ids:number[]) {
    const selected=this.groups().filter(g=>ids.includes(g.libraryID))
    if (selected.length!==ids.length) throw new McpError('LIBRARY_UNAVAILABLE')
    return selected.map(({libraryID,groupID})=>({libraryID,groupID}))
  }
  async grant(options:Access) {
    const policy=options.full?await approve(this.host,options.limits):{}
    const token=randomID()+randomID(), id=randomID(), digest=await requestHash(token)
    await this.update(s=>{
      if (s.grants.length>=32) throw new McpError('CONNECTION_LIMIT')
      if (this.closeServer && options.port!==undefined && options.port!==s.port) throw new McpError('PORT_CHANGED')
      s.grants.push({id,client:options.client.slice(0,64),full:options.full,groups:this.selected(options.groups),
        digest,owner:this.owner(),scope:randomID(),paused:false,policy})
      s.enabled=true
      s.port=options.port??s.port
    })
    if(!this.closeServer) {
      await this.update(s=>{s.grants=s.grants.filter(g=>g.id!==id);s.enabled=!!s.grants.length})
      this.failure='PORT_UNAVAILABLE'
      this.announce()
      throw new McpError('PORT_UNAVAILABLE')
    }
    this.record(id,'grant','ok')
    return {id,token}
  }
  enable(enabled:boolean,port=this.state.port) {
    return this.update(s=>{s.enabled=enabled;s.port=port})
  }
  async change(id:string,action:'rotate'|'pause'|'resume'|'revoke'|'edit',options?: Access) {
    const policy=options?.full?await approve(this.host,options.limits):{}
    const token=action==='rotate'?randomID()+randomID():undefined
    const digest=token?await requestHash(token):undefined
    await this.update(s=>{
      const index=s.grants.findIndex(g=>g.id===id)
      if (index<0) throw new McpError('CONNECTION_UNAVAILABLE')
      const g=s.grants[index]
      if(options?.expectedRevision && options.expectedRevision!==(g.revision??g.scope)) throw new McpError('CONNECTION_CHANGED')
      if(action==='rotate' && !this.closeServer) throw new McpError('PORT_UNAVAILABLE')
      if (action==='revoke') s.grants.splice(index,1)
      else {
        const edit=action==='edit'?options:undefined
        const groups=edit?this.selected(edit.groups):g.groups
        const services=(Object.keys(g.policy) as (keyof Policy)[])
        if(edit) for(const service of services) {
          if(policy[service] && g.policy[service]?.signature!==policy[service]?.signature)
            throw new McpError('SERVICE_CHANGED',service)
        }
        const reset=action==='rotate' || edit && (g.full!==edit.full || JSON.stringify(groups)!==JSON.stringify(g.groups) ||
          services.some(k=>!policy[k]) || Object.keys(policy).length!==services.length)
        const previous=reset && g.full?[{scope:g.scope,groups:g.groups},...g.previous??[]]:g.previous
        s.grants[index]={...g,scope:reset?randomID():g.scope,previous,revision:randomID(),digest:digest??g.digest,
          paused:action==='pause'||(action!=='resume' && g.paused),
          ...(edit?{groups,full:edit.full,policy}:{})}
      }
    })
    this.record(id,action,'ok')
    return token
  }
  private valid(g:Grant,libraries:number[]) {
    if (this.stopped || !this.state.enabled || !this.state.grants.includes(g) || !libraries.length) return false
    return this.libraries(g).join(',')===libraries.join(',')
  }
  private tools(g:Grant) {return this.registry.filter(t=>g.full || t.permission==='read')}
  private run(...args:Parameters<Runtime['execute']>):Promise<Record<string,unknown>> {
    const work=this.execute(...args)
    this.track(work)
    return work
  }
  private async execute(g:Grant, libraries:number[], name:string, input:Record<string,unknown>,
    request?:string|number,control=new AbortController(),progress:Context['progress']=()=>{},localScope?:string,observe?:Context['observe']) {
    if (this.active.size>=12 || [...this.active.values()].filter(e=>e.id===g.id).length>=6) throw new McpError('BUSY')
    this.active.set(control,{id:g.id,request})
    const timer=setTimeout(()=>control.abort(),request===undefined?1800000:115000)
    const ctx:Context={
      zotero:this.host,connectionID:g.id,
      scope:localScope??(libraries.length===g.groups.length+1?g.scope:g.scope+'-'+libraries.join('-')),
      libraries,personal:libraries[0],
      store:this.store,signal:control.signal,id:randomID,progress,policy:g.policy,observe,
      track:work=>this.track(work),
      validate:(n,a)=>{
        const t=this.tools(g).find(t=>t.name===n)
        if(!t) throw new McpError('ACCESS_DENIED')
        if(!t.schema.safeParse(a).success) throw new McpError('INVALID_ARGUMENTS')
      },
      check:(id)=>{
        if (control.signal.aborted) throw new McpError('CANCELLED')
        if (!this.valid(g,libraries) || (id!==undefined && !libraries.includes(id))) throw new McpError('ACCESS_DENIED')
      },
      call:async(n,a)=>{
        ctx.check()
        const t=this.tools(g).find(t=>t.name===n)
        if (!t) throw new McpError('ACCESS_DENIED')
        const result=await t.run(ctx,a)
        ctx.check()
        return result
      },
      fork:(ctrl,report,n,a,note)=>this.run(g,libraries,n,a,undefined,ctrl,report,undefined,note),
    }
    try {
      const result=await ctx.call(name,input)
      this.record(g.id,name,'ok')
      return result
    } catch(e) {
      this.record(g.id,this.registry.some(t=>t.name===name)?name:'unknown',e instanceof McpError && /^[A-Z_]+$/.test(e.code)?e.code:'FAILED')
      throw e
    } finally {clearTimeout(timer);this.active.delete(control)}
  }
  // Only the in-process Zotero settings panel can request old receipts after
  // rotation. Neither a new bearer nor a more restrictive grant inherits them.
  async history(id:string,batchID?:string,revision?:string) {
    const g=this.state.grants.find(g=>g.id===id)
    if (!g || !g.full || revision && revision!==(g.revision??g.scope)) throw new McpError('ACCESS_DENIED')
    const libraries=this.libraries(g)
    const scopes:[string|undefined,...string[]]=[undefined,...(g.previous??[]).filter(p=>p.groups.every(old=>
      libraries.includes(old.libraryID) && g.groups.some(group=>group.libraryID===old.libraryID && group.groupID===old.groupID))).map(p=>p.scope)]
    const batches:Record<string,unknown>[]=[]
    for(const scope of scopes) {
      const result=await this.run(g,libraries,'get_changes',batchID?{batchID}:{},undefined,undefined,undefined,scope).catch(error=>{
        if(error instanceof McpError && error.code==='RECEIPT_UNAVAILABLE') return {batches:[]}
        throw error
      })
      if(!Array.isArray(result.batches) || !result.batches.length) continue
      if(batchID) return this.run(g,libraries,'undo_changes',{batchID,idempotencyKey:randomID()},undefined,undefined,undefined,scope)
      batches.push(...result.batches)
    }
    if(!this.valid(g,libraries)) throw new McpError('ACCESS_DENIED')
    return {batches}
  }
  handle:Handler=async request=>{
    const digest=await requestHash(request.headers.authorization.slice(7))
    const g=this.state.grants.find(g=>g.digest===digest)
    if (!g) return {status:401}
    const libraries=this.libraries(g)
    const valid=()=>this.valid(g,libraries)
    if (!valid()) return {status:403}
    return rpc(request,{valid,tools:this.tools(g),mark:stage=>{
      if (valid() && request.headers['x-jadense-probe']!=='1' && !this.stages.get(g.id)?.[stage])
        this.stages.set(g.id,{...this.stages.get(g.id),[stage]:Date.now()})
    },run:(n,a,id)=>this.run(g,libraries,n,a,id),cancel:id=>{
      for (const [control,entry] of this.active) if (entry.id===g.id && entry.request===id) control.abort()
    }})
  }
  async stop() {
    this.stopped=true
    this.interrupt()
    await this.sync()
    this.announce()
    this.changes.clear()
    await this.tail
    // A pending native commit must finish its journal entry before SQLite closes.
    let timer:ReturnType<typeof setTimeout>|undefined
    const timeout=new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),8000)})
    try {
      while(this.pending.size) {
        if(!await Promise.race([timeout,Promise.allSettled([...this.pending]).then(()=>true)])) break
      }
    } finally { clearTimeout(timer) }
  }
}
export async function startMcp(host:Host,active:()=>boolean=()=>true) {
  const store=await openStore(host)
  if(!active() || host.__jadenseMcp) { await store.close(); return }
  const runtime=host.__jadenseMcp=new Runtime(host,store)
  try { await runtime.restore() }
  catch(error) {
    if(host.__jadenseMcp===runtime) await stopMcp(host)
    throw error
  }
}
export async function stopMcp(host:Host) {
  const runtime=host.__jadenseMcp
  delete host.__jadenseMcp
  if (!runtime) return
  await runtime.stop()
  await (runtime.store as Store & {close():Promise<void>}).close()
}
