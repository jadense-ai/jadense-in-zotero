/** Real Zotero integration in a disposable profile. No real document data or OpenAlex calls. */
export async function verifyLineage({ Zotero, Services, Components, parent, reader, assert, waitFor, screenshot, report, language }) {
  const main = Zotero.getMainWindow()
  let onlineAttempts = 0
  const guard = {
    observe(subject) {
      const channel = subject.QueryInterface(Components.interfaces.nsIHttpChannel)
      if (channel.URI.host === 'api.openalex.org') {
        onlineAttempts++
        channel.cancel(Components.results.NS_ERROR_ABORT)
      }
    },
  }
  Services.obs.addObserver(guard, 'http-on-modify-request')
  const setPluginPref = async (key, value) => {
    if (Zotero.__jadenseSettingsStore?.status === 'ready') await Zotero.__jadenseSettingsStore.update(key, () => value)
    Zotero.Prefs.set(key, value, true)
  }
  await setPluginPref('extensions.jadenseInZotero.theme', 'light')
  const findDialog = () => {
    const windows = Services.wm.getEnumerator(null)
    while (windows.hasMoreElements()) {
      const candidate = windows.getNext()
      if (!candidate.closed && String(candidate.location?.href).startsWith('chrome://jadense-in-zotero/content/lineage.xhtml') &&
        candidate.document?.querySelector('[data-lineage-demo]')) return candidate
    }
    return null
  }
  const read = (win, selector) => win.document.querySelector(selector)
  const click = (win, selector) => {
    const e = read(win, selector)
    assert(e && !e.disabled, 'Missing or disabled lineage control ' + selector)
    e.click()
  }
  let win, managerWin
  try {
    // Opening the feature must work using the actual item menu, not an exported test-only hook.
    parent.setField('title', 'Synthetic local citation seed')
    parent.setField('DOI', '10.1234/jadense-lineage-isolated-test')
    await parent.saveTx()
    main.Zotero_Tabs.select('zotero-pane')
    await main.ZoteroPane.selectItems([parent.id])
    await main.ZoteroPane.buildItemContextMenu()
    const menu = main.document.getElementById('zotero-itemmenu')
    menu.openPopupAtScreen(120, 120, true)
    try {
      const grouped = main.document.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (grouped) grouped.open = true
      const command = await waitFor(() => [...menu.querySelectorAll('menuitem')].find(item =>
        /lineage/i.test(item.id + ' ' + item.getAttribute('data-l10n-id'))), 'native lineage item menu')
      await main.document.l10n.translateElements([command])
      const label = command.getAttribute('label') || ''
      assert(language === 'en-US' ? /citation lineage/i.test(label) : label.includes('沿波讨源'), 'Wrong native lineage menu label: ' + label)
      command.doCommand()
    } finally { menu.hidePopup() }
    win = await waitFor(findDialog, 'native independent citation lineage window')
    assert(!win.document.querySelector('#jadense-manager-shell'), 'Lineage should not be embedded in Workbench')
    assert(language === 'en-US' ? /citation lineage/i.test(win.document.title) : win.document.title.includes('沿波讨源'), 'Wrong independent lineage title')
    if (Services.appinfo.OS === 'WINNT') {
      assert(win.document.documentElement.getAttribute('customtitlebar') === 'true', 'Windows lineage window did not enable integrated customtitlebar')
      assert(!read(win, '#jadense-window-controls')?.hidden, 'Windows lineage window controls should be visible')
      report.checks.push('lineage-windows-integrated-titlebar')
    }
    click(win, '[data-lineage-view="list"]')
    await waitFor(() => read(win, '[data-lineage-list]')?.textContent.includes('Synthetic local citation seed'), 'local seed displayed offline')
    assert(onlineAttempts === 0, 'Opening a local seed sent an OpenAlex request')
    const seedDOI = '10.1234/jadense-lineage-isolated-test'
    const refDOI = '10.1234/jadense-lineage-reference-fixture'
    const refTitle = 'Synthetic imported reference'
    const oldFetch = win.fetch, oldConfirm = win.confirm
    let approved = false, calls = 0, confirmation = ''
    const work = (id, display_name, doi, publication_year, refs = []) => ({
      id: 'https://openalex.org/' + id, display_name, doi: 'https://doi.org/' + doi,
      publication_year, authorships: [{ author: { display_name: 'Synthetic Author' } }],
      referenced_works: refs.map(value => 'https://openalex.org/' + value), cited_by_count: 10,
    })
    const seed = work('W100', 'Synthetic remote seed copy', seedDOI, 2020, ['W101'])
    const reference = work('W101', refTitle, refDOI, 2006)
    const citer = work('W102', 'Synthetic subsequent paper', '10.1234/jadense-lineage-citer', 2024, ['W100'])
    try {
      win.confirm = text => { confirmation = text; return approved }
      win.fetch = async (url, options) => {
        const target = new win.URL(String(url))
        assert(target.origin === 'https://api.openalex.org' && target.pathname === '/works', 'Unexpected URL in mock citation request')
        assert(options.credentials === 'omit' && options.redirect === 'error', 'OpenAlex request exposed ambient credentials or allowed redirects')
        assert(!target.searchParams.has('search') && !target.searchParams.has('api_key'), 'Unexpected title or key in test request')
        calls++
        const filter = target.searchParams.get('filter') || ''
        const results = filter.startsWith('doi:') && filter.includes(seedDOI) ? [seed]
          : filter.startsWith('openalex:') && filter.includes('W101') ? [reference]
          : filter === 'cites:W100' ? [citer] : []
        return new win.Response(JSON.stringify({ results, meta: { count: results.length } }), { status: 200 })
      }
      const online = read(win, '[data-lineage-online]') || [...win.document.querySelectorAll('button')].find(b => /OpenAlex/.test(b.textContent))
      assert(online && !online.disabled, 'Online expansion action unavailable for a seed DOI')
      online.click()
      assert(/OpenAlex/.test(confirmation) && calls === 0, 'Cancelling privacy disclosure must make zero network requests')
      approved = true; online.click()
      await waitFor(() => calls >= 3 && read(win, '[data-lineage-list]')?.textContent.includes('Synthetic subsequent paper'), 'mock OpenAlex reference and citer')
      const refRow = [...read(win, '[data-lineage-list]').querySelectorAll('button[data-work-id]')].find(b => b.textContent === refTitle)
      assert(refRow, 'Imported-reference fixture did not appear')
      refRow.click()
      const importButton = read(win, '[data-lineage-import]') || [...win.document.querySelectorAll('button')].find(b => /导入所选|Import selected/.test(b.textContent))
      assert(importButton && !importButton.disabled, 'Import action unavailable')
      importButton.click()
      const findImported = async () => {
        const search = new Zotero.Search(); search.libraryID = Zotero.Libraries.userLibraryID
        search.addCondition('DOI', 'is', refDOI)
        return search.search()
      }
      const imported = await waitFor(async () => (await findImported())[0], 'synthetic imported paper in the Zotero database')
      assert((await findImported()).length === 1 && Zotero.Items.get(imported).getField('title') === refTitle, 'Imported title mismatched or duplicate created')
      // The graph view saves a real Zotero note with a local embedded thumbnail.
      const parentButton = [...read(win, '[data-lineage-list]').querySelectorAll('button[data-work-id]')].find(b => b.textContent === 'Synthetic local citation seed')
      assert(parentButton, 'Missing seed paper in list')
      parentButton.click()
      click(win, '[data-lineage-view="star"]')
      await waitFor(() => read(win, '[data-lineage-canvas]')?.dataset.lineagePaintedView === 'star' &&
        Number(read(win, '[data-lineage-canvas]')?.dataset.lineagePaintedCount) >= 3, 'painted online fixture for note')
      click(win, '[data-lineage-snapshot]')
      const savedNote = await waitFor(() => parent.getNotes().map(id => Zotero.Items.get(id)).find(note => /data-attachment-key=/.test(note.getNote())), 'native note with embedded PNG')
      const noteHTML = savedNote.getNote()
      const imageKey = noteHTML.match(/data-attachment-key="([A-Z0-9]{8})"/)?.[1]
      const image = imageKey && Zotero.Items.getByLibraryAndKey(parent.libraryID, imageKey)
      assert(image?.attachmentContentType === 'image/png' && noteHTML.includes(refTitle), 'Snapshot lacks local thumbnail or reference insight')
      click(win, '[data-lineage-view="list"]')
      report.checks.push('lineage-native-snapshot-with-embedded-png')
      const local = read(win, '[data-lineage-local]') || [...win.document.querySelectorAll('button')].find(b => /^(仅本地|Local only)$/.test(b.textContent))
      assert(local, 'Missing return-to-local action')
      local.click()
      await waitFor(() => read(win, '[data-lineage-list]')?.textContent.includes('Synthetic local citation seed') &&
        !read(win, '[data-lineage-list]')?.textContent.includes(refTitle), 'return to exclusively local seed data')
      report.checks.push('lineage-native-cancel-consent-no-request', 'lineage-native-mocked-openalex', 'lineage-native-paper-import')
    } finally { win.fetch = oldFetch; win.confirm = oldConfirm }
    click(win, '[data-lineage-demo]')
    await waitFor(() => read(win, '[data-lineage-list]')?.querySelectorAll('tbody tr').length > 2, 'offline demo includes multiple works')
    const pressView = (mode) => click(win, '[data-lineage-view="' + mode + '"]')
    let previousRaster = ''
    for (const mode of ['star', 'timeline']) {
      pressView(mode)
      previousRaster = await waitFor(() => {
        const canvas = read(win, '[data-lineage-canvas]')
        if (!canvas || canvas.dataset.lineagePaintedView !== mode || canvas.dataset.lineagePaintedCount !== '120' || canvas.width < 250 || canvas.height < 200 || canvas.getBoundingClientRect().width === 0) return null
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        let hash = 2166136261, marks = 0
        for (let i = 0; i < data.length; i += 116) {
          const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
          const background = (data[0] << 16) | (data[1] << 8) | data[2]
          if (rgb !== background || data[i + 3] !== data[3]) marks++
          hash = Math.imul(hash ^ rgb ^ data[i + 3], 16777619)
        }
        const signature = hash.toString(16)
        return marks > 85 && signature !== previousRaster ? signature : null
      }, 'fresh ' + mode + ' drawing with multiple marks and edges', 8000)
      ;(report.lineageRasters ??= {})[mode] = previousRaster
      const inspector = read(win, '#lineage-inspector')
      assert(inspector && inspector.scrollWidth <= inspector.clientWidth + 1, 'Inspector sidebar overflows horizontally in ' + mode)
      win.focus()
      await Zotero.Promise.delay(120)
      await screenshot('lineage-' + language + '-' + mode, win)
    }
    // Verify inspector sidebar collapse/expand toggle and zero horizontal overflow.
    const inspectorToggle = read(win, '[data-lineage-inspector-toggle]')
    assert(inspectorToggle, 'Missing inspector collapse toggle')
    inspectorToggle.click()
    await waitFor(() => read(win, '#lineage-inspector')?.hidden === true && read(win, '[data-lineage-splitter]')?.hidden === true, 'inspector collapsed cleanly')
    inspectorToggle.click()
    await waitFor(() => read(win, '#lineage-inspector')?.hidden === false && read(win, '[data-lineage-splitter]')?.hidden === false, 'inspector expanded cleanly')
    report.checks.push('lineage-inspector-collapse-and-no-overflow')
    // Verify modern filter popover, active chips, and Escape close in real Gecko.
    pressView('star')
    click(win, '[data-lineage-filter-trigger]')
    const popover = await waitFor(() => {
      const node = read(win, '[data-lineage-filter-popover]')
      return node && !node.hidden && node
    }, 'modern filter popover open')
    assert(!read(win, 'details'), 'Legacy <details> filter or OpenAlex form should be removed')
    assert(!read(win, 'input[type="password"]'), 'OpenAlex key input should not appear inline in Lineage window')
    popover.querySelector('[data-lineage-citation-preset="100"]').click()
    popover.querySelector('[data-lineage-year-preset="5y"]').click()
    popover.querySelector('[data-lineage-similar]').click()
    await waitFor(() => read(win, '[data-lineage-active-filters]')?.querySelectorAll('[data-lineage-filter-chip]').length === 3, 'active filter chips rendered')
    await Zotero.Promise.delay(150)
    await screenshot('lineage-' + language + '-filters', win)
    click(win, '[data-lineage-clear-filters]')
    await waitFor(() => read(win, '[data-lineage-count]')?.textContent.trim().startsWith('120'), 'clear filters restored all demo works')
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await waitFor(() => read(win, '[data-lineage-filter-popover]')?.hidden === true, 'Escape dismissed filter popover')
    report.checks.push('lineage-modern-filter-popover-and-chips')
    // Verify OpenAlex Settings deep-link opens Manager -> Feature settings -> Citation Lineage with API key guide.
    click(win, '[data-lineage-settings]')
    const findManager = () => {
      const windows = Services.wm.getEnumerator(null)
      while (windows.hasMoreElements()) {
        const candidate = windows.getNext()
        if (!candidate.closed && String(candidate.location?.href).startsWith('chrome://jadense-in-zotero/content/manager.xhtml')
          && candidate.document?.querySelector('[data-lineage-key-guide]')) return candidate
      }
      return null
    }
    managerWin = await waitFor(findManager, 'Manager opened from OpenAlex settings button', 10000)
    await waitFor(() => {
      const task = managerWin.document.querySelector('[data-settings-task="lineage"]')
      return task && !task.hidden && task.getBoundingClientRect().width > 0
    }, 'Manager focused Feature settings -> Citation Lineage')
    assert(managerWin.document.querySelector('[data-lineage-key-input]')?.value === '', 'OpenAlex key input must not prefill secrets')
    managerWin.focus()
    await Zotero.Promise.delay(150)
    await screenshot('lineage-' + language + '-settings', managerWin)
    const keyInput = managerWin.document.querySelector('[data-lineage-key-input]')
    keyInput.value = 'synthetic-smoke-openalex-key'
    keyInput.dispatchEvent(new managerWin.Event('input', { bubbles: true }))
    managerWin.document.querySelector('[data-lineage-key-save]').click()
    await waitFor(() => managerWin.document.querySelector('[data-lineage-key-badge]')?.dataset.configured === 'true', 'OpenAlex key saved in Gecko LoginManager')
    assert(keyInput.value === '', 'Saved key input must clear immediately')
    managerWin.document.querySelector('[data-lineage-key-forget]').click()
    await waitFor(() => managerWin.document.querySelector('[data-lineage-key-badge]')?.dataset.configured === 'false', 'OpenAlex key cleared in Gecko LoginManager')
    managerWin.close(); managerWin = null
    win.focus()
    report.checks.push('lineage-openalex-settings-and-guide')
    const timeline = read(win, '[data-lineage-view="timeline"]')
    timeline.focus(); timeline.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await waitFor(() => read(win, '[data-lineage-list]')?.getBoundingClientRect().width > 0, 'keyboard tab switching to list')
    assert(read(win, '[data-lineage-count]')?.textContent.trim(), 'Lineage has no accessible count or status')
    await Zotero.Promise.delay(80)
    await screenshot('lineage-' + language + '-list', win)
    win.resizeTo(760, 620)
    await setPluginPref('extensions.jadenseInZotero.fontSize', '20')
    await setPluginPref('extensions.jadenseInZotero.theme', 'dark')
    await waitFor(() => win.document.documentElement.dataset.theme === 'dark', 'lineage dark theme live update')
    await Zotero.Promise.delay(100)
    assert(win.document.documentElement.scrollWidth <= win.innerWidth + 2, 'Lineage viewport overflows at narrow width')
    await screenshot('lineage-' + language + '-narrow-dark', win)
    const pane = main.ZoteroPane
    const collection = new Zotero.Collection()
    collection.libraryID = Zotero.Libraries.userLibraryID
    collection.name = 'Synthetic Lineage Collection'
    await collection.saveTx()
    parent.addToCollection(collection.id)
    await parent.saveTx()
    await pane.collectionsView.selectByID('C' + collection.id)
    await pane.buildCollectionContextMenu()
    const collectionPopup = main.document.getElementById('zotero-collectionmenu')
    collectionPopup.openPopupAtScreen(120, 120, true)
    try {
      const grouped = collectionPopup.querySelector('[data-l10n-id="menu-custom-group-submenu"]')
      if (grouped) grouped.open = true
      const command = await waitFor(() => collectionPopup.querySelector('[data-l10n-id="jadense-in-zotero-menu-lineage-collection"]'), 'collection lineage command')
      assert(!command.disabled, 'Selected synthetic collection was not eligible')
      command.doCommand()
    } finally { collectionPopup.hidePopup() }
    assert(findDialog() === win, 'Collection entry opened a duplicate lineage window')
    await waitFor(() => read(win, '[data-lineage-list]')?.textContent.includes('Synthetic local citation seed'), 'collection contains the selected local seed')
    const tools = main.document.getElementById('menu_ToolsPopup')
    tools.openPopupAtScreen(120, 120, true)
    try {
      const group = await waitFor(() => tools.querySelector('[data-l10n-id="jadense-in-zotero-menu-main"]'), 'Jadense Tools submenu')
      group.open = true
      const command = await waitFor(() => tools.querySelector('[data-l10n-id="jadense-in-zotero-menu-lineage-tools"]'), 'Tools lineage command')
      command.doCommand()
    } finally { tools.hidePopup() }
    assert(findDialog() === win, 'Tools entry opened a duplicate lineage window')
    await waitFor(() => read(win, '[data-lineage-count]')?.textContent.trim().startsWith('0'), 'Tools starts with no seed')
    main.Zotero_Tabs.select(reader.tabID)
    const readerDoc = reader._iframeWindow.document
    const readerToggle = await waitFor(() => readerDoc.querySelector('.jadense-reader-actions-toggle'), 'reader actions toggle')
    readerToggle.click()
    const readerButton = await waitFor(() => readerDoc.querySelector('[data-jadense-lineage]'), 'Reader lineage action')
    readerButton.click()
    assert(findDialog() === win, 'Reader action opened a duplicate lineage window')
    await waitFor(() => read(win, '[data-lineage-list]')?.textContent.includes('Synthetic local citation seed'), 'Reader PDF routes to its parent paper')
    // Verify dense same-topic Time River & long-label sidebar without horizontal overflow in dark mode.
    await setPluginPref('extensions.jadenseInZotero.fontSize', '13')
    await setPluginPref('extensions.jadenseInZotero.theme', 'dark')
    win.resizeTo(1320, 820)
    await waitFor(() => win.document.documentElement.dataset.theme === 'dark' && win.innerWidth >= 1100, 'lineage wide dark dense check ready')
    const denseTopics = [
      'Optical measurement and interference technologies for broadband spectroscopy',
      'Helicobacter pylori-related gastroenterology and breath diagnostics',
      'Optical Network Technologies and Mid-Infrared Laser Sensing',
      'Solid State Laser Technologies',
    ]
    const denseNodes = Array.from({ length: 68 }, (_, i) => {
      const topic = i < 42 ? denseTopics[0] : i < 54 ? denseTopics[1] : i < 64 ? denseTopics[2] : denseTopics[3]
      const year = i < 42 ? 2004 + (i % 9) : 2002 + (i % 16)
      return {
        id: 'dense:' + i,
        title: `Frequency Comb Vernier Spectroscopy and Broadband High-Resolution Sensing Study ${i + 1}`,
        authors: ['Synthetic Researcher', 'Collaborator Name'],
        year,
        topic,
        citedBy: 20 + ((i * 83) % 420),
        seed: i === 18,
      }
    })
    const denseEdges = denseNodes.flatMap((node, i) => [1, 4].map(offset => ({
      source: node.id,
      target: denseNodes[(i + denseNodes.length - offset) % denseNodes.length].id,
      kind: 'cites',
      weight: 1,
    })))
    const pref = 'extensions.jadense-in-zotero.lineage.saved'
    Services.prefs.setStringPref(pref, JSON.stringify([{
      graph: { nodes: denseNodes, edges: denseEdges },
      ids: [],
      mode: 'timeline',
      search: '',
      min: '',
      max: '',
      demo: true,
      selected: [],
      savedAt: new Date().toISOString(),
    }]))
    click(win, '[data-lineage-demo]')
    click(win, '[data-lineage-save-session]')
    const denseSelect = read(win, '[data-lineage-sessions]')
    denseSelect.value = '1'
    denseSelect.dispatchEvent(new win.Event('change', { bubbles: true }))
    await waitFor(() => {
      const c = read(win, '[data-lineage-canvas]')
      return c?.dataset.lineagePaintedView === 'timeline' && c.dataset.lineagePaintedCount === '68'
    }, 'dense timeline fixture painted')
    const denseInspector = read(win, '#lineage-inspector')
    assert(denseInspector && denseInspector.scrollWidth <= denseInspector.clientWidth + 1, 'Dense long-label inspector overflows horizontally')
    win.focus()
    await Zotero.Promise.delay(140)
    await screenshot('lineage-' + language + '-timeline-dense-dark', win)
    report.checks.push('lineage-dense-timeline-dark-and-long-labels')

    // Restore a large synthetic session through the production UI, without any test-only product hook.
    click(win, '[data-lineage-demo]')
    click(win, '[data-lineage-view="star"]')
    click(win, '[data-lineage-save-session]')
    const raw = await waitFor(() => { const value = Services.prefs.getStringPref(pref, ''); return value.startsWith('[') && value }, 'saved session preference is observable')
    const saved = JSON.parse(raw)
    assert(saved[0].demo && saved[0].graph.nodes.length === 120, 'Expected initial offline session save')
    const n = 1500
    const nodes = Array.from({ length: n }, (_, i) => ({ id:'stress:' + i, title:'Synthetic layout work ' + i,
      authors:['Fixture Author'], year:1980 + (i%45), topic:'Topic ' + (i%4), citedBy:(i*57)%1000, seed:i%150===0 }))
    const edges=nodes.flatMap((node,i)=>[1,3,7,11].map(offset=>({source:node.id,target:nodes[(i+n-offset)%n].id,kind:'cites',weight:1})))
    Services.prefs.setStringPref(pref, JSON.stringify([{graph:{nodes,edges},ids:[],mode:'star',search:'',min:'',max:'',demo:true,selected:[],savedAt:new Date().toISOString()}]))
    click(win, '[data-lineage-save-session]')
    const menuSelect = read(win, '[data-lineage-sessions]')
    assert(menuSelect.options.length >= 3, 'Missing saved stress fixture option')
    menuSelect.value = '1'
    menuSelect.dispatchEvent(new win.Event('change', {bubbles:true}))
    const canvas = await waitFor(() => {
      const el=read(win,'[data-lineage-canvas]')
      return el?.dataset.lineagePaintedView==='star' && el.dataset.lineagePaintedCount === '1500' && el
    }, 'Zotero draws the 1,500-node restored session')
    const detail = canvas.getBoundingClientRect()
    // Sample the real renderer via its completion counter, not an inactive window's rAF cadence.
    // draw-ms is on-device canvas work; this harness does not measure compositor FPS.
    const draw = []
    for (let i=0;i<30;i++) {
      const before=canvas.dataset.lineageFrame
      canvas.dispatchEvent(new win.WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:detail.left+detail.width/2,clientY:detail.top+detail.height/2,deltaY:i%2?24:-24}))
      await waitFor(() => canvas.dataset.lineageFrame !== before && canvas.dataset.lineageQuality === 'interactive', 'large graph redraw after wheel zoom', 1200)
      draw.push(Number(canvas.dataset.lineageDrawMs))
    }
    await waitFor(() => canvas.dataset.lineageQuality === 'full', 'full graph detail restored after movement')
    assert(draw.every(value => Number.isFinite(value) && value > 0), 'Large graph generated invalid render timing')
    draw.sort((a,b)=>a-b)
    report.lineageLargeGraph = {nodes:n,edges:edges.length,interaction:'wheel zoom',viewport:[canvas.clientWidth,canvas.clientHeight],
      samples:draw.length,drawMedianMs:draw[Math.floor(draw.length/2)],drawP95Ms:draw[Math.floor(draw.length*.95)],compositorFpsMeasured:false}
    report.checks.push('lineage-native-1500-6000-zoom-redraw', 'lineage-native-session-save-and-restore')
    assert(onlineAttempts === 0, 'Native entry points sent an OpenAlex request before disclosure')
    report.checks.push('lineage-collection-tools-reader-entry', 'lineage-window-reuse')
    assert(onlineAttempts === 0, 'Local and demo sessions must not make OpenAlex requests')
    report.checks.push('lineage-native-item-menu', 'lineage-independent-window', 'lineage-native-three-views', 'lineage-keyboard-tabs', 'lineage-offline-no-openalex', 'lineage-native-narrow-dark')
  } finally {
    if (managerWin && !managerWin.closed) managerWin.close()
    if (win && !win.closed) win.close()
    Services.obs.removeObserver(guard, 'http-on-modify-request')
  }
}
