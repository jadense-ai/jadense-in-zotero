import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { readLineageCredential } from './lineage-credential'
import {
  DEFAULT_LINEAGE_CITATIONS_LIMIT,
  LINEAGE_CITATIONS_LIMIT_PREF,
  OPENALEX_API_KEY_URL,
  OPENALEX_HOME_URL,
  mountLineageSettings,
  readLineageCitationsLimit,
  saveLineageCitationsLimit,
} from './lineage-settings'
import type { ZoteroLike } from './runtime'

function createHostFixture() {
  class Login {
    origin = ''
    realm = ''
    username = ''
    password = ''
    init(origin: string, _form: null, realm: string, user: string, password: string) {
      Object.assign(this, { origin, realm, username: user, password })
    }
  }
  const rows = new Set<Login>()
  const matches = (origin: string, realm: string) => [...rows].filter(row => row.origin === origin && row.realm === realm)
  const prefStore = new Map<string, unknown>()
  const observers = new Map<number, { key: string; fn: () => void }>()
  let nextObserver = 1
  const prefs = {
    get: vi.fn((key: string) => prefStore.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      prefStore.set(key, value)
      for (const observer of observers.values()) {
        if (observer.key === key) observer.fn()
      }
    }),
    registerObserver: vi.fn((key: string, fn: () => void) => {
      const id = nextObserver++
      observers.set(id, { key, fn })
      return id
    }),
    unregisterObserver: vi.fn((id: unknown) => { observers.delete(Number(id)) }),
  }
  const logins = {
    findLogins: vi.fn((origin: string, _form: null, realm: string) => matches(origin, realm)),
    countLogins: vi.fn((origin: string, _form: null, realm: string) => matches(origin, realm).length),
    addLoginAsync: vi.fn(async (row: Login) => { rows.add(row) }),
    modifyLogin: vi.fn((from: Login, to: Login) => { rows.delete(from); rows.add(to) }),
    removeLogin: vi.fn((row: Login) => { rows.delete(row) }),
  }
  const removedPaths: string[] = []
  const io = {
    read: vi.fn(),
    writeUTF8: vi.fn(),
    makeDirectory: vi.fn(),
    remove: vi.fn(async (target: string) => { removedPaths.push(target) }),
  }
  const paths = {
    profileDir: '/tmp/synthetic-profile',
    join: (...parts: string[]) => parts.join('/'),
  }
  const launchURL = vi.fn()
  const host = {
    Prefs: prefs,
    launchURL,
    getMainWindow: () => ({
      Services: { logins },
      ChromeUtils: { importESModule: () => ({ nsLoginInfo: Login }) },
      IOUtils: io,
      PathUtils: paths,
    }),
  } as unknown as ZoteroLike
  return { host, logins, prefs, prefStore, launchURL, removedPaths }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('lineage OpenAlex settings', () => {
  it('defaults citing works limit to 50 and normalizes persisted values', async () => {
    const { host, prefStore } = createHostFixture()
    expect(readLineageCitationsLimit(host)).toBe(DEFAULT_LINEAGE_CITATIONS_LIMIT)
    await saveLineageCitationsLimit(host, 100)
    expect(prefStore.get(LINEAGE_CITATIONS_LIMIT_PREF)).toBe(100)
    expect(readLineageCitationsLimit(host)).toBe(100)
    prefStore.set(LINEAGE_CITATIONS_LIMIT_PREF, 999)
    expect(readLineageCitationsLimit(host)).toBe(50)
  })

  it('manages OpenAlex API key without prefilling it into DOM, provides guide links, and clears cache', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>')
    const root = dom.window.document.getElementById('host')!
    const { host, logins, launchURL, removedPaths } = createHostFixture()

    const stop = mountLineageSettings(host, root)
    const badge = root.querySelector<HTMLElement>('[data-lineage-key-badge]')!
    const input = root.querySelector<HTMLInputElement>('[data-lineage-key-input]')!
    const toggle = root.querySelector<HTMLButtonElement>('[data-lineage-key-toggle]')!
    const save = root.querySelector<HTMLButtonElement>('[data-lineage-key-save]')!
    const forget = root.querySelector<HTMLButtonElement>('[data-lineage-key-forget]')!
    const status = root.querySelector<HTMLElement>('[data-lineage-key-status]')!

    // Initial render uses countLogins only; never decrypts/prefills secret.
    expect(logins.findLogins).not.toHaveBeenCalled()
    expect(badge.dataset.configured).toBe('false')
    expect(save.disabled).toBe(true)
    expect(forget.disabled).toBe(true)

    // Toggle secret visibility
    expect(input.type).toBe('password')
    toggle.click()
    expect(input.type).toBe('text')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')

    // Reject invalid key with whitespace
    input.value = 'invalid key with spaces'
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    expect(save.disabled).toBe(false)
    save.click()
    await flush()
    expect(status.dataset.kind).toBe('error')
    expect(badge.dataset.configured).toBe('false')

    // Save valid key -> clears input, hides reveal, updates badge
    input.value = 'synthetic-openalex-key-123'
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    save.click()
    await flush()
    expect(status.dataset.kind).toBe('success')
    expect(badge.dataset.configured).toBe('true')
    expect(input.value).toBe('')
    expect(input.type).toBe('password')
    expect(forget.disabled).toBe(false)
    expect(readLineageCredential(host)).toBe('synthetic-openalex-key-123')

    // Guide external links route through Zotero launchURL
    const openKeyPage = root.querySelector<HTMLButtonElement>('[data-lineage-open-key-page]')!
    const openHome = root.querySelector<HTMLButtonElement>('[data-lineage-open-signup]') ?? root.querySelector<HTMLButtonElement>('[data-lineage-open-home]')!
    openKeyPage.click()
    openHome.click()
    expect(launchURL).toHaveBeenNthCalledWith(1, OPENALEX_API_KEY_URL)
    expect(launchURL).toHaveBeenNthCalledWith(2, OPENALEX_HOME_URL)

    // Clear cache touches only local cache files
    const clearCache = root.querySelector<HTMLButtonElement>('[data-lineage-clear-cache]')!
    clearCache.click()
    await flush()
    expect(removedPaths.some(path => path.endsWith('/jadense-lineage/cache/openalex-v1.json'))).toBe(true)
    expect(root.querySelector<HTMLElement>('[data-lineage-cache-status]')?.dataset.kind).toBe('success')

    // Forget key removes stored credential
    forget.click()
    await flush()
    expect(badge.dataset.configured).toBe('false')
    expect(readLineageCredential(host)).toBe('')

    stop()
    expect(root.children.length).toBe(0)
    dom.window.close()
  })
})
