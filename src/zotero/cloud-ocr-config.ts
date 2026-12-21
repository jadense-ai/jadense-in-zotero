import { uiText } from '@/i18n/messages'
import { settingsPrefs } from "./settings-store"
/** 云 OCR 配置与凭证：偏好仅存公开参数，密钥由 Gecko 登录管理器或宿主会话保存。 */
import type { ZoteroLike } from './runtime'

import { OCR_ENGINE_PREF, LAST_OCR_PREF, modeEnabled } from './jadense-mode-state'
export { OCR_ENGINE_PREF } from './jadense-mode-state'
const PREFIX = 'extensions.jadenseInZotero.cloudOCR.'
export const CLOUD_OCR_SERVICES = {
  mineru: { name: 'MinerU', endpoint: 'https://mineru.net/api/v4', model: 'vlm', link: 'https://mineru.net/apiManage/token' },
  glm: { get name() { return uiText('ocr.glm') }, endpoint: 'https://open.bigmodel.cn/api/paas/v4/layout_parsing', model: 'glm-ocr', link: 'https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  siliconflow: { get name() { return uiText('ocr.siliconflow') }, endpoint: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-OCR', link: 'https://cloud.siliconflow.cn/account/ak' },
  aliyun: { get name() { return uiText('ocr.aliyun') }, endpoint: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', model: 'qwen-vl-ocr', link: 'https://bailian.console.aliyun.com/' },
  custom: { get name() { return uiText('ocr.custom') }, endpoint: '', model: '', link: '' },
} as const
export type CloudOCREngine = keyof typeof CLOUD_OCR_SERVICES
export type OCREngine = 'local' | 'jadense' | CloudOCREngine
export type CloudOCRConfig = { engine: CloudOCREngine; endpoint: string; model: string; consent: boolean; key: string }
type Login = { hostname: string; httpRealm: string; username: string; password: string }
type LoginManager = { findLogins(origin: string, form: string | null, realm: string): Login[]; addLoginAsync(login: Login): Promise<unknown>; removeLogin(login: Login): void }
type Gecko = { Services?: { logins: LoginManager }; ChromeUtils?: { importESModule(uri: string): { Services?: { logins: LoginManager }; nsLoginInfo: new () => Login & { init(origin: string, form: null, realm: string, username: string, password: string, u: string, p: string): void } } } }
type Host = ZoteroLike & { __jadenseCloudOCRSessionKeys?: string }
const origin = 'chrome://jadense-in-zotero'
const referencePrefix = 'jadense-ocr-login:v1:'
const referencePattern = /^jadense-ocr-login:v1:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu
type CloudOCRMetadata = Pick<CloudOCRConfig, 'endpoint' | 'model' | 'consent'> & { credentialRef?: string }

/** 设置窗口和 bootstrap 的全局不同，统一从模块或 Zotero 主窗口获取凭证服务。 */
function loginPlatform(host: Host) {
  const platform = globalThis as Gecko, win = host.getMainWindow?.() as Gecko | null | undefined
  const ChromeUtils = platform.ChromeUtils ?? win?.ChromeUtils
  const Services = platform.Services ?? win?.Services ?? ChromeUtils?.importESModule('resource://gre/modules/Services.sys.mjs').Services
  return { manager: Services?.logins, ChromeUtils }
}

export function ocrEngine(host: ZoteroLike): OCREngine {
  let value = settingsPrefs(host)?.get(OCR_ENGINE_PREF, true)
  if (value === 'jadense') {
    if (modeEnabled(host)) return 'jadense'
    value = settingsPrefs(host)?.get(LAST_OCR_PREF, true)
  }
  return typeof value === 'string' && Object.hasOwn(CLOUD_OCR_SERVICES, value) ? value as CloudOCREngine : 'local'
}
function parseCloudOCRMetadata(raw: unknown, engine: CloudOCREngine): CloudOCRMetadata {
  let value: Partial<CloudOCRMetadata> = {}
  try { value = JSON.parse(String(raw || '{}')) ?? {} } catch { /* 损坏配置回到预设。 */ }
  const preset = CLOUD_OCR_SERVICES[engine]
  return { endpoint: typeof value.endpoint === 'string' ? value.endpoint : preset.endpoint,
    model: typeof value.model === 'string' ? value.model : preset.model, consent: value.consent === true,
    ...(typeof value.credentialRef === 'string' && (value.credentialRef === '' || referencePattern.test(value.credentialRef)) ? { credentialRef: value.credentialRef } : {}) }
}

export function cloudOCRSettings(host: ZoteroLike, engine: CloudOCREngine) {
  const { endpoint, model, consent } = parseCloudOCRMetadata(settingsPrefs(host)?.get(PREFIX + engine, true), engine)
  return { engine, endpoint, model, consent }
}
/** 仅 HTTPS 目的地址允许接收云密钥与文档；不允许 URL 内嵌秘密或查询参数。 */
export function cloudEndpoint(value: string) {
  const url = new URL(value.trim())
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('OCR endpoint must be HTTPS, without credentials, query or fragment')
  return url.href.replace(/\/$/u, '')
}
function identity(engine: CloudOCREngine, endpoint: string) { return `${engine}:${endpoint}` }

function sessionKeys(host: Host): Record<string, { endpoint: string; credentialRef?: string; key: string }> {
  try { return JSON.parse(host.__jadenseCloudOCRSessionKeys ?? '{}') }
  catch { return {} }
}

function lookupKey(manager: LoginManager, engine: CloudOCREngine, value: Pick<CloudOCRMetadata, 'endpoint' | 'credentialRef'>) {
  if (value.credentialRef === '') return undefined
  return manager.findLogins(origin, null, identity(engine, value.endpoint))
    .find(login => login.username === (value.credentialRef ?? engine))
}

export async function cloudOCRConfig(host: Host, engine: CloudOCREngine): Promise<CloudOCRConfig> {
  const prefKey = PREFIX + engine
  const storage = settingsPrefs(host)
  const { endpoint, model, consent, credentialRef } = parseCloudOCRMetadata(storage?.get(prefKey, true), engine)
  if (storage?.managed(prefKey) && !storage.writable(prefKey)) return { engine, endpoint, model, consent, key: '' }
  const saved = sessionKeys(host)[engine]
  let key = saved?.endpoint === endpoint && saved.credentialRef === credentialRef ? saved.key : undefined
  if (key === undefined) {
    try {
      const manager = loginPlatform(host).manager
      key = manager && lookupKey(manager, engine, { endpoint, credentialRef })?.password
    } catch { /* 主密码未解锁仍可填会话密钥。 */ }
  }
  return { engine, endpoint, model, consent, key: key ?? '' }
}
/** 更换 endpoint 必须重新确认；会话密钥优先于磁盘，避免旧凭证意外复用。 */
export async function saveCloudOCRConfig(host: Host, config: CloudOCRConfig): Promise<boolean> {
  const endpoint = cloudEndpoint(config.endpoint), engine = config.engine, key = config.key.trim()
  const prefKey = PREFIX + engine, storage = settingsPrefs(host)
  if (!storage || !storage.writable(prefKey)) throw new Error('SETTINGS_STORAGE_NOT_WRITABLE')
  const raw = storage.get(prefKey, true)
  const previous = parseCloudOCRMetadata(raw, engine)
  const sameEndpoint = previous.endpoint === endpoint
  let credentialRef = key && sameEndpoint ? previous.credentialRef : ''
  let manager: LoginManager | undefined
  let prior: Login | undefined
  let staged: Login | undefined
  let persistent = false
  try {
    const platform = loginPlatform(host)
    manager = platform.manager
    const { ChromeUtils } = platform
    if (manager && ChromeUtils) {
      prior = lookupKey(manager, engine, previous)
      if (!key) credentialRef = ''
      else if (!sameEndpoint || prior?.password !== key) {
        const crypto = host.getMainWindow?.()?.crypto ?? globalThis.crypto
        const pointer = referencePrefix + crypto.randomUUID()
        const { nsLoginInfo } = ChromeUtils.importESModule('resource://gre/modules/LoginInfo.sys.mjs')
        const login = new nsLoginInfo()
        login.init(origin, null, identity(engine, endpoint), pointer, key, '', '')
        staged = login
        await manager.addLoginAsync(login)
        if (lookupKey(manager, engine, { endpoint, credentialRef: pointer })?.password !== key) throw new Error('OCR_KEY_READBACK_FAILED')
        credentialRef = pointer
      }
      persistent = true
    }
  } catch {
    // 密码服务未就绪时保留旧登录记录，并仅在进程内保留新密钥。
    if (staged) try { manager?.removeLogin(staged) } catch { /* 未绑定到已提交设置。 */ }
    staged = undefined
  }
  const metadata = JSON.stringify({ endpoint, model: config.model.trim(), consent: config.consent, credentialRef })
  try {
    await storage.compareAndSet(prefKey, raw, metadata, true)
  } catch (error) {
    if (staged && storage.writable(prefKey)) try { manager?.removeLogin(staged) } catch { /* 未绑定到已提交设置。 */ }
    throw error
  }
  const cached = sessionKeys(host)
  cached[engine] = { endpoint, credentialRef, key }
  host.__jadenseCloudOCRSessionKeys = JSON.stringify(cached)
  if (persistent && prior && (!sameEndpoint || credentialRef !== previous.credentialRef)) {
    try { manager?.removeLogin(prior) } catch { /* 旧登录记录已从当前设置解绑。 */ }
  }
  return persistent
}
export function requireCloudOCR(config: CloudOCRConfig) {
  cloudEndpoint(config.endpoint)
  if (!config.consent) throw new Error('请在 OCR 配置确认云端上传及费用 / Confirm cloud upload and billing in OCR settings')
  if (!config.key || !config.model.trim()) throw new Error('请填写 OCR 密钥和模型 / OCR API key and model are required')
}
