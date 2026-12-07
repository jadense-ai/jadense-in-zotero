import { browserAccount } from "../../test/browser-account"
/** 攻玉简阅使用与 BYOK 相同的 /v1 流；缺段只靠本地结果补发，不回放服务端操作。 */
import { afterEach, expect, it, vi } from 'vitest'
import { SimpleReadingJobs, readingTransport } from './simple-reading-jobs'
import { SimpleReadingStore } from './simple-reading-store'
import { saveTranslationSpeed, stopTranslationScheduler } from '@/chat/translation-queue'
import type { ZoteroLike } from './runtime'
import { pdfTranslationStatusView } from './pdf-translation-status'
import type { PDFTranslationTask } from './pdf-translation-jobs'
const hosts: object[] = []
afterEach(() => { hosts.forEach(stopTranslationScheduler); hosts.length = 0; vi.unstubAllGlobals() })
const identity = { source: { itemID: 1, libraryID: 1, itemKey: 'K', title: 'Fixture' }, fingerprint: 'f', sdtHash: 's', contentHash: 'c' }
const languages = { sourceLanguage: 'en' as const, targetLanguage: 'zh-CN' as const }
function fixture(fetchImpl: typeof fetch) {
  const files = new Map<string, string>(), prefs = new Map<string, unknown>([
    ['extensions.jadenseInZotero.baseUrl', 'http://127.0.0.1:34567'], ['extensions.jadenseInZotero.token', browserAccount('synthetic', 'http://127.0.0.1:34567')],
    ['extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: false, models: { translation: { route: 'jadense', selection: { kind: 'default' } } } })],
  ])
  vi.stubGlobal('PathUtils', { profileDir: '/fixture', join: (...parts: string[]) => parts.join('/'), filename: (p: string) => p.split('/').at(-1) })
  vi.stubGlobal('IOUtils', { exists: async () => true, makeDirectory: async () => {}, readUTF8: async (p: string) => files.get(p)!,
    writeUTF8: async (p: string, text: string) => { files.set(p, text) },
    getChildren: async (p: string) => [...new Set([...files.keys()].filter(f => f.startsWith(p + '/')).map(f => p + '/' + f.slice(p.length + 1).split('/')[0]))],
  })
  const host = { Prefs: { get: (k: string) => prefs.get(k), set: (k: string, v: unknown) => prefs.set(k, v) }, getMainWindow: () => ({ fetch: fetchImpl }) } as unknown as ZoteroLike
  hosts.push(host); saveTranslationSpeed(host, 'http://127.0.0.1:34567/v1', { concurrency: 2, rpm: 60000, batchTokens: 1600 })
  return { host, jobs: new SimpleReadingJobs(new SimpleReadingStore()) }
}
it.each(['partial', 'failed'] as const)('keeps repairable text and translates only missing paragraphs with a new request', async state => {
  const sent: Record<string, unknown>[] = [], methods: string[] = []
  const stream = (content: string, finish: string) => new Response(
    `data: ${JSON.stringify({ choices: [{ delta: content ? { content } : {}, finish_reason: finish }] })}\n\ndata: ${finish === 'stop' ? '[DONE]' : ''}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url).includes('/models')) return Response.json({ options: [] })
    methods.push(init?.method ?? 'GET')
    if (init?.method !== 'POST') throw new Error(`unexpected ${init?.method ?? 'GET'} ${url}`)
    const body = JSON.parse(String(init.body))
    sent.push(body)
    expect(body).not.toHaveProperty('previousRequestId')
    expect(String(url)).toContain('/v1/chat/completions')
    if (sent.length === 1) {
      return state === 'partial'
        ? stream('{"1":"第一段"}', 'length')
        : new Response('data: {"choices":[{"delta":{"reasoning_content":"synthetic"}}]}\n\ndata: {"error":{"message":"failed","code":"STREAM_FAILED"}}\n\n', { headers: { 'content-type': 'text/event-stream' } })
    }
    const content = state === 'partial' ? '{"1":"第二段"}' : '{"1":"第一段"}\n{"2":"第二段"}'
    return stream(content, 'stop')
  }
  const { host, jobs } = fixture(fetchImpl)
  const task = await jobs.start(identity, languages, [{ id: '0.12', text: 'First' }, { id: '1.4', text: 'Second' }], await readingTransport(host), () => new Set())
  await vi.waitFor(() => expect(jobs.active(task.id)).toBe(false), { timeout: 5000 })
  expect(task.status).toBe('complete'); expect(task.outputs).toEqual({ '0.12': '第一段', '1.4': '第二段' })
  expect(sent).toHaveLength(2)
  expect(methods).not.toContain('GET')
  expect(methods).not.toContain('HEAD')
  expect(JSON.stringify(sent[0])).not.toContain('0.12')
  if (state === 'partial') expect(JSON.stringify(sent[1])).not.toContain('First')
  expect(task.progress!.receivedCharacters).toBeGreaterThan(0)
  const reopened = new SimpleReadingJobs(new SimpleReadingStore()); await reopened.load()
  expect(reopened.get(task.id)?.outputs).toEqual(task.outputs); expect(sent).toHaveLength(2)
})
it('does not call an original-only PDF artifact saved translation', () => {
  const task = { status: 'running', stage: 'translation', percent: 0, skipped: [], completed: 0, total: 193 } as unknown as PDFTranslationTask
  expect(pdfTranslationStatusView({ task, hasOutput: true }).lines.join('\n')).not.toMatch(/已有译文|Completed translations/)
})
