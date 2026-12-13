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
  return {
    store: {
      list: async () => [...tasks.values()],
      save: async (task: AnalysisTask) => { tasks.set(task.id, structuredClone(task)); return true },
    },
    context: async () => ({ account: 'synthetic-account', configuration: 'synthetic-model', route: 'jadense' as const }),
  }
}

vi.mock('./research-context', () => ({
  collectSourceForItem: vi.fn(async (_host, itemID) => ({ kind: 'file', itemID, libraryID: 1, itemKey: `PDF${itemID}`, title: 'Paper' })),
}))
const { startReferences } = vi.hoisted(() => ({
  startReferences: vi.fn<() => Promise<{ id: string }>>().mockRejectedValue(new Error('Optional OCR unavailable')),
}))
vi.mock('./document-jobs', () => ({ documentJobs: () => ({ start: startReferences, pause: vi.fn() }) }))
const result = (id: number) => ({
  record: { id: `r${id}`, createdAt: new Date().toISOString(), source: { itemID: id, libraryID: 1, itemKey: `PDF${id}`, title: 'Paper', authors: [] }, summary: 'Retained summary', notes: 'Complete notes' },
  historySaved: false,
  coverage: '',
  annotations: { created: 0, skipped: 0, failed: 0, unprocessed: 0 },
})

it('rotates only unfinished chunks and summary identities while keeping completed chunks intact', () => {
  const task = newAnalysisTask(42)
  const originalTaskID = task.requestID
  task.generation = 'terminal'
  task.repair = { attempt: 1, retained: '  ' }
  task.inputPlan = {
    version: 3, inputTokens: 8_000, outputTokens: 2_000, prompts: [], results: [], level: 0,
    chunks: [
      { index: 0, ranges: [{ from: 0, to: 0 }], pageStart: 1, pageEnd: 1, requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete', summary: 'Completed summary', sections: [], annotations: [] },
      { index: 1, ranges: [{ from: 1, to: 1 }], pageStart: 2, pageEnd: 2, requestID: originalTaskID, operationID: 'unfinished-operation', generation: 'terminal', issue: { code: 'invalid_value', status: 400 }, degradedWarning: 'old warning', repair: { attempt: 1, retained: '' } },
    ],
    summaryRequest: { requestID: originalTaskID, operationID: 'summary-operation', generation: 'terminal' },
  }

  rotateUnfinishedAnalysisTask(task)
  expect(task.requestID).not.toBe(originalTaskID)
  expect(task.previousRequestID).toBe(originalTaskID)
  expect(task.repair).toBeUndefined()
  expect(task.inputPlan.chunks![0]).toMatchObject({ requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete', summary: 'Completed summary' })
  expect(task.inputPlan.chunks![1]).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('issue')
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('degradedWarning')
  expect(task.inputPlan.chunks![1]).not.toHaveProperty('repair')
  expect(task.inputPlan.summaryRequest).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })

  const single = newAnalysisTask(43)
  single.generation = 'terminal'
  single.inputPlan = {
    version: 3, inputTokens: 8_000, outputTokens: 2_000, prompts: [], results: [], level: 0,
    chunks: [{ index: 0, ranges: [{ from: 0, to: 0 }], pageStart: 1, pageEnd: 1, requestID: 'completed-request', operationID: 'completed-operation', generation: 'complete', summary: 'Completed summary', sections: [], annotations: [] }],
    summaryRequest: { requestID: single.requestID, operationID: 'summary-operation', generation: 'terminal' },
  }
  rotateUnfinishedAnalysisTask(single)
  expect(single.inputPlan.chunks![0]).toMatchObject({ requestID: 'completed-request', generation: 'complete' })
  expect(single.inputPlan.summaryRequest).toMatchObject({ generation: 'new', operationID: expect.stringContaining(':resume:') })

  const retainedNonJson = newAnalysisTask(44)
  retainedNonJson.generation = 'terminal'
  retainedNonJson.repair = { attempt: 1, retained: '## 总体概述\n已保留的可读分节内容。' }
  rotateUnfinishedAnalysisTask(retainedNonJson)
  expect(retainedNonJson.repair?.retained).toContain('已保留的可读分节内容')
})

it('respects reference extraction preferences on start/restart and preserves existing reference links on resume', async () => {
  const confirm = vi.fn(() => false)
  let enabled: boolean | undefined = undefined
  const host = { Prefs: { get: (key: string) => key === ANALYSIS_REFERENCES_PREF ? enabled : undefined }, getMainWindow: () => ({ confirm, fetch }) } as never
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const runtime = new AnalysisRuntime(host, run, options())
  startReferences.mockClear()
  await runtime.start(1)
  expect(confirm).not.toHaveBeenCalled()
  expect(startReferences).not.toHaveBeenCalled()
  expect(runtime.get(1)?.references).toBeUndefined()

  const referenceID = crypto.randomUUID()
  enabled = true
  startReferences.mockResolvedValueOnce({ id: referenceID })
  await runtime.restart(1)
  expect(startReferences).toHaveBeenCalledWith('references', 1, false, { signal: expect.any(AbortSignal) })
  expect(runtime.get(1)?.referenceTaskID).toBe(referenceID)

  enabled = false
  await runtime.restart(1)
  expect(startReferences).toHaveBeenCalledTimes(1)
  expect(runtime.get(1)?.references).toBeUndefined()
  await runtime.dispose()

  const persistent = options(), saved = newAnalysisTask(42)
  saved.referenceTaskID = crypto.randomUUID()
  saved.status = 'paused'
  await persistent.store.save(saved)
  const resumeRun = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const resuming = new AnalysisRuntime({}, resumeRun, persistent)
  startReferences.mockClear()
  await resuming.start(42)
  expect(startReferences).not.toHaveBeenCalled()
  expect(resumeRun.mock.calls[0][0].referenceTaskID).toBe(saved.referenceTaskID)
  expect(resuming.get(42)?.referenceTaskID).toBe(saved.referenceTaskID)
  await resuming.dispose()
})

it('pauses recovery on config change, requires explicit stop/abandon for restarts, and keeps abandoned checkpoints across reload', async () => {
  const cfgStore = options(), cfgTask = newAnalysisTask(42)
  Object.assign(cfgTask, { status: 'waiting', configuration: 'old-model', account: 'old-account', route: 'byok', generation: 'pending' })
  await cfgStore.store.save(cfgTask)
  const cfgRun = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const cfgRuntime = new AnalysisRuntime({}, cfgRun, { ...cfgStore, context: async () => ({ account: 'new-account', configuration: 'new-model', route: 'byok' }) })
  await cfgRuntime.start(42, true)
  expect(cfgRun).not.toHaveBeenCalled()
  expect((await cfgStore.store.list())[0]).toMatchObject({ status: 'paused', pauseReason: 'configuration' })
  await cfgRuntime.dispose()

  const persistent = options(), old = newAnalysisTask(42)
  Object.assign(old, { status: 'needs_action', generation: 'pending', operationID: old.id, issue: { code: 'TEMPORARY_EXECUTION_UNCERTAIN', status: 409 }, record: result(42).record })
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
  expect(run.mock.calls[1][0].task!.id).not.toBe(old.id)
  expect(runtime.records().map(record => record.id)).toEqual(expect.arrayContaining(['r42', 'new-result']))
  await runtime.dispose()

  const coldRun = vi.fn<typeof runIndependentPaperAnalysis>()
  const cold = new AnalysisRuntime({ Prefs: { get: () => true } }, coldRun, persistent)
  await cold.restore()
  expect(cold.get(42)?.resumable).toBe(false)
  expect(coldRun).not.toHaveBeenCalled()
  await cold.dispose()

  const blocked = newAnalysisTask(42), blockedRun = vi.fn<typeof runIndependentPaperAnalysis>()
  blocked.status = 'needs_action'
  const blockedRuntime = new AnalysisRuntime({}, blockedRun, { ...options(), store: { list: async () => [blocked], save: async () => false } })
  await blockedRuntime.restart(42)
  expect(blockedRun).not.toHaveBeenCalled()
  expect(blockedRuntime.get(42)).toMatchObject({ error: true, retrying: false })
  await blockedRuntime.dispose()

  let finish!: () => void
  const runningRun = vi.fn<typeof runIndependentPaperAnalysis>(async input => { await new Promise<void>(resolve => { finish = resolve }); return result(input.itemID) })
  const runningRuntime = new AnalysisRuntime({}, runningRun, options())
  const active = runningRuntime.start(42)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await runningRuntime.restart(42)
  expect(runningRun).toHaveBeenCalledOnce()
  finish(); await active; await runningRuntime.dispose()

  const files = new Map<string, string>()
  const io = { makeDirectory: async () => {}, writeUTF8: async (path: string, text: string) => { files.set(path, text) }, readUTF8: async (path: string) => files.get(path)!, getChildren: async () => [...files.keys()] }
  const paths = { profileDir: 'fixture', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1)! }
  const abandoned = newAnalysisTask(42)
  Object.assign(abandoned, { status: 'abandoned', generation: 'complete', futureMetadata: { ignored: true } })
  await new AnalysisTaskStore(io, paths).save(abandoned)
  expect((await new AnalysisTaskStore(io, paths).list())[0]).toMatchObject({ id: abandoned.id, status: 'abandoned', requestID: abandoned.requestID })
})

it('coalesces progress by attachment, keeps the latest state and clears pending updates on stop and completion', async () => {
  vi.useFakeTimers()
  try {
    const active = new Map<number, Parameters<typeof runIndependentPaperAnalysis>[0]>()
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    const runtime = new AnalysisRuntime({}, async input => {
      active.set(input.itemID, input)
      await gate
      return result(input.itemID)
    }, options())
    const changed = vi.fn()
    runtime.subscribe(changed)
    const work = Promise.all([runtime.start(1), runtime.start(2)])
    await vi.advanceTimersByTimeAsync(0)
    changed.mockClear()
    for (let index = 1; index <= 1000; index++) {
      for (const stream of active.values()) {
        stream.onActivity?.({ stage: 'receiving', receivedCharacters: index })
        stream.onProgress?.(String(index))
      }
    }
    expect(runtime.get(1)?.activity?.receivedCharacters).toBe(1000)
    expect(runtime.get(2)?.message).toBe('1000')
    expect(changed.mock.calls.length).toBeLessThan(10)
    runtime.stop(1)
    changed.mockClear()
    await vi.advanceTimersByTimeAsync(250)
    expect(changed.mock.calls).toEqual([[2]])
    active.get(2)!.onProgress?.('1001')
    finish()
    await work
    expect(runtime.get(1)).toMatchObject({ busy: false, resumable: true })
    expect(runtime.get(2)).toMatchObject({ busy: false, resumable: false })
    changed.mockClear()
    await vi.advanceTimersByTimeAsync(500)
    expect(changed).not.toHaveBeenCalled()
    await runtime.dispose()
  } finally { vi.useRealTimers() }
})

it('deduplicates per PDF, keeps live activity out of checkpoints, and contains stopped or timed-out source reads', async () => {
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  const persistent = options()
  const run = vi.fn<typeof runIndependentPaperAnalysis>(async input => {
    input.onProgress?.('Generating')
    input.onActivity?.({ stage: 'reasoning', startedAt: Date.now() - 1_000, deadlineAt: Date.now() + 899_000, noTextDeadlineAt: Date.now() + 299_000, lastActivityAt: Date.now() })
    await gate
    return result(input.itemID)
  })
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, persistent), changed = vi.fn()
  const unsubscribe = runtime.subscribe(changed)
  const first = runtime.start(1)
  await runtime.start(1)
  const other = runtime.start(2)
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  expect(runtime.get(1)).toMatchObject({ busy: true, activity: expect.objectContaining({ stage: 'reasoning' }) })
  expect(runtime.get(2)?.source.itemID).toBe(2)
  finish(); await Promise.all([first, other])
  expect(runtime.records()).toHaveLength(2)
  expect(runtime.unsaved('r1')).toBe(false)
  expect(runtime.get(1)?.activity).toBeUndefined()
  expect((await persistent.store.list())[0]).not.toHaveProperty('activity')
  unsubscribe(); await runtime.dispose()

  let lateRead!: (value: never) => void
  vi.mocked(collectSourceForItem).mockImplementationOnce(() => new Promise(resolve => { lateRead = resolve }))
  const neverRun = vi.fn<typeof runIndependentPaperAnalysis>()
  const stoppedRuntime = new AnalysisRuntime({ Prefs: { get: () => true } }, neverRun, options())
  const pending = stoppedRuntime.start(1)
  await vi.waitFor(() => expect(lateRead).toBeTypeOf('function'))
  stoppedRuntime.stop(1); await pending
  lateRead(undefined as never); await Promise.resolve()
  expect(neverRun).not.toHaveBeenCalled()
  await stoppedRuntime.dispose()

  vi.useFakeTimers()
  try {
    vi.mocked(collectSourceForItem).mockImplementationOnce(() => new Promise(() => {}))
    const timeoutRuntime = new AnalysisRuntime({ Prefs: { get: () => true } }, neverRun, options())
    void timeoutRuntime.start(1)
    await vi.advanceTimersByTimeAsync(120_001)
    expect(timeoutRuntime.get(1)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect(neverRun).not.toHaveBeenCalled()
    await timeoutRuntime.dispose()
  } finally { vi.useRealTimers() }
})

it('requires manual continuation for terminal codes, rotates identity on continue, and persists rejected request feedback', async () => {
  vi.useFakeTimers()
  try {
    for (const code of ['ANALYSIS_NO_TEXT', 'ANALYSIS_TIMEOUT', 'REASONING_ONLY', 'EMPTY_OUTPUT'] as const) {
      const persistent = options()
      const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue(Object.assign(new Error('Synthetic terminal response'), { code }))
      const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, { ...persistent, retryDelay: 60_000 })
      await runtime.start(42)
      expect(run).toHaveBeenCalledOnce()
      expect(runtime.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
      expect((await persistent.store.list())[0]).toMatchObject({ status: 'needs_action', issue: { code }, retries: 0 })
      await vi.advanceTimersByTimeAsync(60_001)
      expect(run).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
      await runtime.dispose()
    }
  } finally { vi.useRealTimers() }

  const rotStore = options(), old = newAnalysisTask(42)
  Object.assign(old, { status: 'needs_action', generation: 'terminal', operationID: `${old.id}:old-operation`, retries: 2, issue: { code: 'ANALYSIS_NO_TEXT', stage: 'stream' } })
  await rotStore.store.save(old)
  const rotRun = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
  const rotRuntime = new AnalysisRuntime({}, rotRun, rotStore)
  await rotRuntime.start(42)
  const next = rotRun.mock.calls[0][0].task!
  expect(next.requestID).not.toBe(old.requestID)
  expect(next.previousRequestID).toBe(old.requestID)
  expect(next.operationID).toMatch(new RegExp(`^${old.id}:resume:`))
  expect(next.retries).toBe(0)
  expect(next.issue).toBeUndefined()
  await rotRuntime.dispose()

  const previousLocale = getUiLocale()
  try {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      initializeUiLocale({ locale })
      const persistent = options()
      const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue(Object.assign(new Error('Synthetic upstream response'), { code: 'invalid_value', status: 400 }))
      const runtime = new AnalysisRuntime({}, run, persistent)
      await runtime.start(42)
      const live = runtime.get(42)
      expect(live).toMatchObject({ error: true, retrying: false })
      expect(live?.message).toContain('invalid_value')
      expect(live?.message).toContain('400')
      const restored = new AnalysisRuntime({}, run, persistent)
      await restored.restore()
      expect(restored.get(42)).toMatchObject({ error: true, retrying: false, message: live?.message })
      await runtime.dispose(); await restored.dispose()
    }
  } finally { initializeUiLocale({ locale: previousLocale }) }
})

it('caps automatic retries, clears timers on restart, honors persisted backoff, and skips terminal/exhausted tasks on restore', async () => {
  vi.useFakeTimers()
  try {
    const persistent = options()
    const run = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValue({ name: 'TypeError' })
    const runtime = new AnalysisRuntime({}, run, { ...persistent, retryDelay: 10 })
    await runtime.start(42)
    await vi.advanceTimersByTimeAsync(11)
    await vi.advanceTimersByTimeAsync(11)
    expect(run).toHaveBeenCalledTimes(3)
    expect(runtime.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect((await persistent.store.list())[0]).toMatchObject({ status: 'needs_action', retries: 2 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    await runtime.dispose()

    const waiting = vi.fn<typeof runIndependentPaperAnalysis>(async input => ({
      ...result(input.itemID), continuation: 'waiting' as const,
    }))
    const blocked = new AnalysisRuntime({}, waiting, { ...options(), retryDelay: 10 })
    await blocked.start(42)
    await vi.advanceTimersByTimeAsync(1000)
    expect(waiting).toHaveBeenCalledTimes(3)
    expect(blocked.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect(vi.getTimerCount()).toBe(0)
    await blocked.dispose()

    const finishing = vi.fn<typeof runIndependentPaperAnalysis>(async input => ({ ...result(input.itemID), historySaved: true }))
    const failedSave = new AnalysisRuntime({}, finishing, {
      ...options(), retryDelay: 10,
      store: { list: async () => [], save: async task => task.status !== 'complete' },
    })
    await failedSave.start(42)
    await vi.advanceTimersByTimeAsync(1000)
    expect(finishing).toHaveBeenCalledTimes(3)
    expect(failedSave.get(42)).toMatchObject({ busy: false, error: true, retrying: false, resumable: true })
    expect(vi.getTimerCount()).toBe(0)
    await failedSave.dispose()

    const restartStore = options()
    const restartRun = vi.fn<typeof runIndependentPaperAnalysis>().mockRejectedValueOnce({ name: 'TypeError' }).mockImplementation(async input => result(input.itemID))
    const restartRuntime = new AnalysisRuntime({}, restartRun, { ...restartStore, retryDelay: 60_000 })
    await restartRuntime.start(42)
    const oldTask = (await restartStore.store.list())[0]
    await restartRuntime.restart(42)
    await vi.advanceTimersByTimeAsync(60_001)
    expect(restartRun).toHaveBeenCalledTimes(2)
    expect((await restartStore.store.list()).find(t => t.id === oldTask.id)?.status).toBe('abandoned')
    await restartRuntime.dispose()

    const coldStore = options()
    const terminal = newAnalysisTask(1)
    Object.assign(terminal, { status: 'waiting', issue: { code: 'ANALYSIS_NO_TEXT', stage: 'stream' }, retries: 0, retryAt: Date.now() + 1_000 })
    const exhausted = newAnalysisTask(2)
    Object.assign(exhausted, { status: 'waiting', issue: { code: 'NETWORK_ERROR', stage: 'dispatch' }, retries: 2, retryAt: Date.now() + 1_000 })
    await coldStore.store.save(terminal); await coldStore.store.save(exhausted)
    const skipRun = vi.fn<typeof runIndependentPaperAnalysis>()
    const cold = new AnalysisRuntime({}, skipRun, { ...coldStore, retryDelay: 10 })
    await cold.restore()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(skipRun).not.toHaveBeenCalled()
    expect(cold.get(1)).toMatchObject({ error: true, retrying: false, resumable: true })
    expect(cold.get(2)).toMatchObject({ error: true, retrying: false, resumable: true })
    await cold.dispose()

    const backoffStore = options()
    const first = new AnalysisRuntime({ Prefs: { get: () => true } }, async () => { throw { name: 'TypeError' } }, { ...backoffStore, retryDelay: 60_000 })
    await first.start(1)
    expect((await backoffStore.store.list())[0]).toMatchObject({ status: 'waiting', retries: 1, retryAt: Date.now() + 60_000 })
    await first.dispose()
    const resumedRun = vi.fn<typeof runIndependentPaperAnalysis>(async input => result(input.itemID))
    const next = new AnalysisRuntime({ Prefs: { get: () => true } }, resumedRun, backoffStore)
    await next.restore()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(resumedRun).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(resumedRun).toHaveBeenCalledOnce()
    await next.dispose()
  } finally { vi.useRealTimers() }
})

it('isolates history/provider failures and classifies cross-realm network errors as resumable', async () => {
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, async input => ({ ...result(input.itemID), historySaved: true, historyError: 'Final update failed' }), options())
  await runtime.start(1)
  expect(runtime.get(1)?.error).toBe(true)
  expect(runtime.records()[0].notes).toBe('Complete notes')

  const failing = new AnalysisRuntime({ Prefs: { get: () => true } }, async () => { throw new Error('Provider failed') }, options())
  await failing.start(1)
  expect(failing.get(1)).toMatchObject({ busy: false, error: true, resumable: true })
  expect(failing.get(1)?.message).toContain('ANALYSIS_FAILED')

  const crossRealm = new AnalysisRuntime({ Prefs: { get: () => true } }, async () => { throw { name: 'TypeError', message: 'Synthetic other-realm fetch failure' } }, options())
  await crossRealm.start(1)
  expect(crossRealm.get(1)).toMatchObject({ busy: false, error: false, retrying: true, resumable: true })
  await runtime.dispose(); await failing.dispose(); await crossRealm.dispose()
})

it('preserves shutdown intent while waiting for checkpoints to load', async () => {
  let finish!: (tasks: AnalysisTask[]) => void
  const saved: AnalysisTask[] = []
  const run = vi.fn<typeof runIndependentPaperAnalysis>()
  const runtime = new AnalysisRuntime({ Prefs: { get: () => true } }, run, {
    ...options(),
    store: { list: () => new Promise(resolve => { finish = resolve }), save: async task => { saved.push(structuredClone(task)); return true } },
  })
  const pending = runtime.start(1), disposing = runtime.dispose()
  finish([])
  await Promise.all([pending, disposing])
  expect(saved.at(-1)).toMatchObject({ status: 'waiting', pauseReason: 'shutdown' })
  expect(run).not.toHaveBeenCalled()
})
