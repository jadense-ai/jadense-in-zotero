import { settingsPrefs } from "./settings-store"
import { createModelSelect } from './ui/model-select'
/** OCR 服务设置：草稿不影响运行任务，保存时显式选择服务并确认上传范围。 */
import type { ZoteroLike } from './runtime'
import { CLOUD_OCR_SERVICES, OCR_ENGINE_PREF, cloudOCRConfig, cloudEndpoint, ocrEngine, saveCloudOCRConfig, type CloudOCREngine, type OCREngine } from './cloud-ocr-config'
import { testCloudOCR } from './cloud-ocr'
import { CloudOCRError } from './cloud-ocr-client'
import { createJdxSelect } from './custom-select'
import { uiText } from './ui-preferences'
import { modeEnabled, observeJadenseMode, saveOCREngine } from './jadense-mode-state'
import { jadenseAiClient } from './jadense-ai'
import { jadenseOCRSnapshot } from './jadense-ocr'
import { observeOCRProgress } from './local-ocr'

export function wireCloudOCRSettings(host: ZoteroLike, root: HTMLElement, onEngine: (engine: OCREngine) => void) {
  const doc = root.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]; node.textContent = text; return node
  }
  const section = make('section'); section.className = 'jdx-ocr-section'
  const selector = make('div'), select = createJdxSelect(selector, { ariaLabel: uiText('cloud-ocr-settings.ocr-engine') })
  const setOptions = () => select.setOptions([{ value: 'local', label: uiText('cloud-ocr-settings.local-ocr') }, ...(modeEnabled(host) ? [{ value: 'jadense', label: uiText('cloud-ocr-settings.jadense-academic') }] : []), ...Object.entries(CLOUD_OCR_SERVICES).map(([value, service]) => ({ value, label: service.name }))], ocrEngine(host))
  setOptions()
  const cloud = make('div'), endpoint = make('input'), model = make('input'), key = make('input')
  endpoint.type = 'url'; key.type = 'password'; key.autocomplete = 'off'; model.type = 'text'
  endpoint.dataset.ocrSetting = 'endpoint'; model.dataset.ocrSetting = 'model'; key.dataset.ocrSetting = 'key'
  const field = (name: string, input: HTMLElement) => { const label = make('label', name); label.className = 'jdx-cloud-ocr-field'; label.append(input); return label }
  const consent = make('input'); consent.type = 'checkbox'
  const consentLabel = make('label', uiText('cloud-ocr-settings.i-agree-to-send-pdfs-or-selected')); consentLabel.prepend(consent); consentLabel.className = 'jdx-cloud-ocr-consent'
  const link = make('a', uiText('cloud-ocr-settings.get-an-api-key')); link.target = '_blank'; link.rel = 'noopener noreferrer'
  link.addEventListener('click', event => { event.preventDefault(); const engine = select.getValue() as CloudOCREngine; const url = CLOUD_OCR_SERVICES[engine]?.link; if (url) (host as ZoteroLike & { launchURL?(url: string): void }).launchURL?.(url) })
  const save = make('button', uiText('cloud-ocr-settings.save-and-use')), test = make('button', uiText('cloud-ocr-settings.test-ocr')), stop = make('button', uiText('cloud-ocr-settings.stop-test'))
  for (const b of [save, test, stop]) { b.type = 'button'; b.className = 'jdx-button' }
  stop.hidden = true
  const status = make('p'); status.setAttribute('role', 'status'); status.dataset.ocrSummaryState = 'unchecked'
  const preset = make('div'), models = createModelSelect(preset, { ariaLabel: uiText('cloud-ocr-settings.model-preset') })
  models.setOptions([{ value: 'deepseek-ai/DeepSeek-OCR', label: 'DeepSeek-OCR' }, { value: 'PaddlePaddle/PaddleOCR-VL', label: 'PaddleOCR-VL' }], 'deepseek-ai/DeepSeek-OCR')
  models.onChange(value => { model.value = value; status.dataset.ocrSummaryState = 'unchecked' })
  for (const field of [endpoint, model, key, consent]) field.addEventListener('input', () => { status.dataset.ocrSummaryState = 'unchecked' })
  const actions = make('div'); actions.className = 'jdx-actions'; actions.append(save, test, stop)
  cloud.append(field('API URL', endpoint), preset, field(uiText('cloud-ocr-settings.model'), model), field('API Key / Token', key), link, make('p', uiText('cloud-ocr-settings.the-test-sends-a-built-in-image')), consentLabel, actions, status)
  const managed = make('div'), managedInfo = make('p'), managedStatus = make('p'), managedTest = make('button', uiText('cloud-ocr-settings.test-ocr')), localReady = make('p')
  managedTest.type = 'button'; managedTest.className = 'jdx-button'; managedStatus.setAttribute('role', 'status')
  const managedStop = make('button', uiText('cloud-ocr-settings.stop-test')); managedStop.type = 'button'; managedStop.className = 'jdx-button'; managedStop.hidden = true
  managed.append(managedInfo, make('p', uiText('cloud-ocr-settings.uses-jadense-points-testing-sends-a-built')), managedTest, managedStop, managedStatus, localReady)
  const overviewStatus = make('p'); overviewStatus.setAttribute('role', 'status')
  section.append(make('h4', uiText('cloud-ocr-settings.ocr-engine')), selector, overviewStatus, cloud, managed); root.append(section)
  let disposed = false, revision = 0, originalEndpoint = '', originalConsent = false, controller: AbortController | undefined
  const load = async () => {
    const current = ++revision, engine = select.getValue() as OCREngine
    cloud.hidden = engine === 'local' || engine === 'jadense'; managed.hidden = engine !== 'jadense'; onEngine(engine)
    if (engine === 'local') return
    if (engine === 'jadense') {
      managedInfo.textContent = uiText('cloud-ocr-settings.provided-by-jadense')
      try { const catalog = await jadenseAiClient(host).getZoteroAiCapabilities(); if (!disposed && revision === current) managedInfo.textContent = `${catalog.ocr.displayName ?? uiText('cloud-ocr-settings.not-configured')} · ${catalog.ocr.available ? uiText('cloud-ocr-settings.account-connected') : uiText('cloud-ocr-settings.check-permissions-subscription-or-service-configuration')}` }
      catch { if (!disposed && revision === current) managedInfo.textContent = uiText('cloud-ocr-settings.connect-your-jadense-account-first') }
      return
    }
    status.dataset.ocrEngine = engine; status.dataset.ocrSummaryState = 'unchecked'
    status.textContent = ''; save.disabled = test.disabled = true
    const config = await cloudOCRConfig(host, engine)
    if (disposed || revision !== current) return
    endpoint.value = originalEndpoint = config.endpoint; model.value = config.model; key.value = config.key; consent.checked = originalConsent = config.consent
    preset.hidden = engine !== 'siliconflow'; models.setValue(config.model)
    link.hidden = !CLOUD_OCR_SERVICES[engine].link; link.href = CLOUD_OCR_SERVICES[engine].link
    save.disabled = test.disabled = false
  }
  endpoint.addEventListener('input', () => { consent.checked = endpoint.value.replace(/\/$/u, '') === originalEndpoint ? originalConsent : false })
  const execute = async (testing: boolean) => {
    const engine = select.getValue() as CloudOCREngine
    if (!Object.hasOwn(CLOUD_OCR_SERVICES, engine)) return
    status.dataset.ocrSummaryState = 'checking'
    controller = new AbortController(); save.disabled = test.disabled = true; select.setDisabled(true); stop.hidden = !testing
    try {
      const config = { engine, endpoint: cloudEndpoint(endpoint.value), model: model.value.trim(), key: key.value.trim(), consent: consent.checked }
      if (!config.consent || !config.key || !config.model) { status.dataset.ocrSummaryState = 'unchecked'; status.textContent = uiText('cloud-ocr-settings.enter-a-key-and-model-and-confirm'); return }
      if (testing) {
        status.textContent = uiText('cloud-ocr-settings.recognizing-the-test-image')
        const text = await testCloudOCR(host, config, doc, controller.signal)
        if (!disposed) status.textContent = uiText('cloud-ocr-settings.connected') + text.slice(0, 300)
      } else {
        const persistent = await saveCloudOCRConfig(host, config)
        await saveOCREngine(host, engine)
        originalEndpoint = config.endpoint; originalConsent = true
        status.textContent = persistent ? uiText('cloud-ocr-settings.saved-your-key-remains-available-after-restart') : uiText('cloud-ocr-settings.could-not-save-your-key-permanently-unlock')
      }
      const saved = await cloudOCRConfig(host, engine)
      const matchesSaved = saved.endpoint === config.endpoint && saved.model === config.model && saved.key === config.key && saved.consent === config.consent
      status.dataset.ocrSummaryState = testing ? matchesSaved ? 'verified' : 'unchecked' : 'configured'
    } catch (error) { status.dataset.ocrSummaryState = 'error'; if (!disposed) status.textContent = controller.signal.aborted ? uiText('cloud-ocr-settings.stopped-waiting-remote-processing-and-billing-may') : error instanceof CloudOCRError ? error.message : uiText('cloud-ocr-settings.configuration-or-connection-failed-check-the-https') }
    finally { if (!disposed) { save.disabled = test.disabled = false; select.setDisabled(false); stop.hidden = true }; controller = undefined }
  }
  save.addEventListener('click', () => { void execute(false) }); test.addEventListener('click', () => { void execute(true) }); stop.addEventListener('click', () => controller?.abort())
  managedTest.addEventListener('click', () => { void (async () => {
    controller = new AbortController(); managedTest.disabled = true; select.setDisabled(true); managedStop.hidden = false; managedStatus.textContent = uiText('cloud-ocr-settings.testing')
    try { const config = await jadenseOCRSnapshot(host, controller.signal); const text = await testCloudOCR(host, config, doc, controller.signal); if (!disposed) managedStatus.textContent = text.slice(0, 300) }
    catch (error) { if (!disposed) managedStatus.textContent = error instanceof Error ? error.message : uiText('cloud-ocr-settings.ocr-failed') }
    finally { if (!disposed) { managedTest.disabled = false; select.setDisabled(false); managedStop.hidden = true }; controller = undefined }
  })() })
  managedStop.addEventListener('click', () => controller?.abort())
  select.onChange(async value => {
    try { if (value === 'local' || value === 'jadense') await saveOCREngine(host, value) }
    catch {
      select.setValue(ocrEngine(host))
      overviewStatus.textContent = uiText('cloud-ocr-settings.could-not-save-the-ocr-engine-retry')
    }
    void load()
  }); void load()
  const stopMode = observeJadenseMode(host, () => { setOptions(); void load() })
  const stopReady = observeOCRProgress(host, progress => { if (progress.stage === 'ready') localReady.textContent = uiText('cloud-ocr-settings.local-ocr-is-ready-you-can-select') })
  let observer: unknown
  try { observer = settingsPrefs(host)?.registerObserver?.(OCR_ENGINE_PREF, () => { const engine = ocrEngine(host); if (select.getValue() !== engine) { select.setValue(engine); void load() } }, true) } catch { /* 状态同步失败不影响保存。 */ }
  return () => { stopMode(); stopReady(); if (observer !== undefined) settingsPrefs(host)?.unregisterObserver?.(observer); disposed = true; revision++; controller?.abort(); key.value = ''; select.destroy(); models.destroy(); section.remove() }
}
