import { CloudError, requireCloud } from './vault'

type Reply = {
  status: number
  response?: ArrayBuffer | null
  getResponseHeader(name: string): string | null
}
export type NativeHTTP = {
  request(method: string, url: string, options: {
    headers: Record<string, string>
    body?: ArrayBuffer | string
    anon: true
    noCache: true
    followRedirects: false
    successCodes: false
    responseType: 'arraybuffer'
    timeout: number
    errorDelayMax: number
    logBodyLength: number
    requestObserver(xhr: XMLHttpRequest): void
    cancellerReceiver(cancel: () => void): void
  }): Promise<Reply>
}

// Use Zotero's own network stack and user agent. Keep the WebDAV credentials
// explicit, do not share the browser cookie jar, and let CloudRuntime retry.
export async function nativeRequest(http: NativeHTTP, method: string, url: string,
  headers: Record<string, string>, body: ArrayBuffer | string | undefined, signal: AbortSignal, limit: number) {
  let cancel: (() => void) | undefined
  let oversized = false
  const stop = () => cancel?.()
  function checkSize(size: number) {
    if (size > limit) {
      oversized = true
      stop()
    }
  }
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  try {
    const result = await http.request(method, url, {
      headers, body, anon: true, noCache: true, followRedirects: false, successCodes: false,
      responseType: 'arraybuffer', logBodyLength: 0, timeout: 30000, errorDelayMax: 0,
      requestObserver(xhr) {
        xhr.addEventListener('readystatechange', () => {
          if (xhr.readyState === 2) checkSize(Number(xhr.getResponseHeader('Content-Length')))
        })
        xhr.addEventListener('progress', event => checkSize(event.loaded))
      },
      cancellerReceiver(fn) {
        cancel = fn
        if (signal.aborted || oversized) stop()
      },
    })
    signal.throwIfAborted()
    requireCloud(result.status, 'offline')
    requireCloud(!oversized && (result.response?.byteLength ?? 0) <= limit, 'limit')
    const retryAfter = result.getResponseHeader('Retry-After')
    return new Response(result.response?.byteLength ? result.response : null, {
      status: result.status, headers: retryAfter ? { 'Retry-After': retryAfter } : {},
    })
  } catch (error) {
    if (oversized) throw new CloudError('limit')
    throw error
  } finally { signal.removeEventListener('abort', stop) }
}
