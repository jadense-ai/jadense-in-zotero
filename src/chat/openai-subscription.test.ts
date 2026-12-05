import { describe, expect, it, vi } from "vitest"
import {
  buildOpenAiAuthorizeUrl,
  exchangeOpenAiAuthorizationCode,
  fetchOpenAiSubscriptionModels,
  formatSubscriptionPlanLabel,
  normalizeOpenAiSubscriptionModels,
  OPENAI_CODEX_CLIENT_VERSION,
  OPENAI_CODEX_MODELS_URL,
  OPENAI_CODEX_ORIGINATOR,
  OPENAI_OAUTH_CLIENT_ID,
  OPENAI_OAUTH_REDIRECT_URI,
  OPENAI_OAUTH_TOKEN_URL,
  parseOAuthCallbackInput,
  parseOpenAiJwtAccount,
  refreshOpenAiAccessToken,
  SubscriptionAuthError,
} from "./openai-subscription"

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${header}.${body}.sig`
}

describe("OpenAI GPT subscription protocol", () => {
  it("builds the Codex OAuth PKCE authorize URL with required OpenAI parameters", () => {
    const href = buildOpenAiAuthorizeUrl({
      state: "synthetic-state",
      codeChallenge: "synthetic-challenge",
    })
    const url = new URL(href)
    expect(url.origin + url.pathname).toBe("https://auth.openai.com/oauth/authorize")
    expect(url.searchParams.get("response_type")).toBe("code")
    expect(url.searchParams.get("client_id")).toBe(OPENAI_OAUTH_CLIENT_ID)
    expect(url.searchParams.get("redirect_uri")).toBe(OPENAI_OAUTH_REDIRECT_URI)
    expect(url.searchParams.get("scope")).toBe("openid profile email offline_access")
    expect(url.searchParams.get("code_challenge")).toBe("synthetic-challenge")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("id_token_add_organizations")).toBe("true")
    expect(url.searchParams.get("codex_cli_simplified_flow")).toBe("true")
    expect(url.searchParams.get("originator")).toBe(OPENAI_CODEX_ORIGINATOR)
    expect(url.searchParams.get("state")).toBe("synthetic-state")
  })

  it("parses full callback URLs and query strings while enforcing state match", () => {
    expect(parseOAuthCallbackInput("http://localhost:1455/auth/callback?code=abc123&state=st-1", "st-1")).toBe("abc123")
    expect(parseOAuthCallbackInput("?code=xyz&state=st-2", "st-2")).toBe("xyz")
    expect(() => parseOAuthCallbackInput("http://localhost:1455/auth/callback?code=abc&state=wrong", "st-1")).toThrow(SubscriptionAuthError)
    expect(() => parseOAuthCallbackInput("http://localhost:1455/auth/callback?error=access_denied&error_description=User+denied", "st-1")).toThrow("User denied")
    expect(() => parseOAuthCallbackInput("http://localhost:1455/auth/callback?state=st-1", "st-1")).toThrow(SubscriptionAuthError)
  })

  it("extracts ChatGPT account ID, plan type, user ID, and email from JWT claims", () => {
    const idToken = fakeJwt({
      email: "researcher@example.test",
      name: "Demo Researcher",
      sub: "user-sub-1",
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct_demo_plus",
        chatgpt_plan_type: "plus",
        chatgpt_user_id: "user_demo_1",
      },
    })
    expect(parseOpenAiJwtAccount(idToken, undefined)).toEqual({
      accountId: "acct_demo_plus",
      planType: "plus",
      userId: "user_demo_1",
      email: "researcher@example.test",
      name: "Demo Researcher",
    })
    expect(formatSubscriptionPlanLabel("plus")).toBe("Plus")
    expect(formatSubscriptionPlanLabel("pro")).toBe("Pro")
  })

  it("exchanges authorization code and refreshes tokens with form-urlencoded payloads and redaction", async () => {
    const idToken = fakeJwt({
      email: "demo@example.test",
      "https://api.openai.com/auth": { chatgpt_account_id: "acct_123", chatgpt_plan_type: "pro" },
    })
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(OPENAI_OAUTH_TOKEN_URL)
      expect(new Headers(init?.headers).get("content-type")).toBe("application/x-www-form-urlencoded")
      const params = new URLSearchParams(String(init?.body))
      if (params.get("grant_type") === "authorization_code") {
        expect(params.get("client_id")).toBe(OPENAI_OAUTH_CLIENT_ID)
        expect(params.get("code")).toBe("code-1")
        expect(params.get("code_verifier")).toBe("verifier-1")
        expect(params.get("redirect_uri")).toBe(OPENAI_OAUTH_REDIRECT_URI)
        return Response.json({
          access_token: "synthetic-access-1",
          refresh_token: "synthetic-refresh-1",
          id_token: idToken,
          expires_in: 3600,
        })
      }
      if (params.get("refresh_token") === "synthetic-refresh-1") {
        return Response.json({
          access_token: "synthetic-access-2",
          expires_in: 1800,
        })
      }
      return Response.json({ error: "invalid_grant", error_description: "Token revoked for secret-refresh-token" }, { status: 400 })
    }) as unknown as typeof fetch

    const initial = await exchangeOpenAiAuthorizationCode({
      code: "code-1",
      codeVerifier: "verifier-1",
      fetchImpl,
      now: 100_000,
    })
    expect(initial).toMatchObject({
      accessToken: "synthetic-access-1",
      refreshToken: "synthetic-refresh-1",
      expiresAt: 3_700_000,
      account: { accountId: "acct_123", planType: "pro", email: "demo@example.test" },
    })

    const refreshed = await refreshOpenAiAccessToken({
      refreshToken: "synthetic-refresh-1",
      previousAccount: initial.account,
      fetchImpl,
      now: 200_000,
    })
    expect(refreshed.accessToken).toBe("synthetic-access-2")
    expect(refreshed.refreshToken).toBe("synthetic-refresh-1")
    expect(refreshed.account.accountId).toBe("acct_123")

    await expect(
      refreshOpenAiAccessToken({ refreshToken: "secret-refresh-token", fetchImpl }),
    ).rejects.toMatchObject({ permanent: true })
  })

  it("fetches and normalizes Codex backend available models, capabilities, context, and reasoning levels", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(`${OPENAI_CODEX_MODELS_URL}?client_version=${encodeURIComponent(OPENAI_CODEX_CLIENT_VERSION)}`)
      const headers = new Headers(init?.headers)
      expect(headers.get("authorization")).toBe("Bearer synthetic-token")
      expect(headers.get("chatgpt-account-id")).toBe("acct_123")
      expect(headers.get("originator")).toBe(OPENAI_CODEX_ORIGINATOR)
      return Response.json({
        models: [
          {
            slug: "gpt-5.3-codex",
            display_name: "GPT-5.3 Codex",
            description: "Agentic coding model",
            visibility: "list",
            supported_in_api: true,
            priority: 2,
            context_window: 272000,
            max_output_tokens: 128000,
            input_modalities: ["text", "image"],
            default_reasoning_level: "medium",
            supported_reasoning_levels: [
              { effort: "low", description: "Fast" },
              { effort: "medium", description: "Balanced" },
              { effort: "high", description: "Deep" },
              { effort: "xhigh", description: "Maximum" },
            ],
          },
          {
            slug: "gpt-5.4",
            display_name: "GPT-5.4",
            visibility: "list",
            supported_in_api: true,
            priority: 1,
            context_window: 400000,
            input_modalities: ["text", "image"],
            default_reasoning_level: "high",
            supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }],
          },
          {
            slug: "hidden-internal-model",
            display_name: "Hidden",
            visibility: "hide",
            supported_in_api: true,
          },
          {
            slug: "subscription-only-model",
            display_name: "Subscription Only",
            visibility: "list",
            supported_in_api: false,
          },
          { slug: "unlisted-model", visibility: "none", supported_in_api: true },
        ],
      })
    }) as unknown as typeof fetch

    const models = await fetchOpenAiSubscriptionModels({
      accessToken: "synthetic-token",
      accountId: "acct_123",
      fetchImpl,
    })

    expect(models).toEqual([
      {
        id: "gpt-5.4",
        provider: "openai",
        name: "GPT-5.4",
        contextWindow: 400000,
        capabilities: ["text", "imageInput"],
        thinkingEfforts: ["medium", "high"],
        defaultThinkingEffort: "high",
      },
      {
        id: "gpt-5.3-codex",
        provider: "openai",
        name: "GPT-5.3 Codex",
        description: "Agentic coding model",
        contextWindow: 272000,
        maxOutputTokens: 128000,
        capabilities: ["text", "imageInput"],
        thinkingEfforts: ["low", "medium", "high", "xhigh"],
        defaultThinkingEffort: "medium",
      },
      {
        id: "subscription-only-model",
        provider: "openai",
        name: "Subscription Only",
        capabilities: ["text"],
      },
    ])
  })

  it.each([
    { body: "<html>Sign in</html>", message: /unrecognized|无法识别/ },
    { body: JSON.stringify({ unexpected: [] }), message: /unrecognized|无法识别/ },
    { body: JSON.stringify({ models: [] }), message: /no selectable models|未返回可选模型/ },
    { body: JSON.stringify({ models: [{ slug: "hidden", visibility: "hide" }] }), message: /no selectable models|未返回可选模型/ },
  ])("rejects invalid or empty successful catalog responses ($body)", async ({ body, message }) => {
    await expect(fetchOpenAiSubscriptionModels({
      accessToken: "synthetic-token",
      fetchImpl: async () => new Response(body),
    })).rejects.toThrow(message)
  })

  it("handles fallback OpenAI data-array model payloads gracefully", () => {
    const models = normalizeOpenAiSubscriptionModels({
      data: [{ id: "gpt-5-mini" }],
    })
    expect(models).toEqual([
      { id: "gpt-5-mini", provider: "openai", name: "gpt-5-mini", capabilities: ["text"] },
    ])
  })
})
