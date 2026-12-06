import { describe, expect, it, vi } from "vitest"
import { OPENAI_OAUTH_TOKEN_URL } from "@/chat/openai-subscription"
import { normalizeOpenAiSubscriptionUsage, OPENAI_CODEX_USAGE_URL } from "@/chat/openai-subscription-usage"
import type { ZoteroLike } from "./runtime"
import { disconnectSubscription } from "./subscription-auth"
import { persistSubscriptionCredential, readSubscriptionProviderState, writeSubscriptionProviderState } from "./subscription-credential"
import { readSubscriptionUsage, refreshSubscriptionUsage } from "./subscription-usage"
import { getUiLocale, initializeUiLocale } from "./ui-preferences"

const resetAt = 1_855_000_000

function usageResponse(usedPercent: number) {
  return {
    plan_type: "plus",
    rate_limit: {
      allowed: true,
      limit_reached: false,
      primary_window: { used_percent: usedPercent, limit_window_seconds: 18_000, reset_at: resetAt },
      secondary_window: null,
    },
  }
}

function fixture() {
  const prefs = new Map<string, unknown>()
  const logins = new Map<string, Login>()
  class Login {
    username = ""
    password = ""
    init(_origin: string, _form: unknown, _realm: string, user: string, password: string) {
      this.username = user
      this.password = password
    }
  }
  const win = {
    crypto: globalThis.crypto,
    ChromeUtils: { importESModule: () => ({ nsLoginInfo: Login }) },
    Services: { logins: {
      findLogins: () => [...logins.values()],
      addLoginAsync: async (login: Login) => { logins.set(login.username, login) },
      removeLogin: (login: Login) => { logins.delete(login.username) },
    } },
  }
  const host: ZoteroLike = {
    Prefs: {
      get: (key) => prefs.get(key),
      set: (key, value) => { prefs.set(key, value) },
      clear: (key) => { prefs.delete(key) },
    },
    getMainWindow: () => win as unknown as Window & typeof globalThis,
  }
  const signIn = (id: string) => persistSubscriptionCredential(host, "openai", {
    accessToken: `access-${id}`,
    refreshToken: `refresh-${id}`,
    expiresAt: Date.now() + 3_600_000,
    account: { accountId: `account-${id}`, userId: `user-${id}` },
  })
  return { host, signIn }
}

describe("Codex subscription usage", () => {
  it("preserves zero consumption and uses each returned window's duration and reset time", () => {
    const response = {
      ...usageResponse(0),
      additional_rate_limits: [{
        limit_name: "Extended model",
        metered_feature: "extended",
        rate_limit: { primary_window: null, secondary_window: { used_percent: 100, limit_window_seconds: 604_800, reset_after_seconds: 60 } },
      }],
      credits: { has_credits: false, unlimited: false, balance: "-2.50" },
    }
    const now = resetAt * 1000
    expect(normalizeOpenAiSubscriptionUsage(response, now)).toMatchObject({
      planType: "plus",
      limits: [
        { id: "codex", allowed: true, limitReached: false, windows: [{ kind: "primary", usedPercent: 0, windowSeconds: 18_000, resetsAt: now }] },
        { id: "additional:extended", name: "Extended model", windows: [{ kind: "secondary", usedPercent: 100, windowSeconds: 604_800, resetsAt: now + 60_000 }] },
      ],
      credits: { hasCredits: false, unlimited: false, balance: "-2.50" },
    })
    expect(normalizeOpenAiSubscriptionUsage({ plan_type: "plus", rate_limit: null })).toMatchObject({ limits: [] })
    expect(normalizeOpenAiSubscriptionUsage({ rate_limit: { primary_window: { used_percent: "0" } } })).toBeUndefined()
  })

  it("deduplicates concurrent reads, renews OAuth once on 401, and retains the last good data after an invalid response", async () => {
    const { host, signIn } = fixture()
    const credential = await signIn("first")
    writeSubscriptionProviderState(host, "openai", { provider: "openai", account: credential.account, models: [] })
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: "renewed", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json(usageResponse(25)))
      .mockResolvedValueOnce(new Response("<private response>", { status: 200 }))
    const first = refreshSubscriptionUsage(host, "openai", { fetchImpl })
    expect(refreshSubscriptionUsage(host, "openai", { fetchImpl })).toBe(first)
    expect(readSubscriptionUsage(host, "openai").refreshing).toBe(true)
    const succeeded = await first
    expect(succeeded).toMatchObject({ usage: { limits: [{ windows: [{ usedPercent: 25 }] }] }, refreshing: false })
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([OPENAI_CODEX_USAGE_URL, OPENAI_OAUTH_TOKEN_URL, OPENAI_CODEX_USAGE_URL])
    const firstInit = fetchImpl.mock.calls[0][1]
    expect(firstInit).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" })
    expect(new Headers(firstInit?.headers).get("ChatGPT-Account-ID")).toBe("account-first")
    expect(new Headers(fetchImpl.mock.calls[2][1]?.headers).get("Authorization")).toBe("Bearer renewed")

    const failed = await refreshSubscriptionUsage(host, "openai", { fetchImpl })
    expect(failed.error).toBeTruthy()
    expect(failed.error).not.toContain("private response")
    expect(failed.usage).toEqual(succeeded.usage)
    expect(failed.updatedAt).toBe(succeeded.updatedAt)
    expect(readSubscriptionUsage(host, "openai")).toEqual(failed)
  })

  it("hides the previous account's quota immediately and discards responses from replaced credentials", async () => {
    const { host, signIn } = fixture()
    const credential = await signIn("first")
    writeSubscriptionProviderState(host, "openai", { provider: "openai", account: credential.account, models: [] })
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(usageResponse(17)))
    await refreshSubscriptionUsage(host, "openai", { fetchImpl })
    const staleFetch = vi.fn<typeof fetch>()
    let completeStale!: (response: Response) => void
    staleFetch.mockReturnValue(new Promise((resolve) => { completeStale = resolve }))
    const stale = refreshSubscriptionUsage(host, "openai", { fetchImpl: staleFetch })
    await vi.waitFor(() => expect(staleFetch).toHaveBeenCalledOnce())

    const replacement = await signIn("second")
    expect(readSubscriptionUsage(host, "openai")).toMatchObject({ usage: undefined, refreshing: false })
    writeSubscriptionProviderState(host, "openai", { ...readSubscriptionProviderState(host, "openai"), account: replacement.account })
    expect(readSubscriptionUsage(host, "openai").usage).toBeUndefined()
    fetchImpl.mockResolvedValueOnce(Response.json(usageResponse(36)))
    const current = await refreshSubscriptionUsage(host, "openai", { fetchImpl })
    completeStale(Response.json(usageResponse(93)))
    await stale
    expect(current.usage?.limits[0].windows[0].usedPercent).toBe(36)
    expect(readSubscriptionUsage(host, "openai")).toEqual(current)

    await disconnectSubscription(host, "openai")
    expect(readSubscriptionUsage(host, "openai")).toEqual({ refreshing: false })
    expect(readSubscriptionProviderState(host, "openai").usage).toBeUndefined()
  })

  it("renders a saved failure in the active language after changing the startup locale", async () => {
    const { host, signIn } = fixture()
    await signIn("first")
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    const previousLocale = getUiLocale()
    try {
      initializeUiLocale({ locale: "zh-CN" })
      const failed = await refreshSubscriptionUsage(host, "openai", { fetchImpl })
      expect(failed.error).toContain("失败（503）")
      expect(readSubscriptionProviderState(host, "openai").usage?.error).toEqual({ kind: "http", status: 503 })

      initializeUiLocale({ locale: "en-US" })
      expect(readSubscriptionUsage(host, "openai").error).toBe("Could not load Codex usage (503).")
      expect(fetchImpl).toHaveBeenCalledOnce()
    } finally {
      initializeUiLocale({ locale: previousLocale })
    }
  })
})
