/** 档案专用多选：主题化浮层、可搜索来源和可访问的介绍卡片；只更新草稿。 */
import { UI_LANGUAGES } from '@/i18n/locale'
import { formatMessage } from '@/i18n/messages'
import { createChevron } from '@/zotero/ui/chevron'
import { uiText as t } from '@/zotero/ui-preferences'
import { sources, sourceGroups, sourceInfo, type SourceID, type SourceInfo } from './sources'
const el=<K extends keyof HTMLElementTagNameMap>(d: Document,k: K,c='',text='')=>{const e=d.createElementNS('http://www.w3.org/1999/xhtml',k) as HTMLElementTagNameMap[K];e.className=c;e.textContent=text;return e}
const btn=(d: Document,text: string,action: ()=>void,c='')=>{const b=el(d,'button',c,text);b.type='button';b.addEventListener('click',action);return b}
export function sourceIcon(doc: Document, source: SourceInfo) {
  const icon=el(doc,'span','lt-source-icon',source.icon);icon.setAttribute('aria-hidden','true')
  if(sourceInfo(source.id)){
    const image=el(doc,'img');image.alt='';image.decoding='async'
    image.addEventListener('load',()=>icon.replaceChildren(image))
    image.src=`chrome://jadense-in-zotero/content/source-icons/${source.id}.svg`
  }
  return icon
}
export function filterSources(catalog: SourceInfo[],query: string) {
  const q = query.trim().normalize('NFKC').toLowerCase()
  if (!q) return catalog.slice()
  // Keep a search useful when a user switches languages or pastes a field from another window.
  return catalog.filter(source => {
    const terms = [source.fields, source.description, source.types, sourceGroups[source.group]]
    const labels = UI_LANGUAGES.flatMap(({ value }) => terms.map(id => formatMessage(value, id)))
    return [source.id, source.name, ...labels].join(' ').normalize('NFKC').toLowerCase().includes(q)
  })
}
/** 浮层挂到所属 modal dialog 内，避免被 top layer 隔离或控件的滚动区域裁切。 */
export function createSourcePicker(doc: Document,dialog: HTMLDialogElement,initial: SourceID[],changed: (ids: SourceID[])=>void,catalog: SourceInfo[]=sources) {
  const root=el(doc,'div','lt-source-picker'),label=el(doc,'div','lt-source-label',t('source-picker.literature-sources')),trigger=btn(doc,'',()=>toggle(!opened),'lt-source-trigger')
  const uid=`lt-sources-${Math.random().toString(36).slice(2)}`;label.id=`${uid}-label`;trigger.setAttribute('aria-labelledby',label.id);trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',uid);trigger.setAttribute('aria-haspopup','dialog')
  const popup=el(doc,'div','lt-source-popup');popup.id=uid;popup.hidden=true;popup.setAttribute('role','dialog');popup.setAttribute('aria-label',t('source-picker.choose-literature-sources'))
  const top=el(doc,'div','lt-source-top'),search=el(doc,'input','lt-source-search');search.type='search';search.placeholder=t('source-picker.search-names-or-research-fields');search.setAttribute('aria-label',search.placeholder)
  const tools=el(doc,'div','lt-source-tools'),tabs=el(doc,'div','lt-source-tabs'),list=el(doc,'div','lt-source-list'),footer=el(doc,'div','lt-source-footer'),count=el(doc,'span')
  const selected=new Set(initial)
  let onlySelected=false,opened=false,hoverTimer: ReturnType<typeof setTimeout>|undefined,hideTimer: ReturnType<typeof setTimeout>|undefined,anchor: HTMLElement|undefined
  const card=el(doc,'div','lt-source-card');card.hidden=true;card.id=`${uid}-info`;card.setAttribute('role','tooltip')
  const all=btn(doc,t('source-picker.all'),()=>{onlySelected=false;renderList()}),chosen=btn(doc,t('source-picker.selected'),()=>{onlySelected=true;renderList()})
  const visible=()=>filterSources(catalog,search.value).filter(s=>!onlySelected||selected.has(s.id))
  const notify=()=>{changed([...selected]);renderSummary();renderList()}
  tabs.append(all,chosen);tools.append(tabs,btn(doc,t('source-picker.select-results'),()=>{visible().forEach(s=>selected.add(s.id));notify()}),btn(doc,t('source-picker.clear'),()=>{selected.clear();notify()}))
  top.append(search,tools);footer.append(count,btn(doc,t('source-picker.done'),()=>toggle(false),'lt-source-done'));popup.append(top,list,footer)
  root.append(label,trigger);dialog.append(popup,card)
  // Gecko chrome 的 modal 内固定浮层可能收到 wheel 却不执行默认滚动；只接管列表的纵向滚轮。
  list.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.shiftKey||!event.deltaY||list.scrollHeight<=list.clientHeight)return
    const style=doc.defaultView!.getComputedStyle(list)
    const lineHeight=parseFloat(style.lineHeight)||parseFloat(style.fontSize)*1.5
    const unit=event.deltaMode===1?lineHeight:event.deltaMode===2?list.clientHeight:1
    list.scrollTop+=event.deltaY*unit
    event.preventDefault();event.stopPropagation()
  },{passive:false})
  const hide=()=>{clearTimeout(hoverTimer);clearTimeout(hideTimer);card.hidden=true;anchor?.removeAttribute('aria-describedby');anchor=undefined}
  const laterHide=()=>{clearTimeout(hoverTimer);clearTimeout(hideTimer);hideTimer=setTimeout(hide,180)}
  const placeCard=()=>{
    if(!anchor||card.hidden)return
    const a=anchor.getBoundingClientRect(),w=doc.defaultView!,right=w.innerWidth-a.right-22,left=a.left-22,side=Math.max(right,left)>=240
    const width=side?Math.min(320,Math.max(right,left)):Math.min(320,w.innerWidth-24)
    card.style.width=`${width}px`;const h=card.getBoundingClientRect().height
    const x=side?(right>=left?a.right+10:a.left-width-10):Math.max(12,Math.min(a.left,w.innerWidth-width-12))
    let y=side?a.top:a.bottom+8;if(y+h>w.innerHeight-12)y=Math.max(12,a.top-h-8)
    card.style.left=`${x}px`;card.style.top=`${y}px`
  }
  const show=(s: SourceInfo,node: HTMLElement,immediate=false)=>{
    clearTimeout(hoverTimer);clearTimeout(hideTimer)
    const open=()=>{anchor?.removeAttribute('aria-describedby');anchor=node;node.setAttribute('aria-describedby',card.id)
      const heading=el(doc,'div','lt-source-card-heading');heading.append(sourceIcon(doc,s),el(doc,'strong','',s.name))
      card.replaceChildren(heading,el(doc,'p','',t(s.description)),el(doc,'div','lt-source-card-fields',t(s.fields)),el(doc,'div','lt-muted',t(s.types)),el(doc,'p','lt-source-access',t(s.availability)));card.hidden=false;placeCard()}
    if(immediate)open();else hoverTimer=setTimeout(open,300)
  }
  const attach=(node: HTMLElement,s: SourceInfo)=>{node.addEventListener('mouseenter',()=>show(s,node));node.addEventListener('mouseleave',laterHide);node.addEventListener('focus',()=>show(s,node,true));node.addEventListener('blur',laterHide)}
  card.addEventListener('mouseenter',()=>{clearTimeout(hideTimer)});card.addEventListener('mouseleave',laterHide)
  function renderSummary(){
    const selectedSources=catalog.filter(s=>selected.has(s.id));trigger.replaceChildren()
    const summary=el(doc,'span','lt-source-summary')
    for(const s of selectedSources.slice(0,2)){const chip=el(doc,'span','lt-source-chip');chip.append(sourceIcon(doc,s),el(doc,'span','',s.name));attach(chip,s);summary.append(chip)}
    if(selectedSources.length>2)summary.append(el(doc,'span','lt-source-more',t('source-picker.more', { value: selectedSources.length-2 })))
    if(!selectedSources.length)summary.append(el(doc,'span','lt-muted',t('source-picker.choose-sources')))
    const selectionCount=el(doc,'span','lt-source-count',t('source-picker.selected-2', { size: selected.size }));selectionCount.id=`${uid}-count`;trigger.setAttribute('aria-describedby',selectionCount.id)
    trigger.append(summary,selectionCount,createChevron(doc,'lt-source-chevron'))
    count.textContent=t('source-picker.sources-selected', { size: selected.size, length: catalog.length })
  }
  function renderList(){
    const focused=doc.activeElement as HTMLElement|null,focusID=focused?.dataset.sourceId
    hide();all.setAttribute('aria-pressed',String(!onlySelected));chosen.setAttribute('aria-pressed',String(onlySelected));list.replaceChildren()
    const rows=visible()
    for(let group=0;group<sourceGroups.length;group++){
      const members=rows.filter(s=>s.group===group);if(!members.length)continue
      list.append(el(doc,'div','lt-source-group',t(sourceGroups[group])))
      for(const s of members){
        const row=el(doc,'div','lt-source-row'),option=btn(doc,'',()=>{if(selected.has(s.id))selected.delete(s.id);else selected.add(s.id);notify()},'lt-source-option')
        option.dataset.sourceId=s.id;option.setAttribute('role','checkbox');option.setAttribute('aria-checked',String(selected.has(s.id)))
        const content=el(doc,'span','lt-source-option-copy');content.append(el(doc,'span','lt-source-name',s.name),el(doc,'span','lt-source-hint',t(s.fields)))
        const tick=el(doc,'span','lt-source-check',selected.has(s.id)?'✓':'');tick.setAttribute('aria-hidden','true');option.append(sourceIcon(doc,s),content,tick);attach(option,s)
        const info=btn(doc,'i',()=>show(s,info,true),'lt-source-info');info.setAttribute('aria-label',t('source-picker.about', { name: s.name }));attach(info,s)
        row.append(option,info);list.append(row)
      }
    }
    if(!rows.length)list.append(el(doc,'div','lt-source-empty',t('source-picker.no-matching-sources')))
    if(focusID)Array.from(list.querySelectorAll<HTMLElement>('[data-source-id]')).find(node=>node.dataset.sourceId===focusID)?.focus({preventScroll:true})
    position()
  }
  function position(){
    if(!opened)return
    const r=trigger.getBoundingClientRect(),w=doc.defaultView!,width=Math.min(Math.max(r.width,360),w.innerWidth-24),below=w.innerHeight-r.bottom-12,above=r.top-12,up=below<260&&above>below,height=Math.min(430,up?above:below)
    popup.style.width=`${width}px`;popup.style.maxHeight=`${Math.max(160,height)}px`;popup.style.left=`${Math.max(12,Math.min(r.left,w.innerWidth-width-12))}px`
    popup.style.top=up?`${Math.max(12,r.top-popup.getBoundingClientRect().height-6)}px`:`${r.bottom+6}px`
  }
  function toggle(value: boolean){opened=value;popup.hidden=!value;trigger.setAttribute('aria-expanded',String(value));hide();if(value){renderList();position();search.focus()}else trigger.focus({preventScroll:true})}
  search.addEventListener('input',renderList)
  const keyboard=(e: KeyboardEvent)=>{
    if(e.key==='Escape'&&(!card.hidden||opened)){e.preventDefault();e.stopPropagation();if(!card.hidden)hide();else toggle(false);return}
    if(!opened||!popup.contains(e.target as Node))return
    if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      if(e.target===search&&(e.key==='Home'||e.key==='End'))return
      const items=Array.from(list.querySelectorAll<HTMLButtonElement>('.lt-source-option'));if(!items.length)return
      const i=items.indexOf(doc.activeElement as HTMLButtonElement),next=e.key==='Home'?0:e.key==='End'?items.length-1:e.key==='ArrowDown'?(i+1)%items.length:(i-1+items.length)%items.length
      e.preventDefault();items[next].focus();items[next].scrollIntoView({block:'nearest'})
    }
  }
  const outside=(e: Event)=>{if(opened&&!popup.contains(e.target as Node)&&!card.contains(e.target as Node)&&!root.contains(e.target as Node)){opened=false;popup.hidden=true;trigger.setAttribute('aria-expanded','false');hide()}}
  const scroll=()=>{position();placeCard()}
  dialog.addEventListener('keydown',keyboard,true);doc.addEventListener('pointerdown',outside,true);doc.addEventListener('scroll',scroll,true);doc.defaultView?.addEventListener('resize',scroll)
  renderSummary();renderList()
  return {element:root,destroy(){hide();dialog.removeEventListener('keydown',keyboard,true);doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('scroll',scroll,true);doc.defaultView?.removeEventListener('resize',scroll);popup.remove();card.remove();root.remove()}}
}
