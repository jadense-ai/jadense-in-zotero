import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { WebDAV, baseAddress, entries, MAX_FILE, writeOnce } from './webdav'
import { checkTarget, configured, credential, owner, restoreAccess, type Access } from './access'
import { CloudError, spaceFiles, uuid } from './vault'
import { validateSettingsValue } from '@/zotero/settings-store-keys'

const base = 'https://drive.invalid/base/'
const url = new URL(base + 'jadense/v1/')
const DOM = new JSDOM().window.DOMParser
const parser = new DOM()
function dav(...paths: string[]) {
  return '<multistatus xmlns="DAV:">' + paths.map(path => '<response><href>' + path +
    '</href><propstat><status>HTTP/1.1 200 OK</status></propstat></response>').join('') + '</multistatus>'
}
function drive(fetch: typeof globalThis.fetch, guard = () => {}, abort = new AbortController()) {
  return new WebDAV(base, 'demo', 'app-example', { fetch, DOMParser: DOM }, abort.signal, guard)
}
describe('WebDAV transport', () => {
  it.each(['http://drive.invalid/', 'https://demo@drive.invalid/', base + '../', base + '%2e%2e/', base + '%252e',
    base + '%2f', base + 'x?query', base + '#part', base + 'x\\y', 'https:host', base + 'Zotero/'])('rejects unsafe base %s', input => {
    expect(() => baseAddress(input)).toThrow(CloudError)
  })

  it('accepts a Unicode root and both absolute and path-only hrefs, in any order', () => {
    const base = baseAddress('https://drive.invalid/文献 文件')
    const root = new URL(base + 'jadense/')
    expect(entries(parser, root, dav(root.pathname + 'v1/', root.href))).toEqual(['v1'])
  })
  it.each(['https://other.invalid/evil', 'a/b', '%2fsecret', '../outside', './?x', 'https://demo@drive.invalid/base/jadense/v1/z'])(
    'ignores no malformed or unrelated list members (%s)', href => {
      expect(() => entries(parser, url, dav(url.href, href))).toThrow()
    },
  )
  it('rejects incomplete, ambiguous and entity-bearing lists', () => {
    for (const xml of [dav('one'), dav(url.href, 'a', 'a'), '<!DOCTYPE xml>' + dav(url.href), dav(url.href).replace('200 OK', '403 Forbidden')]) {
      expect(() => entries(parser, url, xml)).toThrow()
    }
  })
  it('sends only depth-one requests under the chosen root, with no browser credentials or redirect following', async () => {
    const call = vi.fn(async () => new Response(dav(url.href, url.href + 'folder/'), { status: 207 }))
    const client = drive(call)
    await expect(client.list('v1/')).resolves.toEqual(['folder'])
    expect(call).toHaveBeenCalledWith(url.href, expect.objectContaining({ method: 'PROPFIND', redirect: 'error',
      credentials: 'omit', referrerPolicy: 'no-referrer', headers: expect.objectContaining({ Depth: '1' }) }))
    await expect(client.read('../zotero/file.bin')).rejects.toMatchObject({ code: 'address' })
    await expect(client.read('https://other.invalid/')).rejects.toMatchObject({ code: 'address' })
    expect(call).toHaveBeenCalledTimes(1)
  })
  it.each([[401, 'auth'], [403, 'denied'], [412, 'changed'], [413, 'quota'], [429, 'busy'], [500, 'offline'], [507, 'quota'], [302, 'unsupported']])(
    'maps status %s without exposing response or credentials', async (status, code) => {
      const client = drive(async () => new Response('private response', { status: Number(status), headers: { 'Retry-After': '45' } }))
      await expect(client.read('a.bin')).rejects.toMatchObject({ code, message: code, delay: status === 429 ? 45000 : 0 })
    },
  )
  it('aborts slow requests and rejects oversized downloads before applying data', async () => {
    vi.useFakeTimers()
    try {
      const client = drive(async (_, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout')))))
      const result = expect(client.read('x.bin')).rejects.toMatchObject({ code: 'offline' })
      await vi.advanceTimersByTimeAsync(30001)
      await result
    } finally { vi.useRealTimers() }
    await expect(drive(async () => new Response(new Uint8Array(MAX_FILE + 1))).read('x.bin')).rejects.toMatchObject({ code: 'limit' })
  })
  it('never overwrites an object with different contents', async () => {
    const call = vi.fn(async () => new Response(new Uint8Array([1])))
    await expect(writeOnce(drive(call), 'a.bin', new Uint8Array([2]))).rejects.toMatchObject({ code: 'changed' })
    expect(call).toHaveBeenCalledTimes(1)
  })
  it.each([undefined, 'c'.repeat(64)])('rejects misplaced objects in both current and legacy spaces', async legacySecret => {
    const first = await spaceFiles('9', uuid(), legacySecret)
    const data = await first.seal('a.bin', { v: 1 })
    await expect(first.open('a.bin', data)).resolves.toEqual({ v: 1 })
    await expect(first.open('b.bin', data)).rejects.toMatchObject({ code: 'invalid' })
    await expect((await spaceFiles('9', uuid(), legacySecret)).open('a.bin', data)).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('Zotero credential opt-in', () => {
  it('restores a saved preview login to its original encrypted directory and rejects invalid local data', async () => {
    const pointer = uuid(), space = uuid()
    const target = { base, username: 'demo', owner: '9' }
    const entry = { username: pointer, password: JSON.stringify({ ...target, code: 'JD1-' + space + '-' + 'c'.repeat(64) }) }
    const host = { getMainWindow: () => ({
      ChromeUtils: {}, Services: { logins: { findLogins: () => [entry] } },
    }) as unknown as Window & typeof globalThis }
    const old = await restoreAccess(host, pointer, false)
    const files = await spaceFiles(old.owner, old.space, old.legacySecret)
    expect(files.root).toBe('v1/' + space + '/')
    entry.password = JSON.stringify({ ...target, space })
    const current = await restoreAccess(host, pointer, false)
    expect((await spaceFiles(current.owner, current.space, current.legacySecret)).root).not.toBe(files.root)
    entry.password = JSON.stringify({ ...target, space: '../' })
    await expect(restoreAccess(host, pointer, false)).rejects.toThrow(CloudError)
  })
  it('restricts the local binding to opaque pointers and non-secret status fields', () => {
    const setting = 'extensions.jadenseInZotero.webdavBinding'
    const safe = { pointer: 'f'.repeat(32), device: 'e'.repeat(32), paused: false, commands: true, last: 0, domain: 'dav.invalid:8443' }
    expect(validateSettingsValue(setting, JSON.stringify(safe))).toBe(true)
    for (const extra of [{ space: uuid() }, { appSecret: 'example' }, { domain: 'user@dav.invalid' }, { domain: 'dav.invalid/private' }]) {
      expect(validateSettingsValue(setting, JSON.stringify({ ...safe, ...extra }))).toBe(false)
    }
  })
  it('previews verified endpoints without retrieving secrets, and rechecks identity after asynchronous authorization', async () => {
    const prefs = new Map(Object.entries({ enabled: true, verified: true, scheme: 'https', url: 'drive.invalid/base/', protocol: 'webdav', username: 'demo' }))
    let account = 9
    const getPassword = vi.fn(async () => { account++; return 'sample' })
    const host = { Users: { getCurrentUserID: () => account }, Libraries: { userLibraryID: 1 },
      Prefs: { get: (name: string) => prefs.get(name.slice('sync.storage.'.length)) },
      Sync: { Runner: { getStorageController: () => ({ getPassword }) } } }
    const access: Access = { ...configured(host)!, owner: owner(host), space: uuid() }
    expect(access.base).toBe(base)
    expect(getPassword).not.toHaveBeenCalled()
    await expect(credential(host, access)).rejects.toMatchObject({ code: 'account' })
    account = 9
    prefs.set('url', 'other.invalid')
    expect(() => checkTarget(host, access)).toThrow(CloudError)
    await expect(credential(host, { ...access, appSecret: 'own' })).resolves.toBe('own')
    prefs.set('verified', false)
    expect(configured(host)).toBeNull()
    expect(getPassword).toHaveBeenCalledTimes(1)
  })
})
