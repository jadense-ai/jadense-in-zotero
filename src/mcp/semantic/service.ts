import type { ZoteroLike } from '@/zotero/runtime'
import type { DocumentTask } from '@/zotero/document-store'
import { McpError, type Context, type Ref, type Store } from '../types'
import { pause } from '../reading/host'
import { ModelWorker, LoopbackEngine, defaultModel, installModel, modelRevision, sha256, uninstallModel, type Engine, type EngineOptions } from './model'
import { catalog, currentVersion, fileStamp, keyOf, OcrCatalog, scanPages, type RecordEntry } from './catalog'
import { Shards } from './storage'
import { quantize, type Fragment } from './ranking'
import manifest from './model.json'

type Settings = EngineOptions & { enabled:boolean; paused:boolean; limitMB:number; owner?:string }
type Target = {dimensions:number;fingerprint?:Float32Array;engine?:Engine}
export type Options = Partial<EngineOptions> & { directory?:string; limitMB?:number }
export type Control = 'install'|'import'|'configure'|'pause'|'resume'|'clear'|'uninstall'|'retry'
type Phase = 'off'|'paused'|'starting'|'installing'|'metadata'|'fulltext'|'ready'|'error'
type Host = ZoteroLike & {
  Users?: { getCurrentUserID(): number | false }
  DataDirectory?: { dir: string }
  Notifier?: {
    registerObserver(observer: { notify(event:string,type:string,ids?:number[]):void },types:string[],id:string): string
    unregisterObserver(id:string): void
  }
  __jadenseDocumentJobs?: {list():DocumentTask[]; subscribe?(fn:()=>void):()=>void}
}
export const initial = ():Settings => ({ ...defaultModel,enabled:false,paused:false,limitMB:2048 })
export function blank() {
  return { ...initial(),phase:'off' as Phase,error:undefined as string|undefined,indexed:0,total:0,fulltext:0,estimatedMB:0,usedMB:0 }
}

const settingsKey = 'semantic-settings'
const shardPrefix = 'semantic-index-'
const wait = (ms:number) => new Promise<void>(resolve=>setTimeout(resolve,ms))
const denied = ():never => { throw new McpError('ACCESS_DENIED') }

export class SemanticIndex {
  papers = new Map<string,RecordEntry>()
  private settings = initial()
  private state = blank()
  private engine?: Engine
  private upgrade?: {engine:Engine;settings:Settings}
  private observer?: string
  private controlTask?: AbortController
  private background?: AbortController
  private rerun?: ReturnType<typeof setTimeout>
  private idle?: ReturnType<typeof setTimeout>
  private stopped = false
  private foreground = 0
  private dimensions = 0
  private profile = ''
  private owner = ''
  private generation = ''
  private fingerprint?: Float32Array
  private privateVectors = new Map<string,Int8Array>()
  private preferred = new Set<string>()
  private knownExtractions = new Set<string>()
  private ocrChanges = new Set<string>()
  private changedItems = new Map<number,number>()
  private invalidatedFiles = new Set<string>()
  private revision = 0
  private lastAudit = 0
  private unsubscribe?: ()=>void
  private dirty = false
  private stores = new Set<Promise<void>>()

  constructor(readonly zotero: Host, readonly store: Store, private libraries: () => number[]) {}

  async start() {
    const raw = await this.store.get<Settings>(settingsKey)
    if (this.stopped) return
    if (raw) this.settings = raw
    this.owner = this.identity()
    this.profile = await sha256(this.zotero,this.owner)
    if (this.stopped) return
    this.observer = this.zotero.Notifier?.registerObserver({
      notify:(_event,type,ids)=>{
        if (type==='item' && ids?.length && this.settings.enabled && this.libraries().length) {
          this.revision++
          for (const id of ids) this.changedItems.set(Number(id),this.revision)
        }
        this.changed()
      },
    },['item','group'],'jadense-mcp-semantic')
    this.refresh()
  }

  private changed() {
    if (this.state.phase==='metadata' || this.state.phase==='fulltext' || this.state.phase==='starting') this.dirty=true
    else this.schedule(2000)
  }

  private watchOcr() {
    const jobs=this.zotero.__jadenseDocumentJobs
    if (!jobs?.subscribe || this.unsubscribe) return
    const update=(initial=false)=>{
      let changed=false
      for (const task of jobs.list()) {
        if (task.kind!=='extraction' || task.status!=='complete' || this.knownExtractions.has(task.id)) continue
        if (!this.libraries().includes(task.source.libraryID)) continue
        this.knownExtractions.add(task.id)
        this.ocrChanges.add(keyOf({libraryID:task.source.libraryID,key:task.source.itemKey}))
        changed=true
      }
      if (!initial && changed) this.changed()
    }
    this.unsubscribe=jobs.subscribe(()=>update())
    update(true)
  }

  private identity() {
    return JSON.stringify([this.zotero.Users?.getCurrentUserID() || 0,this.zotero.DataDirectory?.dir ?? ''])
  }

  current() {
    return !this.stopped && this.identity()===this.owner && this.settings.owner===this.profile
  }

  prefer(target:Ref) {
    if (this.preferred.size>=100) this.preferred.delete(this.preferred.values().next().value!)
    this.preferred.add(keyOf(target))
  }

  invalidate(target:Ref,attachmentKey?:string) {
    const key = keyOf(target)
    if (attachmentKey) {
      this.papers.get(key)?.files.delete(attachmentKey)
      this.invalidatedFiles.add(keyOf({...target,key:attachmentKey}))
    }
    else this.papers.delete(key)
    this.prefer(target)
    this.schedule(1000)
  }

  status() {
    const {provider,port,model,enabled,paused,limitMB} = this.upgrade?.settings ?? this.settings
    return {...this.state,provider,port,model,enabled,paused,limitMB,upgrading:!!this.upgrade}
  }

  summary(libraries: readonly number[],selection?:RecordEntry[]) {
    const papers = (selection ?? Array.from(this.papers.values())).filter(p=>libraries.includes(p.ref.libraryID))
    let indexed=0,fulltext=0,attachments=0,unavailablePages=0,pages=0,missing=0
    let next: {ref:Ref;attachmentKey?:string;page?:number} | undefined
    for (const p of papers) {
      if (p.metadata.vector) indexed++
      else if (!next) next={ref:p.ref}
      missing += p.missing
      for (const file of p.attachments) {
        attachments++
        const sheet = p.files.get(file.key)
        if (sheet?.indexed && sheet.indexed === sheet.total) fulltext++
        else if (!next) next={ref:p.ref,attachmentKey:file.key,page:1+(sheet?.indexed ?? 0)}
        pages += sheet?.indexed ?? 0
        unavailablePages += sheet?.unavailable.length ?? 0
      }
    }
    const {enabled,paused} = this.settings
    return { enabled, paused, total:papers.length,indexed,attachments,fulltext,pages,unavailablePages,missing,
      dimensions:this.dimensions || undefined,version:this.generation || undefined,next,
      partial:!enabled || !this.generation || !!next || unavailablePages>0 || missing>0,
      keywordAvailable:true, ...(enabled ? {} : {nextStep:'Enable a local model in Jadense MCP settings'}) }
  }

  private schedule(delay:number) {
    if (this.stopped || this.controlTask || !this.settings.enabled || this.settings.paused || !this.libraries().length) return
    clearTimeout(this.rerun)
    this.rerun = setTimeout(()=>this.refresh(),delay)
  }

  private cancelBackground() {
    clearTimeout(this.rerun)
    this.background?.abort()
    this.background = undefined
  }

  private discardCandidate() {
    this.upgrade?.engine.close()
    this.upgrade=undefined
  }

  refresh() {
    this.cancelBackground()
    this.privateVectors.clear()
    const allowed = this.libraries()
    for (const [key,paper] of this.papers) if (!allowed.includes(paper.ref.libraryID)) this.papers.delete(key)
    if (this.stopped || this.controlTask) return
    if (!this.settings.enabled || (this.settings.paused && !this.upgrade) || !allowed.length) {
      this.state.phase = this.settings.paused ? 'paused' : 'off'
      this.discardCandidate()
      this.release()
      return
    }
    const control = this.background = new AbortController()
    this.dirty=false
    this.state.phase = 'starting'
    this.state.error = undefined
    this.watchOcr()
    this.track(this.index(control.signal,allowed).catch(error => {
      if (control.signal.aborted) return
      this.state.error = error instanceof McpError ? error.code : 'INDEX_FAILED'
      this.state.phase = 'error'
      if (this.upgrade) {
        this.discardCandidate()
        return
      }
      this.release()
      if (['INDEX_LIMIT','INDEX_STORAGE','INDEX_DISK_LOW'].includes(this.state.error)) {
        this.settings.paused = true
        return this.store.set(settingsKey,this.settings).catch(()=>{})
      }
    }))
  }

  private track(task:Promise<void>) {
    this.stores.add(task)
    void task.finally(()=>this.stores.delete(task)).catch(()=>{})
  }

  private release() {
    clearTimeout(this.idle)
    this.engine?.close()
    this.engine = undefined
  }

  private getEngine() {
    if (this.stopped) throw new McpError('MCP_DISABLED')
    clearTimeout(this.idle)
    this.idle = setTimeout(()=>this.release(),180_000)
    return this.engine ??= this.settings.provider === 'minilm' ? new ModelWorker(this.zotero) : new LoopbackEngine(this.zotero,this.settings)
  }

  stop() {
    this.stopped = true
    this.controlTask?.abort()
    this.cancelBackground()
    this.discardCandidate()
    this.release()
    this.papers.clear()
    this.privateVectors.clear()
    this.preferred.clear()
    this.unsubscribe?.()
    if (this.observer) this.zotero.Notifier?.unregisterObserver(this.observer)
  }

  async control(action:Control, options:Options) {
    if (this.stopped) throw new McpError('MCP_DISABLED')
    if (this.controlTask && action !== 'pause') throw new McpError('BUSY')
    this.controlTask?.abort()
    const control = this.controlTask = new AbortController()
    const signal = control.signal
    this.cancelBackground()
    this.discardCandidate()
    const next = {...this.settings}
    try {
      if (action === 'clear' || action === 'uninstall') {
        next.paused = true
        this.release()
        if (action === 'uninstall') {
          next.enabled = false
          await uninstallModel()
        } else {
          await Promise.allSettled([...this.stores])
          signal.throwIfAborted()
          if (this.store.deletePrefix) await this.store.deletePrefix(shardPrefix)
          else {
            for (const key of await this.store.keys(shardPrefix)) {
              signal.throwIfAborted()
              await this.store.delete(key)
            }
          }
        }
        this.papers.clear()
        this.dimensions = 0
        this.generation = ''
        this.fingerprint = undefined
        this.state = blank()
      } else if (action === 'pause') {
        next.paused = true
        this.release()
      } else {
        if (options.limitMB !== undefined) {
          if (!Number.isInteger(options.limitMB) || options.limitMB<16 || options.limitMB>65536) throw new McpError('INDEX_LIMIT')
          next.limitMB = options.limitMB
        }
        if (action === 'install' || action === 'import') {
          if (action === 'import' && !options.directory) throw new McpError('MODEL_DIRECTORY')
          this.state.phase = 'installing'
          await installModel(this.zotero,signal,action === 'import' ? options.directory : undefined)
          Object.assign(next,defaultModel)
        } else if (action === 'configure' && options.provider) {
          if (options.provider === 'minilm') Object.assign(next,defaultModel)
          else Object.assign(next,{provider:options.provider,port:options.port ?? (options.provider==='ollama'?11434:1234),model:options.model?.trim() ?? ''})
        }
        next.enabled = true
        next.paused = false
        if (!['install','import','configure'].includes(action) && next.owner && !this.current()) throw new McpError('ACCOUNT_CHANGED')
        const owner = this.identity()
        next.owner = await sha256(this.zotero,owner)
        signal.throwIfAborted()
        if (!this.libraries().length) throw new McpError('MCP_DISABLED')
        if (['install','import','configure'].includes(action)) {
          // A failed model change must not invalidate the working engine or its index.
          const candidate = next.provider==='minilm' ? new ModelWorker(this.zotero) : new LoopbackEngine(this.zotero,next)
          const stop = () => candidate.close()
          signal.addEventListener('abort',stop)
          try {
            await candidate.embed(['local model validation'],'query',signal)
            signal.throwIfAborted()
            if (this.current() && this.settings.enabled && this.generation) {
              // Keep serving the verified snapshot until the replacement has indexed all readable sources.
              this.upgrade={engine:candidate,settings:next}
              this.state.error=undefined
              return
            } else {
              await this.store.set(settingsKey,next)
              signal.throwIfAborted()
              this.release()
              this.engine = candidate
              this.getEngine() // Arm the idle release even when every shard can be reused.
              this.generation = ''
              this.dimensions = 0
              this.fingerprint = undefined
              this.papers.clear()
            }
          } catch (e) { candidate.close(); throw e }
          finally { signal.removeEventListener('abort',stop) }
        }
        this.owner = owner
        this.profile = next.owner
      }
      signal.throwIfAborted()
      if (!['install','import','configure'].includes(action)) await this.store.set(settingsKey,next)
      signal.throwIfAborted()
      this.settings = next
      this.state.error = undefined
    } catch (error) {
      if (!signal.aborted) {
        this.state.error = error instanceof McpError ? error.code : 'MODEL_UNAVAILABLE'
        this.state.phase = 'error'
        throw new McpError(this.state.error)
      }
    } finally {
      if (this.controlTask === control) {
        this.controlTask = undefined
        if (!this.state.error) this.refresh()
      }
    }
  }

  async query(ctx:Context, text:string) {
    if (!this.settings.enabled || !this.dimensions || !this.generation || this.controlTask || !this.current()) return
    ctx.check()
    this.foreground++
    const generation=this.generation
    try {
      const [vector] = await this.embed([text],'query',ctx.signal)
      ctx.check()
      if (generation!==this.generation || vector.length !== this.dimensions) throw new McpError('MODEL_CHANGED')
      return vector
    } finally { this.foreground-- }
  }

  get version() { return this.generation }

  /** Short-lived, connection-specific OCR vectors. Never persist them in the library index. */
  async embedPrivate(ctx:Context,libraryID:number,rows:Fragment[],generation:string) {
    const check=()=>{
      ctx.check(libraryID)
      if (!this.current() || this.controlTask || generation!==this.generation) throw new McpError('MODEL_CHANGED')
    }
    check()
    this.foreground++
    try {
      for (let i=0;i<rows.length;i+=3) {
        const batch=rows.slice(i,i+3)
        const keys=await Promise.all(batch.map(r=>sha256(ctx.zotero,JSON.stringify([
          ctx.scope,generation,libraryID,r.attachmentKey,r.version,r.page,r.part,r.text,
        ]))))
        check()
        const missing=batch.filter((row,j)=>!(row.vector=this.privateVectors.get(keys[j])))
        if (!missing.length) continue
        const vectors=await this.embed(missing.map(r=>r.text),'passage',ctx.signal)
        check()
        for (const [j,row] of missing.entries()) {
          if (vectors[j]?.length!==this.dimensions) throw new McpError('MODEL_CHANGED')
          row.vector=quantize(vectors[j])
          if (this.privateVectors.size>=768) this.privateVectors.delete(this.privateVectors.keys().next().value!)
          this.privateVectors.set(keys[batch.indexOf(row)],row.vector)
        }
      }
    } finally { this.foreground-- }
  }

  /** A self-hosted model can be replaced in place without changing its identifier. */
  private async embed(texts:string[], mode:'query'|'passage', signal:AbortSignal, target?:Target) {
    const expected=target ? target.fingerprint : this.fingerprint
    const engine=target?.engine ?? this.getEngine()
    if (!expected) return engine.embed(texts,mode,signal)
    const [probe,...vectors]=await engine.embed(['local model validation',...texts],mode,signal)
    if (probe.length!==expected.length || probe.reduce((sum,x,i)=>sum+x*expected[i],0)<0.999) {
      if (!target && !this.upgrade) this.schedule(1000)
      throw new McpError('MODEL_CHANGED')
    }
    return vectors
  }

  /** A capability for local PDF reads only. It cannot launch service calls or create task IDs. */
  private reader(signal:AbortSignal, libraries:number[]):Context {
    const check = (id?:number) => {
      signal.throwIfAborted()
      if (!this.current() || (id !== undefined && (!libraries.includes(id) || !this.libraries().includes(id)))) denied()
    }
    return { zotero:this.zotero, store:this.store, signal, libraries, personal:Number(this.zotero.Libraries?.userLibraryID),
      connectionID:'',scope:'',check, id:denied, call:denied, fork:denied,progress:()=>{} }
  }

  private async batch(ctx:Context,libraryID:number,rows:Fragment[],target:Target,fulltext=false) {
    while (this.foreground || (fulltext && this.zotero.__jadenseDocumentJobs?.list().some(x=>x.status==='running'))) {
      ctx.check(libraryID)
      await wait(200)
    }
    if (fulltext) await new Promise<void>(resolve => {
      const win = this.zotero.getMainWindow?.()
      if (win?.requestIdleCallback) win.requestIdleCallback(()=>resolve(),{timeout:1000})
      else setTimeout(resolve,10)
    })
    ctx.check(libraryID)
    const vectors = await this.embed(rows.map(r=>r.text),'passage',ctx.signal,target)
    ctx.check(libraryID)
    for (let i = 0; i < rows.length; i++) {
      if (vectors[i]?.length !== target.dimensions) throw new McpError('MODEL_CHANGED')
      rows[i].vector = quantize(vectors[i])
    }
    await pause()
  }

  private async index(signal:AbortSignal,libraries:number[]) {
    const ctx = this.reader(signal,libraries)
    if (!this.current()) throw new McpError('ACCOUNT_CHANGED')
    ctx.check()
    const candidate=this.upgrade
    const {provider,model,port,limitMB} = candidate?.settings ?? this.settings
    const probe = provider==='minilm' ? new Float32Array(manifest.dimensions)
      : (await (candidate?.engine ?? this.getEngine()).embed(['local model validation'],'query',signal))[0]
    const generation = (await sha256(this.zotero,JSON.stringify([
      this.profile,provider,model,port,probe.length,provider==='minilm'?modelRevision:Array.from(quantize(probe)), 'split420-36-v1',
    ]))).slice(0,24)
    ctx.check()
    const target:Target={dimensions:probe.length,fingerprint:provider==='minilm'?undefined:probe,engine:candidate?.engine}
    const staging=!!candidate || (!!this.generation && generation!==this.generation)
    const publish=()=>{
      this.generation=generation
      this.dimensions=target.dimensions
      this.fingerprint=target.fingerprint
    }
    if (!staging) publish()
    this.state.phase = 'metadata'
    const sizes = await this.store.sizes?.(shardPrefix)
    ctx.check()
    const shards = new Shards(ctx,shardPrefix+generation+'-',probe.length,limitMB,sizes)
    this.state.usedMB=shards.usedMB
    const previous=staging ? undefined : this.papers
    const revision=this.revision
    const audit=Date.now()-this.lastAudit>=15*60*1000
    const papers = await catalog(ctx,libraries)
    const sorted = [...papers.values()].sort((a,b)=>Number(this.preferred.has(keyOf(b.ref)))-Number(this.preferred.has(keyOf(a.ref))) || b.priority-a.priority)
    this.state.total = papers.size
    this.state.indexed = 0
    this.state.fulltext = 0
    this.state.estimatedMB = Math.ceil(sorted.reduce((sum,p)=>sum + p.metadata.text.length*2 + probe.length*1.4 +
      p.attachments.length * 50 * (720 + probe.length*1.4),0)/1048576)
    // Preserve the queryable, verified previous snapshot while a refresh reads its checkpoints.
    if (!staging && !this.papers.size) this.papers=papers
    const queue: RecordEntry[] = []
    for (const paper of sorted) {
      const {libraryID} = paper.ref
      const prior=previous?.get(keyOf(paper.ref))
      if (prior && !audit) {
        // An unrelated item notification must not flush verified full text or reread the PDF collection.
        for (const file of paper.attachments) {
          const sheet=prior.files.get(file.key)
          const old=prior.attachments.find(a=>a.key===file.key)
          if (sheet && old && old.itemID===file.itemID && old.modified===file.modified &&
            !this.changedItems.has(file.itemID!) && !this.ocrChanges.has(keyOf(file)) && !this.invalidatedFiles.has(keyOf(file))) {
            paper.files.set(file.key,sheet)
          }
        }
      }
      if (prior?.metadata.vector && prior.metadata.text===paper.metadata.text) {
        paper.metadata.vector=prior.metadata.vector
        this.state.indexed++
        continue
      }
      const cached = await shards.read(libraryID,keyOf(paper.ref))
      if (cached?.rows[0]?.vector && cached.rows[0].text === paper.metadata.text) {
        paper.metadata.vector = cached.rows[0].vector
        this.state.indexed++
      } else if (paper.metadata.text) queue.push(paper)
    }
    ctx.check()
    for (const libraryID of libraries) {
      const tasks = queue.filter(p=>p.ref.libraryID===libraryID)
      for (let i = 0; i < tasks.length; i += 4) {
        const batch = tasks.slice(i,i+4)
        await this.batch(ctx,libraryID,batch.map(p=>p.metadata),target)
        for (const p of batch) {
          await shards.write(libraryID,keyOf(p.ref),{version:generation,rows:[p.metadata],total:1,indexed:1,unavailable:[]})
          this.state.indexed++
          this.state.usedMB = shards.usedMB
        }
      }
    }
    this.state.phase = 'fulltext'
    const ocr = new OcrCatalog()
    const files = sorted.flatMap(paper=>paper.attachments.map(file=>({paper,file})))
    for (const {paper,file} of files) {
      const retained=paper.files.get(file.key)
      if (retained) {
        if (retained.indexed===retained.total) this.state.fulltext++
        continue
      }
      ctx.check(file.libraryID)
      const suffix = keyOf(paper.ref)+'_'+file.key
      const cached = previous?.get(keyOf(paper.ref))?.files.get(file.key) ?? await shards.read(file.libraryID,suffix)
      const checkOcr=this.ocrChanges.delete(keyOf(file))
      const force=this.changedItems.has(file.itemID!) || this.invalidatedFiles.has(keyOf(file))
      if (cached && !(checkOcr && (cached.unavailable.length || cached.rows.some(r=>r.source==='ocr')))) {
        const stamp=!force && cached.stamp && await fileStamp(ctx,paper.ref,file).catch(()=>undefined)
        if ((!stamp || stamp!==cached.stamp) && cached.version!==await currentVersion(ctx,paper.ref,file).catch(()=>undefined)) continue
        ctx.check(file.libraryID)
        paper.files.set(file.key,cached)
        if (cached.indexed === cached.total) this.state.fulltext++
      }
    }
    ctx.check()
    if (!staging) this.papers=papers
    const pending = new Map(files.filter(({paper,file})=>{
      const cached=paper.files.get(file.key)
      return !cached || cached.indexed<cached.total
    }).map(f=>[keyOf(f.file),f]))
    const urgent = new Set<string>()
    while (pending.size) {
      for (const key of this.preferred) {
        for (const file of papers.get(key)?.attachments ?? []) if (pending.has(keyOf(file))) urgent.add(keyOf(file))
      }
      this.preferred.clear()
      const selected = urgent.values().next().value ?? pending.keys().next().value!
      urgent.delete(selected)
      const {paper,file} = pending.get(selected)!
      pending.delete(selected)
      const {libraryID} = file
      let sheet = paper.files.get(file.key)
      while (!sheet || sheet.indexed < sheet.total) {
        ctx.check(libraryID)
        let pages
        try { pages = await scanPages(ctx,paper.ref,file,(sheet?.indexed ?? 0)+1,ocr) }
        catch {
          ctx.check(libraryID)
          paper.missing++
          break
        }
        if (sheet && sheet.version !== pages.version) { paper.files.delete(file.key); paper.missing++; break }
        for (let i=0;i<pages.rows.length;i+=3) await this.batch(ctx,libraryID,pages.rows.slice(i,i+3),target,true)
        if (sheet) {
          pages.rows=sheet.rows.concat(pages.rows)
          pages.unavailable=sheet.unavailable.concat(pages.unavailable)
        }
        await shards.write(libraryID,keyOf(paper.ref)+'_'+file.key,pages)
        sheet = pages
        paper.files.set(file.key,sheet)
        this.invalidatedFiles.delete(keyOf(file))
        if (sheet.indexed === sheet.total) this.state.fulltext++
        this.state.usedMB = shards.usedMB
        if (sheet.indexed<sheet.total && this.preferred.size && !this.preferred.has(keyOf(paper.ref))) {
          pending.set(selected,{paper,file})
          break
        }
      }
    }
    ctx.check()
    if (candidate) {
      await this.store.set(settingsKey,candidate.settings)
      ctx.check()
      this.release()
      this.engine=candidate.engine
      this.settings=candidate.settings
      this.upgrade=undefined
      this.getEngine()
    }
    if (staging) {
      publish()
      this.papers=papers
    }
    if (audit) this.lastAudit=Date.now()
    for (const [id,changed] of this.changedItems) if (changed<=revision) this.changedItems.delete(id)
    this.state.usedMB = shards.usedMB
    this.state.phase = 'ready'
    this.schedule(this.dirty ? 2000 : 15*60*1000)
  }
}
