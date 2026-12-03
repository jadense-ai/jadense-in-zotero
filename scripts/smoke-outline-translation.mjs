/** Run the final XPI with synthetic PDFs and mocked translation in a private Zotero profile. */
/* global Zotero, Services, Components, ChromeUtils, IOUtils, PathUtils */
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import JSZip from 'jszip'

function fixturePDF() {
  const page = stream => `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    page('BT /F1 18 Tf 72 720 Td (1 Introduction) Tj 0 -80 Td (1.1 Scope) Tj ET'),
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    page('BT /F1 18 Tf 72 720 Td (2 Conclusion) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Outlines /First 9 0 R /Last 11 0 R /Count 3 >>',
    '<< /Title (1 Introduction) /Dest [3 0 R /XYZ 72 720 null] /Parent 8 0 R /First 10 0 R /Last 10 0 R /Count 1 /Next 11 0 R >>',
    '<< /Title (1.1 Scope) /Dest [3 0 R /XYZ 72 640 null] /Parent 9 0 R >>',
    '<< /Title (2 Conclusion) /Dest [5 0 R /XYZ 72 720 null] /Parent 8 0 R /Prev 9 0 R >>',
  ]
  let file = '%PDF-1.4\n'
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(file.length)
    file += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  file += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  return file + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

async function inspect(config) {
  const checks = [], requests = []
  let manager, reader, originalFetch, main
  let failures = 0, releaseRequest, held = false
  const assert = (value, message) => { if (!value) throw new Error(message) }
  const wait = async (read, name) => {
    const end = Date.now() + 20000
    while (Date.now() < end) {
      const value = await read()
      if (value) return value
      await Zotero.Promise.delay(50)
    }
    throw new Error(`Timed out waiting for ${name}`)
  }
  const screenshot = async (name, win) => {
    const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
    const chromeWin = Components.utils.unwaiveXrays(win)
    const context = chromeWin.browsingContext || chromeWin.docShell.browsingContext
    const canvas = await capture.canvas(chromeWin, context, 0, 0, win.innerWidth, win.innerHeight, {})
    const bytes = win.atob(capture.toBase64(canvas, 'image/png'))
    await IOUtils.write(PathUtils.join(config.output, `${name}.png`), Uint8Array.from(bytes, character => character.charCodeAt(0)))
  }
  try {
    await Zotero.uiReadyPromise
    const profile = value => value.replaceAll('\\', '/').toLowerCase()
    assert(profile(Zotero.Profile.dir) === profile(config.profile), 'Unexpected Zotero profile')
    main = Zotero.getMainWindow()
    await Zotero.Libraries.get(Zotero.Libraries.userLibraryID).waitForDataLoad('item')
    await wait(() => Zotero.Reader._registeredListeners.some(entry => entry.pluginID === config.pluginID && entry.type === 'renderToolbar'), 'plugin startup')
    const modePref = 'extensions.jadenseInZotero.outlineTranslationMode'
    const savedItem = 'extensions.jadenseInZotero.outlineSmokeItem'
    const labels = { Introduction: '引言', Scope: '范围', Conclusion: '结论' }
    const originals = ['1 Introduction', '1.1 Scope', '2 Conclusion']
    const revised = ['1 绪论', '1.1 研究范围', '2 总结']
    Zotero.Prefs.set('extensions.jadenseInZotero.onboardingProgress', JSON.stringify({ stage: 'skipped' }), true)
    Zotero.Prefs.set('extensions.jadenseInZotero.selectionTranslationInterface', JSON.stringify({ kind: 'machine', service: 'edge' }), true)
    originalFetch = main.fetch
    main.fetch = async (url, options) => {
      if (!String(url).startsWith('https://edge.microsoft.com/translate/translatetext?')) return originalFetch.call(main, url, options)
      const [title] = JSON.parse(options.body)
      assert(Object.hasOwn(labels, title), `Unexpected heading sent to service: ${title}`)
      requests.push(title)
      if (failures > 0) { failures--; return new main.Response('', { status: 503 }) }
      if (held) await new Promise(resolve => { releaseRequest = resolve })
      return new main.Response(JSON.stringify([{ translations: [{ text: labels[title] }] }]), { status: 200 })
    }
    const open = async (itemID, standalone = false) => {
      const instance = await Zotero.Reader.open(itemID, undefined, standalone ? { openInWindow: true, allowDuplicate: true } : undefined)
      await instance._initPromise
      const internal = instance._internalReader
      const doc = instance._iframeWindow.document
      internal.toggleSidebar(true)
      internal.setSidebarView('outline')
      await wait(() => internal._state.outline?.length && doc.querySelector('#outlineView .title'), 'native outline')
      const button = await wait(() => doc.querySelector('[data-jadense-outline-translate]:not([hidden])'), 'visible outline translation icon')
      assert(!button.textContent.trim() && button.querySelector('svg') && button.title === button.getAttribute('aria-label'), 'Expected a named icon-only button')
      return { instance, internal, doc, button }
    }
    const hasTitle = (doc, title) => [...doc.querySelectorAll('#outlineView .title')].some(row => row.textContent === title)
    const hasRevisedOutline = ({ doc, internal }) => hasTitle(doc, revised[0]) && hasTitle(doc, revised[2])
      && internal._state.outline[0]?.items?.[0]?.title === revised[1]
    const editButton = doc => doc.querySelector('[data-jadense-outline-edit]:not([hidden])')
    const openEditor = doc => doc.querySelector('dialog[data-jadense-outline-editor][open]')
    const editableTitles = dialog => [...dialog.querySelectorAll('input[type="text"]')]

    if (config.phase === 'restart') {
      const current = await open(Zotero.Prefs.get(savedItem, true))
      reader = current.instance
      await wait(() => hasRevisedOutline(current), 'edited outline after restart')
      assert(current.button.title === 'Show original outline', 'English tooltip is missing')
      const edit = await wait(() => editButton(current.doc), 'outline editor after restart')
      assert(edit.title === 'Edit outline translation' && edit.getAttribute('aria-label') === edit.title, 'English editor name is missing')
      edit.click()
      const editor = await wait(() => openEditor(current.doc), 'English outline editor')
      const fields = editableTitles(editor)
      assert(fields.length === revised.length && fields.every((field, index) => field.value === revised[index]), 'Editor did not restore the saved text')
      await screenshot('outline-editor-en-cached', current.instance._iframeWindow)
      editor.querySelector('[data-jadense-outline-cancel]').click()
      assert(!requests.length && Zotero.Prefs.get(modePref, true) === 'manual', 'Restart should preserve manual mode and reuse cache')
      await screenshot('translated-en-cached', current.instance._iframeWindow)
      checks.push('english-tooltip', 'english-outline-editor', 'persisted-mode-and-edited-cache')
    } else {
      const importPDF = title => Zotero.Attachments.importFromFile({ file: config.pdf, title, contentType: 'application/pdf' })
      const count = Zotero.Reader._readers.length
      const first = await importPDF('Automatic outline')
      const cache = PathUtils.join(config.profile, 'jadense-pdf-outlines')
      await wait(async () => (await IOUtils.getChildren(cache).catch(() => [])).some(file => file.endsWith('.json')), 'background translation saved')
      assert(Zotero.Reader._readers.length === count, 'Automatic translation opened a reader')
      assert(requests.slice().sort().join(',') === Object.keys(labels).sort().join(','), 'Automatic request must contain only headings')
      checks.push('silent-import', 'heading-only-requests')
      const firstReader = await open(first.id)
      await wait(() => hasTitle(firstReader.doc, '1 引言'), 'automatic translation in reader')
      assert(requests.length === 3, 'Cache hit triggered a new request')

      failures = 2
      const second = await importPDF('Outline retry')
      await wait(() => requests.length === 4, 'automatic failure')
      const current = await open(second.id)
      reader = current.instance
      const { internal, doc, button } = current, win = reader._iframeWindow
      assert(hasTitle(doc, originals[0]) && button.title === '翻译大纲', 'Automatic failure should leave a manual action and original headings')
      assert(!editButton(doc), 'Editor is available before there is a translation')
      button.click()
      await wait(() => button.title.includes('重试'), 'manual failure state')
      assert(button.getAttribute('aria-disabled') === 'false', 'Manual retry is disabled')
      checks.push('automatic-failure-allows-manual', 'manual-failure-allows-retry')

      internal.setSidebarWidth(200)
      Zotero.Prefs.set('extensions.jadenseInZotero.fontScale', '150', true)
      held = true
      button.focus()
      const tip = Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor)
      assert(tip.beginInputTransactionForTests(win), 'Could not start keyboard input')
      tip.keydown(new win.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13 }))
      tip.keyup(new win.KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13 }))
      await wait(() => releaseRequest, 'manual request from the keyboard')
      assert(button.getAttribute('aria-busy') === 'true' && doc.activeElement === button && !button.textContent.trim(), 'Loading must stay on the focused icon')
      button.click()
      assert(requests.length === 6, 'Busy button started a duplicate request')
      await screenshot('loading-zh-narrow', win)
      held = false
      releaseRequest()
      await wait(() => hasTitle(doc, '1 引言'), 'manual translated outline')
      assert(button.getAttribute('aria-busy') === 'false' && doc.activeElement === button, 'Success must restore the focused icon')
      checks.push('keyboard-trigger-and-focus', 'icon-only-loading')

      const duplicate = await open(second.id, true)
      await wait(() => hasTitle(duplicate.doc, '1 引言'), 'shared translation in a second window')
      main.Zotero_Tabs.select(reader.tabID)
      main.focus()
      button.click()
      await wait(() => hasTitle(doc, originals[0]), 'original titles after toggle')
      assert(hasTitle(duplicate.doc, '1 引言'), 'One reader changed the other reader’s display mode')
      button.click()
      await wait(() => hasTitle(doc, '1 引言'), 'translated titles after toggle')
      const search = doc.querySelector('#sidebarContainer #searchInput')
      const setValue = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set
      setValue.call(search, '结论')
      search.dispatchEvent(new win.Event('input', { bubbles: true }))
      await wait(() => internal._state.outlineQuery === '结论' && !internal._state.outline[0].matched, 'translated title search')
      const conclusion = [...doc.querySelectorAll('#outlineView .title')].find(row => row.textContent === '2 结论')
      conclusion.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
      const pdfViewer = internal._primaryView._iframeWindow.PDFViewerApplication.pdfViewer
      await wait(() => pdfViewer.currentPageNumber === 2, 'translated bookmark navigation').catch(error => {
        const node = internal._state.outline[1]
        throw new Error(`${error.message} (active=${node.active}, destination=${JSON.stringify(node.location)}, page=${pdfViewer.currentPageNumber})`)
      })
      button.click()
      await wait(() => search.value === '结论' && internal._state.outline.every(item => !item.matched), 'query preserved when switching back to originals')
      setValue.call(search, '')
      search.dispatchEvent(new win.Event('input', { bubbles: true }))
      button.click()
      for (const theme of ['light', 'dark']) {
        internal.setColorScheme(theme)
        await Zotero.Promise.delay(100)
        const bar = button.closest('.sidebar-toolbar')
        const edge = bar.getBoundingClientRect().right
        assert(button.getBoundingClientRect().right <= edge && editButton(doc).getBoundingClientRect().right <= edge && bar.scrollWidth <= bar.clientWidth + 1, `${theme} narrow outline toolbar overflow`)
        await screenshot(`translated-zh-${theme}-narrow`, win)
      }
      checks.push('independent-reader-display', 'translated-search-and-navigation', 'narrow-light-dark')

      button.click()
      await wait(() => hasTitle(doc, originals[0]), 'original outline before editing')
      const edit = await wait(() => editButton(doc), 'editing icon in original view')
      const pencil = edit.querySelector('svg')?.getBBox()
      assert(!edit.textContent.trim() && pencil?.width >= 10 && pencil?.height >= 10 && edit.title === '编辑大纲译文' && edit.title === edit.getAttribute('aria-label'), 'Expected a complete pencil glyph and accessible name on the editing button')
      const editRequests = requests.length
      const setTitle = (field, value) => {
        setValue.call(field, value)
        field.dispatchEvent(new win.Event('input', { bubbles: true }))
      }
      const pressKey = (key, keyCode) => {
        tip.keydown(new win.KeyboardEvent('keydown', { key, code: key, keyCode }))
        tip.keyup(new win.KeyboardEvent('keyup', { key, code: key, keyCode }))
      }
      internal.setColorScheme('light')
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'light', true)
      edit.focus()
      pressKey('Enter', 13)
      let editor = await wait(() => openEditor(doc), 'outline editor via keyboard')
      let fields = editableTitles(editor)
      assert(fields.length === originals.length && fields[0].value === '1 引言' && fields[1].value === '1.1 范围' && fields[2].value === '2 结论', 'Editor does not follow outline order')
      assert(doc.activeElement === fields[0], 'Editor did not focus the first translation')
      const editorBounds = editor.getBoundingClientRect()
      assert(editorBounds.top >= 12 && editorBounds.left >= 12 && editorBounds.right <= win.innerWidth - 12 && editorBounds.bottom <= win.innerHeight - 12, 'Editor did not fit inside the reader viewport')
      await screenshot('outline-editor-zh-light-narrow', win)
      pressKey('Tab', 9)
      assert(doc.activeElement === fields[1], 'Tab did not advance to the next translation')
      pressKey('Tab', 9)
      pressKey('Tab', 9)
      const cancel = editor.querySelector('[data-jadense-outline-cancel]')
      assert(doc.activeElement === cancel, 'Tab missed Cancel before wrapping')
      pressKey('Tab', 9)
      assert(doc.activeElement === fields[0] && doc.hasFocus(), 'Tab did not wrap inside the focused editor')
      fields[0].dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true, composed: true }))
      assert(doc.activeElement === cancel && doc.hasFocus(), 'Shift+Tab did not wrap to Cancel in the focused editor')
      const lightBackground = win.getComputedStyle(editor).backgroundColor
      setTitle(fields[0], 'Escape draft')
      pressKey('Escape', 27)
      await wait(() => !openEditor(doc) && doc.activeElement === edit, 'Escape closes the editor and restores focus')
      internal.setColorScheme('dark')
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'dark', true)
      edit.click()
      editor = await wait(() => openEditor(doc), 'outline editor reopened')
      fields = editableTitles(editor)
      assert(fields[0].value === '1 引言', 'Escape persisted an unsaved edit')
      assert(win.getComputedStyle(editor).backgroundColor !== lightBackground, 'Editor did not adapt to the dark theme')
      await screenshot('outline-editor-zh-dark-narrow', win)
      setTitle(fields[0], 'Cancel draft')
      editor.querySelector('[data-jadense-outline-cancel]').click()
      await wait(() => !openEditor(doc) && doc.activeElement === edit, 'Cancel closes the editor and restores focus')

      edit.click()
      editor = await wait(() => openEditor(doc), 'outline editor before saving')
      fields = editableTitles(editor)
      assert(fields[0].value === '1 引言', 'Cancel persisted an unsaved edit')
      setTitle(fields[0], '   ')
      editor.querySelector('[data-jadense-outline-save]').click()
      assert(openEditor(doc) && editor.querySelector('[role="alert"]').textContent.trim() && doc.activeElement === fields[0], 'Blank translation should remain open with field feedback')
      fields.forEach((field, index) => setTitle(field, revised[index]))
      editor.querySelector('[data-jadense-outline-save]').click()
      await wait(() => !openEditor(doc) && doc.activeElement === edit, 'save closes the editor and restores focus')
      assert(hasTitle(doc, originals[0]), 'Saving changed the reader’s original display mode')
      await wait(() => hasRevisedOutline(duplicate), 'edited outline in the second window')
      duplicate.instance._window?.close()
      main.Zotero_Tabs.select(reader.tabID)
      main.focus()
      button.click()
      await wait(() => hasRevisedOutline(current), 'edited outline in the current reader')
      assert(requests.length === editRequests, 'Manual edits triggered translation requests')
      checks.push('outline-edit-keyboard-and-focus', 'outline-edit-discard', 'outline-edit-validation', 'outline-edit-save', 'outline-edit-second-window', 'outline-editor-light-dark')

      Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'system', true)
      manager = main.openDialog('chrome://jadense-in-zotero/content/manager.xhtml', 'outline-smoke-manager',
        'chrome,dialog=no,resizable,width=780,height=760', { Zotero, section: 'settings-features' })
      const settings = await wait(() => manager.document.querySelector('[data-settings-task="chat"] [data-outline-translation-settings] button'), 'outline mode in workbench general settings')
      assert(settings.textContent.includes('自动'), 'Automatic should be the default mode')
      settings.click()
      const manual = await wait(() => [...manager.document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === '手动'), 'manual option')
      manual.click()
      await wait(() => Zotero.Prefs.get(modePref, true) === 'manual', 'manual mode saved from workbench')
      settings.closest('[data-outline-translation-settings]').scrollIntoView({ block: 'center' })
      await screenshot('workbench-zh-manual', manager)
      const before = requests.length
      await importPDF('Manual mode should skip new import')
      await Zotero.Promise.delay(350)
      assert(requests.length === before, 'Manual mode translated on import')
      Zotero.Prefs.set(savedItem, second.id, true)
      checks.push('workbench-mode-setting', 'manual-mode-import-is-silent')
    }
    await IOUtils.writeJSON(config.report, { checks, requests, version: Services.appinfo.version, pid: Services.appinfo.processID })
  } catch (error) {
    await IOUtils.writeJSON(config.report, { checks, requests, error: String(error), stack: error.stack, pid: Services.appinfo.processID })
  } finally {
    releaseRequest?.()
    if (main && originalFetch) main.fetch = originalFetch
    manager?.close()
    Services.startup.quit(Services.startup.eAttemptQuit)
  }
}

const [executable, xpi] = process.argv.slice(2)
if (!executable || !xpi) throw new Error('Usage: node scripts/smoke-outline-translation.mjs <Zotero executable> <XPI>')
const output = await mkdtemp(path.join(tmpdir(), 'jadense-outline-smoke-'))
const profile = path.join(output, 'profile'), data = path.join(output, 'data'), extensions = path.join(profile, 'extensions')
const pdf = path.join(output, 'outline.pdf'), configFile = path.join(output, 'config.json')
const pluginID = 'jadense-in-zotero@jadense.cn', helperID = 'outline-smoke@jadense.invalid'
await mkdir(extensions, { recursive: true })
await mkdir(data)
await copyFile(xpi, path.join(extensions, `${pluginID}.xpi`))
await writeFile(pdf, fixturePDF(), 'ascii')
const zip = new JSZip()
zip.file('manifest.json', JSON.stringify({ manifest_version: 2, name: 'Outline smoke test', version: '1.0', applications: { zotero: { id: helperID, strict_min_version: '8.0', strict_max_version: '10.0.*', update_url: 'https://example.invalid/updates' } } }))
zip.file('bootstrap.js', `${inspect.toString()}\nfunction startup() { void IOUtils.readJSON(${JSON.stringify(configFile)}).then(inspect) }\nfunction shutdown() {} function install() {} function uninstall() {}`)
await writeFile(path.join(extensions, `${helperID}.xpi`), await zip.generateAsync({ type: 'nodebuffer' }))

for (const [phase, language] of [['import', 'zh-CN'], ['restart', 'en-US']]) {
  const report = path.join(output, `${phase}.json`)
  await writeFile(configFile, JSON.stringify({ output, phase, profile, pdf, pluginID, report }))
  await writeFile(path.join(profile, 'user.js'), [
    'user_pref("extensions.autoDisableScopes", 0);',
    'user_pref("extensions.enabledScopes", 15);',
    'user_pref("extensions.update.enabled", false);',
    'user_pref("extensions.zotero.firstRun2", false);',
    'user_pref("extensions.jadenseInZotero.quickStartShown", true);',
    `user_pref("extensions.jadenseInZotero.displayLanguage", "${language}");`,
  ].join('\n'))
  const child = spawn(executable, ['-no-remote', '-profile', profile, '-datadir', data], { windowsHide: true, stdio: 'ignore' })
  let launchError, result
  child.on('error', error => { launchError = error })
  const limit = Date.now() + 100000
  while (!result && Date.now() < limit) {
    if (launchError) throw launchError
    result = await readFile(report, 'utf8').then(JSON.parse).catch(() => undefined)
    if (!result) await delay(150)
  }
  if (!result) { child.kill(); throw new Error(`No Zotero report at ${report}`) }
  while (Date.now() < limit) {
    try { process.kill(result.pid, 0) } catch { break }
    await delay(150)
  }
  if (result.error) throw new Error(`${result.error}\n${result.stack}\nReport: ${report}`)
  console.log(JSON.stringify({ phase, output, ...result }))
}
