/** 单次浏览器回调只绑定 IPv4 loopback，由系统选择端口；授权码只在 Zotero 内存中交给 PKCE 交换。 */
import { geckoModules } from './account-credential'
import type { ZoteroLike } from './runtime'
import { getUiLocale, uiText } from './ui-preferences'

export const CALLBACK_PATH = '/jadense/zotero/callback'
type Incoming = { method: string; path: string; queryString: string; getHeader(name: string): string }
type Outgoing = { setStatusLine(httpVersion: string, code: number, reason: string): void; setHeader(name: string, value: string, merge: boolean): void; write(body: string): void }
type Listener = (req: Incoming, res: Outgoing) => void
type LocalServer = {
  identity: { primaryPort: number }
  registerPathHandler(path: string, handler: Listener): void
  start(port: number): void
  stop(callback: () => void): void
}

// 回调页随本次响应送达。样式改动时同步更新 CSP 哈希，回调测试会校验。
const RECEIPT_STYLE = `
  :root {
    color-scheme: light dark;
    font-family: system-ui, "PingFang SC", "Microsoft YaHei", sans-serif;
    --jdx-background: #ffffff;
    --jdx-text: #18181b;
    --jdx-muted: #5b5d63;
    --jdx-green-deep: #0b6a49;
    --jdx-active-bg: #e8f5ef;
    --jdx-active-text: #084f36;
    background: var(--jdx-background);
    color: var(--jdx-text);
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --jdx-background: #1a1b1e;
      --jdx-text: #eceef1;
      --jdx-muted: #9499a3;
      --jdx-green-deep: #5be2b1;
      --jdx-active-bg: #162b24;
      --jdx-active-text: #7bebc1;
    }
  }

  body {
    box-sizing: border-box;
    display: grid;
    min-height: 100vh;
    min-height: 100dvh;
    margin: 0;
    padding: 1.5rem;
    place-items: center;
  }

  main {
    width: min(100%, 30rem);
    text-align: center;
    overflow-wrap: anywhere;
  }

  h1 {
    margin: 0;
    font-size: clamp(1.5rem, 1.125rem + 1vw, 2rem);
    font-weight: 650;
    line-height: 1.35;
    text-wrap: balance;
  }

  p {
    margin: 0.5rem 0 0;
    color: var(--jdx-muted);
    line-height: 1.65;
    text-wrap: balance;
  }

  .receipt-mark {
    display: grid;
    width: 3.5rem;
    height: 3.5rem;
    margin: 0 auto 1.25rem;
    place-items: center;
    border-radius: 50%;
    background: var(--jdx-active-bg);
    color: var(--jdx-green-deep);
  }

  .receipt-mark::before {
    content: "";
    width: 1.125rem;
    height: 0.5625rem;
    border: solid currentColor;
    border-width: 0 0 3px 3px;
    transform: translateY(-2px) rotate(-45deg);
  }

  ::selection {
    background: var(--jdx-active-bg);
    color: var(--jdx-active-text);
  }
`
const RECEIPT_CSP = "default-src 'none'; style-src 'sha256-aVGcsnnoBaoC50PoDujfrWdfAtVDaWpZXO7dC2wl0v0='; frame-ancestors 'none'"

/** Gecko httpd.write 接受字节串，使用字符实体保留本地化文案。 */
function asciiHtmlText(value: string) {
  return value.replace(/[&<>]|[^\x20-\x7e]/gu, char => `&#${char.codePointAt(0)};`)
}

/** 收到授权码后提示返回 Zotero 查看实际连接结果。 */
function renderReceipt() {
  const title = asciiHtmlText(uiText('account-loopback.authorization-received'))
  const guidance = asciiHtmlText(uiText('account-loopback.return-to-zotero-to-see-your-connection'))
  return `<!doctype html>
<html lang="${getUiLocale()}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <style>${RECEIPT_STYLE}</style>
  </head>
  <body>
    <main>
      <span class="receipt-mark" aria-hidden="true"></span>
      <h1>${title}</h1>
      <p>${guidance}</p>
    </main>
  </body>
</html>`
}

export function openAccountCallback(host: ZoteroLike, state: string, signal: AbortSignal) {
  const HttpServer = geckoModules(host)?.importESModule('chrome://remote/content/server/httpd.sys.mjs').HttpServer as (new () => LocalServer) | undefined
  if (!HttpServer) throw new Error(uiText('account-loopback.the-local-authorization-callback-is-unavailable'))
  const server = new HttpServer()
  let accept!: (code: string) => void
  let reject!: (error: unknown) => void
  const result = new Promise<string>((resolve, fail) => { accept = resolve; reject = fail })
  // 打开系统浏览器本身也可能中途失败；关闭监听时清理尚未被等待的 Promise。
  void result.catch(() => undefined)
  let consumed = false, closed = false
  function close() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', close)
    reject(signal.reason ?? new Error(uiText('account-authorization.browser-authorization-cancelled')))
    server.stop(() => {})
  }
  server.registerPathHandler(CALLBACK_PATH, (request, reply) => {
    const send = (status: number, body: string, format: 'plain' | 'html' = 'plain') => {
      reply.setStatusLine('1.1', status, status === 200 ? 'OK' : 'Bad Request')
      reply.setHeader('Content-Type', `text/${format}; charset=utf-8`, false)
      reply.setHeader('Cache-Control', 'no-store', false)
      reply.setHeader('Referrer-Policy', 'no-referrer', false)
      reply.setHeader('X-Content-Type-Options', 'nosniff', false)
      if (format === 'html') reply.setHeader('Content-Security-Policy', RECEIPT_CSP, false)
      reply.write(body)
    }
    let authority = ''
    try { authority = request.getHeader('Host') } catch { /* 拒绝没有 Host 的请求。 */ }
    const params = new URLSearchParams(request.queryString)
    if (closed || consumed || request.method !== 'GET' || request.path !== CALLBACK_PATH ||
      authority !== '127.0.0.1:' + server.identity.primaryPort || params.getAll('state').length !== 1 || params.get('state') !== state) {
      send(400, 'Invalid authorization callback.'); return
    }
    if (params.has('error')) {
      consumed = true
      send(200, 'Authorization cancelled. You can return to Zotero.')
      reject(new Error(uiText('account-loopback.browser-authorization-was-not-completed')))
      return
    }
    const code = params.get('code')
    if (!code || params.getAll('code').length !== 1) { send(400, 'Missing authorization code.'); return }
    consumed = true
    send(200, renderReceipt(), 'html')
    accept(code)
  })
  server.start(-1)
  signal.addEventListener('abort', close, { once: true })
  const redirectUri = 'http://127.0.0.1:' + server.identity.primaryPort + CALLBACK_PATH
  if (signal.aborted) close()
  return { redirectUri, result, close }
}
