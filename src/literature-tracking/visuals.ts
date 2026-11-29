/** 原生 SVG 扫描台：复用 Web 几何，只有真实 current 变化才换纸，隐藏页面停止装饰动效。 */
import { welcomeMarkup, sceneMarkup } from './visual-markup'

function parse(doc: Document, markup: string) {
  const parser = new doc.defaultView!.DOMParser()
  return doc.importNode(parser.parseFromString(markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replaceAll('var(--primary)', 'var(--jdx-green)'), 'image/svg+xml').documentElement, true) as unknown as SVGSVGElement
}

/** 每个窗口/页面实例隔离渐变 ID，不读取外部文本或资源。 */
export function createWelcome(doc: Document) {
  const uid = `lt-welcome-${Math.random().toString(36).slice(2)}`
  return parse(doc, welcomeMarkup.replaceAll('lt-discovery-welcome', uid))
}

export function createScene(doc: Document) {
  const root = parse(doc, sceneMarkup)
  const template = root.querySelector('.discovery-paper-sheet')!.parentElement!
  const laser = root.querySelector('.discovery-companion > .discovery-laser')!
  template.remove(); laser.remove()
  let current = '', paper: Element | undefined, entryTimer: ReturnType<typeof setTimeout> | undefined
  return { root, update(id: string | undefined, running: boolean, scanning: boolean) {
    root.dataset.running = String(running)
    root.dataset.scanning = String(running && scanning && !!id)
    if ((id ?? '') === current) return
    clearTimeout(entryTimer)
    const prior = current
    current = id ?? ''; paper?.remove(); laser.remove()
    if (!id) return
    paper = template.cloneNode(true) as Element
    const sheet = paper.querySelector<SVGElement>('.discovery-paper-sheet')!
    sheet.dataset.paperId = id; sheet.dataset.entry = prior ? 'replace' : 'enter'
    root.append(paper); root.querySelector('.discovery-companion')!.append(laser)
    // Gecko 可暂缓后台 chrome 文档的 CSS 时间线；入场结束必须有可见静态纸张。
    entryTimer = setTimeout(() => { sheet.style.animation = 'none'; sheet.style.transform = 'translateY(0)' }, 360)
  }, destroy() { clearTimeout(entryTimer) } }
}

/** IntersectionObserver 同时处理屏外和隐藏的 Manager 页面；降级只影响装饰。 */
export function observeMotion(doc: Document, nodes: SVGSVGElement[]) {
  const win = doc.defaultView!
  const chromeWindow = doc.documentElement.id === 'jadense-manager-document'
  const native = win as Window & { windowState?: number; STATE_MINIMIZED?: number }
  const visible = new Set<Element>()
  const media = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  // Gecko chrome 文档的 hidden 固定为 true；改用原生最小化状态、实际布局与滚动视口。
  const sync = () => nodes.forEach(node => {
    const bounds = node.getBoundingClientRect()
    const shown = chromeWindow ? bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < win.innerHeight && !(typeof native.windowState === 'number' && native.windowState === native.STATE_MINIMIZED) : !doc.hidden && visible.has(node)
    node.dataset.motionVisible = String(shown && !media?.matches)
  })
  const observer = win.IntersectionObserver ? new win.IntersectionObserver(entries => {
    entries.forEach(entry => { if (entry.isIntersecting) visible.add(entry.target); else visible.delete(entry.target) }); sync()
  }) : undefined
  nodes.forEach(node => { if (observer) observer.observe(node); else visible.add(node) })
  const hiddenObserver = new win.MutationObserver(sync)
  hiddenObserver.observe(doc.body, { attributes: true, subtree: true, attributeFilter: ['hidden'] })
  doc.addEventListener('visibilitychange', sync); doc.addEventListener('scroll', sync, true); win.addEventListener('resize', sync); win.addEventListener('sizemodechange', sync); media?.addEventListener('change', sync); sync()
  return () => { observer?.disconnect(); hiddenObserver.disconnect(); doc.removeEventListener('visibilitychange', sync); doc.removeEventListener('scroll', sync, true); win.removeEventListener('resize', sync); win.removeEventListener('sizemodechange', sync); media?.removeEventListener('change', sync) }
}
