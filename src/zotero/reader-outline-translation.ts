import { OutlineTranslationEditError, type OutlineTitle, type OutlineTranslationRuntime, type OutlineTranslations } from './pdf-outline-translation'
import { openOutlineEditor, OUTLINE_EDITOR_STYLE } from './reader-outline-editor'
import { readerTranslationIcon } from './reader-tools'
import type { ZoteroLike } from './runtime'
import { createActionIcon } from './ui/controls'
import { initializeUiLocale, readFontScale, uiText } from './ui-preferences'

type NativeOutlineItem = {
  title: string
  items?: NativeOutlineItem[]
  expanded?: boolean
  expandedBak?: boolean
  matched?: boolean
  childMatched?: boolean
}
type NativeOutlineState = {
  outline?: NativeOutlineItem[] | null
  outlineQuery?: string
  sidebarOpen?: boolean
  primaryReadingModeEnabled?: boolean
  secondaryReadingModeEnabled?: boolean
}
type NativeReader = {
  itemID: number
  type?: string
  _initPromise?: Promise<unknown>
  _iframeWindow?: Window
  _internalReader?: {
    _state?: NativeOutlineState
    _baseViewOutline?: NativeOutlineItem[] | null
    _updateState?: (change: Pick<NativeOutlineState, 'outline'>) => void
  }
}
type ReaderEvent = { reader: NativeReader; doc: Document }
type ReaderAPI = {
  _readers?: NativeReader[]
  registerEventListener?: (type: 'renderToolbar', handler: (event: ReaderEvent) => void, pluginID: string) => void
  unregisterEventListener?: (type: 'renderToolbar', handler: (event: ReaderEvent) => void) => void
}

const SIDEBAR = '#sidebarContainer'
const BUTTON = 'data-jadense-outline-translate'
const EDIT = 'data-jadense-outline-edit'
const ACTION = `:is([${BUTTON}], [${EDIT}])`
const STYLE = `
@import url("chrome://jadense-in-zotero/content/theme.css");
${SIDEBAR} .sidebar-toolbar .end:has(> [${BUTTON}]:not([hidden])){display:flex;align-items:center;min-width:0}
${SIDEBAR} .sidebar-toolbar .end:has(> [${BUTTON}]:not([hidden])) .search-box{min-width:0}
${SIDEBAR} .sidebar-toolbar .end:has(> [${BUTTON}]:not([hidden])) .search-box input{min-width:0}
${SIDEBAR} .sidebar-toolbar .end:has(> [${BUTTON}]:not([hidden])) .search-box .btn{flex:none}
${ACTION}{flex:none}
${ACTION}[hidden]{display:none}
${ACTION} svg{width:16px;height:16px}
${ACTION}:focus-visible{outline:2px solid var(--color-focus-search,Highlight);outline-offset:-2px}
[${BUTTON}][aria-disabled=true]{cursor:default}
[${BUTTON}][aria-busy=true] svg{display:none}
[${BUTTON}][aria-busy=true]::after{content:"";width:12px;height:12px;border:2px solid currentColor;border-inline-end-color:transparent;border-radius:50%;animation:jdx-outline-translate-spin .9s linear infinite}
@keyframes jdx-outline-translate-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){[${BUTTON}][aria-busy=true]::after{animation:none}}
${OUTLINE_EDITOR_STYLE}
`

function isReadingMode(state?: NativeOutlineState) {
  return state?.primaryReadingModeEnabled || state?.secondaryReadingModeEnabled
}

/** These fields mirror the native outline filter when its query is already active. */
function refreshSearch(items: NativeOutlineItem[], query: string): boolean {
  let anyMatched = false
  for (const item of items) {
    if (!('expandedBak' in item)) item.expandedBak = item.expanded
    item.matched = item.title.toLowerCase().includes(query)
    item.childMatched = false
    if (item.items?.length) {
      delete item.expanded
      item.childMatched = refreshSearch(item.items, query)
      if (item.childMatched) item.expanded = true
    }
    anyMatched ||= item.matched || item.childMatched
  }
  return anyMatched
}

class OutlineControl {
  private readonly button: HTMLButtonElement
  private readonly editButton: HTMLButtonElement
  private readonly style: HTMLStyleElement
  private readonly titleChanges = new Map<NativeOutlineItem, { original: string; translated: string }>()
  private observer?: MutationObserver
  private unsubscribe?: () => void
  private closeEditor?: () => void
  private disposed = false
  private currentSignature?: string
  private lookupGeneration = 0
  private needsLookup = true
  private translations: OutlineTranslations | null = null
  private preferTranslation = true
  private busy = false
  private failed = false

  constructor(private readonly reader: NativeReader, private readonly doc: Document, private readonly runtime: OutlineTranslationRuntime, private readonly host: ZoteroLike, private readonly onClose: () => void) {
    this.button = this.toolbarButton(BUTTON, readerTranslationIcon(doc))
    this.button.addEventListener('click', this.onClick)
    this.editButton = this.toolbarButton(EDIT, createActionIcon(doc, 'edit'))
    this.editButton.title = uiText('reader-outline-editor.edit-outline-translation')
    this.editButton.setAttribute('aria-label', this.editButton.title)
    this.editButton.setAttribute('aria-haspopup', 'dialog')
    this.editButton.addEventListener('click', this.onEdit)
    this.style = doc.createElement('style')
    this.style.textContent = STYLE
    doc.defaultView?.addEventListener('pagehide', this.onClose, { once: true })
  }

  private toolbarButton(attribute: string, icon: SVGSVGElement) {
    const button = this.doc.createElement('button')
    button.type = 'button'
    button.className = 'toolbar-button'
    button.tabIndex = -1
    button.hidden = true
    button.setAttribute(attribute, '')
    button.append(icon)
    return button
  }

  private setVisible(button: HTMLButtonElement, visible: boolean) {
    button.hidden = !visible
    if (visible) button.setAttribute('data-tabstop', '1')
    else button.removeAttribute('data-tabstop')
  }

  async start() {
    try {
      await this.reader._initPromise
      const win = this.doc.defaultView
      if (this.disposed || !win || !this.reader._internalReader?._updateState || !this.doc.body) return
      this.doc.head?.append(this.style)
      this.unsubscribe = this.runtime.subscribe(this.reader.itemID, () => this.sync(true))
      this.observer = new win.MutationObserver(records => {
        if (!this.button.isConnected || records.some(record => {
          const element = record.target.nodeType === 1 ? record.target as Element : record.target.parentElement
          return element === this.doc.body || element?.id === 'readingMode' || element?.closest(SIDEBAR)
        })) this.sync()
      })
      // Gecko ContentDocument APIs expect an options object from their own realm.
      const options: MutationObserverInit = new win.Object()
      options.childList = true
      options.subtree = true
      options.characterData = true
      options.attributes = true
      options.attributeFilter = new win.Array('aria-selected', 'class')
      this.observer.observe(this.doc.body, options)
      this.sync()
    } catch {
      this.onClose()
    }
  }

  private snapshot() {
    const state = this.reader._internalReader?._state
    if (!state || isReadingMode(state) || !Array.isArray(state.outline)) return
    const nodes: NativeOutlineItem[] = []
    const walk = (items: NativeOutlineItem[]): OutlineTitle[] => Array.from(items, item => {
      nodes.push(item)
      const previous = this.titleChanges.get(item)
      const title = previous?.translated === item.title ? previous.original : item.title
      return { title, items: item.items ? walk(item.items) : [] }
    })
    const outline = walk(state.outline)
    return { state, outline, nodes, signature: JSON.stringify(outline) }
  }

  private sync(refreshCache = false) {
    if (this.disposed) return
    this.needsLookup ||= refreshCache
    try {
      const sidebar = this.doc.querySelector(SIDEBAR)
      const toolbar = sidebar?.querySelector('.sidebar-toolbar .end')
      const selected = sidebar?.querySelector('#viewOutline[aria-selected="true"]')
      const state = this.reader._internalReader?._state
      const visible = Boolean(toolbar && selected && state && 'outline' in state && state.sidebarOpen !== false && !isReadingMode(state))
      if (visible && this.button.hidden) this.needsLookup = true
      this.setVisible(this.button, visible)
      if (toolbar && this.button.parentElement !== toolbar) toolbar.prepend(this.button)
      if (toolbar && this.editButton.parentElement !== toolbar) this.button.after(this.editButton)
      if (!visible) {
        this.setVisible(this.editButton, false)
        return
      }
      const snapshot = this.snapshot()
      const hasTitles = Boolean(snapshot?.nodes.some(item => item.title.trim()))
      if (snapshot?.signature !== this.currentSignature) {
        this.currentSignature = snapshot?.signature
        this.translations = null
        this.failed = false
        this.lookupGeneration++
        this.needsLookup = true
      }
      if (snapshot && hasTitles && this.needsLookup) {
        this.needsLookup = false
        void this.lookup(snapshot.outline, snapshot.signature)
      }
      if (snapshot) this.applyTitles(snapshot)
      this.setVisible(this.editButton, Boolean(hasTitles && this.translations && !this.busy && this.translations.titles.length === snapshot?.nodes.length))
      let label = uiText('reader-outline-translation.translate-outline')
      if (this.busy) label = uiText('reader-outline-translation.translating-outline')
      else if (!snapshot) label = uiText('reader-outline-translation.loading-outline')
      else if (!hasTitles) label = uiText('reader-outline-translation.this-pdf-has-no-outline')
      else if (this.failed) label = uiText('reader-outline-translation.outline-translation-failed-try-again')
      else if (this.translations) {
        label = this.preferTranslation ? uiText('reader-outline-translation.show-original-outline') : uiText('reader-outline-translation.show-translated-outline')
      }
      this.button.title = label
      this.button.setAttribute('aria-label', label)
      this.button.setAttribute('aria-disabled', String(this.busy || !hasTitles))
      this.button.setAttribute('aria-busy', String(this.busy))
    } catch { this.onClose() }
  }

  private async lookup(outline: OutlineTitle[], signature: string) {
    const generation = ++this.lookupGeneration
    try {
      const translations = await this.runtime.lookup(this.reader.itemID, outline)
      if (this.disposed || generation !== this.lookupGeneration || signature !== this.currentSignature) return
      this.translations = translations
      if (translations) this.failed = false
      this.sync()
    } catch { /* Cache lookups should remain silent. */ }
  }

  private applyTitles(snapshot: NonNullable<ReturnType<OutlineControl['snapshot']>>) {
    const titles = this.preferTranslation ? this.translations?.titles : undefined
    if (titles && titles.length !== snapshot.nodes.length) return
    let changed = false
    snapshot.nodes.forEach((item, index) => {
      const previous = this.titleChanges.get(item)
      const original = previous?.translated === item.title ? previous.original : item.title
      const title = titles?.[index] || original
      if (title === item.title) return
      if (title === original) this.titleChanges.delete(item)
      else this.titleChanges.set(item, { original, translated: title })
      item.title = title
      changed = true
    })
    if (changed) this.renderTitles(snapshot.state)
  }

  private renderTitles(state: NativeOutlineState) {
    const win = this.doc.defaultView as (Window & typeof globalThis & { wrappedJSObject?: Window & typeof globalThis }) | null
    if (!win || !state.outline) return
    if (state.outlineQuery) refreshSearch(state.outline, state.outlineQuery.toLowerCase())
    const realm = win.wrappedJSObject ?? win
    const change = new realm.Object() as Pick<NativeOutlineState, 'outline'>
    // A shallow copy triggers the native React view, preserving all item objects and navigation targets.
    change.outline = state.outline.slice()
    this.reader._internalReader?._updateState?.(change)
  }

  private onClick = async () => {
    if (this.disposed || this.busy || this.button.hidden) return
    const snapshot = this.snapshot()
    if (!snapshot?.nodes.some(item => item.title.trim())) return
    if (this.translations) {
      this.preferTranslation = !this.preferTranslation
      this.sync()
      return
    }
    this.busy = true
    this.failed = false
    this.sync()
    try {
      const translation = await this.runtime.translate(this.reader.itemID, snapshot.outline)
      if (!this.disposed && this.currentSignature === snapshot.signature) {
        this.lookupGeneration++
        this.translations = translation
        this.preferTranslation = true
      }
    } catch {
      if (this.currentSignature === snapshot.signature && !this.translations) this.failed = true
    } finally {
      this.busy = false
      this.sync()
    }
  }

  private onEdit = () => {
    if (this.disposed || this.editButton.hidden || this.closeEditor) return
    const snapshot = this.snapshot()
    const previous = this.translations
    if (!snapshot || !previous || snapshot.signature !== this.currentSignature || previous.titles.length !== snapshot.nodes.length) return
    this.closeEditor = openOutlineEditor(this.doc, snapshot.outline, previous.titles, readFontScale(this.host), async titles => {
      if (this.snapshot()?.signature !== snapshot.signature) {
        throw new OutlineTranslationEditError('stale')
      }
      try {
        await this.runtime.save(this.reader.itemID, snapshot.outline, previous, titles)
      } catch (error) {
        if (error instanceof OutlineTranslationEditError && error.code === 'stale') this.sync(true)
        throw error
      }
    }, () => {
      this.closeEditor = undefined
      if (!this.disposed && !this.editButton.hidden) this.editButton.focus({ preventScroll: true })
    })
  }

  destroy() {
    if (this.disposed) return
    this.disposed = true
    this.observer?.disconnect()
    this.unsubscribe?.()
    this.closeEditor?.()
    this.doc.defaultView?.removeEventListener('pagehide', this.onClose)
    this.button.removeEventListener('click', this.onClick)
    this.editButton.removeEventListener('click', this.onEdit)
    this.button.remove()
    this.editButton.remove()
    this.style.remove()
    try {
      for (const [item, previous] of this.titleChanges) {
        if (item.title === previous.translated) item.title = previous.original
      }
      const reader = this.reader._internalReader
      const state = reader?._state
      if (state && this.titleChanges.size) {
        if (!isReadingMode(state)) this.renderTitles(state)
        // Zotero restores this tree after leaving Simple Reading. Keep its filter
        // results consistent with the restored native titles when unloading here.
        else if (reader?._baseViewOutline && state.outlineQuery) refreshSearch(reader._baseViewOutline, state.outlineQuery.toLowerCase())
      }
    } catch { /* Host objects can be gone by pagehide. */ }
    this.titleChanges.clear()
  }
}

export function registerReaderOutlineTranslation(host: ZoteroLike, pluginID: string, runtime: OutlineTranslationRuntime): () => void {
  const api = (host as ZoteroLike & { Reader?: ReaderAPI }).Reader
  if (!api?.registerEventListener) return () => undefined
  initializeUiLocale(host)
  const controls = new Map<Document, OutlineControl>()
  let stopped = false
  const mount = ({ reader, doc }: ReaderEvent) => {
    if (stopped || reader.type !== 'pdf' || controls.has(doc)) return
    const control = new OutlineControl(reader, doc, runtime, host, () => {
      controls.delete(doc)
      control.destroy()
    })
    controls.set(doc, control)
    void control.start()
  }
  try { api.registerEventListener('renderToolbar', mount, pluginID) }
  catch { return () => undefined }
  for (const reader of api._readers ?? []) {
    try {
      const doc = reader._iframeWindow?.document
      if (doc) mount({ reader, doc })
    } catch { /* Ignore restored readers whose documents have closed. */ }
  }
  return () => {
    if (stopped) return
    stopped = true
    try { api.unregisterEventListener?.('renderToolbar', mount) } catch { /* Host shutdown can remove Reader first. */ }
    for (const control of controls.values()) {
      try { control.destroy() } catch { /* One closed window must not prevent other readers from being restored. */ }
    }
    controls.clear()
  }
}
