// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { applyReaderTheme } from './reader-ui-theme'
import { observePDFReaderTheme, readPDFReaderTheme, type PDFReaderTheme } from './pdf-reader-theme'

afterEach(() => {
  vi.useRealTimers()
  document.documentElement.replaceChildren()
  document.documentElement.removeAttribute('style')
  document.documentElement.removeAttribute('data-color-scheme')
  delete (window as Window & { theme?: unknown }).theme
  vi.restoreAllMocks()
})

it('reads the native reader colors and follows live color-scheme changes', async () => {
  vi.useFakeTimers()
  const native = window as Window & { theme?: unknown }
  const root = document.documentElement
  native.theme = { id: 'dark', background: '#2E3440', foreground: '#D8DEE9', invertImages: true }
  root.dataset.colorScheme = 'dark'
  root.style.setProperty('--background-color', '#2E3440')

  expect(readPDFReaderTheme(native)).toEqual({
    id: 'dark',
    background: '#2e3440',
    foreground: '#d8dee9',
    invertImages: true,
    dark: true,
  })

  const changes: PDFReaderTheme[] = []
  const stop = observePDFReaderTheme(native, theme => changes.push(theme))
  native.theme = { id: 'light', background: 'rgb(250, 247, 238)', foreground: '#222222' }
  root.dataset.colorScheme = 'light'
  root.style.setProperty('--background-color', 'rgb(250, 247, 238)')
  await vi.advanceTimersByTimeAsync(500)

  expect(changes.at(-1)).toMatchObject({ id: 'light', background: '#faf7ee', foreground: '#222222', dark: false })
  stop()
  native.theme = { id: 'dark', background: '#2E3440', foreground: '#D8DEE9' }
  await vi.advanceTimersByTimeAsync(500)
  expect(changes.at(-1)?.id).toBe('light')
})

it('maps toolbar variables directly to the original PDF palette', () => {
  const root = document.createElement('div')
  applyReaderTheme(root, { id: 'custom-dark', background: '#2e3440', foreground: '#d8dee9', invertImages: false, dark: true })

  expect(root.dataset.theme).toBe('dark')
  expect(root.dataset.pdfReaderTheme).toBe('custom-dark')
  expect(root.style.getPropertyValue('--jdx-reader-background')).toBe('#2e3440')
  expect(root.style.getPropertyValue('--jdx-reader-text')).toBe('#d8dee9')
  expect(root.style.getPropertyValue('--jdx-reader-hover')).toBe('rgba(216, 222, 233, 0.08)')
})

it('blends white paper and black text toward the native reader theme', async () => {
  class Context {
    canvas = { width: 100, height: 100 }
    _fillStyle = '#000000'
    _strokeStyle = '#000000'
    globalAlpha = 1
    globalCompositeOperation = 'source-over'

    get fillStyle() { return this._fillStyle }
    set fillStyle(value: string) { this._fillStyle = value }
    get strokeStyle() { return this._strokeStyle }
    set strokeStyle(value: string) { this._strokeStyle = value }

    save() {}
    restore() {}
    fill() {}
    fillRect() {}
    stroke() {}
    strokeRect() {}
    fillText() {}
    drawImage() {}
    measureText() { return { width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 1 } }
    getImageData() { return { data: new Uint8ClampedArray(100 * 100 * 4) } }
    getTransform() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, transformPoint: ({ x, y }: { x: number; y: number }) => ({ x, y }) } }
  }

  const { PDFThemeBlender } = await import('../../content/pdf-translation/theme.mjs')
  const context = new Context()
  new PDFThemeBlender(context, { id: 'dark', background: '#2e3440', foreground: '#d8dee9', dark: true, invertImages: false })

  context.fillStyle = '#ffffff'
  expect(context.fillStyle).toBe('#2e3440')
  context.fillStyle = '#000000'
  expect(context.fillStyle).toBe('#d8dee9')
})
