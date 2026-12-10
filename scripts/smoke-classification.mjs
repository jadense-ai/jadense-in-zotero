/** 隔离 Zotero profile 验证真实收藏夹读写；文本模型响应使用合成数据。 */
export async function verifyClassification({ Zotero, manager, assert, waitFor, screenshot, report, openClassification, assertNoManager, findManager }) {
  const libraryID = Zotero.Libraries.userLibraryID
  const makeFolder = async (name, parentID) => {
    const folder = new Zotero.Collection(); folder.libraryID = libraryID; folder.name = name
    if (parentID) folder.parentID = parentID
    await folder.saveTx(); return folder
  }
  const root = await makeFolder('Aerosol'), child = await makeFolder('反演', root.id), target = await makeFolder('AERONET', child.id), outside = await makeFolder('待读 / 待核对')
  const papers = []
  for (const title of ['Accuracy assessment of aerosol optical properties retrieved from Aerosol Robotic Network (AERONET) Sun and sky radiance measurements', 'On the general theory of control systems']) {
    const item = new Zotero.Item('journalArticle'); item.libraryID = libraryID; item.setField('title', title); item.setField('abstractNote', 'Synthetic classification smoke abstract')
    item.setCollections([outside.id]); await item.saveTx(); papers.push(item)
  }
  let doc = manager.document
  const byokPref = 'extensions.jadenseInZotero.byokConfig', modelPref = 'extensions.jadenseInZotero.aiModelSettings'
  const previousByok = Zotero.Prefs.get(byokPref), previousModels = Zotero.Prefs.get(modelPref, true)
  const baseUrl = 'https://classification-fixture.invalid/v1'
  const setChatModel = chat => Zotero.Prefs.set(modelPref, JSON.stringify({ ...JSON.parse(previousModels || '{}'), version: 1, models: { ...JSON.parse(previousModels || '{}').models, chat } }), true)
  let originalFetch = manager.fetch
  let calls = 0, mode = 'success'
  const fetcher = async (url, init) => {
    if (String(url) !== `${baseUrl}/chat/completions`) return originalFetch.call(manager, url, init)
    calls++
    const body = JSON.parse(init.body)
    const { paper, candidates } = JSON.parse(body.messages[0].content.split('\n')[1])
    assert(body.model === 'classification-fixture' && body.response_format.type === 'json_schema', 'Wrong classification text model or response contract')
    assert(Object.keys(paper).sort().join() === 'abstract,tags,title' && candidates.every(candidate => Object.keys(candidate).sort().join() === 'id,path'), 'Internal item or collection data leaked into model prompt')
    if (mode === 'error') return new manager.Response('synthetic private body', { status: 401 })
    const choice = paper.title.startsWith('Accuracy') ? `collection_${target.id}` : 'none'
    const content = JSON.stringify({ choice, confidence: .7 })
    return new manager.Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\n`)
  }
  const open = async () => {
    manager = await openClassification(papers.map(paper => paper.id))
    if (manager.fetch !== fetcher) originalFetch = manager.fetch
    manager.fetch = fetcher; doc = manager.document
  }
  try {
    Zotero.Prefs.set(byokPref, JSON.stringify({
      version: 2, activeProviderId: 'classification', activeModelId: 'classification',
      providers: [{ id: 'classification', name: 'Classification fixture', protocol: 'openai-chat-completions', baseUrl, apiKey: 'synthetic' }],
      models: [{ id: 'classification', providerId: 'classification', model: 'classification-fixture', maxOutputTokens: 2048 }],
    }))
    setChatModel({ route: 'byok', modelId: 'classification' })
    doc.getElementById('jadense-manager-nav-settings').click()
    doc.getElementById('jadense-settings-tab-features').click()
    const modelTrigger = await waitFor(() => {
      const trigger = doc.querySelector('#jadense-feature-chat-model .jdx-select-trigger')
      return trigger && !trigger.disabled && trigger
    }, 'Chat model selector ready')
    doc.querySelector('[data-settings-target="organization"]').click()
    manager.focus()
    const configureChat = doc.querySelector('[data-feature-group="classification"] button')
    assert(configureChat && !configureChat.disabled, 'Missing classification Chat model settings button')
    configureChat.click()
    assert(!doc.querySelector('[data-settings-task="chat"]').hidden, 'Library organization did not open the Chat model settings')
    await waitFor(() => doc.activeElement === modelTrigger, 'Chat model focus')
    manager.close()
    await waitFor(() => manager.closed, 'settings workbench closed')
    await open(); assertNoManager()
    const dialog = await waitFor(() => doc.querySelector('#jadense-classification-dialog'), 'classification window')
    assert(!doc.querySelector('#jadense-manager-shell'), 'Classification is not independent')
    await waitFor(() => [...dialog.querySelectorAll('.jdx-classification-folders label')].some(label => label.textContent.includes('AERONET')), 'nested collections')
    assert(dialog.textContent.includes('Aerosol'), 'Nested collection root missing')
    const assertFooter = () => {
      const footer = dialog.querySelector('.jdx-classification-footer').getBoundingClientRect()
      assert(footer.top >= 0 && footer.right <= manager.innerWidth + 1 && footer.bottom <= manager.innerHeight + 1, 'Actions overflow the window')
    }
    const footerButtons = () => [...dialog.querySelectorAll('.jdx-classification-footer button')]
    assertFooter()
    await screenshot('classification-choose', manager)
    const generate = () => {
      const button = footerButtons()[2]
      assert(button && !button.disabled, 'Generate button missing or disabled'); button.click()
    }
    generate()
    await waitFor(() => dialog.querySelectorAll('tbody tr').length === 2 && !footerButtons()[3]?.disabled, 'classification preview')
    assert(papers[0].getCollections().join() === String(outside.id), 'Preview wrote memberships')
    assert(dialog.querySelectorAll('tbody input:checked').length === 1, 'No-match selected by default')
    await screenshot('classification-preview', manager)
    const previousTheme = Zotero.Prefs.get('extensions.jadenseInZotero.theme', true)
    const previousSize = [manager.outerWidth, manager.outerHeight]
    manager.resizeTo(800, 660)
    await Zotero.Promise.delay(120)
    const bounds = dialog.getBoundingClientRect()
    assert(bounds.left >= 0 && bounds.top >= 0 && bounds.right <= manager.innerWidth + 1 && bounds.bottom <= manager.innerHeight + 1, 'Narrow classification dialog overflows viewport')
    await screenshot('classification-narrow', manager)
    assertFooter()
    manager.resizeTo(720, 500)
    await Zotero.Promise.delay(120)
    assertFooter()
    await screenshot('classification-small', manager)
    manager.resizeTo(...previousSize)
    Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
    await waitFor(() => doc.documentElement.dataset.theme === 'light', 'classification light theme')
    await screenshot('classification-light', manager)
    assertFooter()
    Zotero.Prefs.set('extensions.jadenseInZotero.theme', previousTheme || 'system', true)
    footerButtons()[3].click()
    await waitFor(() => !dialog.querySelector('.jdx-classification-complete').hidden, 'classification apply')
    assert(papers[0].getCollections().includes(target.id) && papers[0].getCollections().includes(outside.id), 'Add classification lost existing membership')
    assert(!papers[1].getCollections().includes(target.id), 'Unmatched paper changed')
    await screenshot('classification-complete', manager)
    await open(); assertNoManager()
    mode = 'error'; const beforeError = calls; generate()
    await waitFor(() => dialog.textContent.includes('401'), 'provider error')
    assert(calls === beforeError + 1, 'Error continued dispatch')
    await screenshot('classification-error', manager)
    footerButtons()[0].click()
    assert(!dialog.querySelector('.jdx-classification-choose').hidden, 'Back did not restore selection')
    setChatModel({ route: 'jadense' })
    const beforeGuide = calls; generate()
    assert(dialog.querySelector('dialog').open && calls === beforeGuide, 'Missing model should guide without a request')
    await screenshot('classification-model-guide', manager)
    dialog.querySelectorAll('dialog button')[0].click()
    assert(!dialog.querySelector('dialog').open, 'Guide cancel failed')
    generate()
    dialog.querySelectorAll('dialog button')[1].click()
    const settingsManager = await waitFor(() => findManager()?.receiveJadenseContext && findManager(), 'Workbench opened from missing-model guide')
    const settingsDoc = settingsManager.document
    await waitFor(() => settingsDoc.activeElement?.closest('#jadense-feature-chat-model'), 'Chat model focused from missing-model guide')
    assert(!dialog.querySelector('dialog').open && !settingsDoc.querySelector('[data-settings-task="chat"]').hidden, 'Guide did not open the Chat model settings')
    report.checks.push('classification-chat-model-settings', 'classification-native-nested-folders', 'classification-preview-no-write', 'classification-native-add-preserves-existing', 'classification-unmatched-unchanged', 'classification-steps-back-complete', 'classification-missing-model-guide', 'classification-guide-opens-chat-model', 'classification-provider-error-contained', 'classification-narrow-viewport', 'classification-native-menu-independent-window')
  } finally {
    manager.fetch = originalFetch
    if (previousByok === undefined) Zotero.Prefs.clear(byokPref); else Zotero.Prefs.set(byokPref, previousByok)
    if (previousModels === undefined) Zotero.Prefs.clear(modelPref, true); else Zotero.Prefs.set(modelPref, previousModels, true)
  }
}
