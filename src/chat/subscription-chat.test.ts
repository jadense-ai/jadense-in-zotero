import { describe, expect, it, vi } from "vitest"
import { OPENAI_CODEX_DEFAULT_INSTRUCTIONS, OPENAI_CODEX_RESPONSES_URL } from "./openai-subscription"
import { ReliableSubscriptionChatClient } from "./reliable-subscription-chat"
import { buildOpenAiCodexRequest, SubscriptionChatClient } from "./subscription-chat"
import { TemporaryRequestStore } from "./temporary-request-store"

function memoryStore() {
  const files = new Map<string, string>()
  return new TemporaryRequestStore(
    {
      makeDirectory: async () => {},
      writeUTF8: async (path, text) => { files.set(path, text) },
      readUTF8: async (path) => files.get(path)!,
      getChildren: async (path) => [
        ...new Set(
          [...files.keys()]
            .filter((file) => file.startsWith(`${path}/`))
            .map((file) => `${path}/${file.slice(path.length + 1).split("/")[0]}`),
        ),
      ],
    },
    {
      profileDir: "/fixture",
      join: (...parts) => parts.join("/"),
      filename: (path) => path.split("/").at(-1)!,
    },
  )
}

function sseResponse(events: unknown[], status = 200) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")
  return new Response(body, {
    status,
    headers: { "content-type": "text/event-stream" },
  })
}

describe("SubscriptionChatClient & ReliableSubscriptionChatClient", () => {
  it("builds a Codex-compliant Responses payload without rejected max_output_tokens", () => {
    const outbound = buildOpenAiCodexRequest(
      { provider: "openai", model: "gpt-5.4", thinkingEffort: "high" },
      { accessToken: "synthetic-token", accountId: "acct_demo" },
      [
        { role: "user", content: "First question" },
        { role: "assistant", content: "First answer" },
        { role: "user", content: "Analyze this figure" },
      ],
      [{ id: "img-1", mimeType: "image/png", dataUrl: "data:image/png;base64,AAAA", byteLength: 4 }],
    )
    expect(outbound.headers.authorization).toBe("Bearer synthetic-token")
    expect(outbound.headers["chatgpt-account-id"]).toBe("acct_demo")
    expect(outbound.headers["openai-beta"]).toBe("responses=experimental")
    expect(outbound.body.instructions).toBe(OPENAI_CODEX_DEFAULT_INSTRUCTIONS)
    expect(outbound.body.stream).toBe(true)
    expect(outbound.body.store).toBe(false)
    expect(outbound.body.reasoning).toEqual({ effort: "high" })
    expect(outbound.body).not.toHaveProperty("max_output_tokens")
    expect(outbound.body).not.toHaveProperty("temperature")
    expect(outbound.body.input).toEqual([
      { type: "message", role: "user", content: [{ type: "input_text", text: "First question" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "First answer" }] },
      {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "Analyze this figure" },
          { type: "input_image", image_url: "data:image/png;base64,AAAA" },
        ],
      },
    ])
  })

  it("refreshes the subscription token once on 401 and streams Responses SSE output", async () => {
    const resolveAuth = vi.fn(async (options?: { forceRefresh?: boolean }) => ({
      accessToken: options?.forceRefresh ? "fresh-token" : "stale-token",
      accountId: "acct_1",
    }))
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(OPENAI_CODEX_RESPONSES_URL)
      const authHeader = new Headers(init?.headers).get("authorization")
      if (authHeader === "Bearer stale-token") {
        return Response.json({ error: { message: "Token expired" } }, { status: 401 })
      }
      return sseResponse([
        { type: "response.output_text.delta", delta: "Hello " },
        { type: "response.output_text.delta", delta: "Zotero" },
        { type: "response.completed", response: { output: [] } },
      ])
    }) as unknown as typeof fetch

    const deltas: string[] = []
    const client = new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-5.4" },
      resolveAuth,
      fetchImpl,
    })
    const result = await client.send({
      clientRequestId: "req-1",
      conversationId: "conv-1",
      messages: [{ id: "m-1", role: "user", text: "Hi" }],
      onTextDelta: (_delta, acc) => deltas.push(acc),
    })

    expect(result).toBe("Hello Zotero")
    expect(deltas).toEqual(["Hello ", "Hello Zotero"])
    expect(resolveAuth).toHaveBeenCalledTimes(2)
    expect(resolveAuth).toHaveBeenNthCalledWith(2, expect.objectContaining({ forceRefresh: true }))
  })

  it("falls back when text.format is rejected and redacts tokens from errors", async () => {
    let calls = 0
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      if (calls === 1) {
        expect(body.text).toBeDefined()
        return Response.json({ error: { param: "text.format", message: "Unsupported parameter: text.format" } }, { status: 400 })
      }
      if (calls === 2) {
        return Response.json({ error: { param: "text.format", message: "Unsupported parameter: json_object" } }, { status: 400 })
      }
      expect(body.text).toBeUndefined()
      return sseResponse([
        { type: "response.output_text.delta", delta: '{"ok":true}' },
        { type: "response.done", response: { output: [] } },
      ])
    }) as unknown as typeof fetch

    const client = new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-5.4" },
      resolveAuth: async () => ({ accessToken: "secret-access-token" }),
      fetchImpl,
    })
    const text = await client.send({
      clientRequestId: "req-2",
      conversationId: "conv-2",
      messages: [{ id: "m-1", role: "user", text: "Return JSON" }],
      responseFormat: {
        type: "json_schema",
        name: "test_schema",
        fallback: "text",
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
      },
    })
    expect(text).toBe('{"ok":true}')
    expect(calls).toBe(3)

    const failing = new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-5.4" },
      resolveAuth: async () => ({ accessToken: "top-secret-bearer" }),
      fetchImpl: (async () => Response.json({ error: { message: "Bad token top-secret-bearer" } }, { status: 403 })) as unknown as typeof fetch,
    })
    await expect(
      failing.send({ clientRequestId: "req-3", conversationId: "conv-3", messages: [{ id: "m-1", role: "user", text: "Hi" }] }),
    ).rejects.toThrow("Bad token [REDACTED]")
  })

  it("reuses completed local execution receipts even after OAuth access token rotates", async () => {
    const store = memoryStore()
    let token = "access-v1"
    const fetchImpl = vi.fn(async () => sseResponse([
      { type: "response.output_text.delta", delta: "Translated passage" },
      { type: "response.completed", response: { output: [] } },
    ])) as unknown as typeof fetch

    const client = new ReliableSubscriptionChatClient(
      {
        config: { provider: "openai", model: "gpt-5.4" },
        accountScope: "acct_1",
        resolveAuth: async () => ({ accessToken: token, accountId: "acct_1" }),
        fetchImpl,
      },
      store,
    )
    const request = {
      clientRequestId: "req-op-1",
      conversationId: "conv-op",
      operationId: "op-1",
      reuseCompletedOperation: true,
      messages: [{ id: "m-1", role: "user" as const, text: "Translate" }],
    }
    expect(await client.send(request)).toBe("Translated passage")
    token = "access-v2"
    expect(await client.send({ ...request, clientRequestId: "req-op-2" })).toBe("Translated passage")
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
