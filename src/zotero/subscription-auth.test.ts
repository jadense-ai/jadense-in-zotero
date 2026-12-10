/** 验证订阅 OAuth 1455 回调、端口占用手动降级、Gecko 密码管理器保存、并发单飞续期与自动读取模型。 */
import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import {
  OPENAI_CODEX_MODELS_URL,
  OPENAI_OAUTH_CALLBACK_PATH,
  OPENAI_OAUTH_CALLBACK_PORT,
  OPENAI_OAUTH_REDIRECT_URI,
  OPENAI_OAUTH_TOKEN_URL,
} from "@/chat/openai-subscription"
import { AI_INITIAL_MODEL_PREF_KEY, type ZoteroLike } from "./runtime"
import {
  authorizeSubscription,
  disconnectSubscription,
  ensureSubscriptionAccessToken,
  readSubscriptionStatus,
  refreshSubscriptionModels,
  submitSubscriptionCallbackUrl,
} from "./subscription-auth"
import {
  readSubscriptionCredential,
  readSubscriptionProviderState,
  SUBSCRIPTION_STATE_PREF_KEY,
  subscriptionCredentialPrefKey,
} from "./subscription-credential"
import { getUiLocale, initializeUiLocale } from "./ui-preferences"

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${header}.${body}.sig`
}

function createFixture(options: { portBusy?: boolean } = {}) {
  const prefs = new Map<string, unknown>()
  const observers = new Map<string, Set<() => void>>()
  class Login {
    username = ""
    password = ""
    init(_origin: string, _form: unknown, _realm: string, user: string, password: string) {
      this.username = user
      this.password = password
    }
  }
  const rows = new Map<string, Login>()
  const manager = {
    findLogins: () => Array.from(rows.values()),
    addLoginAsync: vi.fn(async (login: Login) => { rows.set(login.username, login) }),
    removeLogin: (login: Login) => { rows.delete(login.username) },
  }
  let listener: ((request: unknown, reply: unknown) => void) | undefined
  const stop = vi.fn()
  class HttpServer {
    registerPathHandler(path: string, run: typeof listener) {
      expect(path).toBe(OPENAI_OAUTH_CALLBACK_PATH)
      listener = run
    }
    start(port: number) {
      expect(port).toBe(OPENAI_OAUTH_CALLBACK_PORT)
      if (options.portBusy) throw new Error("NS_ERROR_SOCKET_ADDRESS_IN_USE")
    }
    stop = stop
    identity = { primaryPort: OPENAI_OAUTH_CALLBACK_PORT }
  }

  let tokenRefreshCount = 0
  let modelFetchCount = 0
  let failModelsFirst401 = false
  let accountId = "acct_plus_1"
  let modelPayload: unknown = {
    models: [
      {
        slug: "gpt-5.4",
        display_name: "GPT-5.4",
        visibility: "list",
        supported_in_api: false,
        context_window: 400000,
        max_output_tokens: 128000,
        input_modalities: ["text", "image"],
        default_reasoning_level: "medium",
        supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }],
      },
      {
        slug: "gpt-5.3-codex",
        display_name: "GPT-5.3 Codex",
        visibility: "list",
        supported_in_api: false,
        context_window: 272000,
        input_modalities: ["text"],
        supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }, { effort: "xhigh" }],
      },
    ],
  }

  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url)
    if (href === OPENAI_OAUTH_TOKEN_URL) {
      const idToken = fakeJwt({
        email: "scholar@example.test",
        "https://api.openai.com/auth": {
          chatgpt_account_id: accountId,
          chatgpt_plan_type: "plus",
          chatgpt_user_id: "usr_1",
        },
      })
      const params = new URLSearchParams(String(init?.body))
      if (params.get("grant_type") === "authorization_code") {
        return Response.json({
          access_token: "access-token-initial",
          refresh_token: "refresh-token-1",
          id_token: idToken,
          expires_in: 3600,
        })
      }
      tokenRefreshCount += 1
      return Response.json({
        access_token: `access-token-refreshed-${tokenRefreshCount}`,
        refresh_token: `refresh-token-${tokenRefreshCount + 1}`,
        id_token: idToken,
        expires_in: 3600,
      })
    }
    if (href.startsWith(OPENAI_CODEX_MODELS_URL)) {
      modelFetchCount += 1
      const auth = new Headers(init?.headers).get("authorization")
      if (failModelsFirst401 && auth === "Bearer access-token-initial") {
        failModelsFirst401 = false
        return Response.json({ error: { message: "Expired" } }, { status: 401 })
      }
      return Response.json(modelPayload)
    }
    return new Response("Not Found", { status: 404 })
  }) as unknown as typeof fetch

  const win = {
    crypto: globalThis.crypto,
    fetch: fetchImpl,
    Services: { logins: manager },
    ChromeUtils: {
      importESModule: (path: string) => path.endsWith("/LoginInfo.sys.mjs") ? { nsLoginInfo: Login } : { HttpServer },
    },
  }
  const launch = vi.fn()
  const notify = (key: string) => {
    for (const fn of observers.get(key) ?? []) fn()
  }
  const host: ZoteroLike & { launchURL: typeof launch } = {
    Prefs: {
      get: (key) => prefs.get(key),
      set: (key, value) => { prefs.set(key, value); notify(key) },
      clear: (key) => { prefs.delete(key); notify(key) },
      registerObserver: (key, fn) => {
        const set = observers.get(key) ?? new Set()
        set.add(fn)
        observers.set(key, set)
        return { key, fn }
      },
      unregisterObserver: (id) => {
        const token = id as { key: string; fn: () => void }
        observers.get(token.key)?.delete(token.fn)
      },
    },
    getMainWindow: () => win as unknown as Window & typeof globalThis,
    launchURL: launch,
  }

  const triggerCallback = (query: string, authority = `localhost:${OPENAI_OAUTH_CALLBACK_PORT}`) => {
    const response = { setStatusLine: vi.fn(), setHeader: vi.fn(), write: vi.fn() }
    listener?.({ method: "GET", path: OPENAI_OAUTH_CALLBACK_PATH, queryString: query, getHeader: () => authority }, response)
    return { status: response.setStatusLine.mock.calls[0]?.[1], response }
  }

  return {
    host,
    prefs,
    rows,
    fetchImpl,
    launch,
    stop,
    triggerCallback,
    getRefreshCount: () => tokenRefreshCount,
    getModelFetchCount: () => modelFetchCount,
    setFailModelsFirst401: (value: boolean) => { failModelsFirst401 = value },
    setAccountId: (value: string) => { accountId = value },
    setModelPayload: (value: unknown) => { modelPayload = value },
  }
}

async function completeAuthorization(f: ReturnType<typeof createFixture>, host = f.host) {
  const launchCount = f.launch.mock.calls.length
  const pending = authorizeSubscription(host, "openai")
  await vi.waitFor(() => expect(f.launch).toHaveBeenCalledTimes(launchCount + 1))
  const state = new URL(f.launch.mock.calls[launchCount][0]).searchParams.get("state")!
  submitSubscriptionCallbackUrl(host, "openai", `${OPENAI_OAUTH_REDIRECT_URI}?code=synthetic-code&state=${state}`)
  return pending
}

describe("Zotero GPT subscription authentication and auto model discovery", () => {
  it("completes PKCE loopback auth on localhost:1455, stores tokens in LoginManager, and auto-discovers models", async () => {
    const f = createFixture()
    const pending = authorizeSubscription(f.host, "openai")
    await vi.waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1))

    const statusDuring = readSubscriptionStatus(f.host, "openai")
    expect(statusDuring.state).toBe("pending")
    expect(statusDuring.listenerActive).toBe(true)

    const authUrl = new URL(f.launch.mock.calls[0][0])
    expect(authUrl.searchParams.get("redirect_uri")).toBe(OPENAI_OAUTH_REDIRECT_URI)
    const state = authUrl.searchParams.get("state")!

    expect(f.triggerCallback(`code=bad&state=wrong`).status).toBe(400)
    expect(f.triggerCallback(`code=good&state=${state}`, "evil.invalid:1455").status).toBe(400)

    const { status, response } = f.triggerCallback(`code=synthetic-code&state=${state}`)
    expect(status).toBe(200)
    const html = response.write.mock.calls[0][0] as string
    const css = /<style>([\s\S]+?)<\/style>/.exec(html)?.[1] ?? ""
    const hash = createHash("sha256").update(css).digest("base64")
    expect(response.setHeader).toHaveBeenCalledWith("Content-Security-Policy", expect.stringContaining(`style-src 'sha256-${hash}'`), false)

    const result = await pending
    expect(f.stop).toHaveBeenCalledOnce()
    expect(result.account).toMatchObject({ accountId: "acct_plus_1", planType: "plus", email: "scholar@example.test" })
    expect(result.models.map((m) => m.id)).toEqual(["gpt-5.4", "gpt-5.3-codex"])

    // Tokens stored ONLY in LoginManager, never plaintext in prefs.
    const pointer = String(f.prefs.get(subscriptionCredentialPrefKey("openai")))
    expect(pointer).toMatch(/^jadense-sub-login:v1:openai:/)
    expect(JSON.stringify([...f.prefs.entries()])).not.toContain("access-token-initial")
    expect(JSON.stringify([...f.prefs.entries()])).not.toContain("refresh-token-1")
    expect(readSubscriptionCredential(f.host, "openai")?.accessToken).toBe("access-token-initial")

    // Initial model set on clean profile and models cached for model selectors.
    expect(JSON.parse(String(f.prefs.get(AI_INITIAL_MODEL_PREF_KEY)))).toEqual({
      route: "subscription",
      provider: "openai",
      modelId: "gpt-5.4",
    })
    expect(readSubscriptionProviderState(f.host, "openai").models).toHaveLength(2)

    // Disconnecting removes LoginManager entry and clears synced models.
    await disconnectSubscription(f.host, "openai")
    expect(f.rows.size).toBe(0)
    expect(readSubscriptionStatus(f.host, "openai").state).toBe("disconnected")
    expect(readSubscriptionProviderState(f.host, "openai").models).toEqual([])
  })

  it("falls back to manual callback URL paste when localhost:1455 is occupied", async () => {
    const f = createFixture({ portBusy: true })
    const pending = authorizeSubscription(f.host, "openai")
    await vi.waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1))

    const status = readSubscriptionStatus(f.host, "openai")
    expect(status.state).toBe("pending")
    expect(status.listenerActive).toBe(false)

    const state = new URL(f.launch.mock.calls[0][0]).searchParams.get("state")!
    submitSubscriptionCallbackUrl(f.host, "openai", `${OPENAI_OAUTH_REDIRECT_URI}?code=manual-code&state=${state}`)

    const result = await pending
    expect(result.models.map((m) => m.id)).toEqual(["gpt-5.4", "gpt-5.3-codex"])
    expect(readSubscriptionStatus(f.host, "openai").state).toBe("connected")
  })

  it("deduplicates concurrent token refreshes and retries model fetch once on 401", async () => {
    const f = createFixture({ portBusy: true })
    const pending = authorizeSubscription(f.host, "openai")
    await vi.waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1))
    const state = new URL(f.launch.mock.calls[0][0]).searchParams.get("state")!
    submitSubscriptionCallbackUrl(f.host, "openai", `${OPENAI_OAUTH_REDIRECT_URI}?code=c1&state=${state}`)
    await pending

    // Concurrent forced refresh should issue only ONE /oauth/token call.
    const tokens = await Promise.all([
      ensureSubscriptionAccessToken(f.host, "openai", { forceRefresh: true }),
      ensureSubscriptionAccessToken(f.host, "openai", { forceRefresh: true }),
      ensureSubscriptionAccessToken(f.host, "openai", { forceRefresh: true }),
      ensureSubscriptionAccessToken(f.host, "openai", { forceRefresh: true }),
    ])
    expect(f.getRefreshCount()).toBe(1)
    expect(new Set(tokens.map((t) => t.accessToken))).toEqual(new Set(["access-token-refreshed-1"]))

    // Force an expired initial token scenario to test 401 auto-refresh in refreshSubscriptionModels.
    const f2 = createFixture({ portBusy: true })
    const p2 = authorizeSubscription(f2.host, "openai")
    await vi.waitFor(() => expect(f2.launch).toHaveBeenCalledTimes(1))
    const state2 = new URL(f2.launch.mock.calls[0][0]).searchParams.get("state")!
    submitSubscriptionCallbackUrl(f2.host, "openai", `${OPENAI_OAUTH_REDIRECT_URI}?code=c2&state=${state2}`)
    await p2
    f2.setFailModelsFirst401(true)
    const models = await refreshSubscriptionModels(f2.host, "openai")
    expect(models).toHaveLength(2)
    expect(f2.getRefreshCount()).toBe(1)
  })

  it("reuses a saved catalog across host instances and same-account sign-in until manual refresh", async () => {
    const f = createFixture({ portBusy: true })
    const initial = await completeAuthorization(f)
    const savedAt = readSubscriptionStatus(f.host, "openai").modelsUpdatedAt
    expect(f.getModelFetchCount()).toBe(1)
    expect(savedAt).toBeTruthy()

    const restoredHost = { Prefs: f.host.Prefs, getMainWindow: f.host.getMainWindow, launchURL: f.launch }
    f.setModelPayload({ models: [{ slug: "replacement-model", visibility: "list" }] })
    expect(readSubscriptionStatus(restoredHost, "openai").models).toEqual(initial.models)
    expect((await completeAuthorization(f, restoredHost)).models).toEqual(initial.models)
    expect(readSubscriptionStatus(restoredHost, "openai").modelsUpdatedAt).toBe(savedAt)
    expect(f.getModelFetchCount()).toBe(1)

    const results = await Promise.all([
      refreshSubscriptionModels(restoredHost, "openai"),
      refreshSubscriptionModels(restoredHost, "openai"),
    ])
    expect(results.map(models => models.map(model => model.id))).toEqual([["replacement-model"], ["replacement-model"]])
    expect(f.getModelFetchCount()).toBe(2)
    expect(readSubscriptionStatus(f.host, "openai").models).toEqual(results[0])
  })

  it("retains the last successful catalog and timestamp after an empty manual refresh", async () => {
    const f = createFixture({ portBusy: true })
    const initial = await completeAuthorization(f)
    const savedAt = readSubscriptionStatus(f.host, "openai").modelsUpdatedAt
    f.setModelPayload({ models: [] })

    await expect(refreshSubscriptionModels(f.host, "openai")).rejects.toThrow()
    expect(readSubscriptionStatus(f.host, "openai")).toMatchObject({
      state: "connected",
      models: initial.models,
      modelsUpdatedAt: savedAt,
      modelsError: expect.any(String),
    })
    expect(readSubscriptionStatus(f.host, "openai").modelsError?.trim()).toBeTruthy()
  })

  it("keeps auth connected after an empty initial fetch and ignores legacy empty success timestamps", async () => {
    const f = createFixture({ portBusy: true })
    f.setModelPayload({ models: [] })
    const status = await completeAuthorization(f)
    expect(status).toMatchObject({
      models: [],
      modelsError: expect.any(String),
    })
    expect(status.modelsError?.trim()).toBeTruthy()
    expect(readSubscriptionStatus(f.host, "openai").state).toBe("connected")
    expect(readSubscriptionStatus(f.host, "openai").modelsUpdatedAt).toBeUndefined()

    const raw = JSON.parse(String(f.prefs.get(SUBSCRIPTION_STATE_PREF_KEY)))
    raw.providers.openai.modelsUpdatedAt = "2026-01-01T01:00:00.000Z"
    f.prefs.set(SUBSCRIPTION_STATE_PREF_KEY, JSON.stringify(raw))
    expect(readSubscriptionStatus(f.host, "openai").modelsUpdatedAt).toBeUndefined()
  })

  it("localizes persisted model failures in the restarted interface language", async () => {
    const originalLocale = getUiLocale()
    try {
      initializeUiLocale({ locale: "zh-CN" })
      const f = createFixture({ portBusy: true })
      await completeAuthorization(f)
      const zhErr = await refreshSubscriptionModels(f.host, "openai", {
        fetchImpl: async () => new Response(null, { status: 503 }),
      }).catch(e => e as Error)
      expect(zhErr).toBeInstanceOf(Error)
      expect(zhErr.message).toContain("503")

      const raw = JSON.parse(String(f.prefs.get(SUBSCRIPTION_STATE_PREF_KEY)))
      expect(raw.providers.openai.modelsError).toEqual({ kind: "http", status: 503 })
      const restartedHost = { Prefs: f.host.Prefs, getMainWindow: f.host.getMainWindow, locale: "en-US" }
      initializeUiLocale(restartedHost)
      const enError = readSubscriptionStatus(restartedHost, "openai").modelsError
      expect(enError).toContain("503")
      expect(enError).not.toBe(zhErr.message)

      raw.providers.openai.modelsError = "旧版错误提示"
      f.prefs.set(SUBSCRIPTION_STATE_PREF_KEY, JSON.stringify(raw))
      const legacyFallback = readSubscriptionStatus(restartedHost, "openai").modelsError
      expect(legacyFallback).toBeTruthy()
      expect(legacyFallback).not.toBe("旧版错误提示")
    } finally {
      initializeUiLocale({ locale: originalLocale })
    }
  })

  it("clears the old account catalog and ignores an in-flight refresh after switching accounts", async () => {
    const f = createFixture({ portBusy: true })
    await completeAuthorization(f)
    const oldResponse = Promise.withResolvers<Response>()
    const oldFetch = vi.fn(() => oldResponse.promise)
    const refreshing = refreshSubscriptionModels(f.host, "openai", { fetchImpl: oldFetch })
    await vi.waitFor(() => expect(oldFetch).toHaveBeenCalledOnce())

    const modelsOnPointerChange = vi.fn(() => readSubscriptionProviderState(f.host, "openai").models)
    f.host.Prefs?.registerObserver?.(subscriptionCredentialPrefKey("openai"), modelsOnPointerChange)
    f.setAccountId("acct_other_workspace")
    f.setModelPayload({ models: [] })
    expect(await completeAuthorization(f)).toMatchObject({
      account: { accountId: "acct_other_workspace" },
      models: [],
      modelsError: expect.any(String),
    })
    expect(modelsOnPointerChange).toHaveReturnedWith([])
    const obsolete = expect(refreshing).rejects.toThrow()
    oldResponse.resolve(Response.json({ models: [{ slug: "old-account-model" }] }))
    await obsolete
    expect(readSubscriptionStatus(f.host, "openai")).toMatchObject({
      account: { accountId: "acct_other_workspace" },
      models: [],
    })
    expect(readSubscriptionStatus(f.host, "openai").modelsUpdatedAt).toBeUndefined()
  })

  it("clears the catalog if a renewed token changes the ChatGPT account", async () => {
    const f = createFixture({ portBusy: true })
    await completeAuthorization(f)
    f.setAccountId("acct_other_workspace")

    await expect(ensureSubscriptionAccessToken(f.host, "openai", { forceRefresh: true }))
      .rejects.toThrow()
    expect(readSubscriptionStatus(f.host, "openai")).toMatchObject({
      state: "connected",
      account: { accountId: "acct_other_workspace" },
      models: [],
    })
    expect(f.getModelFetchCount()).toBe(1)
  })
})
