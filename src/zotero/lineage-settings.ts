/** 沿波讨源（OpenAlex）双宿主设置：API Key、申请指引、施引上限与本地缓存。 */
import { createLineageProfileCache } from './lineage-cache'
import { forgetLineageCredential, hasLineageCredential, saveLineageCredential } from './lineage-credential'
import { openHelpLink } from './manager-help'
import type { ZoteroLike } from './runtime'
import { afterSettingsWrite, trySettingsWrite } from './settings-save'
import { settingsPrefs } from './settings-store'
import { setByokSecretToggleIcon } from './ui/byok-model-editor'
import { createJdxSelect } from './ui/select'
import { uiText } from './ui-preferences'

export const LINEAGE_CITATIONS_LIMIT_PREF = 'extensions.jadenseInZotero.lineage.citationsLimit'
export const LINEAGE_CITATIONS_LIMIT_OPTIONS = [20, 50, 100, 200] as const
export const DEFAULT_LINEAGE_CITATIONS_LIMIT = 50
export const OPENALEX_API_KEY_URL = 'https://openalex.org/settings/api'
export const OPENALEX_HOME_URL = 'https://openalex.org'

export type LineageCitationsLimit = (typeof LINEAGE_CITATIONS_LIMIT_OPTIONS)[number]

const SVG_NS = 'http://www.w3.org/2000/svg'

export function normalizeLineageCitationsLimit(value: unknown): LineageCitationsLimit {
  const numeric = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  return (LINEAGE_CITATIONS_LIMIT_OPTIONS as readonly number[]).includes(numeric)
    ? (numeric as LineageCitationsLimit)
    : DEFAULT_LINEAGE_CITATIONS_LIMIT
}

export function readLineageCitationsLimit(host: ZoteroLike): LineageCitationsLimit {
  try {
    const raw = settingsPrefs(host)?.get(LINEAGE_CITATIONS_LIMIT_PREF, true)
    return normalizeLineageCitationsLimit(raw)
  } catch {
    return DEFAULT_LINEAGE_CITATIONS_LIMIT
  }
}

export async function saveLineageCitationsLimit(host: ZoteroLike, limit: number): Promise<void> {
  const normalized = normalizeLineageCitationsLimit(limit)
  const prefs = settingsPrefs(host)
  if (!prefs?.set) throw new Error('LINEAGE_PREFS_UNAVAILABLE')
  await prefs.set(LINEAGE_CITATIONS_LIMIT_PREF, normalized, true)
}

export function observeLineageCitationsLimit(host: ZoteroLike, listener: () => void): () => void {
  let observer: unknown
  try {
    observer = settingsPrefs(host)?.registerObserver?.(LINEAGE_CITATIONS_LIMIT_PREF, listener, true)
  } catch {
    return () => {}
  }
  if (observer === undefined) return () => {}
  return () => {
    try { settingsPrefs(host)?.unregisterObserver?.(observer) } catch { /* 卸载阶段容忍宿主销毁 */ }
  }
}

function externalLinkIcon(doc: Document) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'jdx-lineage-ext-icon')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const d of ['M9.5 2.5h4v4', 'M7 9l6.5-6.5', 'M12.5 9v3.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1H7']) {
    const path = doc.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function setInlineStatus(node: HTMLElement, text: string, kind: 'success' | 'error' | '' = '') {
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function mountLineageSettings(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, copy = '') => {
    const element = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K]
    if (copy) element.textContent = copy
    return element
  }

  const container = make('div')
  container.className = 'jdx-lineage-settings'
  const intro = make('p', uiText('lineage-settings.citation-lineage-reads-your-local-library-and'))
  intro.className = 'jdx-manager-settings-note jdx-pref-card-note jdx-lineage-intro'

  // 1. OpenAlex API Key
  const keyRow = make('div')
  keyRow.className = 'jdx-feature-model-row jdx-pref-field'
  const keyHeader = make('div')
  keyHeader.className = 'jdx-lineage-key-heading'
  const keyInputId = `jadense-lineage-key-${Math.random().toString(36).slice(2, 8)}`
  const keyHeading = make('h3')
  const keyLabel = make('label', 'OpenAlex API Key')
  keyLabel.htmlFor = keyInputId
  keyHeading.append(keyLabel)
  const keyBadge = make('span')
  keyBadge.className = 'jdx-lineage-key-badge'
  keyBadge.dataset.lineageKeyBadge = ''
  const keyBadgeDot = make('span')
  keyBadgeDot.className = 'jdx-lineage-key-dot'
  keyBadgeDot.setAttribute('aria-hidden', 'true')
  const keyBadgeText = make('span')
  keyBadge.append(keyBadgeDot, keyBadgeText)
  keyHeader.append(keyHeading, keyBadge)

  const keyControls = make('div')
  keyControls.className = 'jdx-settings-controls jdx-manager-field jdx-pref-field'
  const secretWrap = make('div')
  secretWrap.className = 'jdx-manager-secret-input jdx-pref-secret-input'
  const keyInput = make('input')
  keyInput.id = keyInputId
  keyInput.type = 'password'
  keyInput.autocomplete = 'new-password'
  keyInput.spellcheck = false
  keyInput.dataset.lineageKeyInput = ''
  keyInput.placeholder = uiText('lineage-settings.enter-or-replace-your-openalex-api-key')
  const keyHelpId = `${keyInputId}-help`
  keyInput.setAttribute('aria-describedby', keyHelpId)

  let revealed = false
  const keyToggle = make('button')
  keyToggle.type = 'button'
  keyToggle.className = 'jdx-manager-secret-toggle jdx-pref-secret-toggle'
  keyToggle.dataset.lineageKeyToggle = ''
  const syncSecretToggle = () => {
    keyInput.type = revealed ? 'text' : 'password'
    keyToggle.setAttribute('aria-pressed', String(revealed))
    const label = revealed ? uiText('lineage-settings.hide-api-key') : uiText('lineage-settings.show-api-key')
    keyToggle.setAttribute('aria-label', label)
    keyToggle.title = label
    setByokSecretToggleIcon(keyToggle, revealed)
  }
  syncSecretToggle()
  keyToggle.addEventListener('click', () => {
    revealed = !revealed
    syncSecretToggle()
  })
  secretWrap.append(keyInput, keyToggle)

  const keyHelp = make('p', uiText('lineage-settings.stored-only-in-zotero-s-local-credential'))
  keyHelp.id = keyHelpId
  keyHelp.className = 'jdx-manager-settings-note jdx-pref-card-note'

  const keyActions = make('div')
  keyActions.className = 'jdx-manager-actions jdx-pref-actions'
  const saveKeyButton = make('button', uiText('lineage-settings.save-key'))
  saveKeyButton.type = 'button'
  saveKeyButton.className = 'jdx-manager-primary jdx-pref-primary'
  saveKeyButton.dataset.lineageKeySave = ''
  const forgetKeyButton = make('button', uiText('lineage-settings.forget-key'))
  forgetKeyButton.type = 'button'
  forgetKeyButton.className = 'jdx-manager-danger jdx-pref-danger'
  forgetKeyButton.dataset.lineageKeyForget = ''
  keyActions.append(saveKeyButton, forgetKeyButton)

  const keyStatus = make('div')
  keyStatus.className = 'jdx-manager-inline-status jdx-pref-status'
  keyStatus.setAttribute('role', 'status')
  keyStatus.dataset.lineageKeyStatus = ''

  keyControls.append(secretWrap, keyHelp, keyActions, keyStatus)
  keyRow.append(keyHeader, keyControls)

  // 2. Concise OpenAlex API Key Guide
  const guide = make('section')
  guide.className = 'jdx-lineage-key-guide'
  guide.dataset.lineageKeyGuide = ''
  const guideTitleId = `${keyInputId}-guide-title`
  guide.setAttribute('aria-labelledby', guideTitleId)
  const guideHeading = make('h4', uiText('lineage-settings.how-to-get-a-free-openalex-api'))
  guideHeading.id = guideTitleId
  const steps = make('ol')
  steps.className = 'jdx-lineage-guide-steps'
  for (const [zh, en] of [
    ['前往 OpenAlex（openalex.org）注册或登录免费账号，并完成注册邮箱验证（未验证邮箱的密钥无法生效）。', 'Sign up or log in to a free OpenAlex account at openalex.org and verify your email address (unverified keys remain inactive).'],
    ['在账号设置中打开 API Key 页面（openalex.org/settings/api），复制你的个人密钥。', 'Open the API key page in account settings (openalex.org/settings/api) and copy your personal key.'],
    ['粘贴到上方输入框并点击「保存密钥」。绑定免费密钥可大幅提升每日请求额度并减少限流；不配置也可按匿名额度使用。', 'Paste it above and choose Save key. A free key significantly raises your daily request budget and reduces rate limits; anonymous access remains available without one.'],
  ]) {
    steps.append(make('li', uiText(zh, en)))
  }
  const guideActions = make('div')
  guideActions.className = 'jdx-manager-actions jdx-pref-actions'
  const openKeyPageButton = make('button')
  openKeyPageButton.type = 'button'
  openKeyPageButton.className = 'jdx-lineage-ext-button'
  openKeyPageButton.dataset.lineageOpenKeyPage = ''
  openKeyPageButton.append(make('span', uiText('lineage-settings.get-openalex-api-key')), externalLinkIcon(doc))
  const openHomeButton = make('button')
  openHomeButton.type = 'button'
  openHomeButton.className = 'jdx-lineage-ext-button'
  openHomeButton.dataset.lineageOpenHome = ''
  openHomeButton.append(make('span', uiText('lineage-settings.visit-openalex')), externalLinkIcon(doc))
  const guideStatus = make('div')
  guideStatus.className = 'jdx-manager-inline-status jdx-pref-status'
  guideStatus.setAttribute('role', 'status')
  const launchExternal = (url: string) => {
    try {
      openHelpLink(host as ZoteroLike & { launchURL?: (target: string) => void }, url)
      setInlineStatus(guideStatus, '')
    } catch {
      setInlineStatus(guideStatus, uiText('lineage-settings.could-not-open-your-system-browser-visit', { url }), 'error')
    }
  }
  openKeyPageButton.addEventListener('click', () => launchExternal(OPENALEX_API_KEY_URL))
  openHomeButton.addEventListener('click', () => launchExternal(OPENALEX_HOME_URL))
  guideActions.append(openKeyPageButton, openHomeButton)
  guide.append(guideHeading, steps, guideActions, guideStatus)

  // 3. Citing works per seed limit
  const limitRow = make('div')
  limitRow.className = 'jdx-feature-model-row jdx-pref-field'
  const limitLabelId = `${keyInputId}-limit-label`
  const limitHeadingWrap = make('div')
  const limitHeading = make('h3', uiText('lineage-settings.citing-works-per-seed'))
  limitHeading.id = limitLabelId
  limitHeadingWrap.append(limitHeading)
  const limitControls = make('div')
  limitControls.className = 'jdx-settings-controls jdx-manager-field jdx-pref-field'
  const limitSelectHost = make('div')
  limitSelectHost.dataset.lineageCitationsLimit = ''
  limitSelectHost.setAttribute('aria-labelledby', limitLabelId)
  const limitSelect = createJdxSelect(limitSelectHost, { ariaLabel: limitHeading.textContent || '' })
  const limitOptions = LINEAGE_CITATIONS_LIMIT_OPTIONS.map(value => ({
    value: String(value),
    label: value === DEFAULT_LINEAGE_CITATIONS_LIMIT
      ? uiText('lineage-settings.citing-works-default', { value })
      : uiText('lineage-settings.citing-works', { value }),
  }))
  const limitHelp = make('p', uiText('lineage-settings.controls-the-maximum-citing-works-fetched-per'))
  limitHelp.className = 'jdx-manager-settings-note jdx-pref-card-note'
  const limitStatus = make('div')
  limitStatus.className = 'jdx-manager-inline-status jdx-pref-status'
  limitStatus.setAttribute('role', 'status')
  limitControls.append(limitSelectHost, limitHelp, limitStatus)
  limitRow.append(limitHeadingWrap, limitControls)

  // 4. Local OpenAlex cache
  const cacheRow = make('div')
  cacheRow.className = 'jdx-feature-model-row jdx-pref-field jdx-lineage-cache-row'
  const cacheHeadingWrap = make('div')
  cacheHeadingWrap.append(make('h3', uiText('lineage-settings.openalex-local-cache')))
  const cacheControls = make('div')
  cacheControls.className = 'jdx-settings-controls jdx-manager-field jdx-pref-field'
  const cacheHelp = make('p', uiText('lineage-settings.clears-locally-cached-openalex-lookup-responses-saved'))
  cacheHelp.className = 'jdx-manager-settings-note jdx-pref-card-note'
  const cacheActions = make('div')
  cacheActions.className = 'jdx-manager-actions jdx-pref-actions'
  const clearCacheButton = make('button', uiText('lineage-settings.clear-lineage-cache'))
  clearCacheButton.type = 'button'
  clearCacheButton.dataset.lineageClearCache = ''
  cacheActions.append(clearCacheButton)
  const cacheStatus = make('div')
  cacheStatus.className = 'jdx-manager-inline-status jdx-pref-status'
  cacheStatus.setAttribute('role', 'status')
  cacheStatus.dataset.lineageCacheStatus = ''
  cacheControls.append(cacheHelp, cacheActions, cacheStatus)
  cacheRow.append(cacheHeadingWrap, cacheControls)

  container.append(intro, keyRow, guide, limitRow, cacheRow)
  root.append(container)

  let keyBusy = false
  let cacheBusy = false
  let disposed = false

  let revision = 0
  const syncKeyState = async () => {
    const current = ++revision
    saveKeyButton.disabled = keyBusy || !keyInput.value.trim()
    forgetKeyButton.disabled = true
    const configured = await hasLineageCredential(host)
    if (disposed || current !== revision) return
    keyBadge.dataset.configured = String(configured)
    keyBadgeText.textContent = configured ? uiText('lineage-settings.key-saved') : uiText('lineage-settings.not-set-anonymous-quota')
    forgetKeyButton.disabled = keyBusy || !configured
  }

  const syncLimitState = () => {
    limitSelect.setOptions(limitOptions, String(readLineageCitationsLimit(host)))
  }

  keyInput.addEventListener('input', () => {
    saveKeyButton.disabled = keyBusy || !keyInput.value.trim()
    if (keyStatus.dataset.kind === 'error') setInlineStatus(keyStatus, '')
  })
  keyInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !saveKeyButton.disabled) {
      event.preventDefault()
      saveKeyButton.click()
    }
  })

  saveKeyButton.addEventListener('click', () => {
    const value = keyInput.value.trim()
    if (!value || keyBusy) return
    keyBusy = true
    syncKeyState()
    void saveLineageCredential(host, value).then(() => {
      if (disposed) return
      keyInput.value = ''
      revealed = false
      syncSecretToggle()
      setInlineStatus(keyStatus, uiText('lineage-settings.openalex-api-key-saved-to-zotero-credential'), 'success')
    }).catch((error: unknown) => {
      if (disposed) return
      const code = error instanceof Error ? error.message : ''
      setInlineStatus(
        keyStatus,
        code === 'LINEAGE_KEY_INVALID'
          ? uiText('lineage-settings.invalid-key-format-remove-whitespace-or-control')
          : uiText('lineage-settings.could-not-save-the-key-to-zotero'),
        'error',
      )
    }).finally(() => {
      keyBusy = false
      if (!disposed) syncKeyState()
    })
  })

  forgetKeyButton.addEventListener('click', () => {
    if (keyBusy || forgetKeyButton.disabled) return
    keyBusy = true
    syncKeyState()
    void forgetLineageCredential(host).then(() => {
      if (disposed) return
      keyInput.value = ''
      setInlineStatus(keyStatus, uiText('lineage-settings.saved-openalex-api-key-removed-future-lookups'), 'success')
    }).catch(() => {
      if (disposed) return
      setInlineStatus(keyStatus, uiText('lineage-settings.could-not-remove-the-saved-key-try'), 'error')
    }).finally(() => {
      keyBusy = false
      if (!disposed) syncKeyState()
    })
  })

  limitSelect.onChange(value => {
    afterSettingsWrite(trySettingsWrite(() => saveLineageCitationsLimit(host, Number(value))), saved => {
      if (disposed) return
      setInlineStatus(
        limitStatus,
        saved
          ? uiText('lineage-settings.saved-for-your-next-openalex-expansion')
          : uiText('feature-settings.could-not-save-the-setting-try-again'),
        saved ? 'success' : 'error',
      )
      syncLimitState()
    })
  })

  const profileCache = createLineageProfileCache(host, () => true)
  clearCacheButton.addEventListener('click', () => {
    if (cacheBusy) return
    cacheBusy = true
    clearCacheButton.disabled = true
    void profileCache.clear().then(() => {
      if (disposed) return
      setInlineStatus(cacheStatus, uiText('lineage-settings.lineage-cache-cleared-saved-sessions-and-your'), 'success')
    }).catch(() => {
      if (disposed) return
      setInlineStatus(cacheStatus, uiText('lineage-settings.could-not-clear-the-cache-right-now'), 'error')
    }).finally(() => {
      cacheBusy = false
      if (!disposed) clearCacheButton.disabled = false
    })
  })

  const onFocus = () => { if (!disposed) { syncKeyState(); syncLimitState() } }
  doc.defaultView?.addEventListener('focus', onFocus)
  const stopLimitObserver = observeLineageCitationsLimit(host, () => { if (!disposed) syncLimitState() })

  syncKeyState()
  syncLimitState()

  return () => {
    disposed = true
    doc.defaultView?.removeEventListener('focus', onFocus)
    stopLimitObserver()
    limitSelect.destroy()
    container.remove()
  }
}
