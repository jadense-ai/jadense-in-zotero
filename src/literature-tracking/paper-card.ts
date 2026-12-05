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
  const detail = collapsible(doc, 'detail', t('文献详情', 'Paper details'), false), abstract = collapsible(doc, 'abstract', t('摘要', 'Abstract'), false), review = collapsible(doc, 'review', t('AI 评价', 'AI review'), false)
  detail.root.id=`lt-paper-detail-${id}`;detail.root.hidden=true
  const reviewView = createReviewView(doc); review.body.append(reviewView.root)
  const controls = el(doc, 'div', 'lt-actions')
  const read=actionIcon(button(doc,t('阅读','Read'),openDetails),'read')
  const save=actionIcon(button(doc,t('收藏','Save'),()=>actions.save(false)),'bookmark',t('收藏到 Zotero','Save to Zotero'))
  save.classList.add('lt-paper-save')
  const pdf=actionIcon(button(doc,t('保存 PDF','Save PDF'),()=>actions.save(true)),'import')
  const original=actionIcon(button(doc,t('查看原文','View original'),actions.original),'open')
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
      menu.setLabel(t(`${row.paper.title}的更多操作`,`More actions for ${row.paper.title}`))
      meta.textContent = `${row.paper.authors.join(' · ')||t('作者未提供','Authors unavailable')}${row.paper.journal?` · ${row.paper.journal}`:''}`
      const state=row.paper.oa??(row.paper.origins?'unknown':'open'),links=fullTexts(row.paper)
      oa.textContent=state==='open'?t('开放获取','Open access'):state==='closed'?t('非开放获取','Not open access'):t('OA 状态未知','OA status unknown')
      file.textContent=links.some(f=>f.kind==='pdf')?t('免费 PDF 链接','Free PDF link'):links.some(f=>f.kind==='html')?t('免费全文 · 未确认 PDF','Free full text · PDF unconfirmed'):t('尚未找到 PDF','PDF not found yet')
      pdf.disabled=importing||!links.some(link=>link.kind==='pdf')
      const rating = visibleScore(row, run.profile.review)
      value.textContent = rating ? `${rating.value}/10` : '';score.hidden=!rating
      const screening = rating?.source === 'jev' || rating?.source === 'ai-screening'
      score.title = rating ? screening ? t('研究兴趣相关性 · 初筛', 'Research relevance · Screening') : t('研究兴趣相关性 · AI 评价', 'Research relevance · AI review') : ''
      score.setAttribute('aria-label', rating ? `${rating.value}/10 · ${score.title}` : value.textContent)
      score.dataset.value = rating ? String(rating.value) : ''
      abstract.root.hidden = !row.paper.abstract; abstract.body.textContent = row.paper.abstract
      review.root.hidden = !run.profile.review || row.review === 'off'
      review.title.textContent = t('AI 评价', 'AI review')
      reviewView.update(row, run)
      receipts.replaceChildren(...row.imports.filter(receipt => receipt.error || receipt.itemID).map(receipt => el(doc, 'p', 'lt-muted', receipt.error || t(`已导入文库 ${receipt.libraryID}${receipt.pdf ? ' · PDF 已保存' : ''}`, `Imported to library ${receipt.libraryID}${receipt.pdf ? ' · PDF saved' : ''}`))))
    },
  }
}
