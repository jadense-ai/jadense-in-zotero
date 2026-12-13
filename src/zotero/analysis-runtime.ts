import { settingsPrefs } from "./settings-store"
/** 解析任务归插件所有：持久检查点驱动恢复，视图仅订阅；关闭窗口不终止任务。 */
import type { PaperAnalysisRecord } from '@/chat/paper-analysis-history'
import { hasUsablePaperAnalysis, parsePaperAnalysis } from '@/chat/paper-analysis'
import { requestHash } from '@/chat/request-hash'
import { textModelSemanticIdentity } from './ai-client'
import { requestIssue, requestIssueSummary } from '@/chat/request-feedback'
import { runIndependentPaperAnalysis, paperAnalysisModelState } from './paper-analysis-runner'
import { AnalysisTaskStore, AnalysisStorageError, newAnalysisTask, type AnalysisTask } from './analysis-task-store'
import { analysisHistoryStore, stopAnalysisHistoryStore } from './analysis-history-store'
import { collectSourceForItem } from './research-context'
import { documentJobs } from './document-jobs'
import type { AnalysisRunView } from './analysis-workspace'
import { readConnection, type ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'
import { markDiagnosticAbort } from './diagnostics'
import { recordTelemetryError, recordTelemetryFeature, telemetryAiMode } from './telemetry-runtime'
import { analysisStage } from './analysis-stage'
import { readAnalysisReferencesEnabled } from './analysis-settings'
import { FEATURE_MODEL_PREF_KEYS, AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, AI_MODEL_SETTINGS_PREF_KEY } from './ai-settings'
import { allSubscriptionPrefKeys, readSubscriptionProviderState } from './subscription-credential'
import { isAnalysisTerminalCode } from './analysis-generation'

type Context = { account: string; configuration: string; route: 'jadense' | 'byok' | 'subscription'; acceptableConfigurations?: string[]; acceptableAccounts?: string[] }
type TaskStoreContract = Pick<AnalysisTaskStore, 'list' | 'save'> & Partial<Pick<AnalysisTaskStore, 'readSnapshot' | 'saveSnapshot'>>
type RuntimeOptions = { store?: TaskStoreContract; context?: (signal: AbortSignal) => Promise<Context>; retryDelay?: number }

function issueMessage(issue: ReturnType<typeof requestIssue>) {
  if (issue.code === 'ANALYSIS_STORAGE') return new AnalysisStorageError().message
  if (issue.code === 'ANALYSIS_OUTPUT_INCOMPLETE') return uiText(
    '解析内容仍不完整，已保留进度。可检查模型输出上限后继续解析。（ANALYSIS_OUTPUT_INCOMPLETE）',
    'Analysis is still incomplete. Progress was saved. Check the model output limit before continuing. (ANALYSIS_OUTPUT_INCOMPLETE)',
  )
  if (issue.code === 'ANALYSIS_NO_TEXT') return uiText(
    '模型持续思考 5 分钟仍未返回正文，已停止等待；检查点已保留。请调整思考档位或更换模型后继续解析。继续会发起新请求，可能产生费用。',
    'The model reasoned for 5 minutes without returning text, so waiting stopped. The checkpoint is retained. Adjust thinking effort or switch models before continuing. Continuing starts a new request and may incur charges.',
  )
  if (issue.code === 'ANALYSIS_TIMEOUT') return uiText(
    '本次模型操作已超过等待时限，已停止等待；检查点已保留。继续会发起新请求，可能产生费用。',
    'This model operation exceeded its time limit and was stopped. The checkpoint is retained. Continuing starts a new request and may incur charges.',
  )
  if (issue.code === 'REASONING_ONLY') return uiText(
    '模型只返回了思考，没有返回正文，已停止等待；检查点已保留。请调整思考档位或更换模型后继续解析。继续会发起新请求，可能产生费用。',
    'The model returned reasoning but no text, so waiting stopped. The checkpoint is retained. Adjust thinking effort or switch models before continuing. Continuing starts a new request and may incur charges.',
  )
  if (issue.code === 'EMPTY_OUTPUT') return uiText(
    '模型没有返回正文，已停止等待；检查点已保留。请调整模型设置后继续解析。继续会发起新请求，可能产生费用。',
    'The model returned no text, so waiting stopped. The checkpoint is retained. Adjust the model settings before continuing. Continuing starts a new request and may incur charges.',
  )
  if (issue.code === 'STREAM_PARSE_FAILED') return uiText(
    '服务返回的流式响应格式异常，无法解析流事件；已完成进度已保留，可稍后继续或更换模型。',
    'The service returned an unreadable stream event. Retained progress was kept; continue later or switch models.',
  )
  if (issue.code === 'CONFIG_CHANGED') return uiText('模型或账号配置已变更，解析已暂停；已完成内容保留，点击「继续解析」可使用当前配置继续。', 'The model or account configuration changed. Analysis is paused; completed work is retained. Select Continue analysis to resume with the current settings.')
  if (issue.code === 'ANALYSIS_SOURCE_CHANGED') return uiText('原 PDF 已更改或不可用；已保存解析仍可阅读。', 'The source PDF changed or is unavailable. Saved analysis remains readable.')
  if (issue.code === 'ANALYSIS_PERMISSION') return uiText('当前文库不可编辑；恢复权限后可继续补写批注。', 'The library is not editable. Restore permission to continue saving annotations.')
  if (issue.status === 400 && issue.code === 'invalid_value') {
    return uiText('模型拒绝了文献解析请求 (invalid_value, 400)。调整解析模型设置后，可点击「继续解析」或「重新解析」。', 'The model rejected the analysis request (invalid_value, 400). Adjust the analysis model settings, then continue or reanalyze.')
  }
  if (issue.status) return requestIssueSummary(issue, uiText('文献解析请求失败', 'Analysis request failed'))
  return uiText('解析尚未完成，已保留进度；可继续任务或检查设置。', 'Analysis is unfinished and progress is retained. Continue the task or check settings.') + (issue.code ? ` (${issue.code})` : '')
}
/** 完成回调与冷启动共用状态投影；阅读范围等可选提示不改变执行状态。 */
function analysisViewState(task: AnalysisTask): Pick<AnalysisRunView, 'busy' | 'resumable' | 'retrying' | 'error' | 'message'> {
  const deliveryError = typeof task.deliveryError === 'string' ? task.deliveryError.trim() : ''
  return {
    busy: task.status === 'running', resumable: task.status !== 'complete', retrying: task.status === 'waiting',
    error: task.status === 'needs_action' || task.status === 'complete' && Boolean(deliveryError),
    message: task.status === 'complete' ? deliveryError || uiText('解析完成，总结与笔记已保存。', 'Analysis complete. Summary and notes saved.')
      : task.status === 'paused' && task.pauseReason === 'configuration'
        ? uiText('模型或账号配置已变更，解析已暂停；已完成内容保留，点击「继续解析」可使用当前配置继续。', 'The model or account configuration changed. Analysis is paused; completed work is retained. Select Continue analysis to resume with the current settings.')
      : task.status === 'paused' ? uiText('解析已暂停，继续将复用已完成内容。', 'Analysis paused. Continue to reuse completed work.')
      : task.status === 'waiting' && task.repair && !deliveryError ? uiText('已保留进度，正在等待自动补齐缺失内容。', 'Progress saved. Waiting to retry the missing parts automatically.')
      : task.status === 'waiting' ? deliveryError || (task.issue ? issueMessage(task.issue) : uiText('正在等待恢复；已完成内容保留，无需重新解析。', 'Waiting to recover; completed work is retained.'))
      : task.status === 'needs_action' ? deliveryError || issueMessage(task.issue ?? {}) : uiText('正在准备文献解析…', 'Preparing analysis…'),
  }
}

function meaningfulRetainedAnalysis(text: string | undefined): boolean {
  if (!text?.trim()) return false
  return hasUsablePaperAnalysis(parsePaperAnalysis(text, []))
}

/** 用户确认继续后轮换未完成请求身份；已完成分块及其结果保持不变。 */
export function rotateUnfinishedAnalysisTask(task: AnalysisTask, includePending = true): void {
  if (task.generation === 'complete') return
  const previousTaskRequestID = task.requestID
  task.previousRequestID = task.requestID
  task.requestID = crypto.randomUUID()
  task.operationID = `${task.id}:resume:${task.requestID}`
  task.generation = 'new'
  if (!meaningfulRetainedAnalysis(task.repair?.retained)) delete task.repair

  if (task.inputPlan?.version === 3) {
    for (const chunk of task.inputPlan.chunks ?? []) {
      if (chunk.generation === 'complete' || !includePending && chunk.generation !== 'terminal') continue
      chunk.previousRequestID = chunk.requestID
      chunk.requestID = chunk.requestID === previousTaskRequestID ? task.requestID : crypto.randomUUID()
      chunk.resumes = (chunk.resumes ?? 0) + 1
      chunk.operationID = `${task.id}:chunk-v3:${chunk.index}:resume:${chunk.resumes}`
      chunk.generation = 'new'
      delete chunk.issue
      delete chunk.degradedWarning
      if (!meaningfulRetainedAnalysis(chunk.repair?.retained)) delete chunk.repair
    }
    const summary = task.inputPlan.summaryRequest
    if (summary && summary.generation !== 'complete') {
      summary.previousRequestID = summary.requestID
      summary.requestID = summary.requestID === previousTaskRequestID ? task.requestID : crypto.randomUUID()
      summary.operationID = `${task.id}:summary-v3:resume:${summary.requestID}`
      summary.generation = 'new'
    }
    if (task.inputPlan.chunks?.length === 1 && task.inputPlan.chunks[0].generation !== 'complete') {
      task.inputPlan.chunks[0].requestID = task.requestID
      task.inputPlan.chunks[0].operationID = task.operationID
    }
  }
}

function analysisSemanticIdentity(host: ZoteroLike): string {
  const state = paperAnalysisModelState(host)
  return JSON.stringify({
    selection: state.selection,
    ready: state.ready,
    ...(state.ready ? { identity: textModelSemanticIdentity(host, state) } : { issue: state.issue }),
  })
}
/** 不保存密钥。语义配置变化才拒绝续跑；攻玉旧账户摘要无法再探测，配置一致即可继续。 */
async function analysisContext(host: ZoteroLike, _fetchImpl: typeof fetch, signal: AbortSignal): Promise<Context> {
  signal.throwIfAborted()
  const model = paperAnalysisModelState(host)
  if (!model.ready) throw Object.assign(new Error(model.issue), { code: 'AI_NOT_CONFIGURED' })
  const identity = textModelSemanticIdentity(host, model)
  const configuration = await requestHash(JSON.stringify(identity))
  const connection = readConnection(host), config = model.config, subscription = model.subscription
  const legacySemantic = { selection: model.selection, ...(config ? { protocol: config.protocol, baseUrl: config.baseUrl,
    model: config.model, maxOutputTokens: config.maxOutputTokens, thinkingEffort: config.thinkingEffort }
    : subscription ? { subscriptionProvider: subscription.provider, model: subscription.model, thinkingEffort: subscription.thinkingEffort }
      : { origin: connection.baseUrl }) }
  const account = await requestHash(JSON.stringify({ route: identity.route, baseUrl: identity.baseUrl, protocol: identity.protocol, model: identity.model }))
  const acceptableAccounts = [account]
  if (model.route === 'subscription' && subscription) {
    acceptableAccounts.push(await requestHash(JSON.stringify({ subscriptionProvider: subscription.provider, account: readSubscriptionProviderState(host, subscription.provider).account?.accountId ?? 'default', model: model.selection })))
  } else if (model.route === 'byok' && config) {
    acceptableAccounts.push(await requestHash(JSON.stringify({ provider: config.baseUrl, protocol: config.protocol, model: model.selection })))
  }
  return {
    account, configuration, route: model.selection.route,
    acceptableConfigurations: [configuration, await requestHash(JSON.stringify(legacySemantic))],
    acceptableAccounts,
  }
}

const MAX_RETAINED_RECORDS = 24
const PROGRESS_INTERVAL_MS = 200
function recoveryStatus(task: AnalysisTask) {
  return (task.retries ?? 0) >= 2 ? 'needs_action' : 'waiting'
}
// 仅正文、计时和进度变化时携带附件 ID。历史、来源、操作状态变化仍立即全量通知。
type AnalysisListener = (progressItemID?: number) => void

export class AnalysisRuntime {
  private runs = new Map<number, AnalysisRunView>()
  private controllers = new Map<number, AbortController>()
  private active = new Map<number, Promise<void>>()
  private tasks = new Map<string, AnalysisTask>()
  private retained = new Map<string, PaperAnalysisRecord>()
  private listeners = new Set<AnalysisListener>()
  private observers: unknown[] = []
  private stopHistorySubscription?: () => void
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private activityTimers = new Map<number, ReturnType<typeof setTimeout>>()
  private activityEmittedAt = new Map<number, number>()
  private disposed = false
  private restarting = new Set<number>()
  private store: TaskStoreContract
  readonly ready: Promise<void>
  constructor(private host: ZoteroLike, private run = runIndependentPaperAnalysis, private options: RuntimeOptions = {}) {
    this.store = options.store ?? new AnalysisTaskStore()
    const history = analysisHistoryStore(host)
    this.stopHistorySubscription = history.subscribe(() => this.emit())
    const initialTasks = history.hasFileStorage()
      ? Promise.all([this.store.list(), history.ready.catch(() => undefined)]).then(([rows]) => rows)
      : this.store.list()
    this.ready = initialTasks.then(rows => {
      for (const task of rows) {
        const active = ['queued', 'running', 'waiting'].includes(task.status)
        const exhausted = task.status === 'waiting' && recoveryStatus(task) === 'needs_action'
        if (active && (isAnalysisTerminalCode(task.issue?.code) || exhausted)) {
          task.status = 'needs_action'
          delete task.retryAt
        }
        this.tasks.set(task.id, task)
        if (task.record) this.rememberRetained(task.record)
        if (task.status !== 'abandoned' && !this.runs.has(task.itemID)) this.show(task)
      }
      this.emit()
    })
    let semanticIdentity = ''
    try { semanticIdentity = analysisSemanticIdentity(host) } catch { /* 可选观察器不能因偏好暂不可读而阻断阅读器。 */ }
    for (const key of ['extensions.jadenseInZotero.token', 'extensions.jadenseInZotero.baseUrl', 'extensions.jadenseInZotero.byokConfig', ...allSubscriptionPrefKeys(), AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, FEATURE_MODEL_PREF_KEYS.analysis, AI_MODEL_SETTINGS_PREF_KEY]) {
      try {
        const isGlobal = key === AI_MODEL_SETTINGS_PREF_KEY || allSubscriptionPrefKeys().includes(key)
        const id = settingsPrefs(host)?.registerObserver?.(key, () => {
          let current = ''
          try { current = analysisSemanticIdentity(host) } catch { return }
          if (semanticIdentity === current) return
          semanticIdentity = current
          for (const itemID of this.controllers.keys()) this.stop(itemID, 'configuration')
          for (const task of this.tasks.values()) if (task.status === 'waiting') {
            clearTimeout(this.timers.get(task.id))
            this.timers.delete(task.id)
            delete task.retryAt
            task.status = 'paused'
            task.pauseReason = 'configuration'
            this.show(task)
            void this.save(task)
          }
          this.emit()
        }, isGlobal)
        if (id !== undefined) this.observers.push(id)
      } catch { /* 旧宿主可能不支持偏好监听，派发前仍核对上下文。 */ }
    }
  }
  private rememberRetained(record: PaperAnalysisRecord) {
    this.retained.delete(record.id)
    this.retained.set(record.id, record)
    while (this.retained.size > MAX_RETAINED_RECORDS) {
      const oldest = [...this.retained.keys()].find(id => !this.unsaved(id))
      if (!oldest) break
      this.retained.delete(oldest)
    }
  }
  private network() { const win = this.host.getMainWindow?.(); return win?.fetch.bind(win) ?? globalThis.fetch.bind(globalThis) }
  get(itemID: number) { return this.runs.get(itemID) }
  list() { return [...this.runs.values()] }
  records() {
    const persisted = analysisHistoryStore(this.host).records()
    const merged = new Map(persisted.map(record => [record.id, record]))
    for (const [id, retained] of this.retained) {
      const existing = merged.get(id)
      merged.set(id, {
        ...existing,
        ...retained,
        ...(retained.notes === undefined && existing?.notes !== undefined ? { notes: existing.notes } : {}),
        ...(retained.notes === undefined && existing?.hasNotes ? { hasNotes: true } : {}),
      })
    }
    return [...merged.values()]
  }
  unsaved(id: string) { return Boolean([...this.tasks.values()].find(task => task.record?.id === id)?.storageWarning) }
  subscribe(fn: AnalysisListener) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private emit(progressItemID?: number) { for (const fn of this.listeners) { try { fn(progressItemID) } catch { /* 展示失败不影响执行。 */ } } }
  private clearActivity(itemID: number) {
    const view = this.runs.get(itemID)
    if (view) delete view.activity
    clearTimeout(this.activityTimers.get(itemID))
    this.activityTimers.delete(itemID)
    this.activityEmittedAt.delete(itemID)
  }
  /** 进度文字和活动来自同一个流。即时保留最新值，只合并展示通知，不延迟检查点、超时或取消。 */
  private notifyProgress(itemID: number) {
    if (this.disposed || this.activityTimers.has(itemID)) return
    const last = this.activityEmittedAt.get(itemID)
    const delay = last === undefined ? 0 : PROGRESS_INTERVAL_MS - (Date.now() - last)
    if (delay <= 0) {
      this.activityEmittedAt.set(itemID, Date.now())
      this.emit(itemID)
      return
    }
    this.activityTimers.set(itemID, setTimeout(() => {
      this.activityTimers.delete(itemID)
      this.activityEmittedAt.set(itemID, Date.now())
      this.emit(itemID)
    }, delay))
  }
  private taskFor(itemID: number) {
    return [...this.tasks.values()].filter(task => task.itemID === itemID && task.status !== 'complete' && task.status !== 'abandoned').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  }
  private show(task: AnalysisTask) {
    const source = task.record?.source
      ?? task.sourcePreview
      ?? (task.snapshot ? { ...task.snapshot, authors: task.snapshot.metadata.authors } : { itemID: task.itemID, libraryID: -1, itemKey: '', title: 'PDF', authors: [] })
    const view: AnalysisRunView = { source, createdAt: task.createdAt, referenceTaskID: task.referenceTaskID, ...analysisViewState(task) }
    this.runs.set(task.itemID, view); return view
  }
  private async save(task: AnalysisTask) {
    const saved = await this.store.save(task)
    task.storageWarning = !saved
    if (task.record) this.rememberRetained(task.record)
    return saved
  }
  /** 由启动流程显式调用；用户暂停不会在重启或打开视图时重新运行。 */
  async restore() {
    await this.ready
    for (const task of this.tasks.values()) if (!this.disposed && ['queued', 'running', 'waiting'].includes(task.status) && task.pauseReason !== 'user') this.schedule(task, true)
  }
  stop(itemID: number, reason: 'user' | 'shutdown' | 'configuration' = 'user') {
    const task = this.taskFor(itemID), controller = this.controllers.get(itemID)
    if (task) {
      task.pauseReason = reason; task.status = reason === 'shutdown' ? 'waiting' : 'paused'
      if (reason !== 'shutdown') task.resumeRequested = false
      clearTimeout(this.timers.get(task.id)); this.timers.delete(task.id)
      void this.save(task)
    }
    if (controller) { markDiagnosticAbort(controller.signal, reason === 'user' ? 'user_stop' : 'parent_cancel'); controller.abort(reason) }
    const view = this.get(itemID)
    if (view) {
      this.clearActivity(itemID)
      view.retrying = false
      view.message = uiText('已暂停，保留已收到的内容。', 'Paused; received content is retained.')
      view.resumable = true
      this.emit()
    }
  }
  /** 用户明确重新解析：旧检查点留作历史，持久放弃后才允许新的收费身份。运行中须先停止。 */
  async restart(itemID: number) {
    if (this.disposed || this.controllers.has(itemID) || this.restarting.has(itemID)) return
    this.restarting.add(itemID)
    try {
      await this.ready
      if (this.disposed || this.controllers.has(itemID)) return
      // 兼容曾保存过多个未完成检查点的附件，不能让旧任务重新成为恢复目标。
      for (const task of this.tasks.values()) if (task.itemID === itemID && task.status !== 'complete' && task.status !== 'abandoned') {
        clearTimeout(this.timers.get(task.id)); this.timers.delete(task.id)
        const status = task.status
        task.status = 'abandoned'
        if (!(await this.save(task))) {
          task.status = status
          const view = this.get(itemID)
          if (view) { view.error = true; view.retrying = false; view.message = new AnalysisStorageError().message; this.emit() }
          return
        }
      }
    } finally { this.restarting.delete(itemID) }
    await this.start(itemID)
  }
  /** 继续同一未完成任务；已完成或显式放弃旧任务后才创建新的模型操作。 */
  async start(itemID: number, automatic = false) {
    if (this.disposed || this.controllers.has(itemID) || this.restarting.has(itemID)) return
    const controller = new AbortController()
    this.controllers.set(itemID, controller)
    const operation = (async () => {
    try {
      await this.ready
      const task = this.taskFor(itemID) ?? newAnalysisTask(itemID)
      this.tasks.set(task.id, task)
      if (controller.signal.aborted) {
        task.pauseReason = controller.signal.reason === 'shutdown' || controller.signal.reason === 'configuration' ? controller.signal.reason : 'user'
        task.status = task.pauseReason === 'shutdown' ? 'waiting' : 'paused'
        this.show(task); await this.save(task); this.emit(); return
      }
      // 恢复轮询不能授予新收费操作；只有用户继续可承接已确认取消或余额拒绝的执行。
      if (!automatic && (task.pauseReason === 'user' || task.status === 'needs_action')) task.resumeRequested = true
      if (!automatic) {
        const terminalIssue = isAnalysisTerminalCode(task.issue?.code)
        task.retries = 0
        delete task.retryAt
        delete task.issue
        if (terminalIssue) task.resumeRequested = true
      }
      delete task.pauseReason
      this.clearActivity(itemID)
      await this.execute(task, controller, automatic)
    } finally { this.controllers.delete(itemID) }
    })()
    this.active.set(itemID, operation)
    try { await operation } finally { if (this.active.get(itemID) === operation) this.active.delete(itemID) }
  }
  private schedule(task: AnalysisTask, immediate = false) {
    if (this.disposed || task.status === 'abandoned' || task.pauseReason === 'user' || task.pauseReason === 'configuration' || this.timers.has(task.id)) return
    const backoff = immediate ? 0 : this.options.retryDelay ?? Math.min(300_000, 5000 * 2 ** Math.min(task.retries ?? 0, 6)) + Math.floor(Math.random() * 1000)
    const delay = Math.max(backoff, (task.retryAt ?? 0) - Date.now())
    task.retryAt = Date.now() + delay
    this.timers.set(task.id, setTimeout(() => {
      this.timers.delete(task.id)
      if (!this.disposed && task.status !== 'abandoned' && task.pauseReason !== 'user') void this.start(task.itemID, true)
    }, delay))
    // 退避期限也属于检查点；重启后不能把持续故障重新变成无间隔请求。
    void this.save(task)
  }
  private async execute(task: AnalysisTask, controller: AbortController, automatic: boolean) {
    const signal = controller.signal
    const startedAt = Date.now()
    clearTimeout(this.timers.get(task.id)); this.timers.delete(task.id)
    delete task.retryAt
    delete task.deliveryError
    task.status = 'running'
    const view = this.show(task); this.emit()
    try {
      // 完整模型结果后的工作仅使用本地来源与批注，不依赖账号网络或当前模型。
      if (task.generation !== 'complete') {
        const context = await analysisStage(signal, uiText('检查解析配置', 'Checking analysis configuration'), 30_000,
          child => this.options.context?.(child) ?? analysisContext(this.host, this.network(), child))
        const configurations = context.acceptableConfigurations ?? [context.configuration]
        const accounts = context.acceptableAccounts ?? [context.account]
        const configurationChanged = Boolean(task.configuration && !configurations.includes(task.configuration))
        const accountChanged = Boolean(task.account && task.route !== 'jadense' && !accounts.includes(task.account))
        if (configurationChanged || accountChanged) {
          if (automatic) {
            task.status = 'paused'
            task.pauseReason = 'configuration'
            task.resumeRequested = false
            delete task.retryAt
            await this.save(task)
            Object.assign(view, analysisViewState(task))
            this.emit()
            return
          }
          rotateUnfinishedAnalysisTask(task)
        } else if (!automatic && task.generation === 'terminal') {
          rotateUnfinishedAnalysisTask(task)
        }
        task.account = context.account
        task.configuration = context.configuration
        task.route = context.route
      }
      if (!(await this.save(task))) throw new AnalysisStorageError()
      signal.throwIfAborted()
      if (!task.snapshot && !task.sourcePreview) {
        const source = await analysisStage(signal, uiText('准备文献', 'Preparing document'), 120_000,
          () => collectSourceForItem(this.host, task.itemID, { includeText: false }))
        signal.throwIfAborted()
        if (source?.kind === 'file') {
          const preview = { ...source, title: source.parentItem?.title || source.title, authors: [] }
          view.source = preview
          task.sourcePreview = preview
          this.emit()
        }
      }
      if (readAnalysisReferencesEnabled(this.host)) {
        // 参考文献初始化失败也只影响引用页，核心总结继续。
        try {
          const jobs = documentJobs(this.host)
          view.references = { running: true, message: uiText('正在读取参考文献…', 'Reading references…') }
          void jobs.start('references', task.itemID, false, { signal }).then(reference => {
            task.referenceTaskID = reference.id; view.referenceTaskID = reference.id
            if (task.record) {
              task.record.referenceTaskID = reference.id
              void analysisHistoryStore(this.host).append(task.record).catch(() => { /* 可选关联。 */ })
            }
            void this.save(task)
            if (signal.aborted) jobs.pause(reference.id)
          }).catch(() => { view.references = { running: false, error: uiText('参考文献暂不可用，解析继续。', 'References unavailable; analysis continues.') } })
            .finally(() => { if (view.references) view.references.running = false; this.emit() })
        } catch { view.references = { running: false, error: uiText('参考文献暂不可用，解析继续。', 'References unavailable; analysis continues.') } }
      }
      const result = await this.run({
        zotero: this.host,
        itemID: task.itemID,
        signal,
        fetchImpl: this.network(),
        task,
        checkpoint: value => this.save(value),
        ...(this.store.readSnapshot ? { readSnapshot: id => this.store.readSnapshot!(id) } : {}),
        ...(this.store.saveSnapshot ? { saveSnapshot: (id, snap) => this.store.saveSnapshot!(id, snap) } : {}),
        referenceTaskID: task.referenceTaskID,
        onPartialRecord: preview => {
          if (signal.aborted) return
          this.rememberRetained(preview)
          view.source = preview.source
          this.emit()
        },
        onProgress: message => {
          if (signal.aborted || view.message === message) return
          view.message = message
          this.notifyProgress(task.itemID)
        },
        onRetry: retrying => {
          if (signal.aborted || view.retrying === retrying) return
          view.retrying = retrying
          this.emit()
        },
        onActivity: activity => {
          if (signal.aborted) return
          if (activity) view.activity = activity
          else delete view.activity
          this.notifyProgress(task.itemID)
        },
      })
      task.record = result.record; this.rememberRetained(result.record); view.source = result.record.source
      if (!signal.aborted) {
        task.status = result.continuation === 'waiting' ? recoveryStatus(task) : result.continuation ?? 'complete'
        if (!result.historySaved || result.historyError) task.storageWarning = true
        task.deliveryError = result.historyError || result.annotationError
          || (result.annotations.failed || result.annotations.unprocessed
            ? uiText('原生批注未能全部写入；解析笔记已保留，可展开查看和复制。', 'Some native annotations could not be written. Expand the retained analysis notes to review or copy them.')
            : !result.historySaved ? uiText('解析内容已保留，请查看结果提示。', 'Analysis retained; review the result notices.') : undefined)
      }
      if (task.status === 'complete') delete task.snapshot
    } catch (error) {
      if (!signal.aborted) {
        task.issue = requestIssue(error, { code: 'ANALYSIS_FAILED' })
        const retryAfter = (error as { retryAfter?: string | null })?.retryAfter
        if (task.issue.status === 429 && retryAfter) {
          const seconds = Number(retryAfter), until = Number.isFinite(seconds) ? Date.now() + Math.max(0, seconds) * 1000 : Date.parse(retryAfter)
          if (Number.isFinite(until)) task.retryAt = until
        }
        const terminal = isAnalysisTerminalCode(task.issue.code) || [400, 401, 402, 403, 404, 422].includes(task.issue.status ?? 0)
        const retryable = !terminal && (error instanceof AnalysisStorageError || task.issue.status === 429 || (task.issue.status ?? 0) >= 500
          || ['RECOVERY_PENDING', 'NETWORK_ERROR', 'STREAM_EARLY_EOF', 'STREAM_FAILED', 'STREAM_INCOMPLETE'].includes(task.issue.code ?? '')
          || (error as { name?: string })?.name === 'TypeError'
        )
        task.status = retryable ? recoveryStatus(task) : 'needs_action'
      }
    } finally {
      if (!(await this.save(task)) && task.status === 'complete') { task.status = recoveryStatus(task); task.issue = { code: 'ANALYSIS_STORAGE' } }
      Object.assign(view, analysisViewState(task))
      this.clearActivity(task.itemID)
      if (task.status === 'complete' || task.status === 'needs_action' || signal.aborted) {
        const elapsedMs = Date.now() - startedAt
        const mode = telemetryAiMode(task.route)
        const outcome = task.status === 'complete' ? 'success' : signal.aborted ? 'cancelled' : 'error'
        recordTelemetryFeature(this.host, { feature: 'paper_analysis', outcome, mode, elapsedMs })
        if (outcome === 'error') {
          recordTelemetryError(this.host, {
            feature: 'paper_analysis',
            stage: task.issue?.stage || 'analysis',
            errorCode: task.issue?.code,
            httpStatus: task.issue?.status,
            elapsedMs,
          })
        }
      }
      if (task.status === 'waiting' && !this.disposed) { task.retries = (task.retries ?? 0) + 1; this.schedule(task) }
      this.emit()
    }
  }
  async dispose() {
    this.disposed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    for (const timer of this.activityTimers.values()) clearTimeout(timer)
    this.activityTimers.clear()
    this.activityEmittedAt.clear()
    for (const id of this.controllers.keys()) this.stop(id, 'shutdown')
    for (const id of this.observers) settingsPrefs(this.host)?.unregisterObserver?.(id)
    this.stopHistorySubscription?.()
    this.listeners.clear()
    await Promise.allSettled([...this.active.values()])
    await Promise.allSettled([...this.tasks.values()].map(task => this.save(task)))
  }
}
type Host = ZoteroLike & { __jadenseAnalysisRuntime?: AnalysisRuntime }
export function analysisRuntime(host: ZoteroLike) { return (host as Host).__jadenseAnalysisRuntime ??= new AnalysisRuntime(host) }
export function stopAnalysisRuntime(host: ZoteroLike) {
  const runtime = (host as Host).__jadenseAnalysisRuntime
  delete (host as Host).__jadenseAnalysisRuntime
  const historyDone = stopAnalysisHistoryStore(host)
  const runtimeDone = runtime?.dispose() ?? Promise.resolve()
  return Promise.all([runtimeDone, historyDone]).then(() => undefined)
}
