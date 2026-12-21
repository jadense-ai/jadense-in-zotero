/** 当前文献仅展示题录与筛选状态；摘要、评价正文归入选列表。 */
import { element as el, button } from './dialog'
import { uiText as t } from '@/zotero/ui-preferences'
import { sourceLabel, publicURL } from './papers'
import { paperDate } from './presentation'
import { visibleScore, type Run } from './model'
export function renderCurrentPaper(doc: Document, root: HTMLElement, run: Run, original: (url: string) => void) {
  const index = run.candidates.findIndex(row => row.paper.id === run.current), row = run.candidates[index]
  root.replaceChildren(); root.classList.toggle('lt-current-waiting', !row)
  if (!row) { root.append(el(doc, 'h2', '', t('current-paper.finding-papers')), el(doc, 'p', '', run.stage || t('current-paper.xiaoyu-is-looking-for-recent-research-in')), el(doc, 'span', 'discovery-current-hint', t('current-paper.candidates-will-be-screened-here-one-at'))); return }
  const heading = el(doc, 'div', 'discovery-current-heading'); heading.append(el(doc, 'span', '', t('current-paper.current-paper')), el(doc, 'span', '', `${index + 1} / ${run.candidates.length}`))
  const authors = el(doc, 'p', 'discovery-current-authors'); authors.append(el(doc, 'span', '', t('current-paper.authors')), doc.createTextNode(row.paper.authors.join(' · ') || t('current-paper.authors-unavailable')))
  const meta = el(doc, 'dl', 'discovery-current-metadata'), date = paperDate(row.paper)
  const field = (label: string, value: string, className = '') => { const part = el(doc, 'div', className); part.append(el(doc, 'dt', '', label), el(doc, 'dd', '', value)); meta.append(part) }
  field(t('current-paper.source'), sourceLabel(row.paper)); field(date.label, date.value)
  field(t('current-paper.journal-conference'), row.paper.journal || (row.paper.itemType === 'preprint' || row.paper.dateKind === 'submitted' || !row.paper.origins ? t('current-paper.preprint-no-journal-yet') : t('current-paper.journal-unavailable')), 'discovery-current-venue')
  const footer = el(doc, 'div', 'discovery-current-footer'), state = el(doc, 'span', 'discovery-decision-label'); state.dataset.decision = row.decision
  state.textContent = row.decision === 'accepted' ? t('current-paper.selected') : row.decision === 'rejected' ? t('current-paper.not-selected') : row.decision === 'failed' ? t('current-paper.screening-failed') : run.status === 'running' ? t('current-paper.screening') : t('current-paper.screening-incomplete')
  if (row.decision === 'failed') state.title = row.error ?? ''; footer.append(state)
  const score = visibleScore(row, run.profile.review)
  if (score) footer.append(el(doc, 'span', 'discovery-current-score', t('current-paper.relevance-10', { value: score.value })))
  if (run.profile.review && row.decision === 'accepted' && !['off', 'complete'].includes(row.review)) footer.append(el(doc, 'span', 'discovery-review-state', row.review === 'pending' && run.status === 'running' ? t('current-paper.ai-reviewing') : t('current-paper.ai-review-incomplete')))
  if (publicURL(row.paper.url)) footer.append(button(doc, t('current-paper.view-original'), () => original(row.paper.url)))
  root.append(heading, el(doc, 'h2', '', row.paper.title || t('current-paper.title-unavailable')), authors, meta, footer)
}
