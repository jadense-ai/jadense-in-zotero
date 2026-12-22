import { chromeContentUrl } from '@/zotero/chrome-registration'
import type { ZoteroLike } from '@/zotero/runtime'
import { McpError } from '../types'
import type { ModelData } from './encoder'
import manifest from './model.json'
import type { Command } from './worker'

export type EngineOptions = { provider: 'minilm' | 'ollama' | 'openai'; model: string; port: number }
export interface Engine {
  embed(texts: string[], mode: 'query' | 'passage', signal: AbortSignal): Promise<Float32Array[]>
  close(): void
}
export const defaultModel: EngineOptions = { provider: 'minilm', model: manifest.model, port: 11434 }
export const modelRevision = manifest.revision

type Platform = {
  IOUtils: {
    makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<void>
    stat(path: string): Promise<{ size: number; type: string }>
    read(path: string, options: { maxBytes: number }): Promise<Uint8Array>
    write(path: string, bytes: Uint8Array, options: { tmpPath: string }): Promise<void>
    remove(path: string, options: { ignoreAbsent: boolean }): Promise<void>
  }
  PathUtils: { profileDir: string; join(...parts: string[]): string }
}
const platform = () => globalThis as unknown as Platform

/** Leave room for SQLite's transaction journal and unrelated native Zotero writes. */
export function reserveDisk(bytes:number) {
  type Components = {
    classes: Record<string,{createInstance(type:unknown):{ initWithPath(path:string):void; diskSpaceAvailable:number }}>
    interfaces: {nsIFile:unknown}
  }
  const xpcom = (globalThis as {Components?:Components}).Components
  if (!xpcom) return
  let available: number
  try {
    const file=xpcom.classes['@mozilla.org/file/local;1'].createInstance(xpcom.interfaces.nsIFile)
    file.initWithPath(platform().PathUtils.profileDir)
    available=file.diskSpaceAvailable
  } catch { return } // Storage failures below remain fatal, even on platforms without a free-space API.
  if (available>=0 && available<bytes+128*1024*1024) throw new McpError('INDEX_DISK_LOW')
}

export async function sha256(host: ZoteroLike, data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const crypto = host.getMainWindow?.()?.crypto ?? globalThis.crypto
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function modelDirectory() {
  const paths = platform().PathUtils
  return paths.join(paths.profileDir, 'jadense-minilm-' + manifest.revision)
}

type Part = typeof manifest.files[number]
const basename = (part: Part) => part.path.split('/').pop()!
const partPath = (directory: string, part: Part) => platform().PathUtils.join(directory, basename(part))

export async function verifyPart(host: ZoteroLike, part: Part, bytes: Uint8Array) {
  if (bytes.length !== part.bytes || await sha256(host, bytes) !== part.sha256) throw new McpError('MODEL_CHECKSUM')
  return bytes
}

async function readPart(host: ZoteroLike, directory: string, part: Part) {
  const path = partPath(directory, part)
  const io = platform().IOUtils
  const stat = await io.stat(path)
  if (stat.type !== 'regular' || stat.size !== part.bytes) throw new McpError('MODEL_CHECKSUM')
  return verifyPart(host, part, await io.read(path, { maxBytes: part.bytes + 1 }))
}

/** Explicit download only. No secrets, queries or library content in these requests. */
async function download(host: ZoteroLike, part: Part, signal: AbortSignal) {
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  let timer:ReturnType<typeof setTimeout>|undefined
  const active=()=>{
    clearTimeout(timer)
    timer=setTimeout(cancel,90_000)
  }
  signal.throwIfAborted()
  signal.addEventListener('abort',cancel)
  active()
  try { return await fetchPart(host,part,controller.signal,active) }
  catch (error) {
    signal.throwIfAborted()
    if (error instanceof McpError) throw error
    throw new McpError('MODEL_DOWNLOAD')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
  }
}

async function fetchPart(host:ZoteroLike,part:Part,signal:AbortSignal,active:()=>void) {
  const cn = (host.locale ?? '').toLowerCase().startsWith('zh')
  const base = cn ? 'https://modelscope.cn/models/' + manifest.model + '/resolve/master/'
    : 'https://huggingface.co/' + manifest.model + '/resolve/' + manifest.revision + '/'
  const response = await host.getMainWindow!()!.fetch(base + part.path, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal,
  })
  if (!response.ok || !response.body) throw new McpError('MODEL_DOWNLOAD')
  const data = new Uint8Array(part.bytes)
  const reader = response.body.getReader()
  let offset = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      signal.throwIfAborted()
      if (value.length) active()
      if (offset + value.length > data.length) throw new McpError('MODEL_CHECKSUM')
      data.set(value, offset)
      offset += value.length
    }
  } finally { await reader.cancel().catch(() => {}) }
  if (offset !== data.length) throw new McpError('MODEL_CHECKSUM')
  return verifyPart(host, part, data)
}

export async function installModel(host: ZoteroLike, signal: AbortSignal, directory?: string) {
  const io = platform().IOUtils
  const output = modelDirectory()
  await io.makeDirectory(output, { ignoreExisting: true })
  for (const part of manifest.files) {
    signal.throwIfAborted()
    // Interrupted downloads can resume at the first unverified component.
    if (!directory && await readPart(host, output, part).catch(() => undefined)) continue
    reserveDisk(part.bytes)
    const data = directory ? await readPart(host, directory, part) : await download(host, part, signal)
    signal.throwIfAborted()
    const path = partPath(output, part)
    await io.write(path, data, { tmpPath: path + '.tmp' })
  }
}

/** Only remove our own pinned files. Clearing an index and removing weights are separate actions. */
export async function uninstallModel() {
  const io = platform().IOUtils
  for (const part of manifest.files) {
    const path = partPath(modelDirectory(), part)
    await io.remove(path, { ignoreAbsent: true })
    await io.remove(path + '.tmp', { ignoreAbsent: true })
  }
}

/** Requests run in FIFO order. The indexing pump submits just one small batch at a time. */
export class ModelWorker implements Engine {
  private worker?: Worker
  private active?: (reason: unknown) => void
  private closed = false
  private tail = Promise.resolve()
  constructor(private host: ZoteroLike) {}

  private send(command: Command): Promise<Float32Array[]> {
    const worker = this.worker
    if (!worker || this.closed) return Promise.reject(new McpError('WORKER_CLOSED'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new McpError('WORKER_TIMEOUT')), 90_000)
      const clean = () => {
        this.active = undefined
        clearTimeout(timer)
        worker.onmessage = worker.onerror = worker.onmessageerror = null
      }
      const fail = (reason: unknown) => {
        clean()
        worker.terminate()
        this.worker = undefined
        reject(reason)
      }
      this.active = fail
      worker.onerror = worker.onmessageerror = () => fail(new McpError('WORKER_FAILED'))
      worker.onmessage = ({ data }) => {
        if (data.error) return fail(new McpError(data.error))
        clean()
        resolve(data.vectors)
      }
      try { worker.postMessage(command) } catch { fail(new McpError('WORKER_SEND')) }
    })
  }

  private async load(signal: AbortSignal) {
    const win = this.host.getMainWindow?.()
    if (!win) throw new McpError('WINDOW_UNAVAILABLE')
    const model = {} as ModelData
    for (const part of manifest.files) {
      signal.throwIfAborted()
      model[part.id as keyof ModelData] = await readPart(this.host, modelDirectory(), part)
    }
    const response = await win.fetch(chromeContentUrl('semantic/ort-wasm-simd-threaded.wasm'))
    const wasm = new Uint8Array(await response.arrayBuffer())
    signal.throwIfAborted()
    if (this.closed) throw new McpError('WORKER_CLOSED')
    this.worker = new win.Worker(chromeContentUrl('semantic/worker.mjs'), { type: 'module' })
    await this.send({ kind: 'init', model, wasm })
  }

  embed(texts: string[], mode: 'query' | 'passage', signal: AbortSignal): Promise<Float32Array[]> {
    const task = this.tail.then(async () => {
      signal.throwIfAborted()
      if (!this.worker) await this.load(signal)
      signal.throwIfAborted()
      const vectors = await this.send({ kind: 'embed', texts, mode })
      signal.throwIfAborted()
      if (vectors.length !== texts.length || vectors.some(v => v.length !== manifest.dimensions)) throw new McpError('MODEL_OUTPUT')
      return vectors
    })
    this.tail = task.then(() => {}, () => {})
    return task
  }

  close() {
    this.closed = true
    this.active?.(new McpError('WORKER_CLOSED'))
    this.worker?.terminate()
    this.worker = undefined
  }
}

/** Only the chosen loopback port. Never supply credentials or follow redirects. */
export class LoopbackEngine implements Engine {
  private lifetime = new AbortController()
  constructor(private host: ZoteroLike, private options: EngineOptions) {}

  async embed(texts: string[], _mode: 'query' | 'passage', signal: AbortSignal) {
    const { provider, model, port } = this.options
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !model.trim() || model.length > 200 ||
        !['ollama','openai'].includes(provider) || /(?:^|[:-])cloud(?:$|[:-])/i.test(model)) {
      throw new McpError('LOCAL_MODEL_CONFIG')
    }
    const win = this.host.getMainWindow!()!
    const controller = new AbortController()
    const stop = () => controller.abort()
    const lifetime = this.lifetime.signal
    signal.throwIfAborted()
    lifetime.throwIfAborted()
    signal.addEventListener('abort', stop)
    lifetime.addEventListener('abort', stop)
    const timeout = setTimeout(stop, 60_000)
    try {
      const path = provider === 'ollama' ? '/api/embed' : '/v1/embeddings'
      const response = await win.fetch('http://127.0.0.1:' + port + path, {
        method: 'POST', signal: controller.signal, redirect: 'error', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input: texts }),
      })
      if (!response.ok || !response.body) throw new McpError('LOCAL_MODEL_OFFLINE')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let content = ''
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          content += decoder.decode(value, { stream: true })
          if (content.length > 4_000_000) throw new McpError('MODEL_OUTPUT')
        }
      } finally { await reader.cancel().catch(() => {}) }
      const value = JSON.parse(content + decoder.decode()) as { embeddings?: number[][]; data?: { index: number; embedding: number[] }[] }
      const result = provider === 'ollama' ? value.embeddings : value.data?.sort((a,b) => a.index - b.index).map((x,i) => x.index === i ? x.embedding : [])
      if (!Array.isArray(result) || result.length !== texts.length) throw new McpError('MODEL_OUTPUT')
      return result.map(row => {
        if (!Array.isArray(row) || row.length < 1 || row.length > 4096 || !row.every(Number.isFinite)) throw new McpError('MODEL_OUTPUT')
        const norm = Math.sqrt(row.reduce((sum, x) => sum + x * x, 0))
        if (!norm || !Number.isFinite(norm)) throw new McpError('MODEL_OUTPUT')
        return Float32Array.from(row, value => value / norm)
      })
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', stop)
      lifetime.removeEventListener('abort', stop)
    }
  }

  close() { this.lifetime.abort() }
}
