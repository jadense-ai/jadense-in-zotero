/** 今日优先活动运行，过去的结果仅显式查看；日期保留来源精度。 */
import { localDay, type Paper, type Run } from './model'
import { getUiLocale, uiText as t } from '@/zotero/ui-preferences'
export function todayRun(rows: Run[], now: Date) {
  return rows.find(row => row.status === 'running') ?? rows.find(row => { const date = new Date(row.started); return Number.isFinite(date.getTime()) && localDay(date) === localDay(now) })
}
export function runDate(started: string) {
  const date = new Date(started)
  return Number.isFinite(date.getTime()) ? date.toLocaleString(getUiLocale(), { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : t('presentation.date-unavailable')
}
export function statusLabel(status: Run['status']) {
  return { running: t('presentation.running'), complete: t('presentation.completed'), partial: t('presentation.partially-completed'), stopped: t('arxiv.stopped'), interrupted: t('presentation.interrupted'), failed: t('presentation.failed') }[status]
}
export function paperDate(paper: Paper) {
  const submitted = paper.dateKind === 'submitted' || !paper.origins
  return { label: paper.dateKind === 'indexed' ? t('presentation.indexed') : submitted ? t('presentation.submitted') : t('presentation.published'), value: paper.published?.slice(0, paper.datePrecision === 'year' ? 4 : paper.datePrecision === 'month' ? 7 : 10) || t('presentation.date-unavailable-2') }
}
