/* global IOUtils, PathUtils */
/** Exercise the installed native exporter and host notifications in an isolated profile. */
export async function verifyItemManagementExports({ Zotero, assert, waitFor, report }) {
  const service = Zotero.__jadenseItemExports
  assert(service?.canSchedule, 'The item export service is unavailable')
  const boundaryPref = 'extensions.jadenseInZotero.syntheticStorageBoundary'
  try {
    Zotero.Prefs.set(boundaryPref, 'x'.repeat(1_048_576), true)
    assert(Zotero.Prefs.get(boundaryPref, true).length === 1_048_576, 'The exact 1 MiB preference boundary was not preserved')
    let rejected = false
    try { Zotero.Prefs.set(boundaryPref, 'x'.repeat(1_048_577), true) } catch { rejected = true }
    assert(rejected && Zotero.Prefs.get(boundaryPref, true).length === 1_048_576, 'An oversized preference was not rejected with the old value intact')
    report.checks.push('native-gecko-pref-byte-boundary')
  } finally { Zotero.Prefs.clear(boundaryPref, true) }
  const main = Zotero.getMainWindow()
  const translator = (await service.listTranslators()).find(format => format.label === 'BibTeX')
  assert(translator?.id, 'Zotero did not provide its installed BibTeX translator')
  const article = new Zotero.Item('journalArticle')
  article.libraryID = Zotero.Libraries.userLibraryID
  article.setField('title', 'Jadense Export Fixture')
  article.setField('DOI', '10.99999/jadense-export-fixture')
  await article.saveTx()
  const scope = { kind: 'items', refs: [{ libraryID: article.libraryID, itemKey: article.key, itemID: article.id }] }
  const directory = PathUtils.join(PathUtils.profileDir, 'synthetic-exports')
  await IOUtils.makeDirectory(directory, { ignoreExisting: true })
  const manual = PathUtils.join(directory, 'manual.bib')
  const recurring = PathUtils.join(directory, 'recurring.bib')
  const translatorSource = PathUtils.join(directory, 'translator.cjs.js')
  const translatorCopy = PathUtils.join(directory, 'translator-copy.js')
  const translated = PathUtils.join(directory, 'reviewed-translator-output.txt')
  const styleSource = PathUtils.join(directory, 'fixture.csl')
  const styleCopy = PathUtils.join(directory, 'style-copy.csl')
  const styleID = 'https://www.zotero.org/styles/jadense-isolated-export-fixture'
  const hasTitle = (text, title) => text.replace(/[{}]/g, '').includes(title)
  let target = manual
  // Inject only the user's file selection; Zotero's frozen FilePicker prototype remains untouched.
  const window = {
    get closed() { return main.closed },
    DOMParser: main.DOMParser,
    ChromeUtils: { importESModule: () => ({ FilePicker: class {
      modeOpen = 0; modeSave = 1; returnOK = 0; returnCancel = 1; returnReplace = 2
      init() {}
      appendFilter() {}
      get file() { return target }
      async show() { return this.returnOK }
    } }) },
  }
  let job
  let styleAdded = false
  try {
    let limitCode
    try { await service.register(window, { kind: 'items', refs: Array(50_001).fill(scope.refs[0]) }, translator.id) }
    catch (error) { limitCode = error.code }
    assert(limitCode === 'limit', 'An oversized export scope was not rejected before file selection')
    report.checks.push('native-export-scope-preflight-limit')
    assert(await service.exportOnce(window, scope, translator.id), 'The native manual export was cancelled')
    const result = await IOUtils.readUTF8(manual)
    assert(result.includes('@article{') && hasTitle(result, 'Jadense Export Fixture'), 'The manual export did not use the selected native translator')
    target = recurring
    job = await service.register(window, scope, translator.id)
    assert(job?.enabled && hasTitle(await IOUtils.readUTF8(recurring), 'Jadense Export Fixture'), 'The recurring output was not enabled')
    const localRecords = Zotero.__jadenseLocalRecords
    assert(localRecords?.status === 'ready' && localRecords.entries('item-exports').some(([id, record]) => id === job.id && record.outputPath === recurring), 'The recurring export was not committed to the profile database')
    assert(!Zotero.Prefs.get('extensions.jadenseInZotero.itemExportJobs', true), 'The recurring exporter still writes its collection to a preference')
    article.setField('title', 'Jadense Export Updated Fixture')
    await article.saveTx()
    await waitFor(async () => hasTitle(await IOUtils.readUTF8(recurring), 'Jadense Export Updated Fixture'), 'native item notification to update the export')
    await IOUtils.writeUTF8(recurring, 'Synthetic external file edit')
    article.setField('title', 'Jadense Export Third Fixture')
    await article.saveTx()
    await waitFor(() => service.jobs().find(row => row.id === job.id)?.error === 'output-changed', 'recurring export to pause after an external change')
    assert(await IOUtils.readUTF8(recurring) === 'Synthetic external file edit', 'The export overwrote an external file edit')
    report.checks.push('native-selected-translator-export', 'native-event-driven-export', 'export-preserves-external-file-edit', 'native-export-sqlite-persistence')

    const translatorDefinition = {
      translatorID: '5ce00276-cfd2-4278-8ff7-a05697a8d444', translatorType: 2,
      label: 'Jadense Isolated Export Fixture', creator: 'Synthetic', target: 'txt',
      minVersion: '8.0', maxVersion: '', priority: 100, inRepository: false, browserSupport: 'g',
      lastUpdated: '2026-12-05 12:00:00',
    }
    const translatorCode = 'function doExport() { var item; while ((item = Zotero.nextItem())) Zotero.write("Synthetic output " + item.title + "\\n"); }'
    await IOUtils.writeUTF8(translatorSource, JSON.stringify(translatorDefinition, null, '\t') + '\n\n' + translatorCode)
    target = translatorSource
    const converter = await service.reviewConverter(window)
    assert(converter?.id === translatorDefinition.translatorID, 'Local translator review is unavailable')
    const installedConverter = await service.installConverter(window, converter)
    assert(installedConverter.id === translatorDefinition.translatorID, 'The local translator was not installed in Zotero')
    target = translated
    assert(await service.exportOnce(window, scope, installedConverter.id), 'Export through the installed translator was cancelled')
    assert((await IOUtils.readUTF8(translated)).includes('Synthetic output Jadense Export Third Fixture'), 'The installed local translator did not run')
    target = translatorCopy
    assert(await service.exportConverter(window, installedConverter.id), 'Local translator source export was cancelled')
    assert((await IOUtils.readUTF8(translatorCopy)).includes(translatorCode), 'Local translator copy did not preserve its source')
    report.checks.push('native-reviewed-local-translator-install-export')

    const xml = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text">
  <info>
    <title>Jadense Isolated CSL Fixture</title>
    <id>${styleID}</id>
    <link href="${styleID}" rel="self"/>
    <updated>2026-12-05T12:00:00+00:00</updated>
  </info>
  <citation><layout><text variable="title"/></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`
    await IOUtils.writeUTF8(styleSource, xml)
    target = styleSource
    const review = await service.styles.review(window)
    assert(review?.id === styleID && !review.installed && !review.requiresParent, 'Local CSL preview is unavailable')
    const style = await service.styles.install(window, review)
    styleAdded = style.id === styleID
    assert(styleAdded && Zotero.Styles.get(styleID)?.title === 'Jadense Isolated CSL Fixture', 'Native Zotero did not load the installed CSL')
    target = styleCopy
    assert(await service.styles.exportStyle(window, styleID), 'CSL export was cancelled')
    assert(await IOUtils.readUTF8(styleCopy) === xml, 'CSL export changed the installed source')
    await service.styles.remove(window, styleID)
    styleAdded = false
    assert(!Zotero.Styles.get(styleID), 'Native Zotero did not remove the selected style')
    report.checks.push('native-csl-install-export-remove')
  } finally {
    if (job) await service.removeJob(job.id)
    if (styleAdded) await service.styles.remove(window, styleID)
  }
}
