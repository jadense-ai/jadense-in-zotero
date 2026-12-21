/** 请求反馈的公共投影：仅保留阶段、计数、档位和关联标识，不携带正文、推理或响应体。 */
import { uiText } from '@/zotero/ui-preferences'

export type RequestStage = 'queued' | 'sent' | 'reasoning' | 'receiving' | 'recovering' | 'repairing' | 'validating' | 'saving' | 'completed' | 'failed'
export type ThinkingReceipt = {
  version?: number; requestedThinkingEffort?: string; preparedThinkingEffort?: string; effectiveThinkingEffort?: string
  thinkingSource?: string; adjustmentReason?: string; requestContractHash?: string; modelId?: string
}
export type RequestProgress = {
  stage: RequestStage
  receivedCharacters?: number
  thinking?: ThinkingReceipt
  operationId?: string
  startedAt?: number
  deadlineAt?: number
  noTextDeadlineAt?: number
  firstTextAt?: number
  lastActivityAt?: number
  attempt?: number
  maxAttempts?: number
}
export type RequestProgressListener = (progress: RequestProgress) => void
export type RequestIssue = {
  code?: string; stage?: string; status?: number; requestId?: string; executionId?: string; diagnosticId?: string
  localDiagnosticId?: string; causeCode?: string
}

/** 执行事实与错误原因分离，正文只留在结果路径，不进入诊断投影。 */
export type ExecutionState = 'completed' | 'partial' | 'failed' | 'cancelled' | 'unknown'
export class RequestExecutionError extends Error {
  constructor(message: string, readonly executionState: ExecutionState, readonly partialText: string, issue: RequestIssue = {}) {
    super(message); Object.assign(this, issue)
  }
}
export function executionResult(error: unknown) {
  const value = error as { executionState?: ExecutionState; partialText?: string } | undefined
  return { state: value?.executionState ?? 'unknown', text: typeof value?.partialText === 'string' ? value.partialText : '' }
}
export function canRepairExecution(error: unknown) {
  const { state } = executionResult(error), issue = requestIssue(error)
  return (state === 'partial' || state === 'failed' || issue.code === 'OUTPUT_FAILED' && issue.stage === 'recovery')
    && !(issue.status !== undefined && issue.status >= 400)
}

/** 每个操作独立累计；GET 重放累计正文不加倍，新排队不能抹掉其他批次进度。 */
export class RequestProgressTracker {
  private rows = new Map<string, RequestProgress & { stageStartedAt: number }>()
  update(id: string, progress: RequestProgress) {
    const now = Date.now(), previous = this.rows.get(id)
    const receivedCharacters = Math.max(previous?.receivedCharacters ?? 0, progress.receivedCharacters ?? 0)
    const firstTextAt = progress.firstTextAt ?? previous?.firstTextAt ?? (receivedCharacters ? now : undefined)
    this.rows.set(id, { ...previous, ...progress, operationId: id, receivedCharacters, firstTextAt,
      lastActivityAt: progress.lastActivityAt ?? now, stageStartedAt: previous?.stage === progress.stage ? previous.stageStartedAt : now })
    return this.snapshot()
  }
  snapshot() {
    const rows = [...this.rows.values()], active = rows.filter(row => !['completed', 'failed'].includes(row.stage))
    const priority: RequestStage[] = ['receiving', 'recovering', 'repairing', 'reasoning', 'sent', 'saving', 'validating', 'queued']
    const chosen = [...active].sort((a, b) => priority.indexOf(a.stage) - priority.indexOf(b.stage))[0] ?? rows.at(-1)!
    return { ...chosen, receivedCharacters: rows.reduce((n, row) => n + (row.receivedCharacters ?? 0), 0),
      firstTextAt: rows.reduce<number | undefined>((n, row) => row.firstTextAt === undefined ? n : Math.min(n ?? Infinity, row.firstTextAt), undefined),
      lastActivityAt: Math.max(0, ...rows.map(row => row.lastActivityAt ?? 0)) }
  }
}

export type RequestActivityPresentation = { text: string; timing?: string }

function activityDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return minutes
    ? uiText('request-feedback.m-s', { minutes, value: String(remainder).padStart(2, '0') })
    : uiText('request-feedback.s', { remainder })
}

/** 文案与视觉计时分离；计时片段可放在 aria-hidden 节点中，避免读屏每秒播报。 */
export function requestActivityPresentation(progress: RequestProgress, now = Date.now()): RequestActivityPresentation {
  const silentMs = progress.lastActivityAt === undefined ? 0 : now - progress.lastActivityAt
  const text = silentMs >= 30_000
    ? uiText('request-feedback.no-new-events')
    : progress.stage === 'reasoning'
      ? progress.receivedCharacters ? uiText('request-feedback.receiving-reasoning') : uiText('request-feedback.receiving-reasoning-waiting-for-text')
      : progress.stage === 'receiving' ? uiText('request-feedback.receiving-text')
      : progress.stage === 'recovering' ? uiText('request-feedback.checking-the-original-request') : ''
  const limitAt = progress.firstTextAt === undefined ? progress.noTextDeadlineAt ?? progress.deadlineAt : progress.deadlineAt
  const timingParts = [
    progress.startedAt !== undefined && limitAt !== undefined
      ? uiText('request-feedback.waiting-limit', { value: activityDuration(now - progress.startedAt), value2: activityDuration(limitAt - progress.startedAt) })
      : '',
    (progress.receivedCharacters ?? 0) > 0
      ? uiText('request-feedback.characters-received', { value: (progress.receivedCharacters ?? 0).toLocaleString() })
      : '',
    progress.lastActivityAt !== undefined
      ? uiText('request-feedback.last-event-ago', { value: activityDuration(silentMs) })
      : '',
  ].filter(Boolean)
  const timing = timingParts.length ? timingParts.join(' · ') : undefined
  return { text, ...(timing ? { timing } : {}) }
}

export function requestActivityText(progress: RequestProgress, now = Date.now()) {
  const { text, timing } = requestActivityPresentation(progress, now)
  const silentMs = progress.lastActivityAt === undefined ? 0 : now - progress.lastActivityAt
  const staleAge = silentMs >= 30_000 ? `${Math.floor(silentMs / 1000)}s` : ''
  return [text && staleAge ? `${text} · ${staleAge}` : text, progress.startedAt === undefined ? '' : timing]
    .filter(Boolean).join(' · ')
}
const identifier = (value: unknown): string | undefined => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/u.test(value)
  && !/^(?:Bearer|sk-|eyJ)/iu.test(value) ? value : undefined
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}

/** HTTP、SSE、恢复结果及 BYOK 使用同一个安全错误字段集合。 */
export function requestIssue(value: unknown, defaults: RequestIssue = {}): RequestIssue {
  const row = object(value), result: RequestIssue = { ...defaults }
  for (const key of ['code', 'stage', 'requestId', 'executionId', 'diagnosticId', 'localDiagnosticId', 'causeCode'] as const) {
    const found = identifier(row[key]); if (found) result[key] = found
  }
  const status = row.status ?? row.statusCode
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) result.status = status
  result.causeCode ??= identifier(object(row.cause).code)
  return result
}

export function requestError(message: string, value: unknown, defaults: RequestIssue = {}) {
  return Object.assign(new Error(message), requestIssue(value, defaults))
}

export function thinkingReceipt(value: unknown): ThinkingReceipt | undefined {
  const row = object(value)
  if (row.version !== 1) return undefined
  const receipt: ThinkingReceipt = { version: 1 }
  for (const key of ['requestedThinkingEffort', 'preparedThinkingEffort', 'effectiveThinkingEffort', 'thinkingSource', 'adjustmentReason', 'requestContractHash', 'modelId'] as const) {
    const found = identifier(row[key]); if (found) receipt[key] = found
  }
  return receipt
}

/** 视图与诊断都是可选观察者，不能使成功请求失败。 */
export function reportProgress(listener: RequestProgressListener | undefined, value: RequestProgress) {
  try { listener?.(value) } catch { /* 已关闭或损坏的视图不影响请求。 */ }
}

export function requestStageLabel(stage: RequestStage) {
  return ({ queued: uiText('request-feedback.queued'), sent: uiText('request-feedback.request-sent'), reasoning: uiText('request-feedback.thinking'),
    receiving: uiText('request-feedback.receiving-translation'), recovering: uiText('request-feedback.recovering-request'), repairing: uiText('request-feedback.translating-missing-passages'),
    validating: uiText('request-feedback.preparing-translation'), saving: uiText('request-feedback.saving'), completed: uiText('request-feedback.request-completed'), failed: uiText('request-feedback.request-ended') })[stage]
}

/** 持久化任务只保存可解释的固定摘要；供应商未经处理的 message 只留在受控服务端诊断。 */
export function requestIssueSummary(issue: RequestIssue, fallback = uiText('request-feedback.translation-request-failed')) {
  const reason = issue.code === 'REASONING_ONLY' ? uiText('request-feedback.the-model-finished-reasoning-without-translation')
    : issue.code === 'EMPTY_OUTPUT' ? uiText('request-feedback.the-model-returned-empty-text')
    : issue.code === 'STREAM_INCOMPLETE' ? uiText('request-feedback.the-model-output-was-truncated')
    : issue.code === 'STREAM_PARSE_FAILED' ? uiText('request-feedback.the-service-returned-an-unreadable-stream-event')
    : issue.code === 'TRANSLATION_PARSE_FAILED' ? uiText('request-feedback.the-model-output-could-not-be-parsed')
    : issue.code === 'BLOCK_VALIDATION_FAILED' ? uiText('request-feedback.some-passages-could-not-be-matched-or')
    : issue.code === 'STREAM_EARLY_EOF' ? uiText('request-feedback.the-stream-disconnected-the-original-request-can')
    : issue.code === 'RECOVERY_PENDING' ? uiText('request-feedback.the-original-request-is-still-running-recover')
    : issue.code === 'TRANSLATION_TIMEOUT' ? uiText('request-feedback.ai-translation-exceeded-15-minutes-completed-content')
    : issue.status === 401 || issue.status === 403 ? uiText('request-feedback.access-denied-check-your-connection-and-model')
    : issue.status === 402 ? uiText('request-feedback.insufficient-balance-or-subscription')
    : issue.status === 429 ? uiText('request-feedback.rate-limited-recover-or-retry-later')
    : issue.status && issue.status >= 500 ? uiText('request-feedback.the-server-or-upstream-model-failed')
    : issue.code === 'NETWORK_ERROR' ? uiText('request-feedback.network-failure-recover-to-confirm-the-execution')
    : fallback
  return `${reason}${issue.code || issue.status ? ` (${[issue.code, issue.status].filter(Boolean).join(', ')})` : ''}`
}
