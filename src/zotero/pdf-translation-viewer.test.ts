/** 执行实际译文 viewer 脚本，覆盖 PDF.js 当前页与视口顶部页不同的滚动场景。 */
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('anchors to the top visible page and sets vertical position without page-navigation side effects', () => {
  const container = { scrollTop: 800, scrollLeft: 45, clientHeight: 700 }
  const pages = [0, 1000, 2000].map(top => ({ div: {
    get offsetTop() { return container.clientHeight ? top : 0 },
    get offsetHeight() { return container.clientHeight ? 1000 : 0 },
  } }))
  const viewer = {
    currentScale: 1, pagesRotation: 0, pagesCount: 3,
    get currentPageNumber() { return 2 },
    set currentPageNumber(_page: number) { container.scrollLeft = 0; container.scrollTop = 1000 },
    getPageView(index: number) { return pages[index] },
  }
  const window = { addEventListener() {}, JadensePDFView: undefined as unknown as { state(): { page: number; fraction: number }; set(state: { page: number; fraction: number; scale: number; rotation: number }): void } }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  let viewerOptions: Record<string, unknown> | undefined
  runInNewContext(source, {
    window, document: { getElementById: () => container },
    EventBus: class { on() {} }, PDFViewer: function (options: Record<string, unknown>) { viewerOptions = options; return viewer },
    PDFLinkService: class { setViewer() {} }, PDFFindController: class {},
    cancelAnimationFrame() {}, requestAnimationFrame() { return 1 },
  })
  expect(viewerOptions).toMatchObject({ removePageBorders: true })
  expect(window.JadensePDFView.state()).toMatchObject({ page: 1, fraction: .8 })
  window.JadensePDFView.set({ page: 1, fraction: .6, scale: 1, rotation: 0 })
  expect(container).toMatchObject({ scrollTop: 600, scrollLeft: 45 })
  container.scrollTop = 2300
  expect(window.JadensePDFView.state()).toMatchObject({ page: 3, fraction: .3 })
  // iframe 隐藏时所有页面几何归零；仍应保留阅读位置，并接受原文侧的新锚点。
  window.JadensePDFView.set({ page: 1, fraction: .6, scale: 1, rotation: 0 })
  container.clientHeight = 0
  expect(window.JadensePDFView.state()).toMatchObject({ page: 1, fraction: .6 })
  window.JadensePDFView.set({ page: 2, fraction: .25, scale: 1, rotation: 0 })
  const anchor = window.JadensePDFView.state()
  expect(anchor).toMatchObject({ page: 2, fraction: .25 })
  container.clientHeight = 700
  window.JadensePDFView.set({ ...anchor, scale: 1, rotation: 0 })
  expect(container.scrollTop).toBe(1250)
})

it('ignores delayed reverse events during the quiet window but flushes a real scroll that arrives inside it', async () => {
  const callbacks = new Map<string, () => void>()
  const container = { clientHeight: 700, scrollTop: 0 }
  const viewer = {
    currentScale: 1, currentPageNumber: 1, pagesCount: 2, pagesRotation: 0,
    getPageView: (index: number) => ({ div: { offsetTop: index * 1000, offsetHeight: 1000 } }),
    setDocument() { callbacks.get('pagesinit')?.() }, onePageRendered: Promise.resolve(),
  }
  let nextID = 1, now = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  const frames = new Map<number, () => void>()
  const windowListeners = new Map<string, Set<() => void>>()
  const window = {
    addEventListener(name: string, callback: () => void) {
      const listeners = windowListeners.get(name) ?? new Set()
      listeners.add(callback)
      windowListeners.set(name, listeners)
    },
    setTimeout(callback: () => void, delay: number) {
      const id = nextID++
      timers.set(id, { at: now + delay, callback })
      return id
    },
    clearTimeout(id: number) { timers.delete(id) },
    JadensePDFView: undefined as unknown as {
      open(bytes: Uint8Array, callback: (state: string) => void, source: string): Promise<number>
      set(state: { page: number; fraction: number; scale: number; rotation: number }): void
    },
  }
  const flushFrame = () => {
    const pending = [...frames.values()]
    frames.clear()
    for (const callback of pending) callback()
  }
  const advance = (delay: number) => {
    now += delay
    for (const [id, timer] of [...timers]) {
      if (timer.at > now) continue
      timers.delete(id)
      timer.callback()
    }
  }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => container },
    EventBus: class { on(name: string, callback: () => void) { callbacks.set(name, callback) } },
    PDFViewer: function () { return viewer }, PDFLinkService: class { setViewer() {} setDocument() {} }, PDFFindController: class {},
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: class {}, Worker: class { terminate() {} },
    requestAnimationFrame(callback: () => void) { const id = nextID++; frames.set(id, callback); return id },
    cancelAnimationFrame(id: number) { frames.delete(id) },
    pdfjs: { PDFWorker: class {}, getDocument: () => ({ promise: Promise.resolve({ numPages: 2 }), destroy: async () => {} }) },
  })
  const notify = vi.fn()
  await window.JadensePDFView.open(new Uint8Array(), notify, '')

  window.JadensePDFView.set({ page: 1, fraction: .1, scale: 1, rotation: 0 })
  flushFrame()
  callbacks.get('updateviewarea')?.()
  advance(120)
  expect(notify).not.toHaveBeenCalled()

  window.JadensePDFView.set({ page: 1, fraction: .2, scale: 1, rotation: 0 })
  flushFrame()
  for (const listener of windowListeners.get('wheel') ?? []) listener()
  container.scrollTop = 300
  callbacks.get('updateviewarea')?.()
  expect(JSON.parse(notify.mock.calls.at(-1)?.[0] ?? '{}')).toMatchObject({ page: 1, fraction: .3 })
})

it('keeps the readable document when a progressive replacement fails and releases it only after success', async () => {
  const callbacks = new Map<string, () => void>(), destroyed = [vi.fn(), vi.fn(), vi.fn()]
  const documents = [{ numPages: 2 }, { numPages: 2 }]
  let call = 0
  const viewer = { currentPageNumber: 1, pagesCount: 2, pagesRotation: 0, currentScale: 1,
    getPageView: () => ({ div: { offsetTop: 0, offsetHeight: 1000 } }),
    setDocument: vi.fn(() => { callbacks.get('updateviewarea')?.(); callbacks.get('pagesinit')?.() }) }
  const window = { addEventListener() {}, JadensePDFView: undefined as unknown as { open(bytes: Uint8Array, callback: () => void, source: string): Promise<number> } }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => ({ clientHeight: 700, scrollTop: 0 }) },
    EventBus: class { on(name: string, callback: () => void) { callbacks.set(name, callback) } },
    PDFViewer: function () { return viewer }, PDFLinkService: class { setViewer() {} setDocument() {} }, PDFFindController: class {},
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: class {}, Worker: class { terminate() {} },
    cancelAnimationFrame() {}, requestAnimationFrame() { return 1 },
    pdfjs: { PDFWorker: class {}, getDocument: () => {
      const index = call++
      return { promise: index === 1 ? Promise.reject(new Error('damaged PDF')) : Promise.resolve(documents[index ? 1 : 0]), destroy: async () => { destroyed[index]() } }
    } },
  })
  const notify = vi.fn()
  await window.JadensePDFView.open(new Uint8Array(), notify, '')
  expect(notify).not.toHaveBeenCalled()
  await expect(window.JadensePDFView.open(new Uint8Array(), () => {}, '')).rejects.toThrow('damaged PDF')
  expect(viewer.setDocument).toHaveBeenCalledTimes(1)
  expect(destroyed[0]).not.toHaveBeenCalled()
  expect(destroyed[1]).toHaveBeenCalledOnce()
  await window.JadensePDFView.open(new Uint8Array(), notify, '')
  expect(notify).not.toHaveBeenCalled()
  expect(viewer.setDocument).toHaveBeenLastCalledWith(documents[1])
  expect(destroyed[0]).toHaveBeenCalledOnce()
})

it('applies the native theme to the translated document', () => {
  const container = { clientHeight: 700, scrollTop: 0 }
  const variables = new Map<string, string>()
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: '', setProperty: (name: string, value: string) => variables.set(name, value) } }
  const body = { dataset: {} as Record<string, string>, style: { colorScheme: '', setProperty: (name: string, value: string) => variables.set(name, value) } }
  const window = { addEventListener() {}, JadensePDFView: undefined as unknown as { setTheme(theme: object): void } }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => container, documentElement: root, body },
    EventBus: class { on() {} }, PDFViewer: function () { return {} },
    PDFLinkService: class { setViewer() {} }, PDFFindController: class {},
    cancelAnimationFrame() {}, requestAnimationFrame() { return 1 },
  })

  window.JadensePDFView.setTheme({ id: 'dark', background: '#2e3440', foreground: '#d8dee9', dark: true, invertImages: false })

  expect(root.dataset.colorScheme).toBe('dark')
  expect(root.style.colorScheme).toBe('dark')
  expect(variables.get('--background-color')).toBe('#2e3440')
  expect(variables.get('--text-color')).toBe('#d8dee9')
  expect(variables.get('--page-bg-color')).toBe('#2e3440')
})

it('re-observes devicePixelRatio and refreshes rendered text layers without dropping the reading anchor', async () => {
  const queries: string[] = [], dpiListeners = new Set<() => void>(), eventCallbacks = new Map<string, () => void>()
  const media = {
    addEventListener: (_name: string, callback: () => void) => dpiListeners.add(callback),
    removeEventListener: (_name: string, callback: () => void) => dpiListeners.delete(callback),
  }
  const container = { clientHeight: 700, scrollTop: 600 }
  const viewer = {
    currentScale: 1, currentScaleValue: '1', currentPageNumber: 1, pagesCount: 2, pagesRotation: 0,
    getPageView: (index: number) => ({ div: { offsetTop: index * 1000, offsetHeight: 1000 } }),
    setDocument() { eventCallbacks.get('pagesinit')?.() }, onePageRendered: Promise.resolve(), refresh: vi.fn(),
  }
  const window = {
    devicePixelRatio: 1,
    addEventListener() {},
    matchMedia(query: string) { queries.push(query); return media },
    JadensePDFView: undefined as unknown as { open(bytes: Uint8Array, callback: () => void, source: string): Promise<number>, destroy(): Promise<void> },
  }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => container },
    EventBus: class { on(name: string, callback: () => void) { eventCallbacks.set(name, callback) } },
    PDFViewer: function () { return viewer }, PDFLinkService: class { setViewer() {} setDocument() {} }, PDFFindController: class {},
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: class {}, Worker: class { terminate() {} },
    cancelAnimationFrame() {}, requestAnimationFrame(callback: () => void) { callback(); return 1 },
    pdfjs: { PDFWorker: class {}, getDocument: () => ({ promise: Promise.resolve({ numPages: 2 }), destroy: async () => {} }) },
  })
  expect(queries).toEqual(['(resolution: 1dppx)'])
  await window.JadensePDFView.open(new Uint8Array(), () => {}, '')
  window.devicePixelRatio = 2
  for (const listener of [...dpiListeners]) listener()
  expect(queries).toEqual(['(resolution: 1dppx)', '(resolution: 2dppx)'])
  expect(viewer.refresh).toHaveBeenCalledOnce()
  expect(container.scrollTop).toBe(600)
  await window.JadensePDFView.destroy()
  expect(dpiListeners.size).toBe(0)
})

it('calibrates single-CJK spans from PDF textContent widths including line endings and without stretching across spaces', async () => {
  const eventCallbacks = new Map<string, (event: { source: unknown }) => void>()
  const container = { clientHeight: 700, scrollTop: 0 }
  const window = { addEventListener() {}, JadensePDFView: undefined as unknown as object }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => container },
    EventBus: class { on(name: string, callback: (event: { source: unknown }) => void) { eventCallbacks.set(name, callback) } },
    PDFViewer: function () { return {} }, PDFLinkService: class { setViewer() {} }, PDFFindController: class {},
    cancelAnimationFrame() {}, requestAnimationFrame() { return 1 },
  })
  const span = (text: string, left: number, width: number, height = 12, transform = '') => ({
    textContent: text, style: { transform }, dataset: {} as Record<string, string>,
    getBoundingClientRect: () => ({ left, top: 100, right: left + width, bottom: 100 + height, width, height }),
  })
  const figure = span('图', 10, 8), space = span(' ', 20, 4), number = span('1', 26, 6), tail = span('尾', 36, 8)
  const layer = { isConnected: true, querySelectorAll: () => [figure, space, number, tail] }
  const pdfPage = {
    getTextContent: vi.fn(async () => ({
      items: [
        { str: '图', width: 10 },
        { str: ' ', width: 4 },
        { str: '1', width: 6 },
        { str: '尾', width: 10 },
      ],
    })),
  }
  eventCallbacks.get('textlayerrendered')!({ source: { pdfPage, viewport: { scale: 1 }, textLayer: { div: layer } } })
  await vi.waitFor(() => expect(tail.style.transform).toBe('scaleX(1.2500)'))
  expect(figure.style.transform).toBe('scaleX(1.2500)')
  expect(space.style.transform).toBe('')
  expect(number.style.transform).toBe('')
  expect(pdfPage.getTextContent).toHaveBeenCalledOnce()
})

it('calibrates unmerged single-CJK text spans from adjacent PDF glyph positions without crossing spaces or column gaps', () => {
  const eventCallbacks = new Map<string, (event: { source: unknown }) => void>()
  const container = { clientHeight: 700, scrollTop: 0 }
  const window = { addEventListener() {}, JadensePDFView: undefined as unknown as object }
  const source = readFileSync(new URL('../../content/pdf-translation/viewer.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, {
    window, document: { getElementById: () => container },
    EventBus: class { on(name: string, callback: (event: { source: unknown }) => void) { eventCallbacks.set(name, callback) } },
    PDFViewer: function () { return {} }, PDFLinkService: class { setViewer() {} }, PDFFindController: class {},
    cancelAnimationFrame() {}, requestAnimationFrame() { return 1 },
  })
  const span = (text: string, left: number, width: () => number, height = 12, transform = '') => ({
    textContent: text, style: { transform }, dataset: {} as Record<string, string>,
    getBoundingClientRect: () => ({ left, top: 100, right: left + width(), bottom: 100 + height, width: width(), height }),
  })
  let firstWidth = 6
  const first = span('中', 10, () => firstWidth), second = span('文', 20, () => 6), space = span(' ', 26, () => 4), latin = span('A', 30, () => 8), colLeft = span('表', 40, () => 8), colRight = span('值', 64, () => 8)
  const layer = { querySelectorAll: () => [first, second, space, latin, colLeft, colRight] }
  eventCallbacks.get('textlayerrendered')!({ source: { textLayer: { div: layer } } })
  expect(first.style.transform).toBe('scaleX(1.6667)')
  expect(first.dataset.jadenseCjkScale).toBe('1.6667')
  expect(second.style.transform).toBe('')
  expect(colLeft.style.transform).toBe('')
  expect(latin.style.transform).toBe('')
  firstWidth = 8
  eventCallbacks.get('textlayerrendered')!({ source: { textLayer: { div: layer } } })
  expect(first.style.transform).toBe('scaleX(1.2500)')
  expect(first.dataset.jadenseCjkScale).toBe('1.2500')
})
