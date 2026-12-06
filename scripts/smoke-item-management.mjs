/* global ChromeUtils, Components, IOUtils, PathUtils, Services */
/** Runs only in the isolated companion profile with synthetic records and intercepted metadata. */
export async function verifyItemManagement({ Zotero, config, assert, stage, waitFor, report, verifyTranslator }) {
  const main = Zotero.getMainWindow()
  const libraryID = Zotero.Libraries.userLibraryID
  const language = config.appearanceLanguage || 'zh-CN'
  const doi = '10.99999/jadense-smoke'
  const wrappedDOI = 'https://doi.org/' + doi
  const title = 'Synthetic Jadense metadata verification'
  const citationKey = 'jadenseSyntheticMetadata2024'
  const citationField = Zotero.ItemFields.getID('citationKey')
  const menuID = 'jadense-in-zotero-menu-inspect-items'
  const button = (win, id) => win.document.getElementById('item-management-' + id)
  const controller = win => (win.JadenseItemManagement ?? win.arguments?.[0])?.controller
  const ready = win => {
    const state = controller(win)?.getState()
    return state?.phase === 'ready' ? state : undefined
  }
  const allWindows = () => Array.from(Services.wm.getEnumerator(null))
  const inspectWindows = () => allWindows().filter(win => !win.closed && String(win.location?.href).startsWith('chrome://jadense-in-zotero/content/item-management.xhtml'))
  const requests = []
  const unknownRequests = []
  const fetch = main.fetch
  const setup = async (lib, name, value) => {
    const item = new Zotero.Item('journalArticle')
    item.libraryID = lib
    item.setField('title', name)
    item.setField('date', '2024')
    item.setField('DOI', value)
    item.setCreators([{ firstName: 'Ada', lastName: 'Fixture', creatorType: 'author' }])
    if (citationField && Zotero.ItemFields.isValidForType(citationField, item.itemTypeID)) item.setField(citationField, lib === libraryID && name === title ? citationKey : name.replace(/\W/g, ''))
    await item.saveTx()
    return item
  }
  const screenshot = async (win, name) => {
    if (!config.screenshots) return
    const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
    const { innerWidth: width, innerHeight: height } = win
    const canvas = await capture.canvas(win, win.browsingContext, 0, 0, width, height)
    const file = PathUtils.join(config.screenshotDir, name + '.png')
    await IOUtils.write(file, Uint8Array.from(win.atob(capture.toBase64(canvas, 'image/png')), value => value.charCodeAt(0)))
    ;(report.screenshots ??= []).push(file)
  }
  const open = async (source, itemIDs, fromTools = false) => {
    await source.ZoteroPane.selectItems(itemIDs)
    const before = new Set(inspectWindows())
    const popup = source.document.getElementById(fromTools ? 'menu_ToolsPopup' : 'zotero-itemmenu')
    assert(popup, 'Native menu popup is unavailable')
    if (!fromTools) await source.ZoteroPane.buildItemContextMenu()
    popup.openPopupAtScreen(120, 120, true)
    try {
      const container = fromTools ? popup.querySelector('[data-l10n-id="jadense-in-zotero-menu-main"]')
        : popup.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (container) container.open = true
      const command = await waitFor(() => popup.querySelector('[data-l10n-id="' + menuID + '"]'), 'native item management menu')
      try { await source.document.l10n.translateElements([command]) }
      catch (error) { throw new Error('Native item management label translation failed: ' + String(error)) }
      assert(command.label === (language === 'en-US' ? 'Check literature items…' : '检查文献条目…'), 'Incorrect native label: ' + command.label)
      assert(!command.disabled, 'Eligible item selection did not enable the menu')
      command.doCommand()
    } finally { popup.hidePopup() }
    return waitFor(() => inspectWindows().find(win => !before.has(win) && controller(win) && button(win, 'items')?.childElementCount && ready(win)), 'item management preview')
  }
  let secondMain
  let observer
  try {
    await stage('item-management-fixtures')
    if (config.screenshots) Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
    for (const companion of config.itemManagementCompanions ?? []) {
      const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
      const addon = await AddonManager.getAddonByID(companion)
      assert(addon?.isActive, 'Item management companion inactive: ' + companion)
      ;(report.companions ??= []).push({ id: companion, version: addon.version })
    }
    const paper = await setup(libraryID, title, wrappedDOI)
    const other = await setup(libraryID, 'Synthetic second selection', 'doi:10.99999/second')
    if (config.upgradeXpi) {
      await stage('item-management-in-process-upgrade')
      const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
      const previous = await AddonManager.getAddonByID(config.pluginID)
      const previousListener = Zotero.Reader._registeredListeners.find(entry => entry.pluginID === config.pluginID && entry.type === 'renderToolbar')
      const file = Components.classes['@mozilla.org/file/local;1'].createInstance(Components.interfaces.nsIFile)
      file.initWithPath(config.upgradeXpi)
      const install = await AddonManager.getInstallForFile(file)
      const updated = await install.install()
      assert(updated.id === config.pluginID && Services.vc.compare(updated.version, previous.version) > 0, 'Expected a newer Jadense add-on')
      await waitFor(() => Zotero.Reader._registeredListeners.some(entry => entry.pluginID === config.pluginID && entry.type === 'renderToolbar' && entry !== previousListener), 'upgraded Jadense lifecycle')
      assert(paper.getField('DOI') === wrappedDOI && paper.getField('title') === title, 'The add-on upgrade changed the existing item')
      report.upgrade = { from: previous.version, to: updated.version }
      report.checks.push('upgrade-existing-item')
    }
    let modified = 0
    observer = Zotero.Notifier.registerObserver({
      notify(event, type, ids) { if (event === 'modify' && type === 'item' && ids.includes(paper.id)) modified++ },
    }, ['item'], 'jadense-item-management-smoke')
    main.fetch = (input, options) => {
      const url = new main.URL(String(input))
      if (url.hostname !== 'doi.org' && url.hostname !== 'api.crossref.org' && url.hostname !== 'api.datacite.org') {
        return fetch.call(main, input, options)
      }
      requests.push(url.href)
      assert(options.credentials === 'omit', 'Metadata transport sent credentials')
      const path = decodeURIComponent(url.pathname)
      let payload
      if (url.hostname === 'doi.org' && path === '/api/handles/' + doi) payload = {
        responseCode: 1, handle: doi, values: [{ type: 'URL', data: { value: 'https://example.invalid/synthetic-record' } }],
      }
      if (url.hostname === 'api.crossref.org' && path === '/works/' + doi) payload = { message: {
        DOI: doi, title: [title], type: 'journal-article', author: [{ given: 'Ada', family: 'Fixture' }],
        published: { 'date-parts': [[2024]] }, 'container-title': ['Synthetic Journal'], volume: '12', issue: '3',
      } }
      if (!payload) { unknownRequests.push(url.href); throw new Error('Unexpected metadata URL') }
      return Promise.resolve(new main.Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } }))
    }
    await stage('item-management-native-menu')
    const preview = await open(main, [paper.id])
    const task = controller(preview)
    const scanned = ready(preview).plan.items[0]
    assert(scanned.snapshot.itemKey === paper.key && scanned.snapshot.editable, 'Personal library item is missing or read-only')
    if (citationField) assert(scanned.snapshot.citationKey === citationKey, 'Native citation key was not read')
    assert(scanned.changes.some(change => change.field === 'DOI' && change.before === wrappedDOI && change.after === doi && change.selected), 'Local DOI cleanup not proposed')
    assert(!requests.length && modified === 0, 'Offline checks sent a metadata request or wrote an item')
    await main.ZoteroPane.selectItems([other.id])
    assert(ready(preview).plan.items[0].snapshot.itemKey === paper.key, 'Native selection changed the frozen preview')
    assert(!allWindows().some(win => String(win.location?.href).includes('/manager.xhtml')), 'Item management opened the workbench')
    report.checks.push('native-item-menu', 'frozen-selection', 'offline-scan', 'native-citation-key')

    await stage('item-management-query')
    button(preview, 'lookup').click()
    const confirmLookup = await waitFor(() => button(preview, 'confirm-lookup'), 'privacy confirmation')
    assert(button(preview, 'confirm').textContent.includes(doi) && requests.length === 0, 'Lookup transmitted data before confirmation')
    confirmLookup.click()
    await waitFor(() => ready(preview)?.plan.items[0]?.lookup, 'mocked DOI and Crossref results')
    if (config.itemManagementExtended) {
      await stage('item-management-native-translator')
      await verifyTranslator({ Zotero, task, paper, doi, title, assert, report })
    }
    const enriched = ready(preview).plan.items[0]
    assert(enriched.candidates[0]?.confidence === 'high' && enriched.changes.some(change => change.field === 'volume' && change.selected), 'Exact DOI lookup did not make a high-confidence suggestion')
    assert(requests.length === 2 && !unknownRequests.length && requests.every(url => !url.includes('?')), 'DOI lookup used more data or services than expected')
    assert(modified === 0, 'Lookup wrote a Zotero item')
    await screenshot(preview, 'item-management-candidate')

    await stage('item-management-apply-undo')
    const field = name => enriched.changes.find(change => change.field === name)
    const checks = () => Array.from(preview.document.querySelectorAll('input[data-change-id]'))
    assert(checks().some(input => input.dataset.changeId === field('DOI')?.id && input.checked), 'Checked DOI change is not exposed to the keyboard')
    const omitted = checks().filter(input => input.checked && ![field('DOI')?.id, field('volume')?.id].includes(input.dataset.changeId))
    for (const { dataset } of omitted) checks().find(input => input.dataset.changeId === dataset.changeId)?.click()
    button(preview, 'apply').click()
    const confirmApply = await waitFor(() => button(preview, 'confirm-apply'), 'apply confirmation')
    assert(paper.getField('DOI') === wrappedDOI, 'Apply wrote before confirmation')
    confirmApply.click()
    const first = await waitFor(() => ready(preview)?.lastReceipt, 'persisted application receipt')
    assert(first.results[0]?.status === 'applied' && paper.getField('DOI') === doi && paper.getField('volume') === '12' && !paper.getField('issue'), 'Selected fields were not saved atomically')
    paper.setField('shortTitle', 'External edit after batch'); await paper.saveTx()
    const undo = await waitFor(() => Array.from(preview.document.querySelectorAll('button[data-undo-batch-id]')).find(control => control.dataset.undoBatchId === first.id), 'undo in batch history')
    undo.click()
    const undone = await waitFor(() => {
      const receipt = ready(preview)?.lastReceipt
      return receipt?.id !== first.id && receipt
    }, 'persisted undo receipt')
    assert(undone.results[0]?.status === 'applied' && paper.getField('DOI') === wrappedDOI && !paper.getField('volume') &&
      paper.getField('shortTitle') === 'External edit after batch', 'Undo did not preserve an unrelated edit')
    await task.repreview()
    const saved = task.getState().plan
    await task.apply(saved.version, [saved.items[0].changes.find(change => change.field === 'DOI').id])
    const second = task.getState().lastReceipt
    paper.setField('DOI', '10.99999/user-edit'); await paper.saveTx()
    await task.undo(second.id)
    assert(task.getState().lastReceipt?.results[0]?.status === 'skipped' && paper.getField('DOI') === '10.99999/user-edit', 'Undo applied over an external edit')
    if (citationField) assert(paper.getField(citationField) === citationKey, 'Item management changed the citation key')
    assert(modified < 14, 'A notification feedback loop kept modifying the fixture')
    report.checks.push('explicit-lookup', 'minimal-query', 'selected-fields', 'conditional-undo', 'notification-no-loop')

    await stage('item-management-multi-window')
    Zotero.openMainWindow()
    secondMain = await waitFor(() => Zotero.getMainWindows().find(win =>
      win !== main && win.ZoteroPane?.itemsView && win.ZoteroPane.collectionsView?.itemTreeView), 'second Zotero window')
    const scoped = await open(secondMain, [other.id], true)
    assert(ready(scoped).plan.items[0]?.snapshot.itemKey === other.key, 'Tools lookup captured selection from the wrong window')
    assert(ready(preview).plan.items[0]?.snapshot.itemKey === paper.key, 'Second Zotero window replaced the original preview')
    scoped.close()
    secondMain.close()
    await waitFor(() => secondMain.closed, 'second Zotero window to close')
    const check = await open(main, [other.id])
    check.close()
    report.checks.push('tools-menu', 'multiple-invoking-windows')

    await stage('item-management-groups-and-layout')
    const group = new Zotero.Group({ groupID: 999901, name: 'Synthetic read-only group', description: 'Isolated fixture', editable: true, filesEditable: true, version: 1 })
    await group.saveTx()
    const groupPaper = await setup(group.libraryID, 'Synthetic group article', 'doi:10.99999/group')
    const groupCheck = await open(main, [groupPaper.id])
    assert(ready(groupCheck).plan.items[0]?.snapshot.editable, 'Writable group was not recognized')
    group.editable = false; await group.saveTx()
    const groupTask = controller(groupCheck), groupPlan = ready(groupCheck).plan
    await groupTask.apply(groupPlan.version, [groupPlan.items[0].changes[0].id])
    assert(groupPaper.getField('DOI') === 'doi:10.99999/group' && groupTask.getState().lastReceipt?.results[0]?.status === 'skipped',
      'Changed group permissions were not rechecked')
    assert(!groupTask.getState().plan.items[0]?.snapshot.editable, 'Read-only group cannot be examined')
    groupCheck.close()
    report.checks.push('write-permission-recheck', 'read-only-group-preview')

    if (config.screenshots) {
      await main.ZoteroPane.selectItems([other.id])
      await task.refresh()
      if (button(preview, 'history').getAttribute('aria-pressed') === 'true') button(preview, 'history').click()
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'dark', true)
      Zotero.Prefs.set('extensions.jadenseInZotero.fontSize', '20', true)
      preview.resizeBy(720 - preview.innerWidth, 0)
      await waitFor(() => Math.abs(preview.innerWidth - 720) <= 5 && preview.document.documentElement.dataset.theme === 'dark', '720px dark item window')
      assert(preview.document.documentElement.scrollWidth <= preview.innerWidth + 1, 'Narrow item window overflows horizontally')
      assert(button(preview, 'lookup').getBoundingClientRect().bottom <= preview.innerHeight, 'Action is clipped in the narrow item window')
      await screenshot(preview, 'item-management-dark-narrow')
      report.checks.push('dark-720px-large-font')
    }

    if (config.itemManagementExtended) {
      await stage('item-management-unsaved-edit')
      const unsavedWindow = await open(main, [other.id])
      const unsavedTask = controller(unsavedWindow), plan = ready(unsavedWindow).plan
      other.setField('shortTitle', 'Unsaved native edit')
      await unsavedTask.apply(plan.version, [plan.items[0].changes.find(change => change.field === 'DOI').id])
      assert(unsavedTask.getState().lastReceipt?.results[0]?.reason === 'unsaved-edits' && other.hasChanged() &&
        other.getField('shortTitle') === 'Unsaved native edit', 'A write replaced or committed unsaved native edits')
      await other.saveTx()
      unsavedWindow.close()
      report.checks.push('preserved-unsaved-edit')

      await stage('item-management-recovery')
      const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
      const addon = await AddonManager.getAddonByID(config.pluginID)
      await addon.disable()
      await waitFor(() => !inspectWindows().length, 'item management windows to close on disable')
      const receiptPath = PathUtils.join(config.profileDir, 'jadense-item-management', 'receipts.json')
      const catalog = JSON.parse(await IOUtils.readUTF8(receiptPath))
      assert(catalog.batches.some(batch => batch.id === first.id), 'Applied receipt is missing from disk')
      const ref = { libraryID, itemKey: paper.key, itemID: paper.id }
      const interrupted = {
        version: 1, id: 'synthetic-interrupted-apply', operation: 'apply', createdAt: new Date().toISOString(),
        results: [{ ref, itemType: 'journalArticle', status: 'pending', canUndo: false,
          changes: [{ field: 'DOI', before: doi, after: '10.99999/user-edit', ruleOrSource: 'doi-format' }] }],
      }
      catalog.batches.unshift(interrupted)
      await IOUtils.writeUTF8(receiptPath, JSON.stringify(catalog))
      await addon.enable()
      await waitFor(() => Zotero.Reader._registeredListeners.some(entry => entry.pluginID === config.pluginID && entry.type === 'renderToolbar'), 're-enabled Jadense lifecycle')
      const resumed = await open(main, [paper.id])
      const resumedTask = controller(resumed)
      const batch = await waitFor(() => resumedTask.getState().batches.find(batch => batch.id === interrupted.id), 'recovered batch')
      assert(batch.results[0].status === 'review' && !batch.results[0].canUndo, 'Pending equality was treated as a confirmed write')
      await resumedTask.acknowledge(batch.id, ref)
      assert(resumedTask.getState().batches.find(value => value.id === batch.id)?.results[0].status === 'reviewed', 'Manual review did not resolve the pending receipt')
      resumed.close()
      report.checks.push('disable-enable-recovery', 'interrupted-receipt-review')

      await stage('item-management-100-records')
      const ids = await Zotero.DB.executeTransaction(async () => {
        const ids = []
        for (let i = 0; i < 100; i++) {
          const item = new Zotero.Item('journalArticle')
          item.libraryID = libraryID
          item.setField('title', 'Synthetic batch article ' + i.toString().padStart(2, '0'))
          item.setField('DOI', 'doi:10.99999/batch-' + i)
          await item.save()
          ids.push(item.id)
        }
        return ids
      })
      const start = main.performance.now()
      const batchWindow = await open(main, ids)
      report.batchPreviewMs = Math.round(main.performance.now() - start)
      assert(ready(batchWindow).plan.items.length === 100 && button(batchWindow, 'items').childElementCount < 100, '100-item preview did not load in segments')
      const initialRow = button(batchWindow, 'items').firstElementChild.textContent
      button(batchWindow, 'next').click()
      assert(button(batchWindow, 'items').firstElementChild.textContent !== initialRow, 'The second page did not render')
      batchWindow.close()
      report.checks.push('100-item-segmented-preview')
    }
    report.zotero = Zotero.version
  } finally {
    main.fetch = fetch
    if (observer !== undefined) Zotero.Notifier.unregisterObserver(observer)
    for (const win of inspectWindows()) win.close()
    if (secondMain && !secondMain.closed) secondMain.close()
  }
}
