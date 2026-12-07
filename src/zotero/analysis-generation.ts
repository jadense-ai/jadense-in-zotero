/** 文献解析 AI 重试只覆盖生成阶段；余额和权限错误立即交还用户。 */
import { analysisStage } from "./analysis-stage"
import { executionResult } from "@/chat/request-feedback"
import { uiText } from "./ui-preferences"

const STOP_STATUSES = [400, 401, 402, 403, 404, 422]

/** 明确限流和瞬时失败可有界重试；402 停止当前轮次并保留已完成分块。 */
export async function generateAnalysis(options: {
  signal: AbortSignal
  send: (signal: AbortSignal, progress: () => void) => Promise<string>
  retryTransient?: boolean
  onProgress?: (message: string) => void
  onRetry?: (retrying: boolean) => void
  onThrottleRetry?: () => Promise<void>
}) {
  try {
    for (let attempt = 0; ; attempt++) {
      options.signal.throwIfAborted()
      try {
        return await analysisStage(options.signal, uiText("AI 生成", "AI generation"), 180_000,
          (signal, progress) => options.send(signal, progress), 900_000)
      } catch (error) {
        if (options.signal.aborted || ["partial", "failed", "cancelled"].includes(executionResult(error).state)) throw error
        const issue = (error ?? {}) as { status?: number; code?: string; name?: string; retryAfter?: string }
        if (STOP_STATUSES.includes(issue.status ?? 0)) throw error
        const transient = issue.status === 429 || (options.retryTransient !== false && (
          (issue.status !== undefined && issue.status >= 500) || issue.name === "TypeError" || issue.name === "AbortError"
          || ["ANALYSIS_TIMEOUT", "STREAM_EARLY_EOF", "STREAM_INCOMPLETE", "STREAM_FAILED", "NETWORK_ERROR"].includes(issue.code ?? "")
        ))
        if (attempt >= 2 || !transient) throw error
        const seconds = issue.retryAfter == null ? NaN : Number(issue.retryAfter)
        const retryAt = Number.isFinite(seconds) ? Date.now() + Math.max(0, seconds) * 1000 : Date.parse(issue.retryAfter ?? "")
        const delay = issue.status === 429 ? Math.max(1000, Number.isFinite(retryAt) ? retryAt - Date.now() : 60_000) : Math.min(300_000, 2_000 * 2 ** attempt)
        if (delay > 300_000) throw error
        if (issue.status === 429) await options.onThrottleRetry?.()
        options.onRetry?.(true)
        options.onProgress?.(uiText(`AI 暂未完成，${Math.ceil(delay / 1000)} 秒后自动重试（${attempt + 1}/2）…`, `AI incomplete. Automatic retry in ${Math.ceil(delay / 1000)}s (${attempt + 1}/2)…`))
        await analysisStage(options.signal, "Retry wait", delay + 1000, signal => new Promise<void>((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")) }
          const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve() }, delay)
          signal.addEventListener("abort", abort, { once: true })
        }))
        options.onProgress?.(uiText(`正在自动重试 AI 生成（${attempt + 1}/2）…`, `Automatically retrying AI generation (${attempt + 1}/2)…`))
      }
    }
  } finally { options.onRetry?.(false) }
}
