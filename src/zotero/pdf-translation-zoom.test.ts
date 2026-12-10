// @vitest-environment jsdom
/** 真实 PDF 控制器接缝：缩放只改变阅读状态，不派发翻译；保留锚点及同步语义。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openPDFTranslation, stopPDFTranslationReaders, type PDFReadingState } from './pdf-translation-reader'
import { initializeUiLocale } from './ui-preferences'
import type { ZoteroLike } from './runtime'

const jobs = vi.hoisted(() => ({ get: vi.fn(), openOrStart: vi.fn(), start: vi.fn(), retry: vi.fn(), hasOutput: vi.fn(),
  isActive: () => false, retain: () => () => {}, subscribe: () => () => {}, bytes: async () => new Uint8Array([1]) }))
vi.mock('./pdf-translation-jobs', () => ({ pdfTranslationJobs: () => jobs }))
vi.mock('./translation-budget-settings', () => ({ wireReadingBudgetSettings: () => () => {} }))

/** 只替换内容 PDF.js API；挂载、输入、按钮和原生状态同步运行真实实现。 */
async function mount(linked = true, hasOutput = true, readerTheme?: { id: string; background: string; foreground: string }, nativeScaleValue = '1.2', initialLeft = '') {
  document.body.innerHTML = '<div><iframe id="original"></iframe></div>'
  const original = document.querySelector<HTMLIFrameElement>('#original')!, nativeWindow = original.contentWindow!
  original.style.left = initialLeft
  const events = new Map<string, () => void>(), container = document.createElement('div')
  container.scrollTop = 1350
  const pages = [0, 1000, 2000].map(top => {
    const div = document.createElement('div')
    Object.defineProperties(div, { offsetTop: { get: () => top }, offsetHeight: { get: () => 1000 } })
    return { div }
  })
  let currentScale = 1.2, currentScaleValue = nativeScaleValue
  const native = { pagesCount: 3, currentPageNumber: 2, pagesRotation: 90,
    container, getPageView: (index: number) => pages[index],
    get currentScale() { return currentScale },
    set currentScale(value: number) { currentScale = value; currentScaleValue = String(value) },
    get currentScaleValue() { return currentScaleValue },
    set currentScaleValue(value: string) {
      currentScaleValue = String(value)
      if (/^(?:auto|page-width|page-fit|page-height)$/u.test(currentScaleValue)) currentScale = 1.35
    },
    eventBus: { on: (name: string, callback: () => void) => events.set(name, callback), off() {}, dispatch: vi.fn() } }
  Object.assign(nativeWindow, { PDFViewerApplication: { pdfViewer: native } })
  if (readerTheme) {
    Object.assign(nativeWindow, { theme: readerTheme })
    nativeWindow.document.documentElement.dataset.colorScheme = readerTheme.id
    nativeWindow.document.documentElement.style.setProperty('--background-color', readerTheme.background)
  }
  let state: PDFReadingState = { page: 1, fraction: 0, scale: 1, rotation: 0 }
  let appliedTheme: { id: string; background: string; foreground: string } | undefined
  let notify: (state: string) => void = () => {}
  const viewer = { open: async (_bytes: Uint8Array, callback: (state: string) => void) => { notify = callback; return 3 }, stateJSON: () => JSON.stringify(state), set: (value: PDFReadingState) => { state = { ...value } }, setTheme: (value: typeof appliedTheme) => { appliedTheme = value }, find() {}, destroy: async () => {} }
  vi.spyOn(HTMLIFrameElement.prototype, 'srcdoc', 'set').mockImplementation(function (this: HTMLIFrameElement) {
    Object.defineProperty(this, 'contentDocument', { configurable: true, value: document.implementation.createHTMLDocument() })
    Object.assign(this.contentWindow!, { JadensePDFView: viewer })
  })
  const host = { Prefs: { get: (key: string) => key.endsWith('pdfLinkedScroll') ? linked : undefined, set() {} },
    getMainWindow: () => ({ fetch: async () => ({ text: async () => '' }) }) } as unknown as ZoteroLike
  const saved = { id: 'zoom-task', source: { itemID: 1 }, status: 'complete', pages: 3, skipped: [], coverage: { total: 1, translated: 1, failed: 0, preserved: 0, failedPages: [] } }
  jobs.get.mockReturnValue(saved); jobs.hasOutput.mockReturnValue(hasOutput)
  const primaryView = { _iframeWindow: nativeWindow, resize: vi.fn() }
  const reader = { itemID: 1, _internalReader: { _primaryView: primaryView } }
  await openPDFTranslation(host, reader, 'compare', saved.id)
  const control = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.querySelector<T>(`[data-pdf-control="${id}"]`)!
  const change = (value: string) => { const input = control<HTMLInputElement>('zoom'); input.value = value; input.dispatchEvent(new Event('change')) }
  return {
    control, change, native, nativeWindow, events, original, primaryView,
    setAutoScale: (value: number) => { currentScale = value },
    notify: (value: PDFReadingState) => notify(JSON.stringify(value)),
    state: () => state, theme: () => appliedTheme, show: () => openPDFTranslation(host, reader, 'compare', saved.id),
  }
}

beforeEach(() => {
  vi.clearAllMocks(); initializeUiLocale({ locale: 'zh-CN' })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('Components', { utils: { cloneInto: <T>(value: T) => value, exportFunction: <T>(value: T) => value } })
})
afterEach(() => { stopPDFTranslationReaders(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren() })

it('offers local zoom and preserves page, fraction and rotation without translating again', async () => {
  const { control, state, native, change } = await mount()
  expect(control('zoom-in')).not.toBeNull()
  control('zoom-in').click()
  expect(state()).toEqual({ page: 2, fraction: .35, scale: 1.3, rotation: 90 })
  expect(native.currentScale).toBe(1.3)
  change('160')
  expect(state().scale).toBe(1.6)
  control('zoom-reset').click()
  expect(state().scale).toBe(1)
  expect(jobs.start).not.toHaveBeenCalled(); expect(jobs.retry).not.toHaveBeenCalled(); expect(jobs.openOrStart).not.toHaveBeenCalled()
})

it('zooms only the translation when scroll is unlinked and keeps the controls open', async () => {
  const { control, state, native, show } = await mount(false)
  control('more-toggle').click()
  const menu = control('zoom-in').closest('.jdx-pdf-translation-popover') as HTMLElement
  control('zoom-in').click(); control('zoom-in').click()
  expect(state().scale).toBe(1.4); expect(native.currentScale).toBe(1.2)
  expect(menu.hidden).toBe(false)
  await show()
  expect(native.currentScale).toBe(1.2); expect(state().scale).toBe(1.4)
  document.querySelectorAll<HTMLElement>('[data-pdf-control="view"] [role="option"]')[2]!.click()
  control('zoom-in').click()
  expect(native.currentScale).toBe(1.2); expect(state().scale).toBe(1.5)
})

it('normalizes optional input and reflects original-side zoom', async () => {
  const { change, control, state, native, events } = await mount()
  expect(document.querySelector('.jdx-pdf-translation')?.getAttribute('data-pdf-artifact-revision'), document.querySelector('.jdx-pdf-status-content')?.textContent ?? '').toBe('legacy')
  change(''); expect(state().scale).toBe(1.2)
  change('999'); expect(state().scale).toBe(5); expect(control('zoom-in').hasAttribute('disabled')).toBe(true)
  change('1'); expect(state().scale).toBe(.25); expect(control('zoom-out').hasAttribute('disabled')).toBe(true)
  // 原文获得操作主导权后，原生缩放即时回显到译文百分比。
  const original = document.querySelector<HTMLIFrameElement>('#original')!
  original.contentWindow!.dispatchEvent(new Event('pointerdown'))
  original.contentWindow!.dispatchEvent(new Event('pointerup'))
  native.currentScale = 1.75; events.get('scalechanging')?.()
  expect(control<HTMLInputElement>('zoom').value).toBe('175')
  const input = control<HTMLInputElement>('zoom'); input.focus(); input.value = '18'
  native.currentScale = 1.8; events.get('scalechanging')?.()
  expect(input.value).toBe('18')
  input.value = '190'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  expect(state().scale).toBe(1.9)
  input.value = ''; input.blur(); expect(input.value).toBe('190')
})

it('disables zoom until a readable PDF exists', async () => {
  const { control } = await mount(true, false)
  for (const id of ['zoom', 'zoom-in', 'zoom-out', 'zoom-reset']) expect(control(id)?.hasAttribute('disabled')).toBe(true)
})

it('follows live native PDF theme changes without changing the reading position', async () => {
  const { nativeWindow, state, theme } = await mount(true, true, { id: 'dark', background: '#2e3440', foreground: '#d8dee9' })
  const panel = document.querySelector<HTMLElement>('.jdx-pdf-translation')!
  expect(theme()).toMatchObject({ id: 'dark', background: '#2e3440', foreground: '#d8dee9', dark: true })
  expect(panel.dataset.theme).toBe('dark')
  expect(panel.style.getPropertyValue('--jdx-reader-background')).toBe('#2e3440')
  const before = state()

  Object.assign(nativeWindow, { theme: { id: 'light', background: '#fff8ea', foreground: '#25221d' } })
  nativeWindow.document.documentElement.dataset.colorScheme = 'light'
  nativeWindow.document.documentElement.style.setProperty('--background-color', '#fff8ea')

  await vi.waitFor(() => expect(theme()).toMatchObject({ id: 'light', background: '#fff8ea', foreground: '#25221d', dark: false }))
  expect(panel.dataset.theme).toBe('light')
  expect(panel.style.getPropertyValue('--jdx-reader-background')).toBe('#fff8ea')
  expect(state()).toEqual(before)
})

it('keeps automatic native zoom presets instead of rewriting them as numeric scales', async () => {
  const { control, native, events, state, original, setAutoScale, show } = await mount(true, true, undefined, 'page-width')
  expect(native.currentScaleValue).toBe('page-width')
  setAutoScale(1.45)
  events.get('scalechanging')?.()
  expect(state().scale).toBe(1.45)
  await show()
  expect(native.currentScaleValue).toBe('page-width')

  control('zoom-in').click()
  expect(native.currentScaleValue).toBe('1.55')
  original.contentWindow!.dispatchEvent(new Event('pointerdown'))
  original.contentWindow!.dispatchEvent(new Event('pointerup'))
  native.currentScaleValue = 'page-width'
  setAutoScale(1.35)
  events.get('scalechanging')?.()
  expect(state().scale).toBe(1.35)
  await show()
  expect(native.currentScaleValue).toBe('page-width')
})

it('pauses translation-to-native scroll and zoom writes while the native selection is active', async () => {
  const { native, original, notify } = await mount(true)
  native.container.scrollTop = 1350
  original.contentWindow!.dispatchEvent(new Event('pointerdown'))
  notify({ page: 3, fraction: .5, scale: 1.8, rotation: 0 })
  expect(native.container.scrollTop).toBe(1350)
  expect(native.currentScale).toBe(1.2)
  window.dispatchEvent(new Event('mouseup'))

  const frame = document.querySelector<HTMLIFrameElement>('.jdx-pdf-translation iframe')!
  frame.contentWindow!.dispatchEvent(new Event('pointerdown'))
  notify({ page: 3, fraction: .5, scale: 1.8, rotation: 0 })
  expect(native.container.scrollTop).toBe(2500)
  expect(native.currentScale).toBe(1.8)
  expect(native.pagesRotation).toBe(0)
})

it('pins the native PDF to the plugin origin, restores its left offset, and notifies host resize on mount and exit', async () => {
  const { control, native, original, primaryView, notify } = await mount(true, true, undefined, 'page-width', '13px')
  expect(original.style.left).toBe('0px')
  await vi.waitFor(() => expect(primaryView.resize).toHaveBeenCalled())
  expect(native.eventBus.dispatch).toHaveBeenCalledWith('resize', expect.anything())
  const frame = document.querySelector<HTMLIFrameElement>('.jdx-pdf-translation iframe')!
  frame.contentWindow!.dispatchEvent(new Event('pointerdown'))
  notify({ page: 2, fraction: .5, scale: 1.8, rotation: 0 })
  expect(native.currentScaleValue).toBe('page-width')
  const resizeCallsBeforeClose = primaryView.resize.mock.calls.length
  control('close-main').click()
  await vi.waitFor(() => expect(original.style.left).toBe('13px'))
  expect(primaryView.resize.mock.calls.length).toBeGreaterThan(resizeCallsBeforeClose)
})
