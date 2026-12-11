import { settingsPrefs } from "./settings-store"
import { mountByokMigrationStatus, mountSettingsSection, mountSettingsStorageStatus } from "./settings-section"
import { checkJadenseCredential } from "./account-authorization"
import { createJadenseBrandIcon } from "./jadense-brand"
import { disconnectWithStatus, renderAccountButton, resolveConnectionViewState, wireAccountButton } from "./ui/account-connection"
import { createModelSelect } from './ui/model-select'
import { createByokThinkingEditor, type ByokThinkingEditor } from './ui/byok-thinking-editor'
import { createChevron } from './ui/chevron'
import {
  formatByokModelSummary,
  formatByokProtocolLabel,
  handleByokProviderListKeydown,
  placeByokModelEditor,
  readByokModelEditorMode,
  setByokModelEditorMode,
  setByokSecretToggleIcon,
} from './ui/byok-model-editor'
import { wireFeatureSettings } from './feature-settings'
import { diagnostics } from "./diagnostics"
import { wireOCRSettings } from './ocr-settings'
import { wirePreferencesNavigation } from './settings-navigation'
import { mountSubscriptionSettings } from './ui/subscription-settings'
import { allSubscriptionPrefKeys } from './subscription-credential'
/** 原生设置后备入口：共享功能模型偏好，并独立管理攻玉连接与 BYOK 目录。 */
import { getUiLocale, initializeUiLocale, observeDisplayLanguage, observeTheme, readDisplayLanguage, readTheme, saveDisplayLanguage, saveTheme, uiText, wireReadingPreferences } from "./ui-preferences"
import { wireTelemetrySettings } from "./telemetry-settings-ui"
import {
  favoriteFolderOptionLabel,
  readCollectionUploadIncludePdfDefault,
  readConnection,
  readFavoriteFoldersCache,
  refreshFavoriteFoldersCache,
  saveCollectionUploadIncludePdfDefault,
  saveDefaultFolderId,
  type FavoriteFolderOption,
  type FavoriteFoldersRefreshResult,
  type ZoteroLike,
} from "./runtime"
import {
  ByokChatClient,
  BYOK_TEST_MAX_OUTPUT_TOKENS,
  byokEndpoint,
  type ByokConfig,
  type ByokProtocol,
} from "@/chat/byok-chat"
import {
  AI_SETTINGS_FEATURES as AI_FEATURES, AI_MODEL_SETTINGS_PREF_KEY, featureFollowsChat, FEATURE_MODEL_PREF_KEYS, AUTO_FOLLOW_CHAT_MODEL_PREF_KEY,
  effectiveFeatureModelSelection,
  readAutoFollowChatModel,
  featureModelSelectionKey,
  featureModelSelectionFromKey,
  saveFeatureModelSelection,
  saveAutoFollowChatModel,
  type AiFeature,
  clearByokConfig,
  deleteByokModel,
  deleteByokProvider,
  readByokSettings,
  saveByokModel,
  saveByokProvider,
  selectByokModel,
  selectByokProvider,
  type ByokModel,
  type ByokProvider,
} from "./ai-settings"
import { JadenseApiClient, type JadenseChatModelCatalog } from "@/jadense/api"
import { bindModelSelectToast, buildFeatureModelSelectOptions, configureFeatureModelThinking, shouldRefreshModelCatalog } from "./ai-model-select"
import { rememberModelCatalog } from "./model-catalog"
import { createJdxSelect, type JdxSelect } from "./custom-select"
import {
  applyStrings,
  formatRelativeTime,
  maskToken,
  selectPreferencesStrings,
  type PreferencesStrings,
} from "./connection-display"

declare const Zotero: ZoteroLike

const IDS = {
  autoFollowChatModel: "jadense-in-zotero-auto-follow-chat-model",
  connectionStatus: "jadense-in-zotero-connection-status",
  connectionStatusText: "jadense-in-zotero-connection-status-text",
  connectionUpdated: "jadense-in-zotero-connection-updated",
  authorize: "jadense-in-zotero-authorize",
  folderSelect: "jadense-in-zotero-folder-select",
  folderStatus: "jadense-in-zotero-folder-status",
  folderRetry: "jadense-in-zotero-folder-retry",
  includePdf: "jadense-in-zotero-include-pdf",
  disconnect: "jadense-in-zotero-disconnect",
  status: "jadense-in-zotero-status",
  helpSteps: "jadense-in-zotero-help-steps",
  byokProviderSelect: "jadense-in-zotero-byok-provider-select",
  byokProviderName: "jadense-in-zotero-byok-provider-name",
  byokProviderNew: "jadense-in-zotero-byok-provider-new",
  byokProviderDelete: "jadense-in-zotero-byok-provider-delete",
  byokProviderSave: "jadense-in-zotero-byok-provider-save",
  byokProtocol: "jadense-in-zotero-byok-protocol",
  byokBaseUrl: "jadense-in-zotero-byok-base-url",
  byokEndpoint: "jadense-in-zotero-byok-endpoint",
  byokKeyMask: "jadense-in-zotero-byok-key-mask",
  byokKeyInput: "jadense-in-zotero-byok-key-input",
  byokKeyToggle: "jadense-in-zotero-byok-key-toggle",
  byokModelEditor: "jadense-in-zotero-byok-model-editor",
  byokModelSelect: "jadense-in-zotero-byok-model-select",
  byokModelName: "jadense-in-zotero-byok-model-name",
  byokModel: "jadense-in-zotero-byok-model",
  byokContextWindow: "jadense-in-zotero-byok-context-window",
  byokMaxOutputTokens: "jadense-in-zotero-byok-max-output-tokens",
  byokThinkingLevels: "jadense-in-zotero-byok-thinking-levels",
  byokModelNew: "jadense-in-zotero-byok-model-new",
  byokModelCancel: "jadense-in-zotero-byok-model-cancel",
  byokModelDelete: "jadense-in-zotero-byok-model-delete",
  byokProviderStatus: "jadense-in-zotero-byok-provider-status",
  byokStatus: "jadense-in-zotero-byok-status",
  byokClear: "jadense-in-zotero-byok-clear",
  byokTest: "jadense-in-zotero-byok-test",
  byokSave: "jadense-in-zotero-byok-save",
} as const

type ConnectionState = "unconfigured" | "checking" | "connected" | "failed"

type PreferenceElements = {
  featureModels: Record<AiFeature, JdxSelect>
  autoFollowChatModel: HTMLInputElement
  featureModelStatus: HTMLElement
  connectionStatus: HTMLElement
  connectionStatusText: HTMLElement
  connectionUpdated: HTMLElement
  authorize: HTMLButtonElement
  folderSelect: JdxSelect
  folderStatus: HTMLElement
  folderRetry: HTMLButtonElement
  includePdf: HTMLInputElement
  disconnect: HTMLButtonElement
  status: HTMLElement
  helpSteps: HTMLElement
  byokProviderSelect: HTMLElement
  byokProviderName: HTMLInputElement
  byokProviderNew: HTMLButtonElement
  byokProviderDelete: HTMLButtonElement
  byokProviderSave: HTMLButtonElement
  byokProtocol: JdxSelect
  byokBaseUrl: HTMLInputElement
  byokEndpoint: HTMLElement
  byokKeyMask: HTMLElement
  byokKeyInput: HTMLInputElement
  byokKeyToggle: HTMLButtonElement
  byokModelEditor: HTMLElement
  byokModelSelect: HTMLElement
  byokModelName: HTMLInputElement
  byokModel: HTMLInputElement
  byokContextWindow: HTMLInputElement
  byokMaxOutputTokens: HTMLInputElement
  byokThinkingLevels: ByokThinkingEditor
  byokModelNew: HTMLButtonElement
  byokModelCancel: HTMLButtonElement
  byokModelDelete: HTMLButtonElement
  byokProviderStatus: HTMLElement
  byokStatus: HTMLElement
  byokClear: HTMLButtonElement
  byokTest: HTMLButtonElement
  byokSave: HTMLButtonElement
}

function element<T extends HTMLElement>(id: string) {
  const found = document.getElementById(id)
  if (!found) throw new Error(`Missing Jadense preferences element: ${id}`)
  return found as T
}

function readElements(): PreferenceElements {
  const strings = selectPreferencesStrings(getUiLocale())
  const labels = { chat: strings.featureChatLabel, translation: uiText("翻译模型", "Translation model"), fullTranslation: uiText("对照翻译", "Bilingual PDF translation"), analysis: strings.featureAnalysisLabel, figure: strings.featureFigureLabel }
  return {
    featureModels: Object.fromEntries(AI_FEATURES.map(feature => [feature, createModelSelect(element(`jadense-in-zotero-feature-${feature}-model`), { ariaLabel: labels[feature] })])) as Record<AiFeature, JdxSelect>,
    autoFollowChatModel: element<HTMLInputElement>(IDS.autoFollowChatModel),
    featureModelStatus: element("jadense-in-zotero-feature-model-status"),
    connectionStatus: element(IDS.connectionStatus),
    connectionStatusText: element(IDS.connectionStatusText),
    connectionUpdated: element(IDS.connectionUpdated),
    authorize: element<HTMLButtonElement>(IDS.authorize),
    folderSelect: createJdxSelect(element(IDS.folderSelect)),
    folderStatus: element(IDS.folderStatus),
    folderRetry: element<HTMLButtonElement>(IDS.folderRetry),
    includePdf: element<HTMLInputElement>(IDS.includePdf),
    disconnect: element<HTMLButtonElement>(IDS.disconnect),
    status: element(IDS.status),
    helpSteps: element(IDS.helpSteps),
    byokProviderSelect: element(IDS.byokProviderSelect),
    byokProviderName: element<HTMLInputElement>(IDS.byokProviderName),
    byokProviderNew: element<HTMLButtonElement>(IDS.byokProviderNew),
    byokProviderDelete: element<HTMLButtonElement>(IDS.byokProviderDelete),
    byokProviderSave: element<HTMLButtonElement>(IDS.byokProviderSave),
    byokProtocol: createJdxSelect(element(IDS.byokProtocol)),
    byokBaseUrl: element<HTMLInputElement>(IDS.byokBaseUrl),
    byokEndpoint: element(IDS.byokEndpoint),
    byokKeyMask: element(IDS.byokKeyMask),
    byokKeyInput: element<HTMLInputElement>(IDS.byokKeyInput),
    byokKeyToggle: element<HTMLButtonElement>(IDS.byokKeyToggle),
    byokModelEditor: element(IDS.byokModelEditor),
    byokModelSelect: element(IDS.byokModelSelect),
    byokModelName: element<HTMLInputElement>(IDS.byokModelName),
    byokModel: element<HTMLInputElement>(IDS.byokModel),
    byokContextWindow: element<HTMLInputElement>(IDS.byokContextWindow),
    byokMaxOutputTokens: element<HTMLInputElement>(IDS.byokMaxOutputTokens),
    byokThinkingLevels: createByokThinkingEditor(element(IDS.byokThinkingLevels)),
    byokModelNew: element<HTMLButtonElement>(IDS.byokModelNew),
    byokModelCancel: element<HTMLButtonElement>(IDS.byokModelCancel),
    byokModelDelete: element<HTMLButtonElement>(IDS.byokModelDelete),
    byokProviderStatus: element(IDS.byokProviderStatus),
    byokStatus: element(IDS.byokStatus),
    byokClear: element<HTMLButtonElement>(IDS.byokClear),
    byokTest: element<HTMLButtonElement>(IDS.byokTest),
    byokSave: element<HTMLButtonElement>(IDS.byokSave),
  }
}

function setStatus(target: HTMLElement, message: string, kind: "idle" | "error" | "success" = "idle") {
  target.textContent = message
  target.dataset.kind = kind
}

function createByokId(prefix: string) {
  const random = globalThis.crypto?.randomUUID?.()
  return random ? `${prefix}-${random}` : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`
}

function renderConnectionStatus(
  elements: PreferenceElements,
  strings: PreferencesStrings,
  state: ConnectionState,
  fetchedAt = "",
) {
  elements.connectionStatus.dataset.state = state
  elements.connectionStatusText.textContent = state === "connected"
    ? strings.statusConnected
    : state === "checking"
      ? strings.statusChecking
      : state === "failed"
        ? strings.statusFailed
        : strings.statusNotConfigured
  const relative = fetchedAt ? formatRelativeTime(fetchedAt, getUiLocale()) : ""
  elements.connectionUpdated.textContent = relative ? strings.updatedAgo(relative) : ""
}

function renderFolderOptions(
  elements: PreferenceElements,
  strings: PreferencesStrings,
  folders: FavoriteFolderOption[],
  selectedFolderId: string,
) {
  elements.folderSelect.setOptions([
    { value: "", label: strings.folderSelectPlaceholder },
    ...folders.map((folder) => ({ value: folder.id, label: favoriteFolderOptionLabel(folder) })),
  ], selectedFolderId)
  elements.folderSelect.setDisabled(folders.length === 0)
}

function renderHelpSteps(elements: PreferenceElements, strings: PreferencesStrings) {
  elements.helpSteps.replaceChildren(...strings.helpSteps.map((step) => {
    const item = document.createElementNS("http://www.w3.org/1999/xhtml", "li")
    item.textContent = step
    return item
  }))
}

function applyRefreshResult(
  elements: PreferenceElements,
  strings: PreferencesStrings,
  result: FavoriteFoldersRefreshResult,
) {
  if (result.reason === "no-token") {
    renderConnectionStatus(elements, strings, "unconfigured")
    renderFolderOptions(elements, strings, [], "")
    setStatus(elements.folderStatus, strings.folderEmpty)
    elements.folderRetry.hidden = true
    return
  }

  renderFolderOptions(elements, strings, result.folders, result.selectedFolderId)
  if (result.ok) {
    renderConnectionStatus(elements, strings, "connected", result.fetchedAt)
    setStatus(elements.folderStatus, result.folders.length === 0 ? strings.folderEmpty : "")
    elements.folderRetry.hidden = true
  } else {
    setStatus(elements.folderStatus, result.message, "error")
    elements.folderRetry.hidden = false
  }
}

async function refreshFolders(elements: PreferenceElements, strings: PreferencesStrings) {
  elements.folderSelect.setDisabled(true)
  elements.folderRetry.hidden = true
  setStatus(elements.folderStatus, strings.folderLoading)
  const snapshot = readConnection(Zotero)
  const result = await refreshFavoriteFoldersCache(Zotero)
  const isCurrent = () => !preferencesDisposed && readConnection(Zotero).token === snapshot.token && readConnection(Zotero).baseUrl === snapshot.baseUrl
  if (!isCurrent()) return
  applyRefreshResult(elements, strings, result)
  if (result.httpStatus === 401) {
    const credential = await checkJadenseCredential(snapshot)
    if (credential === "invalid" && isCurrent()) renderConnectionStatus(elements, strings, "failed")
  }
}

const BYOK_PROTOCOL_OPTIONS: Array<{ value: ByokProtocol; label: string }> = [
  { value: "openai-chat-completions", label: "OpenAI Chat Completion" },
  { value: "anthropic-messages", label: "Anthropic Messages" },
  { value: "openai-responses", label: "OpenAI Responses" },
]

function currentByokProtocol(elements: PreferenceElements): ByokProtocol {
  const value = elements.byokProtocol.getValue()
  return BYOK_PROTOCOL_OPTIONS.some((option) => option.value === value)
    ? value as ByokProtocol
    : "openai-chat-completions"
}

function updateByokEndpoint(elements: PreferenceElements) {
  const baseUrl = elements.byokBaseUrl.value.trim()
  elements.byokEndpoint.textContent = baseUrl
    ? byokEndpoint(currentByokProtocol(elements), baseUrl)
    : uiText("填写基础地址后显示请求地址", "Enter a base URL to preview the request URL")
}

function createHtmlElement<T extends HTMLElement>(tagName: string) {
  return document.createElementNS("http://www.w3.org/1999/xhtml", tagName) as T
}

function renderByokProviderList(target: HTMLElement, providers: ByokProvider[], allModels: ByokModel[], activeProviderId: string) {
  target.replaceChildren(...providers.map((provider) => {
    const button = createHtmlElement<HTMLButtonElement>("button")
    button.type = "button"
    button.role = "option"
    button.dataset.providerId = provider.id
    button.setAttribute("aria-selected", String(provider.id === activeProviderId))
    const head = createHtmlElement("span")
    head.className = "jdx-byok-provider-head"
    const name = createHtmlElement("strong")
    name.textContent = provider.name
    head.append(name)
    const count = allModels.filter((model) => model.providerId === provider.id).length
    const incomplete = !provider.baseUrl.trim() || !provider.apiKey.trim()
    if (incomplete || count > 0) {
      const badge = createHtmlElement("span")
      badge.className = "jdx-byok-provider-badge"
      badge.textContent = incomplete ? uiText("待配置", "Setup") : String(count)
      head.append(badge)
    }
    const meta = createHtmlElement("small")
    const countText = uiText(`${count} 个模型`, `${count} ${count === 1 ? "model" : "models"}`)
    meta.textContent = `${formatByokProtocolLabel(provider.protocol)} · ${countText}`
    button.append(head, meta)
    return button
  }))
}

function renderByokModelList(target: HTMLElement, models: ByokModel[], activeModelId: string, editModelId: string, isNewMode: boolean, strings: PreferencesStrings) {
  if (!models.length) {
    if (isNewMode) {
      target.replaceChildren()
      return
    }
    const empty = createHtmlElement<HTMLParagraphElement>("p")
    empty.className = "jdx-byok-empty-state"
    empty.textContent = uiText("尚未添加模型；点击上方「添加模型」开始配置。", "No models added yet. Choose Add model above to create one.")
    target.replaceChildren(empty)
    return
  }
  target.replaceChildren(...models.map((model) => {
    const button = createHtmlElement<HTMLButtonElement>("button")
    button.type = "button"
    button.className = "jdx-pref-model-item"
    button.dataset.modelId = model.id
    button.setAttribute("aria-current", String(model.id === activeModelId))
    button.setAttribute("aria-expanded", String(model.id === editModelId))
    button.setAttribute("aria-controls", IDS.byokModelEditor)
    const main = createHtmlElement("span")
    main.className = "jdx-byok-model-row-main"
    const name = createHtmlElement("strong")
    name.className = "jdx-pref-model-item-name"
    name.textContent = model.name
    const meta = createHtmlElement("small")
    meta.className = "jdx-pref-model-item-meta"
    meta.textContent = formatByokModelSummary(model, strings.byokModelEmpty)
    main.append(name, meta)
    button.append(main, createChevron(document, "jdx-byok-model-chevron", "down", 16))
    return button
  }))
}

let featureModelCatalog: JadenseChatModelCatalog = { options: [], defaultSelection: null }
let featureCatalogGeneration = 0
let featureCatalogUpdatedAt = 0
let featureCatalogIdentity = ""
let featureCatalogLoadingIdentity = ""
let featureCatalogController: AbortController | undefined
let preferencesDisposed = false

function renderFeatureModels(elements: PreferenceElements) {
  const autoFollow = readAutoFollowChatModel(Zotero)
  for (const note of Array.from(document.querySelectorAll<HTMLElement>("[data-model-follow]"))) note.hidden = !autoFollow
  elements.autoFollowChatModel.checked = autoFollow
  for (const feature of AI_FEATURES) {
    const selection = effectiveFeatureModelSelection(Zotero, feature)
    elements.featureModels[feature].setOptions(buildFeatureModelSelectOptions(Zotero, featureModelCatalog, selection, !getUiLocale()?.toLowerCase().startsWith("zh")), featureModelSelectionKey(selection))
    elements.featureModels[feature].setDisabled(featureFollowsChat(Zotero, feature))
    configureFeatureModelThinking(elements.featureModels[feature], Zotero, feature, featureModelCatalog)
  }
}

/** 目录只用于展示；加载失败保留已有选择与 BYOK，旧账号响应不得污染新连接。 */
async function refreshFeatureModelCatalog(elements: PreferenceElements) {
  const strings = selectPreferencesStrings(getUiLocale())
  const connection = readConnection(Zotero)
  const generation = ++featureCatalogGeneration
  featureCatalogController?.abort()
  const identity = `${connection.baseUrl}\n${connection.token}`
  featureCatalogLoadingIdentity = identity
  if (identity !== featureCatalogIdentity) { featureModelCatalog = { options: [], defaultSelection: null }; featureCatalogUpdatedAt = 0; featureCatalogIdentity = identity }
  renderFeatureModels(elements)
  if (!connection.token) {
    featureCatalogLoadingIdentity = ""
    setStatus(elements.featureModelStatus, strings.featureModelConnect)
    return
  }
  setStatus(elements.featureModelStatus, strings.featureModelLoading)
  const controller = new AbortController()
  featureCatalogController = controller
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const ownerWindow = Zotero.getMainWindow?.()
    const catalog = await new JadenseApiClient({ ...connection, fetchImpl: ownerWindow?.fetch.bind(ownerWindow) }).getChatModels(controller.signal)
    if (preferencesDisposed || generation !== featureCatalogGeneration) return
    featureModelCatalog = catalog
    rememberModelCatalog(Zotero, catalog)
    featureCatalogUpdatedAt = Date.now()
    setStatus(elements.featureModelStatus, strings.featureModelReady)
  } catch {
    if (preferencesDisposed || generation !== featureCatalogGeneration) return
    setStatus(elements.featureModelStatus, strings.featureModelUnavailable)
  } finally {
    clearTimeout(timeout)
    if (featureCatalogController === controller) featureCatalogController = undefined
    if (!preferencesDisposed && generation === featureCatalogGeneration) { featureCatalogLoadingIdentity = ""; renderFeatureModels(elements) }
  }
}

function renderByokConfig(elements: PreferenceElements, strings: PreferencesStrings) {
  renderFeatureModels(elements)
  const settings = readByokSettings(Zotero)
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId) ?? settings.providers[0]
  const models = settings.models.filter((model) => model.providerId === provider.id)
  let mode = readByokModelEditorMode(elements.byokModelEditor)
  const editModelId = mode && mode.kind === "edit" ? mode.modelId : ""
  const model = editModelId ? models.find((item) => item.id === editModelId) : undefined
  if (mode?.kind === "edit" && !model) {
    setByokModelEditorMode(elements.byokModelEditor, null)
    mode = null
  }
  renderByokProviderList(elements.byokProviderSelect, settings.providers, settings.models, provider.id)
  elements.byokProviderName.value = provider.name
  elements.byokProtocol.setOptions(BYOK_PROTOCOL_OPTIONS, provider.protocol)
  elements.byokBaseUrl.value = provider.baseUrl
  elements.byokKeyInput.value = provider.apiKey
  elements.byokKeyInput.type = "password"
  elements.byokKeyInput.placeholder = strings.byokKeyPlaceholder
  elements.byokKeyToggle.setAttribute("aria-pressed", "false")
  elements.byokKeyToggle.setAttribute("aria-label", strings.byokShowKey)
  elements.byokKeyToggle.title = strings.byokShowKey
  setByokSecretToggleIcon(elements.byokKeyToggle, false)
  elements.byokKeyMask.textContent = provider.apiKey ? maskToken(provider.apiKey) : strings.tokenNotConfigured
  elements.byokKeyMask.dataset.empty = String(!provider.apiKey)
  renderByokModelList(elements.byokModelSelect, models, settings.activeModelId, editModelId, mode?.kind === "new", strings)
  elements.byokModelName.value = mode?.kind === "edit" ? model?.name ?? "" : ""
  elements.byokModel.value = mode?.kind === "edit" ? model?.model ?? "" : ""
  elements.byokModel.placeholder = strings.byokModelPlaceholder
  elements.byokContextWindow.value = mode?.kind === "edit" && model?.contextWindow ? String(model.contextWindow) : ""
  elements.byokMaxOutputTokens.value = String(mode?.kind === "edit" ? model?.maxOutputTokens ?? 96_000 : 96_000)
  elements.byokThinkingLevels.setValues(mode?.kind === "edit" ? model?.thinkingEfforts : undefined)
  elements.byokModelEditor.setAttribute("aria-label", mode?.kind === "new" ? uiText("添加模型", "Add model") : strings.byokModelEditorTitle)
  placeByokModelEditor(elements.byokModelEditor, elements.byokModelSelect, mode)
  elements.byokModelDelete.hidden = mode?.kind !== "edit"
  elements.byokModelDelete.disabled = !model
  elements.byokTest.disabled = !mode
  elements.byokSave.disabled = !mode
  updateByokEndpoint(elements)
}

function byokProviderDraft(elements: PreferenceElements): ByokProvider {
  const settings = readByokSettings(Zotero)
  const stored = settings.providers.find((provider) => provider.id === settings.activeProviderId) ?? settings.providers[0]
  return {
    id: stored.id,
    name: elements.byokProviderName.value.trim() || uiText("自定义提供商", "Custom provider"),
    protocol: currentByokProtocol(elements),
    baseUrl: elements.byokBaseUrl.value,
    apiKey: elements.byokKeyInput.value.trim() || stored.apiKey,
  }
}

function byokModelDraft(elements: PreferenceElements, modelId = ""): ByokModel {
  const settings = readByokSettings(Zotero)
  const stored = settings.models.find((model) => model.id === modelId)
  const contextWindow = Number(elements.byokContextWindow.value)
  const maxOutputTokens = Number(elements.byokMaxOutputTokens.value)
  const thinkingEfforts = elements.byokThinkingLevels.getValues()
  return {
    id: stored?.id ?? createByokId("byok-model"),
    providerId: settings.activeProviderId,
    name: elements.byokModelName.value.trim() || elements.byokModel.value.trim() || uiText("未命名模型", "Untitled model"),
    model: elements.byokModel.value,
    ...(Number.isSafeInteger(contextWindow) && contextWindow > 0 ? { contextWindow } : {}),
    ...(Number.isSafeInteger(maxOutputTokens) && maxOutputTokens > 0 ? { maxOutputTokens } : {}),
    ...(thinkingEfforts ? { thinkingEfforts } : {}),
  }
}

function byokDraft(elements: PreferenceElements): ByokConfig {
  const provider = byokProviderDraft(elements)
  return {
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    model: elements.byokModel.value,
    maxOutputTokens: Number(elements.byokMaxOutputTokens.value),
  }
}

async function testByokDraft(elements: PreferenceElements, strings: PreferencesStrings) {
  elements.byokTest.disabled = true
  setStatus(elements.byokStatus, strings.byokTesting)
  try {
    const ownerWindow = document.defaultView
    const fetchImpl = ownerWindow?.fetch.bind(ownerWindow)
    const client = new ByokChatClient({ config: { ...byokDraft(elements), maxOutputTokens: BYOK_TEST_MAX_OUTPUT_TOKENS }, fetchImpl })
    await client.send({
      clientRequestId: `byok-test-${Date.now()}`,
      conversationId: "byok-configuration-test",
      messages: [{ id: "byok-test", role: "user", text: "Reply with OK." }],
      acceptTruncated: true,
    })
    setStatus(elements.byokStatus, strings.byokTestSucceeded, "success")
  } catch (error) {
    diagnostics()?.record("preferences", "operation_error", error)
    setStatus(elements.byokStatus, error instanceof Error ? error.message : strings.unexpectedError, "error")
  } finally {
    elements.byokTest.disabled = false
  }
}

export function initJadensePreferencesPage() {
  const root = document.getElementById("jadense-in-zotero-preferences-pane")
  if (!root || root.hasAttribute("data-jadense-initialized")) return
  root.setAttribute("data-jadense-initialized", "initializing")
  preferencesDisposed = false
  const stops: Array<() => void> = []
  const cleanup = () => {
    if (preferencesDisposed) return
    preferencesDisposed = true
    featureCatalogGeneration++
    featureCatalogController?.abort()
    featureCatalogController = undefined
    root.removeEventListener('unload', cleanup)
    root.ownerDocument.defaultView?.removeEventListener('unload', cleanup)
    document.removeEventListener('load', initializeInsertedPane, true)
    document.removeEventListener('showing', initializeInsertedPane, true)
    for (const stop of stops.reverse()) {
      try { stop() } catch { /* 单个可选控件清理失败不留下其他跨窗监听。 */ }
    }
  }
  // Zotero 在根节点 unload 后立即销毁 pane 沙箱；窗口 unload 和节点观察均已太迟。
  root.addEventListener('unload', cleanup, { once: true })
  root.ownerDocument.defaultView?.addEventListener('unload', cleanup, { once: true })
  try {
    mountJadensePreferencesPage(root, stop => stops.push(stop))
    root.setAttribute('data-jadense-initialized', 'true')
  } catch (error) {
    cleanup()
    root.removeAttribute('data-jadense-initialized')
    diagnostics()?.record('preferences', 'initialization_error', error)
    const status = createHtmlElement('p')
    status.className = 'jdx-pref-status'; status.setAttribute('role', 'status'); status.dataset.kind = 'error'
    status.textContent = uiText('设置未能完整载入，请关闭此窗口后重新打开。', 'Settings could not finish loading. Close this window and open it again.')
    root.prepend(status)
  }
}

/** 按创建顺序登记控件清理，初始化中途失败也不会遗留已注册的监听。 */
function mountJadensePreferencesPage(root: HTMLElement, own: (stop: () => void) => void) {
  initializeUiLocale(Zotero)
  diagnostics(Zotero)
  root.setAttribute("lang", getUiLocale())
  const strings = selectPreferencesStrings(getUiLocale())
  applyStrings(root, strings)
  if (!getUiLocale().toLowerCase().startsWith("zh")) for (const node of Array.from(root.querySelectorAll<HTMLElement>("[data-ui-en]"))) node.textContent = node.dataset.uiEn || node.textContent
  const navigation = wirePreferencesNavigation(root)
  own(navigation.destroy)
  const language = createJdxSelect(element("jadense-in-zotero-display-language"), { ariaLabel: strings.displayLanguageLabel })
  own(() => language.destroy())
  const languageOptions = [{ value: "system", label: strings.followZotero }, { value: "zh-CN", label: "简体中文" }, { value: "en-US", label: "English" }]
  const stopLanguage = observeDisplayLanguage(Zotero, value => language.setOptions(languageOptions, value))
  own(stopLanguage)
  const theme = createJdxSelect(element("jadense-in-zotero-theme"), { ariaLabel: strings.themeLabel })
  own(() => theme.destroy())
  const themeOptions = [{ value: "system", label: strings.followZotero }, { value: "light", label: strings.lightTheme }, { value: "dark", label: strings.darkTheme }]
  const generalStatus = element("jadense-in-zotero-general-status")
  own(mountSettingsStorageStatus(Zotero, root))
  own(mountByokMigrationStatus(Zotero, root.querySelector('[data-settings-section="byok"]')))
  own(mountSettingsSection(root.querySelector('[data-settings-section="ocr"]'), 'ocr_settings_mount',
    (section, rollback) => wireOCRSettings(Zotero, section, rollback)))
  const featuresRoot = root.querySelector<HTMLElement>('[data-settings-section="features"]')!
  const ocrRoot = root.querySelector<HTMLElement>('[data-settings-section="ocr"]')!
  const stopFeatures = wireFeatureSettings(Zotero, featuresRoot, ocrRoot, ocr => {
    navigation.select(ocr ? 'ocr' : 'features')
    root.scrollIntoView({ block: 'start' })
  })
  own(stopFeatures)
  const stopReading = wireReadingPreferences(Zotero, root.querySelector<HTMLElement>('[data-settings-section="general"]')!)
  own(stopReading)
  const stopTelemetry = wireTelemetrySettings(Zotero, root.querySelector<HTMLElement>('[data-settings-section="general"]')!)
  own(stopTelemetry)
  const stopTheme = observeTheme(Zotero, root, () => theme.setOptions(themeOptions, readTheme(Zotero)))
  own(stopTheme)
  // Zotero 卸载 pane 时也会移除根节点，不让跨窗口主题 observer 引用旧 UI。
  let removalObserver: MutationObserver | null = null
  try {
    removalObserver = new MutationObserver(() => { if (!root.isConnected) root.dispatchEvent(new Event('unload')) })
    removalObserver.observe(root.ownerDocument, { childList: true, subtree: true })
    own(() => removalObserver?.disconnect())
  } catch { /* 旧宿主缺少节点观察能力时仍可使用设置，窗口卸载负责清理。 */ }
  language.onChange(async value => {
    const saved = await saveDisplayLanguage(Zotero, value)
    if (!saved) language.setOptions(languageOptions, readDisplayLanguage(Zotero))
    setStatus(generalStatus, saved ? strings.languageSaved : strings.preferenceSaveFailed, saved ? "success" : "error")
  })
  theme.onChange(async value => {
    const saved = await saveTheme(Zotero, value)
    theme.setOptions(themeOptions, readTheme(Zotero))
    setStatus(generalStatus, saved ? strings.optionSaved : strings.preferenceSaveFailed, saved ? "success" : "error")
  })

  const elements = readElements()
  own(() => {
    Object.values(elements.featureModels).forEach(select => select.destroy())
    elements.folderSelect.destroy(); elements.byokProtocol.destroy()
    elements.byokThinkingLevels.destroy()
  })
  own(mountSettingsSection(root.querySelector('[data-settings-section="subscription"]'), 'subscription_settings_mount',
    (section, rollback) => mountSubscriptionSettings(section, Zotero, {
      hostKind: "preferences",
      onChanged: () => renderFeatureModels(elements),
    }, rollback)))
  for (const select of Object.values(elements.featureModels)) {
    bindModelSelectToast(select)
    select.onOpen(() => {
      const connection = readConnection(Zotero)
      if (shouldRefreshModelCatalog(featureCatalogUpdatedAt) && connection.token && featureCatalogLoadingIdentity !== `${connection.baseUrl}\n${connection.token}`) void refreshFeatureModelCatalog(elements)
    })
  }
  const modelObservers: unknown[] = []
  const subscriptionKeys = new Set(allSubscriptionPrefKeys())
  for (const key of [AI_MODEL_SETTINGS_PREF_KEY, ...Object.values(FEATURE_MODEL_PREF_KEYS), AUTO_FOLLOW_CHAT_MODEL_PREF_KEY, 'extensions.jadenseInZotero.byokConfig', ...allSubscriptionPrefKeys()]) {
    try { const id = settingsPrefs(Zotero)?.registerObserver?.(key, () => renderFeatureModels(elements), key === AI_MODEL_SETTINGS_PREF_KEY || subscriptionKeys.has(key)); if (id !== undefined) modelObservers.push(id) } catch { /* 可选跨窗显示。 */ }
  }
  own(() => modelObservers.forEach(id => settingsPrefs(Zotero)?.unregisterObserver?.(id)))
  renderHelpSteps(elements, strings)
  const prefBrandSlot = document.getElementById("jadense-in-zotero-brand-slot")
  if (prefBrandSlot && prefBrandSlot.childElementCount === 0) {
    prefBrandSlot.append(createJadenseBrandIcon(document, { size: 22 }))
  }
  const syncPrefConnectionControls = () => {
    renderAccountButton(elements.authorize, Zotero, { primaryClass: "jdx-pref-primary" })
    const view = resolveConnectionViewState(Zotero)
    elements.disconnect.disabled = !view.hasStoredConnection
  }
  syncPrefConnectionControls()
  void refreshFeatureModelCatalog(elements)
  renderByokConfig(elements, strings)
  elements.includePdf.checked = readCollectionUploadIncludePdfDefault(Zotero)
  elements.autoFollowChatModel.checked = readAutoFollowChatModel(Zotero)

  // 缓存先行:命中时立即渲染列表与状态,再后台刷新;未命中且已配置令牌时进入验证态。
  const connection = readConnection(Zotero)
  const cached = readFavoriteFoldersCache(Zotero)
  if (cached && cached.folders.length > 0) {
    renderFolderOptions(
      elements,
      strings,
      cached.folders,
      connection.defaultFolderId || cached.defaultFolderId || "",
    )
    renderConnectionStatus(elements, strings, connection.token ? "connected" : "unconfigured", cached.fetchedAt)
    setStatus(elements.folderStatus, "")
  } else {
    renderFolderOptions(elements, strings, [], "")
    renderConnectionStatus(elements, strings, connection.token ? "connected" : "unconfigured")
    setStatus(elements.folderStatus, connection.token ? strings.folderLoading : strings.folderEmpty)
  }

  // 打开面板即自动拉取收藏夹,不再要求用户手动触发。
  if (connection.token) {
    void refreshFolders(elements, strings)
  }

  wireAccountButton(elements.authorize, Zotero, (message, kind) => setStatus(elements.status, message, kind), () => {
    renderConnectionStatus(elements, strings, "connected")
    syncPrefConnectionControls()
    void refreshFolders(elements, strings)
    void refreshFeatureModelCatalog(elements)
  }, {
    primaryClass: "jdx-pref-primary",
    onStateChange: syncPrefConnectionControls,
  })
  const connectionObserver = settingsPrefs(Zotero)?.registerObserver?.("extensions.jadenseInZotero.token", () => {
    syncPrefConnectionControls()
    renderConnectionStatus(elements, strings, readConnection(Zotero).token ? "connected" : "unconfigured")
    void refreshFolders(elements, strings)
    void refreshFeatureModelCatalog(elements)
  })
  if (connectionObserver !== undefined) own(() => settingsPrefs(Zotero)?.unregisterObserver?.(connectionObserver))

  elements.folderSelect.onChange(async (value) => {
    // 选中即保存;选回占位项时不改动已有选择。
    if (!value) return
    try { await saveDefaultFolderId(Zotero, value); setStatus(elements.folderStatus, strings.folderSaved, "success") }
    catch { elements.folderSelect.setValue(readConnection(Zotero).defaultFolderId); setStatus(elements.folderStatus, strings.preferenceSaveFailed, "error") }
  })
  elements.folderRetry.addEventListener("click", () => void refreshFolders(elements, strings))

  elements.includePdf.addEventListener("change", async () => {
    try { await saveCollectionUploadIncludePdfDefault(Zotero, elements.includePdf.checked); setStatus(elements.status, strings.optionSaved, "success") }
    catch { elements.includePdf.checked = readCollectionUploadIncludePdfDefault(Zotero); setStatus(elements.status, strings.preferenceSaveFailed, "error") }
  })

  elements.disconnect.addEventListener("click", async () => {
    let message: string
    try { message = await disconnectWithStatus(Zotero) }
    catch (error) { setStatus(elements.status, error instanceof Error ? error.message : strings.unexpectedError, "error"); return }
    if (readConnection(Zotero).token) return
    void refreshFeatureModelCatalog(elements)
    syncPrefConnectionControls()
    renderConnectionStatus(elements, strings, "unconfigured")
    renderFolderOptions(elements, strings, [], "")
    setStatus(elements.folderStatus, strings.folderEmpty)
    elements.folderRetry.hidden = true
    elements.includePdf.checked = false
    setStatus(elements.status, message, "success")
  })

  for (const feature of AI_FEATURES) elements.featureModels[feature].onChange(async value => {
    try {
      await saveFeatureModelSelection(Zotero, feature, featureModelSelectionFromKey(value), featureModelCatalog)
      renderFeatureModels(elements)
      setStatus(elements.featureModelStatus, strings.featureModelSaved, "success")
    } catch (error) {
      renderFeatureModels(elements)
      setStatus(elements.featureModelStatus, error instanceof Error ? error.message : strings.unexpectedError, "error")
    }
  })
  elements.autoFollowChatModel.addEventListener("change", async () => {
    try { await saveAutoFollowChatModel(Zotero, elements.autoFollowChatModel.checked) } catch {
      renderFeatureModels(elements)
      setStatus(elements.featureModelStatus, strings.preferenceSaveFailed, "error"); return
    }
    renderFeatureModels(elements)
    setStatus(elements.featureModelStatus, elements.autoFollowChatModel.checked
      ? strings.autoFollowChatModelEnabled
      : strings.autoFollowChatModelDisabled, "success")
  })
  const providerChanged = () => setStatus(elements.byokProviderStatus, uiText("尚未保存。点击「保存提供商」应用修改。", "Unsaved. Choose Save provider to apply your edits."))
  for (const field of [elements.byokProviderName, elements.byokBaseUrl, elements.byokKeyInput]) field.addEventListener("input", providerChanged)
  elements.byokModelEditor.addEventListener("input", () => {
    setStatus(elements.byokStatus, uiText("尚未保存。点击「保存模型」应用修改。", "Unsaved. Choose Save model to apply your edits."))
  })
  elements.byokProtocol.onChange((value) => {
    if (!BYOK_PROTOCOL_OPTIONS.some((option) => option.value === value)) return
    updateByokEndpoint(elements)
    providerChanged()
  })
  elements.byokBaseUrl.addEventListener("input", () => updateByokEndpoint(elements))
  elements.byokKeyToggle.addEventListener("click", () => {
    const revealed = elements.byokKeyInput.type === "text"
    elements.byokKeyInput.type = revealed ? "password" : "text"
    elements.byokKeyToggle.setAttribute("aria-pressed", String(!revealed))
    elements.byokKeyToggle.setAttribute("aria-label", revealed ? strings.byokShowKey : strings.byokHideKey)
    elements.byokKeyToggle.title = revealed ? strings.byokShowKey : strings.byokHideKey
    setByokSecretToggleIcon(elements.byokKeyToggle, !revealed)
  })
  const activateByokProvider = async (providerId: string) => {
    setByokModelEditorMode(elements.byokModelEditor, null)
    setStatus(elements.byokProviderStatus, "")
    setStatus(elements.byokStatus, "")
    try { await selectByokProvider(Zotero, providerId); renderByokConfig(elements, strings) }
    catch { setStatus(elements.byokProviderStatus, strings.preferenceSaveFailed, "error") }
  }
  elements.byokProviderSelect.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>("[data-provider-id]")
    if (!target) return
    activateByokProvider(target.dataset.providerId ?? "")
  })
  elements.byokProviderSelect.addEventListener("keydown", (event) => {
    handleByokProviderListKeydown(elements.byokProviderSelect, event, activateByokProvider)
  })
  const closeByokModelEditor = () => {
    const mode = readByokModelEditorMode(elements.byokModelEditor)
    if (!mode) return
    setByokModelEditorMode(elements.byokModelEditor, null)
    setStatus(elements.byokStatus, "")
    renderByokConfig(elements, strings)
    if (mode.kind === "edit") {
      elements.byokModelSelect.querySelector<HTMLButtonElement>(`button[data-model-id="${mode.modelId}"]`)?.focus()
    } else {
      elements.byokModelNew.focus()
    }
  }
  elements.byokModelCancel.addEventListener("click", closeByokModelEditor)
  elements.byokModelEditor.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    event.preventDefault()
    closeByokModelEditor()
  })
  elements.byokModelSelect.addEventListener("click", async (event) => {
    const target = (event.target as Element).closest<HTMLButtonElement>("button[data-model-id]")
    if (!target) return
    const modelId = target.dataset.modelId ?? ""
    setStatus(elements.byokStatus, "")
    const current = readByokModelEditorMode(elements.byokModelEditor)
    setByokModelEditorMode(elements.byokModelEditor, current?.kind === "edit" && current.modelId === modelId ? null : { kind: "edit", modelId })
    try { await selectByokModel(Zotero, modelId); renderByokConfig(elements, strings) }
    catch { setStatus(elements.byokStatus, strings.preferenceSaveFailed, "error") }
  })
  elements.byokProviderNew.addEventListener("click", async () => {
    setByokModelEditorMode(elements.byokModelEditor, null)
    try {
      await saveByokProvider(Zotero, {
        id: createByokId("byok-provider"), name: strings.byokNewProviderName,
        protocol: "openai-chat-completions", baseUrl: "", apiKey: "",
      })
      renderByokConfig(elements, strings)
      setStatus(elements.byokProviderStatus, strings.byokProviderAdded, "success")
    } catch { setStatus(elements.byokProviderStatus, strings.preferenceSaveFailed, "error") }
  })
  elements.byokProviderDelete.addEventListener("click", async () => {
    setByokModelEditorMode(elements.byokModelEditor, null)
    try {
      await deleteByokProvider(Zotero, readByokSettings(Zotero).activeProviderId)
      renderByokConfig(elements, strings)
      setStatus(elements.byokProviderStatus, strings.byokProviderDeleted, "success")
    } catch { setStatus(elements.byokProviderStatus, strings.preferenceSaveFailed, "error") }
  })
  elements.byokProviderSave.addEventListener("click", async () => {
    try {
      await saveByokProvider(Zotero, byokProviderDraft(elements))
      renderByokConfig(elements, strings)
      setStatus(elements.byokProviderStatus, strings.byokProviderSaved, "success")
    } catch (error) {
      setStatus(elements.byokProviderStatus, error instanceof Error ? error.message : strings.unexpectedError, "error")
    }
  })
  elements.byokModelNew.addEventListener("click", () => {
    setByokModelEditorMode(elements.byokModelEditor, { kind: "new" })
    renderByokConfig(elements, strings)
    elements.byokModelName.focus()
    setStatus(elements.byokStatus, strings.byokModelAdded, "success")
  })
  elements.byokModelDelete.addEventListener("click", async () => {
    const modelId = readByokSettings(Zotero).activeModelId
    if (!modelId) return
    setByokModelEditorMode(elements.byokModelEditor, null)
    try {
      await deleteByokModel(Zotero, modelId)
      renderByokConfig(elements, strings)
      setStatus(elements.byokStatus, strings.byokModelDeleted, "success")
    } catch { setStatus(elements.byokStatus, strings.preferenceSaveFailed, "error") }
  })
  elements.byokSave.addEventListener("click", async () => {
    try {
      const mode = readByokModelEditorMode(elements.byokModelEditor)
      if (!mode) return
      await saveByokModel(Zotero, byokModelDraft(elements, mode.kind === "edit" ? mode.modelId : ""))
      setByokModelEditorMode(elements.byokModelEditor, null)
      renderByokConfig(elements, strings)
      setStatus(elements.byokStatus, strings.byokModelSaved, "success")
    } catch (error) {
      setStatus(elements.byokStatus, error instanceof Error ? error.message : strings.unexpectedError, "error")
    }
  })
  elements.byokTest.addEventListener("click", () => void testByokDraft(elements, strings))
  elements.byokClear.addEventListener("click", async () => {
    setByokModelEditorMode(elements.byokModelEditor, null)
    try {
      await clearByokConfig(Zotero)
      renderByokConfig(elements, strings)
      setStatus(elements.byokStatus, strings.byokCleared, "success")
    } catch { setStatus(elements.byokStatus, strings.preferenceSaveFailed, "error") }
  })
}

function initializeInsertedPane(event?: Event) {
  // Zotero PreferencePanes 先执行脚本、再插入 XHTML fragment；监听根节点的 load/showing，
  // 不能依赖偏好窗口自身早已结束的 DOMContentLoaded。
  if (event && (event.target as Element | null)?.id !== "jadense-in-zotero-preferences-pane") return
  initJadensePreferencesPage()
}

if (typeof document !== "undefined") {
  if (document.getElementById("jadense-in-zotero-preferences-pane")) initializeInsertedPane()
  document.addEventListener("load", initializeInsertedPane, true)
  document.addEventListener("showing", initializeInsertedPane, true)
}
