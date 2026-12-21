import { requestStageLabel, requestActivityText } from '@/chat/request-feedback'
/** PDF 对照翻译状态参数:集中计算徽章级别、单行摘要、详情行与进度,Reader 只套用结果。 */
import { pdfCoverageText, pdfFailureDetails } from './pdf-translation-policy'
import { translationSpeedText } from './translation-speed-settings'
import { uiText } from './ui-preferences'
import type { TranslationSnapshot } from '@/chat/translation-queue'
import type { PDFTranslationTask } from './pdf-translation-jobs'

export type PDFStatusKind = 'preparing' | 'working' | 'waiting' | 'interrupted' | 'cancelled' | 'partial' | 'error' | 'complete' | 'idle'
export type PDFStatusLed = 'busy' | 'warning' | 'error' | 'success' | 'muted'
/** 一次性瞬时提示:与现行"直接改写状态文本,下次 render 覆写"语义一致。 */
export type PDFStatusNotice = { text: string; tone: 'info' | 'error' }
export type PDFStatusInput = {
  task?: PDFTranslationTask
  windowError?: string
  notice?: PDFStatusNotice
  hasOutput?: boolean
  speed?: TranslationSnapshot | null
  now?: number
}
export type PDFStatusView = {
  kind: PDFStatusKind
  led: PDFStatusLed
  visible: boolean
  /** 徽章单行摘要:倒计时/恢复行优先,否则首行。 */
  label: string
  /** 浮层正文全部信息行。 */
  lines: string[]
  progress?: { value: number; max: number } | 'indeterminate'
  /** <details> 技术信息;空串表示无。 */
  details: string
  /** LED 呼吸动画开关(= 现行 is-working 语义)。 */
  working: boolean
}

const RECOVERY = /自动继续|自动恢复|automatically|continuing|等待翻译服务|Waiting for the translation service/u
const LEGACY_CHANGED_ERRORS = new Set([
  '原 PDF 或翻译配置已变化，请重新点击翻译按钮。',
  'The PDF or translation settings changed. Click Translate again.',
])

/** 只选择显式恢复按钮；兼容旧版固定错误文案，不据此授权执行或改写历史任务。 */
export function pdfTranslationNeedsRetranslation(task?: PDFTranslationTask): boolean {
  if (!task || !['error', 'partial', 'interrupted', 'cancelled'].includes(task.status)) return false
  if (task.blockedReason === 'configuration') return false
  return task.blockedReason === 'source' || LEGACY_CHANGED_ERRORS.has(task.error ?? '')
}

/** 与 Reader 状态条逐行对齐的文本组成;状态级别由最终呈现决定。 */
export function pdfTranslationStatusView(input: PDFStatusInput): PDFStatusView {
  const now = input.now ?? Date.now()
  if (input.notice?.text) {
    const failed = input.notice.tone === 'error'
    return { kind: failed ? 'error' : 'preparing', led: failed ? 'error' : 'busy', visible: true,
      label: input.notice.text, lines: [input.notice.text], details: '', working: !failed }
  }
  const task = input.task, windowError = input.windowError || ''
  if (!task) {
    return windowError
      ? { kind: 'error', led: 'error', visible: true, label: windowError.split('\n')[0], lines: windowError.split('\n').filter(Boolean), details: windowError, working: false }
      : { kind: 'idle', led: 'muted', visible: false, label: '', lines: [], details: '', working: false }
  }
  const busy = task.status === 'queued' || task.status === 'running' || task.status === 'waiting', hasOutput = Boolean(input.hasOutput)
  const needsRetranslation = pdfTranslationNeedsRetranslation(task)
  const taskError = task.blockedReason === 'configuration'
    ? uiText('pdf-translation-jobs.the-model-or-translation-service-changed-the')
    : needsRetranslation && LEGACY_CHANGED_ERRORS.has(task.error ?? '')
      ? uiText('pdf-translation-status.the-pdf-or-translation-settings-changed-click')
      : task.error
  const stages: Record<string, string> = { parse_missing: uiText('pdf-translation-status.building-pdf-layout-cache'), parse_invalid: uiText('pdf-translation-status.layout-cache-unavailable-parsing-pdf-again'), preparing_pdf: uiText('pdf-translation-status.checking-pdf-and-layout-cache'), finishing: uiText('pdf-translation-status.saving-completed-translations'), layout_cached: uiText('pdf-translation-status.reusing-pdf-layout'), queued: uiText('pdf-translation-status.waiting-for-another-pdf-task'), dependencies: uiText('pdf-translation-status.installing-pdf-translation-engine'), assets: uiText('pdf-translation-settings.preparing-models-and-fonts'), download: uiText('pdf-translation-settings.downloading-engine-package'), retry: uiText('pdf-translation-status.retrying-interrupted-download'), verify: uiText('pdf-translation-status.verifying-engine-package'), extract: uiText('pdf-translation-settings.extracting-engine'), check: uiText('pdf-translation-status.checking-engine-offline'), installed: uiText('pdf-translation-status.engine-installed'), parse: uiText('pdf-translation-status.parsing-pdf') }
  const stage = stages[task.stage] || (/translat/iu.test(task.stage) ? uiText('pdf-translation-status.translating-text') : /typeset|render|save|generate|write/iu.test(task.stage) ? uiText('pdf-translation-status.typesetting-translated-pdf') : uiText('pdf-translation-status.parsing-pdf-layout'))
  let text = windowError || taskError || (hasOutput ? task.skipped.length ? uiText('pdf-translation-status.pages-without-text-were-preserved', { value: task.skipped.map(i => i + 1).join(uiText('common.separator')) }) : '' : `${stage} · ${Math.round(task.percent)}%`)
  if (busy) text = task.stage === 'translation_repair' ? uiText('pdf-translation-status.filling-in-the-remaining-passages') : `${stage}…`
  if (busy && task.requestProgress) text = `${requestStageLabel(task.requestProgress.stage)} · ${Math.max(0, Math.floor((now - task.requestProgress.stageStartedAt) / 1000))}s · ${uiText('document-jobs.text-received')} ${task.requestProgress.receivedCharacters ?? 0}`
  if (task.status === 'interrupted') text = uiText('pdf-translation-status.previous-task-interrupted-retry-to-reuse-completed')
  if (task.status === 'interrupted' && task.legacy) text = uiText('pdf-translation-status.unfinished-legacy-task-retry-starts-the-new')
  let waitSeconds = 0, recovering = false
  if (busy) {
    const speed = input.speed ?? undefined
    if (task.total !== undefined) text += uiText('pdf-translation-status.passages-completed', { value: task.completed ?? 0, total: task.total })
    const retries = Object.values(task.retrying ?? {})
    waitSeconds = Math.ceil(Math.max(0, ...retries.map(row => row.until - now), task.status === 'waiting' ? (task.recovery?.nextAt ?? now) - now : 0, speed?.queued ? speed.waitMs : 0) / 1000)
    recovering = retries.length > 0 || task.status === 'waiting'
    if (task.status === 'waiting' && task.phase === 'render') text = uiText('pdf-translation-status.translations-are-saved-waiting-to-regenerate-the')
    if (recovering) text += '\n' + (waitSeconds > 0
      ? uiText('pdf-translation-status.the-service-is-busy-continuing-automatically-in', { waitSeconds })
      : uiText('pdf-translation-status.automatically-recovering-unfinished-work-no-action-needed'))
    else if (waitSeconds > 0) text += '\n' + uiText('pdf-translation-status.waiting-for-the-translation-service-continuing-in', { waitSeconds })
    if ((task.completed ?? task.artifact?.coverage?.translated ?? task.coverage?.translated ?? 0) > 0) text += '\n' + uiText('pdf-translation-status.completed-translations-are-saved-and-ready-to')
    if (task.requestProgress) { const activity = requestActivityText(task.requestProgress, now); if (activity) text += '\n' + activity }
  }
  if (task.stage === 'finishing' && busy) text = uiText('pdf-translation-status.saving-completed-translations')
  if (task.status === 'cancelled') text = (taskError ? taskError + '\n' : '') + uiText('pdf-translation-status.cancelled-retry-to-reuse-completed-segments')
  const coverageText = pdfCoverageText(task.artifact?.coverage ?? task.coverage)
  if (task.status === 'partial') text = uiText('pdf-translation-status.some-passages-remain-incomplete-translations-are-saved') + (taskError ? '\n' + taskError : '')
  if (needsRetranslation && taskError) text = windowError || taskError
  if (coverageText && !busy) text += (text ? '\n' : '') + coverageText
  const speed = busy ? input.speed : undefined
  const details = [windowError, taskError, pdfFailureDetails(task), speed ? translationSpeedText(speed) : ''].filter(Boolean).join('\n')
  const lines = text.split('\n').filter(Boolean)
  if (!lines.length) return { kind: 'idle', led: 'muted', visible: false, label: '', lines: [], details, working: false }
  const label = (busy ? lines.find(line => RECOVERY.test(line)) : undefined) || lines[0]
  const progress: PDFStatusView['progress'] = busy
    ? /translat/iu.test(task.stage) && task.total && task.completed !== undefined ? { value: task.completed, max: task.total } : 'indeterminate'
    : undefined
  let kind: PDFStatusKind, led: PDFStatusLed
  if (busy) { const waiting = recovering || waitSeconds > 0; kind = waiting ? 'waiting' : 'working'; led = waiting ? 'warning' : 'busy' }
  else if (task.status === 'interrupted') { kind = 'interrupted'; led = 'warning' }
  else if (task.status === 'cancelled') { kind = 'cancelled'; led = 'muted' }
  else if (task.status === 'partial') { kind = 'partial'; led = 'warning' }
  else if (task.status === 'error' || windowError) { kind = 'error'; led = 'error' }
  else if (task.status === 'complete') { kind = 'complete'; led = 'success' }
  else { kind = 'preparing'; led = 'busy' }
  return { kind, led, visible: true, label, lines, progress, details, working: busy }
}
