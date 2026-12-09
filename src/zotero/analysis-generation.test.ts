/** 故障注入验证解析重试有界、取消及时、未知执行不重复派发。 */
import { afterEach, expect, it, vi } from 'vitest'
import { generateAnalysis } from './analysis-generation'
import { analysisStage } from './analysis-stage'

afterEach(() => vi.useRealTimers())

it('stops a stalled generation without automatically dispatching another request', async () => {
  vi.useFakeTimers()
  let attemptSignal!: AbortSignal
  const send = vi.fn((signal: AbortSignal) => {
    attemptSignal = signal
    return new Promise<string>(() => {})
  })
  const onRetry = vi.fn()
  const result = generateAnalysis({ signal: new AbortController().signal, send, onRetry }).catch(error => error)
  await vi.advanceTimersByTimeAsync(182_001)
  expect(await result).toMatchObject({ code: 'ANALYSIS_TIMEOUT' })
  expect(send).toHaveBeenCalledOnce()
  expect(attemptSignal.aborted).toBe(true)
  expect(onRetry.mock.calls).toEqual([[false]])
  expect(vi.getTimerCount()).toBe(0)
})

it('stops after five minutes without text even while reasoning heartbeats continue', async () => {
  vi.useFakeTimers()
  let attemptSignal!: AbortSignal, heartbeat!: () => void
  const send = vi.fn((signal: AbortSignal, progress: (kind?: 'activity' | 'output') => void) => {
    attemptSignal = signal
    heartbeat = progress
    return new Promise<string>(() => {})
  })
  const result = generateAnalysis({ signal: new AbortController().signal, send }).catch(error => error)
  for (let elapsed = 0; elapsed < 300_000; elapsed += 30_000) {
    await vi.advanceTimersByTimeAsync(30_000)
    heartbeat()
  }
  await vi.advanceTimersByTimeAsync(1)
  expect(await result).toMatchObject({ code: 'ANALYSIS_NO_TEXT' })
  expect(send).toHaveBeenCalledOnce()
  expect(attemptSignal.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('clears the no-text deadline after output while retaining the shared operation deadline', async () => {
  vi.useFakeTimers()
  let attemptSignal!: AbortSignal
  const send = vi.fn((signal: AbortSignal, progress: (kind?: 'activity' | 'output') => void) => {
    attemptSignal = signal
    const startedAt = Date.now()
    const heartbeat = setInterval(() => progress(Date.now() - startedAt >= 240_000 ? 'output' : 'activity'), 30_000)
    signal.addEventListener('abort', () => clearInterval(heartbeat), { once: true })
    return new Promise<string>(() => {})
  })
  const result = generateAnalysis({ signal: new AbortController().signal, send }).catch(error => error)
  await vi.advanceTimersByTimeAsync(899_999)
  expect(attemptSignal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(2)
  expect(await result).toMatchObject({ code: 'ANALYSIS_TIMEOUT' })
  expect(send).toHaveBeenCalledOnce()
  expect(attemptSignal.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not restart the no-text and operation budgets when a transient error retries', async () => {
  vi.useFakeTimers()
  let progress!: (kind?: 'activity' | 'output') => void
  const send = vi.fn(async (_signal: AbortSignal, report: (kind?: 'activity' | 'output') => void) => {
    progress = report
    if (send.mock.calls.length === 1) throw Object.assign(new Error('Synthetic upstream failure'), { status: 503 })
    return await new Promise<string>((_resolve, reject) => {
      const heartbeat = setInterval(() => report('activity'), 30_000)
      _signal.addEventListener('abort', () => { clearInterval(heartbeat); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
    })
  })
  const result = generateAnalysis({ signal: new AbortController().signal, send }).catch(error => error)
  await vi.advanceTimersByTimeAsync(300_001)
  progress('activity')
  expect(await result).toMatchObject({ code: 'ANALYSIS_NO_TEXT' })
  expect(send).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('retries explicit throttling twice, honors Retry-After and stops after exhaustion', async () => {
  vi.useFakeTimers()
  const error = Object.assign(new Error('Limited'), { status: 429, retryAfter: '3' })
  const send = vi.fn(async () => { throw error })
  const result = expect(generateAnalysis({ signal: new AbortController().signal, send })).rejects.toThrow('Limited')
  await vi.advanceTimersByTimeAsync(2999)
  expect(send).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(3002)
  await result
  expect(send).toHaveBeenCalledTimes(3)
})

it.each([400, 401, 402, 403, 404, 422])('stops immediately without replaying status %s', async status => {
  const send = vi.fn(async () => { throw Object.assign(new Error('Failure'), { status }) })
  await expect(generateAnalysis({ signal: new AbortController().signal, send })).rejects.toThrow('Failure')
  expect(send).toHaveBeenCalledOnce()
})

it('cancels retry backoff immediately and never dispatches again', async () => {
  vi.useFakeTimers()
  const controller = new AbortController(), send = vi.fn(async () => { throw Object.assign(new Error('Limited'), { status: 429 }) })
  const result = expect(generateAnalysis({ signal: controller.signal, send })).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(1)
  controller.abort(); await result
  await vi.advanceTimersByTimeAsync(300_000)
  expect(send).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('uses real progress for idle timeout but always enforces the total deadline', async () => {
  vi.useFakeTimers()
  let heartbeat!: () => void
  const result = expect(analysisStage(new AbortController().signal, 'PDF', 1000, (_signal, progress) => {
    heartbeat = progress; return new Promise(() => {})
  }, 3000)).rejects.toMatchObject({ code: 'ANALYSIS_TIMEOUT' })
  for (let i = 0; i < 4; i++) { await vi.advanceTimersByTimeAsync(700); heartbeat() }
  await vi.advanceTimersByTimeAsync(201); await result
  expect(vi.getTimerCount()).toBe(0)
})
