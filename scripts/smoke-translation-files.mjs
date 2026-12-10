/** 隔离宿主的历史文件专项：合成 PDF 作为已有产物，不调用翻译服务。 */
export async function verifyTranslationFiles({ Zotero, reader, assert, waitFor, screenshot, report, findManager }) {
  const io = globalThis.IOUtils, paths = globalThis.PathUtils, main = Zotero.getMainWindow()
  const item = Zotero.Items.get(reader.itemID), original = await item.getFilePathAsync(), bytes = await io.read(original)
  const fingerprint = [...new Uint8Array(await main.crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
  const id = 'a'.repeat(64), second = 'b'.repeat(64), incomplete = 'c'.repeat(64), partial = 'd'.repeat(64)
  for (const taskID of [id, second, incomplete, partial]) {
    const directory = paths.join(paths.profileDir, 'jadense-pdf-translation', 'tasks', taskID)
    await io.makeDirectory(directory, { ignoreExisting: true })
    await io.writeUTF8(paths.join(directory, 'task.json'), JSON.stringify({ id: taskID, version: 1, engine: 'historical-engine', source: { itemID: item.id, libraryID: item.libraryID, itemKey: item.key, title: 'Synthetic PDF' }, fingerprint, configuration: 'previous-configuration', languages: { sourceLanguage: 'en', targetLanguage: taskID === second ? 'ja' : 'zh-CN' }, status: taskID === incomplete ? 'running' : taskID === partial ? 'partial' : 'complete', stage: 'complete', percent: 100, pages: reader._internalReader._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.pagesCount, skipped: [], future: true }))
    if (taskID === partial) {
      const revision = 'e'.repeat(32)
      for (const kind of ['mono', 'dual']) await io.copy(original, paths.join(directory, `${revision}-${kind}.pdf`))
      await io.writeUTF8(paths.join(directory, 'artifact.json'), JSON.stringify({ revision, fingerprint, configuration: 'previous-configuration', pages: reader._internalReader._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.pagesCount, skipped: [], coverage: { total: 3, translated: 2, failed: 1, preserved: 4, failedPages: [0] } }))
    }
    if (taskID !== incomplete && taskID !== partial) for (const kind of ['mono', 'dual']) await io.copy(original, paths.join(directory, `${kind}.pdf`))
  }
  const doc = reader._iframeWindow.document
  doc.querySelector('.jadense-reader-brand').click()
  const manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'history Manager')
  const md = manager.document
  await waitFor(() => md.getElementById('jadense-manager-nav-analysis'), 'history navigation')
  md.getElementById('jadense-quick-start-close')?.click()
  const skip = md.querySelector('[data-onboarding-action="skip"]')
  if (skip) {
    skip.click()
    const confirm = await waitFor(() => md.querySelector('[data-onboarding-action="confirm-skip"]'), 'skip onboarding confirmation')
    confirm.click()
    md.querySelector('[data-onboarding-action="close-community"]')?.click()
    await waitFor(() => !md.querySelector('dialog.jdx-onboarding-dialog[open]'), 'onboarding to close')
  }
  md.getElementById('jadense-manager-nav-analysis').click()
  const paper = await waitFor(() => md.querySelector('#jadense-analysis-history .jdx-analysis-title'), 'PDF-only paper')
  paper.click()
  const tab = await waitFor(() => md.getElementById('jdx-literature-tab-files'), 'translated files tab'); tab.click()
  assert(Boolean(tab.textContent.trim()), 'Bilingual PDF category label missing')
  await waitFor(() => md.querySelectorAll('[data-pdf-task-id]').length === 4, 'all historical versions')
  const row = taskID => md.querySelector(`[data-pdf-task-id="${taskID}"]`)
  const control = (taskID, action) => row(taskID)?.querySelector('[data-pdf-file-action="' + action + '"]')
  assert(!control(incomplete, 'original').disabled, 'Original PDF unavailable for unfinished translation')
  assert(control(incomplete, 'open').disabled, 'Missing outputs can be opened')
  assert([...row(partial).querySelectorAll('button')].every(button => !button.disabled), 'Partial outputs or retry unavailable')
  const jobs = Zotero.__jadensePDFTranslationJobs, originalStart = jobs.start, originalExport = jobs.export
  let starts = 0; const exports = []
  jobs.start = async () => { starts++; throw new Error('History must not start translation') }
  jobs.export = async (taskID, kind) => { exports.push({ taskID, kind }) }
  try {
    const restored = await jobs.openOrStart(item.id)
    assert(restored.id === id || restored.id === second || restored.id === partial, 'Default entry did not reuse history')
    assert(starts === 0, 'Default entry generated translation despite saved output')
    control(id, 'export-mono').click(); await waitFor(() => exports.length === 1 && !control(id, 'export-dual').disabled, 'mono export action')
    control(id, 'export-dual').click(); await waitFor(() => exports.length === 2 && !control(id, 'open').disabled, 'dual export action')
    assert(exports[0].taskID === id && exports[0].kind === 'mono' && exports[1].kind === 'dual', 'Export selected wrong artifact')
    control(id, 'open').click()
    await waitFor(() => doc.querySelector('.jdx-pdf-translation iframe')?.contentDocument?.querySelector('.textLayer span'), 'open saved bilingual PDF')
    assert(starts === 0, 'History generated a new translation')
    const panel = doc.querySelector('.jdx-pdf-translation')
    assert(panel.dataset.pdfTaskId === id, 'Reader opened the wrong version')
    assert(control(id, 'delete').disabled && !jobs.canDelete(id), 'An open translation version can be deleted')
    control(id, 'original').click()
    await waitFor(() => !doc.querySelector('.jdx-pdf-translation'), 'return to original PDF')
    control(second, 'open').click()
    await waitFor(() => doc.querySelector('.jdx-pdf-translation')?.dataset.pdfTaskId === second && doc.querySelector('.jdx-pdf-translation iframe')?.contentDocument?.querySelector('.textLayer span'), 'switch saved version')
    assert(starts === 0, 'Version switch generated a translation')
    control(partial, 'open').click()
    await waitFor(() => doc.querySelector('.jdx-pdf-translation')?.dataset.pdfTaskId === partial && doc.querySelector('.jdx-pdf-translation iframe')?.contentDocument?.querySelector('.textLayer span'), 'open partial history without generation')
    assert(starts === 0, 'Opening partial history generated requests')
    md.getElementById('jadense-quick-start-close')?.click()
    await screenshot('translation-files-history', manager)
    manager.resizeTo(760, 720)
    await new Promise(resolve => main.setTimeout(resolve, 300))
    await screenshot('translation-files-history-narrow', manager)
    await screenshot('translation-files-reader', reader._iframeWindow)
    await jobs.delete(incomplete)
    assert(!jobs.get(incomplete) && !await io.exists(paths.join(paths.profileDir, 'jadense-pdf-translation', 'tasks', incomplete)), 'Deleting a historical task retained its local directory')
    await waitFor(() => !row(incomplete), 'deleted version to leave history')
    report.checks.push('native-delete-translation-version', 'native-protect-open-translation-version', 'pdf-only-paper-history', 'historical-versions-incomplete-and-readable-partial-state', 'mono-dual-export-action-routing', 'saved-version-reader-without-generation')
  } finally { jobs.start = originalStart; jobs.export = originalExport }
}
