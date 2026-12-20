export async function verifySimpleReadingSize({ Zotero, reader, panel, detached, assert, waitFor, screenshot, report }) {
  const doc = panel.ownerDocument, win = doc.defaultView
  const key = 'extensions.jadenseInZotero.simpleReadingFontScale'
  const store = Zotero.__jadenseSettingsStore
  const read = key => store?.status === 'ready' && store.managed(key) ? store.read(key) : Zotero.Prefs.get(key, true)
  const range = panel.querySelector('[data-simple-reading-font-scale]')
  const toggle = detached
    ? panel.querySelector('.jdx-simple-detached-tools .jdx-icon-action')
    : panel.querySelectorAll('.jdx-simple-tools > .jdx-icon-action')[1]
  const [smaller, reset, larger] = panel.querySelectorAll('.jdx-simple-font-actions button')
  assert(range && toggle && smaller && larger && reset, 'Simple reading size controls are missing')
  const pdf = reader._internalReader._primaryView._iframeWindow.PDFViewerApplication.pdfViewer
  const pdfScale = pdf.currentScale, task = JSON.stringify(Zotero.__jadenseSimpleReading.list())
  const expectedInitial = detached ? '160' : '100'
  assert(range.value === expectedInitial, 'Simple reading size was not retained across window modes')
  const set = value => { range.value = String(value); range.dispatchEvent(new win.Event('input', { bubbles: true })) }
  toggle.click()
  range.focus(); assert(doc.activeElement === range, 'Simple reading size range cannot receive keyboard focus')
  set(160)
  assert(pdf.currentScale === pdfScale, 'Simple reading size changed the original PDF scale')
  await waitFor(() => String(read(key)) === '160', 'simple reading size saved')
  if (detached) {
    larger.click()
    await waitFor(() => reader._iframeWindow.document.querySelector('[data-simple-reading-font-scale]')?.value === '170', 'simple reading main and detached size synchronization')
    smaller.click()
  } else {
    larger.click(); assert(range.value === '170', 'Simple reading increase action failed')
    smaller.click(); assert(range.value === '160', 'Simple reading decrease action failed')
  }
  await screenshot(detached ? 'reading-size-detached' : 'reading-size', detached || reader._iframeWindow)
  set(80); assert(smaller.disabled, 'Simple reading lower boundary remained enabled')
  set(200); assert(larger.disabled, 'Simple reading upper boundary remained enabled')
  reset.click()
  await waitFor(() => range.value === '100' && reset.disabled, 'simple reading text size reset')
  set(160)
  toggle.click()
  assert(JSON.stringify(Zotero.__jadenseSimpleReading.list()) === task && pdf.currentScale === pdfScale, 'Changing simple reading size altered the task or original PDF')
  report.checks.push(detached ? 'simple-reading-native-text-size-detached-sync-reset' : 'simple-reading-native-text-size-range-step-reset-original-isolation')
}
