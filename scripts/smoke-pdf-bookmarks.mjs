/* global ChromeUtils, IOUtils, PathUtils, Services */
/** Exercises the grouped Reader action and PDF writes using only the synthetic smoke file. */
export async function verifyPDFBookmarks({ Zotero, config, assert, stage, waitFor, report }) {
  await stage('pdf-bookmarks-reader-entry')
  const source = await Zotero.Attachments.importFromFile({ file: config.pdfPath, title: 'Synthetic PDF bookmarks', contentType: 'application/pdf' })
  const sourcePath = await source.getFilePathAsync()
  const copyPath = PathUtils.join(config.screenshotDir, 'pdf-bookmarks-copy.pdf')
  const digest = path => IOUtils.computeHexDigest(path, 'sha256')
  const before = await digest(sourcePath)
  const reader = await Zotero.Reader.open(source.id)
  const button = (win, key) => win.document.getElementById('pdf-bookmarks-' + key)
  const windows = () => Array.from(Services.wm.getEnumerator(null))
  const context = win => win.JadensePDFBookmarks ?? win.arguments?.[0]
  let editor, copyReader
  try {
    const entry = await waitFor(() => reader._iframeWindow?.document.querySelector('[data-jadense-pdf-bookmarks]'), 'Reader PDF bookmarks action')
    assert(entry.closest('[data-jadense-reader-tools="renderToolbar"]'), 'Bookmarks action was not grouped with the Reader tools')
    entry.click()
    editor = await waitFor(() => windows().find(win => !win.closed && String(win.location?.href).startsWith('chrome://jadense-in-zotero/content/pdf-bookmarks.xhtml') &&
      context(win) && button(win, 'workspace')), 'native PDF bookmarks editor')
    await waitFor(() => !button(editor, 'workspace').hidden || button(editor, 'status').dataset.kind === 'error', 'editor PDF data')
    assert(!button(editor, 'workspace').hidden, 'PDF bookmark loader failed: ' + button(editor, 'status').textContent)

    const heading = 'Synthetic bookmark title for write-back'
    button(editor, 'add').click()
    button(editor, 'heading').value = heading
    button(editor, 'heading').dispatchEvent(new editor.Event('input', { bubbles: true }))
    assert(!button(editor, 'copy').disabled && await digest(sourcePath) === before, 'Preview cannot save or changed the source PDF')
    if (config.screenshots) {
      try {
        const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
        const canvas = await capture.canvas(editor, editor.browsingContext, 0, 0, editor.innerWidth, editor.innerHeight)
        const file = PathUtils.join(config.screenshotDir, 'item-management-pdf-bookmarks.png')
        await IOUtils.write(file, Uint8Array.from(editor.atob(capture.toBase64(canvas, 'image/png')), character => character.charCodeAt(0)))
        ;(report.screenshots ??= []).push(file)
      } catch (error) {
        ;(report.screenshotWarnings ??= []).push('PDF bookmarks: ' + String(error))
      }
    }

    await stage('pdf-bookmarks-save-copy')
    const { files } = context(editor)
    const originalPicker = files.saveCopy
    let saved = false
    // Exercise the same file publication route, choosing an isolated path in place of manual OS picker input.
    files.saveCopy = async (_win, rows) => { await files.saveCopyTo(copyPath, rows); saved = true; return true }
    try {
      button(editor, 'copy').click()
      await waitFor(() => saved || button(editor, 'status').dataset.kind === 'error', 'PDF copy with bookmarks')
      assert(saved, 'PDF copy failed: ' + button(editor, 'status').textContent)
    } finally { files.saveCopy = originalPicker }
    assert(await digest(sourcePath) === before && await digest(copyPath) !== before, 'Save copy did not preserve the original or did not produce an edited PDF')
    const imported = await Zotero.Attachments.importFromFile({ file: copyPath, title: 'Synthetic exported bookmarks', contentType: 'application/pdf' })
    copyReader = await Zotero.Reader.open(imported.id)
    await copyReader._initPromise
    copyReader._internalReader?.toggleSidebar(true)
    copyReader._internalReader?.setSidebarView('outline')
    const findTitle = nodes => Array.isArray(nodes) && nodes.some(node => node.title === heading || findTitle(node.items))
    await waitFor(() => findTitle(copyReader._internalReader?._state?.outline), 'native Reader outline from saved copy')
    copyReader.close()
    copyReader = undefined

    await stage('pdf-bookmarks-write-back')
    const apply = async () => {
      button(editor, 'write').click()
      assert(!button(editor, 'confirm').hidden, 'Source write did not ask for confirmation')
      button(editor, 'confirm-action').click()
    }
    await apply()
    await waitFor(() => button(editor, 'status').dataset.kind === 'error', 'source write blocked while Reader is open')
    assert(await digest(sourcePath) === before, 'PDF was overwritten while its Reader was open')
    reader.close()
    await waitFor(() => !Zotero.Reader._readers.some(entry => entry.itemID === source.id && !entry._isTabClosed && !entry._iframeWindow?.closed), 'source PDF Reader closed')
    assert(!editor.closed, 'Closing the Reader closed the standalone PDF editor')
    await apply()
    await waitFor(() => !button(editor, 'restore').hidden && !button(editor, 'restore').disabled ||
      button(editor, 'status').dataset.kind === 'error', 'written PDF backup receipt')
    assert(!button(editor, 'restore').hidden, 'Confirmed PDF replacement failed: ' + button(editor, 'status').textContent)
    assert(await digest(sourcePath) !== before, 'Confirmed replacement did not change the PDF')
    const readBack = await files.load()
    const rowsContain = rows => rows.some(row => row.title === heading || rowsContain(row.children))
    assert(rowsContain(readBack.rows) && readBack.canRestore, 'Written source PDF did not contain the edited outline or a backup receipt')

    await stage('pdf-bookmarks-restore')
    button(editor, 'restore').click()
    button(editor, 'confirm-action').click()
    await waitFor(async () => await digest(sourcePath) === before, 'byte-for-byte restored PDF')
    report.checks.push('reader-bookmarks-entry', 'pdf-copy-new-native-outline', 'pdf-writeback-blocks-open-reader',
      'pdf-writeback-after-reader-close', 'pdf-backup-restores-original-bytes')
  } finally {
    try { copyReader?.close() } catch { /* Native view may already be closed. */ }
    try { if (!reader._isTabClosed && !reader._iframeWindow?.closed) reader.close() } catch { /* The source Reader was already closed. */ }
    if (editor && !editor.closed) editor.close()
  }
}
