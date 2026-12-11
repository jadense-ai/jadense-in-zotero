import { browserAccount } from "../../test/browser-account"
import { describe, expect, it, vi } from "vitest"

import { appendPaperAnalysisRecord, readPaperAnalysisHistory } from "@/chat/paper-analysis-history"
import type { PdfAnalysisSnapshot, SavedAnalysisAnnotations } from "./reader-tools"
import type { ZoteroLike } from "./runtime"
import { AUTO_FOLLOW_CHAT_MODEL_PREF_KEY } from "./ai-settings"
import { newAnalysisTask } from './analysis-task-store'
import { textTokenCost } from './model-budget'
import type { ByokProtocol } from '@/chat/byok-chat'
import {
  paperAnalysisModelState,
  runIndependentPaperAnalysis,
} from "./paper-analysis-runner"

function fakeZotero(options: { token?: string; analysisModel?: unknown; byok?: unknown } = {}) {
  const values = new Map<string, unknown>([[AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false]])
  if (options.token) values.set("extensions.jadenseInZotero.token", browserAccount(options.token))
  if (options.analysisModel !== undefined) values.set("extensions.jadenseInZotero.paperAnalysisModel", JSON.stringify(options.analysisModel))
  if (options.byok !== undefined) values.set("extensions.jadenseInZotero.byokConfig", JSON.stringify(options.byok))
  const zotero: ZoteroLike = {
    Prefs: { get: (key) => values.get(key), set: (key, value) => values.set(key, value), clear: (key) => values.delete(key) },
  }
  return { zotero, values }
}

function snapshot(): PdfAnalysisSnapshot {
  return {
    itemID: 42, libraryID: 1, itemKey: "PDF00042", title: "A Useful Paper",
    metadata: { title: "A Useful Paper", authors: ["Ada Lovelace", "林徽因"], date: "2026-02-03", year: "2026", publicationTitle: "Journal of Useful Results", doi: "10.1000/useful" },
    passages: [{ id: "p0-s0", text: "Evidence supports the result.", pageIndex: 0, pageLabel: "1", position: { pageIndex: 0, rects: [[1, 2, 3, 4]] }, sortIndex: "00000|00000|00000" }],
    coverage: { pagesRead: 1, totalPages: 1, limited: false, pageNumbers: [1], warnings: [] },
  }
}

const emptySaved = (): SavedAnalysisAnnotations => ({ created: 0, skipped: 0, failed: 0, unprocessed: 0, warnings: [] })
const structured = (summary = "总结") => JSON.stringify({
  summary,
  sections: [{ category: "claim", summary: "核心论点" }],
  annotations: [{ passageId: "p0-s0", category: "claim", comment: "关键证据作用" }],
})

describe("independent paper analysis", () => {
  it("applies configured BYOK output limits across all protocols and supports >4096-token outputs", async () => {
    for (const [protocol, outputField] of [
      ['openai-chat-completions', 'max_completion_tokens'],
      ['openai-responses', 'max_output_tokens'],
      ['anthropic-messages', 'max_tokens'],
    ] as ReadonlyArray<readonly [ByokProtocol, string]>) {
      for (const [contextWindow, maxOutputTokens] of [[undefined, undefined], [131072, 2000]] as const) {
        const configuredOutput = maxOutputTokens ?? 96000
        const { zotero } = fakeZotero({
          analysisModel: { route: 'byok', modelId: 'fixture-model' },
          byok: {
            version: 2,
            providers: [{ id: 'fixture-provider', protocol, baseUrl: 'https://synthetic.invalid/v1', apiKey: 'synthetic-key' }],
            models: [{ id: 'fixture-model', providerId: 'fixture-provider', model: 'synthetic-model', contextWindow, maxOutputTokens }],
          },
        })
        const pdf = snapshot(), task = newAnalysisTask(pdf.itemID), responseText = structured('完整解析')
        const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body))
          expect(body[outputField]).toBe(configuredOutput)
          const events = protocol === 'openai-chat-completions'
            ? [{ choices: [{ delta: { content: responseText }, finish_reason: 'stop' }] }]
            : protocol === 'openai-responses'
              ? [{ type: 'response.output_text.delta', delta: responseText }, { type: 'response.completed' }]
              : [{ type: 'content_block_delta', delta: { type: 'text_delta', text: responseText } }, { type: 'message_stop' }]
          return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
        })
        const result = await runIndependentPaperAnalysis({
          zotero, itemID: pdf.itemID, fetchImpl, signal: new AbortController().signal,
          task, checkpoint: async () => true,
          services: { readPdf: async () => pdf, validateSource: async () => {}, saveAnnotations: async () => ({ ...emptySaved(), created: 1 }) },
        })
        expect(task.inputPlan?.outputTokens).toBe(Math.min(configuredOutput, (contextWindow ?? 16384) / 4))
        expect(result.annotations.created).toBe(1)
      }
    }

    const { zotero } = fakeZotero({
      analysisModel: { route: 'byok', modelId: 'fixture-model' },
      byok: {
        version: 2,
        providers: [{ id: 'fixture-provider', protocol: 'openai-chat-completions', baseUrl: 'https://synthetic.invalid/v1', apiKey: 'synthetic-key' }],
        models: [{ id: 'fixture-model', providerId: 'fixture-provider', model: 'synthetic-model', maxOutputTokens: 96000 }],
      },
    })
    const pdf = snapshot(), task = newAnalysisTask(pdf.itemID)
    pdf.passages = Array.from({ length: 12 }, (_, index) => ({ ...pdf.passages[0], id: `p0-s${index}` }))
    const annotations = pdf.passages.map(passage => ({ passageId: passage.id, category: 'evidence', comment: '合成实验结果支持该项论点并说明其证据边界。'.repeat(30) }))
    const responseText = JSON.stringify({ summary: '完整长篇解析', sections: [], annotations })
    expect(textTokenCost(responseText)).toBeGreaterThan(4096)
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const complete = JSON.parse(String(init?.body)).max_completion_tokens >= textTokenCost(responseText)
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: complete ? responseText : responseText.slice(0, 4096) }, finish_reason: complete ? 'stop' : 'length' }] })}\n\n`)
    })
    const result = await runIndependentPaperAnalysis({
      zotero, itemID: pdf.itemID, fetchImpl, signal: new AbortController().signal,
      task, checkpoint: async () => true,
      services: { readPdf: async () => pdf, validateSource: async () => {}, saveAnnotations: async (_h, _s, list) => ({ ...emptySaved(), created: list.length }) },
    })
    expect(result.record.summary).toBe('完整长篇解析')
    expect(result.annotations.created).toBe(annotations.length)
  })

  it("dispatches exact Jadense model selections and rejects stale BYOK models before reading PDF", async () => {
    for (const selection of [{ kind: "default" }, { kind: "model", modelId: "analysis-model" }, { kind: "auto" }] as const) {
      const { zotero } = fakeZotero({ token: "synthetic-token", analysisModel: { route: "jadense", selection } })
      const fetchImpl = vi.fn(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: structured() }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }))
      await runIndependentPaperAnalysis({ zotero, itemID: 42, fetchImpl, signal: new AbortController().signal, services: { readPdf: async () => snapshot(), saveAnnotations: async () => emptySaved() } })
      const body = JSON.parse(String(fetchImpl.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body))
      expect(body.model).toBe(selection.kind === "model" ? "analysis-model" : "deepseek-v4-flash-vision-exp")
      expect(body).not.toHaveProperty("selection")
    }

    const { zotero } = fakeZotero({
      analysisModel: { route: "byok", modelId: "deleted-model" },
      byok: {
        version: 2, activeProviderId: "provider-1", activeModelId: "ready-model",
        providers: [{ id: "provider-1", name: "Provider", protocol: "openai-chat-completions", baseUrl: "https://example.com/v1", apiKey: "key" }],
        models: [{ id: "ready-model", providerId: "provider-1", name: "Ready", model: "ready", maxOutputTokens: 4000 }],
      },
    })
    const readPdf = vi.fn(), send = vi.fn()
    expect(paperAnalysisModelState(zotero)).toMatchObject({ ready: false, selection: { route: "byok", modelId: "deleted-model" } })
    await expect(runIndependentPaperAnalysis({ zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, services: { readPdf, send } })).rejects.toThrow()
    expect(readPdf).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled()
  })

  it("backs up readable history before annotating without touching Chat, falls back to section summary, and separates sampling warnings", async () => {
    const { zotero, values } = fakeZotero({ token: "jdx_token" })
    values.set("extensions.jadenseInZotero.localChatState", "unchanged-chat")
    const order: string[] = []
    const result = await runIndependentPaperAnalysis({
      zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      recordID: "analysis-1", createdAt: "2026-09-04T01:02:03.000Z",
      services: {
        readPdf: async () => snapshot(),
        send: async (request) => {
          order.push("send")
          expect(request.requireComplete).toBe(true)
          expect(request.responseFormat).toMatchObject({ type: 'json_schema', fallback: 'text' })
          return structured("结构化总结")
        },
        appendHistory: (store, record) => {
          order.push("history")
          store.set("extensions.jadenseInZotero.paperAnalysisHistory", JSON.stringify({ version: 1, records: [record] }))
          return record
        },
        saveAnnotations: async () => { order.push("annotations"); return { ...emptySaved(), created: 1 } },
      },
    })
    expect(order).toEqual(["send", "history", "annotations", "history"])
    expect(result).toMatchObject({ historySaved: true, annotations: { created: 1 } })
    expect(values.get("extensions.jadenseInZotero.localChatState")).toBe("unchanged-chat")
    const stored = readPaperAnalysisHistory(zotero.Prefs!).records[0]
    expect(stored).toMatchObject({ id: "analysis-1", summary: "结构化总结", notes: expect.stringContaining("关键证据作用") })

    const fallbackCtx = fakeZotero({ token: "jdx_token" })
    const fallbackRes = await runIndependentPaperAnalysis({
      zotero: fallbackCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot(), send: async () => JSON.stringify({ sections: [{ category: "claim", summary: "仍可结构化" }], annotations: [] }), saveAnnotations: async () => emptySaved() },
    })
    expect(fallbackRes.record.summary).toBe('仍可结构化')

    const warnCtx = fakeZotero({ token: 'synthetic-token' }), pdf = snapshot()
    const sampling = '为控制解析长度，均匀选取 1200/4931 个可定位原句；结论仅基于这些原句。'
    const pageFailure = '第 2 页的文字坐标读取失败，未纳入解析。'
    const ocrFallback = '当前 OCR 未提供有效位置，已回退传统文字提取。'
    pdf.coverage = { ...pdf.coverage, totalPages: 48, limited: true, warnings: [sampling, pageFailure, ocrFallback] }
    const warnRes = await runIndependentPaperAnalysis({
      zotero: warnCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => pdf, send: async req => { expect(req.messages[0].text).toContain(sampling); return structured() }, saveAnnotations: async () => emptySaved() },
    })
    expect(warnRes.record.coverageWarnings).toEqual([sampling])
    expect(warnRes.record.warnings).toEqual([pageFailure, ocrFallback])
    expect(warnRes.coverage).not.toContain(sampling)
    expect(warnRes.coverage).toContain(pageFailure)
  })

  it("isolates history persistence, annotation write, and final backup failures from each other", async () => {
    const hFail = fakeZotero({ token: "jdx_token" }), saveAnn = vi.fn(async () => ({ ...emptySaved(), created: 1 }))
    const r1 = await runIndependentPaperAnalysis({
      zotero: hFail.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot(), send: async () => structured(), appendHistory: () => { throw new Error("pref unavailable") }, saveAnnotations: saveAnn },
    })
    expect(r1.historySaved).toBe(false); expect(r1.historyError).toBeTruthy(); expect(saveAnn).toHaveBeenCalledOnce()

    const aFail = fakeZotero({ token: "jdx_token" })
    const r2 = await runIndependentPaperAnalysis({
      zotero: aFail.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot(), send: async () => structured("保留的总结"), saveAnnotations: async () => { throw new Error("native write failed") } },
    })
    expect(r2.annotationError).toBeTruthy()
    expect(readPaperAnalysisHistory(aFail.zotero.Prefs!).records[0]).toMatchObject({ summary: "保留的总结", notes: expect.stringContaining("关键证据作用") })

    const fFail = fakeZotero({ token: "jdx_token" }); let saves = 0
    const r3 = await runIndependentPaperAnalysis({
      zotero: fFail.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: {
        readPdf: async () => snapshot(), send: async () => structured(), saveAnnotations: async () => ({ ...emptySaved(), created: 1 }),
        appendHistory: (store, record) => { if (++saves > 1) throw new Error("storage unavailable"); return appendPaperAnalysisRecord(store, record) },
      },
    })
    expect(r3.historySaved).toBe(true); expect(r3.historyError).toBeTruthy()
    expect(readPaperAnalysisHistory(fFail.zotero.Prefs!).records[0].notes).toContain("关键证据作用")
  })

  it("times out stalled PDF reads and retries 429 generation without re-reading PDF or duplicating annotations", async () => {
    vi.useFakeTimers()
    try {
      const { zotero } = fakeZotero({ token: 'fixture' }), send = vi.fn(), saveAnnotations = vi.fn()
      let finish!: (value: PdfAnalysisSnapshot) => void
      const timedOut = expect(runIndependentPaperAnalysis({
        zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
        services: { readPdf: () => new Promise(resolve => { finish = resolve }), send, saveAnnotations },
      })).rejects.toMatchObject({ code: 'ANALYSIS_TIMEOUT' })
      await vi.advanceTimersByTimeAsync(180_001); await timedOut
      finish(snapshot()); await Promise.resolve()
      expect(send).not.toHaveBeenCalled(); expect(saveAnnotations).not.toHaveBeenCalled()

      const retryCtx = fakeZotero({ token: 'fixture' }), readPdf = vi.fn(async () => snapshot()), saveAnn = vi.fn(async () => emptySaved())
      const retrySend = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Limited'), { status: 429, retryAfter: '1' })).mockResolvedValueOnce(structured())
      const retrying = runIndependentPaperAnalysis({ zotero: retryCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, services: { readPdf, send: retrySend, saveAnnotations: saveAnn } })
      await vi.advanceTimersByTimeAsync(1001); await retrying
      expect(retrySend).toHaveBeenCalledTimes(2); expect(readPdf).toHaveBeenCalledOnce(); expect(saveAnn).toHaveBeenCalledOnce()
      expect(retrySend.mock.calls[0][0].operationId).toBe(retrySend.mock.calls[1][0].operationId)
    } finally { vi.useRealTimers() }
  })

  it("times out stalled annotation writes while allowing heartbeats to extend active annotation progress", async () => {
    vi.useFakeTimers()
    try {
      const stallCtx = fakeZotero({ token: 'fixture' }), stallAnn = vi.fn(() => new Promise<SavedAnalysisAnnotations>(() => {}))
      const stalled = runIndependentPaperAnalysis({
        zotero: stallCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
        services: { readPdf: async () => snapshot(), send: async () => structured(), saveAnnotations: stallAnn },
      })
      await vi.advanceTimersByTimeAsync(120_001)
      const stallRes = await stalled
      expect(stallRes.annotationError).toBeTruthy()
      expect(readPaperAnalysisHistory(stallCtx.zotero.Prefs!).records[0].summary).toBe('总结')
      expect(stallAnn).toHaveBeenCalledOnce()

      const hbCtx = fakeZotero({ token: 'fixture' }), pdf = snapshot()
      pdf.passages = [pdf.passages[0], { ...pdf.passages[0], id: 'p0-s1', text: 'Second supporting sentence.' }]
      const hbAnn = vi.fn(async (_h, _s, list, options) => {
        for (let step = 1; step <= 3; step++) {
          await new Promise(resolve => setTimeout(resolve, 60_000))
          options?.onProgress?.(Math.min(step, list.length), list.length)
        }
        return { ...emptySaved(), created: list.length }
      })
      const alive = runIndependentPaperAnalysis({
        zotero: hbCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
        services: {
          readPdf: async () => pdf,
          send: async () => JSON.stringify({ summary: '总结', sections: [], annotations: [{ passageId: 'p0-s0', category: 'claim', comment: '批注 1' }, { passageId: 'p0-s1', category: 'evidence', comment: '批注 2' }] }),
          saveAnnotations: hbAnn,
        },
      })
      await vi.advanceTimersByTimeAsync(185_000)
      const hbRes = await alive
      expect(hbRes.annotationError).toBeUndefined(); expect(hbRes.annotations.created).toBe(2)
    } finally { vi.useRealTimers() }
  })

  it("handles late/early cancellation, unstructured text fallback, and truncated response rejection", async () => {
    const lateCtx = fakeZotero({ token: "jdx_token" }), lateAbort = new AbortController(), lateAnn = vi.fn()
    const lateRes = await runIndependentPaperAnalysis({
      zotero: lateCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: lateAbort.signal,
      services: { readPdf: async () => snapshot(), send: async () => { lateAbort.abort(); return structured() }, saveAnnotations: lateAnn },
    })
    expect(lateRes.record.warnings?.length).toBeGreaterThan(0)
    expect(readPaperAnalysisHistory(lateCtx.zotero.Prefs!).records[0]?.notes).toContain("关键证据作用")
    expect(lateAnn).not.toHaveBeenCalled()

    const plainCtx = fakeZotero({ token: "jdx_token" }), plainAnn = vi.fn()
    const plainRes = await runIndependentPaperAnalysis({
      zotero: plainCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot(), send: async () => "研究方法：先检索，再核对证据。", saveAnnotations: plainAnn },
    })
    expect(plainRes.historySaved).toBe(true); expect(plainAnn).not.toHaveBeenCalled()
    expect(readPaperAnalysisHistory(plainCtx.zotero.Prefs!).records[0].notes).toContain("研究方法：先检索，再核对证据。")

    const truncCtx = fakeZotero({ token: "jdx_token" }), appendHistory = vi.fn(), saveAnnotations = vi.fn()
    await expect(runIndependentPaperAnalysis({
      zotero: truncCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot(), send: async () => { throw new Error("解析输出未完整结束") }, appendHistory, saveAnnotations },
    })).rejects.toThrow()

    const earlyAbort = new AbortController()
    await expect(runIndependentPaperAnalysis({
      zotero: truncCtx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: earlyAbort.signal,
      services: { readPdf: async () => snapshot(), send: async () => { earlyAbort.abort(); const e = new Error("stopped"); e.name = "AbortError"; throw e }, appendHistory, saveAnnotations },
    })).rejects.toMatchObject({ name: "AbortError" })
    expect(appendHistory).not.toHaveBeenCalled(); expect(saveAnnotations).not.toHaveBeenCalled()
  })

  it("accepts valuable Markdown, plain-text, and LaTeX-escaped JSON outputs without wasting repair retries", async () => {
    const markdownOutput = "## 总体概述\n本文验证了新型算法的收敛性。\n\n## 研究方法\n采用两阶段优化框架。"
    const plainOutput = "本文通过多中心实验验证了模型在低资源条件下的鲁棒性，并在消融实验中分析了关键模块作用。"
    const latexJson = String.raw`{"summary":"显著性 $\alpha=0.05$ 且 \underline{效果稳定}","sections":[{"type":"method","content":"对比学习"}],"annotations":[{"passage_id":"p0-s0","category":"claim","note":"核心证据支持结论"}]}`

    for (const { body, expectAnnotations, expectedSummary } of [
      { body: markdownOutput, expectAnnotations: 0, expectedSummary: "本文验证了新型算法的收敛性。" },
      { body: plainOutput, expectAnnotations: 0, expectedSummary: plainOutput },
      { body: latexJson, expectAnnotations: 1, expectedSummary: String.raw`显著性 $\alpha=0.05$ 且 \underline{效果稳定}` },
    ]) {
      const ctx = fakeZotero({ token: "jdx_token" })
      const task = newAnalysisTask(42)
      const send = vi.fn(async () => body)
      const saveAnnotations = vi.fn(async (_h, _s, list) => ({ ...emptySaved(), created: list.length }))
      const result = await runIndependentPaperAnalysis({
        zotero: ctx.zotero, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
        task, checkpoint: async () => true,
        services: { readPdf: async () => snapshot(), validateSource: async () => {}, send, saveAnnotations },
      })
      expect(send).toHaveBeenCalledOnce()
      expect(result.continuation).toBeUndefined()
      expect(task.stage).toBe("complete")
      expect(result.record.summary).toBe(expectedSummary)
      expect(result.annotations.created).toBe(expectAnnotations)
      if (expectAnnotations) expect(saveAnnotations).toHaveBeenCalledOnce()
      else expect(saveAnnotations).not.toHaveBeenCalled()
    }
  })
})
