import { describe, expect, it } from "vitest"

import { defaultByokConfig } from "@/chat/byok-chat"
import {
  clearByokConfig,
  byokModelThinkingEfforts,
  DEFAULT_BYOK_THINKING_EFFORTS,
  deleteByokProvider,
  JADENSE_CHAT_MODEL_PREF_KEY,
  jadenseChatSelectionFromKey,
  jadenseChatSelectionKey,
  PAPER_ANALYSIS_MODEL_PREF_KEY,
  readAiRoute,
  readByokConfig,
  readByokConfigForModel,
  readByokConfigForSelection,
  readByokSettings,
  readJadenseChatSelection,
  readPaperAnalysisModelSelection,
  saveAiRoute,
  saveByokModel,
  saveByokProvider,
  saveJadenseChatSelection,
  savePaperAnalysisModelSelection,
  saveFeatureModelSelection,
  effectiveFeatureModelSelection,
  featureModelSelectionFromKey,
  featureModelState,
  selectByokModel,
} from "./ai-settings"
import type { ZoteroLike } from "./runtime"

function fakeZotero(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    Prefs: {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => values.set(key, value),
      clear: (key: string) => values.delete(key),
    },
  } as ZoteroLike & { values: Map<string, unknown> }
}

describe("AI route settings", () => {
  it("persists routes and Jadense model selections while defaulting malformed values", () => {
    const zotero = fakeZotero()
    expect(readAiRoute(zotero)).toBe("jadense")
    saveAiRoute(zotero, "byok"); expect(readAiRoute(zotero)).toBe("byok")
    zotero.Prefs?.set("extensions.jadenseInZotero.aiRoute", "future-route"); expect(readAiRoute(zotero)).toBe("jadense")
    expect(readJadenseChatSelection(zotero)).toEqual({ kind: "model", modelId: "deepseek-v4-flash-vision-exp" })
    saveJadenseChatSelection(zotero, { kind: "model", modelId: "glm-5" })
    expect(jadenseChatSelectionKey(readJadenseChatSelection(zotero))).toBe("model:glm-5")
    expect(jadenseChatSelectionFromKey("auto")).toEqual({ kind: "model", modelId: "deepseek-v4-flash-vision-exp" })
    zotero.Prefs?.set(JADENSE_CHAT_MODEL_PREF_KEY, '{"kind":"route","routeTier":')
    expect(readJadenseChatSelection(zotero)).toEqual({ kind: "model", modelId: "deepseek-v4-flash-vision-exp" })
  })
})

describe("paper analysis model settings", () => {
  it("inherits global model when absent/corrupt and resolves independent BYOK models without mutating global state", () => {
    const zotero = fakeZotero()
    saveByokProvider(zotero, { id: "one", name: "One", protocol: "openai-chat-completions", baseUrl: "https://one.test/v1", apiKey: "one-key" })
    saveByokModel(zotero, { id: "one-model", providerId: "one", name: "One Model", model: "one-v1", maxOutputTokens: 12_000 })
    saveAiRoute(zotero, "byok")
    zotero.Prefs?.clear(PAPER_ANALYSIS_MODEL_PREF_KEY)
    expect(readPaperAnalysisModelSelection(zotero)).toEqual({ route: "byok", modelId: "one-model" })
    zotero.Prefs?.set(PAPER_ANALYSIS_MODEL_PREF_KEY, '{"route":"byok","modelId":')
    expect(readPaperAnalysisModelSelection(zotero)).toEqual({ route: "byok", modelId: "one-model" })
    saveAiRoute(zotero, "jadense")
    savePaperAnalysisModelSelection(zotero, { route: "byok", modelId: "one-model" })
    expect(readByokConfigForModel(zotero, "one-model")).toEqual({
      protocol: "openai-chat-completions", baseUrl: "https://one.test/v1", apiKey: "one-key", model: "one-v1", maxOutputTokens: 12_000,
    })
    expect(readAiRoute(zotero)).toBe("jadense")
  })

  it("fails closed on stale, incomplete, or blank explicit BYOK model targets", () => {
    const zotero = fakeZotero({
      "extensions.jadenseInZotero.byokConfig": JSON.stringify({
        version: 2, activeProviderId: "ready-provider", activeModelId: "ready-model",
        providers: [
          { id: "incomplete-provider", name: "Incomplete", protocol: "openai-responses", baseUrl: "https://incomplete.test/v1", apiKey: "" },
          { id: "ready-provider", name: "Ready", protocol: "openai-responses", baseUrl: "https://ready.test/v1", apiKey: "ready-key" },
        ],
        models: [
          { id: "missing-key", providerId: "incomplete-provider", name: "Incomplete", model: "configured-model" },
          { id: "missing-model", providerId: "ready-provider", name: "Incomplete", model: "" },
          { id: "ready-model", providerId: "ready-provider", name: "Ready", model: "ready-model" },
        ],
      }),
    })
    expect(readByokConfigForModel(zotero, "deleted-model")).toBeNull()
    expect(readByokConfigForModel(zotero, "missing-key")).toBeNull()
    expect(readByokConfigForModel(zotero, "missing-model")).toBeNull()
    expect(readByokConfig(zotero).model).toBe("ready-model")
    expect(() => savePaperAnalysisModelSelection(fakeZotero(), { route: "byok", modelId: " " })).toThrow()
  })
})

describe("BYOK profile settings", () => {
  it("normalizes BYOK thinking efforts per feature and omits removed custom levels", () => {
    const zotero = fakeZotero()
    saveByokProvider(zotero, { id: "p", name: "P", protocol: "anthropic-messages", baseUrl: "https://provider.test/v1", apiKey: "fixture-key" })
    saveByokModel(zotero, { id: "m", providerId: "p", name: "M", model: "model" })
    expect(byokModelThinkingEfforts(readByokSettings(zotero).models[0])).toEqual([...DEFAULT_BYOK_THINKING_EFFORTS])
    saveFeatureModelSelection(zotero, "chat", { route: "byok", modelId: "m", thinkingEffort: "low" })
    saveFeatureModelSelection(zotero, "translation", { route: "byok", modelId: "m", thinkingEffort: "high" })
    expect(featureModelState(zotero, "chat")).toMatchObject({ config: { thinkingEffort: "low" } })
    expect(featureModelState(zotero, "translation")).toMatchObject({ config: { thinkingEffort: "high" } })
    expect(effectiveFeatureModelSelection(zotero, "chat")).toEqual({ route: "byok", modelId: "m", thinkingEffort: "low" })
    saveByokModel(zotero, { id: "m", providerId: "p", name: "M", model: "model", thinkingEfforts: [" low ", "low", "ultra", "auto", ""] })
    expect(readByokSettings(zotero).models[0].thinkingEfforts).toEqual(["low", "ultra"])
    saveFeatureModelSelection(zotero, "chat", { route: "byok", modelId: "m", thinkingEffort: "ultra" })
    expect(readByokConfigForSelection(zotero, { modelId: "m", thinkingEffort: "ultra" })).toMatchObject({ thinkingEffort: "ultra" })
    saveByokModel(zotero, { id: "m", providerId: "p", name: "M", model: "model", thinkingEfforts: ["low"] })
    expect(featureModelState(zotero, "chat").config).not.toHaveProperty("thinkingEffort")
    saveFeatureModelSelection(zotero, "chat", featureModelSelectionFromKey("byok:m"))
    expect(featureModelState(zotero, "chat").config).not.toHaveProperty("thinkingEffort")
  })

  it("provides defaults, migrates legacy flat configs and normalizes corrupt metadata", () => {
    expect(readByokConfig(fakeZotero())).toEqual(defaultByokConfig())
    const legacy = fakeZotero({
      "extensions.jadenseInZotero.byokConfig": JSON.stringify({
        protocol: "anthropic-messages", baseUrl: "https://gateway.test/v1/", apiKey: " key ", model: " claude ", maxOutputTokens: -1, future: true,
      }),
    })
    expect(readByokConfig(legacy)).toEqual({ protocol: "anthropic-messages", baseUrl: "https://gateway.test/v1", apiKey: "key", model: "claude", maxOutputTokens: 96_000 })
    expect(readByokSettings(legacy).providers[0].id).toBe("default-provider")
  })

  it("manages multiple providers/models, retains blank replacement keys, cascades deletes and clears cleanly", () => {
    const browserPointer = "jadense-login:v1:browser:fixture-device"
    const zotero = fakeZotero({ "extensions.jadenseInZotero.token": browserPointer })
    saveByokProvider(zotero, { id: "one", name: "One", protocol: "openai-chat-completions", baseUrl: "https://one.test/v1", apiKey: "one-key" })
    saveByokModel(zotero, { id: "one-model", providerId: "one", name: "One", model: "one-v1", maxOutputTokens: 128_000 })
    saveByokProvider(zotero, { id: "two", name: "Two", protocol: "anthropic-messages", baseUrl: "https://two.test/v1", apiKey: "two-key" })
    saveByokModel(zotero, { id: "two-model", providerId: "two", name: "Two", model: "two-v1" })
    saveByokProvider(zotero, { id: "one", name: "One edited", protocol: "anthropic-messages", baseUrl: "https://one.test/v2", apiKey: "" })
    selectByokModel(zotero, "one-model")
    expect(readByokConfig(zotero)).toMatchObject({ apiKey: "one-key", baseUrl: "https://one.test/v2", model: "one-v1" })
    deleteByokProvider(zotero, "two")
    expect(readByokSettings(zotero).models.some(model => model.providerId === "two")).toBe(false)
    saveAiRoute(zotero, "byok")
    clearByokConfig(zotero)
    expect(readByokConfig(zotero)).toEqual(defaultByokConfig())
    expect(readAiRoute(zotero)).toBe("byok")
    expect(zotero.values.get("extensions.jadenseInZotero.token")).toBe(browserPointer)
  })
})
