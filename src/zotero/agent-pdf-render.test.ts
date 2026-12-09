import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ZoteroLike } from './runtime'

type RenderTask = { promise: Promise<void>; cancel: ReturnType<typeof vi.fn> }

const mock = vi.hoisted(() => ({
  pdf: null as null | {
    numPages: number
    getPage(pageNumber: number): Promise<unknown>
  },
  labels: [] as string[],
}))

vi.mock('./pdf-outline-source', async () => {
  const actual = await vi.importActual<typeof import('./pdf-outline-source')>('./pdf-outline-source')
  return {
    ...actual,
    inspectPDFData: vi.fn(async (
      _host: ZoteroLike,
      _bytes: Uint8Array,
      _signal: AbortSignal,
      inspect: (pdf: unknown, native: boolean) => Promise<unknown>,
    ) => inspect(mock.pdf, true)),
    readPDFPageLabels: vi.fn(async () => mock.labels),
    readPDFOutlineWithPages: vi.fn(async () => []),
  }
})

import { renderAgentPDFPage, searchAgentPDF } from './agent-pdf'

function documentFixture() {
  const qualities: Array<number | undefined> = []
  const image = { png: 'data:image/png;base64,AQID', jpeg: 'data:image/jpeg;base64,AQID' }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({}),
    toDataURL: (mime: string, quality?: number) => {
      qualities.push(quality)
      return mime === 'image/jpeg' ? image.jpeg : image.png
    },
  }
  const doc = {
    defaultView: { Object },
    createElementNS: () => canvas,
  } as unknown as Document
  const host = { getMainWindow: () => ({ document: doc }) } as unknown as ZoteroLike
  return { host, canvas, doc, image, qualities }
}

function pageFixture(overrides: {
  rotate?: number
  size?: { width: number; height: number }
  task?: RenderTask
} = {}) {
  const size = overrides.size ?? { width: 1_200, height: 1_600 }
  const rotation = overrides.rotate ?? 0
  const viewports: Array<Record<string, unknown>> = []
  const page = {
    getViewport: (options: { scale: number }) => {
      const viewport = {
        width: (rotation % 180 ? size.height : size.width) * options.scale,
        height: (rotation % 180 ? size.width : size.height) * options.scale,
        rotation,
      }
      viewports.push({ ...options, ...viewport })
      return viewport
    },
    render: vi.fn(() => overrides.task ?? { promise: Promise.resolve(), cancel: vi.fn() }),
  }
  return { page, viewports }
}

afterEach(() => {
  vi.useRealTimers()
  mock.pdf = null
  mock.labels = []
})

describe('on-demand PDF rendering', () => {
  it('preserves page rotation and caps the long side at 2400 pixels', async () => {
    const { host } = documentFixture()
    const { page, viewports } = pageFixture({ rotate: 90 })
    mock.pdf = { numPages: 3, getPage: async () => page }
    mock.labels = ['i', 'ii', 'iii']
    const result = await renderAgentPDFPage(host, { kind: 'upload', name: 'rotated.pdf', bytes: new Uint8Array([1]) },
      2, '2', new AbortController().signal)
    expect(result).toEqual({ dataUrl: 'data:image/png;base64,AQID', mimeType: 'image/png', pageLabel: 'ii' })
    expect(viewports.at(-1)).toMatchObject({ scale: 1.5, width: 2_400, height: 1_800, rotation: 90 })
  })

  it('falls back to JPEG when the PNG page image exceeds 2 MiB', async () => {
    const { host, image, qualities } = documentFixture()
    const { page } = pageFixture()
    image.png = `data:image/png;base64,${'A'.repeat(2_800_000)}`
    mock.pdf = { numPages: 1, getPage: async () => page }
    mock.labels = ['1']
    const result = await renderAgentPDFPage(host, { kind: 'upload', name: 'large.pdf', bytes: new Uint8Array([1]) },
      1, '1', new AbortController().signal)
    expect(result.mimeType).toBe('image/jpeg')
    expect(qualities).toContain(0.9)
  })

  it('rejects page images that remain above 2 MiB at every quality', async () => {
    const { host, image } = documentFixture()
    const { page } = pageFixture()
    image.png = `data:image/png;base64,${'A'.repeat(2_800_000)}`
    image.jpeg = image.png
    mock.pdf = { numPages: 1, getPage: async () => page }
    mock.labels = ['1']
    await expect(renderAgentPDFPage(host, { kind: 'upload', name: 'large.pdf', bytes: new Uint8Array([1]) },
      1, '1', new AbortController().signal)).rejects.toMatchObject({ code: 'PDF_IMAGE_TOO_LARGE' })
  })

  it('cancels an in-flight render and discards its late output', async () => {
    const { host, qualities } = documentFixture()
    const controller = new AbortController()
    let reject!: (error: unknown) => void
    const promise = new Promise<void>((_resolve, fail) => { reject = fail })
    const cancel = vi.fn(() => reject(new DOMException('Cancelled', 'AbortError')))
    const { page } = pageFixture({ task: { promise, cancel } })
    mock.pdf = { numPages: 1, getPage: async () => page }
    mock.labels = ['1']
    const rendering = renderAgentPDFPage(host, { kind: 'upload', name: 'slow.pdf', bytes: new Uint8Array([1]) },
      1, '1', controller.signal)
    await vi.waitFor(() => expect(page.render).toHaveBeenCalledOnce())
    controller.abort()
    await expect(rendering).rejects.toMatchObject({ name: 'AbortError' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(qualities).toEqual([])
  })

  it('reports scanned pages as text-unavailable while continuing the search', async () => {
    const { host } = documentFixture()
    const scanned = { getTextContent: async () => ({ items: [] }) }
    const text = {
      getTextContent: async () => ({
        items: [{ str: 'Results table', transform: [1, 0, 0, 1, 10, 20], width: 80, height: 10, hasEOL: true }],
      }),
    }
    mock.pdf = { numPages: 2, getPage: async pageNumber => pageNumber === 1 ? scanned : text }
    mock.labels = ['i', 'ii']
    const result = await searchAgentPDF(host, { kind: 'upload', name: 'scan.pdf', bytes: new Uint8Array([1]) },
      'results', { maxPages: 2 }, new AbortController().signal)
    expect(result.scannedPages).toEqual([1, 2])
    expect(result.scannedPageLabels).toEqual(['i', 'ii'])
    expect(result.textUnavailablePages).toEqual([1])
    expect(result.hits[0]).toMatchObject({ pageIndex: 1, pageLabel: 'ii' })
  })

  it('classifies encrypted uploads as a non-retryable PDF error', async () => {
    const { host } = documentFixture()
    mock.pdf = {
      numPages: 1,
      getPage: async () => {
        throw Object.assign(new Error('Password required'), { name: 'PasswordException' })
      },
    }
    mock.labels = ['1']
    await expect(renderAgentPDFPage(host, { kind: 'upload', name: 'secret.pdf', bytes: new Uint8Array([1]) },
      1, '1', new AbortController().signal)).rejects.toMatchObject({ code: 'PDF_ENCRYPTED' })
  })
})
