import { z } from 'zod'
import { McpError, tool, type Context, type SourceVersion, type Ref } from './types'
import {currentVersion} from './semantic/catalog'
import {lookup} from './reading/host'
import {folders} from './reading/library'
import {captureTaskSelection,restoreTaskSelection,type TaskSelection} from './reading/cursor'

type Task = {
  taskID: string; name: string; scope: string; libraries: readonly number[]; input: Record<string, unknown>
  state: 'running' | 'cancelled' | 'interrupted' | 'complete' | 'failed'
  done: number; total: number; updated: number; error?: string
  sources?: SourceVersion[]
  refs?: Ref[]
  collections?: Ref[]
  selection?: TaskSelection
}
function sources(value:unknown) {
  const found=new Map<string,SourceVersion>()
  const refs=new Map<string,Ref>()
  const collections=new Map<string,Ref>()
  function visit(item:unknown) {
    if(!item || typeof item!=='object') return
    if(Array.isArray(item)) {item.forEach(visit);return}
    if ('error' in item && item.error) return
    const {ref,attachmentKey,version}=item as Partial<SourceVersion>
    if(ref && Number.isSafeInteger(ref.libraryID) && typeof ref.key==='string') {
      const map='objectType' in item && item.objectType==='collection'?collections:refs
      map.set(ref.libraryID+'/'+ref.key,ref)
    }
    if(ref && Number.isSafeInteger(ref.libraryID) && typeof ref.key==='string' &&
      typeof attachmentKey==='string' && typeof version==='string') {
      found.set([ref.libraryID,ref.key,attachmentKey,version].join('/'),{ref,attachmentKey,version})
    }
    Object.values(item).forEach(visit)
  }
  visit(value)
  return {sources:[...found.values()],refs:[...refs.values()],collections:[...collections.values()]}
}
async function validateSources(ctx:Context,task:Task) {
  for(const ref of task.refs??[]) await lookup(ctx,ref)
  const libraries=new Map<number,Set<string>>()
  for(const ref of task.collections??[]) {
    if(!libraries.has(ref.libraryID)) {
      const values=await folders(ctx,ref.libraryID)
      libraries.set(ref.libraryID,new Set([...values.values()].map(c=>c.key)))
    }
    if(!libraries.get(ref.libraryID)?.has(ref.key)) throw new McpError('COLLECTION_UNAVAILABLE')
  }
  for(const {ref,attachmentKey,version} of task.sources??[]) {
    const digest=await currentVersion(ctx,ref,{...ref,key:attachmentKey})
    if(digest!==version) throw new McpError('PDF_VERSION_CHANGED')
  }
}
const ref = z.strictObject({taskID: z.string().regex(/^[a-f0-9]{32}$/)})
const active = new Map<string, AbortController>()
const completed = new Map<string, {connection:string; value: Record<string,unknown>; time: number}>()
const key = (id:string) => 'task_' + id
function info(task: Task) {
  const {taskID, name, state, done, total, updated, error} = task
  return {taskID, name, state, done, total, updated, error}
}
async function load(ctx: Context, id: string) {
  const task = await ctx.store.get<Task>(key(id))
  ctx.check()
  if (!task || task.scope !== ctx.scope || task.libraries?.join(',')!==ctx.libraries.join(',')) throw new McpError('TASK_UNAVAILABLE')
  if (task.state === 'running' && !active.has(id)) task.state = 'interrupted'
  return task
}

async function launch(ctx: Context, task: Task) {
  ctx.check()
  ctx.validate?.(task.name,task.input)
  const input=task.selection?restoreTaskSelection(ctx,task.input,task.selection):task.input
  task.selection??=captureTaskSelection(ctx,input)
  await validateSources(ctx,task)
  if (active.size >= 4 || active.has(task.taskID)) throw new McpError('BUSY')
  const control = new AbortController()
  active.set(task.taskID, control)
  completed.delete(task.taskID)
  task.state = 'running'
  task.updated = Date.now()
  task.error = undefined
  const save = () => ctx.store.set(key(task.taskID),task)
  try { await save(); ctx.check() } catch (error) { active.delete(task.taskID); throw error }
  let stamp = Date.now()
  const run = async () => {
    try {
      const value = await ctx.fork(control, (done, total) => {
        task.done = done
        task.total = total
        if (Date.now() - stamp > 500) {
          stamp = task.updated = Date.now()
          void save().catch(() => control.abort())
        }
      }, task.name, input,async({ref,attachmentKey,version})=>{
        const known=task.sources?.find(s=>s.ref.libraryID===ref.libraryID&&s.ref.key===ref.key&&s.attachmentKey===attachmentKey)
        if(known) {
          if(known.version!==version) throw new McpError('PDF_VERSION_CHANGED')
          return
        }
        ;(task.sources??=[]).push({ref,attachmentKey,version})
        await save()
      })
      ctx.check()
      if (control.signal.aborted) throw new McpError('CANCELLED')
      task.state = 'complete'
      if(!('batchID' in value || 'batches' in value)) {
        const found=sources(value)
        task.sources=[...task.sources??[],...found.sources.filter(s=>!task.sources?.some(p=>p.ref.libraryID===s.ref.libraryID && p.attachmentKey===s.attachmentKey && p.version===s.version))]
        task.refs=found.refs
        task.collections=found.collections
      }
      if (completed.size >= 16) completed.delete(completed.keys().next().value!)
      completed.set(task.taskID, {connection:ctx.connectionID,value, time: Date.now()})
    } catch (e) {
      task.state = control.signal.aborted ? 'cancelled' : 'failed'
      task.error = e instanceof McpError ? e.code : 'TOOL_FAILED'
    } finally {
      task.updated = Date.now()
      try { await save() } finally { active.delete(task.taskID) }
    }
  }
  const work=run().catch(() => undefined)
  ctx.track?.(work)
  return info(task)
}
export function clearTaskCache(connection?:string) {
  for(const [id,result] of completed) if(!connection||result.connection===connection) completed.delete(id)
}
export const taskTools = [
  tool('start_task','Run a long research or batch tool asynchronously. Use stable operation IDs for writes and paid services.',
    z.strictObject({name:z.string().regex(/^[a-z_]{2,64}$/), input:z.record(z.string(),z.unknown())}),
    async (ctx, {name,input}) => {
      if (name.endsWith('_task') || name === 'get_context') throw new McpError('INVALID_TASK')
      return launch(ctx, {taskID:ctx.id(), scope:ctx.scope,libraries:ctx.libraries, name,input, state:'running',done:0,total:0,updated:Date.now()})
    }),
  tool('get_task','Poll progress and fetch the result while current. Resume interrupted tasks with the same arguments.',ref,
    async (ctx,{taskID}) => {
      const task = await load(ctx,taskID)
      const result = completed.get(taskID)
      const available = result && Date.now()-result.time < 300000
      if(available) {
        try { await validateSources(ctx,task) }
        catch(error) { completed.delete(taskID);throw error }
      }
      if (!available) completed.delete(taskID)
      const {images,...value}=available?result.value:{}
      return {...info(task), images,result:available ? value : undefined, resultExpired:task.state==='complete' && !available}
    }),
  tool('cancel_task','Stop future steps. Committed changes have separate undo receipts.',ref,
    async (ctx,{taskID}) => {
      const task = await load(ctx,taskID)
      active.get(taskID)?.abort()
      return {...info(task), cancellationRequested: active.has(taskID)}
    }),
  tool('resume_task','Resume from durable arguments. Completed calls require explicit replay after results expire.',ref.extend({replay:z.boolean().optional()}),
    async (ctx,{taskID,replay}) => {
      const task = await load(ctx,taskID)
      if (task.state==='complete' && !replay) return info(task)
      return launch(ctx,task)
    }),
]
