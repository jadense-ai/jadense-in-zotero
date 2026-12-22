/** 两个对话宿主共享证据预览与点击导航；事件委托保留流式渲染后的定位能力。 */
import type { ChatEvidence } from '@/chat/evidence'
import { navigateDocument, type DocumentHost } from './pdf-document'
import { openChatSource } from './research-context'
import { readChatFile } from './chat-files'
import { renderAgentPDFPage } from './agent-pdf'
import { uiText } from './ui-preferences'
import type { ZoteroLike } from './runtime'
import { actionIcon, element } from './ui/controls'

type EvidenceReference = { number: string; entry: ChatEvidence['entries'][number] }
const bindings = new WeakMap<HTMLElement, { set(evidence?: ChatEvidence): void; sources(button: HTMLButtonElement, references: EvidenceReference[]): void; close(): void }>()
const sourceLists = new WeakMap<HTMLElement, string>()
const activeSurfaces = new WeakMap<Document, () => void>()

async function previewUploadedPage(host: ZoteroLike, entry: ChatEvidence['entries'][number], trigger?: HTMLElement) {
  if (!entry.uploadId) throw new Error(uiText('chat-evidence-ui.the-upload-identity-is-unavailable'))
  const file = await readChatFile({ id: entry.uploadId, name: entry.source.title, mimeType: 'application/pdf', size: 0 })
  if (!file?.bytes?.byteLength) throw new Error(uiText('chat-evidence-ui.this-old-upload-has-no-original-pdf'))
  const controller = new AbortController()
  const win = host.getMainWindow?.() ?? globalThis as unknown as Window
  const doc = win.document
  const panel = element(doc, 'aside', 'jdx-evidence-page-preview')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', uiText('chat-evidence-ui.page-image', { pageLabel: entry.pageLabel }))
  const header = element(doc, 'header', 'jdx-evidence-page-preview-heading')
  const title = element(doc, 'strong', '', `${entry.source.title} · ${uiText('chat-evidence-ui.page')} ${entry.pageLabel} ${uiText('chat-evidence-ui.symbol')}`.trim())
  const close = element(doc, 'button', 'jdx-evidence-sources-close')
  close.type = 'button'
  actionIcon(close, 'close', uiText('chat-evidence-ui.close-page-image'))
  const dismiss = (restoreFocus = false) => {
    controller.abort()
    win.removeEventListener('keydown', escape)
    panel.remove()
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); dismiss(true) } }
  close.addEventListener('click', () => dismiss(true))
  win.addEventListener('keydown', escape, { once: true })
  const loading = element(doc, 'p', 'jdx-evidence-page-preview-loading', uiText('chat-evidence-ui.opening-the-local-page-image'))
  header.append(title, close)
  panel.append(header, loading)
  ;(doc.body || doc.documentElement).append(panel)
  close.focus({ preventScroll: true })
  try {
    const page = await renderAgentPDFPage(host, { kind: 'upload', name: file.name, bytes: file.bytes }, entry.pageIndex + 1, entry.pageLabel, controller.signal)
    if (controller.signal.aborted) return
    const image = element(doc, 'img', 'jdx-evidence-page-preview-image') as HTMLImageElement
    image.src = page.dataUrl
    image.alt = uiText('chat-evidence-ui.page-2', { title: entry.source.title, pageLabel: entry.pageLabel })
    loading.replaceWith(image)
  } catch (error) {
    if (!controller.signal.aborted) loading.textContent = error instanceof Error ? error.message : uiText('chat-evidence-ui.the-page-image-is-unavailable')
  }
}

/** 与 Web App 的 MessageSourceCapsule 一致：消息操作栏只挂触发按钮，列表按需在文档 portal 创建。 */
export function renderEvidenceSources(wrapper: HTMLElement, evidence: ChatEvidence | undefined, complete: boolean) {
  const body = wrapper.querySelector('.jdx-chat-message-body')!
  const references = new Map<string, EvidenceReference>()
  for (const button of Array.from(body.querySelectorAll<HTMLElement>('[data-evidence-id]'))) {
    const entry = evidence?.entries.find(row => row.id === button.dataset.evidenceId)
    if (entry && !references.has(entry.id)) references.set(entry.id, { number: button.dataset.evidenceNumber!, entry })
  }
  const key = JSON.stringify([Boolean(evidence), complete, [...references.values()]])
  if (sourceLists.get(wrapper) === key) return
  bindings.get(wrapper)?.close()
  wrapper.querySelector('[data-evidence-sources-toggle]')?.remove()
  wrapper.querySelector('.jdx-evidence-summary')?.remove()
  sourceLists.set(wrapper, key)
  if (!evidence || (!complete && !references.size)) return
  const doc = wrapper.ownerDocument
  if (!references.size) {
    wrapper.append(element(doc, 'div', 'jdx-evidence-summary', uiText('chat-evidence-ui.no-traceable-original-passages-cited-in-this')))
    return
  }
  const trigger = element(doc, 'button', 'jdx-evidence-sources-toggle')
  trigger.type = 'button'; trigger.dataset.evidenceSourcesToggle = 'true'
  actionIcon(trigger, 'read', uiText('chat-evidence-ui.view-original-sources', { size: references.size }))
  trigger.append(element(doc, 'span', '', uiText('chat-evidence-ui.sources')), element(doc, 'span', 'jdx-evidence-sources-count', String(references.size)))
  trigger.setAttribute('aria-haspopup', 'dialog'); trigger.setAttribute('aria-expanded', 'false')
  trigger.addEventListener('click', () => bindings.get(wrapper)?.sources(trigger, [...references.values()]))
  wrapper.querySelector('.jdx-chat-message-actions')!.append(trigger)
}

export function updateEvidenceInteractions(wrapper: HTMLElement, host: ZoteroLike, status: HTMLElement, evidence?: ChatEvidence) {
  let binding = bindings.get(wrapper)
  if (!binding) {
    const doc = wrapper.ownerDocument, win = doc.defaultView!
    let current: ChatEvidence | undefined, anchor: HTMLElement | undefined, popover: HTMLElement | undefined, sourceMode = false
    let observer: MutationObserver | undefined
    let dismissTimer: number | undefined
    const create = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') => element(doc, tag, className, text)
    const close = (restoreFocus = false) => {
      const previous = anchor
      win.clearTimeout(dismissTimer); dismissTimer = undefined
      if (sourceMode) { anchor?.setAttribute('aria-expanded', 'false'); anchor?.removeAttribute('aria-controls') }
      anchor?.removeAttribute('aria-describedby'); anchor = undefined
      popover?.remove(); popover = undefined; sourceMode = false
      if (activeSurfaces.get(doc) === close) activeSurfaces.delete(doc)
      observer?.disconnect(); observer = undefined
      win.removeEventListener('scroll', scroll, true); win.removeEventListener('resize', dismiss); win.removeEventListener('keydown', escape)
      win.removeEventListener('blur', dismiss); win.removeEventListener('pagehide', dismiss)
      doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('focusin', outside)
      if (restoreFocus && previous?.isConnected) previous.focus({ preventScroll: true })
    }
    const dismiss = () => close()
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(sourceMode) } }
    // 跨 PDF frame 或窗口的事件目标不一定是 Node，不能直接传给 contains。
    const within = (node: Element | undefined | null, other: EventTarget | null) => Boolean(node && other && 'nodeType' in other && node.contains(other as Node))
    const outside = (event: Event) => { if (!within(popover, event.target) && !within(anchor, event.target)) close() }
    const scroll = (event: Event) => {
      if (within(popover, event.target)) return
      const bounds = anchor?.getBoundingClientRect()
      if (bounds && (Math.abs(bounds.top - anchorTop) > 1 || Math.abs(bounds.left - anchorLeft) > 1)) close()
    }
    let anchorTop = 0, anchorLeft = 0
    const scheduleClose = () => { win.clearTimeout(dismissTimer); dismissTimer = win.setTimeout(close, 180) }
    const target = (event: Event) => (event.target as Element | null)?.closest<HTMLElement>('[data-evidence-id]')
    // 两种证据浮层共用定位、主题和生命周期，且每个宿主最多打开一个。
    const mount = (button: HTMLElement, surface: HTMLElement, dialog = false) => {
      activeSurfaces.get(doc)?.(); close(); anchor = button; popover = surface; sourceMode = dialog
      activeSurfaces.set(doc, close)
      surface.id = `jdx-evidence-surface-${Math.random().toString(36).slice(2)}`
      if (dialog) { button.setAttribute('aria-expanded', 'true'); button.setAttribute('aria-controls', surface.id) }
      else button.setAttribute('aria-describedby', surface.id)
      const computed = win.getComputedStyle(wrapper)
      for (const token of ['surface', 'text', 'muted', 'line-strong', 'green', 'font-scale', 'subtle', 'active-bg', 'active-text']) surface.style.setProperty(`--jdx-${token}`, computed.getPropertyValue(`--jdx-${token}`))
      surface.style.fontFamily = computed.fontFamily
      ;(doc.body || doc.documentElement).append(surface)
      surface.style.maxWidth = `${Math.max(120, Math.min(dialog ? 400 : 344, win.innerWidth - 24))}px`
      const bounds = button.getBoundingClientRect(), card = surface.getBoundingClientRect()
      anchorTop = bounds.top; anchorLeft = bounds.left
      surface.style.left = `${Math.max(12, Math.min(dialog ? bounds.right - card.width : bounds.left, win.innerWidth - card.width - 12))}px`
      surface.style.top = `${Math.max(12, bounds.top > card.height + 20 ? bounds.top - card.height - 8 : Math.min(bounds.bottom + 8, win.innerHeight - card.height - 12))}px`
      win.addEventListener('scroll', scroll, true); win.addEventListener('resize', dismiss); win.addEventListener('keydown', escape)
      // 悬停预览与来源列表都响应外部输入；PDF frame 内的输入通过宿主失焦回收。
      win.addEventListener('blur', dismiss); win.addEventListener('pagehide', dismiss)
      doc.addEventListener('pointerdown', outside, true); doc.addEventListener('focusin', outside)
      // Focusing the embedded PDF can leave this surface without blurring the
      // parent window or emitting focusin in its document (relatedTarget can be null).
      if (dialog) surface.addEventListener('focusout', event => {
        if (anchor && popover === surface && !within(surface, event.relatedTarget) && !within(anchor, event.relatedTarget)) close()
      })
      observer = new (win as Window & typeof globalThis).MutationObserver(() => {
        const readerTab = wrapper.closest('item-details')
        if (!wrapper.isConnected || !anchor?.isConnected || !popover?.isConnected || wrapper.closest('[hidden], [collapsed]:not([collapsed="false"])')
          || (readerTab && !readerTab.classList.contains('deck-selected'))) close()
      })
      observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'collapsed', 'class'] })
    }
    const show = (event: Event) => {
      if (sourceMode) return
      const button = target(event), entry = current?.entries.find(row => row.id === button?.dataset.evidenceId)
      if (!button || !entry) return
      // 只有回到有效引用才取消关闭；普通正文的冒泡 mouseover 必须保留离开计时。
      win.clearTimeout(dismissTimer); dismissTimer = undefined
      if (anchor === button) return
      const preview = create('aside', 'jdx-evidence-preview')
      preview.setAttribute('role', 'tooltip')
      preview.addEventListener('mouseenter', () => win.clearTimeout(dismissTimer))
      preview.addEventListener('mouseleave', scheduleClose)
      const number = button.dataset.evidenceNumber
      const position = entry.kind === 'metadata'
        ? uiText('chat-evidence-ui.item-abstract')
        : uiText('analysis-workspace.page', { pageLabel: entry.pageLabel })
      const previewUpload = entry.navigation === 'upload' || entry.kind === 'image'
      preview.append(create('span', 'jdx-evidence-preview-label',
        uiText('chat-evidence-ui.citation', { number, position, value: entry.kind === 'image' ? uiText('chat-evidence-ui.page-image-3') : '' })),
        create('strong', 'jdx-evidence-preview-title', entry.source.title),
        create('blockquote', 'jdx-evidence-preview-quote', entry.quote),
        create('span', 'jdx-evidence-preview-hint', entry.uploadId
          ? previewUpload
            ? uiText('chat-evidence-ui.click-to-preview-the-uploaded-pdf-page')
            : uiText('chat-evidence-ui.the-uploaded-file-excerpt-is-saved-in')
          : entry.navigation === 'item'
            ? uiText('chat-evidence-ui.click-to-locate-the-zotero-item')
            : entry.rects.length
              ? uiText('chat-evidence-ui.click-the-citation-to-open-the-passage')
              : uiText('chat-evidence-ui.passage-coordinates-unavailable-click-to-open-the')))
      mount(button, preview)
    }
    wrapper.addEventListener('mouseover', show); wrapper.addEventListener('focusin', show)
    wrapper.addEventListener('mouseout', event => { if (!sourceMode && target(event) && !within(target(event), event.relatedTarget)) scheduleClose() })
    wrapper.addEventListener('focusout', event => { if (!sourceMode && target(event)) close() })
    const navigate = (button: HTMLElement) => {
      const entry = current?.entries.find(row => row.id === button.dataset.evidenceId)
      close(sourceMode)
      if (!entry) return
      if (entry.uploadId && entry.navigation !== 'upload' && entry.kind !== 'image') {
        status.textContent = uiText('chat-evidence-ui.this-citation-comes-from-an-uploaded-file')
        status.dataset.state = 'success'
        return
      }
      button.setAttribute('aria-busy', 'true')
      const operation = entry.uploadId
        ? previewUploadedPage(host, entry, button)
        : entry.navigation === 'item'
          ? openChatSource(host as Parameters<typeof openChatSource>[0], {
              id: `zotero:${entry.source.libraryID}/${entry.source.itemKey}:item`,
              kind: 'item',
              itemID: entry.source.itemID,
              libraryID: entry.source.libraryID,
              itemKey: entry.source.itemKey,
              title: entry.source.title,
              citation: entry.source.title,
              text: '',
            }).then(opened => { if (!opened) throw new Error('unavailable') })
          : navigateDocument(host as unknown as DocumentHost, entry.source, { pageIndex: entry.pageIndex, rects: entry.rects })
      void operation.then(() => {
        status.textContent = entry.uploadId
          ? uiText('chat-evidence-ui.opened-the-local-image-for-page-of', { pageLabel: entry.pageLabel })
          : entry.navigation === 'item'
            ? uiText('chat-evidence-ui.located-the-zotero-item')
            : uiText('chat-evidence-ui.opened-page', { pageLabel: entry.pageLabel, value: entry.rects.length ? uiText('chat-evidence-ui.at-the-original-passage') : uiText('chat-evidence-ui.page-location-only') })
        status.dataset.state = 'success'
      }).catch(() => {
        status.textContent = uiText('chat-evidence-ui.the-original-pdf-changed-or-is-unavailable')
        status.dataset.state = 'error'
      }).finally(() => button.removeAttribute('aria-busy'))
    }
    wrapper.addEventListener('click', event => {
      const button = target(event)
      if (button) { event.preventDefault(); event.stopPropagation(); navigate(button) }
    })
    binding = {
      close,
      set(value) { if (JSON.stringify(current) !== JSON.stringify(value)) close(); current = value },
      sources(button, references) {
        if (sourceMode && anchor === button) { close(true); return }
        const panel = create('aside', 'jdx-evidence-sources')
        panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', uiText('chat-evidence-ui.sources-2'))
        const header = create('header', 'jdx-evidence-sources-heading')
        const title = create('strong', '', uiText('chat-evidence-ui.sources-2'))
        const dismissButton = create('button', 'jdx-evidence-sources-close')
        dismissButton.type = 'button'; actionIcon(dismissButton, 'close', uiText('chat-evidence-ui.close-sources'))
        dismissButton.addEventListener('click', () => close(true))
        header.append(title, create('span', 'jdx-evidence-sources-count', String(references.length)), dismissButton)
        const list = create('ol', 'jdx-evidence-source-list')
        for (const { number, entry } of references) {
          const item = create('li', 'jdx-evidence-source-item'), row = create('button', 'jdx-evidence-source')
          row.type = 'button'; row.dataset.evidenceId = entry.id; row.dataset.evidenceNumber = number; row.title = entry.source.title
          row.setAttribute('aria-label', uiText('chat-evidence-ui.citation-open-original-passage', { number, title: entry.source.title }))
          const content = create('span', 'jdx-evidence-source-content')
          content.append(create('span', 'jdx-evidence-source-title', `${entry.kind === 'image' ? `${uiText('chat-evidence-ui.page-image-2')} · ` : entry.kind === 'metadata' ? `${uiText('paper-card.abstract')} · ` : ''}${entry.source.title}`),
            create('span', 'jdx-evidence-source-quote', entry.quote))
          row.append(create('span', 'jdx-evidence-source-number', number), content)
          row.addEventListener('click', () => navigate(row)); item.append(row); list.append(item)
        }
        panel.append(header, list); mount(button, panel, true); dismissButton.focus({ preventScroll: true })
      },
    }; bindings.set(wrapper, binding)
  }
  binding.set(evidence)
}
