import { deleteLogin, evictLogin, loadLogin, LOGIN_ORIGIN, loginPassword, loginPlatform, preloadLogins, removeLogin, type Login } from './login-manager'
import { settingsPrefs } from "./settings-store"
/** 账号请求仅使用浏览器授权保存在 Gecko 登录管理器中的凭据。旧偏好只标记需要重新授权。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

export const ACCOUNT_TOKEN_PREF = 'extensions.jadenseInZotero.token'
const POINTER = 'jadense-login:v1:'
const NEEDS_AUTHORIZATION = 'jadense-account:authorization-required'
const LOGIN_REALM = 'jadense-account-v1'

export type AccountIdentity = { site: string; sub: string; linkId: string }
export type AccountCredential = {
  mode: 'browser'
  baseUrl: string
  token: string
  scopes: string[]
  identity?: AccountIdentity
  dataOwner?: string
}

type CredentialEntry = { pointer: string; credential: AccountCredential }
type Host = ZoteroLike & { __jadenseAccountCredential?: CredentialEntry | string }

function cachedCredential(host: Host): CredentialEntry | undefined {
  const cache = host.__jadenseAccountCredential
  if (typeof cache !== "string") return cache
  try { return JSON.parse(cache) as CredentialEntry } catch { return undefined }
}

export { geckoModules, type GeckoModules } from './login-manager'

export function credentialPointer(host: ZoteroLike) {
  const value = settingsPrefs(host)?.get(ACCOUNT_TOKEN_PREF)
  const saved = typeof value === 'string' ? value.trim() : ''
  if (!saved || saved === NEEDS_AUTHORIZATION || isCredentialPointer(saved)) return saved
  // 清除旧偏好中的明文。即使宿主暂时不能写偏好，也只返回迁移标记。
  try { const prefs = settingsPrefs(host); if (!prefs?.managed(ACCOUNT_TOKEN_PREF)) prefs?.set(ACCOUNT_TOKEN_PREF, NEEDS_AUTHORIZATION) } catch { /* 允许稍后再迁移。 */ }
  return NEEDS_AUTHORIZATION
}

export function isCredentialPointer(value: string) { return value.startsWith(POINTER) }
export function isBrowserCredentialPointer(value: string) { return value.startsWith(POINTER + 'browser:') }

export function preloadAccountCredential(host: Host) {
  const pointer = credentialPointer(host)
  return preloadLogins(host, LOGIN_REALM, isBrowserCredentialPointer(pointer) ? [pointer] : [])
}

function restoreCredential(host: Host, pointer: string) {
  try {
    const password = loginPassword(host, LOGIN_REALM, pointer)
    if (!password) return undefined
    const value = JSON.parse(password) as AccountCredential
    if (value?.mode !== 'browser' || !value.token || !value.baseUrl) return undefined
    host.__jadenseAccountCredential = JSON.stringify({ pointer, credential: value })
    return value
  } catch { return undefined } // 主密码锁定、服务未就绪时保留指针，恢复后重读。
}

export function readAccountCredential(host: Host, baseUrl: string): AccountCredential | undefined {
  const pointer = credentialPointer(host)
  if (!isBrowserCredentialPointer(pointer)) return undefined
  const cached = cachedCredential(host)
  const value = cached?.pointer === pointer ? cached.credential : restoreCredential(host, pointer)
  return value?.mode === 'browser' && value.baseUrl === baseUrl ? value : undefined
}

/** 不透明本机归属标记，供同一个 Pref 键下的目录/映射隔离。安全库锁定时不显示上一账号数据。 */
export function accountDataOwner(host: Host) {
  const pointer = credentialPointer(host)
  if (!isBrowserCredentialPointer(pointer)) return undefined
  const cached = cachedCredential(host)
  const credential = cached?.pointer === pointer ? cached.credential : restoreCredential(host, pointer)
  return credential ? credential.dataOwner : 'unavailable:' + pointer
}

export async function forgetStoredCredential(host: Host, pointer: string) {
  if (cachedCredential(host)?.pointer === pointer) delete host.__jadenseAccountCredential
  if (!isCredentialPointer(pointer)) return
  await deleteLogin(host, LOGIN_REALM, pointer)
}

/** 先写新记录并回读，最后才替换旧指针。更新失败、取消、切换连接都不会覆盖有效的旧凭据。 */
export async function persistCredential(host: Host, credential: AccountCredential, expected: string, stillCurrent: () => boolean) {
  const { chrome, manager } = loginPlatform(host)
  const Crypto = host.getMainWindow?.()?.crypto ?? globalThis.crypto
  const prefs = settingsPrefs(host)
  if (!manager || !chrome || !prefs?.writable(ACCOUNT_TOKEN_PREF)) throw new Error(uiText('account-credential.unlock-the-zotero-password-manager-and-try'))
  const pointer = POINTER + credential.mode + ':' + Crypto.randomUUID()
  const { nsLoginInfo } = chrome.importESModule('resource://gre/modules/LoginInfo.sys.mjs') as { nsLoginInfo: new () => Login }
  const login = new nsLoginInfo()
  const serialized = JSON.stringify(credential)
  login.init(LOGIN_ORIGIN, null, LOGIN_REALM, pointer, serialized, '', '')
  await manager.addLoginAsync(login)
  try {
    if ((await loadLogin(host, manager, LOGIN_REALM, pointer))?.password !== serialized) throw new Error(uiText('account-credential.could-not-verify-the-saved-account-credential'))
    const stored = prefs.get(ACCOUNT_TOKEN_PREF)
    if (!stillCurrent() || credentialPointer(host) !== expected) throw new Error(uiText('account-credential.the-connection-changed'))
    await prefs.compareAndSet(ACCOUNT_TOKEN_PREF, stored, pointer)
    host.__jadenseAccountCredential = JSON.stringify({ pointer, credential })
  } catch (error) {
    if (credentialPointer(host) !== pointer) {
      evictLogin(host, LOGIN_REALM, pointer)
      try { await removeLogin(manager, login) } catch { /* Preserve the original failure. */ }
    }
    throw error
  }
  try { await forgetStoredCredential(host, expected) } catch { /* 旧指针已经失效。 */ }
}
