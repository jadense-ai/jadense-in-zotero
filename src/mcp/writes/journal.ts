import { requestHash } from '@/chat/request-hash'
import { McpError, type Context, type Ref } from '../types'
import { copyFile, releaseCopy } from './attachments'
import { commit, inspect } from './commit'
import type { Effect } from './plan'
import { reasonFor, requireWrite, stable, type Kind } from './schema'

type Outcome = 'applied'|'undone'|'failed'|'skipped'|'reused'|'unchanged'|'review'
type Stage = 'pending'|'observed'|'undo_pending'|'undo_observed'
export type Row = {
  index:number; inputIndex:number; kind:Kind; status:Outcome|Stage; effect?:Effect; ref?:Ref; reason?:string
}
type Header = {
  batchID:string; connectionID:string; scope:string; digest:string; taskID?:string; createdAt:string
}
export type Batch = Header & {type:'apply'; planHash:string; entries:{kind:Kind; inputIndex:number}[]}
export type Reversal = Header & {type:'undo'; targets:string[]; results?:Summary[]}
type Result = ReturnType<typeof publicRow>
export type Summary = {batchID:string; taskID?:string; createdAt:string; results:Result[]}

// Same native profile, one write at a time. Reads and long non-writing requests remain concurrent.
const queues = new WeakMap<object,Promise<void>>()
export function serialize<T>(ctx:Context,fn:()=>Promise<T>) {
  const previous = queues.get(ctx.zotero) ?? Promise.resolve()
  const next = previous.then(() => {
    ctx.check()
    return fn()
  })
  queues.set(ctx.zotero,next.then(()=>{},()=>{}))
  return next
}

const prefix = (ctx:Context) => 'changes-' + ctx.connectionID + '-'
const name = (ctx:Context,id:string) => prefix(ctx) + id
const rowName = (batch:Batch,index:number) => 'effect-' + batch.batchID + '-' + index

/** Reject mismatched, damaged or future records before interpreting any undo instructions. */
async function read<T>(ctx:Context,key:string): Promise<T | undefined> {
  const raw = await ctx.store.get<{version:number;payload:T;hash:string}>(key)
  ctx.check()
  if (raw === undefined) return
  requireWrite(raw?.version === 1 && raw.hash === await requestHash(stable([key,raw.payload])), 'JOURNAL_DAMAGED')
  return raw.payload
}
async function write(ctx:Context,key:string,payload:unknown) {
  const hash = await requestHash(stable([key,payload]))
  ctx.check()
  try { await ctx.store.set(key,{version:1,payload,hash}) }
  catch { throw new McpError('JOURNAL_UNAVAILABLE') }
  ctx.check()
}

export async function open(ctx:Context,idempotencyKey:string,inputs:unknown) {
  const id = (await requestHash(stable([ctx.connectionID,idempotencyKey]))).slice(0,32)
  const digest = await requestHash(stable(inputs))
  const previous = await read<Batch|Reversal>(ctx,name(ctx,id))
  if (previous) {
    requireWrite(previous.scope === ctx.scope && previous.connectionID === ctx.connectionID, 'RECEIPT_UNAVAILABLE')
    requireWrite(previous.digest === digest, 'IDEMPOTENCY_CONFLICT')
  }
  const header:Header = {batchID:id, digest, connectionID:ctx.connectionID, scope:ctx.scope,createdAt:new Date().toISOString()}
  return {previous,header}
}
export function saveHeader(ctx:Context, batch:Batch|Reversal) {
  return write(ctx,name(ctx,batch.batchID),batch)
}
export async function batches(ctx:Context,filter:{batchID?:string;taskID?:string;since?:string}) {
  const keys = filter.batchID ? [name(ctx,filter.batchID)] : await ctx.store.keys(prefix(ctx))
  const found:Batch[] = []
  for (const key of keys) {
    const batch = await read<Batch|Reversal>(ctx,key)
    if (!batch || batch.connectionID !== ctx.connectionID || batch.scope !== ctx.scope || batch.type !== 'apply') continue
    if (filter.taskID && batch.taskID !== filter.taskID || filter.since && Date.parse(batch.createdAt) < Date.parse(filter.since)) continue
    found.push(batch)
  }
  if (filter.batchID && !found.length) throw new McpError('RECEIPT_UNAVAILABLE')
  return found.sort((a,b)=> b.createdAt.localeCompare(a.createdAt))
}
function guard(ctx:Context,row:Row) {
  ctx.check(row.ref?.libraryID)
  if (row.effect) ctx.check(row.effect.ref.libraryID)
}
export function persist(ctx:Context,batch:Batch,row:Row) {
  guard(ctx,row)
  return write(ctx,rowName(batch,row.index),row)
}
export function publicRow(row:Row) {
  const {index,inputIndex,kind,status,ref,reason} = row
  const canUndo = status === 'applied'
  return {index,inputIndex,kind,status:canUndo && reason ? 'skipped' as const : status,ref,reason,canUndo}
}
export function summary(batch:Batch,rows:Row[]): Summary {
  return {batchID:batch.batchID,taskID:batch.taskID,createdAt:batch.createdAt,results:rows.map(publicRow)}
}
const unresolved = (status:Row['status']) => ['pending','observed','undo_pending','undo_observed'].includes(status)

/** "Observed" is written inside Zotero's transaction. An unobserved intent alone never proves ownership. */
async function reconcile(ctx:Context,batch:Batch,row:Row):Promise<Row> {
  if (!unresolved(row.status) || !row.effect) return row
  const undo = row.status === 'undo_pending' || row.status === 'undo_observed'
  const observed = row.status === 'observed' || row.status === 'undo_observed'
  const actual = await inspect(ctx,row.effect).catch(()=>'conflict')
  guard(ctx,row)
  const expected = undo ? ('create' in row.effect ? 'undone' : 'before') : 'applied'
  const original = undo ? 'applied' : 'before'
  if (!undo && actual==='before' && 'create' in row.effect && row.effect.create.type==='copy') {
    const result=await releaseCopy(ctx,row.effect.ref,row.effect.create.file)
    guard(ctx,row)
    if (result!=='released') {
      const review:Row={...row,status:'review',reason:'ATTACHMENT_REVIEW'}
      await persist(ctx,batch,review)
      return review
    }
  }
  let next:Row
  if (actual === expected && observed) next = {...row,status:undo?'undone':'applied',reason:undefined}
  else if (actual === original && undo) next = {...row,status:'applied',reason:'UNDO_INTERRUPTED'}
  else if (actual === original && !observed) return row // explicit replay may retry a rolled-back native tx
  else next = {...row,status:'review',reason:'OUTCOME_UNCERTAIN'}
  await persist(ctx,batch,next)
  return next
}

export async function loadRow(ctx:Context,batch:Batch,index:number) {
  const row = await read<Row>(ctx,rowName(batch,index))
  if (!row) return
  guard(ctx,row)
  return reconcile(ctx,batch,row)
}
export async function loadRows(ctx:Context,batch:Batch): Promise<Row[]> {
  const rows:Row[] = []
  for (const [index,entry] of batch.entries.entries()) {
    rows.push(await loadRow(ctx,batch,index) ?? {index,...entry,status:'pending',reason:'NOT_STARTED'})
  }
  return rows
}

export async function execute(ctx:Context,batch:Batch,row:Row,undo:boolean,path?:string):Promise<Row> {
  const {effect} = row
  requireWrite(effect,'JOURNAL_DAMAGED')
  const intent:Row = {...row,reason:undefined,status:undo?'undo_pending':'pending'}
  await persist(ctx,batch,intent)
  let observed = false
  const copy = !undo && 'create' in effect && effect.create.type==='copy' ? effect.create.file : undefined
  try {
    const destination=copy && path ? await copyFile(ctx,effect.ref,copy,path,()=>persist(ctx,batch,intent)) : undefined
    await commit(ctx,effect,undo,async () => {
      const stage = undo?'undo_observed':'observed'
      await persist(ctx,batch,{...intent,status:stage})
      observed = true
    },destination)
  } catch (error) {
    const cleanup=copy?.owned ? await releaseCopy(ctx,effect.ref,copy) : undefined
    guard(ctx,row)
    if (cleanup==='review' || cleanup==='registered' && !observed) {
      const review:Row={...intent,status:'review',reason:'ATTACHMENT_REVIEW'}
      await persist(ctx,batch,review)
      return review
    }
    if (error instanceof McpError && error.code.startsWith('JOURNAL_')) throw error
    if (observed) return reconcile(ctx,batch,{...intent,status:undo?'undo_observed':'observed'})
    const reason = reasonFor(error)
    const failed:Row = {...intent,status:undo?'applied':reason === 'NATIVE_FAILURE'?'failed':'skipped',reason}
    await persist(ctx,batch,failed)
    return failed
  }
  const finished:Row = {...intent,status:undo?'undone':'applied'}
  await persist(ctx,batch,finished)
  return finished
}
