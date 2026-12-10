import { browserAccount } from "../../test/browser-account"
/** 功能模型偏好回归：自动跟随、逐功能配置、旧配置迁移与图片追问。 */
import { describe, expect, it } from "vitest"
import { createLocalChatSession } from "@/chat/local-chat-store"
import { buildFeatureModelSelectOptions } from "./ai-model-select"
import {
  AI_FEATURES, AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, FEATURE_MODEL_PREF_KEYS, featureModelState, initializeFeatureModelSelections,
  readAutoFollowChatModel, readFeatureModelSelection, saveAutoFollowChatModel, saveFeatureModelSelection, saveByokModel, saveByokProvider, selectByokModel, deleteByokModel,
} from "./ai-settings"
import { activeAiState, createReaderFigureChatSession } from "./manager-page"
import { initializeAccountConnection, type ZoteroLike } from "./runtime"

function fixture(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries({
    "extensions.jadenseInZotero.token": browserAccount("synthetic-token"),
    "extensions.jadenseInZotero.byokConfig": JSON.stringify({
      version: 2, activeProviderId: "one", activeModelId: "one-model",
      providers: ["one", "two"].map(id => ({ id, name: id, protocol: "openai-chat-completions", baseUrl: `https://${id}.test/v1`, apiKey: `${id}-key` })),
      models: ["one", "two"].map(id => ({ id: `${id}-model`, providerId: id, name: `${id} display`, model: `${id}-api-model` })),
    }),
    [AUTO_FOLLOW_CHAT_MODEL_PREF_KEY]: false,
    ...initial,
  }))
  const zotero: ZoteroLike = { Prefs: { get: key => values.get(key), set: (key, value) => { values.set(key, value) }, clear: key => { values.delete(key) } } }
  return { zotero, values }
}

describe("feature model configuration modes", () => {
  it("follows Chat only for analysis and figure while translation stays independent", () => {
    const { zotero } = fixture({ [AUTO_FOLLOW_CHAT_MODEL_PREF_KEY]: undefined })
    saveFeatureModelSelection(zotero, "chat", { route: "byok", modelId: "two-model" })
    saveFeatureModelSelection(zotero, "translation", { route: "byok", modelId: "one-model" })

    expect(readAutoFollowChatModel(zotero)).toBe(true)
    expect(featureModelState(zotero, "translation")).toMatchObject({ route: "byok", config: { model: "one-api-model" } })

    saveAutoFollowChatModel(zotero, false)
    expect(featureModelState(zotero, "translation")).toMatchObject({ route: "byok", config: { model: "one-api-model" } })
    saveAutoFollowChatModel(zotero, true)
    expect(featureModelState(zotero, "translation")).toMatchObject({ route: "byok", config: { model: "one-api-model" } })
  })

  it("preserves explicit selections and leaves new selections empty until first Jadense connection across all features", () => {
    for (const feature of AI_FEATURES) {
      const selection = { route: "jadense", selection: { kind: "model", modelId: "glm-5.3-flash" } } as const
      expect(readFeatureModelSelection(fixture({ [FEATURE_MODEL_PREF_KEYS[feature]]: JSON.stringify(selection) }).zotero, feature)).toEqual(selection)
      const { zotero, values } = fixture({ "extensions.jadenseInZotero.token": "" })
      expect(readFeatureModelSelection(zotero, feature)).toEqual({ route: "jadense" })
      expect(featureModelState(zotero, feature)).toMatchObject({ ready: false, selection: { route: "jadense" } })
      expect(values.has(FEATURE_MODEL_PREF_KEYS[feature])).toBe(false)
      zotero.Prefs!.set("extensions.jadenseInZotero.token", browserAccount("synthetic-token"))
      initializeAccountConnection(zotero)
      expect(readFeatureModelSelection(zotero, feature)).toEqual({ route: "jadense", selection: { kind: "model", modelId: "deepseek-v4-flash-vision-exp" } })
      expect(featureModelState(zotero, feature).ready).toBe(true)
    }
  })

  it("initializes unconfigured features from first BYOK or Jadense choice without overwriting explicit selections", () => {
    const byokFirst = fixture({ "extensions.jadenseInZotero.token": "", "extensions.jadenseInZotero.byokConfig": "" }).zotero
    saveByokProvider(byokFirst, { id: "provider", name: "Provider", protocol: "openai-chat-completions", baseUrl: "https://provider.test/v1", apiKey: "provider-key" })
    saveByokModel(byokFirst, { id: "first-model", providerId: "provider", name: "First", model: "first" })
    saveByokModel(byokFirst, { id: "second-model", providerId: "provider", name: "Second", model: "second" })
    byokFirst.Prefs!.set("extensions.jadenseInZotero.token", browserAccount("synthetic-token"))
    initializeAccountConnection(byokFirst)
    for (const feature of AI_FEATURES) expect(readFeatureModelSelection(byokFirst, feature)).toEqual({ route: "byok", modelId: "first-model" })

    const jadenseFirst = fixture({ "extensions.jadenseInZotero.token": "", "extensions.jadenseInZotero.byokConfig": "" }).zotero
    jadenseFirst.Prefs!.set("extensions.jadenseInZotero.token", browserAccount("synthetic-token"))
    initializeAccountConnection(jadenseFirst)
    saveByokProvider(jadenseFirst, { id: "provider", name: "Provider", protocol: "openai-chat-completions", baseUrl: "https://provider.test/v1", apiKey: "provider-key" })
    saveByokModel(jadenseFirst, { id: "first-model", providerId: "provider", name: "First", model: "first" })
    for (const feature of AI_FEATURES) expect(readFeatureModelSelection(jadenseFirst, feature).route).toBe("jadense")

    const { zotero, values } = fixture({ "extensions.jadenseInZotero.token": "" })
    saveFeatureModelSelection(zotero, "translation", { route: "byok", modelId: "two-model" })
    zotero.Prefs!.set("extensions.jadenseInZotero.token", browserAccount("synthetic-token"))
    initializeAccountConnection(zotero)
    expect(featureModelState(zotero, "chat", "synthetic-token").ready).toBe(false)
    values.set("extensions.jadenseInZotero.token", "")
    expect(featureModelState(zotero, "chat").ready).toBe(false)
    expect(featureModelState(zotero, "translation").ready).toBe(true)
  })

  it("snapshots legacy BYOK/Chat overrides and migrates legacy auto selections without a catalog", () => {
    const legacyByok = fixture({ "extensions.jadenseInZotero.aiRoute": "byok" }).zotero
    selectByokModel(legacyByok, "two-model")
    for (const feature of AI_FEATURES) expect(readFeatureModelSelection(legacyByok, feature)).toEqual({ route: "byok", modelId: "one-model" })
    deleteByokModel(legacyByok, "one-model")
    expect(featureModelState(legacyByok, "translation")).toMatchObject({ route: "byok", ready: false })

    const legacyChat = fixture({
      "extensions.jadenseInZotero.jadenseChatModel": JSON.stringify({ kind: "model", modelId: "legacy-model" }),
      [FEATURE_MODEL_PREF_KEYS.analysis]: JSON.stringify({ route: "byok", modelId: "two-model" }),
    }).zotero
    const selections = initializeFeatureModelSelections(legacyChat)
    expect(selections.chat).toEqual({ route: "jadense", selection: { kind: "model", modelId: "legacy-model" } })
    expect(selections.figure).toEqual(selections.chat)
    expect(selections.analysis).toEqual({ route: "byok", modelId: "two-model" })

    const autoMigration = fixture({ [FEATURE_MODEL_PREF_KEYS.translation]: JSON.stringify({ route: "jadense", selection: { kind: "auto", future: true }, extra: { modelId: "ignored" } }) }).zotero
    expect(featureModelState(autoMigration, "translation")).toMatchObject({ ready: true, selection: { route: "jadense", selection: { kind: "model", modelId: "deepseek-v4-flash-vision-exp" } } })
    saveFeatureModelSelection(autoMigration, "chat", { route: "byok", modelId: "two-model" })
    expect(buildFeatureModelSelectOptions(autoMigration, { options: [], defaultSelection: null }, readFeatureModelSelection(autoMigration, "chat")).map(option => option.value)).toEqual(["byok:one-model", "byok:two-model"])
  })

  it("keeps each feature independent across save, reload, editor selection, and unrelated model deletion", () => {
    for (const feature of AI_FEATURES.filter(item => item !== "figure")) {
      const { zotero, values } = fixture()
      const before = initializeFeatureModelSelections(zotero)
      saveFeatureModelSelection(zotero, feature, { route: "byok", modelId: "two-model" })
      selectByokModel(zotero, "one-model")
      deleteByokModel(zotero, "one-model")
      const reloaded = fixture(Object.fromEntries(values)).zotero
      expect(featureModelState(reloaded, feature)).toMatchObject({ ready: true, config: { baseUrl: "https://two.test/v1", model: "two-api-model", apiKey: "two-key" } })
      for (const other of AI_FEATURES.filter(other => other !== feature && !(['translation', 'fullTranslation'].includes(feature) && ['translation', 'fullTranslation'].includes(other)))) {
        expect(readFeatureModelSelection(reloaded, other)).toEqual(before[other])
      }
    }
  })

  it("uses Chat for image conversations and keeps migration usable when preference writes fail", () => {
    const failing = fixture({ "extensions.jadenseInZotero.aiRoute": "byok" }).zotero
    failing.Prefs!.set = () => { throw new Error("storage unavailable") }
    expect(featureModelState(failing, "chat")).toMatchObject({ ready: true, config: { model: "one-api-model" } })

    const { zotero } = fixture()
    saveAutoFollowChatModel(zotero, false)
    saveFeatureModelSelection(zotero, "chat", { route: "byok", modelId: "one-model" })
    saveFeatureModelSelection(zotero, "figure", { route: "byok", modelId: "two-model" })
    createReaderFigureChatSession(zotero.Prefs!, {
      kind: "interpretFigure", conversationTarget: "new", itemID: 42, pageIndex: 0,
      image: { dataUrl: "data:image/png;base64,c3ludGhldGlj", mimeType: "image/png" },
    }, "Synthetic paper")
    expect(activeAiState(zotero)).toMatchObject({ route: "byok", config: { model: "one-api-model" } })
    saveFeatureModelSelection(zotero, "chat", { route: "jadense", selection: { kind: "model", modelId: "text-model" } })
    createLocalChatSession(zotero.Prefs!)
    expect(activeAiState(zotero)).toMatchObject({ route: "jadense", selection: { selection: { modelId: "text-model" } } })
  })
})
