import { geckoModules } from './account-credential'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

const LOGIN_ORIGIN = 'chrome://jadense-in-zotero'
const LOGIN_REALM = 'jadense-byok-v1'
const REFERENCE_PREFIX = 'jadense-byok-login:v1:'
const REFERENCE = /^jadense-byok-login:v1:(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu

type Login = {
  username: string
  password: string
  init(origin: string, form: null, realm: string, username: string, password: string, userField: string, passwordField: string): void
}
type LoginManager = {
  findLogins(origin: string, form: null, realm: string): Login[]
  addLoginAsync(login: Login): Promise<unknown>
  removeLogin(login: Login): void
}
type Platform = { Services?: { logins?: LoginManager } }

function loginPlatform(host: ZoteroLike) {
  const chrome = geckoModules(host)
  const services = (globalThis as Platform).Services
    ?? (host.getMainWindow?.() as Platform | undefined)?.Services
    ?? chrome?.importESModule('resource://gre/modules/Services.sys.mjs').Services as Platform['Services']
  return { chrome, manager: services?.logins }
}

function findLogin(manager: LoginManager, reference: string) {
  return manager.findLogins(LOGIN_ORIGIN, null, LOGIN_REALM).find(login => login.username === reference)
}

export function validByokCredentialReference(value: unknown): value is string {
  return typeof value === 'string' && REFERENCE.test(value)
}

export function readByokCredential(host: ZoteroLike, providerId: string, reference: string) {
  if (!validByokCredentialReference(reference)) return ''
  try {
    const { manager } = loginPlatform(host)
    const login = manager && findLogin(manager, reference)
    if (login) {
      const value = JSON.parse(login.password)
      if (value?.providerId === providerId && typeof value.key === 'string') return value.key
    }
  } catch { /* 密码管理器锁定时保留引用，解锁后重新读取。 */ }
  return ''
}

export async function saveByokCredential(host: ZoteroLike, providerId: string, key: string, migration = false) {
  try {
    const { chrome, manager } = loginPlatform(host)
    if (!chrome || !manager) throw new Error()
    const crypto = host.getMainWindow?.()?.crypto ?? globalThis.crypto
    let reference = REFERENCE_PREFIX + crypto.randomUUID()
    if (migration) {
      // 同一旧提供商重试时复用已验证的记录。随机引用留给凭据更换。
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(providerId))
      const legacyReference = REFERENCE_PREFIX + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      const previous = findLogin(manager, legacyReference)
      if (!previous) reference = legacyReference
      else if (readByokCredential(host, providerId, legacyReference) === key) return legacyReference
    }
    const { nsLoginInfo } = chrome.importESModule('resource://gre/modules/LoginInfo.sys.mjs') as { nsLoginInfo: new () => Login }
    const login = new nsLoginInfo()
    login.init(LOGIN_ORIGIN, null, LOGIN_REALM, reference, JSON.stringify({ providerId, key }), '', '')
    await manager.addLoginAsync(login)
    if (readByokCredential(host, providerId, reference) !== key) {
      try { manager.removeLogin(login) } catch { /* 会话关闭或密码管理器再次锁定。 */ }
      throw new Error()
    }
    return reference
  } catch {
    // 登录服务异常可能包含调用参数；对 UI 和诊断只返回固定错误。
    throw new Error(uiText('未能保存并验证 BYOK 密钥。请解锁 Zotero 密码管理器后重试。', 'Could not save and verify the BYOK key. Unlock the Zotero login manager and retry.'))
  }
}

export function forgetByokCredential(host: ZoteroLike, reference: string) {
  if (!validByokCredentialReference(reference)) return
  try {
    const { manager } = loginPlatform(host)
    const login = manager && findLogin(manager, reference)
    if (login) manager.removeLogin(login)
  } catch { /* 对应元数据已提交，旧密钥不再参与请求。 */ }
}
