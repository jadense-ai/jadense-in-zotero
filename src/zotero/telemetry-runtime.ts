/** 后台遥测运行时单例：托管在 Zotero 宿主对象上，默认完全静默，开启后按批脱敏上报。 */
import { TelemetryBatcher } from '@/telemetry/batch'
import {
  buildTelemetryPayload,
  createErrorSummaryEvent,
  createFeatureUsageEvent,
  createHeartbeatEvent,
  extractSafeErrorFields,
  TELEMETRY_MAX_EVENTS_PER_BATCH,
  utcDayString,
  type TelemetryErrorRecordInput,
  type TelemetryFeature,
  type TelemetryFeatureRecordInput,
  type TelemetryMode,
  type TelemetryOutcome,
} from '@/telemetry/schema'
import { sendTelemetryBatch } from '@/telemetry/transport'
import { installedPluginVersion } from './manager-help'
import {
  collectTelemetryEnvironment,
  ensureTelemetryInstallId,
  observeTelemetryEnabled,
  probeTelemetryPdfEngineReady,
  readTelemetryEnabled,
  readTelemetryLastHeartbeatDay,
  resolveTelemetryBaseUrl,
  saveTelemetryLastHeartbeatDay,
  type TelemetryStateHost,
} from './telemetry-state'

export type TelemetryController = {
  recordFeature(feature: TelemetryFeature, outcome: TelemetryOutcome, mode?: TelemetryMode, elapsedMs?: number): void
  recordError(feature: TelemetryFeature, stage: string, errorCode: string, httpStatus?: number, elapsedMs?: number): void
  flushNow(timeoutMs?: number): Promise<boolean>
  stop(): Promise<void>
}

export type TelemetryHost = TelemetryStateHost & {
  __jadenseTelemetry?: TelemetryController
}

export type TelemetryRuntimeOptions = {
  pluginID?: string
  pluginVersion?: string
  fetchImpl?: typeof fetch
  now?: () => number
  randomUUID?: () => string
  startupDelayMs?: number
  flushIntervalMs?: number
  flushThreshold?: number
  baseBackoffMs?: number
  maxBackoffMs?: number
  maxConsecutiveFailures?: number
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
}

const DEFAULT_STARTUP_DELAY_MS = 15_000
const DEFAULT_FLUSH_INTERVAL_MS = 10 * 60_000
const DEFAULT_FLUSH_THRESHOLD = 20
const DEFAULT_BASE_BACKOFF_MS = 5 * 60_000
const DEFAULT_MAX_BACKOFF_MS = 60 * 60_000
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 5
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000

class TelemetryRuntime implements TelemetryController {
  private readonly batcher = new TelemetryBatcher(TELEMETRY_MAX_EVENTS_PER_BATCH)
  private readonly now: () => number
  private readonly startupDelayMs: number
  private readonly flushIntervalMs: number
  private readonly flushThreshold: number
  private readonly baseBackoffMs: number
  private readonly maxBackoffMs: number
  private readonly maxConsecutiveFailures: number
  private readonly requestTimeoutMs: number
  private readonly shutdownTimeoutMs: number
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  private inFlight: Promise<boolean> | undefined
  private inFlightAbort: AbortController | undefined
  private stopObserver: (() => void) | undefined
  private consecutiveFailures = 0
  private backoffUntil = 0
  private stopped = false
  private pluginVersion: string

  constructor(private readonly host: TelemetryHost, private readonly options: TelemetryRuntimeOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.startupDelayMs = options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS
    this.flushThreshold = options.flushThreshold ?? DEFAULT_FLUSH_THRESHOLD
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
    this.maxConsecutiveFailures = options.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS
    this.pluginVersion = options.pluginVersion ?? host.__jadenseTelemetryPluginVersion ?? 'unknown'
    if (options.pluginVersion) host.__jadenseTelemetryPluginVersion = options.pluginVersion

    if (!options.pluginVersion && options.pluginID) {
      void installedPluginVersion(options.pluginID).then(version => {
        if (!this.stopped && version) {
          this.pluginVersion = version
          this.host.__jadenseTelemetryPluginVersion = version
        }
      }).catch(() => undefined)
    }

    this.stopObserver = observeTelemetryEnabled(host, enabled => this.onEnabledChanged(enabled))
  }

  private getFetch(): typeof fetch | undefined {
    if (this.options.fetchImpl) return this.options.fetchImpl
    const win = this.host.getMainWindow?.()
    if (typeof win?.fetch === 'function') return win.fetch.bind(win)
    return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined
  }

  private onEnabledChanged(enabled: boolean) {
    if (this.stopped) return
    if (!enabled) {
      this.clearTimer()
      this.inFlightAbort?.abort()
      this.inFlightAbort = undefined
      this.batcher.clear()
      this.consecutiveFailures = 0
      this.backoffUntil = 0
      return
    }
    this.enqueueHeartbeatIfDue()
    void probeTelemetryPdfEngineReady(this.host).catch(() => undefined)
    if (this.batcher.size > 0) this.scheduleFlush(this.startupDelayMs)
  }

  private enqueueHeartbeatIfDue() {
    if (this.stopped || !readTelemetryEnabled(this.host)) return
    const today = utcDayString(this.now())
    if (readTelemetryLastHeartbeatDay(this.host) === today) return
    this.batcher.add(createHeartbeatEvent(this.now()))
  }

  private clearTimer() {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer)
      this.flushTimer = undefined
    }
  }

  private scheduleFlush(delayMs = this.flushIntervalMs) {
    if (this.stopped || !readTelemetryEnabled(this.host) || this.batcher.size === 0) return
    const now = this.now()
    const waitMs = Math.max(0, Math.max(delayMs, this.backoffUntil - now))
    if (this.flushTimer !== undefined) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      void this.flushNow()
    }, waitMs)
  }

  recordFeature(feature: TelemetryFeature, outcome: TelemetryOutcome, mode?: TelemetryMode, elapsedMs?: number) {
    if (this.stopped || !readTelemetryEnabled(this.host)) return
    const event = createFeatureUsageEvent({ feature, outcome, mode, elapsedMs }, this.now())
    if (!event) return
    this.enqueueHeartbeatIfDue()
    this.batcher.add(event)
    if (this.batcher.size >= this.flushThreshold) {
      this.clearTimer()
      void this.flushNow()
    } else {
      this.scheduleFlush(this.flushIntervalMs)
    }
  }

  recordError(feature: TelemetryFeature, stage: string, errorCode: string, httpStatus?: number, elapsedMs?: number) {
    if (this.stopped || !readTelemetryEnabled(this.host)) return
    const event = createErrorSummaryEvent({ feature, stage, errorCode, httpStatus, elapsedMs }, this.now())
    if (!event) return
    this.enqueueHeartbeatIfDue()
    this.batcher.add(event)
    if (this.batcher.size >= this.flushThreshold) {
      this.clearTimer()
      void this.flushNow()
    } else {
      this.scheduleFlush(this.flushIntervalMs)
    }
  }

  async flushNow(timeoutMs = this.requestTimeoutMs): Promise<boolean> {
    if (this.inFlight) return this.inFlight
    if (!readTelemetryEnabled(this.host)) {
      this.batcher.clear()
      return false
    }
    this.enqueueHeartbeatIfDue()
    if (this.batcher.size === 0) return false
    const now = this.now()
    if (now < this.backoffUntil) {
      this.scheduleFlush(this.backoffUntil - now)
      return false
    }
    const fetchImpl = this.getFetch()
    if (!fetchImpl) return false

    const run = this.executeFlush(fetchImpl, timeoutMs)
    this.inFlight = run
    try {
      return await run
    } finally {
      if (this.inFlight === run) this.inFlight = undefined
    }
  }

  private async executeFlush(fetchImpl: typeof fetch, timeoutMs: number): Promise<boolean> {
    const installId = await ensureTelemetryInstallId(this.host, this.options.randomUUID)
    if (!installId || !readTelemetryEnabled(this.host)) {
      this.batcher.clear()
      return false
    }
    const batch = this.batcher.takeBatch(TELEMETRY_MAX_EVENTS_PER_BATCH)
    if (batch.length === 0) return false

    const environment = collectTelemetryEnvironment(this.host, { pluginVersion: this.pluginVersion })
    const payload = buildTelemetryPayload({
      installId,
      environment,
      events: batch,
      now: this.now(),
    })
    const controller = new AbortController()
    this.inFlightAbort = controller
    try {
      const result = await sendTelemetryBatch({
        baseUrl: resolveTelemetryBaseUrl(this.host),
        payload,
        fetchImpl,
        signal: controller.signal,
        timeoutMs,
      })
      if (result.ok) {
        this.consecutiveFailures = 0
        this.backoffUntil = 0
        const heartbeat = result.sentEvents.find(event => event.type === 'heartbeat')
        if (heartbeat && readTelemetryEnabled(this.host)) {
          await saveTelemetryLastHeartbeatDay(this.host, heartbeat.day)
        }
        if (!this.stopped && this.batcher.size > 0 && readTelemetryEnabled(this.host)) {
          this.scheduleFlush(this.flushIntervalMs)
        }
        return true
      }
      if (result.aborted || !readTelemetryEnabled(this.host)) {
        return false
      }
      if (!result.retryable) {
        // 4xx 等不可重试响应直接丢弃该批，避免死循环重发。
        this.consecutiveFailures = 0
        return false
      }
      this.consecutiveFailures += 1
      if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
        this.batcher.clear()
        this.backoffUntil = this.now() + this.maxBackoffMs
        return false
      }
      this.batcher.restore(batch)
      const computedBackoff = Math.min(this.maxBackoffMs, this.baseBackoffMs * (2 ** (this.consecutiveFailures - 1)))
      const delay = result.retryAfterMs !== undefined ? Math.min(this.maxBackoffMs, Math.max(result.retryAfterMs, 1_000)) : computedBackoff
      this.backoffUntil = this.now() + delay
      if (!this.stopped) this.scheduleFlush(delay)
      return false
    } finally {
      if (this.inFlightAbort === controller) this.inFlightAbort = undefined
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    this.clearTimer()
    this.stopObserver?.()
    this.stopObserver = undefined
    try {
      if (readTelemetryEnabled(this.host) && (this.batcher.size > 0 || this.inFlight)) {
        // 卸载时仅做有界尽力冲刷，绝不阻塞或抛错。
        if (this.inFlight) {
          let timer: ReturnType<typeof setTimeout> | undefined
          await Promise.race([
            this.inFlight.catch(() => false),
            new Promise<void>(resolve => {
              timer = setTimeout(() => { this.inFlightAbort?.abort(); resolve() }, this.shutdownTimeoutMs)
            }),
          ]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
        }
        if (readTelemetryEnabled(this.host) && this.batcher.size > 0) {
          this.backoffUntil = 0
          await this.flushNow(this.shutdownTimeoutMs).catch(() => false)
        }
      } else {
        this.inFlightAbort?.abort()
      }
    } catch {
      /* 遥测清理失败永不阻断插件卸载。 */
    } finally {
      this.inFlightAbort?.abort()
      this.inFlightAbort = undefined
      this.batcher.clear()
    }
  }
}

export function startTelemetryRuntime(host: TelemetryHost, options: TelemetryRuntimeOptions = {}): TelemetryController {
  if (host.__jadenseTelemetry) return host.__jadenseTelemetry
  const runtime = new TelemetryRuntime(host, options)
  host.__jadenseTelemetry = runtime
  return runtime
}

export async function stopTelemetryRuntime(host: TelemetryHost): Promise<void> {
  const runtime = host.__jadenseTelemetry
  try {
    await runtime?.stop()
  } finally {
    if (host.__jadenseTelemetry === runtime) delete host.__jadenseTelemetry
  }
}

export function telemetryAiMode(route: unknown): TelemetryMode | undefined {
  if (route === 'byok') return 'ai_byok'
  if (route === 'jadense') return 'ai_jadense'
  if (route === 'subscription') return 'ai_subscription'
  return undefined
}

/** 跨窗口安全埋点入口：仅传原始值，关闭态 O(1) 空操作，异常静默吞没。 */
export function recordTelemetryFeature(host: TelemetryHost | null | undefined, input: TelemetryFeatureRecordInput): void {
  try {
    const controller = host?.__jadenseTelemetry
    if (!controller || !readTelemetryEnabled(host)) return
    const elapsedMs = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) ? input.elapsedMs : undefined
    controller.recordFeature(input.feature, input.outcome, input.mode, elapsedMs)
  } catch { /* 遥测永远不得影响主流程。 */ }
}

/** 跨窗口安全错误埋点入口：在调用侧先投影出安全原始错误码与状态码，再跨 realm 传入后台单例。 */
export function recordTelemetryError(host: TelemetryHost | null | undefined, input: TelemetryErrorRecordInput): void {
  try {
    const controller = host?.__jadenseTelemetry
    if (!controller || !readTelemetryEnabled(host)) return
    const extracted = input.error !== undefined ? extractSafeErrorFields(input.error) : { errorCode: 'UNKNOWN_ERROR' }
    const errorCode = typeof input.errorCode === 'string' && input.errorCode ? input.errorCode : extracted.errorCode
    const stage = typeof input.stage === 'string' && input.stage ? input.stage : (extracted.stage ?? 'unknown')
    const httpStatus = typeof input.httpStatus === 'number' ? input.httpStatus : extracted.httpStatus
    const elapsedMs = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) ? input.elapsedMs : undefined
    controller.recordError(input.feature, stage, errorCode, httpStatus, elapsedMs)
  } catch { /* 遥测永远不得影响主流程。 */ }
}
