/** 今日优先活动运行，过去的结果仅显式查看；日期保留来源精度。 */
import { localDay, type Paper, type Run } from './model'
import { getUiLocale, uiText as t } from '@/zotero/ui-preferences'
export function todayRun(rows: Run[], now: Date) {
  return rows.find(row => row.status === 'running') ?? rows.find(row => { const date = new Date(row.started); return Number.isFinite(date.getTime()) && localDay(date) === localDay(now) })
}
export function runDate(started: string) {
  const date = new Date(started)
  return Number.isFinite(date.getTime()) ? date.toLocaleString(getUiLocale(), { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : t('日期未记录', 'Date unavailable')
}
export function statusLabel(status: Run['status']) {
  return { running: t('运行中', 'Running'), complete: t('已完成', 'Completed'), partial: t('部分完成', 'Partially completed'), stopped: t('已停止', 'Stopped'), interrupted: t('已中断', 'Interrupted'), failed: t('运行失败', 'Failed') }[status]
}
export function paperDate(paper: Paper) {
  const submitted = paper.dateKind === 'submitted' || !paper.origins
  return { label: paper.dateKind === 'indexed' ? t('收录时间', 'Indexed') : submitted ? t('提交时间', 'Submitted') : t('发表时间', 'Published'), value: paper.published?.slice(0, paper.datePrecision === 'year' ? 4 : paper.datePrecision === 'month' ? 7 : 10) || t('日期未提供', 'Date unavailable') }
}
