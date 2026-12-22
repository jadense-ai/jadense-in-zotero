import { z } from 'zod'
import { requestHash } from '@/chat/request-hash'
import { McpError, refSchema, tool, type Context, type Ref, type Tool } from '../types'
import { batches, execute, loadRows, open, persist, saveHeader, serialize, summary, type Batch, type Reversal,
  type Row, type Summary } from './journal'
import { bibtex, canonicalDOI, canonicalISBN, duplicates, identifiers, verifyImportTarget } from './metadata'
import { readItem } from './native'
import { plan, previewSummary } from './plan'
import { changes, identity, reasonFor, requireWrite, rows, same, stable, taskID, type Change, type Kind, type Request } from './schema'

type Step = { inputIndex:number; change:Change; dependsOn?:number }
function target(change:Change) {
  return 'ref' in change ? change.ref : 'parent' in change ? change.parent : undefined
}

async function expand(ctx: Context, inputs:Change[]) {
  const steps:Step[] = []
  const add = (step:Step) => {
    requireWrite(steps.length < 300,'BATCH_LIMIT')
    steps.push(step)
  }
  for (const [inputIndex,change] of inputs.entries()) {
    ctx.check(target(change)?.libraryID)
    if ('libraryID' in change) ctx.check(change.libraryID ?? ctx.personal)
    if (change.kind === 'manage_attachments' && change.source) ctx.check(change.source.libraryID)
    if (change.kind !== 'import_references') {
      add({inputIndex,change})
      continue
    }
    const libraryID = change.libraryID ?? ctx.personal
    ctx.check(libraryID)
    requireWrite([change.metadata,change.doi,change.isbn,change.bibtex].filter(Boolean).length === 1, 'ONE_IMPORT_SOURCE_REQUIRED')
    const records = change.bibtex ? await bibtex(ctx,change.bibtex) : [change.metadata]
    for (const metadata of records) {
      const dependsOn = steps.length
      add({inputIndex,change:{kind:'import_references',libraryID,metadata,doi:change.doi,isbn:change.isbn}})
      // Only the actual, read-back reference may replace this placeholder.
      const ref = {libraryID,key:''}
      if (change.collections?.length) add({inputIndex,dependsOn,change:{kind:'manage_collections',ref,add:change.collections}})
      if (change.downloadPDF) add({inputIndex,dependsOn,change:{kind:'manage_attachments',parent:ref,action:'download'}})
    }
  }
  return steps
}

async function dependent(ctx:Context, step:Step, steps:Step[], results:Row[]):Promise<Change> {
  const {change,dependsOn} = step
  if (dependsOn === undefined) return change
  const previous = results[dependsOn]
  requireWrite(previous.ref && (previous.status === 'applied' || previous.status === 'reused'), 'DEPENDENCY_INCOMPLETE')
  // Resuming an interrupted import must not attach files or classify a subsequently edited paper.
  const source = steps[dependsOn].change
  requireWrite(source.kind==='import_references','INVALID_DEPENDENCY')
  const query = source.metadata ? identifiers(source.metadata) :
    source.doi ? {doi:canonicalDOI(source.doi)} : {isbn:canonicalISBN(source.isbn!)}
  verifyImportTarget(ctx,await readItem(ctx,previous.ref),query)
  if (change.kind === 'manage_collections') return {...change,ref:previous.ref}
  if (change.kind === 'manage_attachments') return {...change,parent:previous.ref}
  throw new McpError('INVALID_DEPENDENCY')
}

export async function apply(ctx:Context,request:Request,inputs:Change[]) {
  return serialize(ctx,async()=>{
    const {previous,header} = await open(ctx,request.idempotencyKey,{type:'apply',taskID:request.taskID,inputs})
    if (previous && previous.type !== 'apply') throw new McpError('IDEMPOTENCY_CONFLICT')
    const results = previous ? await loadRows(ctx,previous) : []
    if (previous && results.every(row=>row.status !== 'pending')) return summary(previous,results)
    const steps = await expand(ctx,inputs)
    const planHash = await requestHash(stable(steps))
    const batch:Batch = previous ?? { ...header,taskID:request.taskID,type:'apply',planHash,
      entries:steps.map(({change,inputIndex})=>({kind:change.kind,inputIndex})) }
    requireWrite(batch.planHash === planHash,'PLAN_CHANGED')
    if (!previous) await saveHeader(ctx,batch)
    ctx.progress(0,steps.length)
    for (const [index,step] of steps.entries()) {
      ctx.check()
      if (results[index] && results[index].status !== 'pending') {
        ctx.progress(index+1,steps.length)
        continue
      }
      const base = {index,inputIndex:step.inputIndex,kind:step.change.kind}
      let change = step.change
      let prepared
      try {
        change = await dependent(ctx,step,steps,results)
        prepared = await plan(ctx,change,batch.batchID+'-'+index)
      } catch (error) {
        ctx.check()
        const reason = reasonFor(error)
        if (reason === 'ACCESS_DENIED') throw error
        const uncertain = ['CHECK_PREVIOUS_DOWNLOAD','OUTCOME_UNKNOWN'].includes(reason)
        const ref = target(change)
        const failed:Row = {...base,status:uncertain ? 'review' : reason === 'NATIVE_FAILURE' ? 'failed':'skipped',
          reason,ref:ref?.key ? ref : undefined}
        await persist(ctx,batch,failed)
        results[index] = failed
      }
      if (prepared?.status === 'ready') {
        const {effect,copy} = prepared
        try {
          results[index] = await execute(ctx,batch,{...base,status:'pending',effect,ref:effect.ref},false,copy?.path)
        } finally {
          if (copy) await copy.cleanup().catch(()=>{})
        }
      } else if (prepared) {
        results[index] = {...base,status:prepared.status,ref:prepared.ref}
        await persist(ctx,batch,results[index])
      }
      ctx.progress(index+1,steps.length)
      if (index % 10 === 9) await new Promise<void>(resolve=>setTimeout(resolve,0))
    }
    ctx.check()
    return summary(batch,results)
  })
}

async function preview(ctx:Context,inputs:Change[]) {
  const results = []
  const steps = await expand(ctx,inputs)
  for (const [index,step] of steps.entries()) {
    const {change,inputIndex,dependsOn} = step
    const base = {index,inputIndex,kind:change.kind}
    if (dependsOn !== undefined) {
      results.push({...base,status:'dependent',dependsOn})
      continue
    }
    try {
      const candidate = await plan(ctx,change,'preview',true)
      if (candidate.status === 'ready') {
        try { results.push({...base,status:'ready',...previewSummary(candidate.effect)}) }
        finally { if (candidate.copy) await candidate.copy.cleanup() }
      } else results.push({...base,...candidate})
    } catch (error) {
      ctx.check()
      results.push({...base,status:'skipped',reason:reasonFor(error)})
    }
  }
  ctx.check()
  return {results}
}

const batchID = z.string().regex(/^[0-9a-f]{32}$/)
const historyFilter = z.strictObject({
  batchID:batchID.optional(),taskID:taskID.optional(),since:z.iso.datetime().optional(),
  ref:refSchema.optional(),limit:z.number().int().min(1).max(50).optional(),
})
function relates(row:Row,ref:Ref) {
  if (same(row.ref,ref)) return true
  const effect = row.effect
  if (!effect) return false
  if ('edit' in effect) return effect.edit.type === 'attach' && same(effect.edit.parent,ref)
  const {create} = effect
  return create.type === 'note' && same(create.parent,ref) || create.type === 'annotation' && same(create.highlight.parent,ref) ||
    create.type === 'copy' && same(create.file.parent,ref)
}
async function history(ctx:Context,filter:z.infer<typeof historyFilter>) {
  return serialize(ctx,async()=>{
    const {ref} = filter
    ctx.check(ref?.libraryID)
    const list:Summary[] = []
    for (const batch of await batches(ctx,filter)) {
      const rows = await loadRows(ctx,batch)
      const selected = ref ? rows.filter(row=>relates(row,ref)) : rows
      if (selected.length) list.push(summary(batch,selected))
      if (list.length >= (filter.limit ?? 10)) break
    }
    ctx.check()
    return {batches:list}
  })
}

const undoSchema = z.strictObject({...identity,batchID:batchID.optional(),indexes:z.array(z.number().int().min(0).max(299)).min(1).max(300).optional()})
async function undo(ctx: Context, filter: z.infer<typeof undoSchema>) {
  return serialize(ctx,async()=>{
    requireWrite(Boolean(filter.batchID) !== Boolean(filter.taskID) && (!filter.indexes || filter.batchID),'ONE_UNDO_TARGET_REQUIRED')
    const {header,previous} = await open(ctx,filter.idempotencyKey,{type:'undo',filter})
    if (previous && previous.type !== 'undo') throw new McpError('IDEMPOTENCY_CONFLICT')
    if (previous?.results) {
      for (const group of previous.results) for (const row of group.results) ctx.check(row.ref?.libraryID)
      return {batches:previous.results}
    }
    const selected = previous ? [] : await batches(ctx,filter)
    const targets = previous ? previous.targets : selected.map(row=>row.batchID)
    requireWrite(targets.length,'RECEIPT_UNAVAILABLE')
    const record:Reversal = previous ?? {...header,type:'undo',targets}
    if (previous) {
      for (const id of targets) selected.push(...await batches(ctx,{batchID:id}))
    } else await saveHeader(ctx,record)
    const results:Summary[] = []
    const indexes=filter.indexes && new Set(filter.indexes)
    const total=indexes?.size ?? selected.reduce((sum,batch)=>sum+batch.entries.length,0)
    let done=0
    ctx.progress(done,total)
    for (const source of selected) {
      const rows = await loadRows(ctx,source)
      requireWrite(!filter.indexes || filter.indexes.every(i=>i < rows.length),'INDEX_OUT_OF_RANGE')
      for (let i = rows.length-1; i >= 0; --i) {
        ctx.check()
        const row = rows[i]
        if (!indexes || indexes.has(i)) {
          if (row.status === 'applied') rows[i] = await execute(ctx,source,row,true)
          else if (row.status === 'pending') {
            // A late retry may not revive unstarted writes after an explicit undo.
            rows[i] = {...row,status:'skipped',reason:'CANCELLED_BY_UNDO'}
            await persist(ctx,source,rows[i])
          }
          ctx.progress(++done,total)
        }
      }
      results.push(summary(source,rows.filter(row=>!indexes || indexes.has(row.index))))
    }
    await saveHeader(ctx,{...record,results})
    return {batches:results}
  })
}

const descriptions:Record<Kind,string> = {
  create_note:'Create escaped plain-text child notes. Reuse exact matches.',
  update_note:'Update or append to notes with the beforeHash (noteHash from get_notes).',
  create_annotation:'Highlight verified evidenceId with exact PDF coordinates. No inferred positions.',
  update_metadata:'Edit fields using matching before and after keys. Include all creators when editing creators. Respect Better BibTeX ownership.',
  manage_tags:'Add/remove only listed tags, preserving other tags.',
  manage_collections:'Add/remove item membership using collection keys in the same library.',
  create_collection:'Create or reuse collections, optionally within a parent. Defaults to personal library.',
  update_collection:'Rename or move a collection using its prior name and parentKey (null at root).',
  import_references:'One source per row: DOI, ISBN, BibTeX, or selected frontier metadata. Personal by default. Explicit downloadPDF uses authorized OA sources.',
  manage_attachments:'Attach standalone PDF, copy stored PDF in same library, or download authorized open-access PDF by parent DOI.',
}

function single(kind:Kind) {
  return tool(kind,descriptions[kind]+' Use a stable idempotencyKey for retries.',
    z.strictObject({...identity,rows:z.array(rows[kind]).min(1).max(100)}),async(ctx,input)=>{
      const operations = input.rows.map(row=>({...row,kind})) as Change[]
      return apply(ctx,input,operations)
    },'write')
}

export const writeTools:Tool[] = [
  tool('apply_changes','Apply mixed reversible Zotero changes in order. Reuse the same idempotencyKey on retry. Use taskID to group batches.',
    z.strictObject({...identity,changes}),(ctx,input)=>apply(ctx,input,input.changes),'write'),
  tool('preview_changes','Check proposed changes without writing or dispatching remote lookups.',
    z.strictObject({changes}),(ctx,input)=>preview(ctx,input.changes),'write'),
  ...(Object.keys(rows) as Kind[]).map(single),
  tool('get_changes','List operation receipts for this connection and scope. Filter by batch, task, timestamp or Zotero item.',historyFilter,history,'write'),
  tool('undo_changes','Conditionally reverse one batch or task in reverse order. Optional zero-based indexes for a batch. Preserve subsequent edits.',
    undoSchema,undo,'write'),
  tool('check_duplicates','Same-library duplicate candidates with matching reasons and version cautions. Does not merge.',
    z.strictObject({refs:z.array(refSchema).min(1).max(100)}),(ctx,{refs})=>duplicates(ctx,refs)),
]
