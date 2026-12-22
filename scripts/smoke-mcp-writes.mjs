/* global IOUtils, PathUtils */
/** Run only in the synthetic profile created by smoke-research. */
export async function verifyMcpWrites({Zotero, call, ref, passage, config, assert, report}) {
  const find = row => Zotero.Items.getByLibraryAndKeyAsync(row.libraryID,row.key)
  const parent = await find(ref)
  const expectApplied = result => assert(result.results.every(row=>row.status==='applied'),
    'MCP native commit failed '+JSON.stringify(result.results.map(({kind,status,reason})=>({kind,status,reason}))))
  const batch = {
    idempotencyKey:'smoke-mixed-write',taskID:'smoke-mixed',
    changes:[
      {kind:'create_note',parent:ref,text:'Synthetic methodology note'},
      {kind:'create_annotation',evidenceId:passage.evidenceId,comment:'Synthetic verification'},
      {kind:'update_metadata',ref,before:{DOI:'10.5555/synthetic'},after:{DOI:'10.5555/revised'}},
      {kind:'manage_tags',ref,add:['synthetic-trial']},
      {kind:'create_collection',name:'Synthetic trial'},
    ],
  }
  const preview = await call('preview_changes',{changes:batch.changes})
  assert(preview.results.every(row=>row.status==='ready'),'MCP preview '+JSON.stringify(preview.results.map(r=>r.reason)))
  assert(parent.getField('DOI')==='10.5555/synthetic','preview modified library')
  const applied = await call('apply_changes',batch)
  expectApplied(applied)
  const replay = await call('apply_changes',batch)
  assert(applied.batchID===replay.batchID && applied.results.every((row,i)=>row.ref.key===replay.results[i].ref.key),'MCP replay changed targets')
  const note = await find(applied.results[0].ref), annotation = await find(applied.results[1].ref)
  const folder = applied.results[4].ref
  const collection = await Zotero.Collections.getByLibraryAndKeyAsync(folder.libraryID,folder.key)
  assert(note.parentID===parent.id && annotation.annotationText===passage.text &&
    parent.getAttachments().includes(annotation.parentID) && parent.getField('DOI')==='10.5555/revised' &&
    parent.getTags().some(t=>t.tag==='synthetic-trial') && collection && !collection.deleted,'MCP native objects missing')
  const {batches} = await call('get_changes',{batchID:applied.batchID})
  assert(batches.length===1 && batches[0].results.every(row=>row.canUndo),'MCP reversible receipt missing')
  const membership = await call('manage_collections',{idempotencyKey:'smoke-member',taskID:'smoke-mixed',rows:[{ref,add:[folder.key]}]})
  expectApplied(membership)
  assert(parent.getCollections().includes(collection.id),'MCP native membership missing')
  if (config.mcpCitations) {
    const previous=note.getNote()
    const snapshot=(await call('get_notes',{ref})).notes.find(row=>row.ref.key===note.key)
    const revision={ref:snapshot.ref,beforeHash:snapshot.noteHash,text:'<sample> & controls',append:true}
    const edits=await call('apply_changes',{idempotencyKey:'smoke-update-note-group',changes:[
      {kind:'update_note',...revision},
      {kind:'update_collection',ref:folder,before:{name:collection.name,parentKey:null},after:{name:'Revised group',parentKey:null}},
    ]})
    expectApplied(edits)
    const stale=await call('update_note',{idempotencyKey:'smoke-stale-note',rows:[revision]})
    assert(stale.results[0].reason==='CONTENT_CHANGED' && note.getNote().includes('&lt;sample&gt;') &&
      collection.name==='Revised group','MCP native note or group revision')
    const reset=await call('undo_changes',{idempotencyKey:'undo-note-group',batchID:edits.batchID})
    assert(reset.batches[0].results.every(row=>row.status==='undone') && note.getNote()===previous &&
      collection.name==='Synthetic trial','MCP note or group revision reversal')
    report.checks.push('mcp-conditional-note-and-collection-updates')
  }
  note.setNote('<p>Manual edit after MCP</p>')
  await note.saveTx({skipSelect:true})
  const reverse = await call('undo_changes',{taskID:'smoke-mixed',idempotencyKey:'smoke-mixed-undo'})
  const reversed = reverse.batches.find(group=>group.batchID===applied.batchID)
  assert(reversed.results[0].status==='skipped' && reversed.results.slice(1).every(r=>r.status==='undone'),
    'MCP reverse failed '+JSON.stringify(reverse.batches.map(g=>g.results.map(({kind,status,reason})=>({kind,status,reason})))))
  assert(!note.deleted && note.getNote().includes('Manual edit') && annotation.deleted && collection.deleted &&
    !parent.getCollections(true).includes(collection.id) && !parent.getTags().some(t=>t.tag==='synthetic-trial') &&
    parent.getField('DOI')==='10.5555/synthetic','MCP undo did not preserve native state')
  report.checks.push('mcp-native-mixed-write-replay-and-conditional-undo')

  const metadata = {title:'Synthetic import',DOI:'10.5555/mcp-import',date:'2023',
    creators:[{creatorType:'author',firstName:'Jane',lastName:'Synthetic'}]}
  const importOne = idempotencyKey => call('import_references',{idempotencyKey,rows:[{metadata}]})
  const results = await Promise.all([importOne('imp-a'),importOne('imp-b')])
  await importOne('imp-a')
  await importOne('imp-b')
  const inserted = results.find(group=>group.results[0].status==='applied')
  assert(inserted && results.some(group=>group.results[0].status==='reused') &&
    results.every(group=>group.results[0].ref.key===inserted.results[0].ref.key),
    'MCP concurrent import '+JSON.stringify(results.map(group=>group.results[0])))
  const library = await Zotero.Items.getAll(ref.libraryID,true,false)
  assert(library.filter(item=>!item.deleted && item.isRegularItem() && item.getField('DOI')===metadata.DOI).length===1,'duplicate DOI committed')
  const imported = inserted.results[0].ref
  const copied = await call('manage_attachments',{idempotencyKey:'copy-pdf',rows:[{
    action:'copy',parent:imported,source:{libraryID:ref.libraryID,key:Zotero.Items.get(annotation.parentID).key},
  }]})
  expectApplied(copied)
  const copy = await find(copied.results[0].ref)
  assert(copy.parentID===(await find(imported)).id && copy.isPDFAttachment() &&
    await copy.attachmentHash===await Zotero.Items.get(annotation.parentID).attachmentHash,'MCP PDF copy failed')
  const guarded = await call('undo_changes',{idempotencyKey:'guard-parent',batchID:inserted.batchID})
  assert(!((await find(imported)).deleted) && guarded.batches[0].results[0].reason==='NEW_DEPENDENCIES','MCP import dependency ignored')
  await call('undo_changes',{idempotencyKey:'undo-copy',batchID:copied.batchID})
  await call('undo_changes',{idempotencyKey:'undo-parent',batchID:inserted.batchID})
  assert(copy.deleted && (await find(imported)).deleted && !Zotero.Items.get(annotation.parentID).deleted,'MCP attachment undo failed')
  report.checks.push('mcp-concurrent-import-and-two-replays','mcp-managed-pdf-copy-conditional-undo')

  if (config.mcpCitations) {
    const rows=[
      {metadata:{title:'Synthetic protocol',itemType:'preprint',publicationTitle:'arXiv',archiveID:'2501.12345v2',DOI:'10.5555/protocol',date:'2001'}},
      {metadata:{title:'Synthetic meeting',itemType:'conferencePaper',publicationTitle:'Collected proceedings',conferenceName:'Thermal trials',date:'2025'}},
      {metadata:{title:'Synthetic methods',itemType:'book',ISBN:'9780306406157',edition:'2'}},
    ]
    const types=await call('import_references',{idempotencyKey:'native-item-types',rows})
    expectApplied(types)
    const [protocol,meeting,book]=await Promise.all(types.results.map(row=>find(row.ref)))
    assert(protocol.getField('repository')==='arXiv' && protocol.getField('archiveID')==='2501.12345v2' &&
      meeting.getField('proceedingsTitle')==='Collected proceedings' && meeting.getField('conferenceName')==='Thermal trials' &&
      book.getField('edition')==='2','MCP native publication metadata')
    const conflict=await call('import_references',{idempotencyKey:'native-conflicts',rows:[
      {metadata:{...rows[0].metadata,title:'Different work',date:'2025'},collections:[folder.key],downloadPDF:true},
      {metadata:{...rows[0].metadata,date:'2025'}},
      {metadata:{...rows[2].metadata,edition:'3'}},
    ]})
    const reasons=conflict.results.map(row=>row.reason)
    assert(reasons.join()==='IMPORT_METADATA_CONFLICT,DEPENDENCY_INCOMPLETE,DEPENDENCY_INCOMPLETE,IMPORT_METADATA_CONFLICT,IMPORT_METADATA_CONFLICT' &&
      !protocol.getAttachments().length && !protocol.getCollections(true).length,'MCP import conflict '+JSON.stringify(reasons))
    const known=await call('import_references',{idempotencyKey:'native-identifier-only',rows:[
      {doi:rows[0].metadata.DOI},{isbn:rows[2].metadata.ISBN},
    ]})
    assert(known.results.every(row=>row.status==='reused') && known.results[0].ref.key===protocol.key &&
      known.results[1].ref.key===book.key,'MCP single identifier reuse')
    // Force a native rollback after storage placement. Only affect this synthetic child.
    const save=Zotero.Item.prototype.save
    let storage,failAfterSave
    try {
      Zotero.Item.prototype.save=async function(...args){
        if(this.parentID===protocol.id && this.isPDFAttachment()) {
          storage=Zotero.Attachments.getStorageDirectoryByLibraryAndKey(this.libraryID,this.key).path
          if(failAfterSave) await save.apply(this,args)
          throw new Error('synthetic attachment rollback')
        }
        return save.apply(this,args)
      }
      for (failAfterSave of [false,true]) {
        storage=undefined
        const rollback=await call('manage_attachments',{idempotencyKey:'rollback-pdf-'+failAfterSave,rows:[{
          action:'copy',parent:types.results[0].ref,source:{libraryID:ref.libraryID,key:Zotero.Items.get(annotation.parentID).key},
        }]})
        // The native full-text worker can recreate a directory containing only its own cache.
        const retained=storage && await IOUtils.exists(PathUtils.join(storage,'document.pdf'))
        const {key,libraryID}=rollback.results[0].ref
        const registered=await Zotero.DB.valueQueryAsync('SELECT COUNT(*) FROM items WHERE libraryID=? AND key=?',[libraryID,key])
        assert(storage && !retained && !registered && !protocol.getAttachments().length && rollback.results[0].status==='failed',
          'MCP uncommitted PDF cleanup '+JSON.stringify({result:rollback.results[0],staged:Boolean(storage),retained,registered,children:protocol.getAttachments().length}))
      }
    } finally { Zotero.Item.prototype.save=save }
    report.checks.push('mcp-pdf-rollback-exclusive-storage-cleaned')
    const libraryCollection=new Zotero.Collection()
    libraryCollection.libraryID=ref.libraryID
    libraryCollection.name='Synthetic file grouping'
    await libraryCollection.saveTx({skipSelect:true})
    const file=await Zotero.Attachments.importFromFile({libraryID:ref.libraryID,file:config.pdfPath,contentType:'application/pdf',
      collections:[libraryCollection.id]})
    const originHash=await file.attachmentHash
    const moved=await call('manage_attachments',{idempotencyKey:'attach-pdf',rows:[{
      action:'attach',parent:types.results[0].ref,source:{libraryID:ref.libraryID,key:file.key},
    }]})
    expectApplied(moved)
    assert(file.parentID===protocol.id && protocol.getCollections().includes(libraryCollection.id) &&
      !file.getCollections().length,'MCP attachment did not transfer collection membership')
    const detached=await call('undo_changes',{idempotencyKey:'undo-attach-pdf',batchID:moved.batchID})
    assert(detached.batches[0].results[0].status==='undone' && !file.parentID &&
      file.getCollections().includes(libraryCollection.id) && !protocol.getCollections().includes(libraryCollection.id) &&
      originHash===await file.attachmentHash,'MCP original standalone attachment restoration '+JSON.stringify(detached.batches[0].results))
    report.checks.push('mcp-standalone-pdf-attach-and-restore-collections')
    const cleaned=await call('undo_changes',{idempotencyKey:'native-types-undo',batchID:types.batchID})
    assert(cleaned.batches[0].results.every(row=>row.status==='undone') && [protocol,meeting,book].every(item=>item.deleted),
      'MCP publication metadata reversal '+JSON.stringify(cleaned.batches[0].results))
    report.checks.push('mcp-import-native-preprint-conference-book-identifier-conflicts')
  }

  if (!config.mcpWorkflows || !config.mcpCitations) return
  const papers=[]
  await Zotero.DB.executeTransaction(async()=>{
    for (let index=0;index<100;index++) {
      const paper = new Zotero.Item('journalArticle')
      paper.libraryID=ref.libraryID
      paper.setField('title','Synthetic organization case '+(index+1))
      await paper.save({skipSelect:true,skipNotifier:true})
      papers.push(paper)
    }
  })
  const taskID='organize-100'
  const created=await call('create_collection',{idempotencyKey:'organize-group',taskID,rows:[{name:'Organized papers'}]})
  expectApplied(created)
  const group=await Zotero.Collections.getByLibraryAndKeyAsync(ref.libraryID,created.results[0].ref.key)
  const changes=papers.flatMap(({libraryID,key},index)=>{
    const target={libraryID,key}
    return [
      {kind:'manage_tags',ref:target,add:['organized']},
      {kind:'manage_collections',ref:target,add:[group.key]},
      {kind:'create_note',parent:target,text:'Trial '+(index+1)+' checklist'},
    ]
  })
  const wait=async(task,stop=state=>state.state!=='running')=>{
    const deadline=Date.now()+150000
    do {
      const current=await call('get_task',task)
      if (stop(current)) return current
      await Zotero.Promise.delay(140)
    } while (Date.now()<deadline)
    throw new Error('MCP batch task timed out')
  }
  const input={taskID,idempotencyKey:'organize-all',changes}
  const start=Date.now()
  const running={taskID:(await call('start_task',{name:'apply_changes',input})).taskID}
  const progress=await wait(running,current=>current.done>0 || current.state!=='running')
  assert(progress.done>0 && progress.done<300 && progress.total===300,'MCP batch progress unavailable')
  assert((await call('cancel_task',running)).cancellationRequested,'MCP batch cancellation missed')
  const paused=await wait(running)
  assert(paused.state==='cancelled' && paused.done<300,'MCP batch not cancelled')
  await call('resume_task',running)
  const resumed=await wait(running)
  assert(resumed.state==='complete' && resumed.done===300 && resumed.result?.results.length===300,
    'MCP batch resume '+resumed.state+' '+resumed.error+' '+resumed.done)
  report.mcpOrganizeMs=Date.now()-start
  report.mcpOrganizeInterruptedAt=paused.done
  expectApplied(resumed.result)
  const retry=await call('apply_changes',input)
  assert(retry.batchID===resumed.result.batchID && retry.results.every((row,i)=>row.ref?.key===resumed.result.results[i].ref.key),
    'MCP organize replay changed targets')
  assert(papers.every(paper=>paper.getNotes().length===1 && paper.getTags().some(row=>row.tag==='organized') &&
    paper.getCollections().includes(group.id)),'MCP organize missing or duplicated changes')
  const manual=await find(retry.results[2].ref)
  manual.setNote('<p>Independent correction</p>')
  await manual.saveTx({skipSelect:true})
  const undoStart=Date.now()
  const undoInput={taskID,idempotencyKey:'organize-undo'}
  const undoTask=await call('start_task',{name:'undo_changes',input:undoInput})
  const undone=await wait({taskID:undoTask.taskID})
  report.mcpOrganizeUndoMs=Date.now()-undoStart
  assert(undone.state==='complete' && undone.total===301 && undone.done===301 && undone.result?.batches.length===2,
    'MCP organize reversal '+undone.state+' '+undone.error)
  const receipt=undone.result.batches.flatMap(group=>group.results)
  assert(receipt.length===301 && receipt.filter(row=>row.status==='undone').length===300 &&
    receipt.some(row=>row.status==='skipped' && row.ref.key===manual.key),'MCP organize reversal conflicts')
  assert(group.deleted && !manual.deleted && manual.getNote().includes('Independent correction') &&
    papers.every((paper,index)=>paper.getNotes().length===(index===0 ? 1 : 0) &&
      !paper.getTags().some(row=>row.tag==='organized') && !paper.getCollections(true).includes(group.id)),
    'MCP organize reversal did not preserve manual changes')
  report.checks.push('mcp-organize-100-cancel-resume-replay-300-changes-conditional-undo')
}
