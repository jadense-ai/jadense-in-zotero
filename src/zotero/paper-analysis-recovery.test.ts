import { browserAccount } from "../../test/browser-account"
/**
 * 验证真实 Chat 客户端到文献解析历史的恢复链路。
 * 使用本地 SSE 代替 Provider，仅替换 PDF 读取和原生写入，确保协议失败不能变成批注写入。
 */
import { describe, expect, it, vi } from "vitest"
// 本文件隔离模型执行/恢复；目录冷启动、断网和容量读取由 model-budget 与 translation-budget 接缝回归覆盖。
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))

import { readPaperAnalysisHistory } from "@/chat/paper-analysis-history"
import { runIndependentPaperAnalysis } from "./paper-analysis-runner"
import type { PdfAnalysisSnapshot, SavedAnalysisAnnotations } from "./reader-tools"
import type { ZoteroLike } from "./runtime"
import { AUTO_FOLLOW_CHAT_MODEL_PREF_KEY } from "./ai-settings"

/** 两条请求通道均使用测试偏好，避免读取真实 Zotero 配置或凭据。 */
function fakeZotero(route: "jadense" | "byok"): ZoteroLike {
  const values = new Map<string, unknown>([
    [AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false],
    ["extensions.jadenseInZotero.token", browserAccount("fixture-token")],
    ["extensions.jadenseInZotero.baseUrl", "https://jadense.test"],
    ["extensions.jadenseInZotero.paperAnalysisModel", JSON.stringify(route === "jadense"
      ? { route, selection: { kind: "model", modelId: "fixture-model" } }
      : { route, modelId: "fixture-model" })],
    ["extensions.jadenseInZotero.byokConfig", JSON.stringify({
      version: 2,
      activeProviderId: "fixture-provider",
      activeModelId: "fixture-model",
      providers: [{
        id: "fixture-provider", name: "Fixture", protocol: "openai-chat-completions",
        baseUrl: "https://provider.test/v1", apiKey: "fixture-key",
      }],
      models: [{
        id: "fixture-model", providerId: "fixture-provider", name: "Fixture",
        model: "fixture-model", maxOutputTokens: 4000,
      }],
    })],
  ])
  return {
    Prefs: {
      get: (key) => values.get(key),
      set: (key, value) => values.set(key, value),
      clear: (key) => values.delete(key),
    },
  }
}

/** 原句坐标由本地 PDF 快照提供，AI 仅引用其 ID。 */
function snapshot(): PdfAnalysisSnapshot {
  return {
    itemID: 42, libraryID: 1, itemKey: "PDF00042", title: "Recovery Fixture",
    metadata: { title: "Recovery Fixture", authors: ["Ada Lovelace"] },
    passages: [{
      id: "p0-s0", text: "Evidence supports the result.", pageIndex: 0, pageLabel: "1",
      position: { pageIndex: 0, rects: [[1, 2, 3, 4]] }, sortIndex: "00000|00000|00000",
    }],
    coverage: { pagesRead: 1, totalPages: 1, limited: false, pageNumbers: [1], warnings: [] },
  }
}

const structured = JSON.stringify({
  summary: "保留的总结",
  annotations: [{ passageId: "p0-s0", category: "claim", comment: "不能因流失败丢失的关键笔记" }],
})
const saved: SavedAnalysisAnnotations = { created: 1, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }

describe("paper analysis recovery across jadense and byok SSE", () => {
  const chat = (events: unknown[]) => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })

  it("keeps valid notes after eof, length and error without authorizing native writes on both routes", async () => {
    vi.useFakeTimers()
    try {
      for (const route of ["jadense", "byok"] as const) {
        for (const failure of ["eof", "length", "error"] as const) {
          const zotero = fakeZotero(route)
          const responses: Response[] = []
          const fetchImpl = vi.fn(async () => {
            const events: unknown[] = [{ choices: [{ delta: { content: structured } }] }]
            if (failure === "length") events.push({ choices: [{ delta: {}, finish_reason: "length" }] })
            if (failure === "error") events.push({ error: { message: "fixture failure" } })
            const response = chat(events)
            responses.push(response)
            return response
          })
          const saveAnnotations = vi.fn(async () => saved)
          const pending = runIndependentPaperAnalysis({
            zotero, itemID: 42, fetchImpl, signal: new AbortController().signal,
            services: { readPdf: async () => snapshot(), saveAnnotations },
          })
          if (failure === "eof") {
            await vi.advanceTimersByTimeAsync(2_000)
            await vi.advanceTimersByTimeAsync(4_000)
          }
          const result = await pending
          expect(result.historySaved).toBe(true)
          const records = readPaperAnalysisHistory(zotero.Prefs!).records
          expect(records).toHaveLength(1)
          expect(records[0]?.notes).toContain("不能因流失败丢失的关键笔记")
          expect(saveAnnotations).not.toHaveBeenCalled()
          expect(fetchImpl).toHaveBeenCalledTimes(failure === "eof" ? 3 : 1)
          expect(responses.at(-1)?.body?.locked).toBe(false)
        }
      }
    } finally { vi.useRealTimers() }
  })

  it("repairs malformed model JSON only after a successful protocol finish on both routes", async () => {
    const malformed = '{"summary":"保留的总结","annotations":[{"passageId":"p0-s0","category":"claim","comment":"完整且可定位的笔记"},]}'
    const done = `data: ${JSON.stringify({ choices: [{ delta: { content: malformed } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`
    for (const route of ["jadense", "byok"] as const) {
      const zotero = fakeZotero(route)
      const fetchImpl = vi.fn(async () => new Response(done, { headers: { "content-type": "text/event-stream" } }))
      const saveAnnotations = vi.fn(async () => saved)
      const result = await runIndependentPaperAnalysis({
        zotero, itemID: 42, fetchImpl, signal: new AbortController().signal,
        services: { readPdf: async () => snapshot(), saveAnnotations },
      })
      expect(result.annotations.created).toBe(1)
      expect(saveAnnotations).toHaveBeenCalledOnce()
      expect(readPaperAnalysisHistory(zotero.Prefs!).records[0]?.notes).toContain("完整且可定位的笔记")
    }
  })

  it("completes analysis and writes native annotations when trailing non-JSON SSE events follow a valid finish", async () => {
    const body = `data: ${JSON.stringify({ choices: [{ delta: { content: structured }, finish_reason: "stop" }] })}\n\ndata: not-json\n\n`
    for (const route of ["jadense", "byok"] as const) {
      const zotero = fakeZotero(route)
      const fetchImpl = vi.fn(async () => new Response(body, { headers: { "content-type": "text/event-stream" } }))
      const saveAnnotations = vi.fn(async () => saved)
      const result = await runIndependentPaperAnalysis({
        zotero, itemID: 42, fetchImpl, signal: new AbortController().signal,
        services: { readPdf: async () => snapshot(), saveAnnotations },
      })
      expect(fetchImpl).toHaveBeenCalledOnce()
      expect(result.continuation).toBeUndefined()
      expect(result.historySaved).toBe(true)
      expect(result.annotations.created).toBe(1)
      expect(saveAnnotations).toHaveBeenCalledOnce()
      expect(readPaperAnalysisHistory(zotero.Prefs!).records[0]?.summary).toBe("保留的总结")
    }
  })

  it("retains pre-cancellation text without writes and omits history when failing before text", async () => {
    for (const route of ["jadense", "byok"] as const) {
      const zotero = fakeZotero(route), abort = new AbortController()
      const delta = { choices: [{ delta: { content: structured } }] }
      let response: Response | undefined
      const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        response = new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta)}\n\n`))
            init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true })
          },
          pull() { abort.abort() },
        }))
        return response
      })
      const saveAnnotations = vi.fn(async () => saved)
      const result = await runIndependentPaperAnalysis({
        zotero, itemID: 42, fetchImpl, signal: abort.signal,
        services: { readPdf: async () => snapshot(), saveAnnotations },
      })
      expect(result.historySaved).toBe(true)
      expect(saveAnnotations).not.toHaveBeenCalled()
      expect(response?.body?.locked).toBe(false)

      const emptyHost = fakeZotero(route)
      const failFetch = vi.fn(async () => new Response(`data: ${JSON.stringify({ error: { message: "fixture failure before text" } })}\n\n`))
      await expect(runIndependentPaperAnalysis({
        zotero: emptyHost, itemID: 42, fetchImpl: failFetch, signal: new AbortController().signal,
        services: { readPdf: async () => snapshot(), saveAnnotations },
      })).rejects.toThrow("fixture failure before text")
      expect(readPaperAnalysisHistory(emptyHost.Prefs!).records).toEqual([])
    }
  })
})
