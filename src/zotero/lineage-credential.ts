import { geckoModules } from "./account-credential"
import type { ZoteroLike } from "./runtime"

const origin = "chrome://jadense-in-zotero"
const realm = "jadense-openalex-lineage-v1"
const username = "openalex"
const loginForm = null

type Login = {
  username: string
  password: string
  init(origin: string, form: null, realm: string, user: string, password: string, userField: string, passwordField: string): void
}
type LoginManager = {
  findLogins(origin: string, form: null, realm: string): Login[]
  countLogins?(origin: string, form: null, realm: string): number
  addLoginAsync(login: Login): Promise<unknown>
  modifyLogin?(oldLogin: Login, newLogin: Login): void
  modifyLoginAsync?(oldLogin: Login, newLogin: Login): Promise<unknown>
  removeLogin(login: Login): void
  removeLoginAsync?(login: Login): Promise<unknown>
}
type SecretPlatform = { Services?: { logins?: LoginManager } }

function platform(host: ZoteroLike) {
  const chrome = geckoModules(host)
  const services = (globalThis as SecretPlatform).Services
    ?? (host.getMainWindow?.() as SecretPlatform | undefined)?.Services
    ?? chrome?.importESModule("resource://gre/modules/Services.sys.mjs").Services as SecretPlatform["Services"]
  return { chrome, manager: services?.logins }
}

function ours(manager: LoginManager) {
  return manager.findLogins(origin, loginForm, realm).filter(row => row.username === username)
}

/** Count-only check avoids accessing/decrypting the key just to render a settings badge. */
export function hasLineageCredential(host: ZoteroLike): boolean {
  try { return (platform(host).manager?.countLogins?.(origin, loginForm, realm) ?? 0) > 0 }
  catch { return false }
}

/** Call only as part of an explicitly authorized OpenAlex operation. Do not prefill it into the DOM. */
export function readLineageCredential(host: ZoteroLike): string {
  try {
    const { manager } = platform(host)
    return (manager && ours(manager)[0]?.password) || ""
  } catch { return "" }
}

const writes = new WeakMap<ZoteroLike, Promise<unknown>>()
function serialize(host: ZoteroLike, action: () => Promise<void>) {
  const result = (writes.get(host) ?? Promise.resolve()).then(action)
  writes.set(host, result.catch(() => undefined))
  return result
}

export function saveLineageCredential(host: ZoteroLike, supplied: string): Promise<void> {
  const key = supplied.trim()
  if (!key || key.length > 400 || /\s/u.test(key) || [...key].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) {
    return Promise.reject(new Error("LINEAGE_KEY_INVALID"))
  }
  return serialize(host, async () => {
    try {
      const { chrome, manager } = platform(host)
      if (!chrome || !manager) throw new Error()
      const previous = ours(manager)[0]
      if (previous?.password === key) return
      const { nsLoginInfo } = chrome.importESModule("resource://gre/modules/LoginInfo.sys.mjs") as { nsLoginInfo: new () => Login }
      const login = new nsLoginInfo()
      login.init(origin, loginForm, realm, username, key, "", "")
      if (!previous) await manager.addLoginAsync(login)
      else if (manager.modifyLoginAsync) await manager.modifyLoginAsync(previous, login)
      else if (manager.modifyLogin) manager.modifyLogin(previous, login)
      else throw new Error()
      if (ours(manager)[0]?.password !== key) throw new Error()
    } catch {
      // The login manager's error object can contain submitted values. Do not surface it.
      throw new Error("LINEAGE_KEY_SAVE_FAILED")
    }
  })
}

export function forgetLineageCredential(host: ZoteroLike): Promise<void> {
  return serialize(host, async () => {
    try {
      const { manager } = platform(host)
      if (!manager) throw new Error()
      for (const row of ours(manager)) {
        if (manager.removeLoginAsync) await manager.removeLoginAsync(row)
        else manager.removeLogin(row)
      }
      if (ours(manager).length) throw new Error()
    } catch {
      throw new Error("LINEAGE_KEY_REMOVE_FAILED")
    }
  })
}
