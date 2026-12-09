/** 后台运行合同：按附件去重、停止与迟到读取隔离、保留未落盘结果。 */
import { expect, it, vi } from 'vitest'
import { AnalysisRuntime, rotateUnfinishedAnalysisTask } from './analysis-runtime'
import { ANALYSIS_REFERENCES_PREF } from './analysis-settings'
import { collectSourceForItem } from './research-context'
import type { runIndependentPaperAnalysis } from './paper-analysis-runner'
import { AnalysisTaskStore, newAnalysisTask, type AnalysisTask } from './analysis-task-store'
import { getUiLocale, initializeUiLocale } from './ui-preferences'
function options() {
  const tasks = new Map<string, AnalysisTask>()
  return { store: { list: async () => [...tasks.values()], save: async (task: AnalysisTask) => { tasks.set(task.id, structuredClone(task)); return true } },
    context: async () => ({ account: 'synthetic-account', configuration: 'synthetic-model', route: 'jadense' as const }) }
}
vi.mock('./research-context', () => ({ collectSourceForItem: vi.fn(async (_host, itemID) => ({ kind: 'file', itemID, libraryID: 1, itemKey: `PDF${itemID}`, title: 'Paper' })) }))
const { startReferences } = vi.hoisted(() => ({
  startReferences: vi.fn<() => Promise<{ id: string }>>().mockRejectedValue(new Error('Optional OCR unavailable')),
}))
vi.mock('./document-jobs', () => ({ documentJobs: () => ({ start: startReferences, pause: vi.fn() }) }))
const result = (id: number) => ({ record: { id: `r${id}`, createdAt: new Date().toISOString(), source: { itemID: id, libraryID: 1, itemKey: `PDF${id}`, title: 'Paper', authors: [] }, summary: 'Retained summary', notes: 'Complete notes' }, historySaved: false, coverage: '', annotations: { created: 0, skipped: 0, failed: 0, unprocessed: 0 } })

it('rotates only unfinished identities and retains completed chunks when the user continues', () => {
  const task = newAnalysisTask(42)
  const originalTaskID = task.requestID
  task.generation = 'terminal'
  task.repair = { attempt: 1, retained: '  ' }
  task.inputPlan = {
    version: 3, inputTokens: 8_000, outputTokens: 2_000, prompts: [], results: [], level: 0,
    chunks: [
      {
        index: 0, ranges: [{ from: 0, to: 0 }], pageStart: 1, pageEnd: 1,
        requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete',
        summary: 'Completed summary', sections: [], annotations: [],
      },
      {
        index: 1, ranges: [{ from: 1, to: 1 }], pageStart: 2, pageEnd: 2,
        requestID: originalTaskID, operationID: 'unfinished-operation', generation: 'terminal',
        issue: { code: 'invalid_value', status: 400 }, degradedWarning: 'old warning',
        repair: { attempt: 1, retained: '' },
      },
    ],
    summaryRequest: { requestID: originalTaskID, operationID: 'summary-operation', generation: 'terminal' },
  }

  rotateUnfinishedAnalysisTask(task)

  expect(task.requestID).not.toBe(originalTaskID)
  expect(task.previousRequestID).toBe(originalTaskID)
  expect(task.repair).toBeUndefined()
  expect(task.inputPlan.chunks![0]).toMatchObject({
    requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete', summary: 'Completed summary',
  })
  expect(task.inputPlan.chunks![1]).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('issue')
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('degradedWarning')
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('repair')
  expect(task.inputPlan.chunks![1].requestID).not.toBe(originalTaskID)
  expect(task.inputPlan.summaryRequest).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })
})

it('keeps a completed single chunk byte-identical while rotating only the pending summary', () => {
  const task = newAnalysisTask(43)
  const originalTaskID = task.requestID
  task.generation = 'terminal'
  task.inputPlan = {
    version: 3, inputTokens: 8_000, outputTokens: 2_000, prompts: [], results: [], level: 0,
    chunks: [{
      index: 0, ranges: [{ from: 0, to: 0 }], pageStart: 1, pageEnd: 1,
      requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete',
      summary: 'Completed summary', sections: [], annotations: [],
    }],
    summaryRequest: { requestID: originalTaskID, operationID: 'summary-operation', generation: 'terminal' },
  }

  rotateUnfinishedAnalysisTask(task)

  expect(task.inputPlan.chunks![0]).toMatchObject({
    requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete',
    summary: 'Completed summary',
  })
  expect(task.inputPlan.summaryRequest).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })
})

it('starts analysis without prompting or extracting references by default', async () => {
  const confirm = vi.fn(() => false)
  const host = { Prefs: { get: () => undefined }, getMainWindow: () => ({ confirm, fetch }) } as never
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime(host, run, options())
  await runtime.start(1)
  expect(confirm).not.toHaveBeenCalled()
  expect(run).toHaveBeenCalledOnce()
  expect(startReferences).not.toHaveBeenCalled()
  expect(runtime.get(1)?.references).toBeUndefined()
  runtime.dispose()
})

it('pauses automatic recovery instead of dispatching after a configuration change', async () => {
  const persistent = options(), task = newAnalysisTask(42)
  Object.assign(task, { status: 'waiting', configuration: 'old-model', account: 'old-account', route: 'byok', generation: 'pending' })
  await persistent.store.save(task)
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime({}, run, {
    ...persistent,
    context: async () => ({ account: 'new-account', configuration: 'new-model', route: 'byok' }),
  })
  try {
    await runtime.start(42, true)
    expect(run).not.toHaveBeenCalled()
    expect((await persistent.store.list())[0]).toMatchObject({ status: 'paused', pauseReason: 'configuration' })
    expect(runtime.get(42)).toMatchObject({ busy: false, retrying: false, error: false })
    expect(runtime.get(42)?.message).toMatch(/继续解析|Continue analysis/u)
  } finally {
    await runtime.dispose()
  }
})

it('uses the current reference extraction preference on each analysis', async () => {
  let enabled = true
  const referenceID = crypto.randomUUID()
  const host = { Prefs: { get: (key: string) => key === ANALYSIS_REFERENCES_PREF ? enabled : undefined } }
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime(host, run, options())
  startReferences.mockClear().mockResolvedValueOnce({ id: referenceID })
  try {
    await runtime.start(1)
    expect(startReferences).toHaveBeenCalledWith('references', 1, false, { signal: expect.any(AbortSignal) })
    expect(runtime.get(1)?.referenceTaskID).toBe(referenceID)
    enabled = false
    await runtime.restart(1)
    expect(run).toHaveBeenCalledTimes(2)
    expect(startReferences).toHaveBeenCalledTimes(1)
    expect(runtime.get(1)?.references).toBeUndefined()
  } finally { await runtime.dispose() }
})

it('preserves the reference link when resuming a saved analysis with automatic extraction off', async () => {
  const persistent = options(), task = newAnalysisTask(42)
  task.referenceTaskID = crypto.randomUUID()
  task.status = 'paused'
  await persistent.store.save(task)
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime({}, run, persistent)
  startReferences.mockClear()
  try {
    await runtime.start(42)
    expect(startReferences).not.toHaveBeenCalled()
    expect(run.mock.calls[0][0].referenceTaskID).toBe(task.referenceTaskID)
    expect(runtime.get(42)?.referenceTaskID).toBe(task.referenceTaskID)
  } finally { await runtime.dispose() }
})

it('continues an uncertain request with its identity, but explicitly reanalyzes with a new persisted task', async () => {
  const persistent = options(), old = newAnalysisTask(42)
  Object.assign(old, { status: 'needs_action', generation: 'pending', operationID: old.id,
    issue: { code: 'TEMPORARY_EXECUTION_UNCERTAIN', status: 409 }, record: result(42).record })
  await persistent.store.save(old)
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => {
    if (input.task!.id === old.id) throw Object.assign(new Error('Unknown execution'), { code: 'TEMPORARY_EXECUTION_UNCERTAIN', status: 409 })
    expect((await persistent.store.list()).find(task => task.id === old.id)?.status).toBe('abandoned')
    return { ...result(42), record: { ...result(42).record, id: 'new-result' } }
  })
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, persistent)
  await runtime.start(42)
  expect(run.mock.calls[0][0].task?.requestID).toBe(old.requestID)
  await Promise.all([runtime.restart(42), runtime.restart(42)])
  expect(run).toHaveBeenCalledTimes(2)
  const next = run.mock.calls[1][0].task!
  expect(next.id).not.toBe(old.id)
  expect(next.requestID).not.toBe(old.requestID)
  expect(next.operationID).not.toBe(old.id)
  expect(runtime.records().map(record => record.id)).toEqual(expect.arrayContaining(['r42', 'new-result']))
  await runtime.dispose()
  const coldRun = vi.fn<typeof runIndependentPaperAnalysis>()
  const cold = new AnalysisRuntime({ Prefs: { get: () => true } }, coldRun, persistent)
  await cold.restore()
  expect(cold.get(42)?.resumable).toBe(false)
  expect(coldRun).not.toHaveBeenCalled()
  await cold.dispose()
})

it('does not dispatch a replacement if abandoning the old task cannot be persisted', async () => {
  const old = newAnalysisTask(42), run = vi.fn<typeof runIndependentPaperAnalysis>()
  old.status = 'needs_action'
  const runtime = new AnalysisRuntime({}, run, { ...options(), store: { list: async () => [old], save: async () => false } })
  await runtime.restart(42)
  expect(run).not.toHaveBeenCalled()
  expect(old.status).toBe('needs_action')
  expect(runtime.get(42)).toMatchObject({ error: true, retrying: false })
  await runtime.dispose()
})

it.each([
  ['zh-CN', '模型拒绝了文献解析请求 (invalid_value, 400)。调整解析模型设置后，可点击「继续解析」或「重新解析」。'],
  ['en-US', 'The model rejected the analysis request (invalid_value, 400). Adjust the analysis model settings, then continue or reanalyze.'],
] as const)('shows analysis-specific feedback for a rejected request in %s', async (locale, message) => {
  const previousLocale = getUiLocale()
  initializeUiLocale({ locale })
  const persistent = options()
  const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue(
    Object.assign(new Error('Synthetic upstream response'), { code: 'invalid_value', status: 400 }),
  )
  const runtime = new AnalysisRuntime({}, run, persistent)
  let restored: AnalysisRuntime | undefined
  try {
    await runtime.start(42)
    expect(run).toHaveBeenCalledOnce()
    expect(runtime.get(42)).toMatchObject({ error: true, retrying: false, message })
    restored = new AnalysisRuntime({}, run, persistent)
    await restored.restore()
    expect(restored.get(42)).toMatchObject({ error: true, retrying: false, message })
    expect(run).toHaveBeenCalledOnce()
  } finally {
    await runtime.dispose()
    await restored?.dispose()
    initializeUiLocale({ locale: previousLocale })
  }
})

it('clears the old retry timer when reanalyzing a waiting task', async () => {
  vi.useFakeTimers()
  const persistent = options()
  const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValueOnce({ name: 'TypeError' })
    .mockImplementation(async input => result(input.itemID))
  const runtime = new AnalysisRuntime({}, run, { ...persistent, retryDelay: 60_000 })
  try {
    await runtime.start(42)
    const old = (await persistent.store.list())[0]
    expect(old.status).toBe('waiting')
    await runtime.restart(42)
    await vi.advanceTimersByTimeAsync(60_001)
    expect(run).toHaveBeenCalledTimes(2)
    expect((await persistent.store.list()).find(task => task.id === old.id)?.status).toBe('abandoned')
  } finally { await runtime.dispose(); vi.useRealTimers() }
})

it('requires a running task to be stopped before creating a replacement', async () => {
  let finish!: () => void
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => {
    await new Promise<void>(resolve => { finish = resolve })
    return result(input.itemID)
  })
  const runtime = new AnalysisRuntime({}, run, options())
  const active = runtime.start(42)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await runtime.restart(42)
  expect(run).toHaveBeenCalledOnce()
  finish(); await active; await runtime.dispose()
})

it('keeps abandoned checkpoints abandoned across disk reload even without a complete response', async () => {
  const files = new Map<string, string>()
  const io = { makeDirectory: async () => {}, writeUTF8: async (path: string, text: string) => { files.set(path, text) },
    readUTF8: async (path: string) => files.get(path)!, getChildren: async () => [...files.keys()] }
  const paths = { profileDir: 'fixture', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1)! }
  const task = newAnalysisTask(42)
  Object.assign(task, { status: 'abandoned', generation: 'complete', futureMetadata: { ignored: true } })
  await new AnalysisTaskStore(io, paths).save(task)
  const [restored] = await new AnalysisTaskStore(io, paths).list()
  expect(restored).toMatchObject({ id: task.id, status: 'abandoned', requestID: task.requestID })
})
it('deduplicates one PDF, isolates another, and retains results despite optional failures', async () => {
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => { input.onProgress?.('Generating'); await gate; return result(input.itemID) })
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, options()), changed = vi.fn()
  const unsubscribe = runtime.subscribe(changed)
  const first = runtime.start(1)
  await runtime.start(1)
  const other = runtime.start(2)
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  expect(runtime.get(1)?.busy).toBe(true)
  expect(runtime.get(2)?.source.itemID).toBe(2)
  finish(); await Promise.all([first, other])
  expect(runtime.records()).toHaveLength(2)
  expect(runtime.unsaved('r1')).toBe(false) // 历史偏好失败时独立任务检查点仍已持久保存。
  expect(runtime.get(1)?.busy).toBe(false)
  unsubscribe(); runtime.dispose()
})
it('keeps structured activity in the live view without writing it to the task checkpoint', async () => {
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  const persistent = options()
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => {
    input.onActivity?.({
      stage: 'reasoning', startedAt: Date.now() - 1_000, deadlineAt: Date.now() + 899_000,
      noTextDeadlineAt: Date.now() + 299_000, lastActivityAt: Date.now(),
    })
    await gate
    return result(input.itemID)
  })
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, persistent)
  const running = runtime.start(42)
  await vi.waitFor(() => expect(runtime.get(42)?.activity).toMatchObject({ stage: 'reasoning' }))
  finish(); await running
  expect(runtime.get(42)?.activity).toBeUndefined()
  expect((await persistent.store.list())[0]).not.toHaveProperty('activity')
  await runtime.dispose()
})
it('stops an unresponsive source read and never dispatches its late result', async () => {
  let finish!: (value: never) => void
  vi.mocked(collectSourceForItem).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const run = vi.fn<typeof runIndependentPaperAnalysis>()
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, options())
  const pending = runtime.start(1)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  runtime.stop(1); await pending
  expect(runtime.get(1)?.busy).toBe(false)
  finish(undefined as never); await Promise.resolve()
  expect(run).not.toHaveBeenCalled()
  runtime.dispose()
})
it('turns a stalled preparation timeout into manual continuation instead of spinning forever', async () => {
  vi.useFakeTimers()
  try {
    vi.mocked(collectSourceForItem).mockImplementationOnce(() => new Promise(() => {}))
    const run = vi.fn<typeof runIndependentPaperAnalysis>()
    const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, options())
    void runtime.start(1)
    await vi.advanceTimersByTimeAsync(120_001)
    expect(runtime.get(1)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect(runtime.get(1)?.message).toMatch(/超过等待时限|exceeded its time limit/)
    expect(run).not.toHaveBeenCalled()
    runtime.dispose()
  } finally { vi.useRealTimers() }
})

it.each(['ANALYSIS_NO_TEXT', 'ANALYSIS_TIMEOUT', 'REASONING_ONLY', 'EMPTY_OUTPUT'] as const)(
  'requires explicit continuation for terminal %s without scheduling another request',
  async code => {
    vi.useFakeTimers()
    const persistent = options()
    const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue(Object.assign(new Error('Synthetic terminal response'), { code }))
    const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, { ...persistent, retryDelay: 60_000 })
    try {
      await runtime.start(42)
      expect(run).toHaveBeenCalledOnce()
      expect(runtime.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
      expect((await persistent.store.list())[0]).toMatchObject({ status: 'needs_action', issue: { code }, retries: 0 })
      await vi.advanceTimersByTimeAsync(60_001)
      expect(run).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      await runtime.dispose()
      vi.useRealTimers()
    }
  },
)

it('rotates the paid request identity once when a terminal task is manually continued', async () => {
  const persistent = options(), old = newAnalysisTask(42)
  Object.assign(old, {
    status: 'needs_action', generation: 'terminal', operationID: `${old.id}:old-operation`, retries: 2,
    issue: { code: 'ANALYSIS_NO_TEXT', stage: 'stream' },
  })
  await persistent.store.save(old)
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime({}, run, persistent)
  try {
    await runtime.start(42)
    expect(run).toHaveBeenCalledOnce()
    const next = run.mock.calls[0][0].task!
    expect(next.requestID).not.toBe(old.requestID)
    expect(next.previousRequestID).toBe(old.requestID)
    expect(next.operationID).toMatch(new RegExp(`^${old.id}:resume:`))
    expect(next.retries).toBe(0)
    expect(next.issue).toBeUndefined()
  } finally {
    await runtime.dispose()
  }
})

it('stops automatic recovery after two retries and hands control back to the user', async () => {
  vi.useFakeTimers()
  const persistent = options()
  const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue({ name: 'TypeError' })
  const runtime = new AnalysisRuntime({}, run, { ...persistent, retryDelay: 10 })
  try {
    await runtime.start(42)
    expect(run).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(11)
    expect(run).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(11)
    expect(run).toHaveBeenCalledTimes(3)
    expect(runtime.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect((await persistent.store.list())[0]).toMatchObject({ status: 'needs_action', retries: 2 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await runtime.dispose()
    vi.useRealTimers()
  }
})

it('does not auto-resume terminal or exhausted tasks after a cold load', async () => {
  vi.useFakeTimers()
  const persistent = options()
  const terminal = newAnalysisTask(1)
  Object.assign(terminal, {
    status: 'waiting',
    issue: { code: 'ANALYSIS_NO_TEXT', stage: 'stream' },
    retries: 0,
    retryAt: Date.now() + 1_000,
  })
  const exhausted = newAnalysisTask(2)
  Object.assign(exhausted, {
    status: 'waiting',
    issue: { code: 'NETWORK_ERROR', stage: 'dispatch' },
    retries: 2,
    retryAt: Date.now() + 1_000,
  })
  await persistent.store.save(terminal)
  await persistent.store.save(exhausted)
  const run = vi.fn<typeof runIndependentPaperAnalysis>()
  const runtime = new AnalysisRuntime({}, run, { ...persistent, retryDelay: 10 })
  try {
    await runtime.restore()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).not.toHaveBeenCalled()
    expect(runtime.get(1)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect(runtime.get(2)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
  } finally {
    await runtime.dispose()
    vi.useRealTimers()
  }
})

it('retains a failed final history update and exposes provider failure without throwing into reader UI', async () => {
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, async input => ({ ...result(input.itemID), historySaved: true, historyError: 'Final update failed' }), options())
  await runtime.start(1)
  expect(runtime.get(1)?.error).toBe(true)
  expect(runtime.records()[0].notes).toBe('Complete notes')
  const failing = new AnalysisRuntime({ Prefs: { get: () => true } }, async () => { throw new Error('Provider failed') }, options())
  await failing.start(1)
  expect(failing.get(1)).toMatchObject({ busy: false, error: true, resumable: true })
  expect(failing.get(1)?.message).toContain('ANALYSIS_FAILED')
  runtime.dispose(); failing.dispose()
})

it('classifies network errors from another Gecko realm as resumable', async () => {
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, async () => { throw { name: 'TypeError', message: 'Synthetic other-realm fetch failure' } }, options())
  await runtime.start(1)
  expect(runtime.get(1)).toMatchObject({ busy: false, error: false, retrying: true, resumable: true })
  await runtime.dispose()
})

it('preserves shutdown intent while waiting for checkpoints to load', async () => {
  let finish!: (tasks: AnalysisTask[]) => void
  const saved: AnalysisTask[] = []
  const run = vi.fn<typeof runIndependentPaperAnalysis>()
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, {
    ...options(), store: { list: () => new Promise(resolve => { finish = resolve }), save: async task => { saved.push(structuredClone(task)); return true } },
  })
  const pending = runtime.start(1), disposing = runtime.dispose()
  finish([])
  await Promise.all([pending, disposing])
  expect(saved.at(-1)).toMatchObject({ status: 'waiting', pauseReason: 'shutdown' })
  expect(run).not.toHaveBeenCalled()
})

it('persists retry timing so a cold runtime does not dispatch before backoff expires', async () => {
  vi.useFakeTimers()
  const persistent = options(), failing = vi.fn<typeof runIndependentPaperAnalysis>(async () => { throw { name: 'TypeError' } })
  const first = new AnalysisRuntime({ Prefs: { get: () => true } }, failing, { ...persistent, retryDelay: 60_000 })
  let next: AnalysisRuntime | undefined
  try {
    await first.start(1)
    const saved = await persistent.store.list()
    expect(saved[0]).toMatchObject({ status: 'waiting', retries: 1, retryAt: Date.now() + 60_000 })
    await first.dispose()
    const resumed = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
    next = new AnalysisRuntime({ Prefs: { get: () => true } }, resumed, persistent)
    await next.restore()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(resumed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(resumed).toHaveBeenCalledOnce()
  } finally { await first.dispose(); await next?.dispose(); vi.useRealTimers() }
})
