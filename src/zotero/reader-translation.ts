import { reportProgress, requestError, type RequestProgressListener } from '@/chat/request-feedback'
import { diagnostics } from "./diagnostics"
import { literatureIdentity } from "./document-identity"
/**
 * 阅读器选文翻译运行时。
 * 上游接收本地选区，下游按独立翻译模型生成译文并写入独立翻译历史。
 */
import { ByokResponseError } from "@/chat/byok-chat"
import { createTextModelClient, modelServiceAddress } from "./ai-client"
import { buildTranslationPrompt, normalizeSelectionTranslation } from "@/chat/paper-analysis"
import { normalizeTranslationLanguages, translationLanguageLabel } from "@/chat/translation-languages"
import { JadenseApiError, jadenseModelSubscriptionErrorMessage } from "@/jadense/api"
import {
  appendTranslationRecord,
  type TranslationRecord,
  type TranslationPreferenceStore,
} from "@/chat/translation-history"
import { collectSourceForItem } from "./research-context"
import { featureModelState } from "./ai-settings"
import type { ZoteroLike } from "./runtime"
import { readArticleTranslationLanguages } from "./translation-settings"
import type { ReaderAction } from "./reader-tools"
import { uiText } from "./ui-preferences"
import { recordStarInvitationUse } from "./star-invitation"
import { recordTelemetryError, recordTelemetryFeature, telemetryAiMode } from "./telemetry-runtime"
import { readTranslationInterface } from './translation-interface'
import { translateMachineText } from '@/chat/machine-translation'
import { refreshModelCatalog } from './model-catalog'
import { translationModelBudget, textTokenCost } from './model-budget'
import { capacitySlices } from './translation-chunks'
import { translationScheduler } from '@/chat/translation-queue'

function createId(prefix: string) {
  const random = globalThis.crypto?.randomUUID?.()
  return random ? `${prefix}-${random}` : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`
}

function translationPreferences(zotero: ZoteroLike): TranslationPreferenceStore {
  if (!zotero.Prefs) throw new Error(uiText("当前 Zotero 无法保存本地翻译历史。", "Zotero cannot save local translation history right now."))
  return zotero.Prefs
}

function friendlyTranslationError(error: unknown) {
  const message = error instanceof Error ? error.message : uiText("翻译生成失败，请稍后重试。", "Translation failed. Please try again.")
  const subscriptionIssue = jadenseModelSubscriptionErrorMessage(error)
  if (subscriptionIssue) return subscriptionIssue
  if (error instanceof ByokResponseError && [401, 402, 403].includes(error.status)) return message
  if (error instanceof JadenseApiError && error.code?.toUpperCase() === "POINTS_INSUFFICIENT") {
    return uiText("当前可用积分不足。请前往攻玉学术主页签到领积分或补充积分后重试。", "Insufficient points. Visit the Jadense academic homepage to check in or add points, then try again.")
  }
  return error instanceof JadenseApiError && error.code?.toLowerCase() === "insufficient_scope"
    ? uiText("当前连接缺少翻译所需的对话权限，请在「设置 → 连接攻玉」中重新授权。", "Translation requires Chat access. Authorize your connection again in Settings → Connect Jadense.")
    : message
}

export async function translateReaderSelection(input: {
  zotero: ZoteroLike
  action: ReaderAction
  fetchImpl: typeof fetch
  onProgress?: RequestProgressListener
  signal?: AbortSignal
  onTextDelta?: (text: string) => void
}): Promise<TranslationRecord> {
  const selectedText = input.action.text?.trim() ?? ""
  if (!selectedText) throw new Error(uiText("请先选中要翻译的文字。", "Select the text to translate first."))

  // 新历史必须绑定可复核的物理附件身份，不能把读取失败伪装成只含 itemID 的旧记录。
  const source = await Promise.resolve(
    collectSourceForItem(input.zotero, input.action.itemID, { includeText: false }),
  ).catch(() => null)
  const title = source?.parentItem?.title ?? source?.title
  const citation = source?.citation
  const config = readTranslationInterface(input.zotero, 'selection')
  const configured = config.kind === 'ai' ? featureModelState(input.zotero, 'translation') : null
  if (configured && !configured.ready) throw new Error(configured.issue)
  if (!source || source.kind !== "file" || source.itemID !== input.action.itemID) {
    throw new Error(uiText("无法确认当前 PDF 附件身份；本次翻译未发送，也不会写入历史。", "The current PDF attachment could not be verified. No translation request was sent and no history was saved."))
  }
  if (config.kind === 'ai') await refreshModelCatalog(input.zotero, 'translation', input.fetchImpl)
  const model = config.kind === 'ai' ? featureModelState(input.zotero, 'translation') : null
  if (model && !model.ready) throw new Error(model.issue)
  const languages = normalizeTranslationLanguages(
    "languages" in input.action ? input.action.languages : undefined,
    await readArticleTranslationLanguages(input.zotero, input.action.itemID),
  )

  const id = createId("translation")
  const startedAt = Date.now()
  const telemetryMode = !model ? 'machine' : telemetryAiMode(model.selection.route)
  let translatedText = ""
  try {
    if (!model) {
      translatedText = await translateMachineText({ host: input.zotero, service: config.service, text: selectedText, ...languages, fetchImpl: input.fetchImpl, onText: input.onTextDelta, signal: input.signal })
    } else {
      const budget = translationModelBudget(input.zotero)
      const prompt = (text: string) => buildTranslationPrompt({ text, title, citation, pageLabel: input.action.pageLabel, ...languages })
      const limit = Math.max(1, Math.min(budget.sourceTokens, budget.contextWindow - budget.maxOutputTokens - Math.max(256, Math.ceil(budget.contextWindow * .02)) - textTokenCost(JSON.stringify(prompt(''))) - 64))
      const quoteCost = textTokenCost('""')
      const parts = capacitySlices(selectedText, limit, text => Math.max(0, textTokenCost(JSON.stringify(text)) - quoteCost))
      const results: string[] = []
      for (const [index, part] of parts.entries()) {
      const result = await translationScheduler(input.zotero).run({ address: modelServiceAddress(input.zotero, model), task: id, signal: input.signal, fetchImpl: input.fetchImpl }, async (network, signal) => {
      const client = createTextModelClient(input.zotero, model, { fetchImpl: network, maxOutputTokens: budget.maxOutputTokens })
      return client.send({
        onProgress: input.onProgress, requireComplete: true, maxOutputTokens: budget.maxOutputTokens,
        clientFeature: "translation", clientOperation: "selection_translation",
        clientRequestId: createId("request"),
        conversationId: id,
        taskId: id,
        operationId: parts.length === 1 ? id : `${id}:selection-v1:${index}`,
        signal,
        messages: [{
          id: createId("user"),
          role: "user",
          text: prompt(part.text),
        }],
        onTextDelta: (_delta, accumulatedText) => input.onTextDelta?.([...results, normalizeSelectionTranslation(accumulatedText)].join('\n\n')),
      })
      })
      results.push(normalizeSelectionTranslation(result))
      }
      translatedText = results.join('\n\n')
    }
  } catch (error) { diagnostics()?.record("reader-translation", "operation_error", error);
    const elapsedMs = Date.now() - startedAt
    if ((error instanceof Error && error.name === 'AbortError') || input.signal?.aborted) {
      recordTelemetryFeature(input.zotero, { feature: 'selection_translation', outcome: 'cancelled', mode: telemetryMode, elapsedMs })
      throw error
    }
    recordTelemetryFeature(input.zotero, { feature: 'selection_translation', outcome: 'error', mode: telemetryMode, elapsedMs })
    recordTelemetryError(input.zotero, { feature: 'selection_translation', stage: 'translation', error, elapsedMs })
    throw requestError(friendlyTranslationError(error), error)
  }
  if (!translatedText.trim()) throw new Error(uiText("AI 没有返回可显示的译文。", "The AI did not return a translation."))

  reportProgress(input.onProgress, { stage: 'saving', receivedCharacters: translatedText.length })
  const record = appendTranslationRecord(translationPreferences(input.zotero), {
    id,
    createdAt: new Date().toISOString(),
    source: {
      literature: literatureIdentity(input.zotero, source),
      text: selectedText,
      itemID: input.action.itemID,
      libraryID: source.libraryID,
      itemKey: source.itemKey,
      ...(title ? { title } : {}),
      ...(citation ? { citation } : {}),
      ...(input.action.pageIndex !== undefined ? { pageIndex: input.action.pageIndex } : {}),
      ...(input.action.pageLabel ? { pageLabel: input.action.pageLabel } : {}),
    },
    result: {
      text: translatedText,
      sourceLanguage: translationLanguageLabel(languages.sourceLanguage),
      targetLanguage: translationLanguageLabel(languages.targetLanguage),
    },
  })
  recordStarInvitationUse(input.zotero)
  recordTelemetryFeature(input.zotero, { feature: 'selection_translation', outcome: 'success', mode: telemetryMode, elapsedMs: Date.now() - startedAt })
  return record
}
