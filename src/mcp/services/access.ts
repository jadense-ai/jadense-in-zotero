import {requestHash} from '@/chat/request-hash'
import {OPENAI_OAUTH_TOKEN_URL} from '@/chat/openai-subscription'
import {featureModelState} from '@/zotero/ai-settings'
import {readSubscriptionCredential} from '@/zotero/subscription-credential'
import {readLineageCredential} from '@/zotero/lineage-credential'
import {cloudOCRConfig,ocrEngine,requireCloudOCR} from '@/zotero/cloud-ocr-config'
import {readConnection,type ZoteroLike} from '@/zotero/runtime'
import {readTranslationInterface} from '@/zotero/translation-interface'
import {McpError,type Context} from '../types'

export const services=['crossref','openlibrary','frontier','lineage','download','translation','analysis','review','ocr'] as const
export type Service=typeof services[number]
export type Consent={signature:string;limit:number}
export type Policy=Partial<Record<Service,Consent>>
export type Limits=Partial<Record<Service,number>>
export function model(host:ZoteroLike,service:Service) {
  return featureModelState(host,service==='translation'?'translation':service==='review'?'chat':'analysis')
}
async function signature(host:ZoteroLike,service:Service) {
  let info:unknown='public-v1'
  if(service==='lineage') info=['openalex-v1',await readLineageCredential(host)]
  else if(service==='ocr') {
    const engine=ocrEngine(host)
    if(engine==='local') info=engine
    else if(engine==='jadense') info=[engine,readConnection(host)]
    else { const config=await cloudOCRConfig(host,engine);requireCloudOCR(config);info=config }
  } else if(['translation','analysis','review'].includes(service)) {
    const mode=readTranslationInterface(host,'document')
    if(service==='translation' && mode.kind==='machine') info=mode
    else {
      const target=model(host,service)
      if(!target.ready) throw new McpError('SERVICE_UNAVAILABLE')
      let subscriber:unknown
      if(target.route==='subscription') {
        const account=target.subscription && readSubscriptionCredential(host,target.subscription.provider)?.account
        if(!account?.userId && !account?.email && !account?.accountId) throw new McpError('SERVICE_UNAVAILABLE')
        subscriber=[account.accountId,account.userId,account.email]
      }
      info=[target.selection,'config' in target?target.config:null,'subscription' in target?target.subscription:null,subscriber,
        target.route==='jadense'?readConnection(host):null]
    }
  }
  return requestHash(JSON.stringify([service,info]))
}
export async function approve(host:ZoteroLike,limits:Limits={}) {
  const policy:Policy={}
  for(const s of services) {
    const limit=limits[s]
    if(limit===undefined) continue
    if(!Number.isSafeInteger(limit)||limit<1||limit>100000) throw new McpError('INVALID_LIMIT')
    try {policy[s]={signature:await signature(host,s),limit}}
    catch {throw new McpError('SERVICE_UNAVAILABLE',s)}
  }
  return policy
}

export type Guard=()=>Promise<void>
type RecordState<T>={scope:string; hash:string; state:'pending'|'unknown'|'complete'; value?:T; billing?:string; providerStatus?:string}
function statusCode(value:unknown) {
  return typeof value==='string' && /^[a-z_]{1,48}$/.test(value)?value:undefined
}
const inflight=new Set<string>()
const identity=(ctx:Context,service:Service,operationID:string)=>requestHash(JSON.stringify([ctx.connectionID,service,operationID]))
export async function operationState(ctx:Context,service:Service,operationID:string) {
  ctx.check()
  const id=await identity(ctx,service,operationID)
  const row=await ctx.store.get<RecordState<unknown>>('dispatch_'+id)
  ctx.check()
  if(!row || row.scope!==ctx.scope || !ctx.policy?.[service]) throw new McpError('OPERATION_UNAVAILABLE')
  return {id,state:inflight.has(id)?'running':row.state==='complete'?'complete':'unknown',
    billing:row.billing??'unknown',providerStatus:row.providerStatus}
}
let tail=Promise.resolve()
function serialized<T>(work:()=>Promise<T>) {
  const result=tail.then(work)
  tail=result.then(()=>undefined,()=>undefined)
  return result
}
export const usageKey=(id:string,service:Service)=>'usage_'+id+'_'+service+'_'+new Date().toISOString().slice(0,10)
// Reserve before dispatch, and commit the outcome before returning. A crash
// between those commits leaves an uncertain operation, never a free retry.
export async function dispatch<T>(ctx:Context,service:Service,operationID:string,input:unknown,
  send:(guard:Guard,id:string,recoveryBatch?:string)=>Promise<T>,units=1,pollOnly=false):Promise<T> {
  const grant=ctx.policy?.[service]
  if(!grant) throw new McpError('SERVICE_NOT_AUTHORIZED',service)
  const guard=async()=>{
    ctx.check()
    if(grant.signature!==await signature(ctx.zotero,service)) throw new McpError('SERVICE_CHANGED',service)
    ctx.check()
  }
  const id=await identity(ctx,service,operationID)
  let recoveryBatch:string|undefined
  const key='dispatch_'+id,hash=await requestHash(JSON.stringify(input))
  const state:RecordState<T>={scope:ctx.scope,hash,state:'pending'}
  const previous=await serialized(async()=>{
    await guard()
    const row=await ctx.store.get<RecordState<T>>(key)
    if(row) {
      if(row.scope!==ctx.scope || row.hash!==hash) throw new McpError('OPERATION_CONFLICT')
      if(row.state==='complete') return row
      if(pollOnly && service==='ocr' && !inflight.has(id)) {
        recoveryBatch=(await ctx.store.get<{batch:string}>('ocr_batch_'+id))?.batch
        if(recoveryBatch) {inflight.add(id);return}
      }
      throw new McpError('OUTCOME_UNKNOWN','Check the original service before submitting another operation.')
    }
    const counter=usageKey(ctx.connectionID,service)
    const used=await ctx.store.get<number>(counter)??0
    if(!Number.isSafeInteger(units)||units<1||used+units>grant.limit) throw new McpError('USAGE_LIMIT',service)
    ctx.check()
    await ctx.store.set(counter,used+units)
    await ctx.store.set(key,state)
    inflight.add(id)
  })
  if(previous) {await guard();return previous.value!}
  try {
    await guard()
    const value=await send(guard,id,recoveryBatch)
    await guard()
    const billing=service==='ocr'?statusCode((value as {billing?:unknown})?.billing):undefined
    await ctx.store.set(key,{...state,state:'complete',value,billing})
    ctx.check()
    return value
  } catch(error) {
    const outcome=service==='ocr'?(error as {ocrStatus?:{billingStatus?:string;status?:string}})?.ocrStatus:undefined
    await ctx.store.set(key,{...state,state:'unknown',billing:statusCode(outcome?.billingStatus),providerStatus:statusCode(outcome?.status)})
    ctx.check()
    if(error instanceof McpError) throw error
    throw new McpError('OUTCOME_UNKNOWN','Verify provider status and billing before retrying.')
  } finally {inflight.delete(id)}
}
export function network(ctx:Context,guard:Guard,multi=false,subscription=false,readOnly=false):typeof fetch {
  let sent=false,refreshed=false
  return async (input,init)=>{
    if(readOnly && (init?.method??'GET').toUpperCase()!=='GET') throw new McpError('RETRY_BLOCKED')
    const refresh=subscription && String(input)===OPENAI_OAUTH_TOKEN_URL
    if(refresh?refreshed:sent&&!multi) throw new McpError('RETRY_BLOCKED')
    const win=ctx.zotero.getMainWindow?.()
    if(!win) throw new McpError('SERVICE_UNAVAILABLE')
    if(refresh) refreshed=true
    else sent=true
    await guard()
    return win.fetch(input,{...init,redirect:'error',credentials:'omit',signal:init?.signal??ctx.signal})
  }
}
