/* global Services, Components, PathUtils, IOUtils */
/** Only runs in a disposable, signed-out profile. Two real Zotero groups are created locally. */
export async function verifyMcpScope({Zotero,runtime,config,assert,report,waitFor}) {
  assert(config.mcpScope && !Zotero.Users.getCurrentUserID() && (config.resuming || !Zotero.Groups.getAll().length),
    'MCP scope needs an empty signed-out profile')
  const checkpoint=PathUtils.join(config.profileDir,'scope-fixture.json')
  const win=Zotero.getMainWindow()
  const loopbackOnly={observe(channel) {
    channel.QueryInterface(Components.interfaces.nsIHttpChannel)
    if (!['127.0.0.1','localhost','[::1]','::1'].includes(channel.URI.host)) {
      channel.cancel(Components.results.NS_BINDING_ABORTED)
    }
  }}
  Services.obs.addObserver(loopbackOnly,'http-on-modify-request')
  const keys=Array.from({length:5},()=>Zotero.DataObjectUtilities.generateKey())
  const doi='10.5555/scope.test',citedDOI='10.1234/evidence'
  const personalID=Zotero.Libraries.userLibraryID
  const init=async (value,libraryID,key)=>{
    value.libraryID=libraryID
    value.key=key
    await value.loadPrimaryData()
    assert(!value.id,'Unexpected scope fixture collision')
    return value
  }
  const create=async(marker,groupID)=>{
    const group=groupID && new Zotero.Group({groupID,name:marker,description:marker,editable:true,filesEditable:true,version:1})
    if(group) await group.saveTx()
    const libraryID=group?.libraryID ?? personalID
    const folder=await init(new Zotero.Collection(),libraryID,keys[1])
    folder.name=marker
    await folder.saveTx({skipSelect:true})
    const item=await init(new Zotero.Item('journalArticle'),libraryID,keys[0])
    item.setField('title','Scope test '+marker)
    item.setField('DOI',doi)
    item.setField('date','2025')
    item.setCreators([{creatorType:'author',lastName:marker,firstName:'Fixture'}])
    item.setCollections([folder.id])
    await item.saveTx({skipSelect:true})
    const file=await Zotero.Attachments.importFromFile({libraryID,parentItemID:item.id,file:config.referencePdfPath,contentType:'application/pdf'})
    await Zotero.Annotations.saveFromJSON(file,{
      key:keys[2],type:'highlight',comment:marker,text:'References',pageLabel:'1',color:'#ffd400',
      position:{pageIndex:0,rects:[[50,730,110,750]]},sortIndex:'00000|000000|00042',tags:[],
    })
    const note=await init(new Zotero.Item('note'),libraryID,keys[3])
    note.parentID=item.id
    note.setNote('<p>'+marker+'</p>')
    await note.saveTx({skipSelect:true})
    if(group) {
      const cited=await init(new Zotero.Item('journalArticle'),libraryID,keys[4])
      cited.setField('title','Reliable scientific evidence')
      cited.setField('DOI',citedDOI)
      cited.setField('date','2020')
      await cited.saveTx({skipSelect:true})
    }
    return {libraryID,group,marker,ref:{libraryID,key:item.key}}
  }
  let serial=0
  const connect=async (source,other,existing)=>{
    const {id,token}=existing ?? await runtime.grant({client:source.marker,full:true,groups:[source.libraryID]})
    const request=(name,args={})=>win.fetch('http://127.0.0.1:'+runtime.status().port+'/mcp',{
      method:'POST',credentials:'omit',redirect:'error',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+token},
      body:JSON.stringify({jsonrpc:'2.0',id:++serial,method:'tools/call',params:{name,arguments:args}}),
    })
    const call=async(name,args={},deny=false)=>{
      const res=await request(name,args)
      assert(res.ok,name+' HTTP '+res.status)
      const {result}=await res.json()
      assert(result && !JSON.stringify(result).includes(other.marker),name+' disclosed an unauthorized library')
      assert(Boolean(result.isError)===deny,name+' unexpected access outcome '+(result.structuredContent?.error ?? ''))
      return result.structuredContent
    }
    return {id,auth:{id,token},request,call,deny:(name,args)=>call(name,args,true)}
  }
  const caches=async({call},source)=>{
    const {nextCursor}=await call('search_library',{doi,limit:1})
    assert(nextCursor,'Missing cursor')
    const {pages}=await call('read_source',{ref:source.ref,page:1})
    const {evidenceId}=pages[0].paragraphs[0]
    assert((await call('verify_evidence',{evidenceId})).text===pages[0].paragraphs[0].text,'Missing group evidence')
    const {taskID}=await call('start_task',{name:'get_annotations',input:{ref:source.ref}})
    await waitFor(async()=>{
      const task=await call('get_task',{taskID})
      assert(task.state==='running'||task.state==='complete','Scope task failed')
      return task.result?.annotations[0]?.comment===source.marker
    },'Group annotation task',5000)
    const write=await call('manage_tags',{rows:[{ref:source.ref,add:['audit']}],idempotencyKey:'same-key-in-distinct-connections'})
    assert(write.results[0].status==='applied' && write.results[0].ref.libraryID===source.libraryID,'Group receipt failed '+write.results[0].reason)
    const {batchID}=write
    assert((await call('get_changes',{batchID})).batches[0].results[0].ref.libraryID===source.libraryID,'Wrong group receipt')
    return {nextCursor,evidenceId,batchID,taskID}
  }
  const inaccessible=async({deny},cache)=>{
    await deny('search_library',{cursor:cache.nextCursor})
    await deny('verify_evidence',{evidenceId:cache.evidenceId})
    await deny('get_changes',{batchID:cache.batchID})
    await deny('get_task',{taskID:cache.taskID})
    await deny('resume_task',{taskID:cache.taskID,replay:true})
  }
  const narrowDuringReads=async(first,group)=>{
    // Pause actual native reads while the HTTP export and a long-running task
    // are both in flight. Revoke the group before either result can be returned.
    const items=Zotero.Items
    const load=items.loadDataTypes,lookup=items.getByLibraryAndKeyAsync
    let exporting=false,reading=false,release
    const barrier=new Promise(resolve=>{release=resolve})
    items.loadDataTypes=async function(batch,types,...rest) {
      const data=await load.call(this,batch,types,...rest)
      if (types?.includes('relations') && batch?.some?.(item=>item.libraryID===group.libraryID && item.key===group.ref.key)) {
        exporting=true
        await barrier
      }
      return data
    }
    items.getByLibraryAndKeyAsync=async function(libraryID,key,...rest) {
      const data=await lookup.call(this,libraryID,key,...rest)
      if (libraryID===group.libraryID && key===keys[3]) {
        reading=true
        await barrier
      }
      return data
    }
    let exported,task
    try {
      exported=first.request('export_bibliography',{refs:[group.ref],format:'bibtex'})
      task=await first.call('start_task',{name:'get_notes',input:{ref:{libraryID:group.libraryID,key:keys[3]}}})
      await waitFor(()=>exporting && reading,'Two pending group operations',10000)
      await runtime.change(first.id,'edit',{client:group.marker,full:true,groups:[]})
    } finally {
      items.loadDataTypes=load
      items.getByLibraryAndKeyAsync=lookup
      release()
    }
    const response=await exported
    assert(response.status===403 && !(await response.text()).includes(group.marker),'Stale export delivered')
    await first.deny('get_task',{taskID:task.taskID})
    report.checks.push('mcp-group-revoked-with-export-and-task-in-flight')
  }
  try {
    if (config.resuming) {
      const {revoked,remaining,cache}=await IOUtils.readJSON(checkpoint)
      const blocked=await connect(null,{},revoked)
      const narrowed=await connect(null,{marker:'SyntheticWest'},remaining)
      assert((await blocked.request('connection_status')).status===401,'Revoked token restored on restart')
      assert((await narrowed.call('search_library',{doi})).total===1,'Removed group visible after restart')
      await inaccessible(narrowed,cache)
      await runtime.change(remaining.id,'revoke')
      await IOUtils.remove(checkpoint)
      report.checks.push('mcp-restart-preserves-group-and-connection-revocation')
      return
    }
    const personal=await create('LocalFixture')
    const left=await create('SyntheticEast',901257)
    const right=await create('SyntheticWest',901258)
    const first=await connect(left,right), second=await connect(right,left)
    const visible=async({call,deny},group,other)=>{
      const {libraries}=await call('connection_status')
      assert(libraries.length===2 && libraries.includes(personalID) && libraries.includes(group.libraryID),'Library scope')
      const {total,items}=await call('search_library',{doi})
      assert(total===2 && items.every(row=>row.ref.key===keys[0]) &&
        items.some(row=>row.ref.libraryID===group.libraryID && row.title.endsWith(group.marker)),'Same DOI and key scope')
      assert(!(await call('search_library',{query:other.marker})).total,'Leaked count')
      const {collections}=await call('list_collections')
      assert(collections.filter(row=>row.ref.key===keys[1]).length===2,'Collection scope')
      const restricted={libraryID:other.libraryID,key:keys[1]}
      await deny('get_collection_items',{collection:restricted})
      await deny('get_items',{refs:[other.ref]})
      await deny('get_notes',{ref:other.ref})
      await deny('get_annotations',{ref:other.ref})
      await deny('read_source',{ref:other.ref})
      await deny('get_index_status',{libraryID:other.libraryID})
      await deny('find_similar',{ref:other.ref})
      await deny('check_duplicates',{refs:[other.ref]})
      const refs=[personal.ref,group.ref]
      const {results}=await call('check_duplicates',{refs})
      assert(results.length===2 && results.every(item=>item.count===0),'Cross-library duplicate candidates')
      const {hits}=await call('search_fulltext',{refs,query:'Reliable scientific evidence',phrase:true})
      assert(hits.length===2 && hits.some(h=>h.ref.libraryID===group.libraryID),'Same-key PDF hit loss')
      const semantic=await call('semantic_search',{query:group.marker})
      assert(semantic.hits.some(h=>h.ref.libraryID===group.libraryID),'Missing authorized metadata hit')
      const {notes}=await call('get_notes',{refs})
      const {annotations}=await call('get_annotations',{refs})
      assert(notes.length===2 && notes.some(n=>n.ref.libraryID===group.libraryID && n.text===group.marker),'Wrong note')
      assert(annotations.length===2 && annotations.some(a=>a.ref.libraryID===group.libraryID && a.comment===group.marker),'Wrong annotation')
      const {matches}=await call('match_references',{references:[{doi:citedDOI}]})
      assert(matches[0].total===1 && matches[0].candidates[0].ref.libraryID===group.libraryID,'Cross-library reference match')
      const graph=await call('get_citation_graph',{refs:[personal.ref]})
      const links=graph.edges.filter(edge=>edge.reference.doi===citedDOI)
      assert(links.length && links.every(link=>link.to?.libraryID===group.libraryID && link.to.key===keys[4]),
        'Cross-library citation graph '+JSON.stringify(graph))
      for(const format of ['bibtex','biblatex','ris','csl-json']) {
        const output=await call('export_bibliography',{refs:[...refs,other.ref],format})
        assert(output.citations.length===2 && output.text.includes(group.marker) && output.text.includes(personal.marker) &&
          output.failures.length===1 && output.failures[0].error==='ITEM_UNAVAILABLE',
          format+' lost authorized record '+JSON.stringify(output.failures))
      }
    }
    await visible(first,left,right)
    await visible(second,right,left)
    report.checks.push('mcp-two-groups-same-key-doi-notes-and-annotations','mcp-two-groups-collection-count-export-and-graph')
    const cacheA=await caches(first,left), cacheB=await caches(second,right)
    await inaccessible(first,cacheB)
    await inaccessible(second,cacheA)
    await narrowDuringReads(first,left)
    await inaccessible(first,cacheA)
    assert((await first.call('search_library',{doi})).total===1,'Revoked group affected count')
    await first.deny('get_items',{refs:[left.ref]})
    const hidden=await first.call('get_citation_graph',{refs:[personal.ref]})
    assert(hidden.edges.length && !hidden.edges.some(edge=>edge.to),'Revoked group resolved graph edges')
    await runtime.change(first.id,'revoke')
    assert((await first.request('connection_status')).status===401,'Revoked bearer')
    const taskB=await second.call('get_task',{taskID:cacheB.taskID})
    assert(taskB.result?.annotations[0]?.comment===right.marker,'Unrelated grant change interrupted task')
    assert((await second.call('search_library',{cursor:cacheB.nextCursor})).items.length===1,'Unrelated grant change invalidated cursor')
    await second.call('verify_evidence',{evidenceId:cacheB.evidenceId})
    await second.call('get_changes',{batchID:cacheB.batchID})
    report.checks.push('mcp-two-groups-cross-connection-cache-denied','mcp-grant-edit-and-revoke-preserves-other-connection')
    // Simulate leaving a group through Zotero itself, without changing the grant.
    await right.group.eraseTx()
    assert((await second.call('search_library',{doi})).total===1,'Removed library affected count')
    await second.deny('get_task',{taskID:cacheB.taskID})
    await second.deny('verify_evidence',{evidenceId:cacheB.evidenceId})
    await second.deny('get_changes',{batchID:cacheB.batchID})
    if(config.mcpRestart) await IOUtils.writeJSON(checkpoint,{revoked:first.auth,remaining:second.auth,cache:cacheB})
    else await runtime.change(second.id,'revoke')
    report.checks.push('mcp-group-removal-invalidates-results')
  } finally {
    Services.obs.removeObserver(loopbackOnly,'http-on-modify-request')
  }
}
