/**
 * 入门教学的原生专项验收。只在新建 profile/data 中加载实际 XPI。
 * 伴随插件驱动 Manager，使用本机拒绝请求的合成模型端点和外链与剪贴板桩。
 */
/* global Zotero, Components, ChromeUtils, IOUtils, PathUtils */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { buildReleasePaths, loadReleaseContext } from './release-common.mjs'

const COMPANION_ID = 'onboarding-smoke@jadense.invalid'
const SYNTHETIC_KEY = 'synthetic-onboarding-key-only'
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const option = (args, name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined

/** 监听合成模型端点，任何请求都意味着引导触发了模型调用。 */
async function startStub() {
  const requests = []
  const server = createServer((request, response) => {
    requests.push({ method: request.method, path: request.url })
    request.resume()
    response.writeHead(503, { 'content-type': 'application/json' })
    response.end('{"error":{"message":"Onboarding smoke does not perform model requests"}}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, origin: `http://127.0.0.1:${server.address().port}`, requests }
}

/** 序列化到隔离伴随插件，所有断言均来自实际 Gecko 文档与本地存储。 */
async function runHarness(config) {
  const report = { state: 'running', stage: 'startup', checks: [], screenshots: [], layouts: [], previewLayouts: [] }
  const persist = () => IOUtils.writeUTF8(config.reportPath, JSON.stringify(report, null, 2))
  const stage = async value => { report.stage = value; await persist() }
  const assert = (value, reason) => { if (!value) throw new Error(reason) }
  const normalize = value => String(value).replace(/\\/g, '/').replace(/\/$/u, '').toLowerCase()
  const waitFor = async (predicate, label, timeout = 20000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const value = await predicate()
      if (value) return value
      await Zotero.Promise.delay(80)
    }
    throw new Error(`Timed out: ${label}`)
  }
  let manager
  const startBrowser = Zotero.launchURL
  try {
    await Zotero.initializationPromise
    await Zotero.uiReadyPromise
    assert(normalize(Zotero.Profile.dir) === normalize(config.profileDir), 'Refusing a non-isolated profile')
    assert(normalize(Zotero.DataDirectory.dir) === normalize(config.dataDir), 'Refusing a non-isolated data directory')
    await waitFor(() => Zotero.Reader._registeredListeners.some(entry => entry.pluginID === config.pluginID), 'release runtime')
    Zotero.Prefs.set('extensions.jadenseInZotero.starInvitation', JSON.stringify({ uses: 0, lastPrompt: Date.now(), outcome: 'later' }), true)
    let doc
    const openManager = async () => {
      manager = Zotero.getMainWindow().openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=chat', 'jadense-onboarding-smoke',
        'chrome,dialog=no,titlebar,resizable,width=1100,height=850', { zotero: Zotero, section: 'chat', pluginID: config.pluginID })
      await waitFor(() => manager.document.readyState === 'complete' && manager.document.querySelector('.jdx-chat-message-list'), 'Manager document')
      doc = manager.document
    }
    await openManager()
    const dialog = () => doc.getElementById('jadense-quick-start-dialog')
    const visible = node => Boolean(node && !node.hidden && node.getClientRects().length)
    const active = () => dialog()?.open ? dialog() : doc.getElementById('jadense-onboarding-progress')
    const step = () => active()?.dataset.onboardingStep
    const action = name => [...doc.querySelectorAll(`[data-onboarding-action="${name}"]`)].find(visible)
    const click = async name => {
      await waitFor(() => action(name) || action('resume'), `visible action ${name} or progress banner`)
      if (!action(name)) { action('resume').click(); await Zotero.Promise.delay(80) }
      const button = await waitFor(() => action(name), `visible action ${name}`)
      assert(!button.disabled, `${name} is disabled`); button.click(); await Zotero.Promise.delay(100)
    }
    const expectStep = expected => waitFor(() => step() === expected, 'onboarding step ' + expected)
    const featureIDs = [
      'selection-translation', 'reading', 'reading-translation', 'outline-translation', 'bilingual-pdf',
      'paper-chat', 'figure-explanation', 'paper-analysis', 'scanned-ocr', 'reference-verification',
      'classification', 'frontier-radar', 'literature-sync',
    ]
    const feature = id => dialog().querySelector('input[data-onboarding-feature="' + id + '"]')
    const selected = () => featureIDs.filter(id => feature(id)?.checked)
    const choose = ids => {
      for (const id of featureIDs) {
        const input = feature(id)
        assert(input, 'Missing selection control for ' + id)
        if (input.checked !== ids.includes(id)) input.click()
      }
      assert(JSON.stringify(selected()) === JSON.stringify(featureIDs.filter(id => ids.includes(id))), 'Feature selection does not match')
    }
    const previewOf = id => dialog().querySelector('[data-onboarding-preview="' + id + '"]')
    const showPreview = async (id, reveal = false) => {
      const input = feature(id)
      assert(input, 'Missing preview control for ' + id)
      manager.focus()
      if (reveal) input.closest('label').scrollIntoView({ block: 'nearest' })
      await waitFor(() => {
        input.focus(Components.utils.cloneInto({ preventScroll: true }, manager))
        return doc.activeElement === input && previewOf(id)?.querySelector('figure[data-preview-feature="' + id + '"] figcaption')?.textContent
      }, 'focus and labeled demonstration for ' + id)
    }
    const assertPreviewPlacement = name => {
      const preview = dialog().querySelector('[data-onboarding-preview]')
      const featureList = feature('selection-translation')?.closest('.jdx-onboarding-feature-list')
      assert(visible(preview) && visible(featureList), name + ': missing the preview or feature list')
      const pane = preview.getBoundingClientRect(), list = featureList.getBoundingClientRect()
      const narrow = manager.innerWidth <= 760
      if (narrow) assert(pane.bottom <= list.top + 2, name + ': preview must be above the features at narrow widths')
      else assert(pane.right <= list.left + 2 && Math.abs(pane.top - list.top) <= 2, name + ': preview must be left of the features at desktop widths')
      report.previewLayouts.push({ name, narrow, previewRight: pane.right, previewBottom: pane.bottom, listLeft: list.left, listTop: list.top })
    }
    const examples = {
      'selection-translation': [['mark'], ['.jdx-onboarding-preview-popup', 2], ['.jdx-onboarding-preview-service-name', 6]],
      'outline-translation': [['.jdx-onboarding-preview-outline', 2], ['.jdx-demo-outline-chevron', 6]],
      'bilingual-pdf': [['.jdx-onboarding-preview-topbar', 1], ['.jdx-onboarding-preview-paper-sections[data-columns]', 2], ['.jdx-onboarding-preview-paper-formula', 2], ['.jdx-onboarding-preview-chart-svg', 2]],
      'paper-chat': [['.jdx-onboarding-preview-chat-user', 1], ['.jdx-onboarding-preview-cite-chip', 3]],
      'figure-explanation': [['.jdx-onboarding-preview-chart[data-selected]', 1], ['.jdx-onboarding-preview-chart-svg', 1], ['.jdx-onboarding-preview-chart-action', 1]],
      'paper-analysis': [['.jdx-onboarding-preview-notes-item', 3], ['.jdx-onboarding-preview-note-callout', 1]],
      'scanned-ocr': [['canvas.jdx-onboarding-preview-scan', 1], ['table.jdx-onboarding-preview-table', 1]],
      'classification': [['.jdx-onboarding-preview-scene[data-surface="result"] .jdx-onboarding-preview-checklist-row', 3], ['.jdx-onboarding-preview-folder-chip[data-target]', 2]],
      'frontier-radar': [['.jdx-onboarding-preview-radar-chip', 3], ['.jdx-onboarding-preview-radar-card', 2]],
    }
    const expectExample = id => {
      const pane = previewOf(id)
      const figure = pane?.querySelector('figure[data-preview-feature="' + id + '"]')
      assert(visible(figure) && figure.querySelector('.jdx-onboarding-preview-next')?.textContent, 'Missing demo or Zotero action for ' + id)
      assert(!figure.textContent.includes('演示样例') && !figure.textContent.includes('Worked example'), id + ': demo still contains cluttered sample badge')
      for (const [selector, count] of examples[id] ?? []) {
        const matches = figure.querySelectorAll(selector).length
        assert(count === undefined ? matches >= 1 : matches === count, id + ': wrong number of elements matching ' + selector)
      }
      assert(!figure.querySelector('button, input, select, a[href], [tabindex="0"]'), id + ': demo content must not add keyboard stops')
      assert(figure.scrollWidth <= figure.clientWidth + 2 && pane.scrollWidth <= pane.clientWidth + 2, id + ': demo has horizontal overflow')
      if (id === 'bilingual-pdf' && figure.clientWidth >= 430) {
        const [original, translated] = figure.querySelectorAll('.jdx-onboarding-preview-paper-formula')
        assert(Math.abs(original.getBoundingClientRect().top - translated.getBoundingClientRect().top) <= 2, 'PDF example formulas do not align')
      }
    }
    const expectTasks = expected => {
      const tasks = [...dialog().querySelectorAll('[data-onboarding-task]')].map(node => node.dataset.onboardingTask)
      assert(JSON.stringify([...tasks].sort()) === JSON.stringify([...expected].sort()),
        'Expected configuration tasks ' + JSON.stringify(expected) + '; found ' + JSON.stringify(tasks))
    }
    const reviewSetup = async ids => {
      choose(ids)
      await click('continue-to-setup'); await expectStep('configure')
    }
    const screenshot = async (name, { heightLimit = manager.innerHeight, fullWindow = false } = {}) => {
      let x = 0, y = 0, width = manager.innerWidth, height = heightLimit
      if (dialog().open && !fullWindow) {
        const rect = dialog().getBoundingClientRect()
        x = Math.floor(rect.left)
        y = Math.floor(rect.top)
        width = Math.ceil(rect.right) - x
        height = Math.ceil(rect.bottom) - y
      } else if (heightLimit < manager.innerHeight) {
        for (const node of doc.querySelectorAll('*')) {
          if (!visible(node)) continue
          const text = [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.textContent).join('')
          if (!/jadense-zotero-onboarding-smoke-|127\.0\.0\.1:\d+/u.test(text + (typeof node.value === 'string' ? node.value : ''))) continue
          const top = node.getBoundingClientRect().top
          if (top >= 2) height = Math.min(height, Math.floor(top) - 1)
        }
      }
      const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
      const target = Components.utils.unwaiveXrays(manager)
      const canvas = await capture.canvas(target, target.browsingContext || target.docShell?.browsingContext, x, y, width, height)
      const binary = manager.atob(capture.toBase64(canvas, 'image/png'))
      const file = PathUtils.join(config.outputDir, name + '.png')
      await IOUtils.write(file, Uint8Array.from(binary, c => c.charCodeAt(0)))
      report.screenshots.push(file)
    }
    const appearance = async (theme, width, fontScale) => {
      manager.resizeTo(width, 850)
      Zotero.Prefs.set('extensions.jadenseInZotero.theme', theme, true)
      Zotero.Prefs.set('extensions.jadenseInZotero.fontScale', fontScale, true)
      const root = doc.documentElement
      await waitFor(() => root.dataset.theme === theme && root.style.getPropertyValue('--jdx-font-scale') === String(fontScale / 100)
        && Math.abs(manager.innerWidth - width) <= 32, 'theme, font and window size update')
    }
    const layout = async name => {
      await Zotero.Promise.delay(150)
      const panel = active(), rect = panel.getBoundingClientRect()
      assert(panel.scrollWidth <= panel.clientWidth + 2, name + ': tutorial horizontal overflow')
      assert(rect.left >= -2 && rect.right <= manager.innerWidth + 2, name + ': tutorial outside viewport')
      const buttons = [...panel.querySelectorAll('button')].filter(visible)
      assert(buttons.length, name + ': no reachable actions')
      for (const button of buttons) {
        const bounds = button.getBoundingClientRect()
        assert(bounds.left >= rect.left - 2 && bounds.right <= rect.right + 2, name + ': action outside tutorial')
      }
      report.layouts.push({ name, viewportWidth: manager.innerWidth, viewportHeight: manager.innerHeight, panelWidth: rect.width, scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth })
      if (name.startsWith('01-tour-')) assertPreviewPlacement(name)
      await screenshot(name, { fullWindow: step() === 'intro' || step() === 'welcome' })
    }
    const appearanceMatrix = async name => {
      for (const theme of ['light', 'dark']) {
        await appearance(theme, 1100, 100)
        await layout(name + '-' + config.language + '-' + theme + '-1100')
        await appearance(theme, 720, 150)
        await layout(name + '-' + config.language + '-' + theme + '-720-150')
      }
      await appearance('light', 1100, 100)
    }
    const settings = async (name, tab, group) => {
      await click(name)
      await waitFor(() => doc.getElementById('jadense-settings-tab-' + tab)?.getAttribute('aria-selected') === 'true', name + ' settings tab')
      if (group) await waitFor(() => doc.querySelector('[data-settings-target="' + group + '"]')?.getAttribute('aria-current') === 'page', name + ' settings group')
      assert(!dialog().open && action('resume'), name + ' did not preserve the progress bar')
      await screenshot('settings-' + name, { heightLimit: Math.min(460, manager.innerHeight) })
      await click('resume'); await expectStep('configure')
    }
    const restart = async () => {
      doc.getElementById('jadense-help-toggle').click()
      doc.getElementById('jadense-help-onboarding').click()
      await expectStep('welcome')
      assert(dialog().open, 'Help did not reopen the tutorial')
      await click('start-tour'); await expectStep('intro')
      await click('start-setup'); await expectStep('choose')
    }
    const preference = prefix => Zotero.Prefs.get('extensions.jadenseInZotero.' + prefix, true)
    const fakeModelPrefs = () => {
      Zotero.Prefs.set('extensions.jadenseInZotero.byokConfig', JSON.stringify({ version: 2, activeProviderId: 'onboarding-provider', activeModelId: 'onboarding-model',
        providers: [{ id: 'onboarding-provider', name: 'Synthetic onboarding', protocol: 'openai-chat-completions', baseUrl: config.origin + '/v1', apiKey: config.key }],
        models: [{ id: 'onboarding-model', providerId: 'onboarding-provider', name: 'Synthetic model', model: 'synthetic-onboarding-model', maxOutputTokens: 256 }] }))
      Zotero.Prefs.set('extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: true, models: {
        chat: { route: 'byok', modelId: 'onboarding-model' }, translation: { route: 'byok', modelId: 'onboarding-model' },
      } }), true)
    }
    const verifyOrganizationSetup = async () => {
      await stage('organization-and-sync')
      await reviewSetup(['classification', 'frontier-radar', 'literature-sync'])
      expectTasks(['models', 'connection', 'radar'])
      assert(dialog().querySelector('[data-onboarding-task="models"]')?.dataset.ready === 'true', 'Classification did not reuse the configured Chat model')
      const radarTask = dialog().querySelector('[data-onboarding-task="radar"]')
      assert(radarTask?.dataset.ready === 'false', 'Discovery incorrectly reused the Chat model')
      const radarLabel = config.language === 'en-US' ? 'Frontier Radar model' : '发现前沿模型'
      assert(radarTask.textContent.includes(radarLabel), 'Incorrect localized Radar model label')
      assert(radarTask.textContent.includes('BYOK'), 'Radar setup guidance did not mention the BYOK route')
      await settings('open-radar', 'features', 'literature-radar')
      await screenshot('03f-organization-and-sync')
      report.checks.push('classification-follows-chat-model', 'frontier-radar-model-is-separate', 'sync-requires-account')
    }
    if (config.modelRoutingOnly) {
      await expectStep('welcome')
      fakeModelPrefs()
      await click('start-tour'); await expectStep('intro')
      await click('start-setup'); await expectStep('choose')
      await verifyOrganizationSetup()
      report.state = 'passed'; report.stage = 'complete'; await persist()
      return
    }

    await stage('xiaoyu-greeting')
    await expectStep('welcome')
    const welcome = config.language === 'en-US' ? 'Hi, I’m Xiaoyu' : '你好，我是小玉'
    assert(dialog().open && dialog().querySelector('h2')?.textContent === welcome, 'First use did not show Xiaoyu greeting dialog')
    assert(dialog().querySelector('.jdx-xiaoyu-svg-hero'), 'Xiaoyu welcome portrait missing')
    const pricingNotice = dialog().querySelector('.jdx-onboarding-welcome-notice')
    assert(visible(pricingNotice) && pricingNotice.querySelectorAll('.jdx-onboarding-welcome-notice-item').length === 3, 'Welcome pricing statement missing')
    await appearanceMatrix('00-xiaoyu-welcome')
    await click('start-tour'); await expectStep('intro')
    await click('back-welcome'); await expectStep('welcome')
    await click('start-tour'); await expectStep('intro')

    await stage('welcome-and-feature-previews')
    await appearanceMatrix('01-tour')
    for (const id of featureIDs) await showPreview(id)
    await showPreview('paper-chat', true)
    await screenshot('01a-feature-preview', { fullWindow: true })
    const pointer = new manager.PointerEvent('pointermove', Components.utils.cloneInto({ pointerType: 'mouse' }, manager))
    feature('reading').closest('label').dispatchEvent(pointer)
    assert(previewOf('reading')?.querySelector('figure[data-preview-feature="reading"]'), 'Hover did not switch to the reading demo')
    for (const id of featureIDs) {
      await showPreview(id, true)
      expectExample(id)
      await layout('01-demo-' + id)
    }
    await appearance('dark', 720, 150)
    await showPreview('bilingual-pdf', true)
    expectExample('bilingual-pdf')
    const pane = previewOf('bilingual-pdf').getBoundingClientRect()
    const card = feature('bilingual-pdf').closest('label').getBoundingClientRect()
    const body = dialog().querySelector('.jdx-onboarding-body').getBoundingClientRect()
    assert(card.top >= pane.bottom - 2 && card.bottom <= body.bottom + 2, 'Preview concealed the keyboard-focused PDF feature')
    await layout('01b-feature-preview-' + config.language + '-dark-720-150')
    await appearance('light', 1100, 100)
    feature('paper-chat').click()
    report.checks.push('localized-first-use-modal', 'keyboard-focus-and-pointer-previews', 'welcome-preview-light-dark-large-text',
      'preview-left-on-desktop-and-above-at-narrow-widths', 'illustrations-match-the-feature', 'narrow-preview-preserves-focused-switch')

    await stage('selection-and-empty-plan')
    await click('start-setup'); await expectStep('choose')
    assert(feature('paper-chat').checked, 'Welcome switch did not carry to feature selection')
    await appearanceMatrix('02-feature-selection')
    choose(['paper-chat'])
    await click('back-intro'); await expectStep('intro')
    await click('start-setup'); await expectStep('choose')
    assert(feature('paper-chat').checked, 'Back navigation lost the feature choice')
    await reviewSetup([])
    expectTasks([])
    await screenshot('03a-empty-plan')
    await click('back-choose'); await expectStep('choose')
    await reviewSetup(['reading'])
    expectTasks([])
    report.checks.push('selection-back-retains-choice', 'empty-selection-and-untranslated-reading-no-setup')

    await stage('translation-scopes')
    await click('back-choose'); await expectStep('choose')
    const selectionBefore = preference('selectionTranslationInterface')
    const fullBefore = preference('fullTranslationInterface')
    await reviewSetup(['selection-translation', 'outline-translation', 'reading-translation'])
    expectTasks(['selection', 'document', 'models'])
    assert(preference('selectionTranslationInterface') === selectionBefore && preference('fullTranslationInterface') === fullBefore, 'Choosing features changed translation settings')
    await screenshot('03b-translation-options')
    await settings('open-selection', 'features', 'selection')
    await settings('open-document', 'features', 'pdf-translation')
    await click('use-keyless-selection')
    expectTasks(['selection', 'document', 'models'])
    assert(JSON.parse(preference('selectionTranslationInterface')).kind === 'machine' && preference('fullTranslationInterface') === fullBefore,
      'Keyless selection translation changed the wrong preference')
    await click('use-keyless-document')
    expectTasks(['selection', 'document'])
    assert(JSON.parse(preference('fullTranslationInterface')).kind === 'machine', 'Keyless full translation was not saved')
    await screenshot('03c-keyless-translation')
    report.checks.push('translation-scopes-independent', 'explicit-keyless-saves-only-selected-preference', 'keyless-removes-ai-dependency')

    await stage('personalized-ai-and-engine-plan')
    await click('back-choose'); await expectStep('choose')
    await reviewSetup(['scanned-ocr'])
    expectTasks(['ocr'])
    await screenshot('03-scanned-ocr-only')
    await click('back-choose'); await expectStep('choose')
    await reviewSetup(['bilingual-pdf'])
    expectTasks(['document', 'layout'])
    await screenshot('03-bilingual-pdf-only')
    await click('back-choose'); await expectStep('choose')
    const mixed = ['bilingual-pdf', 'paper-chat', 'figure-explanation', 'paper-analysis', 'scanned-ocr']
    await reviewSetup(mixed)
    expectTasks(['document', 'models', 'ocr', 'layout'])
    await appearanceMatrix('03-personalized-setup')
    dialog().querySelector('.jdx-onboarding-next').scrollIntoView({ block: 'end' })
    await screenshot('03g-where-to-start')
    await settings('open-ai', 'ai')
    await settings('open-connection', 'connection')
    await settings('open-chat', 'features', 'chat')
    fakeModelPrefs()
    manager.close(); await openManager(); await expectStep('configure')
    expectTasks(['document', 'models', 'ocr', 'layout'])
    await waitFor(() => dialog().querySelector('[data-onboarding-task="models"]')?.dataset.ready === 'true', 'configured synthetic model readiness on reopen')
    await click('back-choose'); await expectStep('choose')
    assert(JSON.stringify(selected()) === JSON.stringify(mixed), 'Closing and reopening lost the selected features')
    await click('continue-to-setup'); await expectStep('configure')
    await settings('open-ocr', 'ocr', 'ocr')
    await settings('open-layout', 'ocr', 'layout')
    await click('offline-help')
    await waitFor(() => dialog().querySelectorAll('[data-engine-download-channel]').length === 3, 'GitHub, Baidu and Quark offline sources')
    dialog().querySelector('#jadense-onboarding-offline').scrollIntoView({ block: 'start' })
    await layout('03d-offline-engine-help')
    for (const engine of ['ocr', 'layout']) {
      await click('check-' + engine)
      await waitFor(() => action('check-' + engine) && !action('check-' + engine).disabled, 'read-only engine check')
      assert(step() === 'configure' && dialog().querySelector('[data-onboarding-task="' + engine + '"]')?.dataset.ready === 'false',
        'Missing engine was shown as ready')
    }
    dialog().querySelector('.jdx-onboarding-body').scrollTop = 0
    await screenshot('03e-engines-not-ready')
    report.checks.push('ai-model-dependencies-deduplicated', 'settings-handoffs-and-progress-banner', 'configure-and-selection-survive-reopen',
      'only-requested-engine-appears', 'optional-ocr-and-layout-settings', 'offline-github-baidu-quark', 'read-only-missing-engine-checks')

    await click('back-choose'); await expectStep('choose')
    await verifyOrganizationSetup()

    await stage('completion-and-community')
    const links = [], copies = []
    Zotero.launchURL = url => links.push(String(url))
    const clipboard = Components.utils.unwaiveXrays(manager).navigator.clipboard
    assert(clipboard && typeof clipboard.writeText === 'function', 'Could not stub the isolated window clipboard')
    const previousWrite = Object.getOwnPropertyDescriptor(clipboard, 'writeText')
    Components.utils.exportFunction(text => { copies.push(String(text)) }, clipboard, { defineAs: 'writeText' })
    try {
      await click('finish'); await expectStep('community')
      assert(dialog().textContent.includes('455214858'), 'Completion does not show the QQ group')
      await appearanceMatrix('04-community')
      assert(!links.length && !copies.length, 'Community performed an action without a click')
      await click('copy-qq')
      await waitFor(() => copies.length === 1, 'QQ clipboard action')
      assert(copies[0] === '455214858', 'Clipboard did not receive the QQ group number')
      await click('open-star')
      assert(links.length === 1 && links[0] === 'https://github.com/jadense-ai/jadense-in-zotero', 'Star did not open the plugin repository')
      assert(JSON.parse(preference('starInvitation')).outcome === 'likely', 'Opening GitHub was not recorded as a visit')
      await click('close-community')
    } finally {
      if (previousWrite) Object.defineProperty(clipboard, 'writeText', previousWrite)
      else delete clipboard.writeText
    }
    manager.close(); await openManager(); await Zotero.Promise.delay(200)
    assert(!dialog().open && !action('resume'), 'Completed tutorial reopened automatically')
    report.checks.push('qq-copies-on-click', 'star-opens-repository-on-click', 'completion-survives-reopen')

    await stage('skip-and-manual-restart')
    await restart()
    await click('skip'); await expectStep('skip')
    await screenshot('05-skip-confirmation')
    await click('continue'); await expectStep('choose')
    await click('skip'); await expectStep('skip'); await click('confirm-skip'); await expectStep('community')
    await screenshot('05a-skip-community')
    manager.close(); await openManager(); await expectStep('community')
    assert(dialog().textContent.includes('455214858'), 'Pending community invitation was lost after window close')
    await click('close-community')
    assert(!dialog().open, 'Community close did not dismiss the modal')
    report.checks.push('help-restart', 'skip-can-be-cancelled', 'skipped-community-resumes-until-dismissed')
    report.state = 'passed'; report.stage = 'complete'; await persist()
  } catch (error) {
    report.state = 'failed'; report.error = `${error}\n${error?.stack || ''}`
    report.onboardingDOM = manager?.document?.getElementById('jadense-quick-start-dialog')?.outerHTML
    report.progressDOM = manager?.document?.getElementById('jadense-onboarding-progress')?.outerHTML
    await persist()
  } finally {
    Zotero.launchURL = startBrowser
  }
}

/** 验证程序只终止命令行含本次随机 profile 的进程。 */
async function stopIsolated(child, profileDir) {
  if (process.platform === 'win32') {
    const script = "$taskProfile = $env:JADENSE_ONBOARDING_SMOKE_PROFILE\nGet-CimInstance Win32_Process -Filter \"Name='zotero.exe'\" | Where-Object { $_.CommandLine -like ('*' + $taskProfile + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
    const stopper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, JADENSE_ONBOARDING_SMOKE_PROFILE: profileDir }, windowsHide: true, stdio: 'ignore' })
    await new Promise((resolve, reject) => { stopper.once('error', reject); stopper.once('exit', code => code === 0 ? resolve() : reject(new Error('Unable to stop isolated Zotero'))) })
  } else if (child?.exitCode === null) child.kill('SIGTERM')
  await delay(500)
}

/** 清理前核对随机测试目录，禁止递归操作其他目录。 */
async function removeIsolated(root) {
  const target = await realpath(root), temp = await realpath(tmpdir())
  if (path.dirname(target) !== temp || !path.basename(target).startsWith('jadense-zotero-onboarding-smoke-')) throw new Error('Refused cleanup outside the isolated test root')
  await rm(target, { recursive: true, force: true })
}

async function main() {
  const args = process.argv.slice(2)
  const executable = option(args, '--zotero') ?? (args[0]?.startsWith('-') ? undefined : args[0]) ?? process.env.ZOTERO_EXE
  if (!executable) throw new Error('Usage: node scripts/smoke-onboarding.mjs <Zotero executable> [--xpi file] [--output directory] [--language zh-CN|en-US] [--model-routing-only] [--keep-temp]')
  const timeout = Number(option(args, '--timeout-ms') ?? 180000)
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('The smoke timeout must be positive')
  const { facts, version } = await loadReleaseContext()
  const xpi = path.resolve(option(args, '--xpi') ?? buildReleasePaths(facts, version).artifactPath)
  const outputDir = path.resolve(option(args, '--output') ?? '../../outputs/zotero-onboarding/native')
  const root = await mkdtemp(path.join(tmpdir(), 'jadense-zotero-onboarding-smoke-'))
  const profileDir = path.join(root, 'profile'), dataDir = path.join(root, 'data'), extensionsDir = path.join(profileDir, 'extensions')
  const reportPath = path.join(outputDir, 'onboarding-report.json')
  const stub = await startStub()
  let child, stdout, stderr, passed = false
  try {
    await mkdir(extensionsDir, { recursive: true }); await mkdir(dataDir, { recursive: true }); await mkdir(outputDir, { recursive: true })
    const pluginID = facts.manifest.applications.zotero.id
    await copyFile(xpi, path.join(extensionsDir, pluginID + '.xpi'))
    const config = { pluginID, profileDir, dataDir, outputDir, reportPath, origin: stub.origin, key: SYNTHETIC_KEY,
      language: option(args, '--language') ?? 'zh-CN', modelRoutingOnly: args.includes('--model-routing-only') }
    const zip = new JSZip()
    zip.file('manifest.json', JSON.stringify({ manifest_version: 2, name: 'Isolated onboarding smoke', version: '1.0.0', applications: { zotero: { id: COMPANION_ID, update_url: 'https://example.invalid/onboarding-updates.json', strict_min_version: '9.0', strict_max_version: '10.0.*' } } }))
    zip.file('bootstrap.js', [`const config = ${JSON.stringify(config)};`, runHarness.toString(), 'function startup() { void runHarness(config).catch(error => Zotero.logError(error)); }', 'function shutdown() {}', 'function install() {}', 'function uninstall() {}'].join('\n'))
    await writeFile(path.join(extensionsDir, COMPANION_ID + '.xpi'), await zip.generateAsync({ type: 'nodebuffer' }))
    await writeFile(path.join(profileDir, 'user.js'), ['user_pref("extensions.autoDisableScopes", 0);', 'user_pref("extensions.enabledScopes", 15);', 'user_pref("extensions.update.enabled", false);', 'user_pref("intl.locale.requested", "zh-CN");', `user_pref("extensions.jadenseInZotero.displayLanguage", ${JSON.stringify(config.language)});`].join('\n'))
    await writeFile(reportPath, JSON.stringify({ state: 'starting', stage: 'launching-isolated-zotero' }))
    stdout = await open(path.join(outputDir, 'zotero.stdout.log'), 'w'); stderr = await open(path.join(outputDir, 'zotero.stderr.log'), 'w')
    child = spawn(executable, ['-no-remote', '-profile', profileDir, '-datadir', dataDir, '-ZoteroDebugText'], { windowsHide: true, stdio: ['ignore', stdout.fd, stderr.fd] })
    let spawnError, previousStage, report
    child.once('error', error => { spawnError = error })
    const end = Date.now() + timeout
    while (Date.now() < end) {
      if (spawnError) throw spawnError
      report = await readFile(reportPath, 'utf8').then(JSON.parse).catch(() => undefined)
      if (report?.stage !== previousStage) { previousStage = report?.stage; console.log('Onboarding smoke:', previousStage) }
      if (report?.state === 'failed') throw new Error(report.error)
      if (report?.state === 'passed') break
      await delay(250)
    }
    if (report?.state !== 'passed') throw new Error(`Onboarding smoke timed out at ${report?.stage}`)
    if (stub.requests.length) throw new Error(`Expected zero model requests, received ${JSON.stringify(stub.requests)}`)
    passed = true
    console.log(`Onboarding native smoke passed: ${report.checks.length} checks; ${report.screenshots.length} screenshots. Report: ${reportPath}`)
  } finally {
    if (child) await stopIsolated(child, profileDir)
    await Promise.all([stdout?.close(), stderr?.close()])
    await new Promise(resolve => stub.server.close(resolve))
    await writeFile(path.join(outputDir, 'stub-requests.json'), JSON.stringify({ requests: stub.requests }, null, 2))
    await writeFile(path.join(outputDir, 'verification.json'), JSON.stringify({ passed, xpi, root, reportPath, isolatedProfile: true, realCredentials: false, realProviderRequests: false, engineDownloads: false }, null, 2))
    if (passed && !args.includes('--keep-temp')) {
      await removeIsolated(root)
    } else console.log('Isolated smoke profile retained:', root)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1 })
