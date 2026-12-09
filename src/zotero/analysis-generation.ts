/** 文献解析 AI 重试只覆盖生成阶段；余额、权限和无正文终止立即交还用户。 */
import { AnalysisNoTextError, AnalysisTimeoutError, analysisStage, type StageProgressKind } from './analysis-stage'
import { executionResult, type RequestProgress } from '@/chat/request-feedback'
import { uiText } from './ui-preferences'

const STOP_STATUSES = [400, 401, 402, 403, 404, 422]
const MAX_ATTEMPTS = 3
export const ANALYSIS_IDLE_TIMEOUT_MS = 180_000
export const ANALYSIS_NO_TEXT_TIMEOUT_MS = 300_000
export const ANALYSIS_OPERATION_TIMEOUT_MS = 900_000
const TERMINAL_CODES = new Set(['ANALYSIS_NO_TEXT', 'ANALYSIS_TIMEOUT', 'REASONING_ONLY', 'EMPTY_OUTPUT'])

export function isAnalysisTerminalCode(code: string | undefined) {
  return TERMINAL_CODES.has(code ?? '')
}

/** 明确限流和瞬时失败可有界重试；无正文、超时及结构空输出不自动重发。 */
export async function generateAnalysis(options: {
  signal: AbortSignal
  send: (signal: AbortSignal, progress: (kind?: StageProgressKind, state?: RequestProgress) => void) => Promise<string>
  retryTransient?: boolean
  onProgress?: (message: string) => void
  onActivity?: (activity: RequestProgress | undefined) => void
  onRetry?: (retrying: boolean) => void
  onThrottleRetry?: () => Promise<void>
}) {
  const startedAt = Date.now()
  const deadlineAt = startedAt + ANALYSIS_OPERATION_TIMEOUT_MS
  const noTextDeadlineAt = startedAt + ANALYSIS_NO_TEXT_TIMEOUT_MS
  const remaining = (deadline: number) => Math.max(1, deadline - Date.now())
  const noTextBudget = () => !receivedOutput && Date.now() >= noTextDeadlineAt
  let receivedOutput = false
  let receivedCharacters = 0
  let firstTextAt: number | undefined
  try {
    for (let attempt = 0; ; attempt++) {
      options.signal.throwIfAborted()
      if (noTextBudget()) throw new AnalysisNoTextError(uiText('AI 生成', 'AI generation'), ANALYSIS_NO_TEXT_TIMEOUT_MS)
      if (Date.now() >= deadlineAt) throw new AnalysisTimeoutError(uiText('AI 生成', 'AI generation'))
      const reportActivity = (state?: RequestProgress, attemptNumber = attempt + 1) => {
        receivedCharacters = Math.max(receivedCharacters, state?.receivedCharacters ?? 0)
        try {
          options.onActivity?.({
            ...state,
            stage: state?.stage ?? 'sent',
            receivedCharacters,
            startedAt,
            deadlineAt,
            ...(!receivedOutput ? { noTextDeadlineAt } : {}),
            ...(firstTextAt !== undefined ? { firstTextAt } : {}),
            lastActivityAt: state?.lastActivityAt ?? Date.now(),
            attempt: attemptNumber,
            maxAttempts: MAX_ATTEMPTS,
          })
        } catch { /* 可选展示不能中断模型请求。 */ }
      }
      reportActivity({ stage: 'sent' })
      try {
        return await analysisStage(options.signal, uiText('AI 生成', 'AI generation'), ANALYSIS_IDLE_TIMEOUT_MS,
          (signal, progress) => options.send(signal, (kind = 'activity', state) => {
            if (kind === 'output') {
              receivedOutput = true
              firstTextAt ??= Date.now()
            }
            progress(kind)
            reportActivity(state)
          }),
          remaining(deadlineAt),
          receivedOutput ? undefined : remaining(noTextDeadlineAt))
      } catch (error) {
        if (options.signal.aborted || ['partial', 'failed', 'cancelled'].includes(executionResult(error).state)) throw error
        const issue = (error ?? {}) as { status?: number; code?: string; name?: string; retryAfter?: string }
        if (STOP_STATUSES.includes(issue.status ?? 0) || isAnalysisTerminalCode(issue.code)) throw error
        const transient = issue.status === 429 || (options.retryTransient !== false && (
          (issue.status !== undefined && issue.status >= 500) || issue.name === 'TypeError'
          || ['STREAM_EARLY_EOF', 'STREAM_INCOMPLETE', 'STREAM_FAILED', 'NETWORK_ERROR'].includes(issue.code ?? '')
        ))
        if (attempt >= MAX_ATTEMPTS - 1 || !transient) throw error
        const seconds = issue.retryAfter == null ? NaN : Number(issue.retryAfter)
        const retryAt = Number.isFinite(seconds) ? Date.now() + Math.max(0, seconds) * 1000 : Date.parse(issue.retryAfter ?? '')
        const delay = issue.status === 429 ? Math.max(1000, Number.isFinite(retryAt) ? retryAt - Date.now() : 60_000) : Math.min(300_000, 2_000 * 2 ** attempt)
        const budgetDeadline = receivedOutput ? deadlineAt : Math.min(deadlineAt, noTextDeadlineAt)
        if (delay > 300_000 || Date.now() + delay >= budgetDeadline) throw error
        if (issue.status === 429) await options.onThrottleRetry?.()
        options.onRetry?.(true)
        reportActivity({ stage: 'sent' }, attempt + 2)
        options.onProgress?.(uiText(`AI 暂未完成，${Math.ceil(delay / 1000)} 秒后自动重试（${attempt + 1}/${MAX_ATTEMPTS - 1}）…`, `AI incomplete. Automatic retry in ${Math.ceil(delay / 1000)}s (${attempt + 1}/${MAX_ATTEMPTS - 1})…`))
        try {
          await analysisStage(options.signal, uiText('重试等待', 'Retry wait'), delay + 1000,
            signal => new Promise<void>((resolve, reject) => {
              const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }
              const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, delay)
              signal.addEventListener('abort', abort, { once: true })
            }),
            remaining(budgetDeadline),
            receivedOutput ? undefined : remaining(noTextDeadlineAt))
        } catch (waitError) {
          if (noTextBudget()) throw new AnalysisNoTextError(uiText('AI 生成', 'AI generation'), ANALYSIS_NO_TEXT_TIMEOUT_MS)
          throw waitError
        }
        options.onProgress?.(uiText(`正在自动重试 AI 生成（${attempt + 1}/${MAX_ATTEMPTS - 1}）…`, `Automatically retrying AI generation (${attempt + 1}/${MAX_ATTEMPTS - 1})…`))
      }
    }
  } finally {
    options.onRetry?.(false)
    try { options.onActivity?.(undefined) } catch { /* 可选展示不能中断收尾。 */ }
  }
}
