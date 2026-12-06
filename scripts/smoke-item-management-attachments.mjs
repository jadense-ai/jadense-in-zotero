/* global ChromeUtils, IOUtils, PathUtils, Services */
/** Native smoke with an isolated folder, original PDF, Zotero copies and item-management windows. */
export async function verifyItemManagementAttachments({ Zotero, config, assert, stage, waitFor, report }) {
  await stage('item-management-attachments-fixtures')
  const main = Zotero.getMainWindow()
  const libraryID = Zotero.Libraries.userLibraryID
  const folder = PathUtils.join(config.profileDir, 'synthetic-PDF-matching')
  const title = 'Synthetic title for attachment matching'
  const file = PathUtils.join(folder, `${title}.pdf`)
  await IOUtils.makeDirectory(folder, { ignoreExisting: true })
  const text = 'BT /F1 24 Tf 72 720 Td (Distinct standalone research heading) Tj /F1 11 Tf 0 -34 Td (Synthetic text for attachment tests.) Tj 0 -21 Td (This file remains in the selected folder.) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}endstream`,
  ]
  let bytes = '%PDF-1.4\n'
  const xref = objects.map((item, index) => {
    const offset = bytes.length
    bytes += `${index + 1} 0 obj\n${item}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  await IOUtils.writeUTF8(file, bytes + `xref\n0 6\n0000000000 65535 f \n${xref.join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${bytes.length}\n%%EOF\n`)
  const originalHash = await Zotero.Utilities.Internal.md5Async(file)
  const parent = new Zotero.Item('journalArticle')
  parent.libraryID = libraryID
  parent.setField('title', title)
  await parent.saveTx()
  const attachment = await Zotero.Attachments.importFromFile({ file, libraryID, title, moveFile: false })
  const collection = new Zotero.Collection()
  collection.libraryID = libraryID
  collection.name = 'Synthetic standalone PDF collection'
  await collection.saveTx()
  attachment.addToCollection(collection.id)
  await attachment.saveTx()
  const attachmentPath = await attachment.getFilePathAsync()
  const ref = item => ({ libraryID: item.libraryID, itemKey: item.key, itemID: item.id })
  const windows = () => Array.from(Services.wm.getEnumerator(null)).filter(win => !win.closed &&
    String(win.location?.href).startsWith('chrome://jadense-in-zotero/content/item-management.xhtml'))
  const controller = win => (win.JadenseItemManagement ?? win.arguments?.[0])?.controller
  const screenshot = async (win, name) => {
    if (!config.screenshots) return
    const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
    const canvas = await capture.canvas(win, win.browsingContext, 0, 0, win.innerWidth, win.innerHeight)
    const output = PathUtils.join(config.screenshotDir, `${name}.png`)
    await IOUtils.write(output, Uint8Array.from(win.atob(capture.toBase64(canvas, 'image/png')), character => character.charCodeAt(0)))
    ;(report.screenshots ??= []).push(output)
  }
  const open = async id => {
    const prior = new Set(windows())
    await main.ZoteroPane.selectItems([id])
    await main.ZoteroPane.buildItemContextMenu()
    const popup = main.document.getElementById('zotero-itemmenu')
    popup.openPopupAtScreen(120, 120, true)
    try {
      const group = popup.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (group) group.open = true
      const menu = await waitFor(() => popup.querySelector('[data-l10n-id="jadense-in-zotero-menu-inspect-items"]'), 'native attachment entry')
      assert(!menu.disabled, 'Attachment management entry is disabled')
      menu.doCommand()
    } finally { popup.hidePopup() }
    return waitFor(() => windows().find(win => !prior.has(win) && win.document.readyState === 'complete' && controller(win)?.getState().phase === 'ready' &&
      win.document.getElementById('item-management-attachments-button')), 'native item management window')
  }
  let standaloneView, folderView
  try {
    await stage('item-management-standalone-preview')
    standaloneView = await open(attachment.id)
    const panel = standaloneView.document.getElementById('item-management-attachments')
    assert(!panel.hidden, 'Standalone selection did not open the attachment workspace')
    const tabs = [...panel.querySelectorAll('[role="tab"]')]
    tabs[0].dispatchEvent(new standaloneView.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    assert(tabs[1].getAttribute('aria-selected') === 'true', 'Attachment tabs do not support keyboard navigation')
    tabs[1].dispatchEvent(new standaloneView.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    const preview = await waitFor(() => panel.querySelector('[data-att-control="preview"]'), 'standalone PDF preview action')
    preview.click()
    const choice = await waitFor(() => Array.from(panel.querySelectorAll('input[type="radio"]')).find(control =>
      control.dataset.attControl.endsWith(':' + libraryID + ':' + parent.key) && !control.disabled), 'filename-based parent candidate')
    assert(!attachment.parentItemID, 'Standalone preview modified the native attachment')
    const titleEvidence = panel.querySelector('[data-att-evidence-source]')
    assert(titleEvidence && titleEvidence.dataset.attEvidenceSource !== 'filename', 'Native local first page could not be read')
    await screenshot(standaloneView, 'item-management-attachment-preview')
    choice.click()
    const confirm = () => panel.querySelector('[data-att-control="pdf-confirm"]')
    panel.querySelector('[data-att-control^="apply:"]').click()
    assert(confirm() && !attachment.parentItemID, 'Native attachment changed before explicit confirmation')
    confirm().click()
    await waitFor(() => attachment.parentItemID === parent.id, 'standalone PDF attached')
    await waitFor(() => panel.querySelector('[data-att-control^="receipt:"]'), 'standalone PDF receipt stored')
    const service = controller(standaloneView).getAttachmentService()
    const move = service.listReceipts().find(entry => entry.attachment?.itemKey === attachment.key && entry.status === 'applied')
    assert(move && move.operation === 'reparent', 'No durable standalone PDF receipt')
    assert(parent.getCollections().includes(collection.id), 'Native parent did not receive the PDF collection')
    await service.undo(move.id)
    assert(!attachment.parentItemID && attachment.getCollections().includes(collection.id) && !parent.getCollections().includes(collection.id) &&
      await attachment.getFilePathAsync() === attachmentPath,
      'Undo did not restore the standalone PDF in its original storage location')
    const [standalone] = await service.previewRecognition(main, [ref(attachment)])
    const created = await service.applyRecognition(standalone, {})
    assert(created.status === 'applied' && created.operation === 'create-parent' && attachment.parentItemID === created.parent.itemID,
      'The standalone PDF did not receive its explicitly created parent')
    const createdParent = await Zotero.Items.getAsync(created.parent.itemID)
    assert(createdParent.getField('title') === standalone.evidence.title, 'The new parent did not use the reviewed PDF title')
    await service.undo(created.id)
    assert(createdParent.deleted && !attachment.parentItemID && await attachment.getFilePathAsync() === attachmentPath,
      'Undo did not restore the standalone PDF and trash the unchanged created parent')
    standaloneView.close()
    report.checks.push('attachment-keyboard-tabs', 'native-standalone-PDF-preview', 'native-PDF-reparent-undo', 'native-PDF-create-parent-undo')

    await stage('item-management-folder-copy')
    folderView = await open(parent.id)
    const folderController = controller(folderView)
    const copyService = folderController.getAttachmentService()
    const [row] = await copyService.previewFolder(main, folder, folderController.getItemRefs())
    assert(row.canWrite && row.matches.some(match => match.ref.itemKey === parent.key && match.evidence.includes('filename')),
      'Folder preview did not match the PDF filename to the frozen selection')
    assert(!parent.getAttachments().length, 'Folder preview created an attachment')
    const receipt = await copyService.applyFolder(row, ref(parent))
    assert(receipt.status === 'applied' && receipt.attachment, 'The native copy was not recorded')
    const copied = await Zotero.Items.getAsync(receipt.attachment.itemID)
    const copiedPath = await copied.getFilePathAsync()
    assert(copiedPath !== file && copied.parentItemID === parent.id && await Zotero.Utilities.Internal.md5Async(copiedPath) === originalHash,
      'The local copy is missing or has different bytes')
    await stage('item-management-folder-undo')
    await copyService.undo(receipt.id)
    assert(copied.deleted && await IOUtils.exists(file) && await Zotero.Utilities.Internal.md5Async(file) === originalHash,
      'Undo did not preserve the original directory PDF')
    report.checks.push('native-PDF-folder-copy-keeps-original', 'native-copied-PDF-undo')
    await stage('item-management-attachments-complete')
  } finally {
    standaloneView?.close()
    folderView?.close()
  }
}
