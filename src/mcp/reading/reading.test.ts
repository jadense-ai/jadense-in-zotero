import { createHash, randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestHash } from '@/chat/request-hash'
import { McpError, type Context, type Ref } from '../types'
import { readTools } from './index'
import { withSnapshot } from './evidence'
import { searchTools } from '../semantic/search'
import { ref, type NativeItem } from './host'

type Fixture = {pages:Array<Array<string | [string,number,number,number?,boolean?]>>; labels?:string[]}
vi.mock('@/zotero/pdf-outline-source',async importOriginal=>({
  ...await importOriginal<typeof import('@/zotero/pdf-outline-source')>(),
  async inspectPDFData(_host:unknown, bytes:Uint8Array, signal:AbortSignal, inspect:(pdf:unknown)=>Promise<unknown>) {
    const fixture:Fixture=JSON.parse(new TextDecoder().decode(bytes))
    signal.throwIfAborted()
    return inspect({
      numPages:fixture.pages.length,
      getPageLabels:async()=>fixture.labels ?? null,
      getOutline:async()=>[{title:'Methods',dest:[0],items:[]}],
      getPage:async(page:number)=>({
        getTextContent:async()=>({items:fixture.pages[page-1].map((row,i)=>{
          const [str,x,y,width=120,hasEOL=true] = typeof row==='string' ? [row,20,750-i*12] : row
          return {str,transform:[10,0,0,10,x,y],width,height:10,hasEOL}
        })}),
      }),
    })
  },
}))

function setup() {
  const docs=new Map<number,Fixture>()
  const values: NativeItem[]=[]
  const papers: NativeItem[]=[]
  const collections=[
    {id:1,libraryID:1,key:'ROOT0001',name:'Review'},
    {id:2,libraryID:1,key:'LEAF0001',name:'Child',parentID:1},
    {id:3,libraryID:2,key:'ROOT0001',name:'Shared A'},
    {id:4,libraryID:3,key:'ROOT0001',name:'Shared B'},
  ]
  const noteHTML='<p>Data &amp; methods</p><img src="file:///private/path">'
  for (const [pos,libraryID] of [1,1,1,1,1,1,2,3].entries()) {
    const i=pos+1,id=10*i
    const code=libraryID===1?i:1
    const fields:Record<string,string>={title:'Synthetic '+i,DOI:'10.5555/same',year:'2023',publicationTitle:'Example',abstractNote:'Plant canopy'}
    const paper:NativeItem={
      id,key:'PAPER00'+code,libraryID,itemTypeID:1,isRegularItem:()=>true,
      getField:name=>fields[name] ?? '',getTags:()=>[{tag:'trial'}],getCollections:()=>[i===1?1:i===2?2:99],
      getCreators:()=>[{firstName:'Jane',lastName:'Doe'}],getAttachments:()=>[id+1],getNotes:()=>[id+2],
      getItemLastRead:()=>i*10,
    }
    const file:NativeItem={id:id+1,key:'PAPER0F'+code,libraryID,itemTypeID:2,parentID:id,
      isAttachment:()=>true,isPDFAttachment:()=>true,attachmentModificationTime:10,
      getFilePathAsync:async()=>String(i),getAnnotations:()=>[annotation]}
    const note:NativeItem={id:id+2,key:'PAPER0N'+code,libraryID,itemTypeID:3,parentID:id,
      isNote:()=>true, getNote:()=>noteHTML,getTags:()=>[{tag:'Jadense/MCP'}]}
    const annotation:NativeItem={id:id+3,key:'PAPER0A'+code,libraryID,itemTypeID:4,parentID:id+1,
      isAnnotation:()=>true,annotationText:'Sufficient data',annotationComment:'Review '+libraryID,annotationColor:'#ffd400',
      annotationPosition:JSON.stringify({pageIndex:0,rects:[[1,2,3,4]]}),getTags:()=>[{tag:'Jadense AI/result'}]}
    values.push(paper,file,note,annotation)
    papers.push(paper)
    const pages:Fixture['pages']=[
      ['Randomized experiment.', 'Sample size n = '+(100+i)+'.','Placebo control.',i===2?'No significant difference.':'Risk decreased by 32%.'],
      ['Table 2. Risk by group','Control 65%','Treatment 33%'],
    ]
    if (i===1) pages[1]=[['Left A',30,750],['Right A',360,750],['Left B',30,730],['Right B',360,730]]
    if (i===3) pages[1]=[]
    if (i===4) pages[1]=['Repeated statement.','Repeated statement.']
    if (i===5) {
      while (pages.length<80) pages.push([])
      pages.push(['Result at end 7391.'])
    }
    docs.set(i,{pages,labels:i===2?['iv','1']:undefined})
  }
  const bytes=(path:string)=>new TextEncoder().encode(JSON.stringify(docs.get(Number(path))))
  const io={
    stat:async(path:string)=>({type:'regular',size:bytes(path).length}), read:vi.fn(async(path:string)=>bytes(path)),
    computeHexDigest:async(path:string)=>createHash('sha256').update(bytes(path)).digest('hex'),
  }
  vi.stubGlobal('IOUtils',io)
  const navigate=vi.fn()
  const open=vi.fn(async()=>({navigate}))
  const selection=papers.slice(0,5)
  const win={document:{},Zotero_Tabs:{selectedID:'one'}}
  const view={_selectionRanges:[{text:'Chosen evidence',position:{pageIndex:1}}],_iframeWindow:{PDFViewerApplication:{pdfViewer:{currentPageNumber:2}}}}
  const zotero={
    getMainWindow:()=>win,getActiveZoteroPane:()=>({getSelectedItems:()=>selection,getSelectedCollections:()=>collections}),
    Items:{get:(id:number)=>values.find(v=>v.id===id),
      getByLibraryAndKey:(libraryID:number,key:string)=>values.find(v=>v.libraryID===libraryID&&v.key===key),
      // Deliberately inject other libraries to ensure server-side filtering.
      getAll:async()=>values},
    Collections:{getByLibrary:()=>collections,get:(id:number)=>collections.find(c=>c.id===id)},
    Groups:{getGroupIDFromLibraryID:(libraryID:number)=>libraryID*10},
    ItemTypes:{getName:()=> 'journalArticle'},
    Reader:{open,_readers:[{tabID:'one',itemID:11,_window:win,_internalReader:{_primaryView:view}}]},
  }
  const records=new Map<string,string>()
  const abort = new AbortController()
  const ctx:Context={
    zotero:zotero as unknown as Context['zotero'],scope:'grant-a',connectionID:'client',personal:1,libraries:[1,2],signal:abort.signal,
    store:{get:async key=>records.has(key)?JSON.parse(records.get(key)!):undefined,
      set:async(k,v)=>{records.set(k,JSON.stringify(v))},delete:async k=>{records.delete(k)},keys:async()=>[...records.keys()]},
    id:()=>randomBytes(16).toString('hex'),progress:vi.fn(),call:vi.fn(),fork:vi.fn(),
    check:(libraryID?:number)=>{
      if (abort.signal.aborted || (libraryID!==undefined && !ctx.libraries.includes(libraryID))) throw new McpError('ACCESS_DENIED')
    },
  }
  const run = async (name:string,input:unknown={})=>JSON.parse(JSON.stringify(await readTools.find(t=>t.name===name)!.run(ctx,input)))
  return {ctx,run,docs,selection,papers,refs:papers.map(ref),values,view,open,navigate,io,records,abort}
}
afterEach(()=>vi.unstubAllGlobals())

describe('MCP scoped library and native PDF evidence',()=>{
  it('pins the captured PDF across direct scans, metadata fallback, evidence and saved annotations',async()=>{
    const {run,ctx,values,selection,docs,papers,io}=setup()
    const [paper,file,,annotation]=values
    const other={...annotation,id:16,key:'PAPER0B1',parentID:15,annotationText:'Revised'}
    const revised={...file,id:15,key:'PAPER0G1',getFilePathAsync:async()=>'9',getAnnotations:()=>[other]}
    values.push(revised,other)
    docs.set(9,{pages:[['Revised risk and sample size n = 789.']]})
    paper.getAttachments=()=>[15,11]
    selection.splice(0,selection.length,papers[0])
    const {contextId,sources}=await run('get_context')
    expect(sources).toEqual([{ref:ref(paper),attachmentKey:file.key}])
    selection.splice(0,1,papers[1])
    const tools=searchTools(()=>undefined)
    ctx.call=(name,args)=>tools.find(tool=>tool.name===name)!.run(ctx,args)
    const unpinned=await ctx.call('search_fulltext',{refs:[ref(paper)],query:'Revised'})
    expect(unpinned.hits).toMatchObject([{attachmentKey:revised.key}])
    io.read.mockClear()
    const pinned=await ctx.call('search_fulltext',{contextId,query:'Revised'})
    expect(pinned).toMatchObject({hits:[],examined:[{attachmentKey:file.key}]})
    const evidence=await run('search_evidence',{contextId,query:'Sample size'})
    expect(evidence.candidates).toMatchObject([{evidence:{attachmentKey:file.key,text:'Sample size n = 101.'}}])
    const metadata=await run('find_supporting_evidence',{contextId,claim:'Synthetic'})
    expect(metadata.candidates).toMatchObject([{attachmentKey:file.key,source:'metadata'}])
    expect(metadata.failures).toEqual([])
    expect((await run('get_annotations',{contextId})).annotations).toMatchObject([{parent:ref(file)}])
    expect(io.read.mock.calls.every(([path])=>path==='1')).toBe(true)
    ctx.call=async()=>({hits:[{ref:ref(paper),attachmentKey:revised.key,page:1,text:'Revised',source:'ocr'}]})
    const mixed=await run('search_evidence',{contextId,query:'Revised'})
    expect(mixed.candidates).toMatchObject([{attachmentKey:file.key,source:'metadata'}])
    file.deleted=true
    expect((await run('get_annotations',{contextId})).unavailable).toMatchObject([{error:'PDF_UNAVAILABLE'}])
    expect((await run('search_evidence',{contextId,query:'Revised'})).candidates).toEqual([])
  })

  it('keeps the original five works and checks each numeric quote and physical page after a window change',async()=>{
    const {run,refs,selection,papers,open,view}=setup()
    const pending=run('get_context')
    selection.splice(0,selection.length,papers[5])
    view._selectionRanges=[]
    const captured=await pending
    expect(captured.refs).toEqual(refs.slice(0,5))
    expect(captured.reader).toMatchObject({page:2,selection:[{page:2,text:'Chosen evidence'}]})
    const result=await run('compare_papers',{contextId:captured.contextId})
    expect(result.papers.map((p:{ref:Ref})=>p.ref)).toEqual(refs.slice(0,5))
    expect(result.possibleDisagreements.length).toBeGreaterThan(0)
    for (const [index,paper] of result.papers.entries()) {
      expect(paper.passages.map((p:{text:string})=>p.text)).toContain('Sample size n = '+(101+index)+'.')
      for (const passage of paper.passages) {
        const checked=await run('verify_evidence',{evidenceId:passage.evidenceId})
        expect(checked).toMatchObject({text:passage.text,page:passage.page,pageLabel:passage.pageLabel,ref:paper.ref,version:paper.version})
      }
    }
    expect(result.papers[2].coverage.textUnavailablePages).toContain(2)
    expect(result.papers[4].coverage.uncoveredRanges).toEqual([[21,77]])
    expect(result.papers[4].passages).toContainEqual(expect.objectContaining({page:81,numberTokens:['7391']}))
    expect(open).not.toHaveBeenCalled()
    expect(view._iframeWindow.PDFViewerApplication.pdfViewer.currentPageNumber).toBe(2)
  })

  it('separates columns, page labels, unavailable text, figures and repeated positions',async()=>{
    const {run,refs,open,navigate}=setup()
    const page=(i:number)=>run('read_source',{ref:refs[i],page:2}).then(r=>r.pages[0])
    expect((await page(0)).paragraphs.map((p:{text:string})=>p.text)).toEqual(['Left A','Left B','Right A','Right B'])
    expect(await page(1)).toMatchObject({page:2,pageLabel:'1',labelSource:'pdf'})
    const scan=await page(2)
    expect(scan).toMatchObject({paragraphs:[],textAvailable:false})
    expect((await run('verify_evidence',{evidenceId:scan.evidenceId})).rects).toEqual([])
    const captions=await run('get_paper_figures',{ref:refs[1]})
    expect(captions.hits[0]).toMatchObject({page:2,kind:'table'})
    const repeats=await page(3)
    const [first,second]=await Promise.all(repeats.paragraphs.map((p:{evidenceId:string})=>run('verify_evidence',{evidenceId:p.evidenceId})))
    expect(first.text).toEqual(second.text)
    expect(first.rects).not.toEqual(second.rects)
    expect(open).not.toHaveBeenCalled()
    await run('open_evidence',{evidenceId:second.evidenceId})
    expect(open).toHaveBeenCalledWith(41,{pageIndex:1})
    expect(navigate).toHaveBeenCalledWith({position:{pageIndex:1,rects:second.rects}})
  })

  it('keeps an unpositioned PDF.js number in the quotation and downgrades the whole line to page evidence',async()=>{
    const {docs,run,refs}=setup()
    docs.get(1)!.pages=[[['Reduction',20,740,45,false],['35%',65,740,0],['Control',20,720,40]]]
    const {pages}=await run('read_source',{ref:refs[0]})
    const [first,second]=pages[0].paragraphs
    expect(first).toMatchObject({text:'Reduction 35%',position:'page'})
    const checked=await run('verify_evidence',{evidenceId:first.evidenceId})
    expect(checked).toMatchObject({page:1,text:'Reduction 35%',rects:[],position:'page'})
    expect(second).toMatchObject({text:'Control',position:'line'})
  })

  it('records the snapshot version and rechecks authorization before exposing bytes to the task',async()=>{
    const {ctx,docs,refs,abort}=setup()
    const input={ref:refs[0]}
    const version=createHash('sha256').update(JSON.stringify(docs.get(1))).digest('hex')
    const use=vi.fn(async()=>true)
    const observe=vi.fn(async()=>{abort.abort()})
    ctx.observe=observe
    await expect(withSnapshot(ctx,input,use)).rejects.toMatchObject({code:'ACCESS_DENIED'})
    expect(observe).toHaveBeenCalledWith(expect.objectContaining({ref:refs[0],attachmentKey:'PAPER0F1',version}))
    expect(use).not.toHaveBeenCalled()
  })

  it('invalidates original citations, cursors and selections across scopes, and captures same-mtime replacement',async()=>{
    const {run,ctx,refs,docs,io,records}=setup()
    const {contextId}=await run('get_context')
    const result=await run('read_source',{ref:refs[0]})
    const evidenceId=result.pages[0].paragraphs[0].evidenceId
    expect([...records.values()].join('')).not.toContain(result.pages[0].paragraphs[0].text)
    const calls=io.read.mock.calls.length
    ctx.scope='other-client'
    await expect(run('verify_evidence',{evidenceId})).rejects.toMatchObject({code:'EVIDENCE_INVALID'})
    await expect(run('read_source',{cursor:result.nextCursor})).rejects.toMatchObject({code:'CURSOR_INVALID'})
    await expect(run('get_items',{contextId})).rejects.toMatchObject({code:'CURSOR_INVALID'})
    expect(io.read.mock.calls.length).toBe(calls)
    ctx.scope='grant-a'
    expect((await run('read_source',{cursor:result.nextCursor})).pages[0].page).toBe(2)
    docs.get(1)!.pages[0][0]='Changed experiment.'
    await expect(run('verify_evidence',{evidenceId})).rejects.toMatchObject({code:'PDF_VERSION_CHANGED'})
    await expect(run('read_source',{cursor:result.nextCursor})).rejects.toMatchObject({code:'PDF_VERSION_CHANGED'})
    await expect(run('read_source',{ref:refs[0],attachmentKey:'PAPER0F2'})).rejects.toMatchObject({code:'PDF_UNAVAILABLE'})
  })

  it('uses permitted libraries for counts, nested collections, notes, annotations and recent items',async()=>{
    const {run,refs,ctx}=setup()
    const result=await run('search_library',{title:'Synthetic',author:'doe',year:2023,doi:'https://doi.org/10.5555/same',itemType:'journalArticle',journal:'Example',tags:['trial'],limit:5})
    expect(result.total).toBe(7)
    const next=await run('search_library',{cursor:result.nextCursor})
    expect(next.items.map((p:{ref:Ref})=>p.ref)).toEqual(refs.slice(5,7))
    const {collections}=await run('list_collections')
    expect(collections.map((c:{ref:Ref})=>c.ref.libraryID)).toEqual([1,1,2])
    const collection=collections[0].ref
    expect((await run('get_collection_items',{collection})).total).toBe(1)
    expect((await run('get_collection_items',{collection,includeChildren:true})).total).toBe(2)
    expect((await run('get_recent_items',{sortBy:'read',limit:1})).items[0].ref).toEqual(refs[6])
    const note=(await run('get_notes',{ref:refs[6],query:'Data'})).notes[0]
    expect(note.noteHash).toBe(await requestHash('<p>Data &amp; methods</p><img src="file:///private/path">'))
    expect(note.text).toBe('Data & methods')
    const args={ref:refs[6],page:1,color:'#ffd400',query:'Review'}
    expect((await run('get_annotations',args)).annotations[0]).toMatchObject({quotedText:'Sufficient data',comment:'Review 2',originHint:'analysis-tag'})
    await expect(run('get_annotations',{ref:refs[7]})).rejects.toMatchObject({code:'ACCESS_DENIED'})
    ctx.scope='grant-b'
    ctx.libraries=[1,3]
    await expect(run('search_library',{cursor:result.nextCursor})).rejects.toMatchObject({code:'CURSOR_INVALID'})
    expect((await run('get_annotations',{ref:refs[7]})).annotations[0].comment).toBe('Review 3')
    await expect(run('get_items',{refs:[refs[0],refs[6]]})).rejects.toMatchObject({code:'ACCESS_DENIED'})
  })

  it('excludes descendants of trashed items from reader context, direct requests and evidence replay',async()=>{
    const {run,refs,values}=setup()
    const page=await run('read_source',{ref:refs[0]})
    const evidenceId=page.pages[0].paragraphs[0].evidenceId
    for(const child of values.slice(1,4)) child.isInTrash=()=>true
    expect((await run('get_context')).reader).toBeUndefined()
    expect((await run('get_notes',{ref:refs[0]})).total).toBe(0)
    expect((await run('get_annotations',{ref:refs[0]})).total).toBe(0)
    await expect(run('read_source',{ref:ref(values[1])})).rejects.toMatchObject({code:'ITEM_UNAVAILABLE'})
    await expect(run('verify_evidence',{evidenceId})).rejects.toMatchObject({code:'ITEM_UNAVAILABLE'})
  })
  it('rechecks scope after async file access, rejects arbitrary paths and truncates no long-page passages',async()=>{
    const {run,ctx,docs,refs,io}=setup()
    await expect(run('read_source',{ref:refs[0],path:'not-authorized'})).rejects.toMatchObject({code:'INVALID_ARGUMENTS'})
    const lines=Array.from({length:204},(_,i)=>'Record '+i)
    docs.get(1)!.pages=[lines]
    const first=await run('read_source',{ref:refs[0]})
    const last=await run('read_source',{cursor:first.nextCursor})
    expect([...first.pages[0].paragraphs,...last.pages[0].paragraphs].map(p=>p.text)).toEqual(lines)
    io.read.mockImplementationOnce(async()=>{ctx.libraries=[1];return new Uint8Array()})
    await expect(run('read_source',{ref:refs[6]})).rejects.toMatchObject({code:'ACCESS_DENIED'})
  })

  it('rechecks semantic hits, keeps OCR separate and labels conflicting evidence as candidates',async()=>{
    const {run,ctx,refs}=setup()
    const {version}=await run('read_source',{ref:refs[1]})
    ctx.call=vi.fn(async()=>({hits:[
      {ref:refs[1],source:'pdf',page:1,text:'No significant difference.',version,attachmentKey:'PAPER0F2'},
      {ref:refs[2],source:'ocr',page:2,text:'Scanned table'},
      {ref:refs[7],source:'pdf',page:1,text:'Forbidden'},
    ]}))
    const result=await run('find_supporting_evidence',{claim:'显著差异'})
    expect(result.candidates).toHaveLength(2)
    expect(result.candidates[0].negationCue).toBe(true)
    const {evidenceId}=result.candidates[0].evidence
    expect((await run('verify_evidence',{evidenceId})).text).toBe('No significant difference.')
    expect(result.candidates[1]).not.toHaveProperty('evidence')
    expect(result.candidates[1].ocrExcerpt).toBe('Scanned table')
  })
})
