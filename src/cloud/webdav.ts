import { CloudError, requireCloud, uuid } from './vault'
import { nativeRequest, type NativeHTTP } from './native-http'

export const MAX_FILE = 4 * 1024 * 1024
export interface Drive {
  mkdir(path: string): Promise<void>
  list(path: string): Promise<string[] | null>
  read(path: string): Promise<Uint8Array | null>
  put(path: string, content: Uint8Array): Promise<void>
  remove(path: string): Promise<void>
}

export function baseAddress(input: string, verifiedParent = false) {
  try {
    requireCloud(/^https:\/\/[^/]/i.test(input.trim()) && !/[\\?#]|%(?:2f|5c|25|00)/i.test(input.trim()))
    const decoded = decodeURIComponent(input.trim())
    requireCloud(!/(?:^|\/)\.{1,2}(?:\/|$)|\\/.test(decoded) && !Array.from(decoded).some(c => c.charCodeAt(0) < 32))
    const url = new URL(input.trim())
    requireCloud(url.protocol === 'https:' && !url.username && !url.password && url.hostname)
    url.pathname = url.pathname.replace(/\/+$/, '') + '/'
    // A verified host preference is always the parent, even if it happens to be named Zotero.
    requireCloud(verifiedParent || !/\/zotero\//i.test(decodeURIComponent(url.pathname)))
    return url.href
  } catch { throw new CloudError('address') }
}

export function base64(data: Uint8Array) {
  let text = ''
  for (let n = 0; n < data.length; n += 8192) text += String.fromCharCode(...data.subarray(n, n + 8192))
  return btoa(text)
}
export function unbase64(text: string) {
  return Uint8Array.from(atob(text), letter => letter.charCodeAt(0))
}

async function failure(r: Response, method: string, capsule: boolean) {
  if (r.status === 401) return new CloudError('auth')
  if (r.status === 415) return new CloudError('filetype')
  if (r.status === 403 && capsule) {
    // Translate only known reasons. Never pass raw error bodies to logs or UI.
    const hint = r.body ? new TextDecoder().decode((await bytes(r)).subarray(0, 2048)) : ''
    if (/client type mismatch/i.test(hint)) return new CloudError('client')
    if (/file (?:type|extension) (?:is )?(?:not allowed|not supported|forbidden)|unsupported file (?:type|extension)/i.test(hint))
      return new CloudError('filetype')
    if (method === 'PUT') return new CloudError('upload')
    if (method === 'PROPFIND') return new CloudError('listing')
    if (method === 'DELETE') return new CloudError('delete')
  }
  if (r.status === 403) return new CloudError('denied')
  if (r.status === 413 || r.status === 507) return new CloudError('quota')
  if (r.status === 412) return new CloudError('changed')
  if (r.status === 429 || r.status === 503 || r.status === 423) {
    const wait = r.headers.get('Retry-After') || ''
    const ms = /^\d+$/.test(wait) ? Number(wait) * 1000 : Date.parse(wait) - Date.now()
    return new CloudError('busy', Number.isFinite(ms) ? Math.min(86400000, Math.max(0, ms)) : 0)
  }
  return new CloudError(r.status >= 500 ? 'offline' : 'unsupported')
}

async function bytes(response: Response) {
  requireCloud(Number(response.headers.get('Content-Length')) <= MAX_FILE, 'limit')
  const reader = response.body?.getReader()
  requireCloud(reader)
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      requireCloud(total <= MAX_FILE, 'limit')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

// Only return direct children. No href supplied by the server is ever fetched.
export function entries(parser: DOMParser, url: URL, xml: string) {
  requireCloud(!/<!DOCTYPE|<!ENTITY/i.test(xml))
  const doc = parser.parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  requireCloud(root?.namespaceURI === 'DAV:' && root.localName === 'multistatus')
  const directory = decodeURIComponent(url.pathname).normalize().replace(/\/$/, '')
  let seen = false
  const names = new Set<string>()
  for (const row of Array.from(root.getElementsByTagNameNS('DAV:', 'response'))) {
    const href = row.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent
    requireCloud(href && !/%(?:2f|5c|25|00)|\\/i.test(href) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(decodeURIComponent(href)))
    const target = new URL(href, url)
    requireCloud(target.origin === url.origin && !target.username && !target.password && !target.search && !target.hash)
    const path = decodeURIComponent(target.pathname).normalize().replace(/\/$/, '')
    const statuses = Array.from(row.getElementsByTagNameNS('DAV:', 'status'))
    requireCloud(statuses.some(x => /^HTTP\/\S+\s+2\d\d\b/.test(x.textContent?.trim() || '')), 'denied')
    if (path === directory) { seen = true; continue }
    const name = path.slice(directory.length + 1)
    requireCloud(path.startsWith(directory + '/') && name && !name.includes('/') && !names.has(name))
    names.add(name)
  }
  requireCloud(seen)
  return [...names]
}

export class WebDAV implements Drive {
  private root: string
  private authorization: string
  constructor(
    base: string, username: string, password: string,
    private win: Pick<typeof globalThis, 'fetch' | 'DOMParser'>,
    private signal: AbortSignal, private guard: () => void,
    verifiedParent = false,
    private http?: NativeHTTP,
  ) {
    this.root = baseAddress(base, verifiedParent) + 'jadense/'
    requireCloud(username && !/[:\r\n]/.test(username) && password, 'auth')
    this.authorization = 'Basic ' + base64(new TextEncoder().encode(username + ':' + password))
  }

  private async request(method: string, path: string, content?: Uint8Array) {
    requireCloud(/^(?:[a-z0-9_-]+\/)*(?:[a-z0-9_-]+\.(?:bin|zip))?$/.test(path), 'address')
    const url = new URL(path, this.root)
    const listing = method === 'PROPFIND'
    const abort = new AbortController()
    const stop = () => abort.abort()
    this.signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, 30000)
    try {
      this.signal.throwIfAborted()
      this.guard()
      const headers: Record<string, string> = { Authorization: this.authorization }
      if (method === 'PUT') headers['If-None-Match'] = '*'
      if (listing) {
        headers.Depth = '1'
        headers['Content-Type'] = 'application/xml; charset=utf-8'
      } else if (content) headers['Content-Type'] = path.endsWith('.zip') ? 'application/zip' : 'application/octet-stream'
      const body = listing ? '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>'
        : content?.slice().buffer
      const r = this.http
        ? await nativeRequest(this.http, method, url.href, headers, body, abort.signal, MAX_FILE)
        : await this.win.fetch(url.href, {
          method, headers, body, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: abort.signal,
        })
      this.guard()
      if (r.status === 404 && (listing || method === 'GET' || method === 'DELETE')) return null
      if (method === 'MKCOL' && r.status === 405) return null
      const expected = listing ? [207] : method === 'GET' ? [200] : [200, 201, 204]
      if (!expected.includes(r.status)) throw await failure(r, method, !!this.http)
      if (listing || method === 'GET') return await bytes(r)
      return new Uint8Array()
    } catch (e) {
      if (e instanceof CloudError) throw e
      throw new CloudError('offline')
    } finally {
      clearTimeout(timer)
      this.signal.removeEventListener('abort', stop)
    }
  }

  async list(path: string) {
    const data = await this.request('PROPFIND', path)
    if (data === null) return null
    try { return entries(new this.win.DOMParser(), new URL(path, this.root), new TextDecoder().decode(data)) }
    catch (error) { throw error instanceof CloudError ? error : new CloudError('invalid') }
  }
  async mkdir(path: string) {
    if (await this.request('MKCOL', path) === null) requireCloud(await this.list(path), 'denied')
  }
  read(path: string) { return this.request('GET', path) }
  async put(path: string, data: Uint8Array) {
    requireCloud(data.byteLength <= MAX_FILE, 'limit')
    await this.request('PUT', path, data)
  }
  async remove(path: string) { await this.request('DELETE', path) }
}

export async function writeOnce(drive: Drive, path: string, data: Uint8Array) {
  let saved = await drive.read(path)
  if (saved === null) {
    try { await drive.put(path, data) }
    catch (error) {
      if (!(error instanceof CloudError && error.code === 'changed')) throw error
    }
    saved = await drive.read(path)
  }
  requireCloud(saved && saved.length === data.length && data.every((v, i) => v === saved![i]), 'changed')
}

export async function probe(drive: Drive) {
  await drive.mkdir('')
  await drive.mkdir('v2/')
  const file = uuid() + '.bin'
  const path = 'v2/' + file
  const token = crypto.getRandomValues(new Uint8Array(32))
  await writeOnce(drive, path, token)
  try { requireCloud((await drive.list('v2/'))?.includes(file), 'listing') }
  finally { await drive.remove(path) }
  requireCloud(await drive.read(path) === null, 'delete')
}
