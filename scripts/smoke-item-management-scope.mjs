/* global Services */
/** P2 runs against real Zotero collection rows and synthetic bibliography in the isolated profile. */
export async function verifyItemManagementScope({ Zotero, config, assert, stage, waitFor, report }) {
  await stage('item-management-collection-scope')
  const main = Zotero.getMainWindow(), pane = main.ZoteroPane_Local ?? main.ZoteroPane
  const tree = pane.collectionsView
  const libraryID = Zotero.Libraries.userLibraryID
  const version = String(Zotero.version)
  const label = config.appearanceLanguage === 'en-US' ? 'Check items in collections…' : '检查收藏夹文献…'
  const doi = '10.99999/jadense-scope'
  const windows = () => Array.from(Services.wm.getEnumerator(null))
  const controller = win => (win.JadenseItemManagement ?? win.arguments?.[0])?.controller
  const control = (win, id) => win.document.getElementById('item-management-' + id)
  const read = win => {
    const state = controller(win)?.getState()
    return state?.phase === 'ready' ? state : undefined
  }
  const select = async id => {
    await tree.selectByID('C' + id)
    await waitFor(() => selectedRows().some(row => row.id === 'C' + id), 'selected synthetic collection')
  }
  const selectedRows = () => pane.getCollectionTreeRows ? pane.getCollectionTreeRows() : [pane.getCollectionTreeRow()].filter(Boolean)
  const setupCollection = async (name, parentID) => {
    const collection = new Zotero.Collection({ name, libraryID, ...(parentID ? { parentID } : {}) })
    await collection.saveTx()
    return collection
  }
  const setupItem = async (title, id, folders = [], type = 'journalArticle', year = '2024') => {
    const item = new Zotero.Item(type)
    item.libraryID = libraryID
    item.setField('title', title)
    item.setField('DOI', id)
    item.setField('date', year)
    item.setCreators([{ lastName: 'Jadense Fixture Group', fieldMode: 1, creatorType: 'author' }])
    item.setCollections(folders)
    await item.saveTx()
    return item
  }
  const chooseCollectionCommand = async () => {
    const previous = new Set(windows())
    const popup = main.document.getElementById('zotero-collectionmenu')
    assert(popup, 'Native collection popup is unavailable')
    await pane.buildCollectionContextMenu()
    popup.openPopupAtScreen(120, 120, true)
    try {
      const grouped = popup.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (grouped) grouped.open = true
      const submenu = await waitFor(() => popup.querySelector('[data-l10n-id="jadense-in-zotero-menu-main"]'), 'Jadense collection submenu')
      submenu.open = true
      const command = await waitFor(() => popup.querySelector('[data-l10n-id="jadense-in-zotero-menu-inspect-collections"]'), 'native collection checking menu')
      await main.document.l10n.translateElements([command])
      assert(command.label === label && !command.disabled, 'Wrong label or disabled collection command: ' + command.label)
      command.doCommand()
    } finally { popup.hidePopup() }
    return waitFor(() => windows().find(win => !previous.has(win) && !win.closed &&
      String(win.location?.href).startsWith('chrome://jadense-in-zotero/content/item-management.xhtml') &&
      read(win)?.collections && control(win, 'items')?.childElementCount), 'collection item-management window')
  }
  const requireItems = (state, expected, label) => {
    const wanted = expected.map(item => item.key).sort().join(',')
    const actual = state.plan.items.map(({ snapshot }) => snapshot.itemKey).sort().join(',')
    assert(actual === wanted, label + ': ' + actual + ' expected ' + wanted)
  }
  const original = await setupCollection('Synthetic selected collection')
  const nested = await setupCollection('Synthetic nested collection', original.id)
  const alternate = await setupCollection('Synthetic alternate collection')
  const title = 'Synthetic record outside collection duplicate'
  const selected = await setupItem(title, doi, [original.id])
  const shared = await setupItem('Synthetic shared membership', '10.99999/jadense-scope-shared', [original.id, alternate.id])
  const child = await setupItem('Synthetic item only in nested collection', '10.99999/jadense-scope-child', [nested.id])
  const other = await setupItem('Synthetic item only in alternate collection', '10.99999/jadense-scope-alt', [alternate.id])
  const exact = await setupItem(title, doi)
  const preprint = await setupItem(title, '10.99999/jadense-scope-preprint', [], 'preprint', '2023')
  let win, multi
  try {
    await select(original.id)
    win = await chooseCollectionCommand()
    const task = controller(win)
    requireItems(read(win), [selected, shared], 'Collections initially included unselected or nested items')
    const include = control(win, 'children')
    assert(include && !include.checked && !control(win, 'children-label').hidden, 'Explicit descendant control is missing or selected by default')
    await select(alternate.id)
    include.click()
    await waitFor(() => read(win)?.collections.includeChildren && read(win).plan.items.length === 3, 'subcollection preview')
    requireItems(read(win), [selected, shared, child], 'Subcollection toggle replaced the frozen roots')
    report.checks.push('native-collection-menu', 'freeze-collection-selection', 'subcollections-explicit-opt-in')

    await stage('item-management-same-library-duplicates')
    const chosenKey = libraryID + ':' + selected.key
    const selectedButton = Array.from(control(win, 'items').querySelectorAll('button[data-item-key]')).find(button => button.dataset.itemKey === chosenKey)
    assert(selectedButton, 'Selected record is missing from collection preview')
    selectedButton.click()
    control(win, 'duplicates').click()
    const matches = await waitFor(() => read(win)?.duplicates?.get(chosenKey), 'same-library duplicate results')
    assert(matches.some(match => match.ref.itemKey === exact.key && match.evidence.includes('doi')), 'Exact DOI outside the selected collection was not found')
    assert(matches.some(match => match.ref.itemKey === preprint.key && match.cautions.includes('preprint-version') &&
      match.cautions.includes('conflicting-identifiers')), 'Preprint version caution is missing')
    assert(win.document.querySelector('[data-duplicate-key="' + libraryID + ':' + exact.key + '"]'), 'Duplicate evidence was not displayed')
    const native = win.document.querySelector('[data-item-management-open-duplicates]')
    assert(native, 'Native duplicate-view link is missing')
    native.click()
    await waitFor(() => selectedRows().some(row => row.id === 'D' + libraryID), 'native Zotero Duplicate Items view')
    assert(task.getState().collections.refs[0]?.collectionKey === original.key &&
      selected.getField('DOI') === doi && exact.getField('DOI') === doi, 'Native duplicate review changed item data or the frozen selection')
    report.checks.push('same-library-duplicate-evidence', 'preprint-version-caution', 'open-native-duplicate-view')

    await select(alternate.id)
    control(win, 'refresh').click()
    await waitFor(() => read(win)?.collections.refs[0]?.collectionKey === alternate.key, 'explicit collection recapture')
    requireItems(read(win), [shared, other], 'Refresh did not recapture the selected collection')
    report.checks.push('refresh-native-collection-selection')

    if (pane.getCollectionTreeRows && tree.selection?.toggleSelect) {
      await stage('item-management-multiple-collection-rows')
      await select(original.id)
      const row = tree.getRowIndexByID('C' + alternate.id)
      assert(row >= 0, 'Second selected collection row is not available')
      tree.selection.toggleSelect(row)
      await waitFor(() => selectedRows().length === 2, 'multiple native collection rows')
      multi = await chooseCollectionCommand()
      assert(read(multi).collections.refs.length === 2, 'Native collection menu captured fewer than two roots')
      requireItems(read(multi), [selected, shared, other], 'Multiple selected collections did not deduplicate membership')
      report.checks.push('multiple-native-collections-deduplicated')
    }
    report.zotero = version
  } finally {
    if (multi && !multi.closed) multi.close()
    if (win && !win.closed) win.close()
  }
}
