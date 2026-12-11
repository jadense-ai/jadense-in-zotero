import { describe, expect, it, vi } from "vitest"

import {
  BYOK_TEST_MAX_OUTPUT_TOKENS,
  ByokChatClient,
  consumeByokStream,
  defaultByokConfig,
  type ByokConfig,
  type ByokProtocol,
} from "./byok-chat"

function streamResponse(lines: string[], status = 200) {
  const encoder = new TextEncoder()
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line))
      controller.close()
    },
  }), { status, headers: { "content-type": "text/event-stream" } })
}

function config(protocol: ByokProtocol): ByokConfig {
  return {
    ...defaultByokConfig(),
    protocol,
    baseUrl: protocol === "anthropic-messages" ? "https://api.anthropic.com/v1/" : "https://api.openai.com/v1/",
    apiKey: "private-fixture-key",
    model: "fixture-model",
  }
}

it('finishes after a terminal event on open sockets and recovers final Responses snapshots', async () => {
  const cancel = vi.fn()
  const response = new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"translated"},"finish_reason":"stop"}]}\n\n'))
  }, cancel }))
  expect(await consumeByokStream(response, 'openai-chat-completions', 'fixture', undefined, true)).toBe('translated')
  expect(cancel).toHaveBeenCalledOnce()

  const snapshot = streamResponse([
    'data: {"type":"response.output_text.delta","delta":"first"}\n\n',
    'data: {"type":"response.output_text.done","text":"first second"}\n\n',
    'data: {"type":"response.completed","response":{"output":[{"content":[{"type":"output_text","text":"first second"}]}]}}\n\n',
  ])
  expect(await consumeByokStream(snapshot, 'openai-responses', 'fixture', undefined, true)).toBe('first second')
}, 1000)

describe("BYOK request protocols", () => {
  it("sends explicit custom effort once and omits effort for provider default across all three protocols", async () => {
    for (const { protocol, expected, ending, field } of [
      { protocol: "openai-chat-completions" as const, expected: { reasoning_effort: "custom-level" }, ending: "data: [DONE]\n\n", field: "reasoning_effort" },
      { protocol: "openai-responses" as const, expected: { reasoning: { effort: "custom-level" } }, ending: 'data: {"type":"response.completed"}\n\n', field: "reasoning" },
      { protocol: "anthropic-messages" as const, expected: { output_config: { effort: "custom-level" } }, ending: 'data: {"type":"message_stop"}\n\n', field: "output_config" },
    ]) {
      const fetchImpl = vi.fn().mockResolvedValue(streamResponse([ending]))
      await new ByokChatClient({ config: { ...config(protocol), thinkingEffort: " custom-level " }, fetchImpl }).send({
        clientRequestId: "effort", conversationId: "effort", messages: [{ id: "u", role: "user", text: "Hi" }],
      })
      const body = JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body))
      expect(body).toMatchObject(expected)
      if (protocol === "anthropic-messages") expect(body).not.toHaveProperty("thinking")
      expect(fetchImpl).toHaveBeenCalledTimes(1)

      const defaultFetch = vi.fn().mockResolvedValue(streamResponse([ending]))
      await new ByokChatClient({ config: config(protocol), fetchImpl: defaultFetch }).send({
        clientRequestId: "default", conversationId: "default", messages: [{ id: "u", role: "user", text: "Hi" }],
      })
      expect(JSON.parse(String((defaultFetch.mock.calls[0] as [string, RequestInit])[1].body))).not.toHaveProperty(field)
    }
  })

  it("does not retry rejected effort or treat it as format fallback, and marks HTTP rejections failed", async () => {
    const rejected = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "Unsupported effort" } }), { status: 400 }))
    await expect(new ByokChatClient({ config: { ...config("openai-chat-completions"), thinkingEffort: "ultra" }, fetchImpl: rejected }).send({
      clientRequestId: "rejected", conversationId: "rejected", messages: [{ id: "u", role: "user", text: "Hi" }],
    })).rejects.toMatchObject({ status: 400, executionState: "failed" })
    expect(rejected).toHaveBeenCalledTimes(1)

    const anthropicRejected = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "Unsupported output_config.effort" } }), { status: 400 }))
    await expect(new ByokChatClient({ config: { ...config("anthropic-messages"), thinkingEffort: "custom-level" }, fetchImpl: anthropicRejected }).send({
      clientRequestId: "effort-schema", conversationId: "effort-schema", messages: [{ id: "u", role: "user", text: "Hi" }],
      responseFormat: { type: "json_schema", name: "answer", schema: { type: "object", properties: { answer: { type: "string" } } }, fallback: "text" },
    })).rejects.toThrow("Unsupported output_config.effort")
    expect(anthropicRejected).toHaveBeenCalledTimes(1)
  })

  it("falls back when schema/format is rejected while keeping explicit effort", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Unsupported output_config.format" } }), { status: 400 }))
      .mockResolvedValueOnce(streamResponse(['data: {"type":"message_stop"}\n\n']))
    await new ByokChatClient({ config: { ...config("anthropic-messages"), thinkingEffort: "custom-level" }, fetchImpl }).send({
      clientRequestId: "format-fallback", conversationId: "format-fallback", messages: [{ id: "u", role: "user", text: "Hi" }],
      responseFormat: { type: "json_schema", name: "answer", schema: { type: "object" }, fallback: "text" },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String((fetchImpl.mock.calls[1] as [string, RequestInit])[1].body)).output_config).toEqual({ effort: "custom-level" })

    const openAiFetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: { code: "invalid_json_schema", message: "Invalid schema for response_format 'answer': 'additionalProperties' is required." },
      }), { status: 400 }))
      .mockResolvedValueOnce(streamResponse(['data: {"type":"response.completed"}\n\n']))
    await new ByokChatClient({ config: config("openai-responses"), fetchImpl: openAiFetch }).send({
      clientRequestId: "schema-fallback", conversationId: "schema-fallback", messages: [{ id: "u", role: "user", text: "Hi" }],
      responseFormat: {
        type: "json_schema", name: "answer",
        schema: { type: "object", additionalProperties: false, properties: { answer: { type: "string" } }, required: ["answer"] },
        fallback: "text",
      },
    })
    expect(JSON.parse(String((openAiFetch.mock.calls[1] as [string, RequestInit])[1].body)).text.format).toEqual({ type: "json_object" })
  })

  it("sends all three protocols directly with their standard request shapes", async () => {
    expect(BYOK_TEST_MAX_OUTPUT_TOKENS).toBe(3_000)
    for (const { protocol, path, auth, maxField, messageField } of [
      { protocol: "openai-chat-completions" as const, path: "https://api.openai.com/v1/chat/completions", auth: ["authorization", "Bearer private-fixture-key"], maxField: "max_completion_tokens", messageField: "messages" },
      { protocol: "anthropic-messages" as const, path: "https://api.anthropic.com/v1/messages", auth: ["x-api-key", "private-fixture-key"], maxField: "max_tokens", messageField: "messages" },
      { protocol: "openai-responses" as const, path: "https://api.openai.com/v1/responses", auth: ["authorization", "Bearer private-fixture-key"], maxField: "max_output_tokens", messageField: "input" },
    ]) {
      const endings = protocol === "openai-chat-completions"
        ? ['data: {"choices":[{"delta":{"content":"回答"},"finish_reason":"stop"}]}\n\n', "data: [DONE]\n\n"]
        : protocol === "anthropic-messages"
          ? ['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"回答"}}\r\n\r\n', 'data: {"type":"message_stop"}\r\n\r\n']
          : ['data: {"type":"response.output_text.delta","delta":"回答"}\n\n', 'data: {"type":"response.completed"}\n\n']
      const fetchImpl = vi.fn().mockResolvedValue(streamResponse(endings))
      await expect(new ByokChatClient({ config: config(protocol), fetchImpl }).send({
        clientRequestId: "request-1", conversationId: "session-1", messages: [{ id: "user-1", role: "user", text: "问题" }], requireComplete: true,
      })).resolves.toBe("回答")
      const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
      const headers = new Headers(init.headers)
      const body = JSON.parse(String(init.body))
      expect(url).toBe(path)
      expect(headers.get(auth[0]!)).toBe(auth[1])
      expect(body).toMatchObject({ model: "fixture-model", stream: true, [maxField]: 96_000 })
      expect(body[messageField]).toEqual([{ role: "user", content: "问题" }])
      if (protocol === "anthropic-messages") expect(headers.get("anthropic-version")).toBe("2023-06-01")
      if (protocol === "openai-responses") expect(body.store).toBe(false)
    }
  })

  it("injects bounded local sources only into the latest user message", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(streamResponse(["data: [DONE]\n\n"]))
    const client = new ByokChatClient({ config: config("openai-chat-completions"), fetchImpl })
    await client.send({
      clientRequestId: "source-request", conversationId: "source-session",
      messages: [{ id: "old", role: "user", text: "旧问题" }, { id: "answer", role: "assistant", text: "旧回答" }, { id: "latest", role: "user", text: "新问题" }],
      sources: [{ id: "source", kind: "file", itemID: 7, libraryID: 1, itemKey: "PDFKEY", title: "论文", text: "本地正文", localPath: "C:/private/paper.pdf", futureField: "ignored" } as never],
    })
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body))
    expect(body.messages[0].content).toBe("旧问题")
    expect(body.messages[2].content).toContain("本地正文")
    expect(JSON.stringify(body)).not.toContain("C:/private")
    expect(JSON.stringify(body)).not.toContain("futureField")
  })

  it("projects ephemeral images for all three protocols and surfaces unsupported-image errors without fallback", async () => {
    for (const { protocol, field, content } of [
      { protocol: "openai-chat-completions" as const, field: "messages", content: [{ type: "text", text: "解读图片" }, { type: "image_url", image_url: { url: "data:image/png;base64,ZmFrZS1pbWFnZQ==" } }] },
      { protocol: "anthropic-messages" as const, field: "messages", content: [{ type: "text", text: "解读图片" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "ZmFrZS1pbWFnZQ==" } }] },
      { protocol: "openai-responses" as const, field: "input", content: [{ type: "input_text", text: "解读图片" }, { type: "input_image", image_url: "data:image/png;base64,ZmFrZS1pbWFnZQ==" }] },
    ]) {
      const endings = protocol === "openai-chat-completions" ? ["data: [DONE]\n\n"]
        : protocol === "anthropic-messages" ? ['data: {"type":"message_stop"}\n\n'] : ['data: {"type":"response.completed"}\n\n']
      const fetchImpl = vi.fn().mockResolvedValue(streamResponse(endings))
      await new ByokChatClient({ config: config(protocol), fetchImpl }).send({
        clientRequestId: "image-request", conversationId: "image-session",
        messages: [{ id: "old", role: "user", text: "旧问题" }, { id: "answer", role: "assistant", text: "旧回答" }, { id: "latest", role: "user", text: "解读图片" }],
        images: [{ dataUrl: "data:image/png;base64,ZmFrZS1pbWFnZQ==", mimeType: "image/png", name: "figure.png" }],
      })
      const body = JSON.parse(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body))
      expect(body[field][0]).toEqual({ role: "user", content: "旧问题" })
      expect(body[field][2]).toEqual({ role: "user", content })
    }
    const unsupported = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "fixture-model does not support image input" } }), { status: 400 }))
    await expect(new ByokChatClient({ config: config("openai-chat-completions"), fetchImpl: unsupported }).send({
      clientRequestId: "unsupported-image", conversationId: "unsupported-image",
      messages: [{ id: "user", role: "user", text: "解读" }],
      images: [{ dataUrl: "data:image/png;base64,ZmFrZQ==", mimeType: "image/png" }],
    })).rejects.toThrow("fixture-model does not support image input")
    expect(unsupported).toHaveBeenCalledTimes(1)
  })
})

describe("BYOK streams", () => {
  it("accepts split CRLF additive events and allows length-terminated probes only when requested", async () => {
    const onDelta = vi.fn()
    await expect(consumeByokStream(streamResponse([
      'data: {"type":"future.event","extra":true}\r\n\r\n',
      'data: {"type":"response.output_text.delta",', '"delta":"流式"}\r\n\r\n',
      'data: {"type":"response.completed"}\r\n\r\n',
    ]), "openai-responses", "secret", onDelta, true)).resolves.toBe("流式")
    expect(onDelta).toHaveBeenCalledWith("流式", "流式")

    const fetchImpl = vi.fn().mockResolvedValue(streamResponse([
      'data: {"choices":[{"delta":{"content":"O"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
    ]))
    await expect(new ByokChatClient({ config: config("openai-chat-completions"), fetchImpl }).send({
      clientRequestId: "probe", conversationId: "probe", acceptTruncated: true,
      messages: [{ id: "user", role: "user", text: "Reply with OK." }],
    })).resolves.toBe("O")
  })

  it("rejects incomplete, malformed and early-EOF streams across protocols while retaining partial text", async () => {
    for (const [protocol, event] of [
      ["openai-chat-completions", 'data: {"choices":[{"delta":{"content":"片段"},"finish_reason":"length"}]}\n\n'],
      ["anthropic-messages", 'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n'],
      ["openai-responses", 'data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}\n\n'],
    ] as const) {
      await expect(consumeByokStream(streamResponse([event]), protocol, "secret", undefined, true))
        .rejects.toMatchObject({ code: "STREAM_INCOMPLETE" })
    }
    await expect(consumeByokStream(streamResponse(["data: not-json\n\n"]), "openai-responses", "secret"))
      .rejects.toMatchObject({ code: "STREAM_PARSE_FAILED" })
    await expect(consumeByokStream(streamResponse([
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"片段"}}\n\n',
    ]), "anthropic-messages", "secret", undefined, true)).rejects.toMatchObject({ code: "STREAM_EARLY_EOF", partialText: "片段" })
  })

  it("ignores trailing non-JSON events after valid finish across protocols and tolerates missing blank lines", async () => {
    for (const [protocol, finishEvent] of [
      ["openai-chat-completions", 'data: {"choices":[{"delta":{"content":"完整正文"},"finish_reason":"stop"}]}\n\n'],
      ["openai-chat-completions", 'data: {"choices":[{"delta":{"content":"完整正文"},"finish_reason":"STOP"}]}\n\n'],
      ["anthropic-messages", 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"完整正文"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'],
      ["openai-responses", 'data: {"type":"response.output_text.delta","delta":"完整正文"}\n\ndata: {"type":"response.completed"}\n\n'],
    ] as const) {
      // 同缓冲块紧跟非法尾帧（含与不含双换行结尾）均不得推翻已完成响应。
      await expect(consumeByokStream(
        streamResponse([`${finishEvent}data: not-json\n\n`]),
        protocol, "secret", undefined, true,
      )).resolves.toBe("完整正文")
      await expect(consumeByokStream(
        streamResponse([`${finishEvent}data: [DONE]\n\ndata: not-json`]),
        protocol, "secret", undefined, true,
      )).resolves.toBe("完整正文")
    }

    // 同一 SSE 块内缺少空行分隔的两行 data: 以及中间空 finish_reason 均能正常完成。
    await expect(consumeByokStream(streamResponse([
      'data: {"choices":[{"delta":{"content":"第一段"},"finish_reason":""}]}\n\n',
      'data: {"choices":[{"delta":{"content":"第二段"},"finish_reason":"stop"}]}\ndata: not-json\n\n',
    ]), "openai-chat-completions", "secret", undefined, true)).resolves.toBe("第一段第二段")

    // 非 Chat Completions 协议尾随 [DONE] 不触发 STREAM_PARSE_FAILED；缺少正式完成事件时仍按早断处理。
    await expect(consumeByokStream(streamResponse([
      'data: {"type":"response.output_text.delta","delta":"内容"}\n\n',
      'data: [DONE]\n\n',
    ]), "openai-responses", "secret", undefined, true)).rejects.toMatchObject({ code: "STREAM_EARLY_EOF", partialText: "内容" })
  })

  it("redacts credentials and inline images from HTTP, network and stream failures", async () => {
    const response = new Response(JSON.stringify({
      error: { message: "bad private-fixture-key data:image/png;base64,ZmFrZS1pbWFnZQ==" },
    }), { status: 401 })
    const error = await consumeByokStream(response, "openai-chat-completions", "private-fixture-key").catch(e => e as Error)
    expect(error.message).toContain("[REDACTED]")
    expect(error.message).not.toContain("private-fixture-key")
    expect(error.message).not.toContain("ZmFrZS1pbWFnZQ==")

    const networkClient = new ByokChatClient({
      config: config("openai-chat-completions"),
      fetchImpl: vi.fn().mockRejectedValue(new Error("network private-fixture-key")),
    })
    await expect(networkClient.send({
      clientRequestId: "network", conversationId: "network",
      messages: [{ id: "user", role: "user", text: "问题" }],
    })).rejects.toThrow("network [REDACTED]")

    const encoder = new TextEncoder()
    const brokenStream = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"片段"}}]}\n\n'))
        controller.error(new Error("stream private-fixture-key"))
      },
    }))
    await expect(consumeByokStream(brokenStream, "openai-chat-completions", "private-fixture-key"))
      .rejects.toThrow("stream [REDACTED]")
  })

  it("forwards abort, releases the stream and keeps the Gecko Window receiver for default fetch", async () => {
    const abort = new AbortController()
    let response: Response | undefined
    const fetchImpl = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      response = new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"片段"}}]}\n\n'))
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
        },
      }))
      return Promise.resolve(response)
    })
    const result = new ByokChatClient({ config: config("openai-chat-completions"), fetchImpl }).send({
      clientRequestId: "abort", conversationId: "abort", signal: abort.signal,
      messages: [{ id: "user", role: "user", text: "问题" }], requireComplete: true,
    })
    abort.abort()
    await expect(result).rejects.toMatchObject({ name: "AbortError" })
    expect(response?.body?.locked).toBe(false)

    const defaultFetch = vi.fn(function (this: unknown) {
      expect(this).toBe(globalThis)
      return Promise.resolve(streamResponse(["data: [DONE]\n\n"]))
    })
    vi.stubGlobal("fetch", defaultFetch)
    try {
      await new ByokChatClient({ config: config("openai-chat-completions") }).send({
        clientRequestId: "receiver", conversationId: "receiver", messages: [{ id: "user", role: "user", text: "问题" }],
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
