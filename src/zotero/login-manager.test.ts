import { expect, it, vi } from 'vitest'
import { forgetByokCredential, preloadByokCredentials, readByokCredential, saveByokCredential } from './byok-credential'
import { forgetLineageCredential, hasLineageCredential, readLineageCredential, saveLineageCredential } from './lineage-credential'
import { clearLoginCache } from './login-manager'
import type { ZoteroLike } from './runtime'

function zotero11() {
  class Login {
    origin = ''
    httpRealm = ''
    username = ''
    password = ''
    init(origin: string, form: null, httpRealm: string, username: string, password: string) {
      Object.assign(this, { origin, httpRealm, username, password })
    }
  }
  const records = new Set<Login>()
  const matching = (origin: string, realm: string) =>
    [...records].filter(row => row.origin === origin && row.httpRealm === realm)
  const logins = {
    findLogins: vi.fn(() => { throw new Error('synchronous login lookup removed') }),
    searchLoginsAsync: vi.fn(async ({ origin, httpRealm }: { origin: string; httpRealm: string }) => matching(origin, httpRealm)),
    countLoginsAsync: async (origin: string, form: null, realm: string) => matching(origin, realm).length,
    async addLoginAsync(row: Login) { records.add(row) },
    async modifyLoginAsync(old: Login, next: Login) { records.delete(old); records.add(next) },
    async removeLoginAsync(row: Login) { await Promise.resolve(); records.delete(row) },
  }
  const win = { Services: { logins }, ChromeUtils: { importESModule: () => ({ nsLoginInfo: Login }) } }
  const host: ZoteroLike = { getMainWindow: () => win as unknown as Window & typeof globalThis }
  return { host, logins, records }
}

it('restores referenced BYOK secrets after restart and evicts them on removal', async () => {
  const { host, logins, records } = zotero11()
  const ref = await saveByokCredential(host, 'provider', 'synthetic-key')
  expect(readByokCredential(host, 'provider', ref)).toBe('synthetic-key')
  clearLoginCache(host)
  await preloadByokCredentials(host, [ref])
  expect(readByokCredential(host, 'provider', ref)).toBe('synthetic-key')
  expect(readByokCredential(host, 'different-provider', ref)).toBe('')
  await forgetByokCredential(host, ref)
  expect(records.size).toBe(0)
  expect(readByokCredential(host, 'provider', ref)).toBe('')
  expect(logins.findLogins).not.toHaveBeenCalled()
})

it('checks OpenAlex configuration without decrypting it and rotates only its own login', async () => {
  const { host, logins, records } = zotero11()
  await saveByokCredential(host, 'provider', 'synthetic-key')
  await saveLineageCredential(host, 'sample')
  logins.searchLoginsAsync.mockClear()
  expect(await hasLineageCredential(host)).toBe(true)
  expect(logins.searchLoginsAsync).not.toHaveBeenCalled()
  await saveLineageCredential(host, 'replacement')
  expect(await readLineageCredential(host)).toBe('replacement')
  await forgetLineageCredential(host)
  expect(await hasLineageCredential(host)).toBe(false)
  expect(records.size).toBe(1)
  expect(logins.findLogins).not.toHaveBeenCalled()
})
