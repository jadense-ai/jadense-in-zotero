/* global fixtureAPI */
/** 验证两种设置入口读写同一组模型推理档位。 */

export async function verifyByokThinking({ Zotero, manager, waitFor, assert, screenshot, report, findWindowContaining }) {
  const pref = 'extensions.jadenseInZotero.byokConfig'
  const saved = () => JSON.parse(fixtureAPI().settingsPrefs(Zotero).get(pref))
  const modelId = 'byok-thinking-smoke'
  const managerDoc = manager.document
  const get = id => managerDoc.getElementById(id)
  get('jadense-manager-nav-settings').click()
  get('jadense-settings-tab-ai').click()
  const list = get('jadense-manager-byok-model-select')
  const row = await waitFor(() => list.querySelector(`button[data-model-id="${modelId}"]`), 'BYOK model row')
  row.click()
  const editor = get('jadense-manager-byok-model-editor')
  const activeRow = list.querySelector(`button[data-model-id="${modelId}"]`)
  assert(activeRow && !activeRow.hidden && !editor.hidden, 'Manager model row disappeared or editor stayed hidden')
  const control = get('jadense-manager-byok-thinking-levels')
  const trigger = control.querySelector('.jdx-byok-thinking-trigger')
  trigger.click()
  const popup = control.querySelector('.jdx-byok-thinking-popup')
  assert(control.querySelector('[data-effort="low"]')?.checked && control.querySelector('[data-effort="medium"]')?.checked, 'Saved efforts not selected')
  const search = control.querySelector('input[type=search]')
  search.value = 'ultra'; search.dispatchEvent(new manager.Event('input', { bubbles: true }))
  control.querySelector('input[data-effort="ultra"]').click()
  const custom = control.querySelector('.jdx-byok-thinking-add input')
  custom.value = 'native-extra'
  custom.dispatchEvent(new manager.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  search.dispatchEvent(new manager.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert(popup.hidden && managerDoc.activeElement === trigger, 'Manager Escape did not restore focus')
  trigger.click()
  const bounds = popup.getBoundingClientRect()
  assert(bounds.width > 0 && bounds.left >= 0 && bounds.right <= manager.innerWidth + 2, 'Manager popup overflow')
  await screenshot('byok-thinking-manager', manager)
  get('jadense-manager-byok-save').click()
  await waitFor(() => saved().models.find(model => model.id === modelId)?.thinkingEfforts?.includes('native-extra'), 'Manager saved custom efforts')
  assert(saved().models.find(model => model.id === modelId).thinkingEfforts.join(',') === 'low,medium,ultra,native-extra', 'Manager saved incorrect effort set')
  report.checks.push('byok-manager-multiselect-custom-keyboard-save')

  await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
  const preferences = await waitFor(() => findWindowContaining('jadense-in-zotero-preferences-pane'), 'native BYOK Preferences')
  const nativeDoc = preferences.document
  nativeDoc.getElementById('jadense-in-zotero-settings-tab-byok').click()
  const native = id => nativeDoc.getElementById(id)
  const nativeList = native('jadense-in-zotero-byok-model-select')
  const nativeRow = await waitFor(() => nativeList.querySelector(`button[data-model-id="${modelId}"]`), 'native BYOK model row')
  nativeRow.click()
  const nativeEditor = native('jadense-in-zotero-byok-model-editor')
  const activeNativeRow = nativeList.querySelector(`button[data-model-id="${modelId}"]`)
  assert(activeNativeRow && !activeNativeRow.hidden && !nativeEditor.hidden, 'Preferences model row disappeared or editor stayed hidden')
  const nativeControl = native('jadense-in-zotero-byok-thinking-levels')
  const nativeTrigger = nativeControl.querySelector('.jdx-byok-thinking-trigger')
  nativeTrigger.click()
  const nativeSearch = nativeControl.querySelector('input[type=search]')
  nativeSearch.value = 'max'; nativeSearch.dispatchEvent(new preferences.Event('input', { bubbles: true }))
  nativeControl.querySelector('input[data-effort="max"]').click()
  const nativeCustom = nativeControl.querySelector('.jdx-byok-thinking-add input')
  nativeCustom.value = 'native-second'
  nativeCustom.dispatchEvent(new preferences.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await screenshot('byok-thinking-preferences', preferences)
  native('jadense-in-zotero-byok-save').click()
  await waitFor(() => saved().models.find(model => model.id === modelId)?.thinkingEfforts?.includes('native-second'), 'Preferences saved custom efforts')
  nativeList.querySelector(`button[data-model-id="${modelId}"]`).click()
  nativeControl.querySelector('.jdx-byok-thinking-trigger').click()
  nativeControl.querySelector('.jdx-byok-thinking-reset').click()
  native('jadense-in-zotero-byok-save').click()
  await waitFor(() => !saved().models.find(model => model.id === modelId)?.thinkingEfforts, 'Preferences restored default efforts')
  preferences.close()
  report.checks.push('byok-preferences-multiselect-custom', 'byok-preferences-restore-default')
}

if (import.meta.main) {
  import('./smoke-research.mjs')
    .then(({ main }) => main([...process.argv.slice(2), '--byok-thinking-only']))
    .catch(error => { console.error(error); process.exitCode = 1 })
}
