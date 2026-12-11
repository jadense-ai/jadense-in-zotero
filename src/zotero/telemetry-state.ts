/** 遥测偏好状态与只读匿名环境采集；严格默认关闭，绝不读取密码管理器或触发子进程。 */
import {
  buildTelemetryPayload,
  createErrorSummaryEvent,
  createFeatureUsageEvent,
  createHeartbeatEvent,
  isUtcDay,
  isUuidV4,
  normalizeArch,
  normalizeOs,
  sanitizeEnvironment,
  TELEMETRY_SAMPLE_INSTALL_ID,
  type TelemetryEnvironment,
  type TelemetryPayload,
} from '@/telemetry/schema'
import { credentialPointer } from './account-credential'
import { readByokMetadata } from './ai-settings'
import { ocrEngine } from './cloud-ocr-config'
import { PDF_ENGINE, pdfPlatform, pdfRuntimeRoot } from './pdf-translation-runtime'
import type { ZoteroLike } from './runtime'
import { trySettingsWrite } from './settings-save'
import { settingsPrefs } from './settings-store'
import { allSubscriptionPrefKeys } from './subscription-credential'
import { readTranslationInterface } from './translation-interface'
import { getUiLocale, readTheme } from './ui-preferences'

export const TELEMETRY_ENABLED_PREF = 'extensions.jadenseInZotero.telemetryEnabled'
export const TELEMETRY_INSTALL_ID_PREF = 'extensions.jadenseInZotero.telemetryInstallId'
export const TELEMETRY_LAST_HEARTBEAT_DAY_PREF = 'extensions.jadenseInZotero.telemetryLastHeartbeatDay'
const OCR_READY_PREF = 'extensions.jadenseInZotero.ocrReady'
const BASE_URL_PREF = 'extensions.jadenseInZotero.baseUrl'
const DEFAULT_TELEMETRY_BASE_URL = 'https://jadense.cn'

export type TelemetryStateHost = ZoteroLike & {
  __jadenseTelemetryPluginVersion?: string
  __jadenseTelemetryPdfReady?: boolean
}

type GeckoAppInfo = {
  Services?: { appinfo?: { OS?: string; XPCOMABI?: string } }
  ChromeUtils?: { importESModule(uri: string): { Services?: { appinfo?: { OS?: string; XPCOMABI?: string } } } }
}

/** 严格 Opt-in：缺失、非布尔或不可读时一律视为关闭。 */
export function readTelemetryEnabled(host: TelemetryStateHost | null | undefined): boolean {
  if (!host) return false
  try {
    return settingsPrefs(host)?.get(TELEMETRY_ENABLED_PREF, true) === true
  } catch {
    return false
  }
}

export function readTelemetryInstallId(host: TelemetryStateHost | null | undefined): string {
  if (!host) return ''
  try {
    const raw = settingsPrefs(host)?.get(TELEMETRY_INSTALL_ID_PREF, true)
    return isUuidV4(raw) ? raw : ''
  } catch {
    return ''
  }
}

export function readTelemetryLastHeartbeatDay(host: TelemetryStateHost | null | undefined): string {
  if (!host) return ''
  try {
    const raw = settingsPrefs(host)?.get(TELEMETRY_LAST_HEARTBEAT_DAY_PREF, true)
    return isUtcDay(raw) ? raw : ''
  } catch {
    return ''
  }
}

/** 关闭时原子清空匿名安装 ID 与心跳记录；重新开启时会重新生成全新随机 ID。 */
export function saveTelemetryEnabled(host: TelemetryStateHost | null | undefined, enabled: boolean): boolean | Promise<boolean> {
  const prefs = settingsPrefs(host)
  if (!prefs) return false
  const next = enabled === true
  if (!next) {
    return trySettingsWrite(() => prefs.setMany([
      { key: TELEMETRY_ENABLED_PREF, value: false, global: true },
      { key: TELEMETRY_INSTALL_ID_PREF, value: '', global: true },
      { key: TELEMETRY_LAST_HEARTBEAT_DAY_PREF, value: '', global: true },
    ]))
  }
  return trySettingsWrite(() => prefs.set(TELEMETRY_ENABLED_PREF, true, true))
}

/** 仅在明确开启改进计划时生成独立 UUID v4；关闭状态下绝不生成或写入。 */
export async function ensureTelemetryInstallId(
  host: TelemetryStateHost | null | undefined,
  randomUUID: () => string = () => (host?.getMainWindow?.()?.crypto ?? globalThis.crypto).randomUUID(),
): Promise<string | null> {
  if (!host || !readTelemetryEnabled(host)) return null
  const existing = readTelemetryInstallId(host)
  if (existing) return existing
  const prefs = settingsPrefs(host)
  if (!prefs) return null
  try {
    const generated = randomUUID()
    if (!isUuidV4(generated)) return null
    await Promise.resolve(prefs.set(TELEMETRY_INSTALL_ID_PREF, generated, true))
    return readTelemetryEnabled(host) && readTelemetryInstallId(host) === generated ? generated : null
  } catch {
    return null
  }
}

export async function saveTelemetryLastHeartbeatDay(host: TelemetryStateHost | null | undefined, day: string): Promise<boolean> {
  if (!host || !readTelemetryEnabled(host) || !isUtcDay(day)) return false
  const prefs = settingsPrefs(host)
  if (!prefs) return false
  return trySettingsWrite(() => prefs.set(TELEMETRY_LAST_HEARTBEAT_DAY_PREF, day, true))
}

export function observeTelemetryEnabled(
  host: TelemetryStateHost | null | undefined,
  onChange: (enabled: boolean) => void,
): () => void {
  const update = () => onChange(readTelemetryEnabled(host))
  update()
  const prefs = settingsPrefs(host)
  if (!prefs) return () => undefined
  try {
    const id = prefs.registerObserver(TELEMETRY_ENABLED_PREF, update, true)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      try { prefs.unregisterObserver?.(id) } catch { /* 卸载时可选监听无需阻断。 */ }
    }
  } catch {
    return () => undefined
  }
}

export function resolveTelemetryBaseUrl(host: TelemetryStateHost | null | undefined): string {
  try {
    const prefs = settingsPrefs(host)
    const raw = prefs?.get(BASE_URL_PREF) ?? prefs?.get(BASE_URL_PREF, true)
    const normalized = typeof raw === 'string' ? raw.trim().replace(/\/+$/g, '') : ''
    if (!normalized) return DEFAULT_TELEMETRY_BASE_URL
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(normalized)
      || normalized.toLowerCase() === 'https://staging.jadense.cn') {
      return normalized
    }
    return DEFAULT_TELEMETRY_BASE_URL
  } catch {
    return DEFAULT_TELEMETRY_BASE_URL
  }
}

function readCachedLocalOcrReady(host: TelemetryStateHost | null | undefined): boolean {
  if (!host) return false
  try {
    const raw = settingsPrefs(host)?.get(OCR_READY_PREF, true)
    if (typeof raw !== 'string' || !raw || raw === 'removed') return false
    const parsed = JSON.parse(raw) as { value?: { ready?: unknown; modelsReady?: unknown } } | null
    return parsed?.value?.ready === true && parsed.value.modelsReady === true
  } catch {
    return false
  }
}

function readHasByokConfigured(host: TelemetryStateHost | null | undefined): boolean {
  if (!host) return false
  try {
    const metadata = readByokMetadata(host)
    return metadata.providers.length > 0 && metadata.models.length > 0
  } catch {
    return false
  }
}

function readHasSubscriptionConfigured(host: TelemetryStateHost | null | undefined): boolean {
  if (!host) return false
  try {
    const prefs = settingsPrefs(host)
    return allSubscriptionPrefKeys().some(key => {
      const value = prefs?.get(key, true)
      return typeof value === 'string' && value.trim().length > 0
    })
  } catch {
    return false
  }
}

function detectPlatformSignals(host: TelemetryStateHost | null | undefined): { os: string; arch: string } {
  const win = host?.getMainWindow?.()
  const nav = win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : undefined)
  const gecko = (win ?? globalThis) as unknown as GeckoAppInfo
  let appInfo = gecko.Services?.appinfo
  if (!appInfo) {
    try {
      appInfo = gecko.ChromeUtils?.importESModule('resource://gre/modules/Services.sys.mjs')?.Services?.appinfo
    } catch { /* 测试或非 Gecko 预览环境没有 Services 模块。 */ }
  }
  const osSignal = [appInfo?.OS, nav?.platform, nav?.userAgent].filter(Boolean).join(' ')
  const archSignal = [appInfo?.XPCOMABI, nav?.userAgent, nav?.platform].filter(Boolean).join(' ')
  return { os: osSignal, arch: archSignal }
}

/** 轻量检查 PDF 版面引擎目录标记（纯 stat，不拉起 Python 子进程）。 */
export async function probeTelemetryPdfEngineReady(host: TelemetryStateHost | null | undefined): Promise<boolean> {
  if (!host) return false
  try {
    const { IOUtils, PathUtils } = pdfPlatform()
    if (!IOUtils?.exists || !PathUtils?.join || !PathUtils.profileDir) return false
    const ready = await IOUtils.exists(PathUtils.join(pdfRuntimeRoot(host), PDF_ENGINE))
    host.__jadenseTelemetryPdfReady = ready
    return ready
  } catch {
    return false
  }
}

export function collectTelemetryEnvironment(
  host: TelemetryStateHost | null | undefined,
  overrides: { pluginVersion?: string; pdfEngineReady?: boolean } = {},
): TelemetryEnvironment {
  const { os, arch } = detectPlatformSignals(host)
  let selectedOcr = 'local'
  let selectionKind = 'ai'
  let documentKind = 'ai'
  let hasAccount = false
  if (host) {
    try { selectedOcr = ocrEngine(host) } catch { /* 使用默认值。 */ }
    try { selectionKind = readTranslationInterface(host, 'selection').kind } catch { /* 使用默认值。 */ }
    try { documentKind = readTranslationInterface(host, 'document').kind } catch { /* 使用默认值。 */ }
    try { hasAccount = Boolean(credentialPointer(host)) } catch { /* 使用默认值。 */ }
  }
  return sanitizeEnvironment({
    pluginVersion: overrides.pluginVersion ?? host?.__jadenseTelemetryPluginVersion ?? 'unknown',
    zoteroVersion: host?.version ?? 'unknown',
    os: normalizeOs(os),
    arch: normalizeArch(arch),
    uiLocale: getUiLocale(),
    displayTheme: host ? readTheme(host) : 'system',
    ocrEngine: selectedOcr,
    localOcrReady: readCachedLocalOcrReady(host),
    pdfEngineReady: overrides.pdfEngineReady ?? host?.__jadenseTelemetryPdfReady ?? false,
    hasByok: readHasByokConfigured(host),
    hasJadenseAccount: hasAccount,
    hasSubscription: readHasSubscriptionConfigured(host),
    selectionTranslationKind: selectionKind,
    documentTranslationKind: documentKind,
  })
}

/** 生成“预览上报样本”展示的真实 JSON 结构；绝不写入偏好、绝不生成真实 ID、绝不发起网络请求。 */
export function buildTelemetrySamplePayload(
  host: TelemetryStateHost | null | undefined,
  options: { pluginVersion?: string; now?: number | Date } = {},
): TelemetryPayload {
  const now = options.now ?? Date.now()
  const enabled = readTelemetryEnabled(host)
  const existingId = enabled ? readTelemetryInstallId(host) : ''
  const environment = collectTelemetryEnvironment(host, { pluginVersion: options.pluginVersion })
  const events = [
    createHeartbeatEvent(now),
    createFeatureUsageEvent({
      feature: 'selection_translation',
      outcome: 'success',
      mode: environment.connections.selectionTranslationKind === 'machine' ? 'machine' : 'ai_byok',
      elapsedMs: 1_800,
      count: 2,
    }, now)!,
    createErrorSummaryEvent({
      feature: 'pdf_translation',
      stage: 'provider_failed',
      errorCode: 'RATE_LIMITED',
      httpStatus: 429,
      elapsedMs: 8_500,
      count: 1,
    }, now)!,
  ]
  return buildTelemetryPayload({
    installId: existingId || TELEMETRY_SAMPLE_INSTALL_ID,
    environment,
    events,
    now,
  })
}
