/* global Services, PathUtils, IOUtils */
import { verifySimpleReadingSize } from './smoke-translation-size.mjs'
/** 隔离宿主简阅检查；缺私有 API 时只证明降级，不冒充完整 SDT 验收。 */
export async function verifySimpleReading({ Zotero, reader, assert, waitFor, screenshot, report, config }) {
  const doc = reader._iframeWindow.document, internal = reader._internalReader
  const button = await waitFor(() => doc.querySelector('[data-jadense-simple-reading]'), 'simple reading entry')
  report.simpleReading = { version: Zotero.version, setReadingMode: typeof internal._setReadingMode, loadSDT: typeof internal._loadSDT, getSDTReader: typeof internal.getSDTReader }
  const nativePDF = internal._primaryView._iframeWindow.PDFViewerApplication.pdfViewer
  const before = nativePDF.container.scrollTop
  button.click()
  if (typeof internal._setReadingMode !== 'function') {
    await waitFor(() => doc.querySelector('.jdx-toast'), 'unavailable reading feedback')
    assert(!doc.querySelector('.jdx-simple-reading'), 'Unsupported reading mode modified the PDF layout')
    assert(internal._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.container.scrollTop === before, 'Unsupported reading mode moved the PDF')
    assert(doc.querySelector('[data-jadense-pdf-mode="compare"]'), 'Existing bilingual PDF entry disappeared')
    report.checks.push('simple-reading-capability-fallback-no-layout-change')
    await screenshot('simple-reading-unavailable')
    return
  }
  const panel = await waitFor(() => doc.querySelector('.jdx-simple-reading'), 'native simple reading panel', 120000)
  try { await waitFor(() => panel.querySelector('iframe')?.contentDocument?.querySelector('#sdt-content') || !panel.isConnected, 'native mirrored structure', 15000) }
  catch (error) { throw new Error(String(error) + ' panel=' + panel.outerHTML.slice(0, 500) + ' controls=' + panel.textContent.slice(-800) + ' frame=' + panel.querySelector('iframe')?.contentDocument?.documentElement?.outerHTML.slice(0, 500) + ' feedback=' + doc.body.textContent.slice(-800)) }
  assert(panel.isConnected, 'Reading panel closed during initialization: ' + doc.body.textContent.slice(-2000))
  const pdf = internal._primaryView._iframeWindow.PDFViewerApplication.pdfViewer
  const pdfFrame = internal._primaryView._iframeWindow.frameElement
  let mirror = panel.querySelector('iframe').contentDocument.querySelector('#sdt-content')
  assert(mirror.querySelectorAll('[data-ref-path]').length > 0 && pdfFrame.getBoundingClientRect().width > 0, 'PDF and extracted HTML are not both available')
  const mirrorDoc = panel.querySelector('iframe').contentDocument
  const mirrorBody = mirrorDoc.body, viewport = mirrorDoc.documentElement.clientWidth
  const bodyBounds = mirrorBody.getBoundingClientRect()
  assert(bodyBounds.left >= -1 && bodyBounds.right <= viewport + 1, 'Reading content overflows its pane')
  const originalScale = pdf.currentScaleValue, firstBlock = mirror.querySelector('[data-ref-path]')
  const initialHeight = firstBlock?.getBoundingClientRect().height ?? 0
  pdf.currentScale = pdf.currentScale * 1.5
  await waitFor(() => Math.abs(Number(mirrorDoc.documentElement.style.getPropertyValue('--scale')) - 1.5) < .02, 'reading zoom follows PDF zoom')
  assert(firstBlock?.getBoundingClientRect().height > initialHeight * 1.2, 'Reading text did not grow with PDF zoom')
  await screenshot('simple-reading-zoomed')
  pdf.currentScaleValue = originalScale
  await waitFor(() => Math.abs(Number(mirrorDoc.documentElement.style.getPropertyValue('--scale')) - 1) < .02, 'reading zoom restores with PDF zoom')
  report.checks.push('simple-reading-centered-and-zoom-synchronized')
  assert(!internal._state?.primaryReadingModeEnabled, 'Simple reading left the native SDT view in place of the PDF')
  assert(!Zotero.__jadenseSimpleReading.list().length, 'Opening reading mode created a translation task')
  const main = Zotero.getMainWindow(), previousFetch = main.fetch
  let requests = 0
  const contextToggle = panel.querySelectorAll('.jdx-simple-tools > .jdx-icon-action')[1]
  contextToggle.click()
  const contextInput = panel.querySelector('[data-reading-budget="simple"]')
  assert(contextInput && (contextInput.value === '' || contextInput.value === '131072')
    && !panel.querySelector('.jdx-simple-menu').hidden,
  'Reading context default or settings opening failed')
  const budgetSetting = () => {
    const key = 'extensions.jadenseInZotero.readingTranslationBudgets'
    const store = Zotero.__jadenseSettingsStore
    const raw = store?.status === 'ready' && store.managed(key) ? store.read(key) : Zotero.Prefs.get(key, true)
    try { return JSON.parse(String(raw ?? '{}')) } catch { return {} }
  }
  contextInput.value = '65536'; contextInput.dispatchEvent(new doc.defaultView.Event('change'))
  await waitFor(() => budgetSetting().simple === 65536, 'Reading context edit persistence')
  await screenshot('simple-reading-context-settings')
  contextInput.value = '131072'; contextInput.dispatchEvent(new doc.defaultView.Event('change'))
  panel.querySelector('.jdx-simple-menu').dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert(panel.querySelector('.jdx-simple-menu').hidden && !Zotero.__jadenseSimpleReading.list().length, 'Settings failed to close or started translation')
  report.checks.push('simple-reading-context-default-edit-no-request')
  const translationInterfaceKey = 'extensions.jadenseInZotero.fullTranslationInterface'
  const translationInterface = JSON.stringify({ kind: config.pdfAI ? 'ai' : 'machine', service: 'google' })
  const settingsStore = Zotero.__jadenseSettingsStore
  if (settingsStore?.status === 'ready' && settingsStore.managed(translationInterfaceKey)) await settingsStore.setMany([{ key: translationInterfaceKey, value: translationInterface }])
  else Zotero.Prefs.set(translationInterfaceKey, translationInterface, true)
  main.fetch = async (url, options) => {
    if (config.pdfAI && options?.method === 'POST' && /\/v1\/chat\/completions$/u.test(String(url))) {
      const body = JSON.parse(options.body), prompt = body.messages.map(message => typeof message.content === 'string' ? message.content : '').join('')
      const rows = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1))
      assert(rows.every((row, index) => row.id === String(index + 1)), 'Model saw native IDs instead of batch numbers')
      requests++; await Zotero.Promise.delay(300)
      const output = rows.map(row => JSON.stringify({ [row.id]: row.text.replace(/[A-Za-z][A-Za-z ,.-]+/gu, '模拟译文') })).join('\n')
      return new main.Response(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'synthetic' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: output }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    }
    if (!String(url).startsWith('https://translate.google.com/')) return previousFetch.call(main, url, options)
    requests++
    await Zotero.Promise.delay(80)
    const input = new URL(String(url)).searchParams.get('q')
    const output = input.split(/(⟦[^⟧]+⟧)/u).map(part => part.startsWith('⟦') ? part : part.replace(/[A-Za-z][A-Za-z ,.-]+/gu, '模拟译文')).join('')
    return new main.Response(`<div class="result-container">${output.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`, { headers: { 'Content-Type': 'text/html' } })
  }
  const translateButton = root => root.querySelector('.jdx-simple-task')
  const closeButton = root => [...root.querySelectorAll('.jdx-simple-tools > button')].at(-1)
  const viewOption = (root, index) => root.querySelectorAll('.jdx-simple-view [role="option"]')[index]
  const languageButton = (root, index) => root.querySelectorAll('.jdx-simple-language button')[index]
  try {
    await waitFor(() => panel.querySelector('.jdx-simple-status-toggle')?.dataset.state === 'idle', 'ready PDF and HTML reading state')
    assert(viewOption(panel, 1)?.getAttribute('aria-disabled') === 'false', 'Untranslated HTML comparison is unavailable')
    assert(viewOption(panel, 2)?.getAttribute('aria-disabled') === 'false', 'Untranslated HTML single view is unavailable')
    assert(viewOption(panel, 3)?.getAttribute('aria-disabled') === 'false', 'Untranslated HTML separate view is unavailable')
    assert(languageButton(panel, 1)?.disabled, 'Translation language became selectable without translated text')
    assert(!panel.querySelector('iframe').hidden && mirror.textContent, 'Untranslated HTML is hidden')
    const viewTrigger = panel.querySelector('.jdx-simple-view .jdx-select-trigger')
    viewTrigger.click()
    assert(panel.querySelector('.jdx-simple-view').dataset.open === 'true', 'Reading view selector did not open')
    await screenshot('simple-reading-view-options')
    viewTrigger.click()
    await screenshot('simple-reading-empty')
    report.checks.push('simple-reading-empty-translation-gated')
    translateButton(panel).click()
    await waitFor(() => Zotero.__jadenseSimpleReading.list()[0]?.status === 'complete', 'simulated reading translation', 180000)
    await waitFor(() => mirror.textContent.includes('模拟译文'), 'incremental translated text')
    await verifySimpleReadingSize({ Zotero, reader, panel, assert, waitFor, screenshot, report })
    assert(!languageButton(panel, 1).disabled, 'Translation language remained disabled after output')
    const requestsBeforeLanguage = requests
    languageButton(panel, 0).click()
    await waitFor(() => panel.querySelector('iframe').contentDocument.querySelector('#sdt-content')?.textContent.includes('Our method'), 'original HTML language')
    assert(!panel.querySelector('iframe').contentDocument.querySelector('#sdt-content').textContent.includes('模拟译文'), 'Original HTML language retained translated text')
    await screenshot('simple-reading-original-html')
    languageButton(panel, 1).click()
    await waitFor(() => panel.querySelector('iframe').contentDocument.querySelector('#sdt-content')?.textContent.includes('模拟译文'), 'translated HTML language')
    assert(requests === requestsBeforeLanguage, 'Switching HTML language sent a translation request')
    viewTrigger.click(); await screenshot('simple-reading-translated-language-option'); viewTrigger.click()
    mirror = panel.querySelector('iframe').contentDocument.querySelector('#sdt-content')
    assert(!pdfFrame.contentDocument?.body.textContent.includes('模拟译文'), 'Translation mutated native PDF')
    assert(viewOption(panel, 1)?.getAttribute('aria-disabled') === 'false', 'Translated comparison must be enabled')
    assert(!mirror.querySelector('[data-jdx-reading-status]'), 'Completed translation retained missing labels')
    assert(requests > 0 && requests < Zotero.__jadenseSimpleReading.list()[0].total, 'Small blocks were not batched')
    report.simpleReading.simulated = { requests, ...Zotero.__jadenseSimpleReading.list()[0].metrics }
    const search = panel.querySelector('input[type=search]'); search.value = '模拟译文'; panel.querySelector('.jdx-simple-search button').click()
    assert(panel.querySelector('iframe').contentWindow.getSelection().toString().includes('模拟译文'), 'Translated text is not searchable/selectable')
    viewOption(panel, 2).click(); assert(pdfFrame.style.visibility === 'hidden', 'Single HTML view did not hide PDF')
    viewOption(panel, 1).click()
    const layoutFacts = () => { const a = pdfFrame, b = panel.querySelector('iframe'); return { original: { width: a.getBoundingClientRect().width, x: a.getBoundingClientRect().x, style: a.getAttribute('style') }, mirror: { width: b.getBoundingClientRect().width, x: b.getBoundingClientRect().x, hidden: b.hidden, display: reader._iframeWindow.getComputedStyle(b).display, style: b.getAttribute('style') }, width: panel.getBoundingClientRect().width } }
    report.simpleReading.compareLayout = layoutFacts()
    assert(report.simpleReading.compareLayout.mirror.width > 0, 'Comparison translation has no layout width')
    const sidebar = main.ZoteroContextPane, previousCollapsed = sidebar?.collapsed
    if (sidebar) {
      const contextPane = main.document.getElementById('zotero-context-pane')
      const previousStyle = contextPane?.getAttribute('style')
      const pageBefore = pdf.currentPageNumber
      sidebar.collapsed = true
      const wide = pdfFrame.getBoundingClientRect().width
      sidebar.collapsed = false
      await waitFor(() => pdfFrame.getBoundingClientRect().width < wide - 20, 'simple reading sidebar expands')
      if (contextPane) {
        const narrow = pdfFrame.getBoundingClientRect().width
        const width = contextPane.getBoundingClientRect().width
        contextPane.style.setProperty('min-width', `${width + 80}px`, 'important')
        await waitFor(() => pdfFrame.getBoundingClientRect().width < narrow - 30, 'simple reading sidebar width adjusts')
        if (previousStyle === null) contextPane.removeAttribute('style'); else contextPane.setAttribute('style', previousStyle)
      }
      sidebar.collapsed = true
      await waitFor(() => pdfFrame.getBoundingClientRect().width >= wide - 2, 'simple reading sidebar closes')
      assert(pdf.currentPageNumber === pageBefore, 'Sidebar resizing moved the original PDF page')
      if (/^(auto|page-width|page-fit|page-height)$/u.test(pdf.currentScaleValue)) {
        const page = pdf.getPageView(pdf.currentPageNumber - 1).div
        assert(page.getBoundingClientRect().width <= pdf.container.clientWidth + 4, 'Original PDF did not refit after sidebar closed')
      }
      sidebar.collapsed = previousCollapsed
      report.checks.push('simple-reading-sidebar-open-close-refit')
    }
    mirror.querySelector('.sdt-source-crop')?.scrollIntoView()
    try { await waitFor(() => [...mirror.querySelectorAll('.sdt-source-crop img')].some(img => img.naturalWidth > 0), 'translated native crop', 15000) }
    catch (error) { throw new Error(String(error) + ' ' + JSON.stringify([...mirror.querySelectorAll('.sdt-source-crop')].map(figure => ({ state: figure.dataset.sourceCropState, error: figure.dataset.jdxCropError, html: figure.outerHTML.slice(0, 600) })))) }
    viewOption(panel, 3).click()
    const detached = await waitFor(() => { const windows = Services.wm.getEnumerator(null); while (windows.hasMoreElements()) { const candidate = windows.getNext(); if (!candidate.closed && candidate.document.getElementById('translation-host')?.contentDocument?.querySelector('.jdx-simple-reading')) return candidate }; return null }, 'separate reading window').catch(error => { throw new Error(`${error}; status=${panel.querySelector('.jdx-simple-status')?.textContent}; toggle=${panel.querySelector('.jdx-simple-status-toggle')?.textContent}; option=${viewOption(panel, 3)?.outerHTML}`) })
    const detachedFrame = await waitFor(() => detached.document.getElementById('translation-host')?.contentDocument?.querySelector('iframe'), 'separate reading iframe')
    await waitFor(() => detachedFrame.contentDocument?.body.textContent.includes('模拟译文'), 'separate translated text')
    await verifySimpleReadingSize({ Zotero, reader, panel: detachedFrame.closest('.jdx-simple-reading'), detached, assert, waitFor, screenshot, report })
    await screenshot('simple-reading-detached', detached)
    detached.close()
    await waitFor(() => panel.querySelector('iframe')?.contentDocument?.body.textContent.includes('模拟译文'), 'return to compare')
    await Zotero.Promise.delay(200)
    panel.querySelector('iframe').contentDocument.querySelector('.sdt-source-crop')?.scrollIntoView()
    await waitFor(() => [...panel.querySelector('iframe').contentDocument.querySelectorAll('.sdt-source-crop img')].some(img => img.naturalWidth > 0), 'returned native crop', 20000)
    report.simpleReading.returnLayout = layoutFacts()
    assert(report.simpleReading.returnLayout.mirror.width > 0, 'Returning from separate window hid the translation')
    await screenshot('simple-reading-translated')
    const translatedWindow = panel.querySelector('iframe').contentWindow
    translatedWindow.dispatchEvent(new translatedWindow.Event('wheel'))
    translatedWindow.scrollTo(0, translatedWindow.document.body.scrollHeight)
    await Zotero.Promise.delay(250)
    assert(pdf.container.scrollTop > 0, 'Page-linked scrolling did not move the PDF')
    panel.querySelector('.jdx-simple-menu .jdx-simple-group button[aria-pressed]').click()
    const sourceY = pdf.container.scrollTop
    translatedWindow.scrollTo(0, 0); await Zotero.Promise.delay(250)
    assert(Math.abs(pdf.container.scrollTop - sourceY) < 2, 'Independent scrolling moved the PDF')
    // Windows 主窗最小宽度可能拦截 resizeTo；直接限制 Reader frame，并断言实际视口。
    const readerFrame = reader._iframe
    assert(readerFrame, 'Reader frame is unavailable for narrow viewport verification')
    const frameStyle = readerFrame.getAttribute('style')
    try {
      readerFrame.style.cssText += ';width:520px!important;min-width:0!important;max-width:520px!important;flex:none!important'
      await waitFor(() => reader._iframeWindow.innerWidth <= 520, 'actual narrow reader viewport')
      await Zotero.Promise.delay(250)
      assert(panel.scrollWidth <= panel.clientWidth + 2, 'Reading controls overflow the narrow window')
      await screenshot('simple-reading-narrow')
      panel.style.setProperty('--jdx-font-scale', '1.5')
      readerFrame.style.cssText += ';width:320px!important;max-width:320px!important'
      await waitFor(() => reader._iframeWindow.innerWidth <= 320, 'actual 320px reader viewport')
      await Zotero.Promise.delay(250)
      assert(panel.scrollWidth <= panel.clientWidth + 2, 'Reading controls overflow at 320px and 150% font size')
      const focus = panel.querySelector('.jdx-simple-view .jdx-select-trigger'); focus.focus()
      assert(doc.activeElement === focus, 'Reading view button cannot receive keyboard focus')
      await screenshot('simple-reading-320-scaled')
      contextToggle.click()
      const settings = panel.querySelector('.jdx-simple-menu')
      assert(!settings.hidden && settings.scrollWidth <= settings.clientWidth + 2, 'Reading context settings overflow narrow scaled window')
      await screenshot('simple-reading-context-320-scaled')
      settings.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      panel.style.removeProperty('--jdx-font-scale')
    } finally { if (frameStyle === null) readerFrame.removeAttribute('style'); else readerFrame.setAttribute('style', frameStyle) }
    const count = requests
    closeButton(panel).click(); await waitFor(() => !doc.querySelector('.jdx-simple-reading'), 'close translated reading')
    button.click()
    const reopened = await waitFor(() => { const p = doc.querySelector('.jdx-simple-reading'); return p?.querySelector('iframe')?.contentDocument?.body.textContent.includes('模拟译文') ? p : null }, 'cached reading')
    assert(reopened.querySelector('[data-simple-reading-font-scale]')?.value === '160', 'Reopened simple reading lost text size')
    assert(requests === count, 'Cache reopen contacted translation service')
    closeButton(reopened).click(); await waitFor(() => !doc.querySelector('.jdx-simple-reading'), 'close cached reading')
    button.click(); await waitFor(() => doc.querySelector('.jdx-simple-reading'), 'reopen reading theme checks')
    report.checks.push('simple-reading-simulated-batching-search-selection-single-multiscreen-cache')
  } finally { main.fetch = previousFetch }
  const themeBackgrounds = {}
  for (const theme of ['light', 'dark']) {
    const themeKey = 'extensions.jadenseInZotero.theme'
    if (Zotero.__jadenseSettingsStore?.status === 'ready' && Zotero.__jadenseSettingsStore.managed(themeKey)) await Zotero.__jadenseSettingsStore.setMany([{ key: themeKey, value: theme }])
    else Zotero.Prefs.set(themeKey, theme, true)
    await waitFor(() => {
      const mirrorDocument = doc.querySelector('.jdx-simple-reading iframe')?.contentDocument
      const mirrorWindow = mirrorDocument?.defaultView
      if (mirrorDocument?.documentElement.dataset.colorScheme !== theme) return false
      themeBackgrounds[theme] = mirrorWindow?.getComputedStyle(mirrorDocument.documentElement).backgroundColor
      return Boolean(themeBackgrounds[theme])
    }, `reading HTML ${theme} theme`)
    await screenshot(`simple-reading-${theme}`)
  }
  assert(themeBackgrounds.light !== themeBackgrounds.dark, 'Light and dark reading themes used identical backgrounds')
  const close = closeButton(doc.querySelector('.jdx-simple-reading'))
  close.click(); await waitFor(() => !doc.querySelector('.jdx-simple-reading'), 'close simple reading')
  await waitFor(() => internal._primaryView._iframeWindow.PDFViewerApplication.pdfViewer.container.scrollTop === before, 'Reading mode did not restore PDF location')
  // 缺 SDT 只影响该入口；用宿主能力接缝制造缺失，不安装 OCR 或版面引擎。
  const loadSDT = internal._loadSDT
  internal._loadSDT = async () => null
  try {
    button.click()
    await waitFor(() => doc.querySelector('.jdx-toast'), 'missing SDT feedback').catch(error => { throw new Error(`${error}; panel=${Boolean(doc.querySelector('.jdx-simple-reading'))}; feedback=${doc.body.textContent.slice(-1800)}`) })
    assert(!doc.querySelector('.jdx-simple-reading'), 'Missing SDT left a reading panel')
  } finally { internal._loadSDT = loadSDT }
  // 对照 PDF 任务接缝不执行服务，只验两个真实阅读视图的布局互斥和恢复。
  const originalPDFJobs = Zotero.__jadensePDFTranslationJobs
  Zotero.__jadensePDFTranslationJobs = { subscribe: () => () => {}, get: () => undefined, openOrStart: async () => { throw new Error('Synthetic PDF start failure') }, isActive: () => false, stop() {} }
  try {
    button.click(); await waitFor(() => doc.querySelector('.jdx-simple-reading iframe')?.contentDocument?.querySelector('#sdt-content'), 'reading before PDF compare')
    doc.querySelector('[data-jadense-pdf-mode="compare"]').click()
    await waitFor(() => doc.querySelector('.jdx-pdf-translation') && !doc.querySelector('.jdx-simple-reading'), 'PDF comparison replaces simple reading')
    assert(pdfFrame.getBoundingClientRect().width > 0 && doc.defaultView.getComputedStyle(pdfFrame).display !== 'none' && doc.defaultView.getComputedStyle(pdfFrame).visibility !== 'hidden', 'Switching to PDF comparison hid the original PDF')
    assert(pdfFrame.contentDocument?.body.textContent.includes('Our method'), 'Switching to PDF comparison lost the original PDF contents')
    button.click()
    await waitFor(() => doc.querySelector('.jdx-simple-reading iframe')?.contentDocument?.querySelector('#sdt-content') && !doc.querySelector('.jdx-pdf-translation'), 'simple reading replaces PDF comparison')
    closeButton(doc.querySelector('.jdx-simple-reading')).click()
  } finally { Zotero.__jadensePDFTranslationJobs = originalPDFJobs }
  report.checks.push('simple-reading-linked-independent-narrow-missing-sdt-and-pdf-exclusion')
  report.checks.push('simple-reading-native-structure-zero-requests-and-restore')
  // 在第一个 Reader 顶栏仍处于读取状态时关闭标签，第二个 PDF 必须独立完成初始化。
  await waitFor(() => !doc.querySelector('.jdx-simple-reading'), 'reading view closed before interrupted open')
  const jobs = Zotero.__jadenseSimpleReading, originalLoad = jobs.load
  jobs.load = () => new Promise(() => {})
  try {
    button.click()
    await waitFor(() => doc.querySelector('.jdx-simple-reading') && doc.querySelector('.jdx-simple-task')?.disabled === true, 'interrupted reading loading toolbar')
    reader.close()
  } finally { jobs.load = originalLoad }
  const second = await Zotero.Attachments.importFromFile({ file: config.pdfPath, parentItemID: Zotero.Items.get(reader.itemID).parentItemID, contentType: 'application/pdf' })
  const nextReader = await Zotero.Reader.open(second.id)
  await nextReader._initPromise
  await nextReader._internalReader._primaryView.initializedPromise
  const nextDoc = nextReader._iframeWindow.document
  const nextButton = await waitFor(() => nextDoc.querySelector('[data-jadense-simple-reading]'), 'second PDF reading entry')
  nextButton.click()
  await waitFor(() => nextDoc.querySelector('.jdx-simple-status-toggle')?.dataset.state === 'idle', 'second PDF reading ready')
  report.checks.push('simple-reading-close-during-loading-next-pdf-ready')
}

/** 两篇真实 PDF 的关闭/切换时序；只验初始化，不发送翻译请求。 */
export async function verifySimpleReadingInterruption({ Zotero, reader, assert, waitFor, report, config }) {
  const firstDoc = reader._iframeWindow.document
  const firstButton = await waitFor(() => firstDoc.querySelector('[data-jadense-simple-reading]'), 'first reading entry')
  const started = Date.now()
  firstButton.click()
  if (config.closeDelayMs) await Zotero.Promise.delay(config.closeDelayMs)
  const firstPanel = config.closeBeforePanel || config.closeDelayMs ? null : await waitFor(() => firstDoc.querySelector('.jdx-simple-reading'), 'first reading panel', 120000)
  const firstStatus = firstPanel?.querySelector('.jdx-simple-status-toggle')?.textContent || (config.closeDelayMs ? `after-${config.closeDelayMs}ms` : 'before-panel')
  if (firstPanel) assert(firstPanel.querySelector('.jdx-simple-task')?.disabled === true, 'First PDF completed before interruption could be reproduced')
  reader.close()
  const firstClosedMs = Date.now() - started
  const firstAttachment = Zotero.Items.get(reader.itemID)
  const secondAttachment = await Zotero.Attachments.importFromFile({ file: config.secondPdfPath, parentItemID: firstAttachment.parentItemID, contentType: 'application/pdf' })
  const secondReader = await Zotero.Reader.open(secondAttachment.id)
  await secondReader._initPromise
  await secondReader._internalReader._primaryView.initializedPromise
  const secondDoc = secondReader._iframeWindow.document
  const secondButton = await waitFor(() => secondDoc.querySelector('[data-jadense-simple-reading]'), 'second reading entry')
  const secondStarted = Date.now()
  secondButton.click()
  const secondPanel = await waitFor(() => secondDoc.querySelector('.jdx-simple-reading'), 'second reading panel', 120000)
  await waitFor(() => ['idle', 'warning', 'success'].includes(secondPanel.querySelector('.jdx-simple-status-toggle')?.dataset.state), 'second reading ready', 60000)
  assert(secondPanel.isConnected, 'Second reading panel was removed before readiness')
  report.simpleReadingInterruption = { firstClosedMs, secondReadyMs: Date.now() - secondStarted, firstStatus, secondStatus: secondPanel.querySelector('.jdx-simple-status-toggle')?.textContent }
  report.checks.push('simple-reading-real-pdf-close-during-load-next-pdf-ready')
}

/** 同一隔离 profile 冷启动只恢复本地成果，不允许翻译 HTTP。 */
export async function verifySimpleReadingRestart({ Zotero, assert, waitFor, report }) {
  const root = PathUtils.join(Zotero.Profile.dir, 'jadense-simple-reading')
  const files = await IOUtils.getChildren(root), file = files.find(path => /[a-f0-9]{64}\.json$/u.test(path))
  assert(file, 'Missing saved reading task')
  const task = JSON.parse(await IOUtils.readUTF8(file)), main = Zotero.getMainWindow(), originalFetch = main.fetch
  let requests = 0
  main.fetch = async (url, options) => { if (/translate\.google\.com|bing\.com/u.test(String(url))) { requests++; throw new Error('Cache must not call translation provider') }; return originalFetch.call(main, url, options) }
  try {
    const reader = await Zotero.Reader.open(task.source.itemID); await reader._initPromise; await reader._internalReader._primaryView.initializedPromise
    const doc = reader._iframeWindow.document, button = await waitFor(() => doc.querySelector('[data-jadense-simple-reading]'), 'restart reading entry')
    button.click()
    await waitFor(() => doc.querySelector('.jdx-simple-reading iframe')?.contentDocument?.body.textContent.includes('模拟译文'), 'cold cached reading')
    const fontScaleKey = 'extensions.jadenseInZotero.simpleReadingFontScale'
    const fontScale = Zotero.__jadenseSettingsStore?.status === 'ready' && Zotero.__jadenseSettingsStore.managed(fontScaleKey)
      ? Zotero.__jadenseSettingsStore.read(fontScaleKey)
      : Zotero.Prefs.get(fontScaleKey, true)
    assert(String(fontScale) === '160'
      && doc.querySelector('[data-simple-reading-font-scale]')?.value === '160', 'Cold restart lost simple reading text size')
    assert(requests === 0, 'Cold cache contacted translation service')
    report.checks.push('simple-reading-cold-restart-zero-provider-requests', 'simple-reading-text-size-cold-restart')
  } finally { main.fetch = originalFetch }
}
