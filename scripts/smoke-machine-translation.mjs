/** 隔离原生 profile 中验证实际 XPI 的设置、全文分流和可选公网连通性。 */
/* global Components, fixtureAPI */
export async function verifyMachineTranslation({ Zotero, reader, waitFor, assert, screenshot, report, live }) {
  const prefs = fixtureAPI().settingsPrefs(Zotero)
  const full = 'extensions.jadenseInZotero.fullTranslationInterface'
  const selection = 'extensions.jadenseInZotero.selectionTranslationInterface'
  const machine = service => JSON.stringify({ kind: 'machine', service })
  await prefs.set(full, machine('google'), true)
  await prefs.set(selection, machine('google'), true)
  const jobs = Zotero.__jadenseDocumentJobs
  await jobs.ready
  const originalFetch = jobs.fetchImpl
  const main = Zotero.getMainWindow(), originalWindowFetch = main.fetch
  const requests = []
  jobs.fetchImpl = async (url, options) => {
    if (!String(url).startsWith('https://translate.google.com/m?')) return originalWindowFetch.call(main, url, options)
    assert(options.credentials === 'omit', 'Machine request includes credentials')
    requests.push(String(url))
    return new (Zotero.getMainWindow().Response)('<div class="result-container">原生传统翻译验证</div>')
  }
  main.fetch = jobs.fetchImpl
  try {
    const task = await jobs.start('translation', reader.itemID, true)
    await jobs.idle()
    assert(task.status === 'complete', `Native machine translation failed: ${task.error}`)
    assert(requests.length && (await jobs.reading(task.id)).every(row => row.text), 'Native machine translation lost paragraphs')
    const beforeSelection = requests.length
    const view = reader._internalReader._primaryView, readerDoc = reader._iframeWindow.document
    main.focus(); main.Zotero_Tabs.select(reader.tabID)
    const position = { pageIndex: 0, rects: [[50, 737.5, 350, 748.7]] }
    await view.navigateToPosition(Components.utils.cloneInto(position, reader._iframeWindow))
    view._setSelectionRanges(Components.utils.cloneInto([{
      pageIndex: 0, position, sortIndex: '00000|000000|00000',
      text: 'Our method reduces measured error by twenty percent.', collapsed: false, anchor: true, head: true, anchorOffset: 0, headOffset: 10,
    }], reader._iframeWindow))
    const popup = await waitFor(() => readerDoc.querySelector('[data-jadense-reader-tools="renderTextSelectionPopup"]'), 'native machine selection')
    popup.querySelector('[data-jadense-action="translate"]').click()
    await waitFor(() => JSON.parse(Zotero.Prefs.get('extensions.jadenseInZotero.translationHistory') || '{}').records?.some(row => row.result.text === '原生传统翻译验证'), 'native machine selection history')
    assert(requests.length > beforeSelection, 'Selection did not use the machine service')
    await screenshot('machine-selection', reader._iframeWindow)
    report.checks.push('machine-native-full', 'machine-native-selection', 'machine-native-history')
  } finally { jobs.fetchImpl = originalFetch; main.fetch = originalWindowFetch }
  if (live) {
    report.liveTranslation = []
    for (const service of ['bing', 'google']) {
      await prefs.set(full, machine(service), true)
      const task = await jobs.start('translation', reader.itemID, true)
      await jobs.idle()
      report.liveTranslation.push({ service, status: task.status, completed: task.completed, total: task.total, error: task.error })
    }
  }
}
