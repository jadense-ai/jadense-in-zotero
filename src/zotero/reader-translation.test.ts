import { browserAccount } from "../../test/browser-account"
import { beforeEach, describe, expect, it, vi } from "vitest"
vi.mock('./model-catalog', async original => ({ ...await original<typeof import('./model-catalog')>(), refreshModelCatalog: async () => {} }))
import { initializeUiLocale } from "./ui-preferences"
import { TRANSLATION_HISTORY_PREF_KEY, readTranslationHistory } from "@/chat/translation-history"
import { defaultByokConfig } from "@/chat/byok-chat"
import { AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, saveAiRoute, saveByokConfig, saveFeatureModelSelection } from "./ai-settings"
import { translateReaderSelection } from "./reader-translation"
import { ARTICLE_TRANSLATION_LANGUAGES_PREF_PREFIX, readArticleTranslationLanguages, writeArticleTranslationLanguages } from "./translation-settings"
import type { ZoteroLike } from "./runtime"
import { saveTranslationInterface, readTranslationInterface, TRANSLATION_INTERFACE_PREF } from './translation-interface'

beforeEach(() => initializeUiLocale({ locale: "zh-CN" }))

const fastSpeed = JSON.stringify({
  "https://jadense.cn/v1": { concurrency: 4, rpm: 60_000, batchTokens: 1600 },
  "https://jadense.test/v1": { concurrency: 4, rpm: 60_000, batchTokens: 1600 },
  "https://provider.test/v1": { concurrency: 4, rpm: 60_000, batchTokens: 1600 },
})

function zoteroWithPreferences(values: Map<string, unknown>, items?: ZoteroLike["Items"]): ZoteroLike {
  if (!values.has(AUTO_FOLLOW_CHAT_MODEL_PREF_KEY)) values.set(AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, false)
  if (!values.has("extensions.jadenseInZotero.translationSpeed")) values.set("extensions.jadenseInZotero.translationSpeed", fastSpeed)
  return { Prefs: { get: (k) => values.get(k), set: (k, v) => values.set(k, v), clear: (k) => values.delete(k) }, ...(items ? { Items: items } : {}) }
}

function readerSourceItems(): NonNullable<ZoteroLike["Items"]> {
  const parent = { id: 3, key: "PAPER003", libraryID: 2, getField: (f: string) => f === "title" ? "Paper title" : "", getCreators: () => [{ firstName: "Ada", lastName: "Lovelace" }] }
  const attachment = { id: 17, key: "PDFKEY17", libraryID: 2, parentID: 3, itemType: "attachment", attachmentContentType: "application/pdf", getField: (f: string) => f === "title" ? "PDF" : "", isAttachment: () => true, isPDFAttachment: () => true }
  return { get: (id) => Number(id) === 17 ? attachment : Number(id) === 3 ? parent : undefined }
}

const sseReply = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })

describe("reader translation runtime", () => {
  it("dispatches selection machine services independently of document AI and normalizes interface prefs", async () => {
    const zotero = zoteroWithPreferences(new Map(), readerSourceItems())
    saveTranslationInterface(zotero, { kind: 'machine', service: 'edge' }, 'selection')
    saveTranslationInterface(zotero, { kind: 'ai', service: 'bing' }, 'document')
    const edgeFetch = vi.fn(async () => Response.json([{ translations: [{ text: '独立选文译文' }] }]))
    expect((await translateReaderSelection({ zotero, fetchImpl: edgeFetch, action: { kind: 'translate', itemID: 17, text: 'Separate.' } })).result.text).toBe('独立选文译文')
    expect(new URL(String(edgeFetch.mock.calls[0][0])).hostname).toBe('edge.microsoft.com')

    const values = new Map<string, unknown>(), gZotero = zoteroWithPreferences(values, readerSourceItems())
    expect(readTranslationInterface(gZotero)).toEqual({ kind: 'ai', service: 'bing' })
    values.set(TRANSLATION_INTERFACE_PREF, JSON.stringify({ kind: 'machine', service: 'google', future: true }))
    expect(readTranslationInterface(gZotero)).toEqual({ kind: 'machine', service: 'google' })
    const gFetch = vi.fn(async () => new Response('<div class="result-container">普通译文</div>'))
    const record = await translateReaderSelection({ zotero: gZotero, fetchImpl: gFetch, action: { kind: 'translate', itemID: 17, text: 'Source.' } })
    expect(record.result.text).toBe('普通译文')
    expect(readTranslationHistory(gZotero.Prefs!).records).toHaveLength(1)
    values.set(TRANSLATION_INTERFACE_PREF, '{broken')
    expect(readTranslationInterface(gZotero)).toEqual({ kind: 'ai', service: 'bing' })
  })

  it("uses isolated AI requests, strips redundant labels, archives history without touching Chat, and respects own Jadense model", async () => {
    const values = new Map<string, unknown>([["extensions.jadenseInZotero.token", browserAccount("test-token")], ["extensions.jadenseInZotero.baseUrl", "https://jadense.test"]])
    const zotero = zoteroWithPreferences(values, readerSourceItems())
    const fetchImpl = vi.fn(async () => sseReply("译文：\n图 8 展示结果。")) as unknown as typeof fetch
    const onTextDelta = vi.fn()

    const record = await translateReaderSelection({ zotero, action: { kind: "translate", itemID: 17, text: "Figure 8.", pageIndex: 2, pageLabel: "3" }, fetchImpl, onTextDelta })
    expect(record).toMatchObject({ source: { itemID: 17, itemKey: "PDFKEY17", title: "Paper title", pageIndex: 2 }, result: { text: "图 8 展示结果。", sourceLanguage: "en", targetLanguage: "zh-CN" } })
    expect(onTextDelta).toHaveBeenLastCalledWith("图 8 展示结果。")
    const body = JSON.parse(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]?.body))
    expect(body).toMatchObject({ model: "deepseek-v4-flash-vision-exp", stream: true })
    expect(body).not.toHaveProperty("modelId"); expect(values.has("extensions.jadenseInZotero.localChatState")).toBe(false)

    for (const selection of [{ kind: "model", modelId: "translation-model" }, { kind: "auto" }] as const) {
      const z2 = zoteroWithPreferences(new Map([["extensions.jadenseInZotero.token", browserAccount("synthetic-token")]]), readerSourceItems())
      saveFeatureModelSelection(z2, "chat", { route: "byok", modelId: "missing-chat-model" })
      saveFeatureModelSelection(z2, "translation", { route: "jadense", selection })
      const f2 = vi.fn(async () => sseReply("译文"))
      await translateReaderSelection({ zotero: z2, fetchImpl: f2, action: { kind: "translate", itemID: 17, text: "Sentence" } })
      expect(JSON.parse(String(f2.mock.calls[0][1]?.body)).model).toBe(selection.kind === "model" ? "translation-model" : "deepseek-v4-flash-vision-exp")
    }
  })

  it("applies article defaults and sentence overrides across Jadense/BYOK and tolerates unreadable article language prefs", async () => {
    for (const route of ["jadense", "byok"] as const) {
      const values = new Map<string, unknown>([["extensions.jadenseInZotero.token", browserAccount("test-token")]])
      const zotero = zoteroWithPreferences(values, readerSourceItems())
      saveAiRoute(zotero, route)
      if (route === "byok") {
        saveByokConfig(zotero, { ...defaultByokConfig(), protocol: "openai-chat-completions", baseUrl: "https://provider.test/v1", apiKey: "fixture-key", model: "fixture-model" })
        saveFeatureModelSelection(zotero, "translation", { route: "byok", modelId: "default-model" })
      }
      await writeArticleTranslationLanguages(zotero, 17, { sourceLanguage: "de", targetLanguage: "ja" })
      const fetchImpl = vi.fn(async () => sseReply("译文"))
      const articleRes = await translateReaderSelection({ zotero, fetchImpl, action: { kind: "translate", itemID: 17, text: "Text" } })
      const sentenceRes = await translateReaderSelection({ zotero, fetchImpl, action: { kind: "translate", itemID: 17, text: "Bonjour", languages: { sourceLanguage: "auto", targetLanguage: "fr" } } })
      expect(articleRes.result).toMatchObject({ sourceLanguage: "de", targetLanguage: "ja" })
      expect(sentenceRes.result).toMatchObject({ sourceLanguage: "auto", targetLanguage: "fr" })
      expect(await readArticleTranslationLanguages(zotero, 17)).toEqual({ sourceLanguage: "de", targetLanguage: "ja" })
    }

    const fallbackVals = new Map<string, unknown>([["extensions.jadenseInZotero.token", browserAccount("test-token")]])
    const fallbackZotero = zoteroWithPreferences(fallbackVals, readerSourceItems())
    fallbackZotero.Prefs!.get = (k) => { if (k.startsWith(ARTICLE_TRANSLATION_LANGUAGES_PREF_PREFIX)) throw new Error("unavailable"); return fallbackVals.get(k) }
    const rec = await translateReaderSelection({ zotero: fallbackZotero, fetchImpl: vi.fn(async () => sseReply("译文")), action: { kind: "translate", itemID: 17, text: "Text" } })
    expect(rec.result).toMatchObject({ sourceLanguage: "en", targetLanguage: "zh-CN" })
  })

  it("blocks blank text, deleted models, missing credentials, and unverifiable attachments before dispatch", async () => {
    const noFetch = vi.fn() as unknown as typeof fetch
    await expect(translateReaderSelection({ zotero: {}, fetchImpl: noFetch, action: { kind: "translate", itemID: 17, text: " " } })).rejects.toThrow()

    const deletedModel = zoteroWithPreferences(new Map([["extensions.jadenseInZotero.token", browserAccount("synthetic-token")]]), readerSourceItems())
    saveFeatureModelSelection(deletedModel, "translation", { route: "byok", modelId: "deleted" })
    await expect(translateReaderSelection({ zotero: deletedModel, fetchImpl: noFetch, action: { kind: "translate", itemID: 17, text: "Sentence" } })).rejects.toThrow()

    await expect(translateReaderSelection({ zotero: zoteroWithPreferences(new Map()), fetchImpl: noFetch, action: { kind: "translate", itemID: 17, text: "Sentence" } })).rejects.toThrow()

    const badAttachment = zoteroWithPreferences(new Map([["extensions.jadenseInZotero.token", browserAccount("test-token")]]), { get: () => undefined })
    await expect(translateReaderSelection({ zotero: badAttachment, fetchImpl: noFetch, action: { kind: "translate", itemID: 17, text: "Sentence" } })).rejects.toThrow()
    expect(noFetch).not.toHaveBeenCalled()
  })

  it("maps structured 403 plan/scope and 402 quota errors without retries or history writes", async () => {
    const messages: string[] = []
    for (const [status, code] of [[403, "AI_MODEL_SELECTION_PLAN_REQUIRED"], [403, "AI_USER_ROUTE_PLAN_REQUIRED"], [403, "insufficient_scope"], [402, "POINTS_INSUFFICIENT"]] as const) {
      const values = new Map<string, unknown>([["extensions.jadenseInZotero.token", browserAccount("test-token")], ["extensions.jadenseInZotero.baseUrl", "https://jadense.test"]])
      const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "request rejected", code }), { status })) as unknown as typeof fetch
      const err = await translateReaderSelection({ zotero: zoteroWithPreferences(values, readerSourceItems()), action: { kind: "translate", itemID: 17, text: "Sentence" }, fetchImpl }).catch(e => e as Error)
      expect(err).toBeInstanceOf(Error)
      expect(err.message).toBeTruthy(); expect(err.message).not.toBe("request rejected")
      expect(fetchImpl).toHaveBeenCalledOnce()
      expect(values.has(TRANSLATION_HISTORY_PREF_KEY)).toBe(false)
      messages.push(err.message)
    }
    expect(messages[2]).not.toBe(messages[3])
  })
})
