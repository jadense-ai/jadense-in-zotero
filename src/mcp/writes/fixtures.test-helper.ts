import { McpError, type Context, type Ref, type Store } from '../types'
import type { Fields } from './schema'
import type { Tag } from './native'

export class TestStore implements Store {
  readonly data = new Map<string,string>()
  onWrite?: (row:{payload:{status?:string;index?:number}},before:boolean)=>void
  async get<T>(key:string):Promise<T|undefined> {
    const value = this.data.get(key)
    return value ? JSON.parse(value) : undefined
  }
  async keys(prefix:string) { return [...this.data.keys()].filter(key=>key.startsWith(prefix)) }
  async delete(key:string) { this.data.delete(key) }
  async set<T>(key:string,value:T) {
    const data = JSON.stringify(value)
    this.onWrite?.(JSON.parse(data),true)
    this.data.set(key,data)
    this.onWrite?.(JSON.parse(data),false)
  }
}

export function library() {
  let next = 20
  const store = new TestStore()
  const data = new Map<number,Item>()
  const collections = new Map<number,Item>()
  const all = () => [...data.values()]
  const labels = ['','title','DOI','date','abstractNote','publicationTitle','volume','issue','pages','citationKey','ISBN',
    'edition','repository','archiveID','proceedingsTitle','conferenceName','bookTitle','reportNumber']
  const types = ['','journalArticle','note','annotation','attachment','collection','book','preprint','conferencePaper']
  const key = (id:number) => 'AAAA'+String(id).padStart(4,'0')
  const capabilities = new Map([1,2,3].map(id=>[id,{editable:true,filesEditable:true,libraryType:id===1?'user':'group'}]))
  class Item {
    libraryID = 1
    key = ''
    id = 0
    deleted = false
    changed = false
    parentID:number | null = null
    fields:Record<string,string> = {}
    note = ''
    creators:Fields['creators'] = []
    tags:Tag[] = []
    memberships:number[] = []
    annotationType = ''
    annotationPosition = ''
    annotationComment = ''
    annotationText = ''
    annotationColor = ''
    createdByUserID?:number
    constructor(readonly type='collection') {}
    get ref():Ref { return {libraryID:this.libraryID,key:this.key} }
    get parentKey() { return this.parentID && (this.type==='collection'?collections:data).get(this.parentID)?.key || false }
    set parentKey(key:string|false) { this.parentID = [...collections.values()].find(c=>c.key === key)?.id ?? null }
    get itemTypeID() { return types.indexOf(this.type) }
    async loadPrimaryData() {
      const match = all().find(i=>i.key === this.key && i.libraryID === this.libraryID)
      if (match) this.id = match.id
    }
    isEditable() { return capabilities.get(this.libraryID)?.editable }
    isRegularItem() { return ['journalArticle','book','preprint','conferencePaper'].includes(this.type) }
    isAttachment() { return this.type === 'attachment' }
    isPDFAttachment() { return this.isAttachment() }
    isStoredFileAttachment() { return this.isAttachment() }
    isAnnotation() { return this.type === 'annotation' }
    isNote() { return this.type === 'note' }
    isInTrash() { return this.deleted }
    hasChanged() { return this.changed }
    getNote() { return this.note }
    setNote(value:string) { this.note = value }
    getTags() { return structuredClone(this.tags) }
    setTags(tags:Tag[]) { this.tags = structuredClone(tags) }
    getCollections() { return [...this.memberships] }
    setCollections(ids:number[]) { this.memberships = [...ids] }
    getChildItems() { return all().filter(i=>!i.deleted && i.memberships.includes(this.id)) }
    getChildCollections() { return [...collections.values()].filter(c=>!c.deleted && c.parentID === this.id) }
    children(type:string) {return all().filter(i=>!i.deleted && i.parentID===this.id && i.type===type)}
    getAttachments() { return this.children('attachment').map(i=>i.id) }
    getAnnotations() { return this.children('annotation') }
    getNotes() { return this.children('note').map(i=>i.id) }
    getField(field:number|string) { return this.fields[typeof field === 'number'?labels[field]:field] ?? '' }
    setField(field:number|string,value:string) { this.fields[typeof field === 'number'?labels[field]:field] = value }
    getCreatorsJSON() { return structuredClone(this.creators) }
    getCreators() { return this.getCreatorsJSON() }
    setCreators(creators:Fields['creators']) { this.creators = structuredClone(creators) }
    getFilePathAsync() { return Promise.resolve('synthetic.pdf') }
    toJSON() {
      const {citationKey,...fields} = this.fields
      return {...this,fields,citationKey}
    }
    async save() {
      if (!this.id) this.id = next++
      if (!this.key) this.key = key(this.id)
      const table = this.type === 'collection' ? collections:data
      table.set(this.id,this)
      return this.id
    }
    async reload() {}
  }
  const access = (values:Map<number,Item>) => ({
    get:(id:number)=>values.get(id),
    getByLibraryAndKeyAsync:async (lib:number,key:string)=>[...values.values()].find(i=>i.libraryID===lib && i.key===key) ?? false,
    loadDataTypes:async()=>{},
  })
  const host = {
    Item, Collection:Item, Users:{getCurrentUserID:()=>99}, Notes:{_editorInstances:[] as {itemID:number}[]},
    Libraries:{get:(id:number)=>capabilities.get(id),hasTrash:()=>true},
    Items:{...access(data),getAll:async (libraryID:number)=>all().filter(i=>i.libraryID===libraryID && !i.deleted)},
    Collections:{...access(collections),getByLibrary:(id:number)=>[...collections.values()].filter(c=>c.libraryID===id && !c.deleted)},
    ItemTypes:{getName:(id:number)=>types[id]},
    ItemFields:{getID:(name:string)=>labels.indexOf(name),isValidForType:(id:number)=>id>0},
    DataObjectUtilities:{generateKey:()=>key(next++)},
    DB:{afterCommit:undefined as undefined|(()=>void),executeTransaction:async <T>(tx:()=>Promise<T>)=>{
      const snapshot = [data,collections].map(table=>[...table.entries()].map(([id,item])=>[id,structuredClone(item)] as const))
      let result:T
      try { result=await tx() }
      catch (e) {
        for (const [i,table] of [data,collections].entries()) {
          const before = new Map(snapshot[i])
          for (const [id,item] of table) {
            if (before.has(id)) Object.assign(item,before.get(id))
            else table.delete(id)
          }
        }
        throw e
      }
      host.DB.afterCommit?.()
      return result
    }},
  }
  function context(connectionID='a',libraries=[1,2],scope=connectionID+'-1',control=new AbortController()) {
    const ctx:Context = {
      zotero:host as unknown as Context['zotero'],store,personal:1,scope,connectionID,
      signal:control.signal,libraries,check:id=>{
        if (control.signal.aborted) throw new McpError('CANCELLED')
        if (id !== undefined && !libraries.includes(id)) throw new McpError('ACCESS_DENIED')
      },progress:()=>{},id:()=>String(next++),
      call:async()=>{ throw new McpError('SERVICE_DENIED') },fork:async()=>({}),
    }
    return ctx
  }
  const seed = async (title:string,libraryID=1,type='journalArticle',manualKey?:string) => {
    const paper = new Item(type)
    paper.libraryID=libraryID
    if (manualKey) paper.key=manualKey
    paper.setField('title',title)
    await paper.save()
    return paper
  }
  const find = (ref:Ref) => all().find(i=>i.libraryID===ref.libraryID && i.key===ref.key)!
  return {data,all,find,collections,store,capabilities,context,host,seed}
}
