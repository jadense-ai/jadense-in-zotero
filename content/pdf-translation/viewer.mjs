/** 插件专属 PDF.js 视图；只接收父控制器给出的本地 PDF 字节，不接受窗口消息/URL。 */
/* global URL, Blob, Worker, document, window, HTMLCanvasElement, ResizeObserver, cancelAnimationFrame, requestAnimationFrame */
import * as pdfjs from './pdf.mjs'
import { EventBus, PDFViewer, PDFLinkService, PDFFindController } from './pdf_viewer.mjs'
import { PDFThemeBlender } from './theme.mjs'

const container = document.getElementById('viewerContainer')
const eventBus = new EventBus()
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 })
const findController = new PDFFindController({ eventBus, linkService })
const viewer = new PDFViewer({ container, viewer: document.getElementById('viewer'), eventBus, linkService, findController, textLayerMode: 1, annotationMode: 0, removePageBorders: true })
linkService.setViewer(viewer)
let loading, worker, workerURL, notify = () => {}, suppress = false, pendingSuppressedChange = false, frame = 0, revision = 0
let suppressionTimer, suppressionDeadline, dpiQuery, dpiCalibration = new WeakMap()
const later = (callback, delay) => typeof window.setTimeout === 'function' ? window.setTimeout(callback, delay) : undefined
const cancelLater = timer => { if (timer !== undefined && typeof window.clearTimeout === 'function') window.clearTimeout(timer) }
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
function sameState(first, second) {
  return first.page === second.page
    && Math.abs(first.fraction - second.fraction) < .002
    && Math.abs(first.scale - second.scale) < .002
    && first.rotation === second.rotation
}
function changed() {
  if (!container.clientHeight) return
  if (suppress) {
    pendingSuppressedChange = true
    return
  }
  notify(JSON.stringify(state()))
}
eventBus.on('updateviewarea', changed)
eventBus.on('scalechanging', changed)
eventBus.on('rotationchanging', changed)

function acceptUserInteraction() {
  if (!suppress) return
  suppress = false
  pendingSuppressedChange = false
  cancelAnimationFrame(frame)
  cancelLater(suppressionTimer)
  cancelLater(suppressionDeadline)
}
for (const name of ['wheel', 'pointerdown', 'keydown', 'touchstart']) window.addEventListener(name, acceptUserInteraction, true)

function releaseSuppressionSoon(target) {
  suppress = true
  pendingSuppressedChange = false
  cancelAnimationFrame(frame)
  cancelLater(suppressionTimer)
  cancelLater(suppressionDeadline)
  const closeEnough = () => sameState(state(), target)
  const finish = () => {
    cancelAnimationFrame(frame)
    cancelLater(suppressionTimer)
    cancelLater(suppressionDeadline)
    suppress = false
    if (!pendingSuppressedChange) return
    pendingSuppressedChange = false
    const current = state()
    if (!sameState(current, target)) notify(JSON.stringify(current))
  }
  const settle = () => {
    if (!container.clientHeight || closeEnough()) {
      suppressionTimer = later(finish, 120)
    } else frame = requestAnimationFrame(settle)
  }
  frame = requestAnimationFrame(settle)
  // 宿主若因隐藏或重排始终不回到目标状态，也必须恢复用户事件。
  suppressionDeadline = later(finish, 800)
}

function observeDevicePixelRatio() {
  dpiQuery?.removeEventListener?.('change', devicePixelRatioChanged)
  dpiQuery?.removeListener?.(devicePixelRatioChanged)
  dpiQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    : undefined
  if (!dpiQuery) return
  try { dpiQuery.addEventListener('change', devicePixelRatioChanged, { once: true }) }
  catch { dpiQuery.addListener?.(devicePixelRatioChanged) }
}

function devicePixelRatioChanged() {
  const anchor = loading ? state() : null
  observeDevicePixelRatio()
  if (!loading) return
  requestAnimationFrame(() => {
    try {
      if (typeof viewer.refresh === 'function') viewer.refresh()
      else {
        for (let index = 0; index < viewer.pagesCount; index++) viewer.getPageView(index)?.reset?.()
        viewer.update()
      }
      if (anchor) window.JadensePDFView.set(anchor)
    } catch (error) { void error }
  })
}

observeDevicePixelRatio()

const pageTextItems = new WeakMap()

function isSingleCJK(text) {
  const chars = Array.from(text || '')
  return chars.length === 1 && /[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\u3000-\u303f]/u.test(chars[0])
}

function isTextLayerGlyphSpan(span) {
  return !span?.classList?.contains?.('markedContent') && !span?.classList?.contains?.('endOfContent')
}

function applyCJKScale(span, targetWidth) {
  const previous = dpiCalibration.get(span)
  if (previous && span.style?.transform === previous.applied) span.style.transform = previous.base
  if (!isSingleCJK(span.textContent)) return
  const transform = span.style?.transform || ''
  if (/scaleX|matrix|rotate|skew/iu.test(transform)) return
  let box
  try { box = span.getBoundingClientRect() } catch { return }
  if (!(box.width > 0 && box.height > 0) || !(targetWidth > 0)) return
  const ratio = targetWidth / box.width
  if (!Number.isFinite(ratio) || ratio < .5 || ratio > 2 || Math.abs(ratio - 1) <= .04) return
  const applied = `${transform ? `${transform} ` : ''}scaleX(${ratio.toFixed(4)})`
  span.style.transform = applied
  dpiCalibration.set(span, { base: transform, applied })
  if (span.dataset) span.dataset.jadenseCjkScale = ratio.toFixed(4)
}

/** 优先使用 PDF 内容流真实字宽，覆盖行尾字且绝不把空格/公式/列间距算成字宽。 */
function calibrateCJKTextLayerFromItems(layer, items, scale) {
  const spans = layer?.querySelectorAll ? Array.from(layer.querySelectorAll('span')).filter(isTextLayerGlyphSpan) : []
  let cursor = 0
  for (const span of spans) {
    const text = span.textContent || ''
    if (!text) continue
    let matched = -1
    for (let index = cursor; index < items.length && index <= cursor + 4; index++) {
      if (items[index].str === text) { matched = index; break }
    }
    if (matched < 0) continue
    const item = items[matched]
    cursor = matched + 1
    if (!isSingleCJK(text)) continue
    const advance = item.width > 0 ? item.width : 0
    if (advance > 0) applyCJKScale(span, advance * scale)
  }
}

/** 无 pdfPage 时退回紧邻字形估计；绝不跳过空格 span，且步进上限收紧至 1.25× 字高防止跨列拉伸。 */
function calibrateCJKTextLayerAdjacent(layer) {
  const spans = layer?.querySelectorAll ? Array.from(layer.querySelectorAll('span')).filter(isTextLayerGlyphSpan) : []
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]
    const previous = dpiCalibration.get(span)
    if (previous && span.style?.transform === previous.applied) span.style.transform = previous.base
    if (!isSingleCJK(span.textContent)) continue
    const transform = span.style?.transform || ''
    if (/scaleX|matrix|rotate|skew/iu.test(transform)) continue
    let box
    try { box = span.getBoundingClientRect() } catch { continue }
    if (!(box.width > 0 && box.height > 0)) continue
    const candidate = spans[index + 1]
    if (!candidate?.textContent?.trim()) continue
    let candidateBox
    try { candidateBox = candidate.getBoundingClientRect() } catch { continue }
    if (!(candidateBox.width > 0 && candidateBox.height > 0)) continue
    if (Math.abs(candidateBox.top - box.top) > Math.max(2, box.height * .4)) continue
    const advance = candidateBox.left - box.left
    if (advance > 0 && advance <= box.height * 1.25) applyCJKScale(span, advance)
  }
}

function calibrateCJKTextLayer(source, layer) {
  const pdfPage = source?.pdfPage
  const scale = source?.viewport?.scale
  if (typeof pdfPage?.getTextContent === 'function' && Number.isFinite(scale) && scale > 0) {
    const epoch = revision
    let cached = pageTextItems.get(pdfPage)
    if (!cached) {
      cached = Promise.resolve(pdfPage.getTextContent())
        .then(content => Array.isArray(content?.items) ? content.items.filter(item => typeof item?.str === 'string' && item.str !== '') : [])
        .catch(() => null)
      pageTextItems.set(pdfPage, cached)
    }
    void cached.then(items => {
      if (epoch !== revision || layer.isConnected === false) return
      if (items?.length) calibrateCJKTextLayerFromItems(layer, items, scale)
      else calibrateCJKTextLayerAdjacent(layer)
    })
    return
  }
  calibrateCJKTextLayerAdjacent(layer)
}
eventBus.on('textlayerrendered', ({ source }) => {
  const layer = source?.textLayer?.div ?? source?.div?.querySelector?.('.textLayer')
  if (layer) calibrateCJKTextLayer(source, layer)
})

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
    pendingSuppressedChange = false
    cancelAnimationFrame(frame)
    cancelLater(suppressionTimer)
    cancelLater(suppressionDeadline)
    if (value.rotation !== viewer.pagesRotation) viewer.pagesRotation = value.rotation
    if (value.scale > 0 && Math.abs(value.scale - viewer.currentScale) > .001) viewer.currentScale = value.scale
    const page = viewer.getPageView(Math.max(0, Math.min(viewer.pagesCount - 1, value.page - 1)))?.div
    if (page) container.scrollTop = page.offsetTop + page.offsetHeight * value.fraction
    releaseSuppressionSoon(value)
  },
  find(query, again = false) {
    lastFind = query
    eventBus.dispatch('find', { source: window, type: again ? 'again' : '', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false })
  },
  async destroy() {
    revision++; notify = () => {}; suppress = false; pendingSuppressedChange = false; cancelAnimationFrame(frame); cancelLater(suppressionTimer); cancelLater(suppressionDeadline)
    dpiQuery?.removeEventListener?.('change', devicePixelRatioChanged); dpiQuery?.removeListener?.(devicePixelRatioChanged); dpiQuery = undefined
    viewer.setDocument(null); await loading?.destroy(); worker?.terminate(); if (workerURL) URL.revokeObjectURL(workerURL)
  },
}
window.addEventListener('pagehide', () => { void window.JadensePDFView.destroy() }, { once: true })
