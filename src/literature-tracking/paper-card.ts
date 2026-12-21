/** 入选文献卡片：稳定 DOM 保留焦点与折叠状态；预评交给安全的固定栏目阅读组件。 */
import { createActionMenu } from './action-menu'
import { uiText as t } from '@/zotero/ui-preferences'
import { element as el, button } from './dialog'
import { sourceLabel, fullTexts } from './papers'
import { visibleScore, type Candidate, type Run } from './model'
import { createReviewView } from './review-view'
import { paperDate } from './presentation'
import { actionIcon } from '@/zotero/ui/controls'

/** 原生 Collapsible，摘要与评价各自拥有一个触发器和正文，不渲染额外节选。 */
function collapsible(doc: Document, kind: string, label: string, open: boolean) {
  const root = el(doc, 'details', 'lt-collapsible'), trigger = el(doc, 'summary'), title = el(doc, 'span', '', label)
  const arrow = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'), body = el(doc, kind === 'abstract' ? 'p' : 'div', 'lt-collapsible-body')
  arrow.setAttribute('class', 'lt-chevron'); arrow.setAttribute('viewBox', '0 0 24 24'); arrow.setAttribute('focusable', 'false')
  const path = doc.createElementNS(arrow.namespaceURI, 'path'); path.setAttribute('d', 'M6 9 12 15 18 9'); arrow.append(path)
  root.dataset.section = kind; root.open = open; arrow.setAttribute('aria-hidden', 'true')
  trigger.append(title, arrow); root.append(trigger, body)
  return { root, title, body }
}

export function createPaperCard(doc: Document, id: string, actions: { original(): void; save(download: boolean): void }) {
  const root = el(doc, 'article', 'lt-item'), line = el(doc, 'div', 'lt-item-title'), title = el(doc, 'h3')
  const score = el(doc, 'div', 'lt-score'), value = el(doc, 'strong'), meta = el(doc, 'div', 'lt-muted lt-item-meta')
  root.dataset.paperId = id
  const source=el(doc,'div','lt-item-source'),sourceText=el(doc,'span'),titleButton=button(doc,'',openDetails)
  title.append(titleButton);score.append(value);line.append(title);source.append(sourceText,score)
  const detail = collapsible(doc, 'detail', t('paper-card.paper-details'), false), abstract = collapsible(doc, 'abstract', t('paper-card.abstract'), false), review = collapsible(doc, 'review', t('dialog.ai-review-2'), false)
  detail.root.id=`lt-paper-detail-${id}`;detail.root.hidden=true
  const reviewView = createReviewView(doc); review.body.append(reviewView.root)
  const controls = el(doc, 'div', 'lt-actions')
  const read=actionIcon(button(doc,t('paper-card.read'),openDetails),'read')
  const save=actionIcon(button(doc,t('favorite-dialog.save'),()=>actions.save(false)),'bookmark',t('paper-card.save-to-zotero'))
  save.classList.add('lt-paper-save')
  const pdf=actionIcon(button(doc,t('paper-card.save-pdf'),()=>actions.save(true)),'import')
  const original=actionIcon(button(doc,t('current-paper.view-original'),actions.original),'open')
  const menu=createActionMenu(doc,[original,pdf])
  controls.append(read,save,menu.root)
  for(const trigger of [read,titleButton]){trigger.setAttribute('aria-controls',detail.root.id);trigger.setAttribute('aria-expanded','false')}
  function openDetails(){detail.root.hidden=false;detail.root.open=true;abstract.root.open=true;review.root.open=true;syncDetails()}
  // 详情仍在原位置阅读，但关闭后不留下第二个常驻入口；后台更新不重置展开或焦点。
  function syncDetails(){
    const restoreFocus=!detail.root.open&&detail.root.contains(doc.activeElement)
    detail.root.hidden=!detail.root.open
    for(const trigger of [read,titleButton])trigger.setAttribute('aria-expanded',String(detail.root.open))
    if(restoreFocus)read.focus()
  }
  detail.root.addEventListener('toggle',syncDetails)
  const access=el(doc,'div','lt-access-status'),oa=el(doc,'span'),file=el(doc,'span');access.append(oa,file)
  const excerpt = el(doc, 'p', 'lt-item-excerpt')
  const receipts = el(doc, 'div', 'lt-receipts')
  receipts.setAttribute('role','status');receipts.setAttribute('aria-live','polite')
  detail.body.append(access,abstract.root,review.root);root.append(source,line,meta,excerpt,controls,detail.root,receipts)
  return {
    root, destroy: () => menu.destroy(),
    update(row: Candidate, run: Run, importing: boolean) {
      save.disabled = pdf.disabled = importing
      titleButton.textContent = row.paper.title
      excerpt.textContent = row.reviewData?.relevance[0]?.reason || row.text?.match(/兴趣相关性[：:]([^\n]+)/)?.[1] || row.reviewData?.overview || row.text || ''; excerpt.hidden = !run.profile.review || !excerpt.textContent
      const date=paperDate(row.paper)
      sourceText.textContent=`${sourceLabel(row.paper)} · ${date.label} ${date.value}`
      menu.setLabel(t('paper-card.more-actions-for', { title: row.paper.title }))
      meta.textContent = `${row.paper.authors.join(' · ')||t('current-paper.authors-unavailable')}${row.paper.journal?` · ${row.paper.journal}`:''}`
      const state=row.paper.oa??(row.paper.origins?'unknown':'open'),links=fullTexts(row.paper)
      oa.textContent=state==='open'?t('paper-card.open-access'):state==='closed'?t('paper-card.not-open-access'):t('paper-card.oa-status-unknown')
      file.textContent=links.some(f=>f.kind==='pdf')?t('paper-card.free-pdf-link'):links.some(f=>f.kind==='html')?t('paper-card.free-full-text-pdf-unconfirmed'):t('paper-card.pdf-not-found-yet')
      pdf.disabled=importing||!links.some(link=>link.kind==='pdf')
      const rating = visibleScore(row, run.profile.review)
      value.textContent = rating ? `${rating.value}/10` : '';score.hidden=!rating
      const screening = rating?.source === 'jev' || rating?.source === 'ai-screening'
      score.title = rating ? screening ? t('paper-card.research-relevance-screening') : t('paper-card.research-relevance-ai-review') : ''
      score.setAttribute('aria-label', rating ? `${rating.value}/10 · ${score.title}` : value.textContent)
      score.dataset.value = rating ? String(rating.value) : ''
      abstract.root.hidden = !row.paper.abstract; abstract.body.textContent = row.paper.abstract
      review.root.hidden = !run.profile.review || row.review === 'off'
      review.title.textContent = t('dialog.ai-review-2')
      reviewView.update(row, run)
      receipts.replaceChildren(...row.imports.filter(receipt => receipt.error || receipt.itemID).map(receipt => el(doc, 'p', 'lt-muted', receipt.error || t('paper-card.imported-to-library', { libraryID: receipt.libraryID, value: receipt.pdf ? t('paper-card.pdf-saved') : '' }))))
    },
  }
}
