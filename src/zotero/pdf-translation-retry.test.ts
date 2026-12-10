/** 通过真实重试循环验证等待、上限和取消。鉴权与余额错误不自动产生新的付费轮次。 */
import { afterEach, expect, it, vi } from 'vitest'
import { retryPDFTranslation } from './pdf-translation-retry'

afterEach(() => vi.useRealTimers())

it('retries cross-compartment network errors and stops immediately on non-retryable HTTP 4xx', async () => {
  for (const status of [400, 401, 402, 403, 404, 422]) {
    const failure = Object.assign(new Error('rejected'), { status })
    const run = vi.fn().mockRejectedValue(failure)
    await expect(retryPDFTranslation({ signal: new AbortController().signal, run, progress: vi.fn() })).rejects.toBe(failure)
    expect(run).toHaveBeenCalledTimes(1)
  }
  vi.useFakeTimers()
  const run = vi.fn().mockRejectedValueOnce({ name: 'TypeError', message: 'NetworkError' }).mockResolvedValue('translated')
  const result = retryPDFTranslation({ signal: new AbortController().signal, run, progress: vi.fn() })
  await vi.runAllTimersAsync()
  expect(await result).toBe('translated')
  expect(run).toHaveBeenCalledTimes(2)
})

it('retries 429 with Retry-After and 503 server failures at most three times', async () => {
  vi.useFakeTimers()
  const rateLimited = Object.assign(new Error('busy'), { status: 429, retryAfter: '2' })
  const run429 = vi.fn().mockRejectedValue(rateLimited), progress = vi.fn()
  const result429 = retryPDFTranslation({ signal: new AbortController().signal, run: run429, progress })
  const assert429 = expect(result429).rejects.toBe(rateLimited)
  await vi.advanceTimersByTimeAsync(1999); expect(run429).toHaveBeenCalledTimes(1)
  await vi.runAllTimersAsync(); await assert429
  expect(run429).toHaveBeenCalledTimes(4); expect(progress).toHaveBeenLastCalledWith()

  const serverError = Object.assign(new Error('server'), { status: 503 })
  const run503 = vi.fn().mockRejectedValue(serverError)
  const assert503 = expect(retryPDFTranslation({ signal: new AbortController().signal, run: run503, progress: vi.fn() })).rejects.toBe(serverError)
  await vi.runAllTimersAsync(); await assert503
  expect(run503).toHaveBeenCalledTimes(4)
})

it('cancels during the countdown without another request', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const run = vi.fn().mockRejectedValue(Object.assign(new Error('busy'), { status: 429 }))
  const result = retryPDFTranslation({ signal: controller.signal, run, progress: vi.fn() })
  const assertion = expect(result).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(1)
  controller.abort()
  await assertion
  await vi.runAllTimersAsync()
  expect(run).toHaveBeenCalledTimes(1)
})
