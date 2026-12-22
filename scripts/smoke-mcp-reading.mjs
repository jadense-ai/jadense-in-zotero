/* global IOUtils, PathUtils */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib'
import sharp from 'sharp'

/** Distinct, same-name PDF files. Their expected text and physical locations are
 * retained outside Zotero so the smoke test never grades the parser against itself. */
export async function createMcpPapers(directory) {
  const papers = []
  for (let i=0;i<20;i++) {
    const number=i+1
    const title='Synthetic canopy experiment '+number
    const method=['Randomized trial.','Cohort design.','Controlled experiment.','Randomized protocol.','Model simulation.'][i%5]
    const sample='Sample size n = '+(120+i)+'.'
    const control='Control group without shade.'
    const outcome=i%3===1?'No significant difference in temperature.':'Temperature decreased by '+(3+i)+' percent.'
    const fixture={title,method,sample,control,outcome,doi:'10.5555/canopy.'+number}
    papers.push(fixture)
    if (i===19) continue // metadata only
    const pdf=await PDFDocument.create()
    const font=await pdf.embedFont(StandardFonts.Helvetica)
    const add=()=>pdf.addPage([612,792])
    const draw=(page,text,y,x=40)=>page.drawText(text,{x,y,size:10,font})
    const page=add()
    if (i===0) {
      draw(page,method,740)
      draw(page,control,740,330)
      draw(page,sample,716)
      draw(page,outcome,716,330)
    } else {
      for (const [j,text] of [method,sample,control,outcome].entries()) draw(page,text,740-30*j)
    }
    if (i===1) {
      pdf.catalog.set(PDFName.of('PageLabels'),pdf.context.obj({Nums:[0,{S:'D',St:42}]}))
      draw(page,'42',40,300)
    }
    const second=add()
    if (i===2) {
      const pixels=await sharp(Buffer.from('<svg width="900" height="160" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><text x="25" y="90" font-family="Arial" font-size="42">Scanned plot. Sample size n = 122.</text></svg>')).png().toBuffer()
      second.drawImage(await pdf.embedPng(pixels),{x:40,y:500,width:500,height:90})
    } else if (i===3) {
      draw(second,'Repeated observation.',710)
      draw(second,'Repeated observation.',490)
    } else {
      draw(second,'Table 2. Temperature by group',740)
      draw(second,'Control group 38.1',700)
      draw(second,'Treatment group 33.6',670)
      if (i===0) {
        draw(second,'References',550)
        draw(second,'[1] Fixture2, S. (2025). Synthetic canopy experiment 2. Synthetic Methods. doi:10.5555/canopy.2',510)
      }
    }
    if (i===4) {
      for (let n=3;n<81;n++) draw(add(),'Appendix '+n,740)
      draw(add(),'Result at final follow-up 7391.',740)
    }
    const folder=path.join(directory,'comparison-'+number)
    await mkdir(folder)
    fixture.file=path.join(folder,'study.pdf')
    await writeFile(fixture.file,await pdf.save())
  }
  return papers
}

/** Injected into the companion in an isolated profile. No file paths are sent over MCP. */
export async function verifyMcpReading({Zotero,config,assert,call,report,ref}) {
  const samples=config.mcpPapers
  const papers=[], sources=new Map()
  for (const [i,sample] of samples.entries()) {
    const parent=new Zotero.Item('journalArticle')
    parent.libraryID=ref.libraryID
    parent.setField('title',sample.title)
    parent.setField('DOI',sample.doi)
    parent.setField('date','2025')
    parent.setField('publicationTitle','Synthetic Methods')
    parent.setField('abstractNote','Assessment of temperature and urban tree cover.')
    parent.setCreators([{creatorType:'author',firstName:'Sam',lastName:'Fixture'+(i+1)}])
    parent.addTag('screening')
    await parent.saveTx({skipSelect:true})
    const file = sample.file ? await Zotero.Attachments.importFromFile({file:sample.file,parentItemID:parent.id,contentType:'application/pdf'}) : undefined
    const row={sample,parent,file,ref:{libraryID:parent.libraryID,key:parent.key}}
    sources.set(parent.key,row)
    papers.push(row)
  }
  for (let n=0;n<980;n+=100) {
    await Zotero.DB.executeTransaction(async()=>{
      for (let i=n;i<Math.min(n+100,980);i++) {
        const item = new Zotero.Item('journalArticle')
        item.libraryID=ref.libraryID
        item.setField('title','Synthetic precipitation control '+i)
        await item.save({skipSelect:true,skipNotifier:true})
      }
    })
  }
  const searchStart=Date.now()
  const reviewed=await call('search_library',{title:'Synthetic canopy',tags:['screening'],limit:20})
  report.mcpReviewSearchMs=Date.now()-searchStart
  assert(reviewed.items.length===20 && reviewed.items.every(row=>sources.has(row.ref.key)), 'MCP review screening')
  const matrix=await call('compare_papers',{refs:reviewed.items.map(row=>row.ref)})
  const gaps=matrix.papers.filter(p=>p.error)
  assert(gaps.length===1 && gaps[0].ref.key===papers[19].ref.key && gaps[0].error==='PDF_UNAVAILABLE','MCP review missing-file coverage '+JSON.stringify(gaps))
  assert(matrix.possibleDisagreements.length>0,'MCP review counterexample missing')
  report.screenedStudies=[]
  for (const paper of matrix.papers) {
    const sample=sources.get(paper.ref.key).sample
    if (paper.error) {
      report.screenedStudies.push({doi:sample.doi,error:paper.error})
      continue
    }
    const claim=paper.passages.find(p=>p.text===sample.outcome)
    assert(claim,'MCP review outcome missing '+paper.title)
    const checked=await call('verify_evidence',{evidenceId:claim.evidenceId})
    assert(checked.page===1 && checked.text===sample.outcome && checked.ref.key===paper.ref.key,'MCP review citation failed')
    report.screenedStudies.push({doi:sample.doi,quote:checked.text,page:checked.page,version:checked.version})
  }
  report.checks.push('mcp-review-1000-screen-20-verify-19-missing-1')

  const main=Zotero.getMainWindow()
  if (main.Zotero_Tabs.selectLibraryTab) main.Zotero_Tabs.selectLibraryTab()
  else main.Zotero_Tabs.select('zotero-pane')
  await main.ZoteroPane.selectItems(papers.slice(0,5).map(row=>row.parent.id))
  const captured=await call('get_context')
  assert(captured.refs.length===5 && papers.slice(0,5).every(row=>captured.refs.some(target=>target.key===row.ref.key)),'MCP selection capture')
  const loaded=await call('get_items',{contextId:captured.contextId})
  assert(loaded.items.every(row=>row.attachments?.some(file=>file.attachmentKey===sources.get(row.ref.key).file.key)), 'MCP PDF versions '+JSON.stringify(loaded.items.map(row=>row.error)))
  await main.ZoteroPane.selectItems([papers[5].parent.id])
  const other=await Zotero.Reader.open(papers[5].file.id,undefined,{openInWindow:true,allowDuplicate:true})
  let comparison
  try {
    await other._initPromise
    const view=other._internalReader._primaryView
    await view.initializedPromise
    const viewer=view._iframeWindow.PDFViewerApplication.pdfViewer
    const before=viewer.currentPageNumber
    comparison=await call('compare_papers',{contextId:captured.contextId})
    assert(viewer.currentPageNumber===before,'MCP moved the active Reader')
    assert(comparison.papers.length===5 && comparison.papers.every(row=>captured.refs.some(r=>r.key===row.ref.key)), 'MCP window switch changed pinned set')
  } finally { other._window.close() }
  const changes=[]
  report.verifiedStudies=[]
  let verified=0
  for (const paper of comparison.papers) {
    const {sample}=sources.get(paper.ref.key)
    const summary=[]
    const verifiedLines=[]
    for (const text of [sample.method,sample.sample,sample.control,sample.outcome]) {
      const row=paper.passages?.find(p=>p.text===text)
      assert(row,'MCP missing key statement '+paper.title+' '+text)
      const original=await call('verify_evidence',{evidenceId:row.evidenceId})
      assert(original.text===text && original.page===1 && original.ref.key===paper.ref.key && original.version===paper.version,
        'MCP inconsistent primary evidence')
      verified++
      verifiedLines.push({text:original.text,page:original.page,pageLabel:original.pageLabel,position:original.position})
      summary.push(original.text+' PDF p. '+original.page+'.')
      if (text===sample.sample) changes.push({kind:'create_annotation',evidenceId:row.evidenceId,comment:'Synthetic sample denominator'})
    }
    changes.push({kind:'create_note',parent:paper.ref,text:summary.join('\n')})
    report.verifiedStudies.push({doi:sample.doi,version:paper.version,verifiedLines})
  }
  const labelled=comparison.papers.find(row=>row.ref.key===papers[1].ref.key)
  assert(labelled.passages.some(row=>row.page===1 && row.pageLabel==='42' && row.labelSource==='pdf'),'MCP page label offset')
  assert(comparison.papers.find(row=>row.ref.key===papers[2].ref.key).coverage.textUnavailablePages.includes(2),'MCP scan coverage')
  assert(comparison.papers.find(row=>row.ref.key===papers[4].ref.key).passages.some(row=>row.page===81 && row.numberTokens.includes('7391')),'MCP long tail')
  const scan=await call('render_pdf_page',{ref:papers[2].ref,page:2})
  assert(scan.sourceType==='pdf-image' && !scan.textAvailable && scan.page===2,'MCP scan rendering')
  const duplicate=await call('search_source',{ref:papers[3].ref,query:'Repeated observation.'})
  const positions=await Promise.all(duplicate.hits.map(hit=>call('verify_evidence',{evidenceId:hit.evidenceId})))
  assert(positions.length===2 && positions[0].rects[0][1]!==positions[1].rects[0][1],'MCP ambiguous repeated paragraph')
  const table=await call('get_paper_figures',{ref:papers[0].ref})
  assert(table.hits.some(hit=>hit.page===2 && hit.kind==='table'),'MCP table location')
  const text=await call('read_source',{ref:papers[0].ref,page:2})
  const number=text.pages[0].paragraphs.find(row=>row.text==='Treatment group 33.6')
  assert(number && (await call('verify_evidence',{evidenceId:number.evidenceId})).page===2,'MCP table number')
  report.mcpVerifiedPassages=verified
  report.checks.push('mcp-five-papers-20-statements-5-samples','mcp-columns-offset-scan-repeat-tail-table-multiwindow')

  const args={refs:captured.refs,format:'bibtex'}
  const bib=await call('export_bibliography',args)
  assert(bib.text && papers.slice(0,5).every(row=>bib.text.includes(row.sample.doi)), 'MCP bibliography incomplete')
  const replay=await call('export_bibliography',args)
  const keys=value=>Array.from(value.matchAll(/@\w+\s*\{\s*([^,]+),/gu),m=>m[1])
  const citationKeys=keys(bib.text)
  assert(new Set(citationKeys).size===5 && keys(replay.text).join()===citationKeys.join(),'MCP bibliography key stability')
  report.checks.push('mcp-five-bibtex-stable-keys')
  // The authorized project client, never an MCP tool, owns filesystem changes.
  const project=PathUtils.join(config.profileDir,'synthetic-tex')
  await IOUtils.makeDirectory(project)
  const texFile=PathUtils.join(project,'main.tex')
  const bibFile=PathUtils.join(project,'research.bib')
  const first=await call('export_bibliography',{refs:[captured.refs[0]],format:'bibtex'})
  await IOUtils.writeUTF8(bibFile,first.text+'\n')
  const existing=await IOUtils.readUTF8(bibFile)
  const extra=await call('export_bibliography',{...args,existingKeys:keys(existing)})
  assert(extra.citations.length===4 && extra.failures[0]?.error==='PROJECT_KEY_EXISTS','MCP existing key protection')
  await IOUtils.writeUTF8(bibFile,existing+extra.text+'\n')
  await IOUtils.writeUTF8(texFile,[
    '\\documentclass{article}','\\begin{document}',
    'Synthetic comparison \\cite{'+citationKeys.join(',')+'}.',
    '\\bibliographystyle{plain}','\\bibliography{research}','\\end{document}',
  ].join('\n'))
  const merged=await IOUtils.readUTF8(bibFile)
  const targetKeys=keys(merged)
  const cited=(await IOUtils.readUTF8(texFile)).match(/\\cite\{([^}]+)\}/u)?.[1].split(',')
  assert(merged.startsWith(existing) && cited?.length===5 && cited.every(k=>targetKeys.filter(value=>k===value).length===1),
    'MCP unresolved or duplicated manuscript citations')
  const repeatDelta=await call('export_bibliography',{...args,existingKeys:targetKeys})
  assert(!repeatDelta.text && !repeatDelta.citations.length,'MCP nonempty repeated manuscript delta')
  report.mcpCitationManager=bib.manager
  report.checks.push('mcp-latex-project-preserve-keys-append-and-replay')

  const preprint=new Zotero.Item('preprint')
  preprint.libraryID=ref.libraryID
  preprint.setField('title',papers[0].sample.title)
  preprint.setField('DOI','10.5555/canopy.preprint')
  preprint.setField('date','2024')
  await preprint.saveTx({skipSelect:true})
  const parsed=await call('extract_references',{ref:papers[0].ref})
  const citation=parsed.references.find(r=>r.fields.doi===papers[1].sample.doi)
  assert(citation?.evidenceIds.length>0 && (await call('verify_evidence',{evidenceId:citation.evidenceIds[0]})).page===2,
    'MCP reference location')
  const {matches}=await call('match_references',{references:[
    {raw:citation.raw},
    {title:papers[2].sample.title,doi:'10.5555/unknown'},
    {title:papers[0].sample.title},
    {title:'Missing study',doi:'10.5555/missing'},
    {title:papers[2].sample.title,doi:papers[3].sample.doi},
  ]})
  assert(matches[0].status==='matched' && matches[0].candidates[0].ref.key===papers[1].ref.key &&
    matches[1].status==='version-conflict' && matches[1].candidates[0].differences.includes('doi') &&
    matches[2].status==='ambiguous' && matches[2].candidates.some(row=>row.itemType==='preprint') &&
    matches[2].candidates.some(row=>row.itemType==='journalArticle') && matches[3].status==='missing' &&
    matches[4].status==='ambiguous','MCP collision audit '+JSON.stringify(matches.map(r=>r.status)))
  const graph=await call('get_citation_graph',{refs:[papers[0].ref]})
  assert(graph.edges.some(edge=>edge.from.key===papers[0].ref.key && edge.to?.key===papers[1].ref.key),'MCP reference graph')
  report.checks.push('mcp-reference-audit-wrong-doi-preprint-ambiguous-and-citation-graph')
  const batch={idempotencyKey:'mcp-guided-comparison',changes}
  const result=await call('apply_changes',batch)
  assert(result.results.every(row=>row.status==='applied'),'MCP notes/highlights '+JSON.stringify(result.results))
  const repeated=await call('apply_changes',batch)
  assert(result.batchID===repeated.batchID && result.results.every((row,i)=>row.ref.key===repeated.results[i].ref.key),'MCP duplicate note/highlight')
  const {notes}=await call('get_notes',{refs:captured.refs})
  const {annotations}=await call('get_annotations',{refs:captured.refs,page:1})
  assert(notes.length===5 && notes.every(row=>row.text.includes(sources.get(row.parent.key).sample.sample)),'MCP note association')
  assert(annotations.length===5 && annotations.every(row=>papers.some(p=>p.file?.key===row.parent.key && p.sample.sample===row.quotedText)),'MCP highlight association')
  const manual=await Zotero.Items.getByLibraryAndKeyAsync(notes[0].ref.libraryID,notes[0].ref.key)
  manual.setNote('<p>Independent manual correction</p>')
  await manual.saveTx({skipSelect:true})
  const undo=await call('undo_changes',{idempotencyKey:'mcp-guided-undo',batchID:result.batchID})
  assert(undo.batches[0].results.filter(row=>row.status==='undone').length===9 && !manual.deleted,
    'MCP conditional comparison rollback '+JSON.stringify(undo.batches))
  assert((await call('get_annotations',{refs:captured.refs})).annotations.length===0 && (await call('get_notes',{refs:captured.refs})).notes.length===1,
    'MCP rollback native verification')
  report.checks.push('mcp-five-notes-five-highlights-retry-undo-protect-manual')
}
