import { describe, expect, it, vi } from "vitest"

import { JadenseApiClient, JadenseApiError, jadenseModelSubscriptionErrorMessage, parseJadenseChatModelCatalog, readJadenseApiError } from "./api"

describe("JadenseApiClient", () => {
  it("queries uncertain operations via GET without replaying POST and stops on revoked 403 tokens", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(Response.json({ code: 'SPECIALIZED_OPERATION_ALREADY_SUBMITTED', message: 'duplicate' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ status: 'reconciliation_required', billingStatus: 'reconciliation_required' }))
    const client = new JadenseApiClient({ baseUrl: 'http://localhost:3000', token: 'synthetic', fetchImpl })
    await expect(client.zoteroAiRequest('ocr', { operationId: 'original/page/3' })).rejects.toMatchObject({ code: 'SPECIALIZED_OPERATION_ALREADY_SUBMITTED' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[1][0]).toContain('operations?capability=ocr&operationId=original%2Fpage%2F3')
    expect(fetchImpl.mock.calls[1][1].method).toBe('GET')

    const revoked = vi.fn().mockResolvedValue(Response.json({ code: 'insufficient_scope', message: 'revoked' }, { status: 403 }))
    await expect(new JadenseApiClient({ baseUrl: 'http://localhost:3000', token: 'synthetic', fetchImpl: revoked }).zoteroAiRequest('ocr', { operationId: 'stable' })).rejects.toMatchObject({ status: 403 })
    expect(revoked).toHaveBeenCalledOnce()
  })

  it("parses structured API errors and keeps HTML/unreadable/non-JSON bodies diagnostic-only", async () => {
    const empty = await readJadenseApiError(new Response(null, { status: 400, headers: { 'x-request-id': 'test-request-400' } }), undefined, true)
    expect(empty.message).toContain('400')
    expect(empty.message).toContain('test-request-400')
    const plain = await readJadenseApiError(new Response('Invalid body', { status: 400 }), undefined, true)
    expect(plain.message).toContain('Invalid body')
    for (const body of ['<html>proxy</html>', 'x'.repeat(500), '{"detail":"unrecognized shape"}']) {
      const error = await readJadenseApiError(new Response(body, { status: 400 }), undefined, true)
      expect(error.message).toContain('400')
      expect(error.message).not.toContain('<html>')
    }
    const jsonBody = JSON.stringify({ error: "Extension token does not include the required scopes.", code: "insufficient_scope" })
    const apiClient = new JadenseApiClient({
      baseUrl: "https://jadense.cn", token: "jdx_ext_secret",
      fetchImpl: vi.fn().mockResolvedValue(new Response(jsonBody, { status: 403 })) as unknown as typeof fetch,
    })
    await expect(apiClient.getPointsStatus()).rejects.toMatchObject({
      name: "JadenseApiError", status: 403, code: "insufficient_scope", body: jsonBody,
    } satisfies Partial<JadenseApiError>)
    for (const status of [403, 429]) {
      const htmlClient = new JadenseApiClient({
        baseUrl: "https://jadense.cn", token: "jdx_ext_secret",
        fetchImpl: vi.fn().mockResolvedValue(new Response("<html><body>upstream details</body></html>", { status, headers: { "content-type": "text/html" } })) as unknown as typeof fetch,
      })
      const error = await htmlClient.getCurrentProfile().catch(e => e as JadenseApiError)
      expect(error).toMatchObject({ status, code: null } satisfies Partial<JadenseApiError>)
      expect(error.message).not.toContain("<html>")
    }
  })

  it("loads and normalizes the model catalog, capacities, and subscription lock metadata", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      options: [
        { kind: "auto", displayName: "标准", description: "自动选择", locked: false, future: true },
        { kind: "model", modelId: "glm-5", displayName: "GLM-5", description: "长文模型", locked: false, capabilities: ["text", "imageInput"], consumptionMultiplier: 1.25, supportedProtocols: ["chat_completions", "responses", "future_proto"], contextWindow: 262144, maxOutputTokens: 96000 },
        { kind: "model", modelId: "paid", displayName: "Paid", minimumPlanCode: " go ", locked: true, lockReason: "需要 GO", contextWindow: "unknown", maxOutputTokens: -1 },
        { kind: "model", modelId: "", displayName: "Broken" },
        { kind: "future-kind", id: "ignored" },
      ],
      defaultSelection: { kind: "auto", future: true },
    })))
    const client = new JadenseApiClient({ baseUrl: "https://jadense.cn/", token: "jdx_ext_secret", fetchImpl: fetchImpl as unknown as typeof fetch })
    const catalog = await client.getChatModels()
    expect(catalog.options).toHaveLength(3)
    expect(catalog.options[1]).toMatchObject({ modelId: "glm-5", contextWindow: 262144, maxOutputTokens: 96000, supportedProtocols: ["chat_completions", "responses"] })
    expect(catalog.options[2]).toMatchObject({ minimumPlanCode: "go", locked: true, lockReason: "需要 GO" })
    expect(catalog.options[2]).not.toHaveProperty("contextWindow")
    expect((fetchImpl.mock.calls[0]?.[1]?.headers as Headers).get("authorization")).toBe("Bearer jdx_ext_secret")
    expect(() => parseJadenseChatModelCatalog({ future: true })).toThrow()
    for (const code of ["POINTS_INSUFFICIENT", "insufficient_scope", "AI_MODEL_SELECTION_UNAVAILABLE"]) {
      expect(jadenseModelSubscriptionErrorMessage(new JadenseApiError({ code, status: 403, body: "", message: "original" }))).toBeNull()
    }
    expect(jadenseModelSubscriptionErrorMessage(Object.assign(new Error("BYOK rejected"), { code: "AI_MODEL_SELECTION_PLAN_REQUIRED" }))).toBeNull()
  })

  it("loads profile, points and check-in, keeps negative balances and rejects malformed payloads", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ userId: "user-1", displayName: "测试用户", avatarUrl: null, avatarSrc: null, subscription: { code: "pro", label: "PRO" }, futureField: true })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ billing: { sourceKind: "personal", balancePoints: -5 }, checkIn: { signedToday: false, currentStreakDays: 4, todayReward: { grantedPoints: 2 } }, futureField: true })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ alreadyCheckedIn: false, balanceAfter: 38, grantedPoints: 2, ignored: true })))
    const client = new JadenseApiClient({ baseUrl: "https://jadense.cn/", token: "jdx_ext_secret", fetchImpl: fetchImpl as unknown as typeof fetch })
    const signal = new AbortController().signal
    expect(await client.getCurrentProfile(signal)).toMatchObject({ displayName: "测试用户" })
    expect(await client.getPointsStatus(signal)).toMatchObject({ billing: { balancePoints: -5 } })
    await expect(client.checkInPoints(signal)).resolves.toEqual({ alreadyCheckedIn: false, balanceAfter: 38, grantedPoints: 2 })
    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([
      ["https://jadense.cn/api/extension/profile/me", "GET"],
      ["https://jadense.cn/api/extension/points/status", "GET"],
      ["https://jadense.cn/api/extension/points/check-in", "POST"],
    ])

    const malformed = new JadenseApiClient({
      baseUrl: "https://jadense.cn", token: "jdx_ext_secret",
      fetchImpl: vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ futureField: true })))
        .mockResolvedValueOnce(new Response("<html>not JSON</html>", { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 })) as unknown as typeof fetch,
    })
    await expect(malformed.getCurrentProfile()).rejects.toThrow()
    await expect(malformed.getPointsStatus()).rejects.toThrow()
    await expect(malformed.checkInPoints()).rejects.toThrow()
  })

  it("exports favorite items with bearer auth, preserves default Gecko fetch receiver, and posts import batches", async () => {
    const fetchImpl = vi.fn(function (this: unknown, url: string) {
      expect(this).toBe(globalThis)
      if (url.includes("import-zotero-items")) return Promise.resolve({ ok: true, json: async () => ({ importedCount: 1, skippedCount: 0, failedCount: 0, results: [] }) })
      return Promise.resolve({ ok: true, json: async () => ({ items: [] }) })
    })
    vi.stubGlobal("fetch", fetchImpl)
    try {
      const client = new JadenseApiClient({ baseUrl: "https://jadense.cn/", token: "jdx_ext_secret" })
      await expect(client.listFavoriteItems("folder-1")).resolves.toEqual({ items: [] })
      expect(fetchImpl).toHaveBeenCalledWith("https://jadense.cn/api/extension/favorite/items?folderId=folder-1&field=title", expect.objectContaining({ headers: expect.any(Headers) }))
      await client.importZoteroItems(["folder-1"], [{
        clientItemId: "zotero:L1/I1",
        metadata: { doi: null, externalSource: null, externalId: null, title: "Paper", authors: [], venueName: null, publicationDate: null, abstract: null, canonicalUrl: null, pageUrl: null, sourceMetadata: {} },
      }])
      const body = JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))
      expect(body).toMatchObject({ folderIds: ["folder-1"], items: [{ clientItemId: "zotero:L1/I1" }] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("uploads Zotero PDF imports as multipart form data using an injected Window FormData factory", async () => {
    const windowForm = new FormData()
    const formDataFactory = vi.fn(() => windowForm)
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ itemKind: "literature", articleId: null, insertedFolderIds: ["folder-1"], skippedFolderIds: [] }),
    }).mockResolvedValueOnce(Response.json({ reused: false }))
    const client = new JadenseApiClient({
      baseUrl: "http://localhost:3000", token: "jdx_ext_secret",
      fetchImpl: fetchImpl as unknown as typeof fetch, formDataFactory,
    })

    await client.importFavoritePdf({
      folderIds: ["folder-1"], file: new Blob(["%PDF-1.4"], { type: "application/pdf" }), filename: "paper.pdf",
      item: { clientItemId: "zotero:L1/I1", metadata: { doi: null, externalSource: null, externalId: null, title: "Paper", authors: [], venueName: "Zotero Venue", publicationDate: null, abstract: null, canonicalUrl: null, pageUrl: null, sourceMetadata: {} } },
    })

    expect(formDataFactory).toHaveBeenCalledOnce()
    expect(fetchImpl).toHaveBeenCalledWith("http://localhost:3000/api/extension/favorite/import-page-pdf", expect.objectContaining({ method: "POST", body: windowForm }))
    const headers = fetchImpl.mock.calls[1]?.[1]?.headers as Headers
    expect(headers.get("authorization")).toBe("Bearer jdx_ext_secret")
    expect(headers.has("content-type")).toBe(false)
    expect(JSON.parse(String(windowForm.get("paper"))).metadata).toMatchObject({ title: "Paper", venueName: "Zotero Venue" })
  })

  it("records exact operation names and response requestId/diagnosticId headers in diagnostics", async () => {
    const { diagnostics, stopDiagnostics } = await import("@/zotero/diagnostics")
    const host = {}
    const store = diagnostics(host)!
    try {
      const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
        const target = String(url)
        if (target.endsWith("/api/extension/profile/me")) {
          return Response.json({
            userId: "user-1",
            displayName: "Tester",
            avatarUrl: null,
            avatarSrc: null,
            subscription: { code: "free", label: "Free" },
          })
        }
        if (target.endsWith("/api/extension/points/status")) {
          return Response.json({
            billing: { sourceKind: "personal", balancePoints: 10 },
            checkIn: { signedToday: false, currentStreakDays: 0, todayReward: { grantedPoints: 5 } },
          })
        }
        if (target.endsWith("/api/extension/chat/models")) {
          return Response.json(
            { code: "INTERNAL_ERROR", error: "Catalog temporarily unavailable" },
            { status: 500, headers: { "x-request-id": "req-models-500", "x-diagnostic-id": "diag-models-500" } },
          )
        }
        if (target.endsWith("/api/extension/favorite/folders")) {
          return Response.json({ defaultFolderId: null, folders: [] })
        }
        return Response.json({}, { status: 404 })
      })
      const client = new JadenseApiClient({
        baseUrl: "https://jadense.cn",
        token: "jdx_ext_secret",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      })

      await client.getCurrentProfile()
      await client.getPointsStatus()
      await client.listFavoriteFolders()
      await expect(client.getChatModels()).rejects.toMatchObject({
        status: 500,
        code: "INTERNAL_ERROR",
        requestId: "req-models-500",
        diagnosticId: "diag-models-500",
      })

      const records = store.list()
      const byOperation = new Map(records.map(record => [record.context.operation, record]))
      expect(byOperation.has("profile_me")).toBe(true)
      expect(byOperation.has("points_status")).toBe(true)
      expect(byOperation.has("favorite_folders")).toBe(true)
      expect(byOperation.get("chat_models")).toMatchObject({
        category: "error",
        context: expect.objectContaining({
          feature: "account",
          operation: "chat_models",
          requestId: "req-models-500",
          diagnosticId: "diag-models-500",
        }),
        firstError: expect.objectContaining({
          status: 500,
          code: "INTERNAL_ERROR",
        }),
      })
    } finally {
      stopDiagnostics(host)
    }
  })
})
