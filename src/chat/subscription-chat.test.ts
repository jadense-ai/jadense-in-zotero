import { describe, expect, it, vi } from "vitest"
import { Diagnostics, diagnostics, stopDiagnostics } from "@/zotero/diagnostics"
import { OPENAI_CODEX_DEFAULT_INSTRUCTIONS, OPENAI_CODEX_RESPONSES_URL } from "./openai-subscription"
import { buildOpenAiCodexRequest, SubscriptionChatClient } from "./subscription-chat"

function sseResponse(events: unknown[], status = 200) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")
  return new Response(body, {
    status,
    headers: { "content-type": "text/event-stream" },
  })
}

describe("SubscriptionChatClient", () => {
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

  it("falls back once when the provider rejects the JSON schema itself", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json({
        error: {
          code: "invalid_json_schema",
          message: "Invalid schema for response_format 'test_schema': 'additionalProperties' is required.",
        },
      }, { status: 400 }))
      .mockResolvedValueOnce(sseResponse([
        { type: "response.output_text.delta", delta: '{"ok":true}' },
        { type: "response.done", response: { output: [] } },
      ]))
    const text = await new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-5.4", thinkingEffort: "high" },
      resolveAuth: async () => ({ accessToken: "synthetic-token" }),
      fetchImpl,
    }).send({
      clientRequestId: "req-schema-fallback",
      conversationId: "conv-schema-fallback",
      messages: [{ id: "m-1", role: "user", text: "Return JSON" }],
      responseFormat: {
        type: "json_schema",
        name: "test_schema",
        fallback: "text",
        schema: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } }, required: ["ok"] },
      },
    })
    expect(text).toBe('{"ok":true}')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    const first = JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body))
    const second = JSON.parse(String((fetchImpl.mock.calls[1] as [string, RequestInit])[1].body))
    expect(first.text.format).toMatchObject({ type: "json_schema", strict: true })
    expect(second.text.format).toEqual({ type: "json_object" })
    expect(second.reasoning).toEqual({ effort: "high" })
  })

  it("does not downgrade the response format when explicit reasoning effort is rejected", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({
      error: { param: "reasoning.effort", message: "Unsupported reasoning.effort" },
    }, { status: 400 }))
    await expect(new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-5.4", thinkingEffort: "high" },
      resolveAuth: async () => ({ accessToken: "synthetic-token" }),
      fetchImpl,
    }).send({
      clientRequestId: "req-effort-rejected",
      conversationId: "conv-effort-rejected",
      messages: [{ id: "m-1", role: "user", text: "Return JSON" }],
      responseFormat: {
        type: "json_schema",
        name: "test_schema",
        fallback: "text",
        schema: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } }, required: ["ok"] },
      },
    })).rejects.toMatchObject({ status: 400, executionState: "failed" })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it.each([
    { thinkingEffort: "high", param: "reasoning.effort", expectedEffort: "high", expectedParam: "reasoning.effort" },
    { thinkingEffort: undefined, param: "input[0].content[1].text", expectedEffort: "auto", expectedParam: "input.content.text" },
    { thinkingEffort: "PRIVATE-EFFORT", param: "PRIVATE-UNKNOWN-FIELD", expectedEffort: undefined, expectedParam: undefined },
  ])("records bounded subscription failure metadata for $param", async ({ thinkingEffort, param, expectedEffort, expectedParam }) => {
    const host = { __jadenseDiagnostics: new Diagnostics({}) }
    const store = diagnostics(host)!
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({
      error: { code: "invalid_value", param, message: "PRIVATE-PROVIDER-MESSAGE PRIVATE-PDF-PASSAGE PRIVATE-ACCESS-TOKEN" },
    }, { status: 400 }))
    const client = new SubscriptionChatClient({
      config: { provider: "openai", model: "gpt-6.2-sol", thinkingEffort },
      resolveAuth: async () => ({ accessToken: "PRIVATE-ACCESS-TOKEN" }),
      fetchImpl,
    })
    try {
      await expect(client.send({
        clientRequestId: "req-invalid-value",
        conversationId: "conv-invalid-value",
        clientFeature: "analysis",
        messages: [{ id: "msg-invalid-value", role: "user", text: "PRIVATE-PDF-PASSAGE" }],
      })).rejects.toMatchObject({ status: 400, code: "invalid_value", executionState: "failed" })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      const body = String(fetchImpl.mock.calls[0][1]?.body)
      expect(JSON.parse(body).reasoning?.effort).toBe(thinkingEffort)
      const exported = store.export()
      const [record] = JSON.parse(exported).records
      expect(record).toMatchObject({
        category: "error",
        context: { feature: "analysis", provider: "subscription", model: "gpt-6.2-sol" },
        firstError: { status: 400, code: "invalid_value" },
      })
      expect(record.context.requestedThinkingEffort).toBe(expectedEffort)
      expect(record.context.rejectedParameter).toBe(expectedParam)
      expect(record.events).toContainEqual(expect.objectContaining({ stage: "request_payload", requestCharacters: body.length }))
      expect(exported).not.toContain("PRIVATE-")
    } finally {
      stopDiagnostics(host)
    }
  })
})
