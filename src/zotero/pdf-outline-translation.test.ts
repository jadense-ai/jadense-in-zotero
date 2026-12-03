import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { translateOutlineTitles } from './outline-translation-service'
import { OUTLINE_TRANSLATION_MODE_PREF } from './outline-translation-mode'
import { readPDFOutline } from './pdf-outline-source'
import { PDFOutlineTranslation, type OutlineTitle } from './pdf-outline-translation'
import { writeArticleTranslationLanguages } from './translation-settings'

vi.mock('./outline-translation-service', () => ({ translateOutlineTitles: vi.fn() }))
vi.mock('./pdf-outline-source', () => ({ readPDFOutline: vi.fn() }))

const outline: OutlineTitle[] = [{ title: '1 Introduction', items: [{ title: '1.1 Scope', items: [] }] }]
const translated = ['1 引言', '1.1 范围']
const runtimes: PDFOutlineTranslation[] = []
const writeUTF8 = vi.fn<(path: string, text: string, options: { tmpPath: string }) => Promise<void>>()

function setup() {
  const prefs = new Map<string, unknown>()
  let settingChanged: () => void
  let observer: { notify(event: string, type: string, ids: number[]): void }
  const attachment = {
    id: 12, libraryID: 1, key: 'TESTPDF1', parentID: 11, deleted: false,
    isPDFAttachment: () => true, getFilePathAsync: vi.fn(async (): Promise<string | false> => 'synthetic.pdf'),
  }
  const host = {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set(key: string, value: unknown) {
        prefs.set(key, value)
        if (key === OUTLINE_TRANSLATION_MODE_PREF) settingChanged()
      },
      clear: (key: string) => { prefs.delete(key) },
      registerObserver: (_key: string, callback: () => void) => { settingChanged = callback; return 1 },
      unregisterObserver: vi.fn(),
    },
    Items: { get: (id: number) => id === attachment.id ? attachment : id === 11 ? { id: 11, key: 'TESTPAPR', libraryID: 1 } : null },
    Notifier: {
      registerObserver(value: typeof observer) { observer = value; return 'outline-observer' },
      unregisterObserver: vi.fn(),
    },
  }
  const start = () => {
    const runtime = new PDFOutlineTranslation(host, 'outline-test')
    runtimes.push(runtime)
    return runtime
  }
  return {
    host, start, attachment, runtime: start(),
    notify: (event: string, type: string, ids = [attachment.id]) => observer.notify(event, type, ids),
  }
}

beforeEach(() => {
  const files = new Map<string, string>()
  writeUTF8.mockReset().mockImplementation(async (path, text, { tmpPath }) => {
    expect(tmpPath).toBe(`${path}.tmp`)
    files.set(path, text)
  })
  vi.stubGlobal('PathUtils', { profileDir: 'profile', join: (...parts: string[]) => parts.join('/') })
  vi.stubGlobal('IOUtils', {
    makeDirectory: vi.fn(async () => {}),
    readUTF8: vi.fn(async (path: string) => { if (!files.has(path)) throw new Error('missing'); return files.get(path) }),
    writeUTF8,
  })
  vi.mocked(readPDFOutline).mockReset().mockResolvedValue(outline)
  vi.mocked(translateOutlineTitles).mockReset().mockResolvedValue(translated)
})

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose()
  vi.unstubAllGlobals()
})

test('automatically translates import titles in the background, and reads matching results after restart', async () => {
  const { host, runtime, start, attachment, notify } = setup()
  const updated = vi.fn()
  runtime.subscribe(attachment.id, updated)
  notify('add', 'item', [100, attachment.id, attachment.id])
  await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1))
  expect(readPDFOutline).toHaveBeenCalledTimes(1)
  expect(translateOutlineTitles).toHaveBeenCalledWith(host, ['1 Introduction', '1.1 Scope'], {
    sourceLanguage: 'auto', targetLanguage: 'zh-CN',
  }, expect.any(Function), expect.any(AbortSignal))
  runtime.dispose()
  expect(host.Notifier.unregisterObserver).toHaveBeenCalledWith('outline-observer')

  const restarted = start()
  expect(await restarted.lookup(attachment.id, outline)).toMatchObject({ titles: translated })
  expect(await restarted.lookup(attachment.id, [{ ...outline[0], items: [] }, outline[0].items[0]])).toBeNull()
  await writeArticleTranslationLanguages(host, attachment.id, { sourceLanguage: 'en', targetLanguage: 'ja' })
  expect(await restarted.lookup(attachment.id, outline)).toBeNull()
  expect(translateOutlineTitles).toHaveBeenCalledTimes(1)
})

test('a newly synced PDF can wait across restart, while a download of an old item does not start work', async () => {
  const { host, attachment, runtime, start, notify } = setup()
  notify('download', 'file')
  expect(attachment.getFilePathAsync).not.toHaveBeenCalled()
  attachment.getFilePathAsync.mockResolvedValueOnce(false)
  notify('add', 'item')
  await vi.waitFor(() => expect(host.Prefs.get('extensions.jadenseInZotero.outlinePendingDownloads')).toBe('[[12,"1-TESTPDF1"]]'))
  expect(readPDFOutline).not.toHaveBeenCalled()
  runtime.dispose()
  const updated = vi.fn()
  start().subscribe(attachment.id, updated)
  notify('download', 'file')
  await vi.waitFor(() => expect(updated).toHaveBeenCalledTimes(1))
  expect(translateOutlineTitles).toHaveBeenCalledTimes(1)
  expect(host.Prefs.get('extensions.jadenseInZotero.outlinePendingDownloads')).toBe('[]')
})

test('automatic failure leaves the original available and both manual attempts can retry', async () => {
  const { runtime, attachment, notify } = setup()
  vi.mocked(translateOutlineTitles).mockRejectedValueOnce(new Error('automatic failure')).mockRejectedValueOnce(new Error('manual failure'))
  notify('add', 'item')
  await vi.waitFor(() => expect(translateOutlineTitles).toHaveBeenCalledTimes(1))
  expect(await runtime.lookup(attachment.id, outline)).toBeNull()
  await expect(runtime.translate(attachment.id, outline)).rejects.toThrow('manual failure')
  expect(await runtime.translate(attachment.id, outline)).toMatchObject({ titles: translated })
  expect(readPDFOutline).toHaveBeenCalledTimes(1)
})

test('two manual clicks share the existing automatic request', async () => {
  const { runtime, attachment, notify } = setup()
  const pending = Promise.withResolvers<string[]>()
  vi.mocked(translateOutlineTitles).mockReturnValueOnce(pending.promise)
  notify('add', 'item')
  await vi.waitFor(() => expect(translateOutlineTitles).toHaveBeenCalledTimes(1))
  const first = runtime.translate(attachment.id, outline)
  const second = runtime.translate(attachment.id, outline)
  pending.resolve(translated)
  expect(await first).toMatchObject({ titles: translated })
  expect(await second).toMatchObject({ titles: translated })
  expect(translateOutlineTitles).toHaveBeenCalledTimes(1)
})

test('a manual request for a different tree survives the running automatic job failing', async () => {
  const { runtime, attachment, notify } = setup()
  const pending = Promise.withResolvers<string[]>()
  vi.mocked(translateOutlineTitles).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(['修订标题'])
  notify('add', 'item')
  await vi.waitFor(() => expect(translateOutlineTitles).toHaveBeenCalledTimes(1))
  const manual = runtime.translate(attachment.id, [{ title: 'Revised title', items: [] }])
  await new Promise(resolve => setTimeout(resolve, 15))
  pending.reject(new Error('the earlier outline failed'))
  expect(await manual).toMatchObject({ titles: ['修订标题'] })
  expect(translateOutlineTitles).toHaveBeenCalledTimes(2)
})

test('switching to manual cancels the automatic request and stops new import requests', async () => {
  const { host, runtime, attachment, notify } = setup()
  vi.mocked(translateOutlineTitles).mockImplementationOnce((_host, _titles, _languages, _fetch, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  notify('add', 'item')
  await vi.waitFor(() => expect(translateOutlineTitles).toHaveBeenCalledTimes(1))
  const signal = vi.mocked(translateOutlineTitles).mock.calls[0][4]
  host.Prefs.set(OUTLINE_TRANSLATION_MODE_PREF, 'manual')
  expect(signal.aborted).toBe(true)
  notify('add', 'item')
  expect(await runtime.translate(attachment.id, outline)).toMatchObject({ titles: translated })
  expect(readPDFOutline).toHaveBeenCalledTimes(1)
  expect(translateOutlineTitles).toHaveBeenCalledTimes(2)
})

test('manual edits are persisted for the same attachment, language and outline and shared with subscribed readers', async () => {
  const { host, runtime, start, attachment } = setup()
  const previous = await runtime.translate(attachment.id, outline)
  const revised = ['1 前言', translated[1]]
  const firstReader = vi.fn()
  const secondReader = vi.fn()
  runtime.subscribe(attachment.id, firstReader)
  runtime.subscribe(attachment.id, secondReader)

  await expect(runtime.save(attachment.id, outline, previous, revised)).resolves.toEqual({ ...previous, titles: revised })
  expect(firstReader).toHaveBeenCalledTimes(1)
  expect(secondReader).toHaveBeenCalledTimes(1)
  expect(await runtime.translate(attachment.id, outline)).toMatchObject({ titles: revised })
  expect(translateOutlineTitles).toHaveBeenCalledTimes(1)

  runtime.dispose()
  const restarted = start()
  expect(await restarted.lookup(attachment.id, outline)).toMatchObject({ titles: revised })
  await writeArticleTranslationLanguages(host, attachment.id, { sourceLanguage: 'en', targetLanguage: 'ja' })
  await expect(restarted.save(attachment.id, outline, previous, revised)).rejects.toMatchObject({ code: 'stale' })
  expect(await restarted.lookup(attachment.id, outline)).toBeNull()
})

test('concurrent saves reject stale edits and preserve the successfully saved translation', async () => {
  const { runtime, attachment } = setup()
  const previous = await runtime.translate(attachment.id, outline)
  const revised = ['1 前言', translated[1]]
  await expect(runtime.save(attachment.id, [{ ...outline[0], items: [] }, outline[0].items[0]], previous, revised))
    .rejects.toMatchObject({ code: 'stale' })
  await expect(runtime.save(attachment.id, outline, previous, [' ', translated[1]])).rejects.toMatchObject({ code: 'invalid' })

  const first = runtime.save(attachment.id, outline, previous, revised)
  const second = runtime.save(attachment.id, outline, previous, [translated[0], '1.1 研究范围'])
  await expect(first).resolves.toMatchObject({ titles: revised })
  await expect(second).rejects.toMatchObject({ code: 'stale' })
  expect(await runtime.lookup(attachment.id, outline)).toMatchObject({ titles: revised })
})

test('a failed write keeps the previous translation available and allows retry', async () => {
  const { runtime, attachment } = setup()
  const previous = await runtime.translate(attachment.id, outline)
  const revised = ['1 前言', translated[1]]
  const updated = vi.fn()
  runtime.subscribe(attachment.id, updated)
  writeUTF8.mockRejectedValueOnce(new Error('synthetic disk failure'))

  await expect(runtime.save(attachment.id, outline, previous, revised)).rejects.toMatchObject({ code: 'storage' })
  expect(updated).not.toHaveBeenCalled()
  expect(await runtime.lookup(attachment.id, outline)).toEqual(previous)
  await expect(runtime.save(attachment.id, outline, previous, revised)).resolves.toMatchObject({ titles: revised })
  expect(updated).toHaveBeenCalledTimes(1)
})
