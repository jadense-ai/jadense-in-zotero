/** 合成宿主覆盖协议最小投影、目录身份与分类写入/撤销，不读取真实密钥或文献。 */
import { describe, expect, it, vi } from 'vitest'
import type { TextChatSendInput } from '@/chat/text-chat'
import { saveByokConfig, saveFeatureModelSelection } from './ai-settings'
import { applyClassification, canUndoClassification, createClassificationModel, loadClassificationFolders, loadClassificationItems, recommendClassification, selectedClassificationIDs, undoClassification, type ClassificationRow } from './classification'
import { initializeUiLocale } from './ui-preferences'

function fixture() {
  initializeUiLocale({ locale: 'zh-CN' })
  let memberships = [1, 9], persisted = [...memberships]
  const item = {
    id: 5, key: 'PAPER', libraryID: 1, deleted: false,
    isRegularItem: () => true, isEditable: vi.fn(() => true),
    getField: (field: string) => field === 'title' ? 'Aerosol observations' : 'Abstract',
    getTags: () => [{ tag: 'AERONET' }], getCollections: () => [...memberships],
    setCollections: vi.fn((ids: number[]) => { memberships = [...ids] }),
    saveTx: vi.fn(async () => { persisted = [...memberships] }),
    reload: vi.fn(async () => { memberships = [...persisted] }),
  }
  const nativeFolders = [
    { id: 1, key: 'ROOT', libraryID: 1, name: 'Aerosol' },
    { id: 2, key: 'CHILD', libraryID: 1, parentID: 1, name: '反演 / AERONET' },
    { id: 9, key: 'OUTSIDE', libraryID: 1, name: 'Reading list' },
    { id: 10, key: 'OTHER', libraryID: 2, name: 'Other library' },
  ]
  const prefs = new Map<string, unknown>()
  const host = {
    Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => { prefs.set(key, value) }, clear: (key: string) => { prefs.delete(key) } },
    Items: { get: vi.fn(() => item) },
    Collections: { getByLibrary: vi.fn(() => nativeFolders) },
    getActiveZoteroPane: () => ({ getSelectedItems: () => [item, { id: 99, isRegularItem: () => false }] }),
  }
  const prepare = async () => {
    const [snapshot] = await loadClassificationItems(host, [5])
    const folders = (await loadClassificationFolders(host, 1)).filter(folder => folder.id !== 9)
    const row: ClassificationRow = { item: snapshot, target: folders.find(folder => folder.id === 2)!, confidence: .7, remove: [1], selected: true }
    return { row, folders }
  }
  return { host, item, nativeFolders, prepare }
}
const reply = (choice = 'collection_2', confidence: unknown = .7) => JSON.stringify({ choice, confidence, extra: true })
const metadata = (prompt: string) => JSON.parse(prompt.split('\n')[1])
const model = (send = vi.fn<(input: TextChatSendInput) => Promise<string>>().mockResolvedValue(reply()), inputTokens = 10_000) => ({
  inputTokens, outputTokens: 2048, identity: 'fixture', client: { send },
})

function installRequestStorage() {
  const files = new Map<string, string>()
  vi.stubGlobal('IOUtils', {
    makeDirectory: async () => {},
    writeUTF8: async (path: string, text: string) => { files.set(path, text) },
    readUTF8: async (path: string) => files.get(path),
    getChildren: async (dir: string) => [...files.keys()].filter(path => path.startsWith(dir + '/')),
  })
  vi.stubGlobal('PathUtils', { profileDir: '/fixture', join: (...parts: string[]) => parts.join('/'), filename: (path: string) => path.split('/').at(-1) })
}

describe('text model classification', () => {
  it('projects only selected papers and preserves actual folder segments including slashes', async () => {
    const { host } = fixture()
    expect(selectedClassificationIDs(host)).toEqual([5])
    const folders = await loadClassificationFolders(host, 1)
    expect(folders.find(folder => folder.id === 2)?.path).toEqual(['Aerosol', '反演 / AERONET'])
    expect(folders.some(folder => folder.libraryID === 2)).toBe(false)
    expect(host.Collections.getByLibrary).toHaveBeenCalledWith(1, true)
  })
  it('sends only minimal paper metadata and candidate paths, with a stable operation across previews', async () => {
    const { prepare } = fixture(), { row, folders } = await prepare()
    const transport = model(vi.fn().mockResolvedValue(reply('collection_2', 'future-confidence')))
    const result = await recommendClassification(row.item, folders, transport)
    expect(result).toMatchObject({ target: { id: 2 }, confidence: null })
    const [request] = transport.client.send.mock.calls[0]
    expect(request).toMatchObject({ clientFeature: 'analysis', maxOutputTokens: 2048, requireComplete: true,
      responseFormat: { type: 'json_schema', fallback: 'text' } })
    const schema = (request.responseFormat as { schema: Record<string, unknown> }).schema
    expect(schema).toMatchObject({ type: 'object', additionalProperties: false, required: ['choice', 'confidence'] })
    expect((schema.properties as Record<string, Record<string, unknown>>).confidence).toEqual({ type: ['number', 'null'] })
    expect(JSON.stringify(schema)).not.toMatch(/"minimum"|"maximum"/u)
    expect(metadata(request.messages[0].text)).toEqual({
      paper: { title: 'Aerosol observations', abstract: 'Abstract', tags: ['AERONET'] },
      candidates: expect.arrayContaining([{ id: 'collection_2', path: ['Aerosol', '反演 / AERONET'] }]),
    })
    expect(request.messages[0].text).not.toContain('PAPER')
    await recommendClassification(row.item, folders, transport)
    await recommendClassification({ ...row.item, abstract: 'Changed' }, folders, transport)
    expect(transport.client.send.mock.calls[1][0].operationId).toBe(request.operationId)
    expect(transport.client.send.mock.calls[1][0].conversationId).toBe(request.conversationId)
    expect(transport.client.send.mock.calls[1][0].clientRequestId).not.toBe(request.clientRequestId)
    expect(transport.client.send.mock.calls[2][0].operationId).not.toBe(request.operationId)
  })
  it.each(['byok', 'jadense'])('freezes the configured Chat model and dispatches through %s text generation', async route => {
    const { host, prepare } = fixture(), { row, folders } = await prepare()
    if (route === 'byok') {
      saveByokConfig(host, { protocol: 'openai-chat-completions', baseUrl: 'https://byok.example/v1', apiKey: 'synthetic', model: 'byok-fixture', maxOutputTokens: 1024 })
      saveFeatureModelSelection(host, 'chat', { route: 'byok', modelId: 'default-model' })
    } else {
      const baseUrl = 'http://127.0.0.1:9014'
      const pointer = 'jadense-login:v1:browser:fixture'
      host.Prefs.set('extensions.jadenseInZotero.baseUrl', baseUrl)
      host.Prefs.set('extensions.jadenseInZotero.token', pointer)
      Object.assign(host, { __jadenseAccountCredential: { pointer, credential: { mode: 'browser', token: 'synthetic', baseUrl } } })
      saveFeatureModelSelection(host, 'chat', { route: 'jadense', selection: { kind: 'model', modelId: 'jadense-fixture' } })
    }
    const fetcher = vi.fn(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply() }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`))
    installRequestStorage()
    try {
      const snapshot = createClassificationModel(host, fetcher)
      saveFeatureModelSelection(host, 'chat', { route: 'jadense', selection: { kind: 'model', modelId: 'different-model' } })
      await expect(recommendClassification(row.item, folders, snapshot)).resolves.toMatchObject({ target: { id: 2 } })
      const [url, init] = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!
      const body = JSON.parse(String(init?.body))
      expect(url).toBe(route === 'byok' ? 'https://byok.example/v1/chat/completions' : 'http://127.0.0.1:9014/v1/chat/completions')
      expect(body.model).toBe(`${route}-fixture`)
      expect(body).not.toHaveProperty('modelId')
      expect(body).not.toHaveProperty('temporary')
      expect(body.messages).toHaveLength(1)
    } finally { vi.unstubAllGlobals() }
  })
  it('dispatches again after a BYOK key rotation because there is no local execution fence', async () => {
    const { host, prepare } = fixture(), { row, folders } = await prepare()
    const byok = { protocol: 'openai-chat-completions' as const, baseUrl: 'https://byok.example/v1', apiKey: 'synthetic', model: 'byok-fixture', maxOutputTokens: 1024 }
    saveByokConfig(host, byok)
    saveFeatureModelSelection(host, 'chat', { route: 'byok', modelId: 'default-model' })
    const fetcher = vi.fn(async () => { throw new Error('connection closed') })
    installRequestStorage()
    try {
      await expect(recommendClassification(row.item, folders, createClassificationModel(host, fetcher))).rejects.toThrow('模型请求失败')
      saveByokConfig(host, { ...byok, apiKey: 'new-synthetic-key' })
      await expect(recommendClassification(row.item, folders, createClassificationModel(host, fetcher))).rejects.toThrow('模型请求失败')
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally { vi.unstubAllGlobals() }
  })
  it('accepts a fenced no-match and rejects malformed or invented choices without exposing provider errors', async () => {
    const { prepare } = fixture(), { row, folders } = await prepare()
    const transport = model()
    transport.client.send.mockResolvedValueOnce(' ```json\n' + reply('none') + '\n``` ')
    await expect(recommendClassification(row.item, folders, transport)).resolves.toMatchObject({ target: null })
    for (const output of ['garbled', reply('collection_999')]) {
      transport.client.send.mockResolvedValueOnce(output)
      await expect(recommendClassification(row.item, folders, transport)).rejects.toThrow('有效')
    }
    transport.client.send.mockRejectedValueOnce(Object.assign(new Error('SECRET RESPONSE'), { status: 401 }))
    await expect(recommendClassification(row.item, folders, transport)).rejects.toThrow(/^HTTP 401 · 模型请求失败/)
  })
  it.each([true, false])('bounds active requests and handles caller cancellation=%s', async cancel => {
    const { prepare } = fixture(), { row, folders } = await prepare()
    vi.useFakeTimers()
    try {
      let markStarted!: () => void
      const started = new Promise<void>(resolve => { markStarted = resolve })
      const transport = model(vi.fn(input => new Promise((_resolve, reject) => {
        input.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        markStarted()
      })))
      const abort = new AbortController()
      const check = expect(recommendClassification(row.item, folders, transport, abort.signal)).rejects.toThrow(cancel ? '已停止' : '超时')
      await started
      if (cancel) abort.abort()
      else await vi.advanceTimersByTimeAsync(90_000)
      await check
    } finally { vi.useRealTimers() }
  })
  it('reduces groups within the model context without dropping candidate paths', async () => {
    const { prepare } = fixture(), { row } = await prepare()
    const folders = Array.from({ length: 24 }, (_, i) => ({ id: i + 1, key: `C${i}`, libraryID: 1, path: [`Folder ${i} ${'sample topic '.repeat(10)}`] }))
    const groups: string[][] = []
    const transport = model(vi.fn(async request => {
      const { candidates } = metadata(request.messages[0].text)
      groups.push(candidates.map((candidate: { id: string }) => candidate.id))
      return reply(candidates[0].id)
    }), 400)
    const result = await recommendClassification(row.item, folders, transport)
    expect(groups.length).toBeGreaterThan(1)
    expect(new Set(groups.flat()).size).toBe(folders.length)
    expect(result).toMatchObject({ target: { id: 1 }, confidence: null })
  })
  it('stops before dispatch when even two full paths cannot fit', async () => {
    const { prepare } = fixture(), { row, folders } = await prepare()
    const transport = model(undefined, 20)
    await expect(recommendClassification(row.item, folders, transport)).rejects.toThrow('上下文容量')
    expect(transport.client.send).not.toHaveBeenCalled()
  })
  it('writes only checked matches, preserves outside memberships, and supports undo', async () => {
    const { host, item, prepare } = fixture(), { row, folders } = await prepare()
    expect(await applyClassification(host, [{ ...row, selected: false }, { ...row, target: null }, row], folders)).toEqual({ applied: 1, failed: 0 })
    expect(item.getCollections()).toEqual([9, 2]); expect(canUndoClassification(host, 1)).toBe(true)
    expect(await applyClassification(host, [row], folders)).toEqual({ applied: 0, failed: 0 })
    expect(await undoClassification(host, 1)).toEqual({ restored: 1, failed: 0 })
    expect(item.getCollections()).toEqual([1, 9]); expect(canUndoClassification(host, 1)).toBe(false)
  })
  it.each(['permission', 'membership', 'identity', 'deleted', 'folder', 'cross-library', 'outside-removal'])('contains stale/invalid %s writes', async reason => {
    const { host, item, nativeFolders, prepare } = fixture(), { row, folders } = await prepare()
    if (reason === 'permission') item.isEditable.mockReturnValue(false)
    if (reason === 'membership') item.setCollections([9])
    if (reason === 'identity') item.key = 'REPLACED'
    if (reason === 'deleted') item.deleted = true
    if (reason === 'folder') nativeFolders[1].name = 'Renamed'
    if (reason === 'cross-library') row.target!.libraryID = 2
    if (reason === 'outside-removal') row.remove = [9]
    expect(await applyClassification(host, [row], folders)).toEqual({ applied: 0, failed: 1 })
    expect(item.saveTx).not.toHaveBeenCalled(); expect(canUndoClassification(host, 1)).toBe(false)
  })
  it('reloads failed native saves and never records an undo for an unsaved write', async () => {
    const { host, item, prepare } = fixture(), { row, folders } = await prepare()
    item.saveTx.mockRejectedValueOnce(new Error('native failure'))
    expect(await applyClassification(host, [row], folders)).toEqual({ applied: 0, failed: 1 })
    expect(item.reload).toHaveBeenCalled(); expect(item.getCollections()).toEqual([1, 9]); expect(canUndoClassification(host, 1)).toBe(false)
  })
  it('does not overwrite changes made after applying when undoing', async () => {
    const { host, item, prepare } = fixture(), { row, folders } = await prepare()
    await applyClassification(host, [row], folders)
    item.setCollections([9, 2, 77])
    expect(await undoClassification(host, 1)).toEqual({ restored: 0, failed: 1 })
    expect(item.getCollections()).toEqual([9, 2, 77])
  })
})
