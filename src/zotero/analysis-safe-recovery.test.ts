import { browserAccount } from "../../test/browser-account"
/** 丢失的 POST 只记失败，不再用 GET 找回原执行。 */
import { expect, it, vi } from "vitest"
vi.mock("./model-catalog", async original => ({ ...await original<typeof import("./model-catalog")>(), refreshModelCatalog: async () => {} }))
import { runIndependentPaperAnalysis } from "./paper-analysis-runner"
import { AUTO_FOLLOW_CHAT_MODEL_PREF_KEY } from "./ai-settings"
import type { PdfAnalysisSnapshot } from "./reader-tools"

it("records a lost POST as a failure and does not recover it with GET", async () => {
  vi.useFakeTimers()
  try {
    const prefs = new Map<string, unknown>([
      [AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false], ["extensions.jadenseInZotero.token", browserAccount("fixture")],
      ["extensions.jadenseInZotero.baseUrl", "https://fixture.invalid"],
      ["extensions.jadenseInZotero.paperAnalysisModel", JSON.stringify({ route: "jadense", selection: { kind: "model", modelId: "fixture" } })],
    ])
    const zotero = { Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => { prefs.set(key, value) } } }
    const methods: string[] = []
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      methods.push(method)
      if (method === "POST") throw new TypeError("Connection lost after dispatch")
      return new Response("unexpected", { status: 500 })
    })
    const pdf: PdfAnalysisSnapshot = { itemID: 42, libraryID: 1, itemKey: "PDF42", title: "Fixture", metadata: { title: "Fixture", authors: [] }, passages: [], coverage: { pagesRead: 1, totalPages: 1, limited: false, pageNumbers: [1], warnings: [] } }
    const saveAnnotations = vi.fn()
    const pending = expect(runIndependentPaperAnalysis({ zotero, itemID: 42, signal: new AbortController().signal, fetchImpl,
      services: { readPdf: async () => pdf, saveAnnotations } })).rejects.toThrow(/Connection lost|网络|network/i)
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.advanceTimersByTimeAsync(4_000)
    await pending
    expect(methods.length).toBeGreaterThan(0)
    expect(methods.every(method => method === "POST")).toBe(true)
    expect(methods).not.toContain("GET")
    expect(methods).not.toContain("HEAD")
    expect(saveAnnotations).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})
