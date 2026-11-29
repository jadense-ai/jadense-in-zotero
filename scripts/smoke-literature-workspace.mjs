/** 隔离真实 Zotero/XPI 验收：合成已提取成果，操作真实侧栏、文献聚合及翻译接口。 */
export async function verifyLiteratureWorkspace({ Zotero, reader, jobs, assert, waitFor, screenshot, report, findManager, runtimeOnly }) {
  const main = Zotero.getMainWindow(), doc = main.document, attachment = Zotero.Items.get(reader.itemID), parent = attachment.parentItem
  const source = { itemID: attachment.id, itemKey: attachment.key, libraryID: attachment.libraryID, title: parent.getField('title'), literature: { itemID: parent.id, itemKey: parent.key, libraryID: parent.libraryID, title: parent.getField('title') } }
  Zotero.Prefs.set('extensions.jadenseInZotero.quickStartShown', true)
  const extractionID = '20000000-0000-4000-8000-000000000001'
  const png = 'data:image/png;base64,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'
  const markdown = '# SOURCE_MARKDOWN\n\nScientific evidence from the original PDF.\n\n![Figure](jdx-asset:image-0)\n\n| Method | Result |\n| --- | --- |\n| Test | 42 |'
  const pages = [{ pageIndex: 0, pageLabel: '1', lines: [], paragraphs: [{ id: 'block-1', text: markdown, pageIndex: 0, pageLabel: '1', rects: [[40, 40, 400, 100]], lineIDs: [] }] }]
  await jobs.store.save({ version: 1, id: extractionID, kind: 'extraction', source, createdAt: new Date().toISOString(), status: 'complete', totalPages: 1, completed: 1, total: 1, models: [], warnings: [] })
  await jobs.store.saveExtraction(extractionID, { version: 1, markdown, pages, assets: ['image-0'] })
  await jobs.store.saveAsset(extractionID, 'image-0', png)
  const sibling = await Zotero.Attachments.importFromFile({ file: await attachment.getFilePathAsync(), parentItemID: parent.id, contentType: 'application/pdf' }); sibling.setField('title', 'Supplementary PDF'); await sibling.saveTx()
  Zotero.Prefs.set('extensions.jadenseInZotero.translationHistory', JSON.stringify({ version: 1, records: [
    { id: 'selection-main', createdAt: new Date().toISOString(), source: { ...source, text: 'CURRENT_PDF_SELECTION', pageIndex: 0 }, result: { text: '当前附件译文', sourceLanguage: 'en', targetLanguage: 'zh-CN' } },
    { id: 'selection-sibling', createdAt: new Date().toISOString(), source: { ...source, itemID: sibling.id, itemKey: sibling.key, text: 'SIBLING_PDF_ONLY' }, result: { text: '其他附件译文', sourceLanguage: 'en', targetLanguage: 'zh-CN' } },
  ] }))
  Zotero.Prefs.set('extensions.jadenseInZotero.paperAnalysisHistory', JSON.stringify({ version: 1, records: [{ id: 'analysis-main', createdAt: new Date().toISOString(), source: { ...source, authors: ['Synthetic Author'] }, summary: 'ANALYSIS_RESULT_VISIBLE', notes: '总体概述\n保留可读解析笔记。' }] }))
  // 用真实存储构造新的生命周期实例，验证重新加载而非仅依赖任务缓存。
  jobs.dispose(); jobs = new jobs.constructor(Zotero, main.fetch.bind(main), jobs.store); Zotero.__jadenseDocumentJobs = jobs; await jobs.ready
  main.Zotero_Tabs.select(reader.tabID)
  // 真实工具条/侧栏，合成延迟 runner：验证启动与完成均不夺走阅读布局。
  const runtime = Zotero.__jadenseAnalysisRuntime, readerDoc = reader._iframeWindow.document
  const originalRun = runtime.run, originalStart = jobs.start, originalContext = runtime.options.context
  const coverageWarnings = [
    '为控制解析长度，均匀选取 1200/4931 个可定位原句；结论仅基于这些原句。',
    'Analysis uses an evenly sampled 1200/4931 passages with usable coordinates; conclusions are limited to these passages.',
  ]
  // 旧记录仍携带技术抽样提示；真实状态投影及原生展示必须保持成功，内部诊断不能丢失。
  const assertCoverageSuccess = (brand, label) => {
    const state = runtime.get(reader.itemID)
    assert(!state.error && !state.busy && !state.resumable, `${label}: coverage warning changed runtime success`)
    assert(brand.dataset.runtime === 'complete', `${label}: coverage warning changed native toolbar success`)
    assert(!coverageWarnings.some(warning => state.message.includes(warning) || brand.textContent.includes(warning)), `${label}: technical sampling notice leaked into status`)
    const visibleNotices = [...doc.querySelectorAll('.jdx-reader-workspace .jdx-notice')].filter(node => node.getBoundingClientRect().height > 0)
    assert(!visibleNotices.some(node => coverageWarnings.some(warning => node.textContent.includes(warning))), `${label}: technical sampling notice leaked into sidebar`)
    const completed = [...runtime.tasks.values()].filter(task => task.itemID === reader.itemID && task.status === 'complete').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    const retained = runtime.records().find(record => record.id === completed?.record?.id)
    assert(coverageWarnings.every(warning => [...(retained?.warnings || []), ...(retained?.coverageWarnings || [])].includes(warning)), `${label}: internal coverage diagnostics were lost`)
  }
  // 隔离夹具绕过账号探针，但任务存储、暂停/恢复与实际原生 UI 均使用生产实现。
  runtime.options.context = async () => ({ account: 'synthetic-native-owner', configuration: 'synthetic-native-model', route: 'jadense' })
  const completedAnalysis = input => {
    const base = Zotero.__jadenseAnalysisHistoryStore?.records()[0] ?? JSON.parse(Zotero.Prefs.get('extensions.jadenseInZotero.paperAnalysisHistory') || '{"records":[]}').records[0]
    const record = { ...base,
      id: input.task.id, createdAt: input.task.createdAt, warnings: [...coverageWarnings] }
    input.task.generation = 'complete'; input.task.response = JSON.stringify({ summary: record.summary, annotations: [] }); input.task.stage = 'complete'
    return { record, historySaved: true, annotations: { created: 0, skipped: 0, failed: 0, unprocessed: 0 } }
  }
  const beforeManager = findManager(), beforeSidebar = doc.querySelector('.jdx-reader-workspace')?.getBoundingClientRect().width || 0
  let finishAnalysis, dispatches = 0
  runtime.run = async input => {
    dispatches++; input.onProgress('AI 正在解析 · 已收到 1,280 字符')
    await new Promise(resolve => { finishAnalysis = resolve })
    return completedAnalysis(input)
  }
  jobs.start = function(kind, ...args) { if (kind === 'references') return Promise.reject(new Error('Synthetic optional references unavailable')); return originalStart.call(this, kind, ...args) }
  try {
    readerDoc.querySelector('[data-jadense-action="analyze"]').click()
    await waitFor(() => finishAnalysis, 'background analysis dispatch')
    readerDoc.querySelector('[data-jadense-action="analyze"]').click()
    assert(dispatches === 1, 'Duplicate analysis dispatch')
    assert(findManager() === beforeManager, 'Analysis opened Manager')
    assert((doc.querySelector('.jdx-reader-workspace')?.getBoundingClientRect().width || 0) === beforeSidebar, 'Analysis expanded sidebar before results')
    const brand = readerDoc.querySelector('.jadense-reader-brand')
    assert(brand.dataset.runtime === 'running' && brand.textContent.includes('1,280'), 'Real progress missing from toolbar')
    await screenshot('analysis-runtime-reading', main)
    finishAnalysis(); await waitFor(() => !runtime.get(reader.itemID).busy, 'analysis completed')
    assert((doc.querySelector('.jdx-reader-workspace')?.getBoundingClientRect().width || 0) === beforeSidebar, 'Completion expanded sidebar')
    brand.click()
    await waitFor(() => doc.querySelector('.jdx-reader-workspace[data-page="summary"]')?.textContent.includes('ANALYSIS_RESULT_VISIBLE'), 'analysis opens sidebar summary')
    // 首次挂载先等待异步 CSS 和真实布局；正文出现不代表样式表已经生效。
    const waitForAnalysisAppearance = async theme => {
      await waitFor(() => {
        const root = doc.querySelector('.jdx-reader-workspace[data-page="summary"]'), header = root?.querySelector('.jdx-reader-workspace-header'), icon = header?.querySelector('svg')
        return ['ui', 'chat', 'analysis', 'reader-workspace'].every(file => doc.getElementById(`jdx-${file}-css`)?.sheet)
          && root?.getBoundingClientRect().width > 0 && (!theme || root.dataset.theme === theme)
          && header && main.getComputedStyle(header).display === 'grid'
          && icon && icon.getBoundingClientRect().width > 0 && icon.getBoundingClientRect().width <= 32
      }, `analysis sidebar styles and ${theme || 'initial'} appearance`)
      await Zotero.Promise.delay(200)
    }
    await waitForAnalysisAppearance()
    assertCoverageSuccess(brand, 'completed analysis')
    await screenshot('analysis-runtime-result', main)
    Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
    await waitForAnalysisAppearance('light')
    assertCoverageSuccess(brand, 'light completed analysis')
    await screenshot('analysis-runtime-result-light', main)
    Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'dark', true)
    await waitForAnalysisAppearance('dark')
    assertCoverageSuccess(brand, 'dark completed analysis')
    await screenshot('analysis-runtime-completed-dark', main)
    report.checks.push('analysis-background-no-layout-change', 'analysis-real-toolbar-progress', 'analysis-deduplicated', 'analysis-explicit-sidebar-result', 'analysis-coverage-success-toolbar', 'analysis-coverage-notices-hidden', 'analysis-coverage-diagnostics-retained')
    if (runtimeOnly) {
      const pref = 'extensions.jadenseInZotero.paperAnalysisHistory', saved = Zotero.Prefs.get(pref)
      const savedStoreRecords = Zotero.__jadenseAnalysisHistoryStore ? Zotero.__jadenseAnalysisHistoryStore.records().map(r => ({ ...r })) : null
      finishAnalysis = undefined
      runtime.run = async input => { input.onProgress('AI 正在解析 · 已收到 2,560 字符'); await new Promise(resolve => { finishAnalysis = resolve }); input.signal.throwIfAborted(); throw new Error('Synthetic provider failure') }
      readerDoc.querySelector('[data-jadense-action="analyze"]').click()
      await waitFor(() => finishAnalysis, 'second analysis')
      brand.click()
      await waitFor(() => doc.querySelector('.jdx-analysis-summary')?.textContent.includes('ANALYSIS_RESULT_VISIBLE'), 'rerun retains previous summary')
      assert(!doc.querySelector('.jdx-analysis-summary').textContent.includes('尚无解析'), 'Contradictory empty summary')
      await screenshot('analysis-runtime-pending', main)
      readerDoc.querySelector('.jadense-reader-runtime-stop').click(); finishAnalysis()
      await waitFor(() => !runtime.get(reader.itemID).busy, 'analysis stopped')
      assert(brand.dataset.runtime === 'paused', 'Explicit pause must remain resumable rather than success/error')
      const pausedTask = [...runtime.tasks.values()].find(task => task.status === 'paused')
      assert(pausedTask?.pauseReason === 'user', 'User pause intent was not retained')
      const resumeButton = await waitFor(() => [...doc.querySelectorAll('.jdx-detail-run button')].find(button => !button.hidden && /继续解析|Continue analysis/.test(button.textContent)), 'resume analysis action')
      resumeButton.focus(); assert(doc.activeElement === resumeButton, 'Resume is not keyboard focusable')
      await screenshot('analysis-runtime-stopped', main)
      const oldSize = [main.outerWidth, main.outerHeight]
      main.resizeTo(900, 700); Zotero.Prefs.set('extensions.jadenseInZotero.fontScale', '150', true)
      await Zotero.Promise.delay(300)
      assert(resumeButton.getBoundingClientRect().width > 0 && resumeButton.getBoundingClientRect().right <= main.innerWidth + 2, 'Resume action overflows narrow native window')
      const restartPaused = [...doc.querySelectorAll('.jdx-detail-run button')].find(button => !button.hidden && /^(重新解析|Reanalyze)$/u.test(button.textContent.trim()))
      const restartBounds = restartPaused.getBoundingClientRect(), bannerBounds = restartPaused.closest('.jdx-detail-run').getBoundingClientRect()
      assert(restartBounds.height > 0 && restartBounds.bottom <= bannerBounds.bottom && restartBounds.right <= main.innerWidth + 2, 'Reanalyze action is clipped in narrow native window')
      await screenshot('analysis-runtime-paused-narrow-150-dark', main)
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
      await Zotero.Promise.delay(200)
      await screenshot('analysis-runtime-paused-narrow-150-light', main)
      runtime.run = async input => { assert(input.task.id === pausedTask.id, 'Resume replaced the original task identity'); return completedAnalysis(input) }
      resumeButton.click()
      await waitFor(() => !runtime.get(reader.itemID).busy && !runtime.get(reader.itemID).resumable, 'analysis resumed to completion')
      assert(brand.dataset.runtime === 'complete', 'Resumed analysis did not complete')
      assert([...runtime.tasks.values()].find(task => task.id === pausedTask.id)?.status === 'complete', 'Completed continuation did not persist')
      assertCoverageSuccess(brand, 'resumed analysis')
      await screenshot('analysis-runtime-resumed', main)
      main.resizeTo(...oldSize); Zotero.Prefs.set('extensions.jadenseInZotero.fontScale', '100', true)
      runtime.run = async () => { throw Object.assign(new Error('Synthetic provider unavailable'), { code: 'SYNTHETIC_PROVIDER_UNAVAILABLE' }) }
      readerDoc.querySelector('[data-jadense-action="analyze"]').click()
      await waitFor(() => runtime.get(reader.itemID)?.message.includes('SYNTHETIC_PROVIDER_UNAVAILABLE'), 'safe classified analysis failure')
      assert(reader._iframeWindow.getComputedStyle(brand.querySelector('svg')).animationName === 'none', 'Failed analysis logo still spinning')
      assert(reader._iframeWindow.getComputedStyle(brand).boxShadow.includes('2px'), 'Failed analysis lacks error outline')
      await screenshot('analysis-runtime-error', main)
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
      await Zotero.Promise.delay(200)
      await screenshot('analysis-runtime-error-light', main)
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'dark', true)
      let finishRetry
      runtime.run = async input => {
        input.onRetry(true); input.onProgress('AI 暂未完成，自动重试（1/2）')
        await new Promise(resolve => { finishRetry = resolve })
        input.onRetry(false)
        throw new Error('Synthetic retry exhausted')
      }
      readerDoc.querySelector('[data-jadense-action="analyze"]').click()
      await waitFor(() => brand.dataset.runtime === 'retrying', 'retry toolbar state')
      assert(reader._iframeWindow.getComputedStyle(brand.querySelector('svg')).animationName === 'none', 'Retry wait logo still spinning')
      await screenshot('analysis-runtime-retry', main)
      finishRetry(); await waitFor(() => brand.dataset.runtime === 'error', 'retry exhausted')
      const abandoned = [...runtime.tasks.values()].find(task => task.itemID === reader.itemID && task.status === 'needs_action')
      const reanalyze = await waitFor(() => [...doc.querySelectorAll('.jdx-detail-run button')].find(button => !button.hidden && /^(重新解析|Reanalyze)$/u.test(button.textContent.trim())), 'explicit reanalysis action')
      assert(readerDoc.querySelector('[data-jadense-action="analyze"]').getAttribute('aria-label') === '继续解析', 'Unfinished toolbar action is not labelled Continue analysis')
      const originalConfirm = main.confirm
      let restarted, finishReanalysis
      try {
        main.confirm = () => false
        reanalyze.click(); await Zotero.Promise.delay(100)
        assert(abandoned.status === 'needs_action', 'Cancelling reanalysis abandoned the old task')
        main.confirm = () => true
        runtime.run = async input => {
          restarted = input.task
          assert(abandoned.status === 'abandoned', 'Reanalysis did not abandon the old task')
          assert(input.task.id !== abandoned.id && input.task.requestID !== abandoned.requestID, 'Reanalysis reused the old request identity')
          assert((await runtime.store.list()).find(task => task.id === abandoned.id)?.status === 'abandoned', 'Abandonment was not persisted')
          await new Promise(resolve => { finishReanalysis = resolve })
          return completedAnalysis(input)
        }
        reanalyze.click()
        await waitFor(() => finishReanalysis, 'new analysis dispatch')
        assert(reanalyze.hidden, 'Running task still offers reanalysis')
        await screenshot('analysis-runtime-reanalyzing', main)
        finishReanalysis()
        await waitFor(() => restarted.status === 'complete', 'reanalysis completion')
        assertCoverageSuccess(brand, 'explicit reanalysis')
        report.checks.push('analysis-reanalyze-confirmation', 'analysis-reanalyze-fresh-identity', 'analysis-reanalyze-durable-abandonment', 'analysis-toolbar-continue-label')
      } finally { main.confirm = originalConfirm }
      if (savedStoreRecords) await Zotero.__jadenseAnalysisHistoryStore.replaceAll(savedStoreRecords)
      else if (saved !== undefined) Zotero.Prefs.set(pref, saved)
      report.checks.push('analysis-pending-retains-results', 'analysis-user-pause-persisted', 'analysis-same-task-resume', 'analysis-resume-keyboard-focus', 'analysis-pause-narrow-150-light-dark', 'analysis-failure', 'analysis-error-outline-no-spin', 'analysis-retry-status')
    }
  } finally { runtime.run = originalRun; runtime.options.context = originalContext; jobs.start = originalStart }
  if (runtimeOnly) {
    // 只向隔离 profile 写入完整模型结果，当前进程不注册/调度；下个进程必须由 bootstrap 自动补写。
    const taskID = main.crypto.randomUUID(), requestID = main.crypto.randomUUID()
    const snapshot = { itemID: attachment.id, libraryID: attachment.libraryID, itemKey: attachment.key, title: source.title,
      attachmentModificationTime: await attachment.attachmentModificationTime,
      metadata: { title: source.title, authors: ['Synthetic Author'] },
      passages: [{ id: 'restart-p0', text: 'Our method reduces measured error by twenty percent.', pageIndex: 0, pageLabel: '1',
        position: { pageIndex: 0, rects: [[50, 737, 400, 751]] }, sortIndex: '00000|000000|00001' }],
      coverage: { pagesRead: 1, totalPages: 2, limited: true, pageNumbers: [1], warnings: [...coverageWarnings] } }
    const response = JSON.stringify({ summary: 'COLD_RESTART_RETAINED_ANALYSIS', sections: [], annotations: [{ passageId: 'restart-p0', category: 'claim', comment: 'COLD_RESTART_LOCAL_ANNOTATION' }] })
    assert(await runtime.store.save({ version: 1, id: taskID, itemID: attachment.id, createdAt: new Date().toISOString(),
      requestID, status: 'waiting', stage: 'annotations', generation: 'complete', response, snapshot, annotations: {} }), 'Could not seed durable annotation checkpoint')
    const legacyTaskID = main.crypto.randomUUID(), legacyRequestID = main.crypto.randomUUID()
    const legacyRecord = { id: legacyTaskID, createdAt: new Date().toISOString(),
      source: { ...source, itemID: sibling.id, itemKey: sibling.key, authors: ['Synthetic Author'] },
      summary: 'COLD_RESTART_LEGACY_COVERAGE', notes: 'Retained legacy analysis notes.', warnings: [...coverageWarnings] }
    assert(await runtime.store.save({ version: 1, id: legacyTaskID, itemID: sibling.id, createdAt: legacyRecord.createdAt,
      requestID: legacyRequestID, status: 'complete', stage: 'complete', generation: 'complete',
      response: JSON.stringify({ summary: legacyRecord.summary, sections: [], annotations: [] }), record: legacyRecord,
      annotations: {} }), 'Could not seed legacy completed analysis with a coverage notice')
    Zotero.Prefs.set('extensions.jadenseInZotero.analysisRestartSmoke', JSON.stringify({ taskID, requestID, itemID: attachment.id,
      itemKey: attachment.key, annotationCount: attachment.getAnnotations().length, coverageWarnings, legacyTaskID, legacyItemID: sibling.id }))
    report.checks.push('analysis-cold-restart-checkpoint-prepared')
    return
  }

  reader._iframeWindow.document.querySelector('[data-jadense-action="attach"]').click()
  const root = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${reader.itemID}"]`), 'literature sidebar')
  const choose = async label => {
    root.querySelector('.jdx-reader-header-left button').click()
    const option = await waitFor(() => [...doc.querySelectorAll('[role="option"]')].find(row => row.getBoundingClientRect().height > 0 && row.textContent.includes(label)), `sidebar option ${label}`)
    option.click(); await Zotero.Promise.delay(120)
  }
  const isEnglish = root.querySelector('.jdx-reader-header-left button').getAttribute('aria-label').includes('Switch page')
  const labels = isEnglish
    ? { chat: 'Chat', translation: 'Saved full translations', selection: 'Selection translations', summary: 'Summary', notes: 'Analysis notes', references: 'References' }
    : { chat: '对话', translation: '历史全文译文', selection: '选中翻译历史', summary: '解析总结', notes: '解析笔记', references: '参考文献' }
  root.querySelector('.jdx-reader-header-left button').click()
  const choices = [...doc.querySelectorAll('.jdx-select-portal [role="option"]')].filter(row => row.getBoundingClientRect().height > 0).map(row => row.textContent.trim())
  assert(Object.values(labels).every(label => choices.includes(label)), 'Reader sidebar pages missing')
  root.querySelector('.jdx-reader-header-left button').click()
  await choose(labels.selection)
  const currentPanel = () => root.querySelector('.jdx-reader-workspace-content:not([hidden])')
  await waitFor(() => currentPanel()?.textContent.includes('CURRENT_PDF_SELECTION'), 'current PDF history')
  assert(!currentPanel().textContent.includes('SIBLING_PDF_ONLY'), 'Sibling history leaked into current PDF')
  const disclosure = currentPanel().querySelector('.jdx-selection-toggle'); assert(disclosure, 'Custom selection disclosure missing'); disclosure.click(); assert(disclosure.getAttribute('aria-expanded') === 'true', 'Selection disclosure did not expand'); await screenshot('literature-sidebar-selection', main)
  await choose(labels.summary); await waitFor(() => currentPanel()?.textContent.includes('ANALYSIS_RESULT_VISIBLE'), 'sidebar analysis')
  const workbenchButton = () => root.querySelector('.jdx-reader-header-right button:not([hidden])')
  for (const tab of ['summary', 'notes', 'references']) {
    await choose(labels[tab])
    await waitFor(() => currentPanel()?.querySelector('.jdx-detail-tabs')?.hidden, `flat reader ${tab}`)
    const panel = currentPanel(), workbench = workbenchButton()
    assert(workbench?.getAttribute('aria-label') === (isEnglish ? 'Open in workbench' : '在工作台查看') && workbench.getBoundingClientRect().width > 0, 'Missing workbench navigation in Reader header')
    assert(!panel.querySelector(`.jdx-detail-panel[id$="-${tab}"]`).hidden, `Reader content mismatch: ${tab}`)
  }
  await choose(labels.summary)
  await screenshot('literature-sidebar-analysis', main)
  await choose(labels.chat); assert(!root.querySelector('.jdx-reader-chat').hidden, 'Chat unreachable')
  await choose(labels.translation)
  const bilingualAction = isEnglish ? 'Open bilingual PDF' : '打开对照翻译'
  await waitFor(() => currentPanel()?.querySelector('.jdx-result-empty button')?.textContent === bilingualAction, 'Bilingual PDF action in saved translations')
  assert(!jobs.list('translation').length, 'Browsing saved translations started translation')
  // 新建入口已停用；直接调用真实任务层，验收旧任务兼容链路和成果界面。
  const translation = await jobs.start('translation', reader.itemID, false, { extractionID })
  await waitFor(() => { if (translation.status === 'error') throw new Error(translation.error); return translation.status === 'complete' }, 'Markdown translation completion')
  assert(translation.extractionID === extractionID, 'Translation lost source version')
  await waitFor(() => currentPanel()?.textContent.includes('OCR_STREAM'), 'sidebar translation')
  await screenshot('literature-sidebar-translation', main)
  // 仅改变隔离夹具投影，覆盖运行提示外观，不发起新的翻译请求。
  const readerView = currentPanel().querySelector('.jdx-translation-reader')
  assert(!readerView.querySelector('details,summary,select,progress'), 'Native result controls remain')
  const typography = [...readerView.querySelectorAll('button')].find(button => button.textContent === 'Aa')
  typography.click(); assert(typography.getAttribute('aria-expanded') === 'true', 'Custom menu did not open')
  typography.dispatchEvent(new main.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert(typography.getAttribute('aria-expanded') === 'false', 'Custom menu Escape did not close')
  await waitFor(() => [...readerView.querySelectorAll('.jdx-reading-state')].every(node => !node.textContent), 'translation completion status cleared')
  const originalState = { status: translation.status, error: translation.error, storageWarning: translation.storageWarning, completed: translation.completed }
  for (const state of ['running', 'paused', 'partial', 'error', 'unsaved']) {
    Object.assign(translation, originalState, { status: state === 'unsaved' ? 'complete' : state, error: state === 'error' ? (isEnglish ? 'Translation service unavailable. Completed text is preserved.' : '翻译服务暂不可用，已完成的正文已保留。') : undefined, storageWarning: state === 'unsaved', completed: state === 'unsaved' ? originalState.completed : 0 })
    jobs.emit(); await Zotero.Promise.delay(180)
    const footer = readerView.querySelector('.jdx-reading-footer')
    assert(footer.dataset.state === (state === 'unsaved' ? 'error' : state), `Incorrect runtime state: ${state}`)
    if (state === 'unsaved') assert([...footer.querySelectorAll('button')].some(button => /复制全文|Copy all/u.test(button.textContent)), 'Unsaved result needs direct copy action')
    assert(footer.getBoundingClientRect().bottom <= main.innerHeight + 2, 'Runtime actions outside viewport')
    await screenshot(`literature-status-${state}`, main)
  }
  Object.assign(translation, originalState); jobs.emit(); await Zotero.Promise.delay(120)
  report.checks.push('custom-disclosure-and-menu', 'runtime-running-paused-partial-error-unsaved')

  const workbench = workbenchButton()
  assert(workbench, 'Workbench deep link unavailable'); workbench.click()
  const manager = await waitFor(() => findManager()?.document.querySelector('.jdx-literature-detail:not([hidden])') && findManager(), 'unified paper detail')
  const md = manager.document
  const dismiss = md.getElementById('jadense-quick-start-close'); dismiss?.click()
  await Zotero.Promise.delay(150)
  assert(md.getElementById('jadense-manager-nav-translations').getBoundingClientRect().width === 0, 'Standalone translation navigation remains')
  await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden])')?.textContent.includes('OCR_STREAM'), 'deep-linked translation')
  // 在真实宿主测量 panel 边距、空操作栏和展开后的解析入口。
  const detail = md.querySelector('.jdx-literature-detail'), section = detail.closest('.jdx-analysis-section')
  const bounds = detail.getBoundingClientRect(), outer = section.getBoundingClientRect()
  assert(bounds.left - outer.left <= 14 && outer.right - bounds.right <= 14, 'Paper detail retains wide gutters')
  // 用整个成果 section 作为基准；逐层扣掉真实边框、内边距和滚动槽，不能让两个同样限宽的子元素互相作证。
  const widthEvidence = []
  report.workbenchContentWidths = widthEvidence
  function measureContentWidth(element, label) {
    assert(element?.getBoundingClientRect().height > 0 && section.contains(element), label + ' is not visible')
    const sectionBounds = section.getBoundingClientRect()
    let left = sectionBounds.left, right = sectionBounds.right
    for (let owner = element.parentElement; owner; owner = owner.parentElement) {
      const css = manager.getComputedStyle(owner)
      left += owner.clientLeft + parseFloat(css.paddingLeft)
      right -= owner.offsetWidth - owner.clientWidth - owner.clientLeft + parseFloat(css.paddingRight)
      if (owner === section) break
    }
    const rect = element.getBoundingClientRect()
    widthEvidence.push({ label, available: Math.round(right - left), actual: Math.round(rect.width),
      leftGap: Math.round(rect.left - left), rightGap: Math.round(right - rect.right) })
  }
  async function wideWorkbench() {
    manager.resizeTo(1440, 860)
    await Zotero.Promise.delay(250)
    if (section.clientWidth < 1040) {
      const toggle = md.getElementById('jadense-manager-sidebar-toggle')
      if (toggle.getAttribute('aria-expanded') === 'true') toggle.click()
    }
    await waitFor(() => section.clientWidth >= 1040, 'workbench wide enough to detect a 960px list cap')
  }
  await wideWorkbench()
  measureContentWidth(detail.querySelector(':scope > [role=tablist]'), 'result-tabs')
  md.getElementById('jdx-literature-tab-history').click()
  const sourceHistory = await waitFor(() => [...md.querySelectorAll('.jdx-literature-panel:not([hidden]) .jdx-literature-event-title')].find(button => button.textContent === (isEnglish ? 'Full Markdown' : '全文 Markdown')), 'saved Markdown in workbench history')
  sourceHistory.click()
  await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden]) .jdx-reading-block')?.textContent.includes('SOURCE_MARKDOWN'), 'saved source Markdown')
  await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden]) img')?.naturalWidth > 0, 'saved local figure')
  const sourcePanel = md.querySelector('.jdx-literature-panel:not([hidden])')
  assert(![...sourcePanel.querySelectorAll(':scope > .jdx-notice')].some(node => node.textContent.includes(isEnglish ? 'Complete' : '已完成')), 'Saved completion status persists')
  assert(manager.getComputedStyle(sourcePanel.querySelector('.jdx-result-tools')).backgroundColor === 'rgba(0, 0, 0, 0)', 'Source toolbar has a separate fill')
  const copy = sourcePanel.querySelector('.jdx-result-tools button[aria-label="复制 Markdown"], .jdx-result-tools button[aria-label="Copy Markdown"]')
  assert(copy?.classList.contains('jdx-icon-action') && copy.title === copy.getAttribute('aria-label'), 'Missing saved Markdown copy action')
  await screenshot('literature-workbench-source', manager)
  md.getElementById('jdx-literature-tab-selection').click()
  await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden]) .jdx-result-tools')?.hidden, 'empty toolbar hidden')
  for (const tab of ['summary', 'notes', 'references']) {
    md.getElementById(`jdx-literature-tab-${tab}`).click()
    await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden]) .jdx-analysis-detail:not([hidden])'), `flat ${tab}`)
    const panel = md.querySelector('.jdx-literature-panel:not([hidden])')
    assert(panel.querySelector('.jdx-detail-tabs').hidden, 'Nested analysis tabs remain')
    assert(!panel.querySelector(`.jdx-detail-panel[id$="-${tab}"]`).hidden, `Incorrect analysis content: ${tab}`)
    if (tab === 'summary' || tab === 'notes') {
      const analysis = panel.querySelector('.jdx-analysis-detail:not([hidden])')
      measureContentWidth(analysis.querySelector('.jdx-detail-panel:not([hidden]) .jdx-reading-body'), tab + '-body')
      measureContentWidth(analysis.querySelector('.jdx-analysis-reading-tools'), tab + '-actions')
    }
    await screenshot(`literature-workbench-${tab}`, manager)
  }
  report.checks.push('panel-gutters', 'transparent-source-toolbar', 'empty-toolbar-hidden', 'flat-analysis-tabs', 'no-saved-completion-banner')
  // 旧解析仍有笔记、新解析只有总结时，跨页签必须保留用户选择的解析版本。
  const analysisPref = 'extensions.jadenseInZotero.paperAnalysisHistory'
  const historyStore = Zotero.__jadenseAnalysisHistoryStore, savedAnalysis = Zotero.Prefs.get(analysisPref)
  const savedStoreRecords = historyStore ? await Promise.all(historyStore.records().map(async row => ({ ...row, ...(row.hasNotes && row.notes === undefined ? { notes: await historyStore.ensureNotes(row.id) } : {}) }))) : JSON.parse(savedAnalysis).records
  const updatedRecords = [{ ...savedStoreRecords[0], id: 'analysis-summary-only', createdAt: new Date(Date.now() + 1000).toISOString(), summary: 'NEW_SUMMARY_ONLY', notes: undefined, hasNotes: undefined }, ...savedStoreRecords]
  if (historyStore) await historyStore.replaceAll(updatedRecords); else Zotero.Prefs.set(analysisPref, JSON.stringify({ version: 1, records: updatedRecords }))
  md.getElementById('jadense-analysis-history-refresh').click()
  md.getElementById('jdx-literature-tab-history').click()
  const oldEvent = await waitFor(() => [...md.querySelectorAll('.jdx-literature-event')].find(row => row.textContent.includes('ANALYSIS_RESULT_VISIBLE')), 'old analysis event')
  oldEvent.querySelector('button').click()
  md.getElementById('jdx-literature-tab-notes').click()
  const notesPanel = () => md.querySelector('.jdx-literature-panel:not([hidden])')
  await waitFor(() => notesPanel()?.textContent.includes('保留可读解析笔记。'), 'historical analysis notes retained across tabs')
  notesPanel().querySelector('.jdx-result-version button').click()
  const versionList = md.getElementById(notesPanel().querySelector('.jdx-result-version button').getAttribute('aria-controls'))
  versionList.querySelector('[role="option"]').click()
  md.getElementById('jdx-literature-tab-summary').click()
  await waitFor(() => notesPanel()?.textContent.includes('NEW_SUMMARY_ONLY'), 'notes version selection updates summary')
  md.getElementById('jdx-literature-tab-notes').click()
  await waitFor(() => notesPanel()?.textContent.includes(isEnglish ? 'This record has no analysis notes.' : '这条记录没有解析笔记。'), 'summary-only version stays empty')
  assert(!notesPanel().textContent.includes('保留可读解析笔记。'), 'Notes leaked from a different analysis version')
  if (historyStore) await historyStore.replaceAll(savedStoreRecords)
  else Zotero.Prefs.set(analysisPref, savedAnalysis)
  md.getElementById('jadense-analysis-history-refresh').click()
  report.checks.push('analysis-version-shared-between-summary-and-notes')
  // 详情状态会保留；切换主页面后同时核对 hidden 与实际布局，防止 CSS 将旧页重新显示。
  for (const name of ['settings', 'chat', 'migrate']) {
    md.getElementById(`jadense-manager-nav-${name}`).click()
    const analysis = md.getElementById('jadense-manager-section-analysis')
    assert(analysis.hidden && manager.getComputedStyle(analysis).display === 'none' && analysis.getBoundingClientRect().height === 0, `Analysis detail leaks into ${name}`)
    assert([...md.querySelectorAll('.jdx-manager-section')].filter(section => manager.getComputedStyle(section).display !== 'none').length === 1, `Multiple manager pages visible in ${name}`)
  }
  md.getElementById('jadense-manager-nav-analysis').click()
  assert(!md.getElementById('jadense-manager-section-analysis').hidden, 'Analysis detail cannot reopen')
  report.checks.push('manager-detail-navigation-isolation')
  const historyTab = md.getElementById('jdx-literature-tab-history'); historyTab.click()
  await waitFor(() => md.querySelector('.jdx-literature-panel:not([hidden])')?.textContent.includes('SIBLING_PDF_ONLY'), 'all attachments in paper history')
  for (const width of [1360, 760]) {
    manager.resizeTo(width, 860); await Zotero.Promise.delay(150)
    for (const theme of ['light', 'dark']) {
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', theme, true); await Zotero.Promise.delay(120)
      const activeTab = md.querySelector('.jdx-literature-detail [role=tab][aria-selected=true]'), tabBounds = activeTab.getBoundingClientRect(), trackBounds = activeTab.parentElement.getBoundingClientRect()
      assert(tabBounds.left >= trackBounds.left - 2 && tabBounds.right <= trackBounds.right + 2, `Active result tab outside viewport: ${JSON.stringify({tab: [tabBounds.left, tabBounds.right], track:[trackBounds.left, trackBounds.right], scroll:activeTab.parentElement.scrollLeft, width:activeTab.parentElement.scrollWidth, overflow:manager.getComputedStyle(activeTab.parentElement).overflowX})}`)
      assert(md.documentElement.scrollWidth <= manager.innerWidth + 2, 'Paper workbench overflows viewport')
      await screenshot(`literature-workbench-${width}-${theme}`, manager)
    }
  }
  const back = [...md.querySelectorAll('.jdx-literature-detail button')].find(button => /← (文献列表|Papers)/u.test(button.textContent)); back.click()
  assert(md.querySelectorAll('#jadense-analysis-history .jdx-analysis-list>.jdx-analysis-record').length === 1, 'Same parent was not grouped into one paper')
  await wideWorkbench()
  measureContentWidth(md.querySelector('.jdx-analysis-history-heading'), 'paper-list-heading')
  measureContentWidth(md.querySelector('#jadense-analysis-history > .jdx-analysis-list'), 'paper-list')
  const narrow = widthEvidence.filter(sample => sample.available <= 960 || Math.abs(sample.leftGap) > 3 || Math.abs(sample.rightGap) > 3)
  assert(!narrow.length, 'Workbench content misses its available edges: ' + JSON.stringify(narrow))
  report.checks.push('full-width-paper-list-and-heading', 'full-width-analysis-body-and-actions')
  await screenshot('literature-paper-list', manager)
  const siblingReader = await Zotero.Reader.open(sibling.id); await siblingReader._initPromise; await siblingReader._internalReader._primaryView.initializedPromise
  const siblingTrigger = await waitFor(() => siblingReader._iframeWindow.document.querySelector('[data-jadense-action="attach"]'), 'sibling Reader toolbar')
  siblingTrigger.click()
  const siblingRoot = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${sibling.id}"]`), 'sibling sidebar binding')
  const switchSibling = async label => {
    siblingRoot.querySelector('.jdx-reader-header-left button').click()
    const option = await waitFor(() => [...doc.querySelectorAll('[role="option"]')].find(row => row.getBoundingClientRect().height > 0 && row.textContent.includes(label)), 'sibling option')
    option.click()
  }
  await switchSibling(labels.selection)
  const siblingPanel = () => siblingRoot.querySelector('.jdx-reader-workspace-content:not([hidden])')
  await waitFor(() => siblingPanel()?.textContent.includes('SIBLING_PDF_ONLY'), 'sibling selection history')
  assert(!siblingPanel().textContent.includes('CURRENT_PDF_SELECTION'), 'Primary PDF leaked after switching PDF')
  await switchSibling(labels.translation)
  await waitFor(() => siblingPanel()?.querySelector('.jdx-result-empty button')?.textContent === bilingualAction, 'saved translations empty state')
  assert(!siblingPanel().querySelector('.jdx-translation-capsule .jdx-button-primary'), 'Retired translation entry returned')
  assert(!jobs.list('extraction').some(task => task.source.itemID === sibling.id), 'Browsing translation started OCR')
  await screenshot('literature-translation-without-source', main)
  report.checks.push('legacy-translation-retired-entry', 'translation-browse-no-ocr')
  report.checks.push('switch-pdf-history-isolation', 'reader-sidebar-pages', 'source-markdown-local-images', 'no-translation-on-browse', 'current-pdf-isolation', 'analysis-sidebar', 'all-chat-reachable', 'legacy-markdown-task-translation', 'fixed-extraction-version', 'workbench-deep-link', 'paper-history-all-attachments', 'parent-paper-grouping', 'compact-light-dark-workbench')
}

/** 第二个真实 Zotero 进程：不注入 runner/context，验证插件启动自动只补本地批注。 */
export async function verifyAnalysisRestart({ Zotero, assert, waitFor, report }) {
  const fixture = JSON.parse(Zotero.Prefs.get('extensions.jadenseInZotero.analysisRestartSmoke') || '{}')
  assert(fixture.taskID && fixture.itemID, 'Missing isolated analysis restart checkpoint')
  const runtime = await waitFor(() => Zotero.__jadenseAnalysisRuntime, 'analysis runtime after cold restart')
  await runtime.ready
  const task = await waitFor(() => [...runtime.tasks.values()].find(row => row.id === fixture.taskID), 'original analysis task after cold restart')
  await waitFor(() => task.status === 'complete', 'automatic local annotation continuation', 60_000)
  assert(task.itemID === fixture.itemID && task.requestID === fixture.requestID && (task.sourcePreview?.itemKey ?? task.snapshot?.itemKey) === fixture.itemKey, 'Cold restart changed analysis identity')
  assert(task.generation === 'complete' && task.record.summary === 'COLD_RESTART_RETAINED_ANALYSIS', 'Cold restart lost retained model output')
  const attachment = Zotero.Items.get(fixture.itemID), annotations = attachment.getAnnotations()
  assert(annotations.length === fixture.annotationCount + 1, 'Cold restart duplicated or skipped a native annotation')
  assert(annotations.filter(row => row.annotationComment.includes('COLD_RESTART_LOCAL_ANNOTATION')).length === 1, 'Cold restart did not save the pending native note exactly once')
  const durable = (await runtime.store.list()).find(row => row.id === fixture.taskID)
  assert(durable?.status === 'complete' && durable.stage === 'complete', 'Cold restart completion checkpoint was not saved')
  assert(fixture.coverageWarnings.every(warning => durable.record.coverageWarnings?.includes(warning)), 'Cold restart lost internal sampling diagnostics')
  // 同一真实宿主分别打开新补写成果和旧完成成果，覆盖启动投影、Reader 工具条及侧栏展示。
  const main = Zotero.getMainWindow(), doc = main.document
  for (const [itemID, summary] of [[fixture.itemID, 'COLD_RESTART_RETAINED_ANALYSIS'], [fixture.legacyItemID, 'COLD_RESTART_LEGACY_COVERAGE']]) {
    const reader = await Zotero.Reader.open(itemID)
    await reader._initPromise; await reader._internalReader._primaryView.initializedPromise
    main.Zotero_Tabs.select(reader.tabID)
    const brand = await waitFor(() => reader._iframeWindow.document.querySelector('.jadense-reader-brand'), 'restored analysis toolbar')
    await waitFor(() => brand.dataset.runtime === 'complete', 'restored analysis successful toolbar')
    assert(!runtime.get(itemID).error, 'Cold restart promoted sampling notice to error')
    brand.click()
    const panel = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${itemID}"][data-page="summary"]`), 'restored analysis sidebar')
    await waitFor(() => panel.querySelector('.jdx-analysis-summary')?.textContent.includes(summary), 'restored analysis content')
    const visibleNotices = [...panel.querySelectorAll('.jdx-notice')].filter(node => node.getBoundingClientRect().height > 0)
    assert(!fixture.coverageWarnings.some(warning => runtime.get(itemID).message.includes(warning) || brand.textContent.includes(warning)
      || visibleNotices.some(node => node.textContent.includes(warning))), 'Cold restart exposed technical sampling notice')
  }
  const legacy = [...runtime.tasks.values()].find(row => row.id === fixture.legacyTaskID)
  assert(legacy.status === 'complete' && fixture.coverageWarnings.every(warning => [...(legacy.record.warnings || []), ...(legacy.record.coverageWarnings || [])].includes(warning)), 'Legacy completion lost its internal sampling diagnostics')
  report.checks.push('analysis-native-cold-restart-auto-continue', 'analysis-native-cold-restart-same-task-source', 'analysis-native-cold-restart-model-output-retained', 'analysis-native-cold-restart-native-annotation-once')
  report.checks.push('analysis-native-cold-restart-coverage-success', 'analysis-native-cold-restart-coverage-hidden', 'analysis-native-cold-restart-legacy-coverage-hidden', 'analysis-native-cold-restart-coverage-retained')
}
