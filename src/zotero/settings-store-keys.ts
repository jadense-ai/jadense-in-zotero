/** 仅迁移插件用户参数。宿主偏好、历史记录和任务持久化使用各自原有入口。 */
export type SettingsValue = string | number | boolean

export const SETTINGS_PREFIX = 'extensions.jadenseInZotero.'
export const ZOTERO_PREF_BRANCH = 'extensions.zotero.'

export const settingsGroups = {
  'legacy-interface-v1': {
    global: [
      'displayLanguage', 'theme', 'fontSize', 'fontScale', 'translationWindowStyle',
      'translationWindowOpacity', 'simpleReadingFontScale', 'selectionTranslationFontScale',
      'translationReadingFontSize', 'translationReadingLineHeight', 'readerSidebarWidth',
      'chatQuickCommands', 'chatQuickCommandsExpandedManager', 'chatQuickCommandsExpandedReader',
      'onboardingProgress', 'selectionExperience', 'starInvitation',
      'telemetryEnabled', 'telemetryInstallId', 'telemetryLastHeartbeatDay',
    ],
    relative: [
      'managerThemeDark', 'managerSidebarCollapsed', 'managerChatSessionsCollapsed',
      'managerChatDetailsCollapsed', 'readerShortcut.capture', 'readerShortcut.translate',
      'quickStartShown',
    ],
  },
  'legacy-features-v1': {
    global: [
      'aiModelSettings', 'analysisMode', 'analysisOCR', 'analysisReferencesEnabled',
      'analysisSuggestedMaxAnnotations', 'documentOCR', 'markdownOCR', 'ocrEngine',
      'ocrModelSource', 'ocrReady', 'ocrSelection', 'ocrEngineStorage', 'pdfEngineStorage',
      'lastNonJadenseOCR', 'jadenseMode', 'jadenseModeConsent', 'outlineTranslationMode',
      'translationInterface', 'selectionTranslationInterface', 'fullTranslationInterface',
      'translationCapacity', 'translationConfigVersion', 'translationSpeed', 'readingTranslationBudgets',
      'fullTranslationWarningAcknowledged', 'pdfTranslationMode', 'pdfLinkedScroll',
      'referenceAIEnabled', 'itemManagement.rules', 'itemManagement.importHints', 'lineage.citationsLimit', 'subscriptionState', 'accountInstallId',
      'cloudOCR.mineru', 'cloudOCR.glm', 'cloudOCR.siliconflow', 'cloudOCR.aliyun', 'cloudOCR.custom',
    ],
    relative: [
      'aiInitialModel', 'aiRoute', 'autoFollowChatModel', 'chatModel', 'jadenseChatModel',
      'paperAnalysisModel', 'translationModel', 'selectionTranslationModel', 'fullTranslationModel',
      'figureModel', 'chatLongDocumentMode', 'chatEvidenceEnabled', 'radarModel',
      'baseUrl', 'token', 'defaultFolderId', 'collectionUploadIncludePdf', 'syncMappings',
      'favoriteFoldersCache', 'collectionSyncLinks',
    ],
  },
} as const

export const articleSettingsPrefix = `${SETTINGS_PREFIX}articleTranslationLanguages.`
export const subscriptionSettingsPrefix = `${SETTINGS_PREFIX}subscriptionCredential.`
export const dynamicSettingsPrefixes = [articleSettingsPrefix, subscriptionSettingsPrefix]

const staticKeys = new Set(
  Object.values(settingsGroups).flatMap(group => [...group.global, ...group.relative].map(key => SETTINGS_PREFIX + key)),
)
// Local-only binding. Never import this opt-in from a legacy preference.
staticKeys.add(SETTINGS_PREFIX + 'webdavBinding')
// These language preferences were introduced after the migration to SQLite.
staticKeys.add(SETTINGS_PREFIX + 'aiOutputLanguage')
staticKeys.add(SETTINGS_PREFIX + 'translationTargetLanguage')

export function isDynamicSettingsKey(key: string) {
  if (key.startsWith(articleSettingsPrefix)) return /^\d+\.[A-Za-z0-9_%!'().~-]+$/.test(key.slice(articleSettingsPrefix.length))
  if (key.startsWith(subscriptionSettingsPrefix)) return /^[a-z][a-z0-9-]*$/.test(key.slice(subscriptionSettingsPrefix.length))
  return false
}

export function isSettingsKey(key: string) {
  return staticKeys.has(key) || isDynamicSettingsKey(key)
}

export function isSettingsValue(value: unknown): value is SettingsValue {
  return typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isPointer(value: unknown, prefix: string) {
  return typeof value === 'string' && (value === '' || value.startsWith(prefix) && uuid.test(value.slice(prefix.length)))
}

function withoutSecretFields(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true
  if (Array.isArray(value)) return value.every(withoutSecretFields)
  return Object.entries(value).every(([key, item]) => {
    const normalized = key.replace(/[_-]/g, '').toLowerCase()
    return !['apikey', 'password', 'secret', 'authorization', 'accesstoken', 'refreshtoken', 'idtoken', 'token'].includes(normalized)
      && withoutSecretFields(item)
  })
}

function isConnectionAddress(value: SettingsValue, cloud = false) {
  if (value === '') return true
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || !cloud && url.protocol === 'http:')
      && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

export function validateSettingsValue(key: string, value: SettingsValue) {
  if (key === SETTINGS_PREFIX + 'webdavBinding') {
    if (typeof value !== 'string') return false
    try {
      const { pointer, device, paused, commands, last, domain, ...other } = JSON.parse(value)
      const id = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
      return id(pointer) && id(device) && typeof paused === 'boolean' && typeof commands === 'boolean'
        && Number.isSafeInteger(last) && last >= 0 && typeof domain === 'string'
        && new URL('https://' + domain).host === domain && !Object.keys(other).length
    } catch { return false }
  }
  if (key === `${SETTINGS_PREFIX}token`) {
    return value === 'jadense-account:authorization-required' || isPointer(value, 'jadense-login:v1:browser:')
  }
  if (key.startsWith(subscriptionSettingsPrefix)) {
    return isPointer(value, `jadense-sub-login:v1:${key.slice(subscriptionSettingsPrefix.length)}:`)
  }
  if (key === `${SETTINGS_PREFIX}baseUrl`) return isConnectionAddress(value)
  if (key === `${SETTINGS_PREFIX}telemetryEnabled`) return typeof value === 'boolean'
  if (key === `${SETTINGS_PREFIX}telemetryInstallId`) return typeof value === 'string' && (value === '' || uuid.test(value))
  if (key === `${SETTINGS_PREFIX}telemetryLastHeartbeatDay`) return typeof value === 'string' && (value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value))
  if (key === `${SETTINGS_PREFIX}subscriptionState` || key.startsWith(`${SETTINGS_PREFIX}cloudOCR.`)) {
    if (value === '') return true
    if (typeof value !== 'string') return false
    try {
      const metadata: unknown = JSON.parse(value)
      if (!withoutSecretFields(metadata)) return false
      if (!key.startsWith(`${SETTINGS_PREFIX}cloudOCR.`)) return true
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
      const { endpoint, model, consent, credentialRef, ...extra } = metadata as Record<string, unknown>
      return typeof endpoint === 'string' && isConnectionAddress(endpoint, true)
        && typeof model === 'string' && typeof consent === 'boolean'
        && (credentialRef === undefined || isPointer(credentialRef, 'jadense-ocr-login:v1:'))
        && !Object.keys(extra).length
    } catch { return false }
  }
  return true
}

export function legacySettingsValue(key: string, input: unknown): SettingsValue | undefined {
  if (!isSettingsValue(input)) return undefined
  const value = key === `${SETTINGS_PREFIX}token` || key.startsWith(subscriptionSettingsPrefix)
    ? String(input).trim()
    : input
  if (validateSettingsValue(key, value)) return value
  if (key === `${SETTINGS_PREFIX}token`) return 'jadense-account:authorization-required'
  // 旧云配置有不同的可选字段，只导入服务地址、模型和同意状态。
  if (key.startsWith(`${SETTINGS_PREFIX}cloudOCR.`) && typeof value === 'string') {
    try {
      const legacy = JSON.parse(value) as Record<string, unknown>
      const projected = JSON.stringify({
        endpoint: typeof legacy?.endpoint === 'string' ? legacy.endpoint : '',
        model: typeof legacy?.model === 'string' ? legacy.model : '',
        consent: legacy?.consent === true,
      })
      if (validateSettingsValue(key, projected)) return projected
    } catch { /* 保留无法识别的源配置，运行时使用该引擎默认值。 */ }
  }
  return undefined
}
