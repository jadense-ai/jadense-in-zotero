/** 首次全文任务经过真实 OCR 安装调度；仅替换 Zotero 平台、子进程和网络，避免下载模型。 */
import { afterEach, expect, it, vi } from 'vitest'
import { DocumentJobs } from './document-jobs'
import { DocumentStore } from './document-store'
import type { ZoteroLike } from './runtime'
import { checkLocalOCR, ensureLocalOCR, installLocalOCR, removeLocalOCR, ocrFailureMessage, readOCRModelSource, readOCRSelection, readOCRDocument, prepareLocalOCRModels, observeOCRProgress, startLocalOCR, registerOCRSettingsOperation, cancelOCRSettingsOperations } from './local-ocr'

function coldProfile() {
  const files = new Map<string, string>()
  let finish!: (value: { exitCode: number }) => void
  let installation = new Promise<{ exitCode: number }>(resolve => { finish = resolve })
  const installer = { stdout: { readString: async () => null }, wait: () => installation }
  const server = { stdin: { write: vi.fn(), close: vi.fn() }, stdout: { readString: vi.fn().mockResolvedValueOnce('{"port":12345}\n').mockResolvedValue(null) }, wait: () => new Promise(() => {}), kill: vi.fn() }
  const spawn = vi.fn(async (options: { command: string; arguments: string[] }) => options.arguments.some(arg => ['--recover-models', '--verify-models'].includes(arg)) ? { stdout: { readString: vi.fn().mockResolvedValueOnce('{"modelsReady":true}').mockResolvedValue(null) }, wait: async () => ({ exitCode: 0 }) } : options.command.endsWith('python.exe') ? server : installer)
  vi.stubGlobal('PathUtils', { profileDir: '/profile', join: (...parts: string[]) => parts.join('/'), normalize: (p: string) => p, parent: (p: string) => p.slice(0, p.lastIndexOf('/')) })
  const remove = vi.fn(async (p: string) => { for (const key of files.keys()) if (key === p || key.startsWith(p + '/')) files.delete(key) })
  vi.stubGlobal('IOUtils', { remove, makeDirectory: async () => {}, exists: async (p: string) => files.has(p), writeUTF8: async (p: string, text: string) => { files.set(p, text) }, readUTF8: async (p: string) => files.get(p), getChildren: async () => [], read: async () => new Uint8Array([1]) })
  vi.stubGlobal('ChromeUtils', { importESModule: () => ({ Subprocess: { getEnvironment: () => ({ PROCESSOR_ARCHITECTURE: 'AMD64' }), call: spawn } }) })
  const network = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/bundles.json')) return Response.json({})
    if (url.endsWith('/health')) return Response.json({ version: 1 })
    if (url.startsWith('chrome://')) return new Response('synthetic bundled resource')
    if (init?.method === 'POST') return Response.json({ id: 'ocr-test' })
    return Response.json({ state: 'complete', result: { pages: [{ pageIndex: 0, blocks: [{ text: 'Hello.', locations: [{ pageIndex: 0, rects: [[0, 0, 10, 10]] }] }] }] } })
  })
  const prefs = new Map<string, unknown>([['extensions.jadenseInZotero.translationInterface', '{"kind":"machine","service":"google"}']])
  const host = { getMainWindow: () => ({ navigator: { platform: 'Win32' }, fetch: network }), Items: { get: () => ({ id: 1, libraryID: 1, key: 'PDF1', getField: () => 'Paper', isPDFAttachment: () => true, getFilePathAsync: async () => '/paper.pdf' }) }, Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => prefs.set(key, value) } } as unknown as ZoteroLike
  Object.assign(host, { Reader: { _readers: [{ itemID: 1, _internalReader: { _primaryView: { _iframeWindow: { PDFViewerApplication: { pdfDocument: { numPages: 1 } } }, _ensureBasicPageData: async () => {}, _pdfPages: { 0: { chars: [{ c: 'Traditional text remains available.', rect: [0, 0, 100, 10] }] } } } } }] } })
  const translate = vi.fn(async () => new Response('<div class="result-container">译文</div>'))
  const jobs = new DocumentJobs(host, translate, new DocumentStore())
  return { host, files, remove, installer, jobs, spawn, translate, network, finish: (exitCode = 0) => finish({ exitCode }), retry: () => { installation = new Promise(resolve => { finish = resolve }) } }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

it('installs bundled resources without AbortSignal.timeout, supports published/local archives, and logs failed installs', async () => {
  const f1 = coldProfile(); f1.finish()
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { throw new TypeError('Unavailable') })
  await installLocalOCR(f1.host)
  expect(f1.network).toHaveBeenCalledTimes(11)
  timeoutSpy.mockRestore(); f1.jobs.dispose()

  const f2 = coldProfile(); f2.finish()
  const orig = f2.network.getMockImplementation()!
  f2.network.mockImplementation((url, init) => url.endsWith('/bundles.json') ? Promise.resolve(Response.json({ 'windows-x64': { published: true, future: 'ignored' }, future: {} })) : orig(url, init))
  await installLocalOCR(f2.host)
  expect(f2.spawn).toHaveBeenCalledWith(expect.objectContaining({ arguments: expect.arrayContaining(['/profile/jadense-ocr/v1/install-bundle.ps1']) }))
  f2.jobs.dispose()

  const f3 = coldProfile(); f3.finish()
  await installLocalOCR(f3.host, () => {}, false, 'C:/离线 包/ocr.zip')
  expect(f3.spawn).toHaveBeenCalledWith(expect.objectContaining({ arguments: expect.arrayContaining(['-ArchivePath', 'C:/离线 包/ocr.zip', '/profile/jadense-ocr/v1/install-bundle.ps1']) }))
  f3.jobs.dispose()

  const f4 = coldProfile(), log = 'first diagnostic\n' + 'x'.repeat(2500) + '\nlast diagnostic'
  f4.installer.stdout.readString = vi.fn().mockResolvedValueOnce(log).mockResolvedValue(null)
  const failed = expect(installLocalOCR(f4.host)).rejects.toThrow(/last diagnostic/u)
  await vi.waitFor(() => expect(f4.spawn).toHaveBeenCalledOnce()); f4.finish(1); await failed
  expect(f4.files.get('/profile/jadense-ocr/v1/install.log')).toBe(log)
  expect(f4.files.has('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2')).toBe(false)
  f4.jobs.dispose()
})

it('checks environments offline, shares status reads, repairs old installs, and enforces model verification', async () => {
  for (const ready of [true, false]) {
    const f = coldProfile()
    f.installer.stdout.readString = vi.fn().mockResolvedValueOnce(`uvPath=C:\\User Space\\uv.exe\r\nuvVersion=uv 0.9.3\r\nuvSource=user\r\nready=${ready}\r\nextra=ignored\r\n`).mockResolvedValue(null)
    f.finish()
    expect(await checkLocalOCR(f.host)).toMatchObject({ uvPath: 'C:\\User Space\\uv.exe', uvSource: 'user', ready })
    expect(f.files.has('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2')).toBe(false)
    f.jobs.dispose()
  }

  const portable = coldProfile(); portable.finish()
  portable.files.set('/profile/jadense-ocr/v1/runtime/python/python.exe', 'python')
  portable.files.set('/profile/jadense-ocr/v1/runtime/models/weight.bin', 'model')
  expect(await checkLocalOCR(portable.host, true)).toMatchObject({ ready: true, modelsReady: true, uvSource: 'bundle' })
  await removeLocalOCR(portable.host)
  expect(portable.files.has('/profile/jadense-ocr/v1/runtime/python/python.exe')).toBe(false)
  expect(portable.files.has('/profile/jadense-ocr/v1/runtime/models/weight.bin')).toBe(true)
  portable.jobs.dispose()

  const shared = coldProfile()
  shared.installer.stdout.readString = vi.fn().mockResolvedValueOnce('ready=true\n').mockResolvedValue(null)
  shared.finish()
  const values = await Promise.all([checkLocalOCR(shared.host), checkLocalOCR(shared.host)])
  expect(values.every(v => v.modelsReady)).toBe(true)
  expect(shared.spawn).toHaveBeenCalledTimes(2)
  await ensureLocalOCR(shared.host); await ensureLocalOCR({ ...shared.host })
  expect(shared.spawn).toHaveBeenCalledTimes(2)
  await checkLocalOCR({ ...shared.host }, true)
  expect(shared.spawn).toHaveBeenCalledTimes(3)
  shared.jobs.dispose()

  const repair = coldProfile()
  repair.files.set('/profile/jadense-ocr/v1/.venv/Scripts/python.exe', 'existing 0.4.7 Python')
  repair.files.set('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2', 'ready')
  repair.finish()
  await installLocalOCR(repair.host, undefined, true)
  expect(repair.spawn).toHaveBeenCalledOnce()
  repair.jobs.dispose()

  for (const ready of [false, true]) {
    const m = coldProfile()
    m.installer.stdout.readString = vi.fn().mockResolvedValueOnce('ready=true\n').mockResolvedValue(null)
    const orig = m.spawn.getMockImplementation()!
    m.spawn.mockImplementation(async options => options.arguments.some(arg => ['--recover-models', '--verify-models'].includes(arg))
      ? { stdout: { readString: vi.fn().mockResolvedValueOnce(JSON.stringify({ modelsReady: ready })).mockResolvedValue(null) }, wait: async () => ({ exitCode: ready ? 0 : 2 }) } as never
      : orig(options))
    m.finish()
    if (ready) await expect(ensureLocalOCR(m.host)).resolves.toBeUndefined()
    else await expect(ensureLocalOCR(m.host)).rejects.toThrow(/models-prepare\.log/u)
    m.jobs.dispose()
  }
})

it('rejects old receipts alone, invalidates readiness on real failure, prepares models, and preserves error/source defaults', async () => {
  const receiptOnly = coldProfile(); receiptOnly.finish()
  receiptOnly.files.set('/profile/jadense-ocr/v1/models-ready.json', JSON.stringify({ revision: 5, versions: { docling: '2.126.0', rapidocr: '3.9.2' } }))
  await expect(ensureLocalOCR(receiptOnly.host)).rejects.toThrow(/OCR/u)
  receiptOnly.jobs.dispose()

  const inv = coldProfile()
  inv.files.set('/profile/jadense-ocr/v1/models-ready.json', JSON.stringify({ revision: 5, versions: { docling: '2.126.0', rapidocr: '3.9.2' } }))
  inv.installer.stdout.readString = vi.fn().mockResolvedValueOnce('ready=true\n').mockResolvedValue(null)
  inv.finish()
  await ensureLocalOCR(inv.host)
  const orig = inv.network.getMockImplementation()!
  inv.network.mockImplementation(async (url, init) => url.endsWith('/jobs/ocr-test') ? Response.json({ state: 'error', error: 'Missing model weights' }) : orig(url, init))
  await expect(readOCRDocument(inv.host, 1, new AbortController().signal, vi.fn())).rejects.toThrow(/Missing model weights/u)
  inv.finish()
  await expect(ensureLocalOCR({ ...inv.host })).rejects.toThrow(/OCR/u)
  inv.jobs.dispose()

  const prep = coldProfile()
  prep.files.set('/profile/jadense-ocr/v1/.venv/Scripts/python.exe', 'python')
  prep.files.set('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2', 'ready')
  prep.host.Prefs!.set!('extensions.jadenseInZotero.ocrModelSource', 'modelscope', true)
  prep.spawn.mockImplementation(async () => ({ stdout: { readString: vi.fn().mockResolvedValueOnce('{"modelsReady":true}').mockResolvedValue(null) }, wait: async () => ({ exitCode: 0 }) }) as never)
  await prepareLocalOCRModels(prep.host)
  expect(prep.spawn.mock.calls[0][0].arguments).toContain('-NativeOnly')
  expect(prep.spawn).toHaveBeenCalledWith(expect.objectContaining({ arguments: expect.arrayContaining(['--prepare-models']), environment: expect.objectContaining({ JADENSE_OCR_MODEL_SOURCE: 'modelscope' }) }))
  expect(ocrFailureMessage('OCR page 2 was not fully converted')).toBe('OCR page 2 was not fully converted')
  prep.host.Prefs!.set!('extensions.jadenseInZotero.ocrModelSource', { extra: 'ignored' }, true)
  expect(readOCRModelSource(prep.host)).toBe('default')
  prep.jobs.dispose()
})

it('enforces concurrency fences across install, repair, recognition, and service-shutdown removal', async () => {
  const f1 = coldProfile(); Object.assign(f1.host, { __jadenseOCRUsers: 1 })
  await expect(installLocalOCR(f1.host, () => {}, false, 'C:/ocr.zip')).rejects.toThrow(/OCR/u)
  Object.assign(f1.host, { __jadenseOCRUsers: 0, __jadenseOCRModels: new Promise(() => {}) })
  await expect(installLocalOCR(f1.host, () => {}, true)).rejects.toThrow(/OCR/u)
  expect(f1.spawn).not.toHaveBeenCalled(); f1.jobs.dispose()

  const f2 = coldProfile()
  const installing = installLocalOCR(f2.host)
  await expect(removeLocalOCR(f2.host)).rejects.toThrow(/OCR/u)
  f2.finish(); await installing
  Object.assign(f2.host, { __jadenseOCRUsers: 1 })
  await expect(removeLocalOCR(f2.host)).rejects.toThrow(/OCR/u)
  Object.assign(f2.host, { __jadenseOCRUsers: 0 })
  f2.remove.mockRejectedValueOnce(new Error('File in use'))
  await expect(removeLocalOCR(f2.host)).rejects.toThrow('File in use')
  expect(f2.host.Prefs!.get('extensions.jadenseInZotero.ocrReady', true)).not.toBe('removed')
  await removeLocalOCR(f2.host)
  expect((await checkLocalOCR(f2.host)).removed).toBe(true); f2.jobs.dispose()

  const f3 = coldProfile(); let exited!: (v: { exitCode: number }) => void
  const close = vi.fn(async () => {})
  Object.assign(f3.host, { __jadenseOCR: Promise.resolve({ process: { stdin: { close }, wait: () => new Promise<{ exitCode: number }>(r => { exited = r }) } }) })
  const removing = removeLocalOCR(f3.host)
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  await expect(installLocalOCR(f3.host)).rejects.toThrow(/OCR/u)
  await expect(readOCRSelection(f3.host, 1, [], new AbortController().signal, vi.fn())).rejects.toThrow(/OCR/u)
  exited({ exitCode: 0 }); await removing
  expect(f3.remove).toHaveBeenCalled(); f3.jobs.dispose()

  vi.useFakeTimers()
  const f4 = coldProfile()
  Object.assign(f4.host, { __jadenseOCR: Promise.resolve({ process: { stdin: { close: async () => {} }, wait: () => new Promise(() => {}) } }) })
  const stuck = expect(removeLocalOCR(f4.host)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(30001); await stuck
  expect(f4.remove).not.toHaveBeenCalled(); f4.jobs.dispose()
})

it('removes only private OCR dependencies (with optional models), retains cache/logs/user uv, and allows reinstall', async () => {
  for (const models of [false, true]) {
    const f = coldProfile(), root = '/profile/jadense-ocr/v1'
    for (const name of ['.venv/Scripts/python.exe', 'python/runtime', 'models/weight', 'cache/result.json', 'install.log', 'models-ready.json']) f.files.set(`${root}/${name}`, 'fixture')
    f.files.set('/user/.local/bin/uv.exe', 'user installation')
    await removeLocalOCR(f.host, models)
    expect(f.files.has(`${root}/.venv/Scripts/python.exe`)).toBe(false)
    expect(f.files.has(`${root}/models/weight`)).toBe(!models)
    expect(f.files.has(`${root}/cache/result.json`)).toBe(true)
    expect(f.files.has('/user/.local/bin/uv.exe')).toBe(true)
    expect(await checkLocalOCR(f.host)).toMatchObject({ ready: false, removed: true })
    const reinstalled = installLocalOCR(f.host)
    await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledOnce()); f.finish(); await reinstalled
    expect(f.files.has(`${root}/ready-2.126.0-3.9.2`)).toBe(true)
    f.jobs.dispose()
  }
})

it('bounds service startup, status/submission timeouts, progress stalls, and cleans up cancelled submissions', async () => {
  vi.useFakeTimers()
  const startFx = coldProfile(), kill = vi.fn(); startFx.finish()
  await installLocalOCR(startFx.host)
  startFx.files.set('/profile/jadense-ocr/v1/.venv/Scripts/python.exe', 'python')
  startFx.spawn.mockResolvedValue({ stdin: { write: async () => {} }, stdout: { readString: () => new Promise(() => {}) }, kill } as never)
  const startTimeout = expect(startLocalOCR(startFx.host)).rejects.toMatchObject({ code: 'OCR_SERVICE_TIMEOUT' })
  await vi.advanceTimersByTimeAsync(60001); await startTimeout
  expect(kill).toHaveBeenCalledOnce(); startFx.jobs.dispose()

  const waitFx = coldProfile(), waitAbort = new AbortController()
  Object.assign(waitFx.host, { __jadenseOCR: new Promise(() => {}) })
  const waiting = expect(readOCRDocument(waitFx.host, 1, waitAbort.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
  await Promise.resolve(); waitAbort.abort(); await waiting
  expect((waitFx.host as unknown as { __jadenseOCR?: unknown }).__jadenseOCR).toBeDefined(); waitFx.jobs.dispose()

  const statusFx = coldProfile()
  Object.assign(statusFx.host, { __jadenseOCR: Promise.resolve({ url: 'http://127.0.0.1:1234', token: 'test' }) })
  const origStatus = statusFx.network.getMockImplementation()!
  statusFx.network.mockImplementation((url, init) => init?.method === 'POST' || init?.method === 'DELETE' ? origStatus(url, init) : new Promise(() => {}))
  const statusTimeout = expect(readOCRDocument(statusFx.host, 1, new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: 'OCR_REQUEST_TIMEOUT' })
  await vi.advanceTimersByTimeAsync(30001); await statusTimeout
  expect(statusFx.network.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true); statusFx.jobs.dispose()

  const subFx = coldProfile()
  Object.assign(subFx.host, { __jadenseOCR: Promise.resolve({ url: 'http://127.0.0.1:1234', token: 'test' }) })
  subFx.network.mockImplementation(() => new Promise(() => {}))
  const subTimeout = expect(readOCRDocument(subFx.host, 1, new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: 'OCR_SUBMISSION_TIMEOUT' })
  await vi.advanceTimersByTimeAsync(120001); await subTimeout
  expect(subFx.network).toHaveBeenCalledOnce(); subFx.jobs.dispose()

  const stallFx = coldProfile(), stallAbort = new AbortController(), progress = vi.fn()
  Object.assign(stallFx.host, { __jadenseOCR: Promise.resolve({ url: 'http://127.0.0.1:1234', token: 'test' }) })
  stallFx.network.mockImplementation(async (_u, init) => Response.json(init?.method === 'POST' ? { id: 'slow' } : { state: 'running', page: 1, total: 300 }))
  const stalled = expect(readOCRDocument(stallFx.host, 1, stallAbort.signal, progress)).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(300001)
  expect(progress.mock.lastCall?.[0]).toBeTruthy()
  stallAbort.abort(); await stalled; stallFx.jobs.dispose()

  vi.useRealTimers()
  const ackFx = coldProfile(), ackAbort = new AbortController()
  Object.assign(ackFx.host, { __jadenseOCR: Promise.resolve({ url: 'http://127.0.0.1:1234', token: 'test' }) })
  let ack!: (r: Response) => void
  const origAck = ackFx.network.getMockImplementation()!
  ackFx.network.mockImplementation((url, init) => init?.method === 'POST' ? new Promise(r => { ack = r }) : origAck(url, init))
  const cancelling = expect(readOCRDocument(ackFx.host, 1, ackAbort.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(ack).toBeDefined()); ackAbort.abort(); await cancelling
  ack(Response.json({ id: 'late-job' }))
  await vi.waitFor(() => expect(ackFx.network.mock.calls.some(([url, init]) => url.endsWith('/jobs/late-job') && init?.method === 'DELETE')).toBe(true))
  ackFx.jobs.dispose()
})

it('terminates hung checks, installers (taskkill tree), and model prep on timeout/abort and tracks settings operations', async () => {
  vi.useFakeTimers()
  const chkFx = coldProfile(), chkKill = vi.fn()
  chkFx.spawn.mockResolvedValue({ stdout: { readString: () => new Promise(() => {}) }, kill: chkKill } as never)
  const chkOut = expect(checkLocalOCR(chkFx.host)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(120001); await chkOut
  expect(chkKill).toHaveBeenCalledOnce()
  chkFx.spawn.mockResolvedValue({ stdout: { readString: vi.fn().mockResolvedValueOnce('ready=false\n').mockResolvedValue(null) }, wait: async () => ({ exitCode: 0 }) } as never)
  expect((await checkLocalOCR(chkFx.host)).ready).toBe(false); chkFx.jobs.dispose()

  const dlFx = coldProfile(), dlKill = vi.fn(), progress = vi.fn()
  dlFx.files.set('/profile/jadense-ocr/v1/.venv/Scripts/python.exe', 'python')
  dlFx.files.set('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2', 'ready')
  const stopObs = observeOCRProgress(dlFx.host, progress)
  dlFx.spawn.mockResolvedValue({ stdout: { readString: vi.fn().mockResolvedValueOnce('JADENSE_OCR_PRO').mockResolvedValueOnce('GRESS {"stage":"download","unit":"B","completed":512,"total":1024,"speed":256,"extra":true}\n').mockImplementation(() => new Promise(() => {})) }, kill: dlKill } as never)
  dlFx.spawn.mockResolvedValueOnce({ stdout: { readString: async () => null }, wait: async () => ({ exitCode: 0 }) } as never)
  const prepOut = expect(prepareLocalOCRModels(dlFx.host)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(1800001); await prepOut
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ stage: 'download', completed: 512, speed: 256 }))
  expect(dlKill).toHaveBeenCalledOnce(); stopObs(); dlFx.jobs.dispose()

  const winFx = coldProfile()
  winFx.spawn.mockImplementation(async opts => opts.command.endsWith('taskkill.exe')
    ? { stdout: { readString: async () => null }, wait: async () => ({ exitCode: 0 }) } as never
    : { pid: 23456, stdout: { readString: () => new Promise(() => {}) }, kill: vi.fn() } as never)
  const winOut = expect(installLocalOCR(winFx.host)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(1800001); await winOut
  expect(winFx.spawn).toHaveBeenCalledWith(expect.objectContaining({ command: expect.stringContaining('taskkill.exe'), arguments: ['/PID', '23456', '/T', '/F'] }))
  winFx.jobs.dispose()

  vi.useRealTimers()
  const abFx = coldProfile(), abCtrl = new AbortController()
  abFx.spawn.mockImplementation(async opts => opts.command.endsWith('taskkill.exe')
    ? { stdout: { readString: async () => null }, wait: async () => ({ exitCode: 0 }) } as never
    : { pid: 34567, stdout: { readString: () => new Promise(() => {}) }, kill: vi.fn() } as never)
  const abInst = expect(installLocalOCR(abFx.host, () => {}, false, undefined, abCtrl.signal)).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(abFx.spawn).toHaveBeenCalledOnce()); abCtrl.abort(); await abInst
  expect(abFx.spawn).toHaveBeenCalledWith(expect.objectContaining({ arguments: ['/PID', '34567', '/T', '/F'] }))
  abFx.spawn.mockResolvedValue(abFx.installer as never)
  const retry = installLocalOCR(abFx.host); await vi.waitFor(() => expect(abFx.spawn).toHaveBeenCalledTimes(3)); abFx.finish(); await retry; abFx.jobs.dispose()

  const pmFx = coldProfile(), pmKill = vi.fn(), pmCtrl = new AbortController()
  pmFx.files.set('/profile/jadense-ocr/v1/.venv/Scripts/python.exe', 'python')
  pmFx.files.set('/profile/jadense-ocr/v1/ready-2.126.0-3.9.2', 'ready')
  pmFx.spawn.mockResolvedValue({ stdout: { readString: () => new Promise(() => {}) }, kill: pmKill } as never)
  const pmRun = expect(prepareLocalOCRModels(pmFx.host, () => {}, pmCtrl.signal)).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(pmFx.spawn).toHaveBeenCalledOnce()); pmCtrl.abort(); await pmRun
  expect(pmKill).toHaveBeenCalledOnce()

  const first = new AbortController(), second = new AbortController()
  const closeFirst = registerOCRSettingsOperation(pmFx.host, first)
  registerOCRSettingsOperation(pmFx.host, second)
  closeFirst(); cancelOCRSettingsOperations(pmFx.host)
  expect(first.signal.aborted).toBe(false); expect(second.signal.aborted).toBe(true); pmFx.jobs.dispose()
})

it('sends selection scope to /selection-jobs and returns recognized Markdown', async () => {
  const f = coldProfile(), original = f.network.getMockImplementation()!
  f.network.mockImplementation(async (url, init) => url.endsWith('/jobs/ocr-test')
    ? Response.json({ state: 'complete', result: { text: 'Text $x^2$', extra: true } }) : original(url, init))
  try {
    const regions = [{ pageIndex: 2, rects: [[10, 20, 30, 40]] }]
    const pending = readOCRSelection(f.host, 1, regions, new AbortController().signal, vi.fn())
    await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledOnce()); f.finish()
    expect(await pending).toBe('Text $x^2$')
    const [url, init] = f.network.mock.calls.find(([, value]) => value?.method === 'POST')!
    expect(url).toBe('http://127.0.0.1:12345/selection-jobs')
    expect(JSON.parse(new Headers(init!.headers).get('X-Jadense-OCR-Selection')!)).toEqual(regions)
    expect(init!.credentials).toBe('omit')
  } finally { f.jobs.dispose() }
})

it('runs translation, extraction, and references on a cold profile without installing OCR, even during manual install', async () => {
  for (const kind of ['translation', 'extraction', 'references'] as const) {
    const f = coldProfile(); f.finish()
    try {
      const task = await f.jobs.start(kind, 1); await f.jobs.idle()
      expect(task.status).not.toBe('error')
      expect(f.spawn).not.toHaveBeenCalled()
    } finally { f.jobs.dispose() }
  }
  const f = coldProfile()
  try {
    const manual = installLocalOCR(f.host)
    expect((await f.jobs.start('extraction', 1)).status).toBe('complete')
    await vi.waitFor(() => expect(f.spawn).toHaveBeenCalledOnce()); f.finish(); await manual
  } finally { f.jobs.dispose() }
})
