import { requestStageLabel, requestActivityText } from '@/chat/request-feedback'
import { diagnostics } from './diagnostics'
import { saveDiagnosticExport } from './diagnostics-panel'
import { copyTextToClipboard } from './connection-display'
/** 左侧保留原生 PDF；右侧以 SDT 安全快照呈现可翻译 HTML。 */
import type { ZoteroLike } from './runtime'
import { acquireNativeReading, assertReadingOpen, ReadingClosedError, mirrorNativeReading, observeReadingCrops, visibleReadingBlocks, readingDOMOptions, snapshotNativeReading, type SimpleReader } from './simple-reading-native'
import { applyReadingOutput, SIMPLE_READING_STRATEGY, type BoundReadingBlock } from './simple-reading-blocks'
import { simpleReadingJobs, readingTransport } from './simple-reading-jobs'
import { sameReadingSource, usableReadingOutputs, type ReadingTask } from './simple-reading-store'
import { leaveOtherReadingMode, registerReadingMode, readingTransition } from './simple-reading-modes'
import { readArticleTranslationLanguages } from './translation-settings'
import { validateDocument, type DocumentIdentity } from './pdf-document'
import { uiText, observeTheme } from './ui-preferences'
import { READER_UI_THEME_CSS } from './reader-ui-theme'
import { action, actionIcon, element } from './ui/controls'
import { chromeContentUrl } from './chrome-registration'
import type { ZoteroManagerWindow } from './manager-window'
import { wireReadingBudgetSettings } from './translation-budget-settings'
import { bindReaderControlPopover } from './reader-toolbar-menu'
import { createJdxSelect } from './ui/select'
import { createChevron } from './ui/chevron'
import { createSimpleReadingAppearance, SIMPLE_READING_APPEARANCE_CSS } from './simple-reading-appearance'

const readers = new Map<SimpleReader, { close(): Promise<void>; taskID(): string | undefined }>()
const openings = new Map<SimpleReader, Promise<void>>()
let lifecycle = 0
class ReadingHistoryTimeoutError extends Error {}
/** Reader 窗口销毁后其计时器和宿主 Promise 可能永不返回；取消只结束本次挂载等待。 */
async function whileReaderOpen<T>(pending: Promise<T>, signal: AbortSignal, timeoutMs?: number): Promise<T> {
  assertReadingOpen(signal)
  let onClose: (() => void) | undefined
  const closed = new Promise<never>((_, reject) => { onClose = () => reject(new ReadingClosedError()); signal.addEventListener('abort', onClose, { once: true }) })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = timeoutMs === undefined ? undefined : new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ReadingHistoryTimeoutError()), timeoutMs) })
  try { return await Promise.race(timedOut ? [pending, closed, timedOut] : [pending, closed]) }
  finally { if (onClose) signal.removeEventListener('abort', onClose); if (timer !== undefined) clearTimeout(timer) }
}
export async function openSavedSimpleReading(host: ZoteroLike, source: DocumentIdentity, taskID?: string) {
  await validateDocument(host, source)
  const reader = await (host as ZoteroLike & { Reader?: { open(id: number): Promise<SimpleReader> } }).Reader?.open(source.itemID)
  if (!reader) throw new Error(uiText('simple-reading.could-not-open-the-reader'))
  await openSimpleReading(host, reader, taskID)
}
export function openSimpleReading(host: ZoteroLike, reader: SimpleReader, taskID?: string) {
  const pending = openings.get(reader); if (pending) return pending
  const epoch = lifecycle
  const controller = new AbortController(), readerWindow = reader._iframeWindow
  const onUnload = () => controller.abort()
  readerWindow?.addEventListener('unload', onUnload, { once: true })
  const opening = readingTransition(reader, () => epoch === lifecycle && !controller.signal.aborted ? mountSimpleReading(host, reader, taskID, controller.signal) : Promise.resolve())
    .catch(error => { if (!(error instanceof ReadingClosedError) && !controller.signal.aborted) throw error })
    .finally(() => { readerWindow?.removeEventListener('unload', onUnload); openings.delete(reader) })
  openings.set(reader, opening); return opening
}
export function stopSimpleReadingReaders() { lifecycle++; for (const view of readers.values()) void view.close() }

async function mountSimpleReading(host: ZoteroLike, reader: SimpleReader, savedID: string | undefined, signal: AbortSignal) {
  const epoch = lifecycle
  const existing = readers.get(reader)
  if (existing && (!savedID || existing.taskID() === savedID)) return
  if (existing) await whileReaderOpen(existing.close(), signal)
  await whileReaderOpen(leaveOtherReadingMode(reader, 'sdt'), signal)
  const native = await whileReaderOpen(acquireNativeReading(host, reader, signal), signal)
  if (signal.aborted) return
  if (epoch !== lifecycle) { await native.restore(); return }
  const { frame: original } = native, parent = original.parentElement!, doc = parent.ownerDocument, win = doc.defaultView!
  const source = snapshotNativeReading(native.root, doc)
  const sourceScale = Number(source.ownerDocument.documentElement.style.getPropertyValue('--scale')) || 1
  const jobs = simpleReadingJobs(host)
  let languages: Awaited<ReturnType<typeof readArticleTranslationLanguages>>
  try { languages = await whileReaderOpen(readArticleTranslationLanguages(host, reader.itemID), signal) }
  catch (error) { if (!signal.aborted) await native.restore().catch(() => {}); throw error }
  const cleanups: Array<() => void> = [], originalStyle = native.pdfFrameStyle, parentPosition = parent.style.position
  let disposed = false, task: ReadingTask | undefined, mode: 'source' | 'compare' | 'translation' = 'compare', language: 'original' | 'translated' = 'translated', linked = true, busy = false
  let detached: Window | undefined, mirror: ReturnType<typeof mirrorNativeReading> | undefined, cropCleanup: (() => void) | undefined
  let bound: BoundReadingBlock[] = [], applied = new Map<string, string>(), activeSide: 'source' | 'translation' = 'source'
  let scrollCleanup: (() => void) | undefined
  let starting = false, ready = false
  let historyState: 'ready' | 'slow' | 'failed' = 'ready'
  let mirrorPosition: { id: string; fraction: number } | undefined
  let pdfScaleAtOpen = 0, mirrorZoomFrame = 0, synchronizing = false, syncReleaseTimer: ReturnType<typeof setTimeout> | undefined
  let nativeSelecting = false, nativeResizeFrame = 0
  // 以双栏建立后的 PDF 倍率为基准，语言重建和多屏共用同一正文缩放比例。
  const syncMirrorZoom = () => {
    const target = frame.contentDocument?.documentElement
    const currentScale = native.pdf.currentScale
    if (!target?.querySelector('#sdt-content') || !pdfScaleAtOpen || !Number.isFinite(currentScale) || currentScale <= 0) return
    target.style.setProperty('--scale', String(Number((sourceScale * currentScale / pdfScaleAtOpen * appearance.scale()).toFixed(3))))
  }
  const scheduleMirrorZoom = () => {
    win.cancelAnimationFrame(mirrorZoomFrame)
    mirrorZoomFrame = win.requestAnimationFrame(() => { if (!disposed) syncMirrorZoom() })
  }
  const appearance = createSimpleReadingAppearance(host, () => {
    if (disposed || !ready) return
    const anchor = mirror?.blocks.map(block => block.element).find(node => node.getBoundingClientRect().bottom > 0)
    const rect = anchor?.getBoundingClientRect(), fraction = rect ? rect.top / Math.max(1, rect.height) : 0
    // 正文重排只恢复当前 HTML 段落，不通过同步滚动改变左侧原 PDF。
    synchronizing = true; syncMirrorZoom()
    if (anchor && rect) { const resized = anchor.getBoundingClientRect(); frame.contentWindow?.scrollBy(0, resized.top - fraction * resized.height) }
    win.requestAnimationFrame(() => { synchronizing = false })
  })
  cleanups.push(() => appearance.remove())
  const automaticScaleValue = () => /^(?:auto|page-width|page-fit|page-height)$/u.test(native.pdf.currentScaleValue) ? native.pdf.currentScaleValue : undefined
  let automaticPDFScale = automaticScaleValue()
  const panel = element(doc, 'section', 'jdx-simple-reading'), toolbar = element(doc, 'div', 'jdx-simple-tools'), status = element(doc, 'div', 'jdx-simple-status'), embeddedFrame = element(doc, 'iframe'), style = element(doc, 'style')
  let frame = embeddedFrame, openingWindow = false
  panel.setAttribute('data-jadense-reader-theme', ''); panel.setAttribute('aria-label', uiText('literature-workspace.reading-mode')); status.setAttribute('role', 'status')
  status.textContent = uiText('simple-reading.loading-reading-content')
  frame.title = uiText('simple-reading.reading-html-annotate-the-pdf-on-the')
  // 固定空白文档，不载入 Provider HTML；禁用脚本、表单和弹窗。
  frame.setAttribute('sandbox', 'allow-same-origin'); frame.src = 'about:blank'; frame.hidden = true
  style.textContent = `${READER_UI_THEME_CSS}${SIMPLE_READING_APPEARANCE_CSS}
.jdx-simple-reading{position:absolute;inset:0;z-index:3;pointer-events:none;display:flex;flex-direction:column;align-items:flex-end;min-width:0;container-type:inline-size;color:var(--jdx-reader-text);font:calc(13px * var(--jdx-font-scale,1)) system-ui}
.jdx-simple-tools,.jdx-simple-status{box-sizing:border-box;width:100%;pointer-events:auto;background:var(--jdx-reader-background);border-bottom:1px solid var(--jdx-reader-line);padding:5px 8px}
.jdx-simple-tools{display:flex;align-items:center;gap:6px;flex:none;min-height:42px;white-space:nowrap;overflow:hidden}
.jdx-simple-reading button,.jdx-simple-reading input{box-sizing:border-box;font:inherit;min-height:32px;border:1px solid var(--jdx-reader-border);border-radius:6px;padding:4px 9px;color:inherit;background:transparent;max-width:100%}
.jdx-simple-tools>button{flex:none}
.jdx-simple-tools .jdx-simple-task{margin-inline-start:auto;max-width:30cqw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jdx-simple-reading .jdx-icon-action{display:inline-flex;align-items:center;justify-content:center;width:32px;min-width:32px;padding:0;font-size:0}
.jdx-simple-reading .jdx-icon-action::before{content:"";width:18px;height:18px;flex:none;background:currentColor;mask:var(--jdx-action-icon) center/contain no-repeat}
.jdx-simple-view{flex:none;width:130px;min-width:100px;max-width:150px}
.jdx-simple-view .jdx-select-trigger{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:32px;padding:4px 8px;background:var(--jdx-reader-surface)}
.jdx-simple-view .jdx-select-value{overflow:hidden;text-overflow:ellipsis}
.jdx-simple-view .jdx-select-chevron{width:14px;height:14px;flex:none}
.jdx-simple-view .jdx-select-popup{position:fixed;z-index:10;display:none;overflow:auto;border:1px solid var(--jdx-reader-border);border-radius:8px;padding:4px;background:var(--jdx-reader-background);box-shadow:0 10px 24px rgba(0,0,0,.16)}
.jdx-simple-view[data-open=true] .jdx-select-popup{display:block}
.jdx-simple-view .jdx-select-list{list-style:none;margin:0;padding:0}
.jdx-simple-view .jdx-select-option{min-height:32px;padding:6px 8px;border-radius:5px;cursor:pointer}
.jdx-simple-view .jdx-select-option[data-active=true]{background:var(--jdx-reader-hover)}
.jdx-simple-view .jdx-select-option[aria-selected=true]{color:var(--jdx-reader-accent,#0e7a55)}
.jdx-simple-view .jdx-select-option-description{display:none}
.jdx-simple-language{margin-top:4px;padding-top:6px;border-top:1px solid var(--jdx-reader-line)}
.jdx-simple-language-label{display:block;padding:2px 8px 5px;color:var(--jdx-reader-muted);font-size:calc(11px * var(--jdx-font-scale,1));font-weight:600}
.jdx-simple-language button{display:block;width:100%;min-height:32px;border:0;padding:6px 8px;text-align:start}
.jdx-simple-reading .jdx-simple-language button[aria-pressed=true]{background:var(--jdx-reader-hover);border:0;color:var(--jdx-reader-accent,#0e7a55)}
.jdx-simple-tools .jdx-simple-status-toggle{display:inline-flex;align-items:center;gap:6px;max-width:min(320px,42%);min-width:0;text-align:start;color:var(--jdx-reader-text)}
.jdx-simple-status-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jdx-simple-status-dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--jdx-reader-muted)}
.jdx-simple-status-toggle[data-state=busy] .jdx-simple-status-dot,.jdx-simple-status-toggle[data-state=success] .jdx-simple-status-dot{background:var(--jdx-reader-accent,#0e7a55)}
.jdx-simple-status-toggle[data-state=warning] .jdx-simple-status-dot{background:var(--jdx-reader-warning,#b4690e)}
.jdx-simple-status-toggle[data-state=error] .jdx-simple-status-dot{background:var(--jdx-reader-error,#b92b22)}
.jdx-simple-status-chevron{flex:none;width:14px;height:14px;color:var(--jdx-reader-muted)}
.jdx-simple-status-toggle[aria-expanded=true] .jdx-simple-status-chevron{transform:rotate(180deg)}
@container(max-width:390px){.jdx-simple-tools{gap:3px;padding-inline:4px}.jdx-simple-view{width:88px;min-width:88px}.jdx-simple-tools .jdx-simple-task{max-width:58px}.jdx-simple-tools .jdx-simple-status-toggle{width:32px;min-width:32px;padding:0;justify-content:center}.jdx-simple-tools .jdx-simple-status-label,.jdx-simple-tools .jdx-simple-status-chevron{display:none}}
.jdx-simple-reading button:hover{background:var(--jdx-reader-hover)}
.jdx-simple-reading button[aria-pressed=true]{border-color:var(--jdx-reader-accent,#0e7a55);background:var(--jdx-reader-active)}
.jdx-simple-reading :focus-visible{outline:2px solid var(--jdx-reader-accent,#0e7a55);outline-offset:1px}
.jdx-simple-reading button:disabled{opacity:.5}
.jdx-simple-reading input{width:130px;min-width:60px}
.jdx-simple-status{color:var(--jdx-reader-muted);white-space:pre-wrap;overflow-wrap:anywhere}
.jdx-simple-budget{position:absolute;z-index:5;pointer-events:auto;box-sizing:border-box;min-width:220px;max-width:min(320px,calc(100% - 16px));max-height:calc(100% - 52px);overflow:auto;padding:8px;border:1px solid var(--jdx-reader-border);border-radius:8px;background:var(--jdx-reader-background);box-shadow:0 10px 24px rgba(0,0,0,.16);white-space:normal}
.jdx-simple-budget input{width:100%}
.jdx-simple-group{display:flex;flex-direction:column;gap:2px;padding:5px 0;border-bottom:1px solid var(--jdx-reader-line)}
.jdx-simple-group:last-child{border:0}
.jdx-simple-group::before{content:attr(aria-label);font-size:calc(11px * var(--jdx-font-scale,1));font-weight:600;color:var(--jdx-reader-muted);padding:2px 8px}
.jdx-simple-group>button{text-align:start;width:100%;white-space:normal}
.jdx-simple-search input{width:100%}
.jdx-simple-reading iframe{pointer-events:auto;flex:1;min-height:0;width:50%;border:0;border-left:1px solid var(--jdx-reader-line);background:var(--jdx-reader-background)}
.jdx-simple-reading [hidden]{display:none!important}`
  panel.append(style, toolbar, status, frame); parent.append(panel)
  if (win.getComputedStyle(parent).position === 'static') parent.style.position = 'relative'
  let mirrorDark = false
  const updateMirrorTheme = (dark: boolean) => {
    mirrorDark = dark
    const target = frame.contentDocument
    if (!target?.getElementById('sdt-content')) return
    const html = target.documentElement
    html.dataset.colorScheme = dark ? 'dark' : 'light'
    html.style.colorScheme = dark ? 'dark' : 'light'
    html.style.setProperty('--background-color', dark ? '#1a1b1e' : '#ffffff')
    html.style.setProperty('--text-color', dark ? '#eceef1' : '#18181b')
  }
  cleanups.push(observeTheme(host, panel, updateMirrorTheme))
  const dispatchNativeResizeNow = () => {
    try {
      const target = native.baseWindow as (Window & { Object?: ObjectConstructor }) | undefined
      const payload = (target?.Object ? new target.Object() : {}) as { source?: unknown }
      payload.source = target
      native.pdf.eventBus.dispatch?.('resize', payload)
    } catch { /* 旧宿主没有事件总线重排入口。 */ }
    try {
      const target = native.baseWindow
      const EventConstructor = (target as unknown as { Event?: typeof Event } | undefined)?.Event ?? win.Event
      if (target) target.dispatchEvent(new EventConstructor('resize'))
    } catch { /* iframe 可能已关闭。 */ }
  }
  const layout = () => {
    if (disposed) return
    const top = toolbar.offsetHeight
    original.style.position = 'absolute'; original.style.left = '0'; original.style.top = `${top}px`; original.style.height = `calc(100% - ${top}px)`
    original.style.width = mode === 'compare' && !detached ? '50%' : '100%'; original.style.visibility = mode === 'translation' && !detached ? 'hidden' : 'visible'
    frame.hidden = mode === 'source' && !detached
    frame.style.width = detached || mode === 'translation' ? '100%' : '50%'
    linkedButton.hidden = mode !== 'compare' && !detached
    viewSelect.setValue(detached ? 'multi' : mode)
    win.cancelAnimationFrame(nativeResizeFrame)
    nativeResizeFrame = win.requestAnimationFrame(() => {
      if (disposed) return
      dispatchNativeResizeNow()
    })
  }
  // 沿用对照翻译的单行主栏与 Reader 输入弹层；SDT 没有 PDF 导出，保留自己的阅读操作。
  const menu = element(doc, 'div', 'jdx-simple-budget jdx-simple-menu'), searchPanel = element(doc, 'div', 'jdx-simple-budget jdx-simple-search')
  status.classList.add('jdx-simple-budget'); status.hidden = menu.hidden = searchPanel.hidden = true
  for (const [popup, label] of [[menu, uiText('simple-reading.reading-actions')], [searchPanel, uiText('simple-reading.search-either-view')], [status, uiText('pdf-translation-reader.translation-status')]] as const) { popup.setAttribute('aria-label', label); popup.setAttribute('role', 'dialog') }
  const group = (label: string) => { const node = element(doc, 'div', 'jdx-simple-group'); node.setAttribute('role', 'group'); node.setAttribute('aria-label', label); menu.append(node); return node }
  const navigation = group(uiText('pdf-translation-reader.reading-and-view')), settings = group(uiText('manager-quick-start.translation-settings'))
  cleanups.push(appearance.mount(navigation))
  const statusToggle = action(doc, uiText('simple-reading.loading'), () => {}); statusToggle.classList.add('jdx-simple-status-toggle')
  statusToggle.setAttribute('aria-label', uiText('pdf-translation-reader.translation-status'))
  const statusDot = element(doc, 'span', 'jdx-simple-status-dot'), statusLabel = element(doc, 'span', 'jdx-simple-status-label')
  statusDot.setAttribute('aria-hidden', 'true'); statusLabel.textContent = statusToggle.textContent
  statusToggle.replaceChildren(statusDot, statusLabel, createChevron(doc, 'jdx-simple-status-chevron', 'down', 14))
  toolbar.append(statusToggle); panel.append(menu, searchPanel)
  const viewHost = element(doc, 'div', 'jdx-simple-view')
  toolbar.prepend(viewHost)
  const viewSelect = createJdxSelect(viewHost, { ariaLabel: uiText('pdf-translation-reader.reading-view') })
  toolbar.insertBefore(statusToggle, viewHost)
  viewSelect.setOptions([
    { value: 'source', label: uiText('onboarding-reading-examples.original-pdf') },
    { value: 'compare', label: uiText('pdf-translation-reader.split-view') },
    { value: 'translation', label: uiText('simple-reading.reading-content') },
    { value: 'multi', label: uiText('simple-reading.separate-window') },
  ], mode)
  cleanups.push(() => viewSelect.destroy())
  const languageGroup = element(doc, 'div', 'jdx-simple-language'), languageLabel = element(doc, 'span', 'jdx-simple-language-label')
  languageLabel.textContent = uiText('simple-reading.reading-html'); languageGroup.setAttribute('role', 'group'); languageGroup.setAttribute('aria-label', uiText('simple-reading.reading-html-language'))
  const selectLanguage = (next: typeof language) => {
    const hadTranslation = Boolean(task && Object.keys(usableReadingOutputs(task, native.blocks)).length)
    if (next === 'translated' && !hadTranslation) return
    const changedContent = hadTranslation && language !== next
    language = next; viewSelect.close(); viewHost.querySelector<HTMLButtonElement>('.jdx-select-trigger')?.focus()
    if (changedContent && ready) void buildMirror().then(render).catch(error => { status.textContent = error instanceof Error ? error.message : String(error) })
    else if (ready) render()
  }
  const originalLanguage = action(doc, uiText('reader-tools.original'), () => selectLanguage('original'))
  const translatedLanguage = action(doc, uiText('document-ui.translation'), () => selectLanguage('translated'))
  originalLanguage.setAttribute('aria-pressed', 'true'); translatedLanguage.disabled = true
  languageGroup.append(languageLabel, originalLanguage, translatedLanguage)
  const viewPopup = viewHost.querySelector<HTMLElement>('.jdx-select-popup')!
  viewHost.querySelector<HTMLButtonElement>('.jdx-select-trigger')!.setAttribute('aria-haspopup', 'dialog')
  viewPopup.setAttribute('role', 'dialog'); viewPopup.setAttribute('aria-label', uiText('simple-reading.reading-view-and-html-language'))
  viewPopup.append(languageGroup)
  languageGroup.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); viewSelect.close(); viewHost.querySelector<HTMLButtonElement>('.jdx-select-trigger')?.focus() }
    if (event.key === 'Tab') win.setTimeout(() => { if (!viewHost.contains(doc.activeElement)) viewSelect.close() }, 0)
  })
  const linkedButton = action(doc, uiText('onboarding-reading-examples.sync-scroll'), () => { linked = !linked; linkedButton.setAttribute('aria-pressed', String(linked)); if (linked) syncPages(activeSide) }); linkedButton.setAttribute('aria-pressed', 'true'); linkedButton.hidden = true; toolbar.append(linkedButton)
  const translate = action(doc, uiText('reader-tools.translate'), () => { void start(false) }), retranslate = action(doc, uiText('simple-reading.retranslate'), () => { void start(true) }), cancel = action(doc, uiText('dialog.cancel'), () => { if (task) jobs.cancel(task.id) })
  translate.classList.add('jdx-simple-task'); cancel.classList.add('jdx-simple-task')
  retranslate.hidden = true; cancel.hidden = true; translate.disabled = true
  toolbar.append(translate, cancel); navigation.append(linkedButton); settings.append(retranslate)
  cleanups.push(wireReadingBudgetSettings(host, settings, ['simple']))
  const search = element(doc, 'input'); search.type = 'search'; search.placeholder = uiText('simple-reading.search-either-view'); search.setAttribute('aria-label', search.placeholder)
  let searchIndex = -1, lastQuery = ''
  const find = () => {
    const query = search.value.trim().toLocaleLowerCase(); if (!query) return
    if (mode === 'source') { native.pdf.eventBus.dispatch?.('find', { source: win, type: 'again', query, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false }); return }
    const roots = mirror ? [mirror.root] : []
    const found = roots.flatMap(root => Array.from(root.querySelectorAll<HTMLElement>('p,li,td,th,figcaption,h1,h2,h3,aside')).filter(el => el.textContent?.toLocaleLowerCase().includes(query)))
    searchIndex = query === lastQuery ? (searchIndex + 1) % Math.max(1, found.length) : 0; lastQuery = query
    const target = found[searchIndex]
    if (target) { activeSide = 'translation'; target.scrollIntoView(readingDOMOptions({ block: 'center' as const }, target.ownerDocument.defaultView!)); const selection = target.ownerDocument.defaultView?.getSelection(), range = target.ownerDocument.createRange(); range.selectNodeContents(target); selection?.removeAllRanges(); selection?.addRange(range) }
    status.textContent = found.length ? `${searchIndex + 1} / ${found.length}` : uiText('simple-reading.no-matches'); layout()
  }
  search.addEventListener('keydown', event => { if (event.key === 'Enter') find() }); searchPanel.append(search, action(doc, uiText('simple-reading.find-next'), find))
  const searchToggle = actionIcon(action(doc, search.placeholder, () => {}), 'search'), more = actionIcon(action(doc, uiText('simple-reading.reading-actions'), () => {}), 'more')
  toolbar.append(searchToggle, more)
  const popovers = [[more, menu], [searchToggle, searchPanel], [statusToggle, status]] as const
  const bindings = popovers.map(([toggle, popup]) => bindReaderControlPopover(toggle, popup, panel))
  popovers.forEach(([toggle], index) => toggle.addEventListener('click', () => bindings.forEach((binding, other) => { if (index !== other) binding.close() })))
  cleanups.push(...bindings.map(binding => binding.remove))

  let retainedTaskID: string | undefined, releaseTask = () => {}
  cleanups.push(() => releaseTask())
  const retainTask = () => {
    if (task?.id === retainedTaskID) return
    retainedTaskID = task?.id
    const release = task ? jobs.retain(task.id) : () => {}
    releaseTask(); releaseTask = release
  }
  const render = () => {
    if (disposed || !ready) return
    if (task) task = jobs.get(task.id) ?? task
    retainTask()
    busy = starting || Boolean(task && jobs.active(task.id)); translate.disabled = busy; retranslate.disabled = busy; cancel.hidden = !busy; cancel.disabled = starting
    const outputs = task ? usableReadingOutputs(task, native.blocks) : {}, count = Object.keys(outputs).length
    const showTranslation = language === 'translated' && count > 0
    originalLanguage.setAttribute('aria-pressed', String(!showTranslation))
    translatedLanguage.setAttribute('aria-pressed', String(showTranslation)); translatedLanguage.disabled = count === 0
    detach.disabled = false; retranslate.hidden = !task || busy
    translate.textContent = busy ? uiText('simple-reading.translating') : count ? uiText('simple-reading.translate-missing') : uiText('reader-tools.translate')
    translate.title = translate.textContent
    translate.hidden = busy; translate.disabled ||= count === native.blocks.length
    const stageText = task?.progress ? `${requestStageLabel(task.progress.stage)} · ${Math.max(0, Math.floor((Date.now() - task.progress.stageStartedAt) / 1000))}s${requestActivityText(task.progress) ? ' · ' + requestActivityText(task.progress) : ''}` : uiText('simple-reading.translating')
    statusLabel.textContent = busy ? stageText : task ? `${count} / ${native.blocks.length}${task.error ? uiText('simple-reading.retry-needed') : ''}` : uiText('simple-reading.not-translated')
    if (historyState !== 'ready') statusLabel.textContent += historyState === 'slow' ? uiText('simple-reading.history-is-slow') : uiText('simple-reading.history-unavailable')
    statusToggle.dataset.state = busy ? 'busy' : task?.error ? 'error' : count === native.blocks.length ? 'success' : count ? 'warning' : 'idle'
    statusToggle.title = statusLabel.textContent; statusToggle.setAttribute('aria-label', uiText('simple-reading.translation-status', { textContent: statusLabel.textContent }))
    const remaining = native.blocks.length - count
    status.textContent = starting ? uiText('simple-reading.preparing-translation-you-can-keep-reading-the') : task ? `${uiText('simple-reading.translated')} ${count} / ${native.blocks.length} · ${busy ? `${stageText} · ${uiText('document-jobs.text-received')} ${task.progress?.receivedCharacters ?? 0} ${uiText('simple-reading.characters')}` : !remaining ? uiText('document-results.complete') : count ? uiText('simple-reading.untranslated-blocks-are-marked-below-use-translate', { remaining }) : uiText('simple-reading.no-translation-yet-retry-translate')}${task.error ? '\n' + task.error : ''}${task.storageWarning ? '\n' + uiText('simple-reading.not-saved-copy-existing-translations') : ''}`
      : uiText('simple-reading.extracted-original-html-appears-on-the-right')
    if (historyState !== 'ready') status.textContent += '\n' + (historyState === 'slow' ? uiText('simple-reading.reading-history-is-still-loading-the-original') : uiText('simple-reading.reading-history-could-not-be-loaded-the'))
    if (task?.error) {
      const store = diagnostics(host)!
      const exportText = () => store.export(store.list().filter(row => row.context.taskId === `sdt-${task!.id}` || row.id === task!.issue?.localDiagnosticId))
      const details = element(doc, 'details'), summary = element(doc, 'summary'), facts = element(doc, 'pre')
      summary.textContent = uiText('simple-reading.view-linked-diagnostics'); facts.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font:inherit'
      facts.textContent = JSON.stringify(task.issue ?? {}, null, 2)
      details.append(summary, facts); status.append(details,
        action(doc, uiText('simple-reading.copy-diagnostics'), () => { void copyTextToClipboard(host, exportText()) }),
        action(doc, uiText('simple-reading.export-diagnostics'), () => { void saveDiagnosticExport(win, exportText()).catch(() => { facts.textContent = uiText('simple-reading.export-failed-copy-diagnostics-instead') }) }))
    }
    if (mirror && task && showTranslation) {
      // 外层条目更新后重新定位嵌套块，不能对已脱离 DOM 的旧节点回填。
      for (const block of bound) {
        const output = outputs[block.id]
        const target = mirror.root.querySelector<HTMLElement>(`[data-ref-path="${block.id}"]`)
        if (!target) continue
        if (output) {
          if (applied.get(block.id) !== output && applyReadingOutput({ ...block, element: target }, output)) { applied.set(block.id, output); for (const id of applied.keys()) if (id.startsWith(block.id + '.')) applied.delete(id) }
          target.dataset.jdxTranslationState = 'translated'
        } else {
          target.dataset.jdxTranslationState = busy ? 'pending' : 'missing'
          let label = Array.from(target.children).find(node => node.hasAttribute('data-jdx-reading-status')) as HTMLElement | undefined
          if (!label) {
            label = element(target.ownerDocument, 'span'); label.setAttribute('data-jdx-reading-status', '')
            label.style.cssText = 'display:block;font:normal .7em/1.6 system-ui;opacity:.75;margin-bottom:.35em;padding-inline-start:8px;border-inline-start:2px solid currentColor'
            target.prepend(label)
          }
          label.textContent = busy ? uiText('simple-reading.translation-pending-original-text-below') : uiText('simple-reading.not-translated-original-text-below')
        }
      }
    }
    layout()
  }
  const progressTimer = win.setInterval(() => { if (busy) render() }, 1000)
  cleanups.push(() => win.clearInterval(progressTimer))
  async function start(fresh: boolean) {
    if (!ready || busy || disposed) return
    starting = true; busy = true; translate.disabled = true; retranslate.disabled = true
    render()
    try {
      // 每次显式执行重新验证文件摘要；打开期间替换源文件也不能启动旧结构的翻译。
      const { pdfSource } = await import('./pdf-translation-jobs')
      const origin = await pdfSource(host, reader.itemID)
      if (disposed) return
      if (origin.fingerprint !== native.identity.fingerprint) throw new Error(uiText('simple-reading.the-source-file-changed-close-and-reopen'))
      const transport = await readingTransport(host)
      if (disposed) return
      task = await jobs.start(native.identity, languages, native.blocks.map(({ id, text, pairs }) => ({ id, text, pairs })), transport, () => mirror ? visibleReadingBlocks(bound.map(block => ({ ...block, element: mirror!.root.querySelector<HTMLElement>(`[data-ref-path="${block.id}"]`) ?? block.element }))) : new Set<string>(), fresh, fresh ? undefined : task?.id)
      if (disposed) return
      if (fresh) { await buildMirror(); applied = new Map() }
      starting = false; render()
    } catch (error) { starting = false; render(); status.textContent = error instanceof Error ? error.message : uiText('simple-reading.could-not-start-translation'); statusLabel.textContent = uiText('simple-reading.could-not-translate'); bindings[2].close(); statusToggle.click(); layout() }
  }
  const pageAtPDFTop = () => {
    let index = Math.max(0, native.pdf.currentPageNumber - 1)
    const top = native.pdf.container.scrollTop
    while (index > 0 && native.pdf.getPageView(index).div.offsetTop > top) index--
    while (index + 1 < native.pdf.pagesCount && native.pdf.getPageView(index + 1).div.offsetTop <= top) index++
    return index
  }
  const fitPDF = () => {
    if (nativeSelecting || !automaticPDFScale || native.pdf.currentScaleValue !== automaticPDFScale || mode === 'translation' || detached) return
    const index = pageAtPDFTop(), page = native.pdf.getPageView(index)?.div
    const fraction = page?.offsetHeight ? (native.pdf.container.scrollTop - page.offsetTop) / page.offsetHeight : 0
    native.pdf.currentScaleValue = automaticPDFScale
    const resized = native.pdf.getPageView(index)?.div
    if (resized) native.pdf.container.scrollTop = resized.offsetTop + resized.offsetHeight * Math.max(0, Math.min(1, fraction))
  }
  const syncPages = (side: typeof activeSide) => {
    if (!linked || !mirror || mode !== 'compare' || synchronizing || detached || nativeSelecting) return
    if (side === 'source') {
      const page = pageAtPDFTop(), index = native.pages.findIndex(mapped => mapped.includes(page))
      const target = index < 0 ? null : mirror.root.querySelector<HTMLElement>(`[data-ref-path="${index}"]`)
      if (!target) return
      synchronizing = true; target.scrollIntoView(readingDOMOptions({ block: 'start' as const }, target.ownerDocument.defaultView!))
    } else {
      const top = Array.from(mirror.root.children).find(node => node.hasAttribute('data-ref-path') && node.getBoundingClientRect().bottom > 0) as HTMLElement | undefined
      const index = Number(top?.dataset.refPath?.split('.')[0]), page = native.pages[index]?.[0]
      const target = page === undefined ? undefined : native.pdf.getPageView(page)?.div
      if (!target) return
      synchronizing = true; native.pdf.container.scrollTop = target.offsetTop
    }
    clearTimeout(syncReleaseTimer)
    syncReleaseTimer = setTimeout(() => { synchronizing = false }, 120)
  }
  async function buildMirror() {
    assertReadingOpen(signal)
    scrollCleanup?.(); cropCleanup?.(); mirror?.remove()
    const deadline = Date.now() + 10000
    while ((!frame.contentDocument?.body || frame.contentDocument.readyState !== 'complete') && !disposed && Date.now() < deadline) await whileReaderOpen(new Promise<void>(resolve => setTimeout(resolve, 30)), signal)
    assertReadingOpen(signal)
    if (disposed) return
    const target = frame.contentDocument
    if (!target) throw new Error(uiText('simple-reading.the-translation-view-is-not-ready'))
    mirror = mirrorNativeReading(source, target, native.authors); bound = mirror.blocks; applied.clear()
    updateMirrorTheme(mirrorDark)
    syncMirrorZoom()
    cropCleanup = observeReadingCrops(mirror.root, native.createCrops(), native.baseWindow)
    const a = native.baseWindow!, b = target.defaultView!, translated = mirror.root
    const inputA = (event: Event) => {
      activeSide = 'source'
      if (event.type === 'pointerdown' && ((event as PointerEvent).button ?? 0) === 0) nativeSelecting = true
    }
    const inputB = () => { activeSide = 'translation' }
    const releaseA = () => { nativeSelecting = false }
    const scrollA = () => { if (activeSide === 'source') syncPages('source') }
    const scrollB = () => {
      const anchor = native.blocks.map(block => translated.querySelector<HTMLElement>(`[data-ref-path="${block.id}"]`)).find(el => el && el.getBoundingClientRect().bottom > 0)
      if (anchor) { const rect = anchor.getBoundingClientRect(); mirrorPosition = { id: anchor.dataset.refPath!, fraction: rect.top / Math.max(1, rect.height) } }
      if (activeSide === 'translation') syncPages('translation')
    }
    for (const event of ['wheel', 'pointerdown', 'keydown']) { a?.addEventListener(event, inputA, true); b.addEventListener(event, inputB, true) }
    for (const event of ['pointerup', 'pointercancel', 'mouseup', 'blur']) {
      a?.addEventListener(event, releaseA, true)
      win.addEventListener(event, releaseA, true)
    }
    native.pdf.container.addEventListener('scroll', scrollA); b.addEventListener('scroll', scrollB)
    scrollCleanup = () => {
      for (const event of ['wheel', 'pointerdown', 'keydown']) { a?.removeEventListener(event, inputA, true); b.removeEventListener(event, inputB, true) }
      for (const event of ['pointerup', 'pointercancel', 'mouseup', 'blur']) {
        a?.removeEventListener(event, releaseA, true)
        win.removeEventListener(event, releaseA, true)
      }
      native.pdf.container.removeEventListener('scroll', scrollA); b.removeEventListener('scroll', scrollB)
    }
    const position = mirrorPosition
    if (position) win.requestAnimationFrame(() => {
      if (disposed) return
      const anchor = translated.querySelector<HTMLElement>(`[data-ref-path="${position.id}"]`)
      if (anchor) { const rect = anchor.getBoundingClientRect(); b.scrollBy(0, rect.top - position.fraction * rect.height) }
    })
  }
  const detach = action(doc, uiText('simple-reading.separate-window'), () => { void (async () => {
    if (detached) { detached.focus(); return }
    if (openingWindow) return
    openingWindow = true
    const main = host.getMainWindow?.() as ZoteroManagerWindow | undefined
    const opened = main?.openDialog?.(chromeContentUrl('pdf-translation-window.xhtml'), '', 'chrome,dialog=no,titlebar,resizable,centerscreen,width=960,height=760') as Window | undefined
    if (!opened) { openingWindow = false; viewSelect.setValue(mode); return }
    const deadline = Date.now() + 10000
    let body: HTMLElement | null | undefined
    while (!body && !opened.closed && !disposed && Date.now() < deadline) {
      const browser = opened.document.getElementById('translation-host') as (Element & { contentDocument?: Document }) | null
      body = opened.document.readyState === 'complete' ? browser?.contentDocument?.body : undefined
      if (!body) await new Promise(resolve => win.setTimeout(resolve, 30))
    }
    openingWindow = false
    if (disposed) { opened.close(); return }
    if (!body || opened.closed) { opened.close(); throw new Error('Separate reader unavailable') }
    detached = opened; opened.document.title = uiText('simple-reading.reading-translation')
    body.replaceChildren(); body.style.cssText = 'margin:0;display:flex;flex-direction:column;height:100vh'
    const detachedRoot = element(body.ownerDocument, 'section', 'jdx-simple-reading'), detachedToolbar = element(body.ownerDocument, 'div', 'jdx-simple-tools')
    detachedToolbar.classList.add('jdx-simple-detached-tools')
    detachedRoot.setAttribute('data-jadense-reader-theme', '')
    const back = action(body.ownerDocument, uiText('simple-reading.return-to-compare'), () => opened.close())
    const detachedSearch = element(body.ownerDocument, 'input'); detachedSearch.type = 'search'; detachedSearch.placeholder = search.placeholder; detachedSearch.setAttribute('aria-label', search.placeholder)
    const detachedFind = () => { search.value = detachedSearch.value; activeSide = 'translation'; find() }
    detachedSearch.addEventListener('keydown', event => { if (event.key === 'Enter') detachedFind() })
    detachedToolbar.append(back, detachedSearch, action(body.ownerDocument, uiText('simple-reading.find-next'), detachedFind))
    const appearanceToggle = actionIcon(action(body.ownerDocument, uiText('simple-reading-appearance.text-size'), () => {}), 'type')
    const appearancePanel = element(body.ownerDocument, 'div', 'jdx-simple-budget')
    appearancePanel.hidden = true; appearancePanel.setAttribute('role', 'dialog'); appearancePanel.setAttribute('aria-label', uiText('simple-reading-appearance.text-size'))
    detachedToolbar.append(appearanceToggle); detachedRoot.append(appearancePanel)
    const removeAppearance = appearance.mount(appearancePanel), appearanceMenu = bindReaderControlPopover(appearanceToggle, appearancePanel, detachedRoot)
    frame = element(body.ownerDocument, 'iframe'); frame.setAttribute('sandbox', 'allow-same-origin'); frame.title = embeddedFrame.title; frame.src = 'about:blank'
    detachedRoot.append(body.ownerDocument.importNode(style, true), detachedToolbar, frame); body.append(detachedRoot); frame.style.cssText = 'flex:1;width:100%;min-height:0;border:0'; embeddedFrame.hidden = true
    const stopTheme = observeTheme(host, detachedRoot, updateMirrorTheme)
    opened.addEventListener('unload', () => { stopTheme(); appearanceMenu.remove(); removeAppearance(); if (disposed) return; detached = undefined; frame = embeddedFrame; void buildMirror().then(render).catch(() => {}); layout() }, { once: true })
    await buildMirror(); mode = 'compare'; render()
  })().catch(error => { openingWindow = false; detached?.close(); viewSelect.setValue(mode); status.textContent = `${uiText('simple-reading.separate-window-unavailable-continue-reading-here')}\n${error instanceof Error ? error.message : String(error)}`; statusLabel.textContent = uiText('simple-reading.view-unavailable') }) }); detach.disabled = true
  viewSelect.onChange(value => {
    if (value === 'multi') { detach.click(); return }
    mode = value as typeof mode; layout()
  })
  const close = async () => {
    if (disposed) return
    disposed = true; readers.delete(reader); clearTimeout(syncReleaseTimer); win.cancelAnimationFrame(nativeResizeFrame)
    scrollCleanup?.(); cropCleanup?.(); mirror?.remove(); cleanups.forEach(fn => fn()); detached?.close(); panel.remove()
    if (originalStyle === null) original.removeAttribute('style'); else original.setAttribute('style', originalStyle)
    parent.style.position = parentPosition
    if (!readerClosed && !signal.aborted) {
      await native.restore()
      dispatchNativeResizeNow()
    }
  }
  // 关闭也必须进入同一队列；原生 SDT 销毁未完成时，立即重开会读到失效的 iframe。
  toolbar.append(actionIcon(action(doc, uiText('simple-reading.close-reading-mode'), () => { void readingTransition(reader, close) }), 'close'))
  readers.set(reader, { close, taskID: () => task?.id }); cleanups.push(registerReadingMode(reader, 'sdt', close))
  let readerClosed = false
  const unload = () => { readerClosed = true; void close() }; win.addEventListener('unload', unload, { once: true }); cleanups.push(() => win.removeEventListener('unload', unload))
  let fitFrame = 0, lastWidth = 0
  const scheduleFit = () => {
    const width = original.getBoundingClientRect().width
    if (!width || width === lastWidth) return
    lastWidth = width; win.cancelAnimationFrame(fitFrame)
    fitFrame = win.requestAnimationFrame(() => { if (!disposed) fitPDF() })
  }
  const onResize = () => { layout(); scheduleFit() }
  win.addEventListener('resize', onResize); cleanups.push(() => { win.removeEventListener('resize', onResize); win.cancelAnimationFrame(fitFrame) })
  try { const resize = new win.ResizeObserver(onResize); resize.observe(parent); resize.observe(original); cleanups.push(() => resize.disconnect()) } catch { /* 旧宿主继续使用窗口 resize。 */ }
  layout()
  try {
    statusLabel.textContent = uiText('simple-reading.loading-reading-structure')
    await buildMirror()
    await whileReaderOpen(native.showPDF(), signal)
    mirror?.remove()
    if (disposed) return
    fitPDF()
    pdfScaleAtOpen = native.pdf.currentScale
    syncMirrorZoom()
    const nativeScaleChanged = () => {
      automaticPDFScale = automaticScaleValue()
      scheduleMirrorZoom()
    }
    native.pdf.eventBus.on('scalechanging', nativeScaleChanged)
    cleanups.push(() => { native.pdf.eventBus.off('scalechanging', nativeScaleChanged); win.cancelAnimationFrame(mirrorZoomFrame) })
    scheduleFit()
    statusLabel.textContent = uiText('simple-reading.loading-reading-history')
    const historyLoad = jobs.load()
    try { await whileReaderOpen(historyLoad, signal, 10000) }
    catch (error) {
      if (error instanceof ReadingClosedError) throw error
      historyState = error instanceof ReadingHistoryTimeoutError ? 'slow' : 'failed'
      if (historyState === 'slow') void historyLoad.then(() => {
        if (disposed) return
        historyState = 'ready'
        if (!task) {
          const loaded = savedID ? jobs.get(savedID) : jobs.find(native.identity, languages)
          if (loaded && sameReadingSource(loaded, native.identity) && loaded.strategy === SIMPLE_READING_STRATEGY) task = loaded
        }
        render()
      }, () => { if (!disposed) { historyState = 'failed'; render() } })
    }
    if (disposed) return
    task = savedID ? jobs.get(savedID) : jobs.find(native.identity, languages)
    if (savedID && (!task || !sameReadingSource(task, native.identity) || task.strategy !== SIMPLE_READING_STRATEGY)) throw new Error(uiText('simple-reading.this-translation-does-not-match-the-current'))
    retainTask(); ready = true; cleanups.push(jobs.subscribe(render)); render()
  } catch (error) { await close(); throw error }
}
