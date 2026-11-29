/** 检索模式帮助：对齐 Web HelpTooltip，浮层留在原生 dialog 的 top layer 内，不占表单行高。 */
import { element } from '@/zotero/ui/controls'

export function createModeHelp(doc: Document, dialog: HTMLDialogElement) {
  const card=element(doc,'div','lt-mode-card')
  card.id=`lt-mode-help-${Math.random().toString(36).slice(2)}`;card.hidden=true;card.setAttribute('role','tooltip');dialog.append(card)
  let anchor: HTMLButtonElement|undefined,clicked=false,showTimer: ReturnType<typeof setTimeout>|undefined,hideTimer: ReturnType<typeof setTimeout>|undefined
  const clearTimers=()=>{clearTimeout(showTimer);clearTimeout(hideTimer)}
  const hide=()=>{clearTimers();card.hidden=true;anchor?.removeAttribute('aria-describedby');anchor?.setAttribute('aria-expanded','false');anchor=undefined;clicked=false}
  const place=()=>{
    if(!anchor||card.hidden)return
    const view=doc.defaultView!,a=anchor.getBoundingClientRect(),r=card.getBoundingClientRect()
    card.style.left=`${Math.max(12,Math.min(a.left+(a.width-r.width)/2,view.innerWidth-r.width-12))}px`
    card.style.top=`${Math.max(12,Math.min(a.bottom+8+r.height<=view.innerHeight-12?a.bottom+8:a.top-r.height-8,view.innerHeight-r.height-12))}px`
  }
  const laterHide=()=>{clearTimers();hideTimer=setTimeout(hide,180)}
  card.addEventListener('mouseenter',clearTimers);card.addEventListener('mouseleave',laterHide)
  const outside=(event: Event)=>{if(!card.contains(event.target as Node)&&!anchor?.contains(event.target as Node))hide()}
  const keyboard=(event: KeyboardEvent)=>{if(event.key==='Escape'&&!card.hidden){hide();event.preventDefault();event.stopImmediatePropagation()}}
  const scroll=(event: Event)=>{if(!card.contains(event.target as Node))hide()}
  dialog.addEventListener('keydown',keyboard,true);doc.addEventListener('pointerdown',outside,true);doc.addEventListener('scroll',scroll,true);doc.defaultView?.addEventListener('resize',place)
  return {
    /** 每种模式使用独立按钮与本地化文案，共用一个说明层，首次点击保留已由悬停/聚焦打开的卡片。 */
    create(label: string, heading: string, text: string) {
      const trigger=element(doc,'button','lt-mode-help');trigger.type='button';trigger.setAttribute('aria-label',label);trigger.setAttribute('aria-expanded','false')
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false')
      const circle=doc.createElementNS(svg.namespaceURI,'circle');circle.setAttribute('cx','12');circle.setAttribute('cy','12');circle.setAttribute('r','10')
      const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d','M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3m.08 4h.01');svg.append(circle,path);trigger.append(svg)
      const show=()=>{clearTimers();if(anchor!==trigger){hide();anchor=trigger}card.replaceChildren(element(doc,'strong','',heading),element(doc,'p','',text));trigger.setAttribute('aria-describedby',card.id);trigger.setAttribute('aria-expanded','true');card.hidden=false;place()}
      trigger.addEventListener('mouseenter',()=>{clearTimers();showTimer=setTimeout(show,300)})
      trigger.addEventListener('mouseleave',laterHide);trigger.addEventListener('focus',show);trigger.addEventListener('blur',hide)
      trigger.addEventListener('pointerdown',event=>event.preventDefault())
      trigger.addEventListener('click',()=>{if(anchor===trigger&&clicked)hide();else{show();clicked=true}})
      return trigger
    },
    destroy(){hide();dialog.removeEventListener('keydown',keyboard,true);doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('scroll',scroll,true);doc.defaultView?.removeEventListener('resize',place);card.remove()},
  }
}
