import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestHash } from '@/chat/request-hash'
import { McpError, type Context, type Ref } from '../types'
import { downloadPDF } from '../services/download'
import { apply, writeTools } from './index'
import { library } from './fixtures.test-helper'
import type { Change } from './schema'
import type { Summary } from './journal'

const evidence = vi.hoisted(()=>vi.fn())
vi.mock('../reading/evidence',()=>({verifyEvidence:evidence}))
vi.mock('../services/download',()=>({downloadPDF:vi.fn()}))

afterEach(()=>vi.unstubAllGlobals())
const invoke = (ctx:Context,name:string,input:unknown) => writeTools.find(t=>t.name===name)!.run(ctx,input)
const undo = (ctx:Context,batchID:string,idempotencyKey='undo',indexes?:number[]) =>
  invoke(ctx,'undo_changes',{batchID,idempotencyKey,indexes}) as Promise<{batches:Summary[]}>
const note = (parent:Ref,text='Synthetic'):Change => ({kind:'create_note',parent,text})
const updateDOI = (ref:Ref,before='',after='10.1234/a'):Change =>
  ({kind:'update_metadata',ref,before:{DOI:before},after:{DOI:after}})

describe('MCP native write journal',()=>{
  it('respects a library without trash even if the legacy host would allow creation',async()=>{
    const db=library(),ctx=db.context(),paper=await db.seed('No trash')
    const legacy=vi.spyOn(db.host.Libraries,'hasTrash')
    Object.assign(db.capabilities.get(1)!,{hasTrash:false})
    const result=await apply(ctx,{idempotencyKey:'no-trash'},[note(paper.ref)])
    expect(result.results[0].reason).toBe('NATIVE_CREATION_UNAVAILABLE')
    expect(paper.getNotes()).toEqual([])
    expect(legacy).not.toHaveBeenCalled()
  })
  it('20 notes, three DOI edits, one stale original, manual edit, selective reversal and idempotent retries',async()=>{
    const db=library(),ctx=db.context()
    const papers=await Promise.all(Array.from({length:20},(_,i)=>db.seed('Synthetic '+i)))
    const changes=[...papers.map(p=>note(p.ref)),...papers.slice(0,3).map((p,i)=>updateDOI(p.ref,'','10.1234/'+i))]
    papers[1].setField('DOI','10.9999/manual')
    const request={idempotencyKey:'batch1',taskID:'trial'}
    const [first,second]=await Promise.all([apply(ctx,request,changes),apply(db.context(),request,changes)])
    expect(second).toEqual(first)
    expect(first.results.filter(r=>r.status==='applied')).toHaveLength(22)
    expect(first.results[21]).toMatchObject({reason:'CONTENT_CHANGED',canUndo:false})
    expect(db.all().filter(i=>i.isNote())).toHaveLength(20)
    await expect(apply(ctx,request,[note(papers[1].ref)])).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'})
    const edited=db.find(first.results[0].ref!)
    edited.setNote('manually improved')
    const old=await undo(db.context(),first.batchID)
    expect(old.batches[0].results.filter(r=>r.status==='undone')).toHaveLength(21)
    expect(old.batches[0].results[0]).toMatchObject({status:'skipped',reason:'CONTENT_CHANGED'})
    expect(edited.deleted).toBe(false)
    expect(papers.slice(0,3).map(p=>p.getField('DOI'))).toEqual(['','10.9999/manual',''])
    expect(await undo(db.context(),first.batchID)).toEqual(old)
    expect((await apply(ctx,request,changes)).results[2].status).toBe('undone')
    expect(db.all().filter(i=>i.isNote() && !i.deleted)).toEqual([edited])
  })
  it('does not write when persistence fails, recovers committed rows across both finalization failures',async()=>{
    for (const stage of ['pending','observed','applied','undone']) {
      const db=library(),paper=await db.seed('A')
      let fail=true
      db.store.onWrite=({payload},before)=>{
        if (fail && before && payload.status===stage) {
          fail=false
          throw new Error('simulate IO failure')
        }
      }
      const applyOne=()=>apply(db.context(),{idempotencyKey:'row'},[note(paper.ref)])
      if (stage !== 'undone') {
        await expect(applyOne()).rejects.toMatchObject({code:'JOURNAL_UNAVAILABLE'})
        expect(paper.getNotes()).toHaveLength(stage==='applied'?1:0)
      }
      const result=await applyOne()
      expect(paper.getNotes()).toHaveLength(1)
      expect(result.results[0].status).toBe('applied')
      if (stage==='undone') await expect(undo(db.context(),result.batchID)).rejects.toMatchObject({code:'JOURNAL_UNAVAILABLE'})
      const answer=await undo(db.context(),result.batchID)
      expect(answer.batches[0].results[0].status).toBe('undone')
      expect(paper.getNotes()).toHaveLength(0)
      expect(db.all().filter(i=>i.isNote())).toHaveLength(1)
    }
  })
  it('stops after revocation at the intent boundary and refuses cross-client or stale-scope history',async()=>{
    const db=library()
    const parent=await db.seed('group A',2),control=new AbortController()
    const ctx=db.context('a',[1,2],'rev1',control)
    db.store.onWrite=({payload},before)=>{if (!before && payload.status==='pending') control.abort()}
    const request={idempotencyKey:'grant'}
    await expect(apply(ctx,request,[note(parent.ref)])).rejects.toMatchObject({code:'CANCELLED'})
    expect(parent.getNotes()).toHaveLength(0)
    const reduced=db.context('a',[1],'rev2')
    await expect(apply(reduced,request,[note(parent.ref)])).rejects.toMatchObject({code:'RECEIPT_UNAVAILABLE'})
    await expect(apply(reduced,{idempotencyKey:'grant2'},[note(parent.ref)])).rejects.toMatchObject({code:'ACCESS_DENIED'})
    const authorized=db.context('a',[1,2],'rev1')
    const original=await apply(authorized,request,[note(parent.ref)])
    for(const untrusted of [reduced,db.context('b',[1,3])]) {
      expect(await invoke(untrusted,'get_changes',{})).toEqual({batches:[]})
      await expect(undo(untrusted,original.batchID)).rejects.toMatchObject({code:'RECEIPT_UNAVAILABLE'})
    }
    expect(parent.getNotes()).toHaveLength(1)
  })
  it('restores supported native metadata precisely, including creators, with edit and citation-key protections',async()=>{
    const db=library(),paper=await db.seed('Original')
    const {ref}=paper
    const before={title:'Original',date:'',creators:[],abstractNote:'',DOI:'',publicationTitle:'',volume:'',issue:'',pages:''}
    const after={title:'Revised',date:'2024',creators:[{lastName:'Ito',firstName:'N.',creatorType:'author'}],abstractNote:'A',
      DOI:'10.5555/trial',publicationTitle:'Journal',volume:'1',issue:'3',pages:'5-10'}
    const input={rows:[{ref,before,after}],idempotencyKey:'metadata'}
    const report=await invoke(db.context(),'update_metadata',input)
    expect(paper.creators).toEqual(after.creators)
    expect(paper.getField('pages')).toBe(after.pages)
    await undo(db.context(),String(report.batchID))
    expect(paper.creators).toEqual([])
    for (const [field,value] of Object.entries(before)) if (field!=='creators') expect(paper.getField(field)).toBe(value)
    paper.changed=true
    const unsaved=await apply(db.context(),{idempotencyKey:'unsaved'},[updateDOI(ref)])
    expect(unsaved.results[0].reason).toBe('UNSAVED_EDITS')
    paper.changed=false
    Object.assign(db.host,{BetterBibTeX:{}})
    const keys=await apply(db.context(),{idempotencyKey:'keys'},[
      {kind:'update_metadata',ref,before:{citationKey:''},after:{citationKey:'example2024'}},
      {kind:'update_metadata',ref,before:{citationKey:''},after:{citationKey:'../outside'}},
    ])
    expect(keys.results[0].reason).toBe('CITATION_KEY_OWNER')
    expect(keys.results[1].reason).toBe('INVALID_CITATION_KEY')
  })
  it('keeps idempotency identities reserved across credential rotation without revealing the previous scope',async()=>{
    const db=library(),paper=await db.seed('Key rotation')
    const authority=db.context('same',[1],'original')
    const changed=db.context('same',[1],'rotated')
    const key={idempotencyKey:'rotation'}
    const first=await apply(authority,key,[note(paper.ref)])
    await expect(apply(changed,key,[note(paper.ref)])).rejects.toMatchObject({code:'RECEIPT_UNAVAILABLE'})
    await expect(undo(changed,first.batchID)).rejects.toMatchObject({code:'RECEIPT_UNAVAILABLE'})
    expect(await invoke(changed,'get_changes',{})).toEqual({batches:[]})
    const retry=await apply(changed,{idempotencyKey:'new-key'},[note(paper.ref)])
    expect(retry.results[0]).toMatchObject({status:'reused',canUndo:false})
    expect(paper.getNotes()).toHaveLength(1)
    const journalName=(await db.store.keys('effect-'+retry.batchID))[0]
    const row=JSON.parse(db.store.data.get(journalName)!)
    row.payload.status='applied'
    db.store.data.set(journalName,JSON.stringify(row))
    await expect(undo(changed,retry.batchID)).rejects.toMatchObject({code:'JOURNAL_DAMAGED'})
    expect(paper.getNotes()).toHaveLength(1)
  })
  it('keeps note edits escaped and conditional on the exact original hash and closed editor',async()=>{
    const db=library(),item=await db.seed('N',1,'note')
    const old='<div data-schema-version="9"><p>Human</p></div>'
    item.setNote(old)
    const row:Change={kind:'update_note',ref:item.ref,beforeHash:await requestHash(old),text:'<script>untrusted</script>',append:true}
    db.host.Notes._editorInstances.push({itemID:item.id})
    expect((await apply(db.context(),{idempotencyKey:'busy'},[row])).results[0].reason).toBe('OPEN_NOTE_EDITOR')
    db.host.Notes._editorInstances=[]
    const changed=await apply(db.context(),{idempotencyKey:'append'},[row])
    expect(item.getNote()).toContain('&lt;script&gt;')
    expect((await apply(db.context(),{idempotencyKey:'stale'},[row])).results[0].reason).toBe('CONTENT_CHANGED')
    await undo(db.context(),changed.batchID)
    expect(item.getNote()).toBe(old)
  })
  it('keeps newly added members and tags during undo and refuses to trash non-empty collections',async()=>{
    const db=library(),item=await db.seed('Trial')
    const created=await apply(db.context(),{idempotencyKey:'folder'},[{kind:'create_collection',name:'Trial group'}])
    const folder=created.results[0].ref!
    const collection=[...db.collections.values()][0]
    item.tags=[{tag:'auto',type:1}]
    const batch=await apply(db.context(),{idempotencyKey:'add'},[
      {kind:'manage_tags',ref:item.ref,add:['review'],remove:['auto']},
      {kind:'manage_collections',ref:item.ref,add:[folder.key]},
    ])
    expect((await undo(db.context(),created.batchID,'blocked')).batches[0].results[0].reason).toBe('NEW_DEPENDENCIES')
    item.tags.push({tag:'manual'})
    await undo(db.context(),batch.batchID,'tag-only',[0])
    expect(item.tags).toEqual([{tag:'manual'},{tag:'auto',type:1}])
    expect(item.memberships).toEqual([collection.id])
    await undo(db.context(),batch.batchID,'folder-member')
    await undo(db.context(),created.batchID,'folder-remove')
    expect(collection.deleted).toBe(true)
  })
  it('deduplicates DOI across two connections only within the same library; protects imports with new children',async()=>{
    const db=library()
    const data={title:'Trial',DOI:'10.5555/study',date:'2024'}
    const request={rows:[{metadata:data}],idempotencyKey:'import'}
    const calls=await Promise.all(['a','b'].map(client=>invoke(db.context(client),'import_references',request)))
    expect(db.all()).toHaveLength(1)
    expect(calls[1].results).toMatchObject([{status:'reused'}])
    const parent=db.all()[0]
    const second=await db.seed('Same ID',2,'journalArticle',parent.key)
    second.setField('DOI',data.DOI)
    const child=await db.seed('Notes',1,'note')
    child.parentID=parent.id
    const result=await undo(db.context(),String(calls[0].batchID))
    expect(result.batches[0].results[0].reason).toBe('NEW_DEPENDENCIES')
    expect(parent.deleted).toBe(false)
    const blocked=db.context('b',[1,3])
    await expect(invoke(blocked,'import_references',{...request,idempotencyKey:'other',rows:[{libraryID:2,metadata:data}]})).rejects.toMatchObject({code:'ACCESS_DENIED'})
    const ask=db.context()
    ask.call=vi.fn().mockRejectedValue(new McpError('SERVICE_DENIED'))
    await invoke(ask,'preview_changes',{changes:[{kind:'import_references',doi:'10.1234/new'}]})
    const known=await invoke(ask,'import_references',{idempotencyKey:'known',rows:[{doi:data.DOI}]})
    expect(known.results).toMatchObject([{status:'reused',ref:parent.ref}])
    expect(ask.call).not.toHaveBeenCalled()
  })
  it('accepts only the predicted Better BibTeX post-commit key and preserves all subsequent user changes',async()=>{
    for (const match of [true,false]) {
      const db=library()
      Object.assign(db.host,{BetterBibTeX:{KeyManager:{propose:()=> 'Study2025'}}})
      db.host.DB.afterCommit=() => {
        db.all()[0].setField('citationKey',match ? 'Study2025' : 'Manual')
      }
      const result=await apply(db.context(),{idempotencyKey:'bbt'},[
        {kind:'import_references',metadata:{title:'Trial',DOI:'10.5555/record'}},
      ])
      expect(result.results[0].status).toBe(match ? 'applied':'review')
      db.host.DB.afterCommit=undefined
      db.all()[0].setField('citationKey','ManuallyEdited')
      await undo(db.context(),result.batchID)
      expect(db.all()[0].deleted).toBe(false)
    }
  })
  it('rejects incompatible DOI or ISBN candidates without classifying or downloading for them',async()=>{
    const db=library(),ctx=db.context()
    const paper=await db.seed('Plant irrigation'),book=await db.seed('Field methods',1,'book')
    const DOI='10.5555/test',ISBN='9780306406157'
    Object.assign(paper.fields,{DOI,date:'March 12, 2001'})
    Object.assign(book.fields,{ISBN,edition:'1'})
    const folder=await apply(ctx,{idempotencyKey:'group'},[{kind:'create_collection',name:'Neuroscience'}])
    const collections=[folder.results[0].ref!.key]
    const rows=[
      {title:'Neurological disease',date:'2025',DOI},
      {title:'Plant irrigation',date:'2025',DOI},
      {title:'Plant irrigation',date:'2001',DOI,itemType:'preprint'},
      {title:'Field methods',edition:'2',ISBN},
      {title:'Separate monograph',ISBN},
    ].map(metadata=>({metadata,collections,downloadPDF:true}))
    const result=await invoke(ctx,'import_references',{idempotencyKey:'conflict',rows}) as Summary
    expect(result.results.map(row=>row.reason)).toEqual(rows.flatMap(()=>[
      'IMPORT_METADATA_CONFLICT','DEPENDENCY_INCOMPLETE','DEPENDENCY_INCOMPLETE',
    ]))
    expect(result.results.every(row=>row.status==='skipped' && !row.ref)).toBe(true)
    expect(db.all().flatMap(p=>p.memberships)).toEqual([])
    expect(downloadPDF).not.toHaveBeenCalled()
    const confirmed=await invoke(ctx,'import_references',{idempotencyKey:'matched',rows:[
      {metadata:{title:' PLANT  irrigation ',date:'2001',DOI}}, {doi:DOI}, {isbn:ISBN},
    ]})
    expect(confirmed.results).toMatchObject([{status:'reused',ref:paper.ref},{status:'reused',ref:paper.ref},{status:'reused',ref:book.ref}])
  })
  it('rechecks source identity after interruption before adding to a collection or downloading',async()=>{
    const db=library(),paper=await db.seed('Plant irrigation')
    const metadata={title:'Plant irrigation',DOI:'10.5555/study'}
    paper.setField('DOI',metadata.DOI)
    const folder=await apply(db.context(),{idempotencyKey:'group'},[{kind:'create_collection',name:'Plants'}])
    const params={idempotencyKey:'resume',rows:[{metadata,collections:[folder.results[0].ref!.key],downloadPDF:true}]}
    const controller=new AbortController(),ctx=db.context('a',[1,2],'a-1',controller)
    ctx.progress=done=>{ if(done===1) controller.abort() }
    await expect(invoke(ctx,'import_references',params)).rejects.toMatchObject({code:'CANCELLED'})
    paper.setField('title','Independent correction')
    const result=await invoke(db.context(),'import_references',params) as Summary
    expect(result.results.map(row=>row.reason)).toEqual([undefined,'IMPORT_METADATA_CONFLICT','IMPORT_METADATA_CONFLICT'])
    expect(paper.memberships).toEqual([])
    expect(downloadPDF).not.toHaveBeenCalled()
  })
  it('preserves preprint archive and conference proceedings fields and rejects conflicting aliases',async()=>{
    const db=library(),ctx=db.context()
    const result=await invoke(ctx,'import_references',{idempotencyKey:'aliases',rows:[
      {metadata:{title:'Trial protocol',itemType:'preprint',publicationTitle:'arXiv',archiveID:'2501.12345v1'}},
      {metadata:{title:'Trial results',itemType:'conferencePaper',publicationTitle:'Proceedings',conferenceName:'Trials'}},
      {metadata:{title:'Inconsistent',itemType:'preprint',publicationTitle:'arXiv',repository:'medRxiv'}},
    ]}) as Summary
    expect(result.results.map(row=>row.status)).toEqual(['applied','applied','skipped'])
    expect(result.results[2].reason).toBe('FIELD_ALIAS')
    expect(db.all().map(p=>p.fields)).toEqual([
      {title:'Trial protocol',repository:'arXiv',archiveID:'2501.12345v1'},
      {title:'Trial results',proceedingsTitle:'Proceedings',conferenceName:'Trials'},
    ])
  })
  it('predicts the native hyphenated ISBN and keeps exact checks on later edits',async()=>{
    const db=library(),ctx=db.context(),ISBN='9780306406157',formatted='978-0-306-40615-7'
    Object.assign(db.host,{Utilities:{Internal:{hyphenateISBN:(value:string)=>value===ISBN?formatted:false}}})
    const result=await apply(ctx,{idempotencyKey:'book'},[
      {kind:'import_references',metadata:{itemType:'book',title:'Methods',ISBN}},
    ])
    const book=db.find(result.results[0].ref!)
    expect(book.getField('ISBN')).toBe(formatted)
    book.setField('ISBN',ISBN)
    expect((await undo(ctx,result.batchID)).batches[0].results[0].reason).toBe('CONTENT_CHANGED')
    expect(book.deleted).toBe(false)
  })
  it('seals unstarted rows when an interrupted batch is explicitly undone',async()=>{
    const db=library(),first=await db.seed('First'),second=await db.seed('Second')
    const ctrl=new AbortController(),ctx=db.context('a',[1,2],'a-1',ctrl)
    ctx.progress=done=>{ if (done===1) ctrl.abort() }
    const request={taskID:'interrupted',idempotencyKey:'before-undo'},changes=[note(first.ref),note(second.ref)]
    await expect(apply(ctx,request,changes)).rejects.toMatchObject({code:'CANCELLED'})
    await invoke(db.context(),'undo_changes',{taskID:request.taskID,idempotencyKey:'close'})
    const replay=await apply(db.context(),request,changes)
    expect(replay.results.map(row=>row.status)).toEqual(['undone','skipped'])
    expect(second.getNotes()).toHaveLength(0)
  })
  it('handles the same sentence at two positions and rejects missing geometry or changed PDFs',async()=>{
    const db=library(),pdf=await db.seed('PDF',1,'attachment')
    const version='a'.repeat(64)
    const io={computeHexDigest:vi.fn().mockResolvedValue(version),stat:async()=>({type:'regular',size:10})}
    vi.stubGlobal('IOUtils',io)
    vi.stubGlobal('PathUtils',{})
    Object.assign(db.host,{File:{pathToFile:()=>({isSymlink:()=>false})}})
    evidence.mockImplementation(async(_ctx,id)=>({
      libraryID:1,attachmentKey:pdf.key,attachmentID:pdf.id,text:'same quote',pageIndex:1,pageLabel:'iv',version,
      rects:id==='missing'?[]:[[Number(id),10,15,25]],
    }))
    const result=await invoke(db.context(),'create_annotation',{idempotencyKey:'highlights',
      rows:['1','2','1','missing'].map(evidenceId=>({evidenceId}))})
    expect(result.results).toMatchObject([{status:'applied'},{status:'applied'},{status:'reused'},{reason:'NO_HIGHLIGHT_COORDINATES'}])
    expect(pdf.getAnnotations()).toHaveLength(2)
    io.computeHexDigest.mockResolvedValue('b'.repeat(64))
    const stale=await undo(db.context(),String(result.batchID))
    expect(stale.batches[0].results[0].reason).toBe('PDF_VERSION_CHANGED')
    expect(pdf.getAnnotations()).toHaveLength(2)
  })
  it.each(['rollback','cancel','replaced','registered','existing','extra-file'] as const)(
    'recovers only the exclusive uncommitted PDF on %s',async mode=>{
      const db=library(),paper=await db.seed('New parent'),source=await db.seed('PDF',1,'attachment')
      const control=new AbortController(),ctx=db.context('a',[1,2],'a-1',control)
      const path='/storage/allocated',target=path+'/document.pdf',version='a'.repeat(64)
      let exists=mode==='existing',copied=false
      const io={
        stat:async()=>({type:'regular',size:17,lastModified:101,creationTime:100}),
        exists:async()=>exists,
        makeDirectory:async()=>{
          if(exists) throw new Error('existing directory')
          exists=true
        },
        copy:async()=>{
          copied=true
          if (mode==='cancel') control.abort()
        },
        read:async()=>new TextEncoder().encode('%PDF-'),
        computeHexDigest:async(file:string)=>file===target && mode==='replaced' ? 'b'.repeat(64) : version,
        getChildren:async()=>!copied ? [] : mode==='extra-file' ? [target,path+'/human-data'] : [target],
        remove:vi.fn(async(file:string)=>{
          if(file===target) copied=false
          if(file===path && !copied) exists=false
        }),
      }
      vi.stubGlobal('IOUtils',io)
      vi.stubGlobal('PathUtils',{join:(...parts:string[])=>parts.join('/')})
      Object.assign(db.host,{
        Attachments:{getStorageDirectoryByLibraryAndKey:()=>({path}),LINK_MODE_IMPORTED_FILE:1},
        File:{pathToFile:()=>({isSymlink:()=>false})},
      })
      Object.assign(db.host.DB,{valueQueryAsync:async()=>mode==='registered' ? 1 : 0})
      const save=db.host.Item.prototype.save
      db.host.Item.prototype.save=async function(){
        const id=await save.call(this)
        if(this.isAttachment()) throw new Error('Forced native rollback')
        return id
      }
      const run=apply(ctx,{idempotencyKey:'pdf'},[{kind:'manage_attachments',action:'copy',parent:paper.ref,source:source.ref}])
      if(mode==='cancel') await expect(run).rejects.toMatchObject({code:'CANCELLED'})
      else {
        const result=await run
        if(mode==='rollback' || mode==='existing') expect(result.results[0].status).toBe('failed')
        else expect(result.results[0]).toMatchObject({status:'review',reason:'ATTACHMENT_REVIEW'})
      }
      if(mode==='rollback'||mode==='cancel') {
        expect(exists).toBe(false)
        expect(io.remove.mock.calls.map(args=>args[0])).toEqual([target,path])
      } else expect(io.remove).not.toHaveBeenCalled()
      expect(db.all()).toHaveLength(2)
      expect(source.deleted).toBe(false)
    })
  it('organizes one hundred papers and resumes interrupted task undo without duplicate children',{timeout:30_000},async()=>{
    const db=library(),papers=await Promise.all(Array.from({length:100},(_,i)=>db.seed('Synthetic '+i)))
    const taskID='organize'
    const folder=await apply(db.context(),{taskID,idempotencyKey:'group'},[{kind:'create_collection',name:'Review'}])
    const changes:Change[]=papers.flatMap(p=>[
      {kind:'manage_tags',ref:p.ref,add:['trial']} as Change,
      {kind:'manage_collections',ref:p.ref,add:[folder.results[0].ref!.key]} as Change,
      note(p.ref),
    ])
    const params={taskID,idempotencyKey:'all'}
    const controller=new AbortController(),ctx=db.context('a',[1,2],'a-1',controller)
    ctx.progress=done=>{if(done===150) controller.abort()}
    await expect(apply(ctx,params,changes)).rejects.toMatchObject({code:'CANCELLED'})
    expect(db.all().filter(i=>i.isNote())).toHaveLength(50)
    const completed=await apply(db.context(),params,changes)
    expect(completed.results.filter(r=>r.status==='applied')).toHaveLength(300)
    expect(db.all().filter(i=>i.isNote())).toHaveLength(100)
    papers[0].tags.push({tag:'human'})
    const undoControl=new AbortController(),undoCtx=db.context('a',[1,2],'a-1',undoControl)
    undoCtx.progress=done=>{if(done===75) undoControl.abort()}
    const reversal={taskID,idempotencyKey:'reverse'}
    await expect(invoke(undoCtx,'undo_changes',reversal)).rejects.toMatchObject({code:'CANCELLED'})
    const resume=db.context()
    const progress:number[]=[]
    resume.progress=(done,total)=>{expect(total).toBe(301);progress.push(done)}
    await invoke(resume,'undo_changes',reversal)
    expect(progress).toEqual(Array.from({length:302},(_,i)=>i))
    expect(papers.every(p=>!p.memberships.length && !p.getNotes().length)).toBe(true)
    expect(papers.flatMap(p=>p.tags)).toEqual([{tag:'human'}])
    expect([...db.collections.values()][0].deleted).toBe(true)
  })
})
