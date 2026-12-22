/* global ChromeUtils */
/** Uses the synthetic paper and installed Zotero styles in the isolated harness. */
export async function verifyMcpCitations({Zotero,call,ref,config,assert,report,waitFor}) {
  const managerID = 'better-bibtex@iris-advies.com'
  const {AddonManager} = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
  const bbt = await AddonManager.getAddonByID(managerID)
  assert(Boolean(bbt?.isActive)===Boolean(config.itemManagementCompanions?.includes(managerID)),'BBT activation mismatch')
  const item = await Zotero.Items.getByLibraryAndKeyAsync(ref.libraryID,ref.key)
  const input = {refs:[ref,ref]}
  if (bbt?.isActive) {
    await waitFor(()=>Zotero.BetterBibTeX?.ready,'Better BibTeX startup')
    await waitFor(()=>Zotero.BetterBibTeX?.KeyManager?.get(item.id)?.citationKey,'Better BibTeX key')
  }
  const nativeKey = item.getField('citationKey')
  const keys = await call('get_citations',input)
  assert(!keys.failures.length && keys.citations.length===1,'native citation key '+JSON.stringify(keys.failures))
  const key = keys.citations[0].key
  if (bbt?.isActive) {
    assert(keys.manager==='better-bibtex' && key===Zotero.BetterBibTeX.KeyManager.get(item.id).citationKey,'BBT ownership error')
    const attempt = await call('update_metadata',{idempotencyKey:'bbt-ownership',rows:[{ref,before:{citationKey:nativeKey},after:{citationKey:'unsafeReplacement'}}]})
    assert(attempt.results[0].reason==='CITATION_KEY_OWNER','BBT-managed key changed')
    report.mcpBBTVersion=bbt.version
    report.checks.push('mcp-real-bbt-ownership')
  } else {
    assert(key===(nativeKey || 'zotero'+ref.libraryID+'_'+ref.key),'unstable fallback')
    report.checks.push('mcp-standalone-native-keys')
  }
  const sourceDOI = item.getField('DOI')
  const entries = {}
  for (const format of ['bibtex','biblatex','ris','csl-json']) {
    const response = await call('export_bibliography',{...input,format})
    assert(response.citations.length===1 && response.citations[0].key===key && response.text.includes(sourceDOI),
      'MCP export '+format+' '+JSON.stringify(response.failures))
    entries[format] = response.text
  }
  const csl = JSON.parse(entries['csl-json'])
  assert(csl.length===1 && csl[0].id===key && csl[0].DOI===sourceDOI && csl[0].author?.length===1 && !('note' in csl[0]),'CSL JSON metadata')
  assert(entries.ris.includes('ID  - '+key) && entries.ris.includes('DO  - '+sourceDOI),'RIS key or identifier')
  for (const format of ['bibtex','biblatex']) {
    const record = /@article\s*\{\s*([^,]+),/u.exec(entries[format])
    assert(record?.[1]===key && entries[format].includes('author = '),'BibTeX structure')
    const delta = await call('export_bibliography',{...input,format,existingKeys:[key]})
    assert(delta.citations.length===0 && !delta.text && delta.failures[0]?.error==='PROJECT_KEY_EXISTS','project duplicate')
  }
  const formal = await call('format_citations',{...input,style:'apa'})
  const inline = await call('format_citations',{...input,style:'apa',inline:true})
  assert(formal.text.includes(sourceDOI) && inline.text.includes('2025'),'native CSL result does not identify source')
  assert(nativeKey===item.getField('citationKey'),'export mutated citation key')
  report.checks.push('mcp-export-four-formats','mcp-native-apa-inline-and-bibliography','mcp-existing-project-key')
  const roundtrip = await call('import_references',{idempotencyKey:'round-trip',rows:[{bibtex:entries.bibtex}]})
  assert(roundtrip.results[0]?.status==='reused' && roundtrip.results[0].ref.key===ref.key,
    'BibTeX source was not matched '+JSON.stringify(roundtrip.results))
  report.checks.push('mcp-bibtex-roundtrip')
}
