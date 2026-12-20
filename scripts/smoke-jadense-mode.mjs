/* global fixtureAPI */
/** 真实 XPI/Gecko 的模式、账号门槛、OCR 图片派发及跨窗口状态验收；只用合成响应。 */
export async function verifyJadenseMode({ Zotero, reader, assert, waitFor, screenshot, report, findManager }) {
  const main = Zotero.getMainWindow(), original = main.fetch, jobs = Zotero.__jadenseDocumentJobs
  const prefs = fixtureAPI().settingsPrefs(Zotero)
  const originalToken = Zotero.Prefs.get('extensions.jadenseInZotero.token')
  let authorized = true, calls = 0, switchDuringCall = false, toggle
  const payloads = []
  main.fetch = async (url, init) => {
    if (!String(url).includes('/api/extension/zotero/ai/')) return original.call(main, url, init)
    assert(init.credentials === 'omit' && init.redirect === 'error', 'Plugin AI request permits cookies or redirects')
    const cap = { enabled: true, available: authorized, authorized, revision: 1, modelId: 'synthetic-model', displayName: 'Synthetic Model', reason: authorized ? null : 'insufficient_scope' }
    if (String(url).endsWith('/capabilities')) return new main.Response(JSON.stringify({ userId: 'synthetic-user', ocr: cap }), { status: 200 })
    const body = JSON.parse(init.body); payloads.push(body); calls++
    assert(String(url).endsWith('/ocr') && body.image?.startsWith('data:image/'), 'Expected only rendered OCR images')
    if (switchDuringCall) { switchDuringCall = false; toggle.click() }
    return new main.Response(JSON.stringify({ text: 'Synthetic OCR 测试', markdown: '# Synthetic OCR 测试', blocks: [{ text: 'Synthetic OCR 测试', box: { coordinates: [50, 50, 900, 150], system: 'normalized-1000' } }], warnings: [], billingStatus: 'settled', operationId: body.operationId, revision: 1, modelId: 'synthetic-model' }), { status: 200 })
  }
  try {
    await prefs.set('extensions.jadenseInZotero.ocrReady', 'removed', true)
    await prefs.set('extensions.jadenseInZotero.jadenseModeConsent', true, true)
    main.openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=settings-connection', 'jadense-mode-smoke', 'chrome,dialog=no,titlebar,resizable,width=1100,height=800', { zotero: Zotero, section: 'settings-connection', pluginID: 'jadense-in-zotero@jadense.cn' })
    const manager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'workbench')
    const doc = manager.document
    doc.querySelector('.jdx-quick-start-dialog[open]')?.close()
    const connection = doc.getElementById('jadense-settings-panel-connection')
    toggle = await waitFor(() => !connection.hidden && connection.querySelector('#jadense-connection-mode [role="switch"]'), 'mode switch in Connect Jadense')
    assert(toggle.getAttribute('aria-checked') === 'false', 'Mode should default off')
    await screenshot('jadense-mode-connection-off', manager)
    toggle.click()
    await waitFor(() => {
      const error = toggle.parentElement.querySelector('.jdx-mode-status[data-kind="error"]')
      if (error?.textContent) throw new Error(`Mode activation failed: ${error.textContent}`)
      return prefs.get('extensions.jadenseInZotero.ocrEngine', true) === 'jadense'
    }, 'automatic OCR selection')
    await waitFor(() => toggle.getAttribute('aria-checked') === 'true', 'mode switch enabled')
    report.checks.push('mode-default-off', 'mode-auto-ocr-unready')
    await screenshot('jadense-mode-connection-on', manager)
    await screenshot('jadense-mode-toolbar', main)
    doc.getElementById('jadense-settings-tab-ocr').click()
    await waitFor(() => connection.hidden && doc.querySelector('#jadense-settings-panel-ocr .jdx-select-trigger'), 'OCR selector')
    await screenshot('jadense-mode-ocr', manager)
    assert(calls === 0, 'Opening settings dispatched a paid model call')
    report.checks.push('mode-settings-no-paid-call')
    doc.getElementById('jadense-settings-tab-connection').click()
    await waitFor(() => !connection.hidden, 'mode switch visible before the OCR job')
    await jobs.ready
    switchDuringCall = true
    const task = await jobs.start('extraction', reader.itemID, true, { useOCR: true })
    assert(task.status === 'complete', 'Jadense OCR extraction failed: ' + task.error)
    const result = await jobs.store.extraction(task.id)
    assert(result?.ocr?.engine === 'jadense' && result.markdown.includes('Synthetic OCR'), 'Jadense provenance missing')
    assert(calls >= 2 && payloads.every(body => body.bindingRevision === 1), 'All pages must use frozen cloud config')
    assert(prefs.get('extensions.jadenseInZotero.jadenseMode', true) === false && prefs.get('extensions.jadenseInZotero.ocrEngine', true) === 'local', 'Disabling must restore local OCR')
    report.checks.push('mode-inflight-config-frozen', 'mode-real-page-render', 'mode-ocr-provenance', 'mode-off-restores-local')
    toggle.click(); await waitFor(() => prefs.get('extensions.jadenseInZotero.jadenseMode', true) === true, 'mode reenabled')
    const previous = calls
    const cached = await jobs.start('extraction', reader.itemID, true, { useOCR: true })
    assert(cached.status === 'complete' && calls === previous, 'Completed pages were dispatched twice')
    report.checks.push('mode-ocr-cache-no-repeat')
    toggle.click()
    await waitFor(() => !prefs.get('extensions.jadenseInZotero.jadenseMode', true), 'mode off before changing OCR')
    await prefs.set('extensions.jadenseInZotero.ocrEngine', 'glm', true)
    toggle.click()
    await waitFor(() => prefs.get('extensions.jadenseInZotero.jadenseMode', true) === true, 'mode with existing cloud')
    assert(prefs.get('extensions.jadenseInZotero.ocrEngine', true) === 'glm', 'Existing cloud selection overwritten')
    report.checks.push('mode-keeps-existing-cloud')
    toggle.click()
    await waitFor(() => !prefs.get('extensions.jadenseInZotero.jadenseMode', true), 'mode off before reconnect')
    authorized = false; toggle.click()
    await Zotero.Promise.delay(500)
    assert(prefs.get('extensions.jadenseInZotero.jadenseMode', true) === false, 'Old token enabled mode')
    toggle.click()
    authorized = true
    Zotero.Prefs.clear('extensions.jadenseInZotero.token')
    Zotero.Prefs.set('extensions.jadenseInZotero.token', originalToken)
    await Zotero.Promise.delay(200)
    assert(prefs.get('extensions.jadenseInZotero.jadenseMode', true) === false, 'Canceled activation resumed on reconnect')
    report.checks.push('mode-connect-cancel')
    authorized = false; toggle.click(); await Zotero.Promise.delay(200)
    Zotero.Prefs.clear('extensions.jadenseInZotero.token')
    await Zotero.Promise.delay(100)
    authorized = true; Zotero.Prefs.set('extensions.jadenseInZotero.token', originalToken)
    await waitFor(() => prefs.get('extensions.jadenseInZotero.jadenseMode', true) === true, 'pending mode after reconnect')
    report.checks.push('mode-old-token-needs-grant', 'mode-connect-completes-activation')
    await screenshot('jadense-mode-reconnected', manager)
  } finally { main.fetch = original }
}
