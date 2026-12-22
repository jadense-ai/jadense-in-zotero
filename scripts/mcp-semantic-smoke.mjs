/* global IOUtils, PathUtils, Components */
export async function serveSemantic(request,response) {
  if (request.method!=='POST' || request.headers.authorization || request.headers.cookie) throw new Error('Unsafe embedding request')
  const chunks=[]
  for await (const chunk of request) chunks.push(chunk)
  const {model,input}=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!['synthetic-broken','synthetic-ollama','synthetic-openai'].includes(model)) throw new Error('Unexpected embedding model')
  if (model==='synthetic-broken' && input.length>1) {
    response.writeHead(503).end()
    return
  }
  const embeddings=input.map(t=>/solar|太阳能/iu.test(t)?[1,0,0]:/cancer|癌症/iu.test(t)?[0,1,0]:[0,0,1])
  response.writeHead(200,{'content-type':'application/json'})
  response.end(JSON.stringify(request.url==='/api/embed'?{embeddings}:{data:embeddings.map((embedding,index)=>({embedding,index})).reverse()}))
}

export async function verifySemantic({Zotero, config, assert, stage, waitFor, report}) {
  const runtime = await waitFor(()=>Zotero.__jadenseMcp,'MCP settings')
  const status = () => runtime.status().semantic
  const win = Zotero.getMainWindow()
  const file = PathUtils.join(config.profileDir,'semantic-smoke.json')
  let auth,keys,fixture
  const bench = config.semanticFixture
  const started = Date.now()
  report.zotero = Zotero.version
  if (config.resuming || config.semanticReplay) {
    ;({auth,keys,fixture} = await IOUtils.readJSON(file))
    assert(status().paused,'Index resumed without permission')
    if (config.resuming) await runtime.controlSemantic('resume')
    else {
      assert(fixture.length===bench.titles.length,'Unexpected replay sample size')
      await stage('semantic-replay')
      const start=Date.now()
      await runtime.controlSemantic('import',{directory:config.semanticDir})
      report.loadMs=Date.now()-start
      report.checks.push('synthetic-checkpoint')
    }
  } else {
    await stage('semantic-library')
    keys=[]
    for (const title of ['Cancer treatment with immunotherapy','太阳能电池的光电转换效率','Methods for measuring rainfall']) {
      const item = new Zotero.Item('journalArticle')
      item.setField('title',title)
      await item.saveTx()
      if (!keys.length) await Zotero.Attachments.importFromFile({file:config.pdfPath,parentItemID:item.id,contentType:'application/pdf'})
      else if (bench && config.mcpPapers) {
        await Zotero.Attachments.importFromFile({file:config.mcpPapers[keys.length-1].file,parentItemID:item.id,contentType:'application/pdf'})
      }
      keys.push(item.key)
    }
    if (bench) {
      fixture = []
      for (let i=0;i<bench.titles.length;i+=100) {
        if (i%1000===0) await stage('semantic-create-'+i)
        await Zotero.DB.executeTransaction(async()=>{
          for (const title of bench.titles.slice(i,i+100)) {
            const item = new Zotero.Item('journalArticle')
            item.setField('title',title)
            await item.save({skipSelect:true,skipNotifier:true})
            fixture.push(item.key)
          }
        })
      }
      report.createMs = Date.now()-started
    }
    auth = await runtime.grant({client:'Codex',full:true,groups:[],port:config.mcpPort,limits:{ocr:3}})
    await IOUtils.writeJSON(file,{auth,keys,fixture})
    await stage('semantic-worker')
    const start = Date.now()
    if (config.semanticDownload) await runtime.controlSemantic('install')
    else await runtime.controlSemantic('import',{directory:config.semanticDir})
    report.loadMs = Date.now()-start
  }
  await stage('semantic-index')
  const init = Date.now()
  let progress = 0
  await waitFor(async()=>{
    const state=status()
    assert(!state.error, 'Semantic indexing failed '+state.error)
    if (bench && state.indexed>=progress+500) {
      progress=state.indexed
      await stage('semantic-index-'+progress)
    }
    return state.phase==='ready'
  },'local semantic index',bench?1800000:45000)
  report.indexMs = Date.now()-init
  report.index = status()
  const call = async(name,args={},token=auth.token)=>{
    const result = await win.fetch('http://127.0.0.1:'+runtime.status().port+'/mcp',{
      method:'POST',credentials:'omit',redirect:'error',
      headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+token},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}),
    })
    const data = await result.json()
    assert(data.result && !data.result.isError,'Tool failed '+name+' '+JSON.stringify(data.error ?? data.result?.structuredContent))
    return data.result.structuredContent
  }
  await stage('semantic-queries')
  const coverage = await call('get_index_status')
  assert(coverage.indexed >= 3 && coverage.fulltext >= 1,'Incomplete index '+JSON.stringify(coverage))
  report.queries = []
  const refs=keys.map(key=>({libraryID:Zotero.Libraries.userLibraryID,key}))
  for(const [query,key] of [['癌症的免疫治疗',keys[0]],['Solar cell energy conversion efficiency',keys[1]]]) {
    const start = Date.now()
    const result = await call('semantic_search',{query,limit:3,mode:'semantic',refs})
    report.queries.push(Date.now()-start)
    assert(result.mode==='semantic' && result.hits[0]?.ref.key===key,'Missing cross-language hit '+JSON.stringify(result))
  }
  const pdf = await call('search_fulltext',{query:config.sentences[0][0].slice(0,20)})
  assert(pdf.hits[0]?.ref.key===keys[0] && pdf.hits[0]?.page===1,'Missing indexed page '+JSON.stringify(pdf))
  report.checks.push('verified-local-model','two-way-cross-language','indexed-pdf')
  if (!bench && config.resuming) {
    // Seed the result of one synthetic OCR operation, then use only the public HTTP tools to retrieve it.
    await stage('semantic-ocr-scope')
    const {ref,attachmentKey,version}=pdf.hits[0]
    const revision=runtime.status().grants.find(grant=>grant.id===auth.id).revision
    const key=['research',revision,ref.libraryID,attachmentKey,version,'ocr',1].join('_')
    const text='Lotus adaptation to drought N = 1417'
    await runtime.store.set(key,{page:1,text})
    const existing=await call('get_ocr_text',{ref,attachmentKey,page:1})
    assert(existing.records.some(r=>r.text===text),'Scoped OCR fixture unavailable')
    const args={query:'N = 1417',refs:[ref],phrase:true}
    assert((await call('search_fulltext',args)).hits[0]?.source==='ocr','Scoped keyword OCR unavailable')
    const semantic=await call('semantic_search',{query:text,refs:[ref],mode:'semantic'})
    assert(semantic.hits[0]?.source==='ocr' && semantic.hits[0].reasons.includes('semantic'),'Scoped vector OCR unavailable')
    const other=await runtime.grant({client:'Cursor',full:true,groups:[],port:config.mcpPort,limits:{ocr:3}})
    assert(!(await call('search_fulltext',args,other.token)).hits.length,'Scoped OCR crossed connections')
    await runtime.change(other.id,'revoke')
    report.checks.push('scoped-ocr-keywords','scoped-ocr-vectors','scoped-ocr-isolation')
    await stage('semantic-migration')
    const port=Number(new win.URL(config.origin).port)
    const configure=(provider,model)=>runtime.controlSemantic('configure',{provider,model,port})
    await configure('ollama','synthetic-broken')
    await waitFor(()=>status().error==='LOCAL_MODEL_OFFLINE','synthetic failed migration',20000)
    assert(status().provider==='minilm' && (await call('get_index_status')).version===coverage.version,'Previous index was lost')
    const previous=await call('semantic_search',{query:'癌症的免疫治疗',mode:'semantic',refs})
    assert(previous.mode==='semantic' && previous.hits[0]?.ref.key===keys[0],'Previous model unavailable')
    for (const provider of ['ollama','openai']) {
      await configure(provider,'synthetic-'+provider)
      await waitFor(()=>status().phase==='ready' && status().provider===provider,'synthetic model migration',30000)
      const changed=await call('get_index_status')
      assert(changed.dimensions===3 && changed.version!==coverage.version,'Generation was not replaced')
      const hit=await call('semantic_search',{query:'Solar',mode:'semantic',refs})
      assert(hit.mode==='semantic' && hit.hits[0]?.ref.key===keys[1],'Replacement model returned an invalid candidate')
    }
    report.checks.push('failed-migration-kept-model','mock-ollama','mock-openai')
  }
  if (bench) {
    const metrics = { rss:0, disk:0, bibliography:[], semantic:[], hits:[0,0], sameLanguageHits:[0,0], misses:[] }
    const memory = Components.classes['@mozilla.org/memory-reporter-manager;1'].getService(Components.interfaces.nsIMemoryReporterManager)
    for (const name of ['jadense-mcp.sqlite','jadense-mcp.sqlite-wal']) {
      const db = PathUtils.join(config.profileDir,name)
      if (await IOUtils.exists(db)) metrics.disk+=(await IOUtils.stat(db)).size
    }
    report.benchmark = metrics
    await stage('semantic-benchmark')
    if (!config.resuming) {
      for (let i=0;i<100;i++) {
        if (i%10===0) await stage('semantic-benchmark-'+i)
        const start = Date.now()
        const meta = await call('search_library',{query:bench.titles[i],limit:10})
        metrics.bibliography.push(Date.now()-start)
        assert(meta.items.some(r=>r.ref.key===fixture[i]),'Missing exact title hit '+i)
        const direction = i%2
        const query = bench.topics[Math.floor(i/2)][direction]
        const begin = Date.now()
        const result = await call('semantic_search',{query,limit:10,mode:'hybrid'})
        metrics.semantic.push(Date.now()-begin)
        assert(result.mode==='hybrid','Vector engine unavailable')
        if (result.hits.some(r=>r.ref.key===fixture[i])) metrics.sameLanguageHits[direction]++
        if (result.hits.some(r=>r.ref.key===fixture[i^1])) metrics.hits[direction]++
        else metrics.misses.push(i)
        metrics.rss=Math.max(metrics.rss,memory.resident)
      }
      report.checks.push('100-bibliographic-100-semantic')
      if (config.mcpPapers) {
        const table=await call('search_fulltext',{query:'38.1',phrase:true})
        assert([keys[1],keys[2]].every(key=>table.hits.some(r=>r.ref.key===key && r.page===2 && r.text.includes('38.1'))),'Table number not found')
        const counter=await call('search_fulltext',{query:'temperature',counter:true})
        assert(counter.hits.some(r=>r.ref.key===keys[2] && r.page===1 && r.reasons.includes('possible-counterexample')
          && r.text.includes(config.mcpPapers[1].outcome)),'No counterexample candidate')
        report.checks.push('indexed-table-number','indexed-counterexample')
      }
    }
  }
  await runtime.controlSemantic('pause')
  assert(status().paused,'Index did not pause')
  if (!config.mcpRestart || config.resuming) {
    await runtime.controlSemantic('clear')
    assert(!(await call('get_index_status')).indexed,'Index was not cleared')
    await runtime.controlSemantic('uninstall')
    await runtime.enable(false)
    report.checks.push('index-cleared','model-uninstalled')
  }
}
