import { zipSync } from 'fflate'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { CapsuleDrive, isDataCapsule } from './capsule'
import type { NativeHTTP } from './native-http'
import { MAX_FILE, WebDAV } from './webdav'

const base = 'https://data.cstcloud.cn/dav/'
const DOMParser = new JSDOM().window.DOMParser
const reply = (status: number, body = '') => ({
  status, response: new TextEncoder().encode(body).buffer, getResponseHeader: () => null,
})
function client(request: NativeHTTP['request'], controller = new AbortController()) {
  return new WebDAV(base, 'demo', 'synthetic', { fetch: vi.fn(), DOMParser },
    controller.signal, () => {}, false, { request })
}

describe('Data Capsule WebDAV', () => {
  it('selects the exact HTTPS DAV endpoint, including subdirectories', () => {
    expect(isDataCapsule('https://DATA.cstcloud.cn/dav')).toBe(true)
    expect(isDataCapsule(base + 'folder/')).toBe(true)
    for (const url of ['http://data.cstcloud.cn/dav/', 'https://data.cstcloud.cn.example.org/dav',
      'https://data.cstcloud.cn/davish', 'https://data.cstcloud.cn:8443/dav/', 'https://example.org/dav/']) {
      expect(isDataCapsule(url)).toBe(false)
    }
  })

  it('uses native binary requests without redirect following, credentials in the URL or automatic retries', async () => {
    const request = vi.fn<NativeHTTP['request']>(async () => reply(201))
    const drive = new CapsuleDrive(client(request))
    await drive.put('v2/space.bin', new Uint8Array([128, 255, 0]))
    expect(request).toHaveBeenCalledWith('PUT', base + 'jadense/v3/space.zip', expect.objectContaining({
      anon: true, followRedirects: false, errorDelayMax: 0, logBodyLength: 0, responseType: 'arraybuffer',
      headers: expect.objectContaining({ 'Content-Type': 'application/zip', 'If-None-Match': '*' }),
    }))
    const body = request.mock.calls[0][2].body as ArrayBuffer
    request.mockResolvedValue({ ...reply(200), response: body })
    await expect(drive.read('v2/space.bin')).resolves.toEqual(new Uint8Array([128, 255, 0]))
    request.mockResolvedValue(reply(302))
    await expect(drive.read('v2/space.bin')).rejects.toMatchObject({ code: 'unsupported' })
    expect(request).toHaveBeenCalledTimes(3)
  })

  it.each([
    [401, 'authentication failed', 'auth'], [403, 'Client type mismatch', 'client'],
    [403, 'File type not allowed', 'filetype'], [403, 'Access Denied', 'upload'],
    [415, '', 'filetype'], [507, '', 'quota'],
  ] as const)('distinguishes upload failures without exposing server data (%s, %s)', async (status, reason, code) => {
    const drive = new CapsuleDrive(client(async () => reply(status, reason + ': private server data')))
    await expect(drive.put('v2/test.bin', new Uint8Array([42]))).rejects.toMatchObject({ code, message: code })
  })

  it('keeps listing and deletion failures distinct from upload denial', async () => {
    const drive = client(async () => reply(403))
    await expect(drive.list('v3/')).rejects.toMatchObject({ code: 'listing' })
    await expect(drive.remove('v3/test.zip')).rejects.toMatchObject({ code: 'delete' })
    await expect(drive.mkdir('v3/')).rejects.toMatchObject({ code: 'denied' })
  })

  it('cancels native requests on shutdown and on oversized downloads', async () => {
    for (const tooLarge of [true, false]) {
      const controller = new AbortController()
      const cancel = vi.fn()
      const drive = client((_method, _url, options) => new Promise((_resolve, reject) => {
        options.cancellerReceiver(() => { cancel(); reject(new Error('aborted')) })
        if (!tooLarge) { controller.abort(); return }
        const xhr = new EventTarget()
        options.requestObserver(xhr as XMLHttpRequest)
        xhr.dispatchEvent(Object.assign(new Event('progress'), { loaded: MAX_FILE + 1 }))
      }), controller)
      await expect(drive.read('v3/test.zip')).rejects.toMatchObject({ code: tooLarge ? 'limit' : 'offline' })
      expect(cancel).toHaveBeenCalledOnce()
    }
  })

  it('rejects malformed archives, foreign entries, multiple entries and oversized expanded data', async () => {
    const record = new Uint8Array([5, 7])
    for (const bytes of [record, zipSync({ '../outside': record }), zipSync({ record, another: record })]) {
      const drive = new CapsuleDrive(client(async () => ({ ...reply(200), response: bytes.slice().buffer })))
      await expect(drive.read('v2/test.bin')).rejects.toMatchObject({ code: 'invalid' })
    }
    const large = zipSync({ record: new Uint8Array(MAX_FILE + 1) })
    const drive = new CapsuleDrive(client(async () => ({ ...reply(200), response: large.slice().buffer })))
    await expect(drive.read('v2/test.bin')).rejects.toMatchObject({ code: 'limit' })
  })
})
