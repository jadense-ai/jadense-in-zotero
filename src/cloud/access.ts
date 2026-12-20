import type { ZoteroLike } from '@/zotero/runtime'
import { geckoModules } from '@/zotero/account-credential'
import { CloudError, isID, requireCloud, uuid } from './vault'
import { baseAddress } from './webdav'

export type Candidate = { base: string; username: string }
export type Target = Candidate & { owner: string; appSecret?: string }
export type Access = Target & { space: string; legacySecret?: string; format?: 'zip' }
type Host = ZoteroLike & {
  Users?: { getCurrentUserID?(): unknown }
  Sync?: { Runner?: { getStorageController?(name: string): { getPassword?(): Promise<string> } } }
}

export function owner(host: Host) {
  const id = host.Users?.getCurrentUserID?.()
  requireCloud(typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && Number(host.Libraries?.userLibraryID) > 0, 'account')
  return String(id)
}

export function configured(host: Host): Candidate | null {
  try {
    const pref = (key: string) => host.Prefs?.get('sync.storage.' + key)
    const username = pref('username'), url = pref('url')
    if (!pref('enabled') || !pref('verified') || pref('protocol') !== 'webdav' || pref('scheme') !== 'https'
      || typeof username !== 'string' || !username || typeof url !== 'string' || !url) return null
    return { base: baseAddress('https://' + url, true), username }
  } catch { return null }
}

export function checkTarget(host: Host, target: Target) {
  requireCloud(owner(host) === target.owner, 'account')
  if (target.appSecret === undefined) {
    const active = configured(host)
    requireCloud(active && active.base === target.base && active.username === target.username, 'changed')
  }
}

export async function credential(host: Host, target: Target) {
  checkTarget(host, target)
  if (target.appSecret !== undefined) {
    requireCloud(target.appSecret, 'auth')
    return target.appSecret
  }
  // The host handles its own OS keystore and any legacy migration. Never access its login realm.
  let value: unknown
  try {
    value = await host.Sync?.Runner?.getStorageController?.('webdav')?.getPassword?.()
  } catch { throw new CloudError('locked') }
  checkTarget(host, target)
  requireCloud(typeof value === 'string' && value, 'locked')
  return value
}

const origin = 'chrome://jadense-in-zotero'
const realm = 'jadense-private-sync-v1'
type Login = {
  username: string; password: string
  init(origin: string, form: null, realm: string, user: string, secret: string, u: string, p: string): void
}
type Platform = { Services?: { logins?: {
  isLoggedIn?: boolean
  findLogins(url: string, form: null, realm: string): Login[]
  addLoginAsync(login: Login): Promise<unknown>
  removeLogin(login: Login): void
} } }

function loginStore(host: Host, interactive: boolean) {
  const gecko = geckoModules(host)
  const services = (globalThis as Platform).Services ?? (host.getMainWindow?.() as Platform)?.Services
    ?? gecko?.importESModule('resource://gre/modules/Services.sys.mjs').Services as Platform['Services']
  const manager = services?.logins
  requireCloud(manager && gecko && (interactive || manager.isLoggedIn !== false), 'locked')
  const find = (id: string) => manager.findLogins(origin, null, realm).find(x => x.username === id)
  return { gecko, manager, find }
}

export function restoreAccess(host: Host, id: string, interactive: boolean): Access {
  try {
    const saved = loginStore(host, interactive).find(id)
    requireCloud(saved)
    const value: Access & { code?: string } = JSON.parse(saved.password)
    requireCloud(value && typeof value.owner === 'string' && typeof value.username === 'string'
      && (value.appSecret === undefined || typeof value.appSecret === 'string') && value.base === baseAddress(value.base, value.appSecret === undefined))
    // Existing preview installations already have the space key in their private login.
    if (!value.space && typeof value.code === 'string') {
      const match = /^JD1-([a-f0-9]{32})-([a-f0-9]{64})$/.exec(value.code)
      requireCloud(match)
      value.space = match[1]
      value.legacySecret = match[2]
      delete value.code
    }
    requireCloud(isID(value.space) && (value.format === undefined || value.format === 'zip' && !value.legacySecret))
    return value
  } catch { throw new CloudError('locked') }
}
export async function saveAccess(host: Host, target: Access) {
  const id = uuid()
  try {
    const { gecko, manager, find } = loginStore(host, true)
    const scope = gecko.importESModule('resource://gre/modules/LoginInfo.sys.mjs') as { nsLoginInfo: new () => Login }
    const login = new scope.nsLoginInfo()
    const data = JSON.stringify(target)
    login.init(origin, null, realm, id, data, '', '')
    await manager.addLoginAsync(login)
    requireCloud(find(id)?.password === data)
    return id
  } catch { throw new CloudError('locked') }
}
export function forgetAccess(host: Host, id: string) {
  try {
    const { find, manager } = loginStore(host, true)
    const login = find(id)
    if (login) manager.removeLogin(login)
  } catch { throw new CloudError('locked') }
}
