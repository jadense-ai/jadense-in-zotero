/** 插件专属 PDF.js 视图；只接收父控制器给出的本地 PDF 字节，不接受窗口消息/URL。 */
/* global URL, Blob, Worker, document, window, HTMLCanvasElement, ResizeObserver, cancelAnimationFrame, requestAnimationFrame */
import * as pdfjs from './pdf.mjs'
import { EventBus, PDFViewer, PDFLinkService, PDFFindController } from './pdf_viewer.mjs'
import { PDFThemeBlender } from './theme.mjs'

const container = document.getElementById('viewerContainer')
const eventBus = new EventBus()
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 })
const findController = new PDFFindController({ eventBus, linkService })
const viewer = new PDFViewer({ container, viewer: document.getElementById('viewer'), eventBus, linkService, findController, textLayerMode: 1, annotationMode: 0 })
linkService.setViewer(viewer)
let loading, worker, workerURL, notify = () => {}, suppress = false, frame = 0, revision = 0
let currentTheme, lastFind = '', pendingThemeRefresh = false
let readingState = { page: 1, fraction: 0, scale: 1, rotation: 0 }
const themedContexts = new WeakSet()

function themeValue(value, fallback) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function normalizedTheme(value) {
  const background = themeValue(value?.background, '#ffffff')
  const foreground = themeValue(value?.foreground, '#000000')
  return {
    id: themeValue(value?.id, 'light'),
    background,
    foreground,
    invertImages: Boolean(value?.invertImages),
    dark: typeof value?.dark === 'boolean' ? value.dark : false,
  }
}

function themeKey(theme) {
  return `${theme.background}\0${theme.foreground}\0${theme.invertImages ? 1 : 0}`
}

function applyTheme(theme) {
  const root = document.documentElement, body = document.body
  for (const node of [root, body]) {
    if (!node) continue
    node.dataset.colorScheme = theme.dark ? 'dark' : 'light'
    node.style.colorScheme = theme.dark ? 'dark' : 'light'
    node.style.setProperty('--background-color', theme.background)
    node.style.setProperty('--text-color', theme.foreground)
    node.style.setProperty('--page-bg-color', theme.background)
  }
  window.theme = theme
}

function replayFind() {
  if (!lastFind) return
  eventBus.dispatch('find', { source: window, type: 'again', query: lastFind, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false })
}

function refreshTheme() {
  if (!loading) return
  if (!container.clientHeight) { pendingThemeRefresh = true; return }
  pendingThemeRefresh = false
  const anchor = state()
  try {
    for (let index = 0; index < viewer.pagesCount; index++) {
      const pageView = viewer.getPageView(index)
      if (pageView?.canvas) pageView.reset()
    }
    viewer.update()
    if (anchor) window.JadensePDFView.set(anchor)
    if (lastFind) requestAnimationFrame(replayFind)
  } catch (error) { void error }
}

if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => { if (pendingThemeRefresh) refreshTheme() }).observe(container)
}

if (typeof HTMLCanvasElement !== 'undefined') {
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const context = getContext.apply(this, args)
    if (args[0] === '2d' && currentTheme && this.getAttribute('role') === 'presentation' && context && !themedContexts.has(context)) {
      try {
        new PDFThemeBlender(context, currentTheme)
        themedContexts.add(context)
      } catch (error) { void error }
    }
    return context
  }
}

function state() {
  // 隐藏 iframe 没有有效布局；保留最近锚点，不能把全零页偏移解释成末页。
  if (!container.clientHeight) return { ...readingState }
  let index = Math.max(0, viewer.currentPageNumber - 1)
  while (index > 0 && viewer.getPageView(index).div.offsetTop > container.scrollTop) index--
  while (index + 1 < viewer.pagesCount && viewer.getPageView(index + 1).div.offsetTop <= container.scrollTop) index++
  const page = viewer.getPageView(index)?.div
  readingState = { page: index + 1, fraction: page ? Math.max(0, Math.min(1, (container.scrollTop - page.offsetTop) / page.offsetHeight)) : 0, scale: viewer.currentScale, rotation: viewer.pagesRotation }
  return { ...readingState }
}
function changed() { if (!suppress && container.clientHeight) notify(JSON.stringify(state())) }
eventBus.on('updateviewarea', changed)
eventBus.on('scalechanging', changed)
eventBus.on('rotationchanging', changed)
window.JadensePDFView = {
  async open(bytes, callback, workerSource) {
    const generation = ++revision
    const nextURL = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
    const nextWorker = new Worker(nextURL)
    const nextLoading = pdfjs.getDocument({ data: new Uint8Array(bytes), worker: new pdfjs.PDFWorker({ port: nextWorker }), isEvalSupported: false, cMapUrl: 'chrome://jadense-pdf-reader/content/cmaps/', cMapPacked: true, standardFontDataUrl: 'chrome://jadense-pdf-reader/content/standard_fonts/' })
    let pdf
    try { pdf = await nextLoading.promise; if (generation !== revision) throw new Error('PDF view closed') } catch (error) {
      await nextLoading.destroy(); nextWorker.terminate(); URL.revokeObjectURL(nextURL); throw error
    }
    // 新 PDF 加载成功前保持旧文档可读；交换后再释放旧 Worker。
    const oldLoading = loading, oldWorker = worker, oldURL = workerURL
    const anchor = loading ? state() : null
    loading = nextLoading; worker = nextWorker; workerURL = nextURL
    // PDF.js 初始化新文档时会短暂回到第一页；该事件不能同步回原文阅读位置。
    notify = () => {}
    const initialized = new Promise(resolve => { eventBus.on('pagesinit', resolve, { once: true }) })
    viewer.setDocument(pdf); linkService.setDocument(pdf)
    await initialized
    viewer.currentScale = anchor?.scale > 0 ? anchor.scale : 1
    if (anchor) window.JadensePDFView.set(anchor)
    await viewer.onePageRendered
    notify = callback
    await oldLoading?.destroy().catch(() => {}); oldWorker?.terminate(); if (oldURL) URL.revokeObjectURL(oldURL)
    return pdf.numPages
  },
  state,
  stateJSON() { return JSON.stringify(state()) },
  setTheme(value) {
    const next = normalizedTheme(value), changed = !currentTheme || themeKey(currentTheme) !== themeKey(next)
    currentTheme = next
    applyTheme(next)
    if (changed) refreshTheme()
  },
  set(value) {
    readingState = { ...value }
    if (!container.clientHeight) return
    suppress = true
    if (value.rotation !== viewer.pagesRotation) viewer.pagesRotation = value.rotation
    if (value.scale > 0 && Math.abs(value.scale - viewer.currentScale) > .001) viewer.currentScale = value.scale
    const page = viewer.getPageView(Math.max(0, Math.min(viewer.pagesCount - 1, value.page - 1)))?.div
    if (page) container.scrollTop = page.offsetTop + page.offsetHeight * value.fraction
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => { suppress = false })
  },
  find(query, again = false) {
    lastFind = query
    eventBus.dispatch('find', { source: window, type: again ? 'again' : '', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false })
  },
  async destroy() { revision++; notify = () => {}; cancelAnimationFrame(frame); viewer.setDocument(null); await loading?.destroy(); worker?.terminate(); if (workerURL) URL.revokeObjectURL(workerURL) },
}
window.addEventListener('pagehide', () => { void window.JadensePDFView.destroy() }, { once: true })
