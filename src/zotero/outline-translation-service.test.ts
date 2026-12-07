import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browserAccount } from '../../test/browser-account'
import { defaultByokConfig } from '@/chat/byok-chat'
import { saveTranslationSpeed } from '@/chat/translation-queue'
import { saveByokConfig, saveFeatureModelSelection } from './ai-settings'
import { translateOutlineTitles } from './outline-translation-service'
import type { ZoteroLike } from './runtime'
import { saveTranslationInterface } from './translation-interface'
import { initializeUiLocale } from './ui-preferences'

const languages = { sourceLanguage: 'en', targetLanguage: 'zh-CN' }
const jadenseURL = 'http://127.0.0.1:48631'
const byokURL = 'https://outline-provider.test/v1'

function hostWithPrefs(values = new Map<string, unknown>()): ZoteroLike {
  return { Prefs: { get: key => values.get(key), set: (key, value) => values.set(key, value), clear: key => values.delete(key) } }
}

function jadenseHost() {
  const host = hostWithPrefs(new Map<string, unknown>([
    ['extensions.jadenseInZotero.token', browserAccount('synthetic', jadenseURL)],
    ['extensions.jadenseInZotero.baseUrl', jadenseURL],
  ]))
  saveFeatureModelSelection(host, 'translation', { route: 'jadense', selection: { kind: 'model', modelId: 'outline-fixture' } })
  saveTranslationSpeed(host, jadenseURL, { concurrency: 2, rpm: 60_000, batchTokens: 1600 })
  return host
}

beforeEach(() => {
  initializeUiLocale({ locale: 'en-US' })
  const files = new Map<string, string>()
  vi.stubGlobal('IOUtils', {
    makeDirectory: async () => {},
    writeUTF8: async (path: string, value: string) => { files.set(path, value) },
    readUTF8: async (path: string) => files.get(path),
    getChildren: async (dir: string) => [...files.keys()].filter(path => path.startsWith(`${dir}/`)),
  })
  vi.stubGlobal('PathUtils', {
    profileDir: '/outline-fixture', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('preserves non-text bookmarks without resolving a provider', async () => {
  const fetchImpl = vi.fn()
  const titles = ['1.2', '⚗', 'IV.', '', '二、']
  await expect(translateOutlineTitles({}, titles, languages, fetchImpl, new AbortController().signal)).resolves.toEqual(titles)
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('uses the short-text machine service and preserves each duplicate heading’s numbering', async () => {
  const host = hostWithPrefs()
  saveTranslationInterface(host, { kind: 'machine', service: 'edge' }, 'selection')
  saveTranslationInterface(host, { kind: 'ai', service: 'bing' }, 'document')
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json([{ translations: [{ text: '引言' }] }]))
  const titles = ['1 Introduction', '2.1. Introduction', 'III. Introduction', '(4) Introduction', '一、Introduction', '✓']

  await expect(translateOutlineTitles(host, titles, languages, fetchImpl, new AbortController().signal))
    .resolves.toEqual(['1 引言', '2.1. 引言', 'III. 引言', '(4) 引言', '一、引言', '✓'])
  expect(fetchImpl).toHaveBeenCalledOnce()
  const [url, request] = fetchImpl.mock.calls[0]
  expect(new URL(String(url)).hostname).toBe('edge.microsoft.com')
  expect(JSON.parse(String(request?.body))).toEqual(['Introduction'])
})

it('sends one structured Jadense batch and maps reordered output by heading ID', async () => {
  const host = jadenseHost()
  const content = JSON.stringify({ translations: [{ id: 1, text: '结果' }, { id: 0, text: '引言' }] })
  const fetchImpl = vi.fn(async () => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  ))

  await expect(translateOutlineTitles(host, ['1 Introduction', '2 Results', '3 Introduction'], languages, fetchImpl, new AbortController().signal))
    .resolves.toEqual(['1 引言', '2 结果', '3 引言'])
  expect(fetchImpl).toHaveBeenCalledOnce()
  const [url, request] = fetchImpl.mock.calls[0]
  expect(url).toBe(`${jadenseURL}/v1/chat/completions`)
  expect(request?.method).toBe('POST')
  const body = JSON.parse(String(request?.body))
  expect(body.model).toBe('outline-fixture')
  expect(body.response_format?.json_schema?.name).toBe('pdf_outline_translation')
  expect(body.messages[0].content).toContain('[{"id":0,"text":"Introduction"},{"id":1,"text":"Results"}]')
  expect(body).not.toHaveProperty('modelId')
  expect(body).not.toHaveProperty('clientContext')
})

it('uses BYOK settings and rejects a duplicate result ID without returning a partial outline', async () => {
  const host = hostWithPrefs()
  saveByokConfig(host, { ...defaultByokConfig(), baseUrl: byokURL, apiKey: 'synthetic', model: 'byok-outline' })
  saveFeatureModelSelection(host, 'translation', { route: 'byok', modelId: 'default-model' })
  const content = JSON.stringify({ translations: [{ id: 0, text: '引言' }, { id: 0, text: '重复' }] })
  const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  ))

  await expect(translateOutlineTitles(host, ['Introduction', 'Results'], languages, fetchImpl, new AbortController().signal))
    .rejects.toThrow('incomplete or invalid outline translation')
  expect(fetchImpl).toHaveBeenCalledOnce()
  const [url, init] = fetchImpl.mock.calls[0]
  expect(url).toBe(`${byokURL}/chat/completions`)
  expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'byok-outline', response_format: { type: 'json_schema' } })
})

it('validates every title’s request budget before sending a batch', async () => {
  const host = jadenseHost()
  saveTranslationSpeed(host, jadenseURL, { concurrency: 2, rpm: 60_000, batchTokens: 20 })
  const fetchImpl = vi.fn()
  await expect(translateOutlineTitles(host, ['Short', 'Too long. '.repeat(40)], languages, fetchImpl, new AbortController().signal))
    .rejects.toThrow('exceeds the current model’s translation capacity')
  expect(fetchImpl).not.toHaveBeenCalled()
})
