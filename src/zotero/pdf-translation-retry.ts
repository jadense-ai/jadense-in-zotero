/** PDF 请求重试：鉴权、余额和内容错误立即停止；限流与瞬时失败各路线共用有界退避。 */
import { executionResult } from "@/chat/request-feedback"

export type PDFRetryState = { attempt: number; until: number; recovering: boolean }

const STOP_STATUSES = [400, 401, 402, 403, 404, 422]

/** 明确拒绝不自动产生新的付费轮次；429 遵守 Retry-After，瞬时失败最多退避三次。 */
export function pdfRecoveryDelay(error: unknown, attempt = 0): number | undefined {
  const issue = (error ?? {}) as { status?: number; code?: string; name?: string; retryAfter?: string | null }
  if (STOP_STATUSES.includes(issue.status ?? 0)) return
  const transient = issue.status === 429 || (issue.status !== undefined && issue.status >= 500)
    || issue.name === "TypeError" || issue.name === "AbortError"
    || ["TRANSLATION_TIMEOUT", "STREAM_EARLY_EOF", "STREAM_INCOMPLETE", "STREAM_FAILED", "PDF_ENGINE_FAILED", "PDF_LOCAL_SAVE_FAILED", "PDF_RENDER_FAILED", "NETWORK_ERROR"].includes(issue.code ?? "")
  if (!transient || attempt >= 3) return
  const seconds = issue.retryAfter == null ? NaN : Number(issue.retryAfter)
  const at = Number.isFinite(seconds) ? Date.now() + Math.max(0, seconds) * 1000 : Date.parse(issue.retryAfter ?? "")
  return Math.max(1000, issue.status === 429 && Number.isFinite(at) ? at - Date.now() : Math.min(300_000, 15_000 * 2 ** Math.min(attempt, 5)))
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new DOMException("Aborted", "AbortError")) }
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve() }, ms)
    signal.addEventListener("abort", abort, { once: true })
    if (signal.aborted) abort()
  })
}

/** 每批最多三次退避。失败后已完成段落仍留在本地缓存，用户可手动继续。 */
export async function retryPDFTranslation<T>(options: {
  signal: AbortSignal
  run: () => Promise<T>
  progress: (state?: PDFRetryState) => void
}) {
  try {
    for (let attempt = 0; ; attempt++) {
      if (options.signal.aborted) throw new DOMException("Aborted", "AbortError")
      try { return await options.run() }
      catch (error) {
        if (options.signal.aborted || ["partial", "failed", "cancelled"].includes(executionResult(error).state)) throw error
        const delay = pdfRecoveryDelay(error, attempt)
        if (delay === undefined) throw error
        options.progress({ attempt: attempt + 1, until: Date.now() + delay, recovering: false })
        await wait(delay, options.signal)
      }
    }
  } finally { options.progress() }
}
