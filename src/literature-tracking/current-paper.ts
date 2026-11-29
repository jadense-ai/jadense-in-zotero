/** 当前文献仅展示题录与筛选状态；摘要、评价正文归入选列表。 */
import { element as el, button } from './dialog'
import { uiText as t } from '@/zotero/ui-preferences'
import { sourceLabel, publicURL } from './papers'
import { paperDate } from './presentation'
import { visibleScore, type Run } from './model'
export function renderCurrentPaper(doc: Document, root: HTMLElement, run: Run, original: (url: string) => void) {
  const index = run.candidates.findIndex(row => row.paper.id === run.current), row = run.candidates[index]
  root.replaceChildren(); root.classList.toggle('lt-current-waiting', !row)
  if (!row) { root.append(el(doc, 'h2', '', t('正在寻找文献', 'Finding papers')), el(doc, 'p', '', run.stage || t('小玉正在从你选择的来源中寻找近期研究。', 'Xiaoyu is looking for recent research in your selected sources.')), el(doc, 'span', 'discovery-current-hint', t('找到候选后，会在这里逐篇筛选。', 'Candidates will be screened here one at a time.'))); return }
  const heading = el(doc, 'div', 'discovery-current-heading'); heading.append(el(doc, 'span', '', t('当前文献', 'Current paper')), el(doc, 'span', '', `${index + 1} / ${run.candidates.length}`))
  const authors = el(doc, 'p', 'discovery-current-authors'); authors.append(el(doc, 'span', '', t('作者', 'Authors')), doc.createTextNode(row.paper.authors.join(' · ') || t('作者未提供', 'Authors unavailable')))
  const meta = el(doc, 'dl', 'discovery-current-metadata'), date = paperDate(row.paper)
  const field = (label: string, value: string, className = '') => { const part = el(doc, 'div', className); part.append(el(doc, 'dt', '', label), el(doc, 'dd', '', value)); meta.append(part) }
  field(t('来源', 'Source'), sourceLabel(row.paper)); field(date.label, date.value)
  field(t('期刊 / 会议', 'Journal / conference'), row.paper.journal || (row.paper.itemType === 'preprint' || row.paper.dateKind === 'submitted' || !row.paper.origins ? t('预印本 · 暂无期刊信息', 'Preprint · No journal yet') : t('期刊信息未提供', 'Journal unavailable')), 'discovery-current-venue')
  const footer = el(doc, 'div', 'discovery-current-footer'), state = el(doc, 'span', 'discovery-decision-label'); state.dataset.decision = row.decision
  state.textContent = row.decision === 'accepted' ? t('已入选', 'Selected') : row.decision === 'rejected' ? t('未入选', 'Not selected') : row.decision === 'failed' ? t('判断失败', 'Screening failed') : run.status === 'running' ? t('判断中', 'Screening') : t('未完成判断', 'Screening incomplete')
  if (row.decision === 'failed') state.title = row.error ?? ''; footer.append(state)
  const score = visibleScore(row, run.profile.review)
  if (score) footer.append(el(doc, 'span', 'discovery-current-score', t(`相关性 ${score.value} / 10`, `Relevance ${score.value} / 10`)))
  if (run.profile.review && row.decision === 'accepted' && !['off', 'complete'].includes(row.review)) footer.append(el(doc, 'span', 'discovery-review-state', row.review === 'pending' && run.status === 'running' ? t('AI 评价中', 'AI reviewing') : t('AI 评价未完成', 'AI review incomplete')))
  if (publicURL(row.paper.url)) footer.append(button(doc, t('查看原文', 'View original'), () => original(row.paper.url)))
  root.append(heading, el(doc, 'h2', '', row.paper.title || t('未提供题名', 'Title unavailable')), authors, meta, footer)
}
