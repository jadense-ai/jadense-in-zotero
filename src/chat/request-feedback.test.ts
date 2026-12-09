/** 通过真实 HTTP/SSE 消费器验证故障关联；诊断禁止保存正文、思考和原始错误体。 */
import { describe, expect, it } from 'vitest'
import { ByokChatClient, consumeByokStream } from './byok-chat'
import { readJadenseApiError } from '@/jadense/api'
import { canRepairExecution, requestActivityPresentation, requestActivityText, requestIssue, requestIssueSummary, RequestProgressTracker, type RequestProgress } from './request-feedback'
import { getUiLocale, initializeUiLocale } from '@/zotero/ui-preferences'

it('aggregates concurrent operations without resetting counts or double-counting replays', () => {
  const tracker = new RequestProgressTracker()
  tracker.update('a', { stage: 'receiving', receivedCharacters: 30 })
  expect(tracker.update('b', { stage: 'queued', receivedCharacters: 0 })).toMatchObject({ stage: 'receiving', receivedCharacters: 30 })
  tracker.update('b', { stage: 'reasoning' })
  expect(tracker.update('a', { stage: 'recovering', receivedCharacters: 30 }).receivedCharacters).toBe(30)
  tracker.update('a', { stage: 'completed' })
  expect(tracker.update('b', { stage: 'receiving', receivedCharacters: 20 })).toMatchObject({ receivedCharacters: 50, operationId: 'b' })
})

const sse = (events: string[]) => new Response(events.join(''), { headers: { 'content-type': 'text/event-stream' } })
const chat = (content: string, finish: string | null = 'stop') => `data: ${JSON.stringify({ choices: [{ delta: content ? { content } : {}, finish_reason: finish }] })}\n\n`
const done = 'data: [DONE]\n\n'

describe('translation request feedback', () => {
  it.each([400, 401, 402, 403, 404, 422, 429, 500])('does not repair a confirmed HTTP %s failure', status => {
    expect(canRepairExecution(Object.assign(new Error('Synthetic rejection'), {
      executionState: 'failed',
      partialText: '',
      status,
    }))).toBe(false)
  })
  it('still repairs a partial stream without a confirmed HTTP rejection', () => {
    expect(canRepairExecution(Object.assign(new Error('Synthetic truncation'), {
      executionState: 'partial',
      partialText: 'Retained text',
    }))).toBe(true)
  })

  it('keeps HTTP error identities without persisting private payloads', async () => {
    const fields = { code: 'UPSTREAM_PARAMETER_REJECTED', status: 422, requestId: 'request-one', diagnosticId: 'diagnostic-one' }
    const http = await readJadenseApiError(Response.json({ ...fields, error: 'Synthetic provider refusal', body: 'PRIVATE_BODY_CANARY' }, { status: 422 }))
    expect(requestIssue(http)).toMatchObject({ code: fields.code, diagnosticId: fields.diagnosticId, status: 422 })
    expect(requestIssueSummary(requestIssue(http))).toContain('UPSTREAM_PARAMETER_REJECTED')
    expect(JSON.stringify(requestIssue(http))).not.toContain('PRIVATE_BODY_CANARY')
  })
  it.each([
    [sse([done]), 'EMPTY_OUTPUT'],
    [sse(['data: {"choices":[{"delta":{"reasoning_content":"PRIVATE_REASONING"}}]}\n\n', done]), 'REASONING_ONLY'],
    [sse([chat('partial', 'length')]), 'STREAM_INCOMPLETE'],
    [sse([chat('partial', null)]), 'STREAM_EARLY_EOF'],
  ] as const)('classifies a standard stream as %s', async (response, code) => {
    await expect(consumeByokStream(response, 'openai-chat-completions', 'synthetic-key', undefined, true)).rejects.toMatchObject({ code })
  })
  it('reports reasoning progress without exposing reasoning text', async () => {
    const progress: RequestProgress[] = []
    const response = sse([
      'data: {"choices":[{"delta":{"reasoning_content":"PRIVATE_REASONING"}}]}\n\n',
      chat('译文', 'stop'),
      done,
    ])
    await expect(consumeByokStream(response, 'openai-chat-completions', 'synthetic-key', undefined, true, false, undefined, value => progress.push(value))).resolves.toBe('译文')
    expect(progress.map(value => value.stage)).toEqual(expect.arrayContaining(['sent', 'reasoning', 'receiving']))
    expect(JSON.stringify(progress)).not.toContain('PRIVATE_REASONING')
  })
  it('does not let an optional progress observer break translation, and keeps BYOK stream errors', async () => {
    await expect(consumeByokStream(sse([chat('ok', 'stop'), done]), 'openai-chat-completions', 'synthetic-key', undefined, true, false, undefined, () => { throw new Error('closed window') })).resolves.toBe('ok')
    await expect(consumeByokStream(sse(['data: {"error":{"code":"invalid_effort","message":"synthetic-key is rejected"}}\n\n']), 'openai-chat-completions', 'synthetic-key', undefined, true)).rejects.toMatchObject({ code: 'invalid_effort', stage: 'provider_stream' })
  })
})

describe('analysis activity presentation', () => {
  it.each([
    ['zh-CN', '暂未收到新事件', '已等待 31 秒 / 上限 5 分 00 秒 · 已收到 1,234 字符 · 最后事件 31 秒前'],
    ['en-US', 'No new events', 'Waiting 31s / limit 5m 00s · 1,234 characters received · Last event 31s ago'],
  ] as const)('separates semantic text from the visual timer in %s', (locale, text, timing) => {
    const previous = getUiLocale()
    initializeUiLocale({ locale })
    try {
      const now = Date.now()
      const progress: RequestProgress = {
        stage: 'reasoning', receivedCharacters: 1_234, startedAt: now - 31_000,
        noTextDeadlineAt: now + 269_000, lastActivityAt: now - 31_000,
      }
      const presentation = requestActivityPresentation(progress, now)
      expect(presentation).toEqual({ text, timing })
      expect(requestActivityText(progress, now)).toContain(text)
      expect(requestActivityText(progress, now)).toContain('31')
      expect(JSON.stringify(presentation)).not.toContain('PRIVATE')
    } finally {
      initializeUiLocale({ locale: previous })
    }
  })

  it('switches to the no-new-events message exactly at thirty seconds', () => {
    const now = Date.now()
    expect(requestActivityPresentation({ stage: 'reasoning', lastActivityAt: now - 29_999 }, now).text)
      .toMatch(/持续收到思考|Receiving reasoning/)
    expect(requestActivityPresentation({ stage: 'reasoning', lastActivityAt: now - 30_000 }, now).text)
      .toMatch(/暂未收到新事件|No new events/)
  })
})

it('wires actual BYOK and Jadense client progress and preserves dispatch failures', async () => {
  const config = { protocol: 'openai-chat-completions' as const, baseUrl: 'https://fixture.invalid/v1', apiKey: 'synthetic', model: 'fixture', maxOutputTokens: 2048 }
  const phases: string[] = []
  const input = { clientRequestId: 'r', conversationId: 'c', messages: [{ id: 'm', role: 'user' as const, text: 'Synthetic passage' }], requireComplete: true, onProgress: (event: RequestProgress) => phases.push(event.stage) }
  const body = 'data: {"choices":[{"delta":{"reasoning_content":"private reasoning"}}]}\n\ndata: {"choices":[{"delta":{"content":"translation"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
  const client = new ByokChatClient({ config, fetchImpl: async () => new Response(body), provider: 'jadense' })
  expect(await client.send(input)).toBe('translation')
  expect(phases).toEqual(expect.arrayContaining(['sent', 'reasoning', 'receiving']))
  const offline: typeof fetch = async () => { throw Object.assign(new TypeError('offline'), { cause: { code: 'ECONNRESET' } }) }
  await expect(new ByokChatClient({ config, fetchImpl: offline, provider: 'byok' }).send(input)).rejects.toMatchObject({ code: 'NETWORK_ERROR', stage: 'dispatch', causeCode: 'ECONNRESET' })
  await expect(new ByokChatClient({ config, fetchImpl: offline, provider: 'jadense' }).send(input)).rejects.toMatchObject({ code: 'NETWORK_ERROR', stage: 'dispatch', causeCode: 'ECONNRESET', message: expect.stringMatching(/攻玉网络请求失败|Jadense network request failed/) })
})
