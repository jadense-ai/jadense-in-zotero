/** 网页响应夹具覆盖协议、无损切片和跨入口队列，不发送真实文献。 */
import { describe, expect, it, vi } from 'vitest'
import { splitMachineTranslationText, translateMachineText } from './machine-translation'

const languages = { sourceLanguage: 'en', targetLanguage: 'zh-CN' }
const google = (text = '译文') => new Response(`<div class="result-container">${text}</div>`)
const bing = '<script>var x={"ig":"test-ig"};var params_AbusePreventionHelper = [123,"test-session",3600];</script><div data-iid="translator.1"></div>'

describe('traditional translation adapters', () => {
  const fastHost = { Prefs: { get: () => JSON.stringify({ 'https://api.mymemory.translated.net': { rpm: 60000 }, 'https://translate.google.com': { rpm: 60000 }, 'https://www.bing.com': { rpm: 60000 }, 'https://api-edge.cognitive.microsofttranslator.com': { rpm: 60000 } }) } }

  it('routes direct adapters, Bing token flow, and Google HTML entity decoding without credentials', async () => {
    for (const [service, endpoint, reply] of [
      ['edge', 'https://edge.microsoft.com/translate/translatetext', [{ translations: [{ text: '甲乙' }], ignored: 1 }]],
      ['google-gtx', 'https://translate.googleapis.com/translate_a/single', [[['甲', 'A'], ['乙', 'B']], null, 'en']],
      ['libretranslate', 'http://127.0.0.1:5000/translate', { translatedText: '甲乙', extra: true }],
    ] as const) {
      const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json(reply))
      expect(await translateMachineText({ host: {}, service, text: 'A B', sourceLanguage: 'auto', targetLanguage: 'zh-TW', fetchImpl })).toBe('甲乙')
      const [address, init] = fetchImpl.mock.calls[0], url = new URL(String(address))
      expect(url.origin + url.pathname).toBe(endpoint)
      expect(init?.credentials).toBe('omit')
    }
    const bingFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => init?.method === 'POST'
      ? new Response(JSON.stringify([{ translations: [{ text: '繁體譯文', extra: true }], extra: 1 }])) : new Response(bing))
    expect(await translateMachineText({ host: fastHost, service: 'bing', text: 'hello', sourceLanguage: 'auto', targetLanguage: 'zh-TW', fetchImpl: bingFetch })).toBe('繁體譯文')
    expect(Object.fromEntries(new URLSearchParams(String(bingFetch.mock.calls[1][1]?.body)))).toEqual({ fromLang: 'auto-detect', to: 'zh-Hant', text: 'hello', key: '123', token: 'test-session' })
    expect(bingFetch.mock.calls.every(([, init]) => init?.credentials === 'omit')).toBe(true)

    const googleFetch = vi.fn(async () => google('A &amp; B &#x1F600; &lt;script&gt; \\*'))
    expect(await translateMachineText({ host: fastHost, service: 'google', text: 'hello', ...languages, fetchImpl: googleFetch })).toBe('A & B 😀 <script> \\*')
  })

  it('splits chunks losslessly without breaking surrogate pairs or boundary whitespace across limits and MyMemory 500B cap', async () => {
    for (const limit of [1000, 5000]) {
      const text = ('Alpha 😀 sentence. 中文段落！\n' + '😀'.repeat(2600)).repeat(2)
      const parts = splitMachineTranslationText(text, limit)
      expect(parts.join('')).toBe(text)
      expect(parts.every(part => part.length <= limit && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(part))).toBe(true)
    }
    const requests: string[] = [], text = ('中文 😀. ').repeat(75)
    const myMemoryFetch = vi.fn(async (address: RequestInfo | URL) => {
      const q = new URL(String(address)).searchParams.get('q')!
      requests.push(q)
      return Response.json({ responseStatus: '200', responseData: { translatedText: q.trim() } })
    })
    expect(await translateMachineText({ host: fastHost, service: 'mymemory', text, sourceLanguage: 'auto', targetLanguage: 'en', fetchImpl: myMemoryFetch })).toBe(text)
    expect(requests.length).toBeGreaterThan(1); expect(requests.join('')).toBe(text)
    expect(requests.every(q => new TextEncoder().encode(q).length <= 500)).toBe(true)

    const source = 'A sentence. '.repeat(900), received: string[] = []
    const googleFetch = vi.fn(async (url: RequestInfo | URL) => {
      const q = new URL(String(url)).searchParams.get('q')!; received.push(q); return google(q.trim())
    })
    expect(await translateMachineText({ host: fastHost, service: 'google', text: source, ...languages, fetchImpl: googleFetch })).toBe(source)
    expect(received.join('')).toBe(source)
  })

  it('rejects service errors, partial replies, rate limits and captcha markup locally without retries', async () => {
    for (const [service, reply] of [
      ['mymemory', { responseStatus: 429, quotaFinished: true, responseData: { translatedText: 'quota warning' } }],
      ['mymemory', { responseStatus: 403, responseData: { translatedText: 'invalid language' } }],
      ['google-gtx', [[['first sentence'], [null, 'second missing']]]],
    ] as const) {
      const fetchImpl = vi.fn(async () => Response.json(reply)), onText = vi.fn()
      await expect(translateMachineText({ host: {}, service, text: 'test', ...languages, fetchImpl, onText })).rejects.toThrow()
      expect(fetchImpl).toHaveBeenCalledOnce(); expect(onText).not.toHaveBeenCalled()
    }
    for (const makeResponse of [() => new Response('limited', { status: 429 }), () => google(''), () => new Response('<html>captcha</html>')]) {
      const fetchImpl = vi.fn(async () => makeResponse())
      await expect(translateMachineText({ host: {}, service: 'google', text: 'hello', ...languages, fetchImpl })).rejects.toThrow()
      expect(fetchImpl).toHaveBeenCalledOnce()
    }
  })

  it('shares a serial queue and releases it after an error', async () => {
    vi.useFakeTimers()
    try {
      const host = {}, calls: string[] = []
      let release!: (response: Response) => void
      const fetchImpl = vi.fn((url: RequestInfo | URL) => {
        calls.push(new URL(String(url)).searchParams.get('q')!)
        return calls.length === 1 ? new Promise<Response>(resolve => { release = resolve }) : Promise.resolve(google())
      })
      const first = translateMachineText({ host, service: 'google', text: 'first', ...languages, fetchImpl })
      const failure = expect(first).rejects.toThrow()
      const second = translateMachineText({ host, service: 'google', text: 'second', ...languages, fetchImpl })
      await vi.advanceTimersByTimeAsync(1)
      expect(calls).toEqual(['first'])
      release(new Response('', { status: 429, headers: { 'Retry-After': '1' } })); await failure
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await second).toBe('译文'); expect(calls).toEqual(['first', 'second'])
    } finally { vi.useRealTimers() }
  })

  it('cancels queued requests and drops a late active response', async () => {
    const host = {}, controller = new AbortController(), queued = new AbortController(), onText = vi.fn()
    let release!: (response: Response) => void
    const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { release = resolve }))
    const active = translateMachineText({ host, service: 'google', text: 'active', ...languages, fetchImpl, signal: controller.signal, onText })
    const waiting = translateMachineText({ host, service: 'google', text: 'queued', ...languages, fetchImpl, signal: queued.signal })
    const rejectedActive = expect(active).rejects.toMatchObject({ name: 'AbortError' })
    const rejectedWaiting = expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce())
    queued.abort(); controller.abort(); release(google('late'))
    await Promise.all([rejectedActive, rejectedWaiting])
    expect(onText).not.toHaveBeenCalled(); expect(fetchImpl).toHaveBeenCalledOnce()
  })
})
