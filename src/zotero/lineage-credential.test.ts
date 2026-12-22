import { expect, it, vi } from "vitest"
import { forgetLineageCredential, hasLineageCredential, readLineageCredential, saveLineageCredential } from "./lineage-credential"
import type { ZoteroLike } from "./runtime"

function fixture() {
  class Login {
    origin = ""
    realm = ""
    username = ""
    password = ""
    init(origin: string, _form: null, realm: string, user: string, password: string) {
      Object.assign(this, { origin, realm, username: user, password })
    }
  }
  const rows = new Set<Login>()
  const matches = (origin: string, realm: string) => [...rows].filter(row => row.origin === origin && row.realm === realm)
  const prefs = { set: vi.fn(), get: vi.fn() }
  const logins = {
    findLogins: vi.fn((origin: string, _form: null, realm: string) => matches(origin, realm)),
    countLogins: vi.fn((origin: string, _form: null, realm: string) => matches(origin, realm).length),
    addLoginAsync: vi.fn(async (row: Login) => { rows.add(row) }),
    modifyLogin: vi.fn((from: Login, to: Login) => { rows.delete(from); rows.add(to) }),
    removeLogin: vi.fn((row: Login) => { rows.delete(row) }),
  }
  const host = { Prefs: prefs, getMainWindow: () => ({
    Services: { logins }, ChromeUtils: { importESModule: () => ({ nsLoginInfo: Login }) },
  }) } as unknown as ZoteroLike
  return { host, logins, prefs, rows, Login }
}

it("stores an OpenAlex key in its dedicated Login Manager realm, never in Preferences", async () => {
  const { host, logins, prefs, rows } = fixture()
  expect(await hasLineageCredential(host)).toBe(false)
  expect(logins.findLogins).not.toHaveBeenCalled()
  await saveLineageCredential(host, " fixture-key ")
  expect([...rows][0]).toMatchObject({ origin: "chrome://jadense-in-zotero", realm: "jadense-openalex-lineage-v1", username: "openalex" })
  expect(await readLineageCredential(host)).toBe("fixture-key")
  logins.findLogins.mockClear()
  expect(await hasLineageCredential(host)).toBe(true)
  expect(logins.findLogins).not.toHaveBeenCalled()
  expect(prefs.set).not.toHaveBeenCalled()
  expect(prefs.get).not.toHaveBeenCalled()
})

it("serializes same-profile saves, rotates atomically, and only deletes the OpenAlex credential", async () => {
  const { host, rows, logins, Login } = fixture()
  const unrelated = new Login()
  unrelated.init("chrome://jadense-in-zotero", null, "other-realm", "openalex", "other-feature")
  rows.add(unrelated)
  await Promise.all([saveLineageCredential(host, "fixture-1"), saveLineageCredential(host, "fixture-2")])
  expect(await readLineageCredential(host)).toBe("fixture-2")
  expect(logins.modifyLogin).toHaveBeenCalledTimes(1)
  await forgetLineageCredential(host)
  expect(await readLineageCredential(host)).toBe("")
  expect([...rows]).toEqual([unrelated])
})

it("leaks neither platform error details nor keys and falls back to no credential when locked", async () => {
  const { host, logins } = fixture()
  logins.findLogins.mockImplementation(() => { throw new Error("platform error containing fixture-key") })
  expect(await readLineageCredential(host)).toBe("")
  await expect(saveLineageCredential(host, "fixture-key")).rejects.toThrow(/^LINEAGE_KEY_SAVE_FAILED$/u)
  await expect(forgetLineageCredential(host)).rejects.toThrow(/^LINEAGE_KEY_REMOVE_FAILED$/u)
  await expect(saveLineageCredential(host, "two words")).rejects.toThrow(/^LINEAGE_KEY_INVALID$/u)
})
