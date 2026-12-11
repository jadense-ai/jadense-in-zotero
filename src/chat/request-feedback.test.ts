/** 通过真实 HTTP/SSE 消费器验证故障关联；诊断禁止保存正文、思考和原始错误体。 */
import { describe, expect, it } from 'vitest'
import { ByokChatClient, consumeByokStream } from './byok-chat'
import { readJadenseApiError } from '@/jadense/api'
import { canRepairExecution, requestIssue, requestIssueSummary, RequestProgressTracker, type RequestProgress } from './request-feedback'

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
  it('repairs only partial streams without confirmed HTTP failures and keeps sanitized error identities', async () => {
    for (const status of [400, 401, 402, 403, 404, 422, 429, 500]) {
      expect(canRepairExecution(Object.assign(new Error('Synthetic rejection'), { executionState: 'failed', partialText: '', status }))).toBe(false)
    }
    expect(canRepairExecution(Object.assign(new Error('Synthetic truncation'), { executionState: 'partial', partialText: 'Retained text' }))).toBe(true)
    const fields = { code: 'UPSTREAM_PARAMETER_REJECTED', status: 422, requestId: 'request-one', diagnosticId: 'diagnostic-one' }
    const http = await readJadenseApiError(Response.json({ ...fields, error: 'Synthetic provider refusal', body: 'PRIVATE_BODY_CANARY' }, { status: 422 }))
    expect(requestIssue(http)).toMatchObject({ code: fields.code, diagnosticId: fields.diagnosticId, status: 422 })
    expect(requestIssueSummary(requestIssue(http))).toContain('UPSTREAM_PARAMETER_REJECTED')
    expect(JSON.stringify(requestIssue(http))).not.toContain('PRIVATE_BODY_CANARY')
    const streamParseSummary = requestIssueSummary({ code: 'STREAM_PARSE_FAILED', stage: 'stream' })
    const translationParseSummary = requestIssueSummary({ code: 'TRANSLATION_PARSE_FAILED', stage: 'validation' })
    expect(streamParseSummary).toContain('STREAM_PARSE_FAILED')
    expect(translationParseSummary).toContain('TRANSLATION_PARSE_FAILED')
    expect(streamParseSummary.replace('STREAM_PARSE_FAILED', '')).not.toBe(translationParseSummary.replace('TRANSLATION_PARSE_FAILED', ''))
  })

  it('classifies empty, reasoning-only, incomplete and early-EOF streams', async () => {
    for (const [response, code] of [
      [sse([done]), 'EMPTY_OUTPUT'],
      [sse(['data: {"choices":[{"delta":{"reasoning_content":"PRIVATE_REASONING"}}]}\n\n', done]), 'REASONING_ONLY'],
      [sse([chat('partial', 'length')]), 'STREAM_INCOMPLETE'],
      [sse([chat('partial', null)]), 'STREAM_EARLY_EOF'],
    ] as const) {
      await expect(consumeByokStream(response, 'openai-chat-completions', 'synthetic-key', undefined, true)).rejects.toMatchObject({ code })
    }
  })

  it('reports sanitized reasoning progress, isolates observer errors and keeps stream error codes', async () => {
    const progress: RequestProgress[] = []
    const response = sse([
      'data: {"choices":[{"delta":{"reasoning_content":"PRIVATE_REASONING"}}]}\n\n',
      chat('译文', 'stop'),
      done,
    ])
    await expect(consumeByokStream(response, 'openai-chat-completions', 'synthetic-key', undefined, true, false, undefined, value => progress.push(value))).resolves.toBe('译文')
    expect(progress.map(value => value.stage)).toEqual(expect.arrayContaining(['sent', 'reasoning', 'receiving']))
    expect(JSON.stringify(progress)).not.toContain('PRIVATE_REASONING')
    await expect(consumeByokStream(sse([chat('ok', 'stop'), done]), 'openai-chat-completions', 'synthetic-key', undefined, true, false, undefined, () => { throw new Error('closed window') })).resolves.toBe('ok')
    await expect(consumeByokStream(sse(['data: {"error":{"code":"invalid_effort","message":"synthetic-key is rejected"}}\n\n']), 'openai-chat-completions', 'synthetic-key', undefined, true)).rejects.toMatchObject({ code: 'invalid_effort', stage: 'provider_stream' })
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
  await expect(new ByokChatClient({ config, fetchImpl: offline, provider: 'jadense' }).send(input)).rejects.toMatchObject({ code: 'NETWORK_ERROR', stage: 'dispatch', causeCode: 'ECONNRESET' })
})
