/** 通过真实重试循环验证等待、上限和取消。鉴权与余额错误不自动产生新的付费轮次。 */
import { afterEach, expect, it, vi } from 'vitest'
import { retryPDFTranslation } from './pdf-translation-retry'

afterEach(() => vi.useRealTimers())

it('recognizes network failures from another Gecko compartment', async () => {
  vi.useFakeTimers()
  const run = vi.fn().mockRejectedValueOnce({ name: 'TypeError', message: 'NetworkError' }).mockResolvedValue('translated')
  const result = retryPDFTranslation({ signal: new AbortController().signal, run, progress: vi.fn() })
  await vi.runAllTimersAsync()
  expect(await result).toBe('translated')
  expect(run).toHaveBeenCalledTimes(2)
})

it('retries a rate-limited batch and stops after three retries', async () => {
  vi.useFakeTimers()
  const failure = Object.assign(new Error('busy'), { status: 429, retryAfter: '2' })
  const run = vi.fn().mockRejectedValue(failure), progress = vi.fn()
  const result = retryPDFTranslation({ signal: new AbortController().signal, run, progress })
  const assertion = expect(result).rejects.toBe(failure)
  await vi.advanceTimersByTimeAsync(1999)
  expect(run).toHaveBeenCalledTimes(1)
  await vi.runAllTimersAsync()
  await assertion
  expect(run).toHaveBeenCalledTimes(4)
  expect(progress).toHaveBeenLastCalledWith()
})

it.each([400, 401, 402, 403, 404, 422])('stops HTTP %i immediately without another submission', async status => {
  const failure = Object.assign(new Error('rejected'), { status })
  const run = vi.fn().mockRejectedValue(failure)
  await expect(retryPDFTranslation({ signal: new AbortController().signal, run, progress: vi.fn() })).rejects.toBe(failure)
  expect(run).toHaveBeenCalledTimes(1)
})

it('retries a transient server failure at most three times', async () => {
  vi.useFakeTimers()
  const failure = Object.assign(new Error('server'), { status: 503 })
  const run = vi.fn().mockRejectedValue(failure)
  const result = retryPDFTranslation({ signal: new AbortController().signal, run, progress: vi.fn() })
  const assertion = expect(result).rejects.toBe(failure)
  await vi.runAllTimersAsync()
  await assertion
  expect(run).toHaveBeenCalledTimes(4)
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
