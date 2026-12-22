import type { ZoteroLike } from './runtime'

export const LOGIN_ORIGIN = 'chrome://jadense-in-zotero'
export type Login = {
  username: string
  password: string
  init(origin: string, form: null, realm: string, user: string, password: string, userField: string, passwordField: string): void
}
export type LoginManager = {
  isLoggedIn?: boolean
  searchLoginsAsync?(query: { origin: string; httpRealm: string }): Promise<Login[]>
  findLogins?(origin: string, form: null, realm: string): Login[]
  addLoginAsync(login: Login): Promise<unknown>
  removeLoginAsync?(login: Login): Promise<unknown>
  removeLogin?(login: Login): void
  modifyLoginAsync?(previous: Login, next: Login): Promise<unknown>
  modifyLogin?(previous: Login, next: Login): void
  countLoginsAsync?(origin: string, form: null, realm: string): Promise<number>
  countLogins?(origin: string, form: null, realm: string): number
}
export type GeckoModules = { importESModule(path: string): Record<string, unknown> }
type Platform = { ChromeUtils?: GeckoModules; Services?: { logins?: LoginManager } }

export function geckoModules(host: ZoteroLike) {
  return (globalThis as Platform).ChromeUtils ?? (host.getMainWindow?.() as Platform | undefined)?.ChromeUtils
}

export function loginPlatform(host: ZoteroLike) {
  const chrome = geckoModules(host)
  const services = (globalThis as Platform).Services ?? (host.getMainWindow?.() as Platform | undefined)?.Services ??
    chrome?.importESModule('resource://gre/modules/Services.sys.mjs').Services as Platform['Services']
  return { chrome, manager: services?.logins }
}

export async function searchLogins(manager: LoginManager, realm: string) {
  if (manager.searchLoginsAsync) return manager.searchLoginsAsync({ origin: LOGIN_ORIGIN, httpRealm: realm })
  if (manager.findLogins) return manager.findLogins(LOGIN_ORIGIN, null, realm)
  throw new Error('LOGIN_SEARCH_UNAVAILABLE')
}

export async function removeLogin(manager: LoginManager, login: Login) {
  if (manager.removeLoginAsync) await manager.removeLoginAsync(login)
  else if (manager.removeLogin) manager.removeLogin(login)
  else throw new Error('LOGIN_REMOVE_UNAVAILABLE')
}

// The bootstrap and plugin windows have separate globals. Share only verified,
// referenced values needed by synchronous model and connection selectors.
type Host = ZoteroLike & { __jadenseLoginCache?: Map<string, string> }
const cacheKey = (realm: string, pointer: string) => realm + '/' + pointer

// Allocate in the long-lived bootstrap scope, even on a new profile where
// the first key might be saved from a short-lived settings window.
export function initializeLoginCache(host: Host) {
  host.__jadenseLoginCache = new Map()
}

export function clearLoginCache(host: Host) {
  host.__jadenseLoginCache?.clear()
  delete host.__jadenseLoginCache
}

export function evictLogin(host: Host, realm: string, pointer: string) {
  host.__jadenseLoginCache?.delete(cacheKey(realm, pointer))
}

export async function loadLogin(host: Host, manager: LoginManager, realm: string, pointer: string) {
  const login = (await searchLogins(manager, realm)).find(row => row.username === pointer)
  if (login && manager.removeLoginAsync) {
    const cache = host.__jadenseLoginCache ??= new Map()
    cache.set(cacheKey(realm, pointer), login.password)
  }
  return login
}

export async function preloadLogins(host: Host, realm: string, pointers: string[]) {
  if (!pointers.length) return
  const { manager } = loginPlatform(host)
  // Zotero 10 also has searchLoginsAsync. Only 11 removed synchronous deletion
  // and kept a throwing findLogins stub.
  if (!manager?.removeLoginAsync) return
  const cache = host.__jadenseLoginCache ??= new Map()
  for (const login of await searchLogins(manager, realm)) {
    if (pointers.includes(login.username)) cache.set(cacheKey(realm, login.username), login.password)
  }
}

export function loginPassword(host: Host, realm: string, pointer: string) {
  const { manager } = loginPlatform(host)
  if (!manager) return
  if (!manager.removeLoginAsync) {
    return manager.findLogins?.(LOGIN_ORIGIN, null, realm).find(row => row.username === pointer)?.password
  }
  const password = host.__jadenseLoginCache?.get(cacheKey(realm, pointer))
  if (password === undefined && manager.isLoggedIn !== false) {
    // A locked password manager may have been unlocked since startup.
    void preloadLogins(host, realm, [pointer]).catch(() => undefined)
  }
  return password
}

export async function deleteLogin(host: Host, realm: string, pointer: string) {
  evictLogin(host, realm, pointer)
  const { manager } = loginPlatform(host)
  if (!manager) return
  const login = (await searchLogins(manager, realm)).find(row => row.username === pointer)
  if (login) await removeLogin(manager, login)
}
