/** 设置宿主专项：复用隔离安装夹具，检查真实 Zotero 偏好与工作台的可见性和交互。 */

/** 此函数只在夹具核验过的隔离 profile 中执行，不读取用户真实设置。 */
export async function verifySettingsHosts({ Zotero, manager, waitFor, assert, screenshot, report, findWindowContaining, lifecycleOnly }) {
  const pause = () => Zotero.Promise.delay(250)
  const managerDoc = manager.document
  managerDoc.getElementById('jadense-manager-nav-settings').click()
  managerDoc.getElementById('jadense-settings-tab-general').click()
  await screenshot('settings-host-manager-before', manager)

  const activeObservers = new Map()
  const belongsToPane = observer => observer.source?.includes('/content/preferences.js')
  const register = Zotero.Prefs.registerObserver, unregister = Zotero.Prefs.unregisterObserver
  Zotero.Prefs.registerObserver = function (...args) {
    const id = register.apply(this, args)
    activeObservers.set(id, { key: args[0], source: new Error().stack })
    return id
  }
  Zotero.Prefs.unregisterObserver = function (id) {
    activeObservers.delete(id)
    return unregister.call(this, id)
  }
  await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
  const preferences = await waitFor(() => findWindowContaining('jadense-in-zotero-preferences-pane'), 'settings preferences window')
  const doc = preferences.document
  const root = doc.getElementById('jadense-in-zotero-preferences-pane')
  await waitFor(() => root.querySelector('[data-classification-settings-host] button'), 'native settings initialization')
  report.preferencesObserversRegistered = [...activeObservers.values()].filter(belongsToPane).length
  assert(report.preferencesObserversRegistered > 0, 'Missing native preference observers')
  const selectNative = key => {
    doc.getElementById(`jadense-in-zotero-settings-tab-${key}`).click()
    root.scrollIntoView({ block: 'start' })
  }
  const native = id => doc.getElementById(`jadense-in-zotero-${id}`)
  const savedByok = () => JSON.parse(Zotero.Prefs.get('extensions.jadenseInZotero.byokConfig'))
  const tabs = [...root.querySelectorAll('.jdx-pref-tabs [role="tab"]')]
  assert(tabs.length >= 2 && tabs.filter(tab => tab.tabIndex === 0).length === 1, 'Native tab navigation is incomplete')
  tabs[0].dispatchEvent(new preferences.KeyboardEvent('keydown', { key: 'End', bubbles: true }))
  assert(tabs.at(-1).getAttribute('aria-selected') === 'true' && doc.activeElement === tabs.at(-1), 'End did not select BYOK')
  tabs.at(-1).dispatchEvent(new preferences.KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
  assert(tabs[0].getAttribute('aria-selected') === 'true', 'Home did not select General')
  report.checks.push('settings-native-keyboard-tabs')

  selectNative('byok')
  native('byok-key-toggle').click()
  assert(native('byok-key-input').type === 'text', 'Native key visibility toggle did not reveal the field')
  native('byok-key-toggle').click()
  assert(native('byok-key-input').type === 'password', 'Native key visibility toggle did not mask the field')
  native('byok-provider-name').value = 'Synthetic settings provider'
  native('byok-base-url').value = 'https://synthetic.invalid/v1'
  native('byok-key-input').value = 'synthetic-settings-key'
  native('byok-provider-save').click()
  assert(savedByok().providers.some(provider => provider.name === 'Synthetic settings provider'), 'Native provider was not saved')
  native('byok-model-new').click()
  native('byok-model-name').value = 'Synthetic settings model'
  native('byok-model').value = 'synthetic-settings-model'
  native('byok-context-window').value = '32000'
  native('byok-max-output-tokens').value = '4096'
  native('byok-save').click()
  assert(savedByok().models.some(model => model.model === 'synthetic-settings-model'), 'Native model was not saved')
  native('byok-provider-name').value = 'Unsaved provider draft'
  selectNative('general'); selectNative('byok')
  assert(native('byok-provider-name').value === 'Unsaved provider draft', 'Native tab switching discarded the provider draft')
  selectNative('jadense')
  const savedConnection = Zotero.Prefs.get('extensions.jadenseInZotero.token')
  assert(native('authorize') && !native('token-input'), 'Expected browser account authorization in native settings')
  selectNative('general'); selectNative('jadense')
  assert(Zotero.Prefs.get('extensions.jadenseInZotero.token') === savedConnection, 'Tab switching changed the saved account')
  report.checks.push('settings-native-provider-model-save', 'settings-native-tab-drafts', 'settings-native-browser-authorization')

  if (!lifecycleOnly) {
    for (const key of ['general', 'features', 'ocr', 'byok']) {
      selectNative(key)
      const panel = root.querySelector(`[data-settings-section="${key}"]`)
      assert(panel.clientWidth > 0 && panel.scrollWidth <= panel.clientWidth + 2, 'Native settings overflow in ' + key)
    }
    await screenshot('settings-host-preferences', preferences)
    report.checks.push('settings-native-panels-reachable')
  }

  selectNative('byok')
  native('byok-model-select').querySelector('[data-model-id]').click()
  const thinking = native('byok-thinking-levels')
  thinking.scrollIntoView({ block: 'center' })
  thinking.querySelector('.jdx-byok-thinking-trigger').click()
  await pause()
  const thinkingBox = thinking.querySelector('.jdx-byok-thinking-popup').getBoundingClientRect()
  assert(thinkingBox.top >= 0 && thinkingBox.bottom <= preferences.innerHeight + 2 && thinkingBox.right <= preferences.innerWidth + 2, 'Native thinking popup is clipped')
  thinking.dispatchEvent(new preferences.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  report.checks.push('settings-native-key-visibility', 'settings-native-model-edit-popup')

  selectNative('features')
  const features = root.querySelector('[data-settings-section="features"]')
  features.querySelector('[data-settings-target="document"]').click()
  features.querySelector('[data-settings-task="document"] .jdx-ocr-summary button').click()
  assert(!root.querySelector('[data-settings-section="ocr"]').hidden, 'Configure OCR did not select the native dependency tab')
  selectNative('features')
  features.querySelector('[data-settings-target="pdf-translation"]').click()
  features.querySelector('[data-pdf-translation-settings] .jdx-manager-actions button').click()
  assert(!root.querySelector('[data-external-dependency="layout"]').hidden && !root.querySelector('[data-settings-section="ocr"]').hidden, 'Configure layout engine did not reveal the dependency section')
  managerDoc.getElementById('jadense-settings-tab-features').click()
  selectNative('features'); features.querySelector('[data-settings-target="chat"]').click()
  native('auto-follow-chat-model').click()
  await waitFor(() => managerDoc.getElementById('jadense-auto-follow-chat-model').checked === native('auto-follow-chat-model').checked, 'model-follow cross-window synchronization')
  report.checks.push('settings-native-dependency-navigation', 'settings-native-manager-preference-sync')

  preferences.close()
  await pause()
  report.preferencesObserversAfterClose = [...activeObservers.values()].filter(belongsToPane).length
  report.remainingPreferenceObservers = [...activeObservers.values()]
  Zotero.Prefs.registerObserver = register
  Zotero.Prefs.unregisterObserver = unregister
  assert(report.preferencesObserversAfterClose === 0, `Native preferences leaked ${report.preferencesObserversAfterClose} preference observers after closing`)
  // 工作台关闭后，原生偏好仍能独立读取已保存的配置。
  manager.close()
  await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
  const reopened = await waitFor(() => findWindowContaining('jadense-in-zotero-preferences-pane'), 'reopened native settings')
  await waitFor(() => reopened.document.querySelector('.jdx-pref-tabs [role="tab"]'), 'reopened native tabs')
  reopened.document.getElementById('jadense-in-zotero-settings-tab-byok').click()
  assert(reopened.document.getElementById('jadense-in-zotero-byok-provider-name').value === 'Synthetic settings provider', 'Reopened settings did not restore the saved provider')
  const savedModel = savedByok().models.find(model => model.model === 'synthetic-settings-model')
  assert(reopened.document.querySelector(`[data-model-id="${savedModel.id}"]`), 'Reopening lost the saved model')
  reopened.close()
  report.checks.push('settings-native-unload-no-observer-leak', 'settings-native-reopen-without-manager', 'settings-saved-provider-model-restore')
}

if (import.meta.main) {
  import('./smoke-research.mjs')
    .then(({ main }) => main([...process.argv.slice(2), '--settings-hosts-only']))
    .catch(error => { console.error(error); process.exitCode = 1 })
}
