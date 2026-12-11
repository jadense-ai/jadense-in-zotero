/** 诊断验证真实流异常顺序、取消归因、脱敏以及异步落盘/清空竞争。 */
import { afterEach, expect, it, vi } from 'vitest'
import { Diagnostics, diagnostics, markDiagnosticAbort, stopDiagnostics } from './diagnostics'
import { ByokChatClient, type ByokProviderLabel } from '@/chat/byok-chat'
import { diagnosticGesture, saveDiagnosticExport } from './diagnostics-panel'

const host = {}
it('persists sanitized metrics, versioned stack frames and error names without exposing private data', async () => {
  const disk = memoryDisk(), store = new Diagnostics(disk.platform); await store.ready
  store.environment = { build: '0.4.11-test-build' }
  const trace = store.start({ feature: 'pdf-translation', operationId: 'operation-test' })
  trace.event('translation_summary', { translation: { batches: 4, submissions: 4, extraHttp: 1, batchMean: 1500, batchRowsMean: 12, batchFillMean: 0.9375, endSource: 3, endDocument: 1, endOutput: -1, endContext: NaN, failed: 2, missing: 1, rawBlocks: 1120, organized: 505, token: 'PRIVATE', source: 'PRIVATE', repairs: -1, queueTimeMs: NaN } } as never)
  trace.end()
  store.record('preferences', 'subscription_settings_mount', Object.assign(new TypeError('PRIVATE details'), {
    stack: 'af@jar:file:///PRIVATE/extension.xpi!/content/preferences.js?v=0.8.1-build:220:2688\n_initImportedNodesPostInsert@chrome://zotero/content/preferences/preferences.js:622:13',
  }))
  store.record('ocr', 'service_start', new ReferenceError('PRIVATE runtime details'))
  await store.flush()
  const restored = new Diagnostics(disk.platform); await restored.ready
  expect(restored.list().find(r => r.context.feature === 'pdf-translation')?.events[1].translation).toEqual({ batches: 4, submissions: 4, extraHttp: 1, batchMean: 1500, batchRowsMean: 12, batchFillMean: 0.9375, endSource: 3, endDocument: 1, failed: 2, missing: 1, rawBlocks: 1120, organized: 505 })
  expect(restored.list().find(r => r.context.feature === 'preferences')?.firstError).toMatchObject({ stage: 'subscription_settings_mount', stack: 'preferences.js:220:2688\nzotero-preferences.js:622:13' })
  expect(restored.list().find(r => r.context.feature === 'ocr')?.firstError?.name).toBe('ReferenceError')
  expect(restored.export()).not.toMatch(/PRIVATE|jar:file|chrome:\/\/|\?v=/)
  store.dispose(); restored.dispose()
})
afterEach(() => { stopDiagnostics(host); vi.useRealTimers() })
const input = { clientRequestId: 'request-1', conversationId: 'conversation-1', messages: [{ id: 'message-1', role: 'user' as const, text: 'PRIVATE-PROMPT' }], requireComplete: true }
const byok = (fetchImpl: typeof fetch, provider: ByokProviderLabel = 'byok') => new ByokChatClient({ config: { protocol: 'openai-chat-completions', baseUrl: 'https://example.test/v1', apiKey: 'synthetic-key', model: 'synthetic', maxOutputTokens: 1000 }, fetchImpl, provider })
function memoryDisk() {
  let disk = ''
  const io = { makeDirectory: vi.fn(async () => undefined), readUTF8: vi.fn(async () => disk), writeUTF8: vi.fn(async (_path: string, data: string) => { disk = data }) }
  const paths = { profileDir: 'profile', join: (...parts: string[]) => parts.join('/') }
  return { io, platform: { IOUtils: io, PathUtils: paths }, read: () => disk }
}
it('preserves callback/read failures before cleanup and records explicit abort sources without redispatching', async () => {
  const store = diagnostics(host)!, cancelled = vi.fn()
  const client = byok(vi.fn(async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"PRIVATE-RESPONSE"}}]}\n\n')) }, cancel: cancelled }))))
  const error = Object.assign(new Error('PRIVATE-PROMPT sk-SECRET C:\\private.pdf'), { body: 'PRIVATE-RESPONSE' })
  await expect(client.send({ ...input, onTextDelta: () => { throw error } })).rejects.toThrow()
  expect(store.list()[0]).toMatchObject({ category: 'error', firstError: { stage: 'callback_error' } })
  expect(store.export()).not.toMatch(/PRIVATE|SECRET|private.pdf/)

  const cleanupController = new AbortController(), trace = store.start({}, cleanupController.signal)
  trace.fail(new TypeError('private'), 'read_failure')
  markDiagnosticAbort(cleanupController.signal, 'stream_cleanup'); cleanupController.abort(); trace.fail(new DOMException('Aborted', 'AbortError')); trace.end()
  expect(store.list()[0]).toMatchObject({ category: 'error', firstError: { stage: 'read_failure' } })

  for (const source of ['user_stop', 'window_unload', 'preference:analysis', 'plugin_shutdown', 'recovery_timeout']) {
    const controller = new AbortController()
    const request = vi.fn(async (_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))) }))
    const pending = byok(request).send({ ...input, signal: controller.signal })
    markDiagnosticAbort(controller.signal, source); controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(request).toHaveBeenCalledTimes(1)
    expect(store.list()[0]).toMatchObject({ category: 'cancelled', events: expect.arrayContaining([expect.objectContaining({ stage: 'abort', source })]) })
  }
})
it('classifies stream completion, Jadense business rejections, and BYOK auth failures separately', async () => {
  const store = diagnostics(host)!
  for (const [body, category, success] of [
    ['data: {"choices":[{"delta":{"content":"hello"}}]}\n\n', 'error', false],
    ['data: {"choices":[{"delta":{"content":"hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', 'success', true],
    ['data: {"error":{"message":"PRIVATE-ERROR"}}\n\n', 'error', false],
  ] as const) {
    const client = byok(vi.fn(async () => new Response(body)))
    if (success) await expect(client.send(input)).resolves.toBe('hello')
    else await expect(client.send(input)).rejects.toThrow()
    expect(store.list()[0].category).toBe(category)
  }
  await expect(byok(vi.fn(async () => new Response(JSON.stringify({ error: { code: 'POINTS_INSUFFICIENT', message: 'private balance' } }), { status: 402 })), 'jadense').send(input)).rejects.toThrow()
  expect(store.list()[0].category).toBe('business')
  await expect(byok(vi.fn(async () => new Response('{"error":{"message":"private provider text"}}', { status: 403 }))).send(input)).rejects.toThrow()
  expect(store.list()[0].category).toBe('error')
  expect(store.export()).not.toMatch(/PRIVATE-ERROR|private balance|private provider text/)
})
it('records redacted streamFrame diagnostics for post-finish trailing junk and mid-stream parse failures without leaking payload', async () => {
  const store = diagnostics(host)!
  const trailingBody = 'data: {"choices":[{"delta":{"content":"PRIVATE-TEXT"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\ndata: PRIVATE-TRAILING synthetic-key\n\n'
  await expect(byok(vi.fn(async () => new Response(trailingBody)), 'jadense').send(input)).resolves.toBe('PRIVATE-TEXT')
  const okRow = store.list()[0]
  expect(okRow.category).toBe('success')
  const trailingEvent = okRow.events.find(e => e.stage === 'trailing_stream_data')
  expect(trailingEvent?.streamFrame).toMatchObject({
    afterComplete: true,
    shape: 'plain_text',
    receivedCharacters: 'PRIVATE-TEXT'.length,
    digest: expect.stringMatching(/^fnv64:[0-9a-f]{16}$/),
  })

  const brokenBody = 'data: {"error":{"message":"PRIVATE-BROKEN"\nRAW-UNESCAPED-LINE\n\n'
  await expect(byok(vi.fn(async () => new Response(brokenBody)), 'jadense').send(input)).rejects.toMatchObject({ code: 'STREAM_PARSE_FAILED' })
  const failRow = store.list()[0]
  expect(failRow.category).toBe('error')
  const parseEvent = failRow.events.find(e => e.stage === 'stream_parse_failed')
  expect(parseEvent?.streamFrame).toMatchObject({
    afterComplete: false,
    shape: 'json_fragment',
    unprefixedLines: 1,
    digest: expect.stringMatching(/^fnv64:[0-9a-f]{16}$/),
  })

  // 即使直接写入非白名单签名，诊断投影也必须丢弃不安全签名字段。
  const trace = store.start({ feature: 'analysis' })
  trace.event('stream_parse_failed', {
    streamFrame: { length: 12, shape: 'plain_text', digest: 'fnv64:0123456789abcdef', signature: 'PRIVATE_CANARY' },
  })
  trace.end()
  expect(store.list()[0].events.find(e => e.stage === 'stream_parse_failed')?.streamFrame?.signature).toBeUndefined()
  expect(store.export()).not.toMatch(/PRIVATE-TEXT|PRIVATE-TRAILING|PRIVATE-BROKEN|RAW-UNESCAPED-LINE|PRIVATE_CANARY|synthetic-key/)
})
it('waits for in-flight writes before clearing and does not resurrect cleared records', async () => {
  const disk = memoryDisk(), store = new Diagnostics(disk.platform); await store.ready
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const write = disk.io.writeUTF8.getMockImplementation()!
  disk.io.writeUTF8.mockImplementationOnce(async (path, data) => { await gate; await write(path, data) })
  store.record('analysis', 'old', new Error('private'))
  await vi.waitFor(() => expect(disk.io.writeUTF8).toHaveBeenCalledTimes(1))
  const cleared = store.clear()
  release(); await cleared
  expect(JSON.parse(disk.read()).records).toEqual([])
  store.record('chat', 'new', new Error('private')); await store.flush()
  const restored = new Diagnostics(disk.platform); await restored.ready
  expect(restored.list()).toHaveLength(1); expect(restored.list()[0].firstError?.stage).toBe('new')
  store.dispose(); restored.dispose()
})
it('caps record count, event length, disk bytes and 7-day retention while tolerating corrupt storage', async () => {
  const disk = memoryDisk(); await disk.io.writeUTF8('', 'broken')
  const store = new Diagnostics(disk.platform); await store.ready
  expect(store.list()).toEqual([])
  vi.useFakeTimers()
  const trace = store.start({ feature: 'analysis', token: 'PRIVATE', model: 'https://private?secret=PRIVATE' })
  for (let i = 0; i < 80; i++) trace.event('headers')
  trace.fail(new Error('PRIVATE'), 'first'); trace.end()
  expect(store.list()[0].events.length).toBeLessThanOrEqual(32)
  expect(store.export()).not.toContain('PRIVATE')
  vi.advanceTimersByTime(8 * 86400000)
  expect(store.list()).toEqual([])
  for (let i = 0; i < 510; i++) store.start({ feature: 'analysis', clientRequestId: 'request-' + i })
  expect(store.list()).toHaveLength(500)
  await store.flush()
  expect(new TextEncoder().encode(disk.read()).length).toBeLessThanOrEqual(2 * 1024 * 1024)
  store.dispose()
})
it('unlocks via gesture and exports atomically through native picker without writing on cancel', async () => {
  let clock = 0; const open = vi.fn(), click = diagnosticGesture(open, () => clock)
  for (let i = 0; i < 4; i++) click(); expect(open).not.toHaveBeenCalled()
  clock = 5001; click(); expect(open).not.toHaveBeenCalled()
  for (let i = 0; i < 4; i++) click(); expect(open).toHaveBeenCalledTimes(1)
  const write = vi.fn(), show = vi.fn(async () => 1)
  class FilePicker { modeSave = 1; returnCancel = 1; defaultString = ''; defaultExtension = ''; file = 'chosen.json'; init() {} appendFilter() {} show = show }
  const platform = { ChromeUtils: { importESModule: () => ({ FilePicker }) }, IOUtils: { writeUTF8: write } }
  await expect(saveDiagnosticExport({} as Window, 'safe', platform)).resolves.toBe(false); expect(write).not.toHaveBeenCalled()
  show.mockResolvedValue(0)
  await expect(saveDiagnosticExport({} as Window, 'safe', platform)).resolves.toBe(true); expect(write).toHaveBeenCalledWith('chosen.json', 'safe', { tmpPath: 'chosen.json.tmp' })
})
