/* global IOUtils, PathUtils, ChromeUtils, Components, verifyMcpWrites, verifyMcpReading, verifyMcpCitations, verifyMcpScope */
export async function verifyMcp({Zotero, config, assert, stage, waitFor, report, screenshot,findManager,findWindowContaining}) {
  const runtime = await waitFor(() => Zotero.__jadenseMcp, 'MCP settings')
  const win = Zotero.getMainWindow()
  const identity = PathUtils.join(config.profileDir, 'mcp-test.json')
  const start = Date.now()
  let auth, ref
  if (config.resuming) {
    ;({auth,ref} = await IOUtils.readJSON(identity))
    assert(runtime.status().listening, 'MCP did not restore')
  } else {
    assert(!runtime.status().enabled && !runtime.status().listening, 'unexpected default listener')
    if(config.mcpLifecycle) {
      await stage('mcp-port-conflict')
      const blocker=Components.classes['@mozilla.org/network/server-socket;1'].createInstance(Components.interfaces.nsIServerSocket)
      blocker.init(-1,true,1)
      blocker.asyncListen({onSocketAccepted(_,s){s.close(0)},onStopListening(){}})
      try {
        const failed=await runtime.grant({client:'isolated',full:true,groups:[],port:blocker.port}).then(()=>false,e=>e.code)
        assert(failed==='PORT_UNAVAILABLE' && !runtime.status().listening && !runtime.status().grants.length,'conflict must not issue a token '+[failed,runtime.status().listening,blocker.port,runtime.status().port].join('/'))
        report.checks.push('mcp-reject-port-conflict')
      } finally {blocker.close()}
    }
    const parent = new Zotero.Item('journalArticle')
    parent.setField('title','Synthetic randomized intervention')
    parent.setField('DOI','10.5555/synthetic')
    parent.setField('date','2025')
    parent.setCreators([{firstName:'Jane',lastName:'Synthetic',creatorType:'author'}])
    await parent.saveTx()
    await Zotero.Attachments.importFromFile({file:config.pdfPath,parentItemID:parent.id,contentType:'application/pdf'})
    ref = {libraryID:parent.libraryID,key:parent.key}
    await stage('mcp-grant')
    if(config.mcpSettings) {
      win.openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=settings-features','jadense-settings-smoke',
        'chrome,dialog=no,titlebar,resizable,width=1100,height=900',{zotero:Zotero,section:'settings-features',pluginID:config.pluginID})
      const manager=await waitFor(findManager,'MCP manager')
      const doc=manager.document
      await waitFor(()=>doc.querySelector('[data-settings-target="mcp"]'),'MCP tab')
      doc.getElementById('jadense-settings-tab-features').click()
      const nav=doc.querySelector('[data-settings-target="mcp"]')
      nav.click()
      doc.documentElement.setAttribute('data-theme','light')
      await Zotero.Promise.delay(350)
      await screenshot('mcp-setup',manager)
      const panel=doc.querySelector('[data-mcp-settings]')
      panel.querySelector('[data-mcp-port]').value=String(config.mcpPort)
      panel.querySelector('[data-mcp-action="grant"]').click()
      const test=await waitFor(()=>panel.querySelector('[data-mcp-action="test"]'),'token')
      test.click()
      await waitFor(()=>test.dataset.verified,'MCP wizard self-test',10000)
      auth={id:runtime.status().grants[0].id,token:panel.querySelector('input[type="password"]').value}
      manager.resizeTo(720,800)
      doc.documentElement.setAttribute('data-theme','dark')
      await Zotero.Promise.delay(450)
      await screenshot('mcp-connected',manager)
      await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
      const prefs=await waitFor(()=>findWindowContaining('jadense-in-zotero-preferences-pane'),'MCP preferences')
      prefs.document.getElementById('jadense-in-zotero-settings-tab-features').click()
      const target=await waitFor(()=>prefs.document.querySelector('[data-settings-target="mcp"]'),'MCP settings')
      target.focus()
      target.dispatchEvent(new prefs.KeyboardEvent('keydown',{key:'End',bubbles:true}))
      assert(target.getAttribute('aria-current')==='page','MCP keyboard navigation')
      await waitFor(()=>prefs.document.querySelector('[data-mcp-connection="'+auth.id+'"]'),'shared listener')
      await screenshot('mcp-preferences',prefs)
      report.checks.push('mcp-grant-diagnostics-shared-preferences')
    } else auth = await runtime.grant({client:'Codex',full:true,groups:[],port:config.mcpPort})
    await IOUtils.writeJSON(identity,{auth,ref})
  }
  report.zotero=Zotero.version
  assert(runtime.status().listening,'MCP listen error '+runtime.status().error)
  const url='http://127.0.0.1:'+runtime.status().port+'/mcp'
  const request=async (method,params,token=auth.token,headers={}) => win.fetch(url,{
    method:'POST',credentials:'omit',redirect:'error',
    headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+token,...headers},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),
  })
  const rpc=async(method,params={})=>{
    const res=await request(method,params)
    assert(res.ok,method+' HTTP '+res.status)
    const value=await res.json()
    assert(!value.error,method+' RPC '+value.error?.code)
    return value.result
  }
  const call=async(name,args={})=>{
    const result=await rpc('tools/call',{name,arguments:args})
    assert(!result.isError,name+' '+JSON.stringify(result.structuredContent))
    return result.structuredContent
  }
  await stage('mcp-authentication')
  assert((await request('ping',{},'0'.repeat(64))).status===401,'invalid token accepted')
  const discovery=await request('server/discover',{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}}},auth.token,{'Mcp-Method':'server/discover','MCP-Protocol-Version':'2026-07-28'})
  assert((await discovery.json()).result?.supportedVersions.includes('2026-07-28'),'discovery failed')
  await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}})
  await stage('mcp-list')
  const names=(await rpc('tools/list')).tools.map(t=>t.name)
  assert(names.includes('read_source'),'read_source unavailable')
  await stage('mcp-read')
  const result=await call('read_source',{ref,page:1})
  const passage=result.pages[0].paragraphs[0]
  const verified=await call('verify_evidence',{evidenceId:passage.evidenceId})
  assert(verified.page===1 && verified.text===passage.text && passage.text.includes(config.sentences[0][0]),'evidence mismatch')
  report.checks.push('authenticated-mcp-'+names.length+'-tools','mcp-verified-page-1')
  report.firstReadMs=Date.now()-start
  if(config.mcpLifecycle) {
    const result=await call('open_evidence',{evidenceId:passage.evidenceId})
    const file=await Zotero.Items.getByLibraryAndKeyAsync(ref.libraryID,result.attachmentKey)
    await waitFor(()=>Zotero.Reader._readers.some(r=>r.itemID===file.id),'open citation')
    assert(result.opened && result.page===1,'explicit reader navigation')
    report.checks.push('mcp-explicit-locate')
  }
  const other=await runtime.grant({client:'Claude',groups:[],full:false})
  const denied=await request('tools/call',{name:'verify_evidence',arguments:{evidenceId:passage.evidenceId}},other.token)
  assert((await denied.json()).result.isError,'cross-connection evidence disclosure')
  await runtime.change(other.id,'revoke')
  assert((await request('ping',{},other.token)).status===401,'revoked bearer accepted')
  report.checks.push('mcp-scope-revocation')
  if (!config.resuming) {
    await stage('mcp-writes')
    await verifyMcpWrites({Zotero,call,ref,passage,config,assert,report})
    if(config.mcpCitations) {
      await stage('mcp-citations')
      await verifyMcpCitations({Zotero,call,ref,config,assert,report,waitFor})
    }
    if(config.mcpWorkflows) {
      await stage('mcp-workflows')
      await verifyMcpReading({Zotero,config,assert,call,report,ref})
    }
  }
  if (config.mcpScope) {
    await stage('mcp-scope')
    await verifyMcpScope({Zotero,runtime,config,assert,report,waitFor})
  }
  if(config.mcpLifecycle) {
    const snapshot=PathUtils.join(config.profileDir,'task-snapshot.json')
    if(config.resuming) {
      const {taskID}=await IOUtils.readJSON(snapshot)
      await call('resume_task',{taskID,replay:true})
      const restored=await waitFor(async()=>{
        const job=await call('get_task',{taskID})
        return job.state!=='running' && job
      },'MCP persisted selection')
      assert(restored.result?.items.some(it=>it.ref.key===ref.key),'MCP lost selection on restart')
      report.checks.push('mcp-cold-resume-selection')
    }
    await stage('mcp-rotate')
    const created=await call('create_note',{rows:[{parent:ref,text:'Rotation checkpoint '+!!config.resuming}],idempotencyKey:'pre-rotation-'+!!config.resuming})
    assert(created.results[0].status==='applied','pre-rotation write')
    const old=auth.token
    await runtime.change(auth.id,'pause')
    assert((await request('ping',{})).status===403,'paused connection')
    await runtime.change(auth.id,'resume')
    assert((await call('get_changes',{batchID:created.batchID})).batches.length===1,'pause orphaned receipt')
    auth.token=await runtime.change(auth.id,'rotate')
    await IOUtils.writeJSON(identity,{auth,ref})
    assert((await request('ping',{},old)).status===401,'rotation failed')
    assert(!(await call('get_changes')).batches.length,'new token received old receipt')
    assert((await runtime.history(auth.id,created.batchID)).batches[0].results[0].status==='undone','local recovery after rotation')
    report.checks.push('mcp-pause-rotate-local-history')
    if(config.mcpRestart && !config.resuming) {
      const pane=Zotero.getActiveZoteroPane()
      const parent=await Zotero.Items.getByLibraryAndKeyAsync(ref.libraryID,ref.key)
      await pane.selectItem(parent.id)
      const selection=await call('get_context')
      assert(selection.refs.some(it=>it.key===ref.key),'MCP could not pin fixture')
      const {taskID}=await call('start_task',{name:'get_items',input:{contextId:selection.contextId}})
      const result=await waitFor(async()=>{
        const job=await call('get_task',{taskID})
        return job.state!=='running' && job
      },'MCP original selection')
      assert(result.result?.items.some(it=>it.ref.key===ref.key),'MCP selection task unavailable')
      await IOUtils.writeJSON(snapshot,{taskID})
    }
  }
  if (config.mcpClients && !config.resuming) {
    const claude=await runtime.grant({client:'Claude Code',groups:[],full:true})
    await IOUtils.writeJSON(identity,{auth,ref,claude})
    await Zotero.getActiveZoteroPane().selectItem((await Zotero.Items.getByLibraryAndKeyAsync(ref.libraryID,ref.key)).id)
    await stage('mcp-client-ready')
    await waitFor(()=>IOUtils.exists(PathUtils.join(config.profileDir,'clients-done')),'clients',150000)
    report.checks.push('mcp-client-session')
    await runtime.change(claude.id,'revoke')
  }
  if (config.mcpCrash) {
    assert(config.mcpRestart,'--mcp-crash requires --restart')
    await stage('mcp-native-crash-recovery')
    const snapshot=PathUtils.join(config.profileDir,'crash-batch.json')
    const poll=async(task,ready)=>{
      const deadline=Date.now()+30000
      while(Date.now()<deadline) {
        const state=await call('get_task',task)
        if(ready(state)) return state
        await Zotero.Promise.delay(30)
      }
      throw new Error('MCP crash test task timeout')
    }
    if(!config.resuming) {
      const parents=[]
      for(let i=0;i<20;i++) {
        const paper=new Zotero.Item('journalArticle')
        paper.setField('title','Crash recovery experiment '+i)
        if(i===1) paper.setField('DOI','10.5555/manual')
        await paper.saveTx({skipSelect:true})
        parents.push({libraryID:paper.libraryID,key:paper.key})
      }
      const input={idempotencyKey:'native-interruption',taskID:'native-interruption',changes:[
        ...parents.map((parent,i)=>({kind:'create_note',parent,text:'Reproducible note '+i})),
        ...parents.slice(0,3).map((ref,i)=>({kind:'update_metadata',ref,before:{DOI:''},after:{DOI:'10.5555/crash.'+i}})),
      ]}
      const task={taskID:(await call('start_task',{name:'apply_changes',input})).taskID}
      await IOUtils.writeJSON(snapshot,{task,input,parents})
      const progress=await poll(task,state=>state.done>0||state.state!=='running')
      assert(progress.state==='running' && progress.done<20,'MCP interruption missed')
      // Return control to the external runner. It terminates this isolated
      // process with the task still active and starts the same profile again.
      report.checks.push('mcp-terminate-with-native-batch-running')
      return
    }
    const {task,input,parents}=await IOUtils.readJSON(snapshot)
    const find=ref=>Zotero.Items.getByLibraryAndKeyAsync(ref.libraryID,ref.key)
    const papers=await Promise.all(parents.map(find))
    const committed=papers.reduce((count,paper)=>count+paper.getNotes().length,0)
    report.interruptedNotes=committed
    assert(committed>0 && committed<20 && (await call('get_task',task)).state==='interrupted',
      'MCP native interruption not reproduced, committed '+committed)
    await call('resume_task',task)
    const resumed=await poll(task,state=>state.state!=='running')
    assert(resumed.state==='complete' && resumed.done===23,'MCP interrupted task recovery '+resumed.error)
    const replay=await call('apply_changes',input)
    const receipt=(await call('get_changes',{batchID:replay.batchID})).batches[0]
    assert(replay.batchID===resumed.result.batchID && receipt.results.filter(r=>r.status==='applied').length===22 &&
      receipt.results[21].reason==='CONTENT_CHANGED' && papers.every((p,i)=>p.getNotes().length===1 &&
        Zotero.Items.get(p.getNotes()[0]).key===replay.results[i].ref.key) &&
      papers.slice(0,3).map(p=>p.getField('DOI')).join()==='10.5555/crash.0,10.5555/manual,10.5555/crash.2',
      'MCP interrupted batch targets '+JSON.stringify(receipt.results.map(r=>[r.status,r.reason])))
    const manual=await find(replay.results[0].ref)
    manual.setNote('<p>Manual post-restart correction</p>')
    await manual.saveTx({skipSelect:true})
    const undo=await call('undo_changes',{batchID:replay.batchID,idempotencyKey:'undo-native-interruption'})
    assert(undo.batches[0].results.filter(r=>r.status==='undone').length===21 &&
      !manual.deleted && manual.getNote().includes('Manual post-restart correction') &&
      papers.every((p,i)=>p.getNotes().length===(i===0?1:0)) &&
      papers.slice(0,3).map(p=>p.getField('DOI')).join()===',10.5555/manual,','MCP interrupted batch undo')
    report.checks.push('mcp-native-crash-20-notes-three-dois-retry-conflict-manual-undo')
  }
  if (!config.mcpRestart || config.resuming) {
    let active=runtime
    if(config.mcpLifecycle) {
      await stage('mcp-disable-addon')
      const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
      const plugin=await AddonManager.getAddonByID(config.pluginID)
      await plugin.disable()
      await waitFor(()=>!Zotero.__jadenseMcp,'MCP plugin shutdown')
      assert(!await request('ping',{}).then(()=>true,()=>false),'addon disabled with listener open')
      await plugin.enable()
      await waitFor(()=>Zotero.__jadenseMcp?.status().listening,'MCP addon restart')
      active=Zotero.__jadenseMcp
      assert((await call('connection_status')).connected,'new runtime failed')
      report.checks.push('mcp-unload-reload')
    }
    await active.enable(false)
    assert(!await request('ping',{}).then(()=>true,()=>false),'socket still running')
    report.checks.push('mcp-disabled')
  }
}
