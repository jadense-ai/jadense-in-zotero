// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { OPENAI_CODEX_MODELS_URL, OPENAI_CODEX_RESPONSES_URL, OPENAI_OAUTH_REDIRECT_URI, OPENAI_OAUTH_TOKEN_URL } from "@/chat/openai-subscription"
import { buildFeatureModelSelectOptions, configureModelThinking } from "./ai-model-select"
import {
  effectiveFeatureModelSelection,
  featureModelDescription,
  featureModelSelectionFromKey,
  featureModelSelectionKey,
  featureModelState,
  saveFeatureModelSelection,
} from "./ai-settings"
import { modelRequestBudget } from "./model-budget"
import type { ZoteroLike } from "./runtime"
import { persistSubscriptionCredential, writeSubscriptionProviderState } from "./subscription-credential"
import { createModelSelect } from "./ui/model-select"
import { mountSubscriptionSettings } from "./ui/subscription-settings"

function createHost() {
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
  const idToken = `${Buffer.from('{"alg":"RS256"}').toString("base64url")}.${Buffer.from(JSON.stringify({
    email: "user@example.test",
    "https://api.openai.com/auth": { chatgpt_account_id: "acct_ui", chatgpt_plan_type: "plus" },
  })).toString("base64url")}.sig`
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href === OPENAI_OAUTH_TOKEN_URL) {
      return Response.json({ access_token: "tok-ui", refresh_token: "ref-ui", id_token: idToken, expires_in: 3600 })
    }
    if (href.startsWith(OPENAI_CODEX_MODELS_URL)) {
      return Response.json({
        models: [
          {
            slug: "gpt-5.4",
            display_name: "GPT-5.4",
            visibility: "list",
            supported_in_api: true,
            context_window: 400000,
            max_output_tokens: 128000,
            input_modalities: ["text", "image"],
            default_reasoning_level: "medium",
            supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }],
          },
        ],
      })
    }
    if (href === OPENAI_CODEX_RESPONSES_URL) {
      return new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }
    return new Response("Not Found", { status: 404 })
  }) as unknown as typeof fetch

  class BusyHttpServer {
    registerPathHandler() {}
    start() { throw new Error("busy") }
    stop() {}
    identity = { primaryPort: 1455 }
  }
  const win = {
    crypto: globalThis.crypto,
    fetch: fetchImpl,
    Services: { logins: manager },
    ChromeUtils: {
      importESModule: (path: string) => path.endsWith("/LoginInfo.sys.mjs") ? { nsLoginInfo: Login } : { HttpServer: BusyHttpServer },
    },
  }
  const launchURL = vi.fn()
  const notify = (key: string) => { for (const fn of observers.get(key) ?? []) fn() }
  const host: ZoteroLike & { launchURL: typeof launchURL } = {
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
    launchURL,
  }
  return { host, prefs, fetchImpl, launchURL }
}

describe("Subscription model selector, budget, and Settings UI", () => {
  it("populates synced GPT subscription models into the model selector with logo, thinking levels, and budget", async () => {
    const { host } = createHost()
    await persistSubscriptionCredential(host, "openai", {
      accessToken: "tok-1",
      refreshToken: "ref-1",
      expiresAt: Date.now() + 3_600_000,
      account: { accountId: "acct_1", planType: "plus", email: "user@example.test" },
    })
    writeSubscriptionProviderState(host, "openai", {
      provider: "openai",
      account: { accountId: "acct_1", planType: "plus", email: "user@example.test" },
      models: [
        {
          id: "gpt-5.4",
          provider: "openai",
          name: "GPT-5.4",
          contextWindow: 400_000,
          maxOutputTokens: 128_000,
          capabilities: ["text", "imageInput"],
          thinkingEfforts: ["low", "medium", "high"],
          defaultThinkingEffort: "medium",
        },
      ],
    })

    const key = featureModelSelectionKey({ route: "subscription", provider: "openai", modelId: "gpt-5.4" })
    expect(key).toBe("sub:openai:gpt-5.4")
    expect(featureModelSelectionFromKey(key)).toEqual({ route: "subscription", provider: "openai", modelId: "gpt-5.4" })

    saveFeatureModelSelection(host, "chat", { route: "subscription", provider: "openai", modelId: "gpt-5.4", thinkingEffort: "high" })
    const state = featureModelState(host, "chat")
    expect(state.ready).toBe(true)
    expect(state.route).toBe("subscription")
    expect(state.subscription).toEqual({ provider: "openai", model: "gpt-5.4", modelName: "GPT-5.4", thinkingEffort: "high" })
    expect(featureModelDescription(host, "chat")).toContain("GPT-5.4")

    const options = buildFeatureModelSelectOptions(host, { options: [], defaultSelection: null }, effectiveFeatureModelSelection(host, "chat"), false)
    const subOption = options.find((opt) => opt.value === "sub:openai:gpt-5.4")
    expect(subOption).toBeDefined()
    expect(subOption?.group).toBe("GPT 订阅模型")
    expect(subOption?.meta).toBe("Plus")
    expect(subOption?.iconSrc).toContain("gpt.svg")
    expect(subOption?.description).toContain("400,000")
    expect(subOption?.description).toContain("图片")

    // Thinking effort control exposes the synced reasoning levels.
    const selectHost = document.createElement("div")
    document.body.append(selectHost)
    const select = createModelSelect(selectHost, { ariaLabel: "Chat model" })
    select.setOptions(options, key)
    configureModelThinking(select, host, { options: [], defaultSelection: null }, () => effectiveFeatureModelSelection(host, "chat"), (next) => {
      saveFeatureModelSelection(host, "chat", next)
    })
    expect(selectHost.querySelector(".jdx-model-effort")?.textContent).toBe("高")
    select.destroy()
    selectHost.remove()

    // Request budget uses discovered contextWindow & maxOutputTokens.
    const budget = modelRequestBudget(host, "chat")
    expect(budget.contextWindow).toBe(400_000)
    expect(budget.output).toBe(100_000)
  })

  it("mounts the Subscription settings workspace, connects via manual callback fallback, tests a model, and disconnects", async () => {
    const { host, fetchImpl, launchURL } = createHost()
    const root = document.createElement("div")
    document.body.append(root)
    const onChanged = vi.fn()
    const destroy = mountSubscriptionSettings(root, host, {
      hostKind: "manager",
      fetchImpl: () => fetchImpl,
      onChanged,
    })

    const authorizeBtn = root.querySelector<HTMLButtonElement>("#jadense-manager-sub-authorize")!
    expect(authorizeBtn.textContent).toContain("登录")
    authorizeBtn.click()
    await vi.waitFor(() => expect(launchURL).toHaveBeenCalledTimes(1))

    // Port busy fallback exposes callback input immediately.
    const callbackBox = root.querySelector<HTMLElement>("#jadense-manager-sub-callback-box")!
    expect(callbackBox.hidden).toBe(false)
    const state = new URL(launchURL.mock.calls[0][0]).searchParams.get("state")!
    const callbackInput = root.querySelector<HTMLInputElement>("#jadense-manager-sub-callback-input")!
    callbackInput.value = `${OPENAI_OAUTH_REDIRECT_URI}?code=ui-code&state=${state}`
    root.querySelector<HTMLButtonElement>("#jadense-manager-sub-callback-submit")!.click()

    await vi.waitFor(() => {
      expect(root.querySelector('[data-subscription-model-id="gpt-5.4"]')).not.toBeNull()
    })
    expect(onChanged).toHaveBeenCalled()

    // Connectivity test button probes the synced model.
    root.querySelector<HTMLButtonElement>('[data-test-subscription-model="gpt-5.4"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector("#jadense-manager-sub-models-status")?.getAttribute("data-state")).toBe("success")
    })

    // Disconnect cleans up models and resets state.
    root.querySelector<HTMLButtonElement>("#jadense-manager-sub-disconnect")!.click()
    expect(root.querySelector('[data-subscription-model-id="gpt-5.4"]')).toBeNull()
    expect(root.querySelector<HTMLButtonElement>("#jadense-manager-sub-authorize")?.dataset.authState).toBe("disconnected")

    destroy()
    root.remove()
  })
})
