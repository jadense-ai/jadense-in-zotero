/** 匿名遥测协议与白名单脱敏投影；仅保留封闭枚举、量化耗时与安全错误码，绝不序列化正文或凭据。 */

export const TELEMETRY_SCHEMA_VERSION = 1 as const
export const TELEMETRY_CLIENT = 'jadense-in-zotero' as const
export const TELEMETRY_ENDPOINT_PATH = '/api/extension/zotero/telemetry' as const
export const TELEMETRY_MAX_PAYLOAD_BYTES = 32 * 1024
export const TELEMETRY_MAX_EVENTS_PER_BATCH = 50
export const TELEMETRY_MAX_COUNT = 10_000
export const TELEMETRY_SAMPLE_INSTALL_ID = '00000000-0000-4000-8000-000000000000'

export const TELEMETRY_FEATURES = [
  'selection_translation',
  'outline_translation',
  'simple_reading_translation',
  'pdf_translation',
  'paper_chat',
  'figure_explanation',
  'paper_analysis',
  'reference_verification',
  'ocr',
  'classification',
  'item_management',
  'citation_lineage',
  'frontier_radar',
  'literature_sync',
] as const

export const TELEMETRY_OUTCOMES = ['success', 'error', 'cancelled', 'partial'] as const

export const TELEMETRY_MODES = [
  'ai_byok',
  'ai_jadense',
  'ai_subscription',
  'machine',
  'local',
  'cloud',
  'offline_demo',
  'online',
] as const

export const TELEMETRY_DURATION_BUCKETS = ['lt_1s', '1s_5s', '5s_30s', '30s_120s', 'gt_120s'] as const
export const TELEMETRY_OS_VALUES = ['windows', 'macos', 'linux', 'other'] as const
export const TELEMETRY_ARCH_VALUES = ['x64', 'arm64', 'other', 'unknown'] as const
export const TELEMETRY_OCR_ENGINES = ['local', 'jadense', 'cloud'] as const
export const TELEMETRY_TRANSLATION_KINDS = ['ai', 'machine'] as const
export const TELEMETRY_UI_LOCALES = ['zh-CN', 'en-US', 'zh-TW', 'ja-JP', 'ko-KR'] as const
export const TELEMETRY_DISPLAY_THEMES = ['system', 'light', 'dark'] as const

export type TelemetryFeature = (typeof TELEMETRY_FEATURES)[number]
export type TelemetryOutcome = (typeof TELEMETRY_OUTCOMES)[number]
export type TelemetryMode = (typeof TELEMETRY_MODES)[number]
export type TelemetryDurationBucket = (typeof TELEMETRY_DURATION_BUCKETS)[number]
export type TelemetryOs = (typeof TELEMETRY_OS_VALUES)[number]
export type TelemetryArch = (typeof TELEMETRY_ARCH_VALUES)[number]
export type TelemetryOcrEngine = (typeof TELEMETRY_OCR_ENGINES)[number]
export type TelemetryTranslationKind = (typeof TELEMETRY_TRANSLATION_KINDS)[number]
export type TelemetryUiLocale = (typeof TELEMETRY_UI_LOCALES)[number]
export type TelemetryDisplayTheme = (typeof TELEMETRY_DISPLAY_THEMES)[number]

export type TelemetryEnvironment = {
  pluginVersion: string
  zoteroVersion: string
  os: TelemetryOs
  arch: TelemetryArch
  uiLocale: TelemetryUiLocale
  displayTheme: TelemetryDisplayTheme
  engines: {
    ocrEngine: TelemetryOcrEngine
    localOcrReady: boolean
    pdfEngineReady: boolean
  }
  connections: {
    hasByok: boolean
    hasJadenseAccount: boolean
    hasSubscription: boolean
    selectionTranslationKind: TelemetryTranslationKind
    documentTranslationKind: TelemetryTranslationKind
  }
}

export type TelemetryHeartbeatEvent = {
  type: 'heartbeat'
  at: string
  day: string
}

export type TelemetryFeatureUsageEvent = {
  type: 'feature_usage'
  at: string
  feature: TelemetryFeature
  outcome: TelemetryOutcome
  mode?: TelemetryMode
  durationBucket?: TelemetryDurationBucket
  count: number
}

export type TelemetryErrorSummaryEvent = {
  type: 'error_summary'
  at: string
  feature: TelemetryFeature
  stage: string
  errorCode: string
  httpStatus?: number
  durationBucket?: TelemetryDurationBucket
  count: number
}

export type TelemetryEvent =
  | TelemetryHeartbeatEvent
  | TelemetryFeatureUsageEvent
  | TelemetryErrorSummaryEvent

export type TelemetryPayload = {
  schemaVersion: typeof TELEMETRY_SCHEMA_VERSION
  client: typeof TELEMETRY_CLIENT
  installId: string
  sentAt: string
  environment: TelemetryEnvironment
  events: TelemetryEvent[]
}

export type TelemetryFeatureRecordInput = {
  feature: TelemetryFeature
  outcome: TelemetryOutcome
  mode?: TelemetryMode
  elapsedMs?: number
  count?: number
}

export type TelemetryErrorRecordInput = {
  feature: TelemetryFeature
  stage?: string
  error?: unknown
  errorCode?: string
  httpStatus?: number
  elapsedMs?: number
  count?: number
}

const FEATURE_SET = new Set<string>(TELEMETRY_FEATURES)
const OUTCOME_SET = new Set<string>(TELEMETRY_OUTCOMES)
const MODE_SET = new Set<string>(TELEMETRY_MODES)
const BUCKET_SET = new Set<string>(TELEMETRY_DURATION_BUCKETS)
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const UTC_DAY = /^\d{4}-\d{2}-\d{2}$/
const SAFE_ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/
const SAFE_STAGE = /^[a-z][a-z0-9_]{0,47}$/

export function isUuidV4(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4.test(value)
}

export function isUtcDay(value: unknown): value is string {
  return typeof value === 'string' && UTC_DAY.test(value)
}

/** 截断到 UTC 分钟粒度，避免按精确毫秒关联用户阅读节奏。 */
export function truncateToUtcMinute(now: number | Date = Date.now()): string {
  const ms = now instanceof Date ? now.getTime() : now
  const valid = Number.isFinite(ms) ? ms : Date.now()
  const rounded = Math.floor(valid / 60_000) * 60_000
  return new Date(rounded).toISOString()
}

export function utcDayString(now: number | Date = Date.now()): string {
  const ms = now instanceof Date ? now.getTime() : now
  const valid = Number.isFinite(ms) ? ms : Date.now()
  return new Date(valid).toISOString().slice(0, 10)
}

export function toDurationBucket(elapsedMs: unknown): TelemetryDurationBucket | undefined {
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return undefined
  if (elapsedMs < 1_000) return 'lt_1s'
  if (elapsedMs < 5_000) return '1s_5s'
  if (elapsedMs < 30_000) return '5s_30s'
  if (elapsedMs < 120_000) return '30s_120s'
  return 'gt_120s'
}

export function normalizeOs(raw: unknown): TelemetryOs {
  if (typeof raw !== 'string') return 'other'
  const lower = raw.toLowerCase()
  if (lower.includes('win')) return 'windows'
  if (lower.includes('mac') || lower.includes('darwin')) return 'macos'
  if (lower.includes('linux') || lower.includes('x11')) return 'linux'
  return 'other'
}

export function normalizeArch(raw: unknown): TelemetryArch {
  if (typeof raw !== 'string') return 'unknown'
  const lower = raw.toLowerCase()
  if (lower.includes('arm64') || lower.includes('aarch64')) return 'arm64'
  if (lower.includes('x86_64') || lower.includes('x64') || lower.includes('amd64') || lower.includes('win64') || lower.includes('wow64')) return 'x64'
  if (lower.includes('x86') || lower.includes('i386') || lower.includes('i686') || lower.includes('win32')) return 'other'
  return 'unknown'
}

export function sanitizeVersion(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown'
  const match = /^\s*(\d+(?:\.\d+){1,3}(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)?)/i.exec(raw)
  return match ? match[1].slice(0, 32) : 'unknown'
}

export function sanitizeOcrEngine(raw: unknown): TelemetryOcrEngine {
  if (raw === 'local') return 'local'
  if (raw === 'jadense') return 'jadense'
  return 'cloud'
}

export function sanitizeEnvironment(input: {
  pluginVersion?: unknown
  zoteroVersion?: unknown
  os?: unknown
  arch?: unknown
  uiLocale?: unknown
  displayTheme?: unknown
  ocrEngine?: unknown
  localOcrReady?: unknown
  pdfEngineReady?: unknown
  hasByok?: unknown
  hasJadenseAccount?: unknown
  hasSubscription?: unknown
  selectionTranslationKind?: unknown
  documentTranslationKind?: unknown
}): TelemetryEnvironment {
  const uiLocale = TELEMETRY_UI_LOCALES.find(locale => locale === input.uiLocale) ?? 'zh-CN'
  const displayTheme: TelemetryDisplayTheme = input.displayTheme === 'light' || input.displayTheme === 'dark' ? input.displayTheme : 'system'
  const os: TelemetryOs = TELEMETRY_OS_VALUES.includes(input.os as TelemetryOs) ? input.os as TelemetryOs : normalizeOs(input.os)
  const arch: TelemetryArch = TELEMETRY_ARCH_VALUES.includes(input.arch as TelemetryArch) ? input.arch as TelemetryArch : normalizeArch(input.arch)
  return {
    pluginVersion: sanitizeVersion(input.pluginVersion),
    zoteroVersion: sanitizeVersion(input.zoteroVersion),
    os,
    arch,
    uiLocale,
    displayTheme,
    engines: {
      ocrEngine: sanitizeOcrEngine(input.ocrEngine),
      localOcrReady: input.localOcrReady === true,
      pdfEngineReady: input.pdfEngineReady === true,
    },
    connections: {
      hasByok: input.hasByok === true,
      hasJadenseAccount: input.hasJadenseAccount === true,
      hasSubscription: input.hasSubscription === true,
      selectionTranslationKind: input.selectionTranslationKind === 'machine' ? 'machine' : 'ai',
      documentTranslationKind: input.documentTranslationKind === 'machine' ? 'machine' : 'ai',
    },
  }
}

export function sanitizeStage(raw: unknown): string {
  if (typeof raw !== 'string') return 'unknown'
  const normalized = raw.trim().toLowerCase().replace(/-/g, '_')
  if (!SAFE_STAGE.test(normalized)) return 'unknown'
  if (normalized.startsWith('http') || normalized.startsWith('file')) return 'unknown'
  return normalized
}

export function sanitizeErrorCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const normalized = raw.trim().toUpperCase().replace(/-/g, '_')
  if (!SAFE_ERROR_CODE.test(normalized)) return undefined
  if (/^(?:SK_|EYJ|JDX_|BEARER_)/.test(normalized)) return undefined
  return normalized
}

export function sanitizeHttpStatus(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return undefined
  return raw >= 100 && raw <= 599 ? raw : undefined
}

/** 仅提取白名单错误码、安全阶段和 HTTP 状态码，绝不读取异常 message/stack/body。 */
export function extractSafeErrorFields(error: unknown): {
  errorCode: string
  httpStatus?: number
  stage?: string
} {
  try {
    const row = error && typeof error === 'object'
      ? error as {
          code?: unknown
          name?: unknown
          status?: unknown
          stage?: unknown
          cause?: { code?: unknown; status?: unknown; cause?: { code?: unknown } }
        }
      : undefined
    const rawCode = row?.code ?? row?.cause?.code ?? row?.cause?.cause?.code
    const directCode = sanitizeErrorCode(rawCode)
    const name = typeof row?.name === 'string' ? row.name : ''
    const mappedCode = directCode ?? (
      name === 'AbortError' ? 'ABORTED'
        : name === 'TimeoutError' ? 'TIMEOUT'
        : name === 'TypeError' ? 'NETWORK_ERROR'
        : name === 'SyntaxError' ? 'INVALID_RESPONSE'
        : name === 'JadenseApiError' ? 'JADENSE_API_ERROR'
        : name === 'ByokResponseError' ? 'BYOK_RESPONSE_ERROR'
        : name === 'CloudOCRError' ? 'CLOUD_OCR_ERROR'
        : 'UNKNOWN_ERROR'
    )
    const httpStatus = sanitizeHttpStatus(row?.status ?? row?.cause?.status)
    const stage = typeof row?.stage === 'string' ? sanitizeStage(row.stage) : undefined
    return {
      errorCode: mappedCode,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(stage && stage !== 'unknown' ? { stage } : {}),
    }
  } catch {
    return { errorCode: 'UNKNOWN_ERROR' }
  }
}

function clampCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return 1
  return Math.min(TELEMETRY_MAX_COUNT, Math.floor(value))
}

export function createHeartbeatEvent(now: number | Date = Date.now()): TelemetryHeartbeatEvent {
  return {
    type: 'heartbeat',
    at: truncateToUtcMinute(now),
    day: utcDayString(now),
  }
}

export function createFeatureUsageEvent(
  input: TelemetryFeatureRecordInput,
  now: number | Date = Date.now(),
): TelemetryFeatureUsageEvent | null {
  if (!FEATURE_SET.has(input.feature) || !OUTCOME_SET.has(input.outcome)) return null
  const mode = input.mode && MODE_SET.has(input.mode) ? input.mode : undefined
  const durationBucket = toDurationBucket(input.elapsedMs)
  return {
    type: 'feature_usage',
    at: truncateToUtcMinute(now),
    feature: input.feature,
    outcome: input.outcome,
    ...(mode ? { mode } : {}),
    ...(durationBucket ? { durationBucket } : {}),
    count: clampCount(input.count),
  }
}

export function createErrorSummaryEvent(
  input: TelemetryErrorRecordInput,
  now: number | Date = Date.now(),
): TelemetryErrorSummaryEvent | null {
  if (!FEATURE_SET.has(input.feature)) return null
  const extracted = input.error !== undefined ? extractSafeErrorFields(input.error) : { errorCode: 'UNKNOWN_ERROR' }
  const errorCode = sanitizeErrorCode(input.errorCode) ?? extracted.errorCode
  const stage = input.stage !== undefined ? sanitizeStage(input.stage) : (extracted.stage ?? 'unknown')
  const httpStatus = sanitizeHttpStatus(input.httpStatus) ?? extracted.httpStatus
  const durationBucket = toDurationBucket(input.elapsedMs)
  return {
    type: 'error_summary',
    at: truncateToUtcMinute(now),
    feature: input.feature,
    stage,
    errorCode,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(durationBucket ? { durationBucket } : {}),
    count: clampCount(input.count),
  }
}

export function sanitizeTelemetryEvent(event: TelemetryEvent): TelemetryEvent | null {
  if (!event || typeof event !== 'object') return null
  const at = Number.isFinite(Date.parse(event.at)) ? truncateToUtcMinute(Date.parse(event.at)) : truncateToUtcMinute()
  if (event.type === 'heartbeat') {
    if (!isUtcDay(event.day)) return null
    return { type: 'heartbeat', at, day: event.day }
  }
  if (event.type === 'feature_usage') {
    if (!FEATURE_SET.has(event.feature) || !OUTCOME_SET.has(event.outcome)) return null
    const mode = event.mode && MODE_SET.has(event.mode) ? event.mode : undefined
    const durationBucket = event.durationBucket && BUCKET_SET.has(event.durationBucket) ? event.durationBucket : undefined
    return {
      type: 'feature_usage',
      at,
      feature: event.feature,
      outcome: event.outcome,
      ...(mode ? { mode } : {}),
      ...(durationBucket ? { durationBucket } : {}),
      count: clampCount(event.count),
    }
  }
  if (event.type === 'error_summary') {
    if (!FEATURE_SET.has(event.feature)) return null
    const errorCode = sanitizeErrorCode(event.errorCode)
    if (!errorCode) return null
    const stage = sanitizeStage(event.stage)
    const httpStatus = sanitizeHttpStatus(event.httpStatus)
    const durationBucket = event.durationBucket && BUCKET_SET.has(event.durationBucket) ? event.durationBucket : undefined
    return {
      type: 'error_summary',
      at,
      feature: event.feature,
      stage,
      errorCode,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(durationBucket ? { durationBucket } : {}),
      count: clampCount(event.count),
    }
  }
  return null
}

export function buildTelemetryPayload(input: {
  installId: string
  environment: TelemetryEnvironment
  events: readonly TelemetryEvent[]
  now?: number | Date
}): TelemetryPayload {
  const safeEvents = input.events
    .map(sanitizeTelemetryEvent)
    .filter((event): event is TelemetryEvent => event !== null)
    .slice(0, TELEMETRY_MAX_EVENTS_PER_BATCH)
  return {
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    client: TELEMETRY_CLIENT,
    installId: isUuidV4(input.installId) ? input.installId : TELEMETRY_SAMPLE_INSTALL_ID,
    sentAt: truncateToUtcMinute(input.now),
    environment: sanitizeEnvironment({
      pluginVersion: input.environment.pluginVersion,
      zoteroVersion: input.environment.zoteroVersion,
      os: input.environment.os,
      arch: input.environment.arch,
      uiLocale: input.environment.uiLocale,
      displayTheme: input.environment.displayTheme,
      ocrEngine: input.environment.engines.ocrEngine,
      localOcrReady: input.environment.engines.localOcrReady,
      pdfEngineReady: input.environment.engines.pdfEngineReady,
      hasByok: input.environment.connections.hasByok,
      hasJadenseAccount: input.environment.connections.hasJadenseAccount,
      hasSubscription: input.environment.connections.hasSubscription,
      selectionTranslationKind: input.environment.connections.selectionTranslationKind,
      documentTranslationKind: input.environment.connections.documentTranslationKind,
    }),
    events: safeEvents,
  }
}

export function serializeTelemetryPayload(
  payload: TelemetryPayload,
  maxBytes = TELEMETRY_MAX_PAYLOAD_BYTES,
): { json: string; bytes: number; events: TelemetryEvent[] } | null {
  const encoder = new TextEncoder()
  const clean = buildTelemetryPayload({
    installId: payload.installId,
    environment: payload.environment,
    events: payload.events,
    now: Date.parse(payload.sentAt),
  })
  const events = [...clean.events]
  while (events.length > 0) {
    const json = JSON.stringify({ ...clean, events })
    const bytes = encoder.encode(json).length
    if (bytes <= maxBytes) return { json, bytes, events }
    events.pop()
  }
  return null
}
