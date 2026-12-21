import { settingsPrefs } from "./settings-store"
/** PDF 翻译范围及成果投影；设置、任务和阅读器共用，不依赖 Provider。 */
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

export type PDFTranslationMode = 'concise' | 'full'
export type PDFCoverage = { total: number; translated: number; failed: number; preserved: number; failedPages: number[] }
export type PDFArtifact = { revision: string; pages: number; skipped: number[]; coverage?: PDFCoverage }
const modeKey = 'extensions.jadenseInZotero.pdfTranslationMode'
export function readPDFTranslationMode(host: ZoteroLike): PDFTranslationMode { return settingsPrefs(host)?.get(modeKey, true) === 'full' ? 'full' : 'concise' }
export function savePDFTranslationMode(host: ZoteroLike, value: PDFTranslationMode) { return settingsPrefs(host)?.set(modeKey, value, true) }
export function pdfModeLabel(mode: PDFTranslationMode) { return mode === 'full' ? uiText('pdf-translation-policy.full-translation') : uiText('pdf-translation-policy.concise-translation') }

/** 可选统计损坏只丢弃统计，不影响有效文件读取。 */
export function readPDFCoverage(value: unknown): PDFCoverage | undefined {
  const row = value as PDFCoverage | undefined
  if (!row || ![row.total, row.translated, row.failed, row.preserved].every(n => Number.isSafeInteger(n) && n >= 0)) return
  return { total: row.total, translated: row.translated, failed: row.failed, preserved: row.preserved,
    failedPages: Array.isArray(row.failedPages) ? row.failedPages.filter(n => Number.isSafeInteger(n) && n >= 0) : [] }
}
export function pdfCoverageText(coverage?: PDFCoverage) {
  if (!coverage) return ''
  const { translated, failed, preserved, failedPages } = coverage
  return uiText('pdf-translation-policy.translated-untranslated-original-retained-preserved-by-scope', { translated, failed, preserved })
    + (failedPages.length ? uiText('pdf-translation-policy.incomplete-pages', { failedPages: failedPages.map(n => n + 1).join(uiText('common.separator')) }) : '')
}

/** 恢复过程按事件累计，明确区别于最终覆盖；诊断关闭时仍能凭任务编号定位。 */
export function pdfFailureDetails(task: { id: string; status: string; diagnosticId?: string; failureCounts?: Record<string, number> }) {
  if (!['partial', 'error', 'interrupted', 'waiting'].includes(task.status)) return ''
  const labels: Record<string, string> = {
    OUTPUT_FAILED: uiText('pdf-translation-policy.model-batch-failed'),
    PLACEHOLDER_MISMATCH: uiText('pdf-translation-policy.formula-or-formatting-mismatch'),
    MISSING_ID: uiText('pdf-translation-policy.missing-passages'),
    INVALID_OUTPUT: uiText('pdf-translation-policy.incomplete-after-repair'),
    INVALID_JSON: uiText('pdf-translation-policy.unreadable-response-format'),
    LAYOUT_MAPPING: uiText('pdf-translation-policy.layout-mapping-failed'),
  }
  const counts = Object.entries(task.failureCounts ?? {}).filter(([code, count]) => /^[A-Z][A-Z0-9_]{0,79}$/u.test(code) && Number.isSafeInteger(count) && count > 0)
  return [uiText('pdf-translation-policy.task-id') + task.id,
    typeof task.diagnosticId === 'string' && task.diagnosticId ? uiText('pdf-translation-policy.diagnostic-id') + task.diagnosticId : '',
    counts.length ? uiText('pdf-translation-policy.recovery-records-including-repeated-attempts-not-final') + counts.map(([code, count]) => `${labels[code] ?? code} [${code}] ${count}`).join('；') : '',
  ].filter(Boolean).join('\n')
}

/** 未确认请求不由 PDF 层重放；服务级故障停止派发，但允许本地生成部分成果。 */
export function pdfProviderFailure(error: unknown) {
  const value = error as { code?: unknown; status?: unknown }
  const code = typeof value?.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/u.test(value.code) ? value.code : 'PROVIDER_FAILED'
  const status = typeof value?.status === 'number' ? value.status : undefined
  const local = ['TRANSLATION_TIMEOUT', 'RECOVERY_PENDING', 'STREAM_EARLY_EOF', 'EMPTY_TRANSLATION', 'OUTPUT_TRUNCATED', 'OUTPUT_EMPTY', 'STREAM_INCOMPLETE', 'OUTPUT_RESOURCES_CHANGED', 'OUTPUT_PARTIAL', 'OUTPUT_FAILED', 'OUTPUT_CANCELLED'].includes(code)
  return { code, status, stop: !local || status === 401 || status === 402 || status === 403 || status === 429 || (status !== undefined && status >= 500) }
}
