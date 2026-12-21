/** Manager 发现页短操作浮层；Reader 菜单带 PDF 选区与宽度切换规则，不适用于此宿主。 */
import { element as el, button } from './dialog'
import { uiText as t } from '@/zotero/ui-preferences'

export function createActionMenu(doc: Document, items: HTMLButtonElement[]) {
  const root = el(doc, 'div', 'lt-menu-anchor'), toggle = button(doc, t('action-menu.more'), () => setOpen(popup.hidden)), popup = el(doc, 'div', 'lt-action-menu')
  toggle.setAttribute('aria-label', toggle.textContent!); toggle.setAttribute('aria-haspopup', 'menu'); toggle.setAttribute('aria-expanded', 'false')
  toggle.title=toggle.textContent!;toggle.textContent = ''; const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');svg.setAttribute('focusable','false')
  for (const x of [5, 12, 19]) { const c = doc.createElementNS(svg.namespaceURI, 'circle'); c.setAttribute('cx', String(x)); c.setAttribute('cy', '12'); c.setAttribute('r', '1.5'); svg.append(c) }
  toggle.append(svg); popup.hidden = true; popup.setAttribute('role', 'menu')
  // 先关闭菜单并恢复触发器焦点，再打开目标弹窗；取消弹窗不会把焦点交回隐藏的菜单项。
  for (const item of items) { item.setAttribute('role', 'menuitem'); item.addEventListener('click', () => setOpen(false), {capture:true}); popup.append(item) }
  root.append(toggle, popup)
  function setOpen(open: boolean) {
    const restoreFocus=!open&&popup.contains(doc.activeElement)
    popup.hidden = !open; toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      const a = toggle.getBoundingClientRect(), b = popup.getBoundingClientRect(), win = doc.defaultView
      popup.style.left = `${Math.max(8, Math.min(a.right - b.width, (win?.innerWidth ?? 800) - b.width - 8))}px`
      popup.style.top = `${Math.max(8, Math.min(a.bottom + 6, (win?.innerHeight ?? 600) - b.height - 8))}px`
      items.find(item => !item.disabled)?.focus()
    } else if (restoreFocus) toggle.focus()
  }
  const outside = (event: Event) => { if (!root.contains(event.target as Node)) setOpen(false) }
  const key = (event: KeyboardEvent) => {
    if (popup.hidden) return
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); setOpen(false); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); const enabled = items.filter(item => !item.disabled), index = enabled.indexOf(doc.activeElement as HTMLButtonElement)
    enabled[event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]?.focus()
  }
  doc.addEventListener('pointerdown', outside); root.addEventListener('keydown', key)
  return { root, setLabel(label: string){toggle.title=label;toggle.setAttribute('aria-label',label)}, close: () => setOpen(false), destroy() { doc.removeEventListener('pointerdown', outside); root.removeEventListener('keydown', key); root.remove() } }
}

export const actionMenuStyles = `.lt-menu-anchor{display:inline-flex}.lt-menu-anchor>button{min-width:36px}.lt-menu-anchor>button svg{width:16px;height:16px;fill:currentColor}.lt-action-menu{position:fixed;z-index:2000;min-width:180px;max-width:calc(100vw - 16px);padding:4px;border:1px solid var(--jdx-line);border-radius:8px;background:var(--jdx-surface);box-shadow:var(--jdx-popup-shadow)}.lt-action-menu:not([hidden]){display:flex;flex-direction:column;gap:2px}.lt-action-menu .lt-button{text-align:left;justify-content:flex-start;min-height:36px;border:0;border-radius:4px;background:transparent}.lt-action-menu .lt-button:hover{background:var(--jdx-subtle)}.lt-action-menu .jdx-icon-action::before{order:1;margin-left:auto;width:16px;height:16px}`
