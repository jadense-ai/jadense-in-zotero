import { browserAccount } from "../../test/browser-account"
/** 模式状态机与真实派发边界回归；只使用合成连接与响应。 */
import { describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import { modeEnabled, MODE_CONSENT_PREF, MODE_PREF, OCR_ENGINE_PREF, saveJadenseMode, saveOCREngine } from './jadense-mode-state'
import { ocrEngine } from './cloud-ocr-config'
import { JadenseApiClient } from '@/jadense/api'
import { recognizeJadenseImage, type JadenseOCRSnapshot } from './jadense-ocr'
import { wireJadenseMode } from './jadense-mode-ui'
import { OCR_READY_PREF } from './local-ocr'

function host() {
  const values = new Map<string, unknown>(), callbacks = new Map<string, () => void>()
  return { values, Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value); callbacks.get(key)?.() }, registerObserver: (key: string, callback: () => void) => { callbacks.set(key, callback); return key }, unregisterObserver: (key: unknown) => { callbacks.delete(String(key)) } } }
}
describe('Jadense mode transitions', () => {
  it.each([true, false, null])('auto-selects only a confirmed unready local engine: %s', ready => {
    const h = host(); expect(modeEnabled(h)).toBe(false)
    saveJadenseMode(h, true, ready)
    expect(ocrEngine(h)).toBe(ready === false ? 'jadense' : 'local')
    saveJadenseMode(h, false); expect(ocrEngine(h)).toBe('local')
  })
  it('preserves cloud and later manual choices across toggles and reconstructed host', () => {
    const h = host(); saveOCREngine(h, 'glm'); saveJadenseMode(h, true, false)
    expect(ocrEngine(h)).toBe('glm'); saveOCREngine(h, 'jadense'); saveJadenseMode(h, false)
    expect(ocrEngine(h)).toBe('glm'); saveJadenseMode(h, true, false); saveOCREngine(h, 'local')
    saveJadenseMode(h, true, false); expect(ocrEngine(h)).toBe('local')
    expect(modeEnabled({ Prefs: h.Prefs })).toBe(true)
  })
  it('keeps automatically selected cloud after readiness changes and restores last local', () => {
    const h = host(); saveJadenseMode(h, true, false); saveJadenseMode(h, true, true)
    expect(ocrEngine(h)).toBe('jadense'); saveJadenseMode(h, false); expect(ocrEngine(h)).toBe('local')
    h.values.set(OCR_ENGINE_PREF, 'jadense'); h.values.set(MODE_PREF, false)
    expect(ocrEngine(h)).toBe('local')
  })
})
it('queries the original operation after a conflict without replaying the paid POST', async () => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: 'SPECIALIZED_OPERATION_ALREADY_SUBMITTED', message: 'Already submitted' }), { status: 409 }))
  const client = new JadenseApiClient({ baseUrl: 'https://example.invalid', token: 'synthetic', fetchImpl })
  await expect(client.zoteroAiRequest('ocr', { operationId: 'one', image: 'data:image/png;base64,AA==' })).rejects.toMatchObject({ status: 409 })
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toBe('https://example.invalid/api/extension/zotero/ai/ocr')
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer synthetic')
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(init.method).toBe('POST')
  const [statusUrl, statusInit] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit]
  expect(statusUrl).toBe('https://example.invalid/api/extension/zotero/ai/operations?capability=ocr&operationId=one')
  expect(statusInit).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' })
  expect(statusInit.body).toBeUndefined()
  expect(new Headers(statusInit.headers).get('authorization')).toBe('Bearer synthetic')
})
it('saves OCR operation identity before dispatch and preserves coordinates only when real', async () => {
  const events: string[] = []
  const request = vi.fn(async () => { events.push('dispatch'); return { text: 'text', blocks: [{ text: 'first' }, { text: 'second', box: { coordinates: [1, 2, 3, 4], system: 'normalized-1000' } }], warnings: [], billingStatus: 'settled' } })
  const config = { client: { zoteroAiRequest: request }, engine: 'jadense', config: { revision: 1 } } as unknown as JadenseOCRSnapshot
  const io = { fetch, signal: new AbortController().signal, progress: vi.fn(), saveBatch: async () => { events.push('saved') } }
  const page = await recognizeJadenseImage(config, 'data:image/png;base64,AA==', io)
  expect(events).toEqual(['saved', 'dispatch']); expect(page.blocks[0].bbox).toBeUndefined(); expect(page.blocks[1].bbox).toEqual([1, 2, 3, 4])
  await recognizeJadenseImage(config, 'data:image/png;base64,AA==', { ...io, batchID: 'stable' })
  expect(request.mock.calls[1]).toEqual(['ocr', { operationId: 'stable', image: 'data:image/png;base64,AA==', bindingRevision: 1 }, io.signal])
})
it('cancels a hanging host request without replay and never dispatches a pre-canceled request', async () => {
  const fetchImpl = vi.fn(() => new Promise<Response>(() => {})), controller = new AbortController()
  const client = new JadenseApiClient({ baseUrl: 'https://example.invalid', token: 'synthetic', fetchImpl })
  const pending = client.zoteroAiRequest('ocr', { operationId: 'one' }, controller.signal)
  controller.abort()
  await expect(pending).rejects.toThrow(/停止|Stopped/)
  await expect(client.zoteroAiRequest('ocr', { operationId: 'two' }, controller.signal)).rejects.toBeTruthy()
  expect(fetchImpl).toHaveBeenCalledOnce()
})
it.each([true, false])('activates Jadense mode according to OCR permission: %s', async authorized => {
  const h = host(), { window } = new JSDOM(), openConnection = vi.fn()
  h.values.set('extensions.jadenseInZotero.token', browserAccount('synthetic'))
  h.values.set(MODE_CONSENT_PREF, true)
  h.values.set(OCR_READY_PREF, 'removed')
  vi.stubGlobal('PathUtils', { profileDir: '/profile', join: (...parts: string[]) => parts.join('/') })
  const catalog = vi.spyOn(JadenseApiClient.prototype, 'getZoteroAiCapabilities').mockResolvedValue({
    userId: 'owner', ocr: { authorized, available: authorized, enabled: true, modelId: 'synthetic-ocr', revision: 1, displayName: 'Synthetic OCR', reason: null },
  })
  const cleanup = wireJadenseMode(h, window.document.body, openConnection)
  try {
    const toggle = window.document.querySelector<HTMLButtonElement>('[role="switch"]')!
    const status = window.document.querySelector<HTMLElement>('[role="status"]')!
    toggle.click()
    await vi.waitFor(() => expect(status.dataset.kind).toBe(authorized ? 'success' : 'error'))
    expect(catalog).toHaveBeenCalledOnce()
    expect(toggle.getAttribute('aria-checked')).toBe(String(authorized))
    expect(ocrEngine(h)).toBe(authorized ? 'jadense' : 'local')
    expect(openConnection).toHaveBeenCalledTimes(authorized ? 0 : 1)
  } finally { cleanup(); catalog.mockRestore(); window.close(); vi.unstubAllGlobals() }
})
