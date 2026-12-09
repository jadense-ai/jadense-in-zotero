/**
 * 订阅 OAuth 本地回环回调服务：
 * 优先在指定端口（OpenAI Codex 为 localhost:1455/auth/callback）启动临时本地监听自动承接浏览器回调；
 * 若端口被占用（例如本机同时运行 Codex CLI 或 sub2api）或宿主不支持本地监听，自动退化为手动粘贴回调链接模式。
 */
import { parseOAuthCallbackInput } from "@/chat/openai-subscription"
import { geckoModules } from "./account-credential"
import type { ZoteroLike } from "./runtime"
import { getUiLocale, uiText } from "./ui-preferences"

type Incoming = { method: string; path: string; queryString: string; getHeader(name: string): string }
type Outgoing = {
  setStatusLine(httpVersion: string, code: number, reason: string): void
  setHeader(name: string, value: string, merge: boolean): void
  write(body: string): void
}
type Listener = (req: Incoming, res: Outgoing) => void
type LocalServer = {
  identity: { primaryPort: number }
  registerPathHandler(path: string, handler: Listener): void
  start(port: number): void
  stop(callback: () => void): void
}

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

function asciiHtmlText(value: string) {
  return value.replace(/[&<>]|[^\x20-\x7e]/gu, (char) => `&#${char.codePointAt(0)};`)
}

function renderReceipt() {
  const title = asciiHtmlText(uiText("已收到订阅授权", "Subscription authorized"))
  const guidance = asciiHtmlText(uiText("请返回 Zotero，插件正在自动读取可用模型列表。", "Return to Zotero while available models are synced automatically."))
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

function isAllowedLoopbackHost(authority: string, port: number): boolean {
  const normalized = authority.trim().toLowerCase()
  return normalized === `localhost:${port}` || normalized === `127.0.0.1:${port}`
}

export type SubscriptionCallbackSession = {
  redirectUri: string
  listenerActive: boolean
  result: Promise<string>
  submitManualCallback(rawUrl: string): void
  close(): void
}

export function openSubscriptionCallback(
  host: ZoteroLike,
  options: { port: number; path: string; state: string; signal: AbortSignal },
): SubscriptionCallbackSession {
  const { port, path, state, signal } = options
  const redirectUri = `http://localhost:${port}${path}`
  let accept!: (code: string) => void
  let reject!: (error: unknown) => void
  const result = new Promise<string>((resolve, fail) => {
    accept = resolve
    reject = fail
  })
  void result.catch(() => undefined)

  let consumed = false
  let closed = false
  let server: LocalServer | null = null
  let listenerActive = false

  function close() {
    if (closed) return
    closed = true
    signal.removeEventListener("abort", close)
    reject(signal.reason ?? new Error(uiText("订阅授权已取消。", "Subscription sign-in cancelled.")))
    if (server) {
      const active = server
      server = null
      try { active.stop(() => {}) } catch { /* 停止监听失败不阻塞收尾。 */ }
    }
  }

  const HttpServer = geckoModules(host)?.importESModule("chrome://remote/content/server/httpd.sys.mjs").HttpServer as (new () => LocalServer) | undefined
  if (HttpServer) {
    try {
      const candidate = new HttpServer()
      candidate.registerPathHandler(path, (request, reply) => {
        const send = (status: number, body: string, format: "plain" | "html" = "plain") => {
          reply.setStatusLine("1.1", status, status === 200 ? "OK" : "Bad Request")
          reply.setHeader("Content-Type", `text/${format}; charset=utf-8`, false)
          reply.setHeader("Cache-Control", "no-store", false)
          reply.setHeader("Referrer-Policy", "no-referrer", false)
          reply.setHeader("X-Content-Type-Options", "nosniff", false)
          if (format === "html") reply.setHeader("Content-Security-Policy", RECEIPT_CSP, false)
          reply.write(body)
        }
        let authority = ""
        try { authority = request.getHeader("Host") } catch { /* 拒绝缺少 Host 的请求。 */ }
        const params = new URLSearchParams(request.queryString)
        if (
          closed
          || consumed
          || request.method !== "GET"
          || request.path !== path
          || !isAllowedLoopbackHost(authority, port)
          || params.getAll("state").length !== 1
          || params.get("state") !== state
        ) {
          send(400, "Invalid authorization callback.")
          return
        }
        if (params.has("error")) {
          consumed = true
          const detail = params.get("error_description")?.trim()
          send(200, "Authorization cancelled. You can return to Zotero.")
          reject(new Error(detail || uiText("订阅授权未完成。", "Subscription authorization was not completed.")))
          return
        }
        const code = params.get("code")?.trim()
        if (!code || params.getAll("code").length !== 1) {
          send(400, "Missing authorization code.")
          return
        }
        consumed = true
        send(200, renderReceipt(), "html")
        accept(code)
      })
      candidate.start(port)
      server = candidate
      listenerActive = true
    } catch {
      // 端口已被占用（如本机运行 Codex CLI / sub2api）时自动退化为手动粘贴回调链接。
      server = null
      listenerActive = false
    }
  }

  signal.addEventListener("abort", close, { once: true })
  if (signal.aborted) close()

  return {
    redirectUri,
    listenerActive,
    result,
    submitManualCallback(rawUrl: string) {
      if (closed || consumed) {
        throw new Error(uiText("当前没有等待中的订阅授权会话。", "There is no active subscription sign-in session."))
      }
      const code = parseOAuthCallbackInput(rawUrl, state)
      consumed = true
      accept(code)
    },
    close,
  }
}
