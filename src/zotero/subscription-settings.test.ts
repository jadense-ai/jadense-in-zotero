// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { OPENAI_CODEX_MODELS_URL, OPENAI_CODEX_RESPONSES_URL, OPENAI_OAUTH_REDIRECT_URI, OPENAI_OAUTH_TOKEN_URL } from "@/chat/openai-subscription"
import { OPENAI_CODEX_USAGE_URL } from "@/chat/openai-subscription-usage"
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
  const simulation = { emptyModels: false, failUsage: false }
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const href = String(url)
    if (href === OPENAI_OAUTH_TOKEN_URL) {
      return Response.json({ access_token: "tok-ui", refresh_token: "ref-ui", id_token: idToken, expires_in: 3600 })
    }
    if (href.startsWith(OPENAI_CODEX_MODELS_URL)) {
      if (simulation.emptyModels) return Response.json({ models: [] })
      return Response.json({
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
        ],
      })
    }
    if (href === OPENAI_CODEX_USAGE_URL) {
      if (simulation.failUsage) return new Response("unavailable", { status: 503 })
      return Response.json({
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 0, limit_window_seconds: 18_000, reset_at: 1_893_456_000 },
          secondary_window: { used_percent: 64, limit_window_seconds: 604_800, reset_at: 1_893_456_000 },
        },
        credits: { has_credits: true, unlimited: false, balance: "12.50" },
      })
    }
    if (href === OPENAI_CODEX_RESPONSES_URL) {
      return new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }
    return new Response("Not Found", { status: 404 })
  })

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
  return { host, prefs, fetchImpl, launchURL, simulation }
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

  it("connects via manual callback, keeps cached models and usage through failures, and disconnects", async () => {
    const { host, fetchImpl, launchURL, simulation } = createHost()
    const root = document.createElement("div")
    document.body.append(root)
    const onChanged = vi.fn()
    const destroy = mountSubscriptionSettings(root, host, {
      hostKind: "manager",
      fetchImpl: () => fetchImpl,
      onChanged,
    })

    const authorizeBtn = root.querySelector<HTMLButtonElement>("#jadense-manager-sub-authorize")!
    const subscriptionSection = root.querySelector("#jadense-manager-sub-subscription-heading")!.closest("section")!
    const modelsSection = root.querySelector("#jadense-manager-sub-models-heading")!.closest("section")!
    expect(authorizeBtn.textContent).toContain("登录")
    expect(authorizeBtn.closest(".jdx-sub-panel-header")).not.toBeNull()
    expect(modelsSection.hidden).toBe(true)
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

    // Quota and model requests are independent and use the response's actual windows.
    const usagePanel = root.querySelector<HTMLElement>("#jadense-manager-sub-usage-panel")!
    expect(subscriptionSection.contains(usagePanel)).toBe(true)
    expect(modelsSection.hidden).toBe(false)
    expect(modelsSection.contains(root.querySelector('[data-subscription-model-id="gpt-5.4"]'))).toBe(true)
    const refreshButtons = ["models", "usage"].map((kind) => root.querySelector<HTMLButtonElement>(`#jadense-manager-sub-refresh-${kind}`)!)
    for (const button of refreshButtons) {
      expect(button.querySelector("svg")).not.toBeNull()
      expect(button.textContent).toBe("")
      expect(button.getAttribute("aria-label")).toBe(button.title)
      expect(button.closest(".jdx-sub-panel-header")).not.toBeNull()
    }
    await vi.waitFor(() => {
      expect(usagePanel.querySelector('[data-subscription-usage-window="primary"]')?.textContent).toContain("0%")
      expect(usagePanel.querySelector('[data-subscription-usage-window="secondary"]')?.textContent).toContain("64%")
      expect(usagePanel.textContent).toContain("12.50")
      expect(usagePanel.querySelector('[role="meter"][aria-valuenow="0"]')).not.toBeNull()
      expect(usagePanel.querySelector('[role="meter"][aria-valuenow="64"]')).not.toBeNull()
    })

    const reopened = document.createElement("div")
    const callsBeforeReopen = fetchImpl.mock.calls.length
    const destroyReopened = mountSubscriptionSettings(reopened, host, { hostKind: "preferences", fetchImpl: () => fetchImpl })
    expect(reopened.querySelector('[data-subscription-model-id="gpt-5.4"]')).not.toBeNull()
    expect(reopened.querySelector('#jadense-in-zotero-sub-usage-panel')?.textContent).toContain("64%")
    expect(fetchImpl).toHaveBeenCalledTimes(callsBeforeReopen)
    destroyReopened()

    simulation.emptyModels = true
    root.querySelector<HTMLButtonElement>("#jadense-manager-sub-refresh-models")!.click()
    await vi.waitFor(() => {
      const modelStatus = root.querySelector("#jadense-manager-sub-models-status")
      expect(modelStatus?.getAttribute("data-state")).toBe("error")
      expect(modelStatus?.textContent).toContain("上次保存")
      expect(root.querySelector('[data-subscription-model-id="gpt-5.4"]')).not.toBeNull()
    })

    simulation.failUsage = true
    root.querySelector<HTMLButtonElement>("#jadense-manager-sub-refresh-usage")!.click()
    await vi.waitFor(() => {
      expect(root.querySelector("#jadense-manager-sub-usage-status")?.getAttribute("data-state")).toBe("error")
      expect(usagePanel.textContent).toContain("64%")
      expect(root.querySelector('[data-subscription-model-id="gpt-5.4"]')).not.toBeNull()
    })

    // Connectivity test button probes the synced model.
    const testButton = root.querySelector<HTMLButtonElement>('[data-test-subscription-model="gpt-5.4"]')!
    expect(testButton.textContent).toBe("")
    expect(testButton.getAttribute("aria-label")).toContain("GPT-5.4")
    testButton.focus()
    testButton.click()
    expect(testButton.getAttribute("aria-disabled")).toBe("true")
    await vi.waitFor(() => {
      expect(root.querySelector("#jadense-manager-sub-models-status")?.getAttribute("data-state")).toBe("success")
      expect(testButton.getAttribute("aria-disabled")).toBe("false")
    })
    expect(document.activeElement).toBe(testButton)

    // Disconnect cleans up models and resets state.
    const disconnectButton = root.querySelector<HTMLButtonElement>("#jadense-manager-sub-disconnect")!
    expect(disconnectButton.closest(".jdx-sub-panel-header")).toBe(authorizeBtn.closest(".jdx-sub-panel-header"))
    expect(disconnectButton.textContent).toBe("")
    expect(document.getElementById(disconnectButton.getAttribute("aria-describedby")!)?.textContent).toContain("本机")
    disconnectButton.focus()
    disconnectButton.click()
    expect(root.querySelector('[data-subscription-model-id="gpt-5.4"]')).toBeNull()
    expect(usagePanel.hidden).toBe(true)
    expect(modelsSection.hidden).toBe(true)
    expect(root.querySelector<HTMLButtonElement>("#jadense-manager-sub-authorize")?.dataset.authState).toBe("disconnected")
    await vi.waitFor(() => expect(document.activeElement).toBe(authorizeBtn))

    destroy()
    root.remove()
  })
})
