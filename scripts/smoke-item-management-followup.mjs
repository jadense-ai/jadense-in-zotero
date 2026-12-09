/* global ChromeUtils, Services, fixtureAPI */
export async function verifyItemManagementFollowup({ Zotero, assert, stage, waitFor, report }) {
  const main = Zotero.getMainWindow()
  const libraryID = Zotero.Libraries.userLibraryID
  const settings = 'extensions.jadenseInZotero.itemManagement.'
  const prefs = fixtureAPI().settingsPrefs(Zotero)
  const originalNotice = Zotero.ProgressWindow
  const originalFetch = main.fetch
  const windows = () => Array.from(Services.wm.getEnumerator(null)).filter(win => !win.closed && win.JadenseItemManagement?.controller)
  const create = async (name, key) => {
    const item = new Zotero.Item('journalArticle')
    item.libraryID = libraryID
    item.setField('title', name)
    item.setField('date', '2025')
    item.setCreators([{ creatorType: 'author', firstName: '麗', lastName: '王' }])
    if (key) item.setField('citationKey', key)
    await item.saveTx()
    return item
  }
  const open = async item => {
    const previous = new Set(windows())
    await main.ZoteroPane.selectItems([item.id])
    await main.ZoteroPane.buildItemContextMenu()
    const popup = main.document.getElementById('zotero-itemmenu')
    popup.openPopupAtScreen(100, 100, true)
    try {
      const group = popup.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (group) group.open = true
      const command = await waitFor(() => popup.querySelector('[data-l10n-id="jadense-in-zotero-menu-inspect-items"]'), 'follow-up native menu')
      command.doCommand()
    } finally { popup.hidePopup() }
    return waitFor(() => windows().find(win => !previous.has(win) && win.JadenseItemManagement.controller.getState().phase === 'ready'
      && win.document.getElementById('item-management-items')?.childElementCount), 'follow-up review window')
  }
  let notices = 0
  let metadataRequests = 0
  const title = '圖書館資料整理：合成測試'
  try {
    await stage('item-management-local-add-notice')
    Zotero.ProgressWindow = class {
      changeHeadline() {}
      addDescription() {}
      show() { notices++ }
      startCloseTimer() {}
      close() {}
    }
    const article = await create(title)
    await Zotero.Promise.delay(1050)
    assert(notices === 0, 'Local import notices started before opt-in')
    await prefs.set(settings + 'importHints', true, true)
    await create('合成待檢查條目一')
    await create('合成待檢查條目二')
    await waitFor(() => notices === 1, 'aggregated local import notice')
    assert(!article.getField('DOI'), 'Import notice changed a bibliographic field')
    await prefs.clear(settings + 'importHints', true)
    report.checks.push('default-off-debounced-local-import-hint')

    await stage('item-management-chinese-candidate')
    await prefs.set(settings + 'rules', JSON.stringify({
      version: 1, rules: { journalArticle: { required: ['DOI'], doi: false, language: false } },
    }), true)
    const win = await open(article)
    const task = win.JadenseItemManagement.controller
    assert(task.getState().plan.items[0].findings.length === 1 && task.getState().plan.items[0].findings[0].field === 'DOI',
      'Journal-article rule overrides were not applied to the preview')
    main.fetch = (input, options) => {
      const url = new main.URL(String(input))
      if (url.hostname === 'api.crossref.org') {
        metadataRequests++
        return Promise.resolve(new main.Response(JSON.stringify({ message: { items: [] } })))
      }
      if (url.hostname === 'doaj.org') {
        metadataRequests++
        const path = decodeURIComponent(url.pathname)
        assert(path.includes(title) && !/[王麗]|2025/u.test(path) && options.credentials === 'omit', 'DOAJ received extra data or a rewritten title')
        return Promise.resolve(new main.Response(JSON.stringify({ results: [{
          id: 'abcdef0123456789abcdef0123456789',
          bibjson: { title: '图书馆资料整理 合成测试', author: [{ name: '王丽' }], year: '2025', journal: { title: '合成学报', language: ['ZH'], volume: '4' } },
        }] })))
      }
      return originalFetch.call(main, input, options)
    }
    const button = id => win.document.getElementById('item-management-' + id)
    button('lookup').click()
    const toggle = win.document.querySelector('[data-focus-key="lookup-chinese-source"]')
    assert(toggle && !toggle.checked && metadataRequests === 0, 'Chinese lookup source was enabled or requested before consent')
    toggle.click()
    assert(button('confirm').textContent.includes('DOAJ') && metadataRequests === 0, 'DOAJ was not disclosed before querying')
    button('confirm-lookup').click()
    const lookup = await waitFor(() => task.getState().plan.items[0]?.lookup, 'Chinese candidate lookup')
    assert(lookup.candidates[0]?.provider === 'doaj' && task.getState().plan.items[0].candidates[0]?.confidence === 'high' && metadataRequests === 2,
      'Chinese fixture did not match across scripts or used unexpected services')
    assert(!article.getField('publicationTitle'), 'Chinese lookup wrote publication metadata')
    win.close()
    report.checks.push('per-type-rules', 'explicit-doaj-title-only', 'chinese-candidate-identity')

    await stage('item-management-citation-keys')
    const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
    const bbt = await AddonManager.getAddonByID('better-bibtex@iris-advies.com')
    const seed = await create('Unique citation fixture')
    const citation = await open(seed)
    const citationTask = citation.JadenseItemManagement.controller
    citation.document.getElementById('item-management-citation-button').click()
    citation.document.querySelector('[data-item-management-citation-preview]').click()
    const keys = await waitFor(() => citationTask.getState().phase === 'ready' && citationTask.getState().citationKeys, 'citation key preview')
    if (bbt?.isActive) {
      assert(keys.status === 'better-bibtex' && !keys.proposals.length, 'Jadense offered to write while Better BibTeX was active')
      report.checks.push('citation-key-bbt-ownership')
    } else {
      assert(keys.status === 'available' && keys.proposals.length === 1, 'Native citation key was unavailable')
      const key = keys.proposals[0].key
      assert(!seed.getField('citationKey'), 'The citation key changed during preview')
      await create('Citation key conflict fixture', key.toUpperCase())
      citation.document.querySelector('[data-item-management-citation-apply]').click()
      const collision = await waitFor(() => citationTask.getState().phase === 'ready' && citationTask.getState().lastReceipt, 'citation collision receipt')
      assert(collision.results[0]?.reason === 'citation-key-used' && !seed.getField('citationKey'), 'Citation key commit skipped its library collision check')
      citation.document.getElementById('item-management-citation-button').click()
      citation.document.querySelector('[data-item-management-citation-preview]').click()
      const revised = await waitFor(() => citationTask.getState().phase === 'ready' && citationTask.getState().citationKeys, 'new citation key preview')
      assert(revised.proposals[0]?.key !== key, 'The preview failed to reserve the existing key')
      citation.document.querySelector('[data-item-management-citation-apply]').click()
      const receipt = await waitFor(() => {
        const receipt = citationTask.getState().lastReceipt
        return receipt?.id !== collision.id && receipt && citationTask.getState().phase === 'ready' && receipt
      }, 'citation key write')
      assert(seed.getField('citationKey') === revised.proposals[0]?.key, 'The approved key was not stored by Zotero')
      await citationTask.undo(receipt.id)
      assert(!seed.getField('citationKey'), 'Citation key undo did not restore the empty value')
      report.checks.push('citation-key-collision-recheck', 'citation-key-generation-and-undo')
    }
    citation.close()
  } finally {
    main.fetch = originalFetch
    Zotero.ProgressWindow = originalNotice
    await prefs.clear(settings + 'importHints', true)
    await prefs.clear(settings + 'rules', true)
    for (const win of windows()) win.close()
  }
}
