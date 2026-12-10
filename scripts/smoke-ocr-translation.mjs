/** 安装后的原生 OCR/流式验收；真实 OCR + 本机 AI 合成响应，不读用户文献或凭证。 */
export async function verifyOCRTranslation({ Zotero, reader, jobs, assert, waitFor, screenshot, report, findManager, geometry = false }) {
  const main = Zotero.getMainWindow(), doc = main.document
  const readSetting = (key) => Zotero.__jadenseSettingsStore?.status === 'ready'
    ? Zotero.__jadenseSettingsStore.read(key)
    : Zotero.Prefs.get(key, true)
  const writeSetting = async (key, value) => {
    if (Zotero.__jadenseSettingsStore?.status === 'ready') {
      await Zotero.__jadenseSettingsStore.setMany([{ key, value, global: true }])
    } else Zotero.Prefs.set(key, value, true)
  }
  // 无 OCR 的普通 PDF 必须可用；随后经真实设置入口在隔离 profile 安装。
  const { PathUtils, IOUtils } = globalThis
  const marker = PathUtils.join(PathUtils.profileDir, 'jadense-ocr', 'v1', 'models-ready.json')
  const dependencyMarker = PathUtils.join(PathUtils.profileDir, 'jadense-ocr', 'v1', 'ready-2.126.0-3.9.2')
  report.cleanOCRProfile = !await IOUtils.exists(dependencyMarker) && !await IOUtils.exists(marker)
  const traditional = await jobs.start('extraction', reader.itemID)
  assert(traditional.status === 'complete' || traditional.status === 'partial', 'Default extraction depends on OCR')
  assert((await jobs.store.extraction(traditional.id))?.markdown.trim(), 'Default text extraction returned nothing')
  await jobs.delete(traditional.id)
  main.openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=settings-ocr', 'jadense-ocr-smoke',
    'chrome,dialog=no,titlebar,resizable,width=1100,height=800', { zotero: Zotero, section: 'settings-ocr', pluginID: 'jadense-in-zotero@jadense.cn' })
  const manager = await waitFor(() => findManager(), 'OCR settings manager')
  await waitFor(() => manager.document.querySelector('#jadense-settings-tab-ocr')?.getAttribute('aria-selected') === 'true', 'OCR settings deep link')
  const quickStart = manager.document.querySelector('#jadense-quick-start-dialog')
  if (quickStart?.open) quickStart.close()
  await waitFor(() => manager.document.querySelector('[data-ocr-action="install"]')?.disabled === false, 'automatic OCR status', 900_000)
  const modelSource = manager.document.querySelector('[data-ocr-setting="model-source"]')
  const modelSourceTrigger = await waitFor(() => modelSource?.querySelector('.jdx-select-trigger'), 'ModelScope source control')
  modelSourceTrigger.click()
  const modelScope = await waitFor(() => [...manager.document.querySelectorAll('[role="option"]')].find(option => option.textContent.includes('ModelScope')), 'ModelScope download option')
  modelScope.click()
  await waitFor(() => readSetting('extensions.jadenseInZotero.ocrModelSource') === 'modelscope', 'saved ModelScope source')
  await Zotero.Promise.delay(200)
  await screenshot('ocr-modelscope-settings', manager)
  report.checks.push('native-modelscope-source')
  const prepare = manager.document.querySelector('[data-ocr-action="install"]')
  assert(prepare, 'Missing setup action'); if (!prepare.hidden) prepare.click()
  await waitFor(() => { if (!prepare.disabled && manager.document.querySelector('[data-ocr-state="error"]')) throw new Error(manager.document.querySelector('.jdx-runtime-status-description')?.textContent || 'OCR setup failed'); return !prepare.disabled && manager.document.querySelector('[data-ocr-state="ready"]') }, 'native model preparation and offline verification', 3600_000)
  await writeSetting('extensions.jadenseInZotero.markdownOCR', true)
  await waitFor(() => readSetting('extensions.jadenseInZotero.markdownOCR') === true, 'enabled OCR-enhanced extraction')
  report.checks.push('no-ocr-default-text', 'ocr-settings-deep-link', 'ocr-model-prepare-offline-verify', 'optional-ocr-checked-enable')
  manager.close()
  main.Zotero_Tabs.select(reader.tabID)
  const attach = await waitFor(
    () => reader._iframeWindow.document.querySelector('[data-jadense-action="attach"]'),
    'Reader workspace action',
  )
  attach.click()
  const root = await waitFor(() => doc.querySelector(`.jdx-reader-workspace[data-reader-item="${reader.itemID}"]`), 'OCR sidebar')
  root.querySelector('.jdx-reader-header-left button').click()
  const translationOption = await waitFor(
    () => [...doc.querySelectorAll('[role="option"]')].find(row => /历史全文译文|Saved full translations/u.test(row.textContent)),
    'saved translation page option',
  )
  translationOption.click()
  await waitFor(() => root.dataset.page === 'translation', 'translation page selection')
  // 全文提取的独立入口已经退役；用插件公开任务 API 验证 OCR，不再伪造不存在的按钮。
  // 通过显式 useOCR 固定本次验证用途，避免只依赖设置存储的异步同步状态。
  const translationBeforeExtraction = jobs.list('translation').length
  const pendingExtraction = jobs.start('extraction', reader.itemID, true, { useOCR: true })
  const extraction = await waitFor(() => jobs.list('extraction').find(task => task.source.itemID === reader.itemID), 'native extraction task')
  await waitFor(() => { if (extraction.status === 'error') throw new Error(extraction.error); return extraction.status === 'complete' }, 'native OCR extraction completion', 900_000)
  const source = await jobs.store.extraction(extraction.id)
  assert(source?.markdown.trim(), 'OCR did not persist source Markdown')
  await pendingExtraction
  assert(source.ocrVersion === 2, 'OCR source did not record the current coordinate version')
  if (geometry) {
    assert(source.pages.length === 2, 'Synthetic CropBox/rotation fixture page count changed')
    const expectations = [
      { pageIndex: 0, pattern: /Our method matches the visible text layer/u, rect: [70, 260, 550, 315] },
      { pageIndex: 0, pattern: /second OCR line/u, rect: [65, 225, 420, 260] },
      { pageIndex: 1, pattern: /Annotations stay aligned/u, rect: [95, 405, 390, 445] },
    ]
    for (const expectation of expectations) {
      const line = source.pages[expectation.pageIndex]?.lines.find(candidate => expectation.pattern.test(candidate.text))
      assert(line?.rects.length, `OCR geometry line is missing: ${expectation.pattern}`)
      const rect = line.rects[0], [left, bottom, right, top] = expectation.rect
      assert(rect[0] >= left && rect[1] >= bottom && rect[2] <= right && rect[3] <= top,
        `OCR geometry escaped the projected CropBox: ${line.text} ${JSON.stringify(rect)}`)
    }
    report.checks.push('ocr-cropbox-rotation-coordinates')
  }
  assert(jobs.list('translation').length === translationBeforeExtraction, 'OCR completion automatically translated')
  assert(source.assets.length > 0, 'PDF figure was dropped during extraction')
  const assets = await jobs.store.assets(extraction.id)
  assert(source.assets.some(asset => assets[`jdx-asset:${asset}`]?.startsWith('data:image/')), 'OCR figure asset was not persisted')
  const pendingTranslation = jobs.start('translation', reader.itemID, true, { extractionID: extraction.id })
  const task = await waitFor(() => jobs.list('translation').find(task => task.source.itemID === reader.itemID), 'Markdown translation task')
  assert(task.extractionID === extraction.id, 'Translation used a different source')
  assert(task.extractionVersion === 6, 'OCR extraction was not used')
  const locate = await waitFor(() => root.querySelector('[data-reading-mode="locate"]'), 'Locate control')
  const streamObservations = []
  await waitFor(async () => {
    const drafts = [...root.querySelectorAll('[data-draft]')]
    const projected = await jobs.reading(task.id)
    const observation = {
      status: task.status,
      completed: task.completed,
      total: task.total,
      projected: projected.filter(row => row.draft).map(row => row.text.slice(0, 160)),
      rows: drafts.map(node => ({ draft: node.getAttribute('data-draft'), text: node.textContent.slice(0, 160) })),
      reader: Boolean(root.querySelector('.jdx-translation-reader')),
      blocks: root.querySelectorAll('.jdx-reading-block').length,
    }
    const encoded = JSON.stringify(observation)
    if (streamObservations.at(-1) !== encoded) streamObservations.push(encoded)
    report.ocrStreamObservations = streamObservations.slice(-40)
    report.ocrStreamProbe = observation
    return root.querySelector('[data-draft="true"]')?.textContent.includes('OCR_STREAM')
  }, 'streaming readable draft')
  assert(task.completed === 0 && locate.disabled, 'Draft counted as complete or enabled location')
  locate.click(); assert(root.querySelector('.jdx-translation-reader').dataset.mode === 'read', 'Generation entered location mode')
  await screenshot('ocr-streaming', main)
  await waitFor(() => { if (task.status === 'error') throw new Error(task.error); return task.status === 'complete' }, 'OCR translation completion')
  await pendingTranslation
  await waitFor(() => root.querySelector('.jdx-translation-reader .jdx-reading-block:not([hidden])')?.textContent.includes('全文已完成'), 'OCR translation rendered')
  await waitFor(() => !locate.disabled, 'Location restored')
  const outline = root.querySelector('.jdx-reading-popover')
  assert(outline && !outline.hidden && outline.querySelector('.jdx-reading-menu button')?.textContent.includes('OCR_STREAM'), 'Markdown headings did not populate the outline')
  const rows = await jobs.reading(task.id)
  assert(task.total === 1 && task.completed === 1, 'Small PDF generated excessive requests')
  assert(rows.filter(row => row.text).every(row => row.paragraph.pageLabel === String(row.paragraph.pageIndex + 1)), 'Journal page label was used')
  locate.click()
  root.querySelector('.jdx-translation-reader .jdx-reading-block:not([hidden])').click()
  await waitFor(() => root.querySelector('.jdx-reading-location')?.textContent.includes('/ 2'), 'Physical page count')
  for (const theme of ['light', 'dark']) {
    await writeSetting('extensions.jadenseInZotero.theme', theme)
    await waitFor(() => readSetting('extensions.jadenseInZotero.theme') === theme, `saved ${theme} OCR theme`)
    await Zotero.Promise.delay(200)
    await screenshot(`ocr-reading-${theme}`, main)
  }
  source.markdown += '\n\nJDX_POINTS_PROBE'
  await jobs.store.saveExtraction(extraction.id, source)
  const failed = await jobs.start('translation', reader.itemID, true, { extractionID: extraction.id }); await jobs.idle()
  assert(failed.status === 'error' && failed.issue?.code === 'POINTS_INSUFFICIENT', 'Points failure was not retained')
  const notices = doc.querySelectorAll(`[data-diagnostic-id="${failed.issue.id}"]`)
  assert(notices.length === 1, 'Points toast missing or duplicated')
  await screenshot('ocr-points-toast', main)
  const account = [...notices[0].querySelectorAll('button')].find(button => /账户|Account/u.test(button.textContent))
  assert(account, 'Points toast is missing its account action'); account.click()
  const accountManager = await waitFor(() => findManager(), 'points account manager')
  await waitFor(() => accountManager.document.querySelector('#jadense-settings-tab-connection')?.getAttribute('aria-selected') === 'true', 'points account deep link')
  report.checks.push('points-toast-once', 'points-history-reason', 'points-account-deep-link')
  report.checks.push('native-ocr-ready-start' , 'native-ocr-extraction', 'capacity-one-request', 'streaming-before-complete', 'locate-disabled-during-generation', 'physical-page-numbers', 'locate-restored')
}
