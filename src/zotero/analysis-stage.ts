/** 解析阶段的有界等待：底层忽略取消也能退出；迟到响应不能进入后续阶段。 */
import { uiText } from './ui-preferences'

export type StageProgressKind = 'activity' | 'output'

export class AnalysisTimeoutError extends Error {
  readonly code = 'ANALYSIS_TIMEOUT'
  constructor(stage: string) { super(uiText(`${stage}超时，请重试；已有结果会保留。`, `${stage} timed out. Retry; existing results are retained.`)) }
}

export class AnalysisNoTextError extends Error {
  readonly code = 'ANALYSIS_NO_TEXT'
  constructor(stage: string, waitMs: number) {
    const seconds = Math.max(1, Math.round(waitMs / 1000))
    super(uiText(
      `${stage}持续 ${seconds} 秒未返回正文，已停止等待；已有结果会保留。`,
      `${stage} did not return text for ${seconds} seconds. Waiting stopped; existing results are retained.`,
    ))
  }
}

/** 活动只续租空闲窗口；正文输出额外满足首次正文时限，总时限始终不可延长。 */
export async function analysisStage<T>(parent: AbortSignal, stage: string, idleMs: number,
  work: (signal: AbortSignal, progress: (kind?: StageProgressKind) => void) => Promise<T>,
  maxMs = idleMs * 4, outputMs?: number): Promise<T> {
  parent.throwIfAborted()
  const controller = new AbortController()
  let idleDeadline = Date.now() + idleMs
  let output: ReturnType<typeof setTimeout> | undefined
  let settled = false
  let rejectWait!: (error: unknown) => void
  const failure = new Promise<never>((_resolve, reject) => { rejectWait = reject })
  const fail = (error: unknown) => { if (!settled) { rejectWait(error); controller.abort(error) } }
  const abort = () => fail(new DOMException('Aborted', 'AbortError'))
  // 只在计时器到期时复核空闲时间，避免每个流事件反复创建宿主定时器。
  const checkIdle = () => {
    if (settled || controller.signal.aborted) return
    const remaining = idleDeadline - Date.now()
    if (remaining > 0) idle = setTimeout(checkIdle, remaining)
    else fail(new AnalysisTimeoutError(stage))
  }
  let idle = setTimeout(checkIdle, idleMs)
  const progress = (kind: StageProgressKind = 'activity') => {
    if (settled || controller.signal.aborted) return
    idleDeadline = Date.now() + idleMs
    if (kind === 'output' && output !== undefined) { clearTimeout(output); output = undefined }
  }
  parent.addEventListener('abort', abort, { once: true })
  const total = setTimeout(() => fail(new AnalysisTimeoutError(stage)), maxMs)
  if (outputMs && outputMs > 0) output = setTimeout(() => fail(new AnalysisNoTextError(stage, outputMs)), outputMs)
  try { return await Promise.race([failure, work(controller.signal, progress)]) }
  finally {
    settled = true
    clearTimeout(idle)
    clearTimeout(output)
    clearTimeout(total)
    parent.removeEventListener('abort', abort)
  }
}
