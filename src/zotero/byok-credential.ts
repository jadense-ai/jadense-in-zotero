import { deleteLogin, evictLogin, loadLogin, LOGIN_ORIGIN, loginPassword, loginPlatform, preloadLogins, removeLogin, type Login } from './login-manager'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

const LOGIN_REALM = 'jadense-byok-v1'
const REFERENCE_PREFIX = 'jadense-byok-login:v1:'
const REFERENCE = /^jadense-byok-login:v1:(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu

export function validByokCredentialReference(value: unknown): value is string {
  return typeof value === 'string' && REFERENCE.test(value)
}

export function preloadByokCredentials(host: ZoteroLike, references: unknown[]) {
  return preloadLogins(host, LOGIN_REALM, references.filter(validByokCredentialReference))
}

export function readByokCredential(host: ZoteroLike, providerId: string, reference: string) {
  if (!validByokCredentialReference(reference)) return ''
  try {
    const password = loginPassword(host, LOGIN_REALM, reference)
    if (password) {
      const value = JSON.parse(password)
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
      const previous = await loadLogin(host, manager, LOGIN_REALM, legacyReference)
      if (!previous) reference = legacyReference
      else if (readByokCredential(host, providerId, legacyReference) === key) return legacyReference
    }
    const { nsLoginInfo } = chrome.importESModule('resource://gre/modules/LoginInfo.sys.mjs') as { nsLoginInfo: new () => Login }
    const login = new nsLoginInfo()
    login.init(LOGIN_ORIGIN, null, LOGIN_REALM, reference, JSON.stringify({ providerId, key }), '', '')
    await manager.addLoginAsync(login)
    try {
      if ((await loadLogin(host, manager, LOGIN_REALM, reference))?.password !== login.password) throw new Error()
    } catch {
      evictLogin(host, LOGIN_REALM, reference)
      try { await removeLogin(manager, login) } catch { /* 会话关闭或密码管理器再次锁定。 */ }
      throw new Error()
    }
    return reference
  } catch {
    // 登录服务异常可能包含调用参数；对 UI 和诊断只返回固定错误。
    throw new Error(uiText('byok-credential.could-not-save-and-verify-the-byok'))
  }
}

export async function forgetByokCredential(host: ZoteroLike, reference: string) {
  if (!validByokCredentialReference(reference)) return
  try {
    await deleteLogin(host, LOGIN_REALM, reference)
  } catch { /* 对应元数据已提交，旧密钥不再参与请求。 */ }
}
