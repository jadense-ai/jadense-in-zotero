/** 功能模型选择器的共同展示：合并攻玉目录与本地 BYOK，供 Manager 和原生设置使用。 */
import type { JadenseChatModelCatalog, JadenseChatModelOption, JadenseChatSelection } from "@/jadense/api"
import { formatSubscriptionPlanLabel, SUBSCRIPTION_PROVIDERS, subscriptionProviderDescriptor } from "@/chat/openai-subscription"
import { jadenseChatSelectionKey, normalizeJadenseChatSelection, readByokMetadata, byokModelThinkingEfforts, featureModelSelectionKey, effectiveFeatureModelSelection, featureFollowsChat, saveFeatureModelSelection, type AiFeature, type FeatureModelSelection } from "./ai-settings"
import type { ZoteroLike } from "./runtime"
import { readSubscriptionProviderState, readSubscriptionStateStore, subscriptionCredentialPointer } from "./subscription-credential"
import type { JdxSelect, JdxSelectOption } from "./custom-select"
import { show } from "./ui/toast"
import { getUiLocale, uiText } from "./ui-preferences"

import { formatMessage, type MessageId } from '@/i18n/messages'
import type { UiLocale } from '@/i18n/locale'
import modelLogos from "../../model-logos/catalog.json"

export function shouldRefreshModelCatalog(updatedAt: number, now = Date.now()) {
  return now - updatedAt >= 60_000
}

/** 根据实际模型 ID 匹配共享品牌素材；未知品牌保留现有后备图标。 */
function modelLogo(modelID: string) {
  const tokens = modelID.toLowerCase().split(/[^a-z0-9]+/)
  const logo = modelLogos.find(entry => entry.aliases.some(alias => tokens.includes(alias)))
  return logo ? { iconSrc: `chrome://jadense-in-zotero/content/model-logos/${logo.src.split("/").at(-1)}`, iconThemed: logo.mode === "themed" } : {}
}

function jadenseModelOptionKey(option: JadenseChatModelOption) {
  return option.kind === "auto" ? "auto" : `model:${option.modelId}`
}

function capabilityLabels(capabilities: readonly string[], locale: UiLocale) {
  const labels: Record<string, string> = {
    text: formatMessage(locale, 'literature-agent.text'),
    imageInput: formatMessage(locale, 'model.images'),
    videoInput: formatMessage(locale, 'model.video'),
  }
  return capabilities.flatMap(capability => labels[capability] ?? []).join(locale === 'en-US' || locale === 'ko-KR' ? ', ' : '、')
}

/** 同 Webapp 档位术语；服务端新增档位保留原值，不缩减目录能力。 */
export function modelThinkingLabel(value: string, locale = getUiLocale()) {
  const labels: Partial<Record<string, MessageId>> = {
    none: 'thinking.off', minimal: 'thinking.minimal', low: 'thinking.low', medium: 'thinking.medium',
    high: 'thinking.high', xhigh: 'thinking.extra', max: 'thinking.max', ultra: 'thinking.ultra', auto: 'thinking.auto',
  }
  return Object.hasOwn(labels, value) ? formatMessage(locale, labels[value]!) : value
}

/** 为已有选择器接入功能偏好；自动跟随时写对话设置，独立功能互不覆盖。 */
export function configureFeatureModelThinking(select: JdxSelect, zotero: ZoteroLike, feature: AiFeature, catalog: JadenseChatModelCatalog) {
  configureModelThinking(select, zotero, catalog, () => effectiveFeatureModelSelection(zotero, feature), (selection, expectedKey) =>
    saveFeatureModelSelection(zotero, featureFollowsChat(zotero, feature) ? "chat" : feature, selection, catalog, expectedKey))
}

/** 私有功能也复用展示和手势，偏好所有权仍由各自宿主保留。 */
export function configureModelThinking(select: JdxSelect, zotero: ZoteroLike, catalog: JadenseChatModelCatalog, read: () => FeatureModelSelection, save: (selection: FeatureModelSelection, expectedKey: string) => unknown) {
  const selection = read()
  const selected = selection.route === "jadense" ? selection.selection : undefined
  const option = catalog.options.find(option => selected?.kind === "model" && option.kind === "model" && option.modelId === selected.modelId)
  const efforts = option?.reasoningConfig?.reasoningEfforts ?? []
  const byokModel = selection.route === "byok" ? readByokMetadata(zotero).models.find(model => model.id === selection.modelId) : undefined
  const byokEfforts = byokModelThinkingEfforts(byokModel)
  const staleByokEffort = selection.route === "byok" && Boolean(selection.thinkingEffort && !byokEfforts.includes(selection.thinkingEffort))
  const subModel = selection.route === "subscription"
    ? readSubscriptionProviderState(zotero, selection.provider).models.find(model => model.id === selection.modelId)
    : undefined
  const subEfforts = subModel?.thinkingEfforts ?? []
  const staleSubEffort = selection.route === "subscription" && Boolean(selection.thinkingEffort && !subEfforts.includes(selection.thinkingEffort))
  const value = selection.route === "byok"
    ? staleByokEffort ? "auto" : selection.thinkingEffort ?? "auto"
    : selection.route === "subscription"
      ? staleSubEffort ? "auto" : selection.thinkingEffort ?? "auto"
      : selected?.kind === "model" ? selected.thinkingEffort ?? option?.defaultThinkingEffort ?? "auto" : "auto"
  const levels = (selection.route === "byok"
    ? byokModel ? byokEfforts : []
    : selection.route === "subscription"
      ? subModel && subEfforts.length ? [...new Set([...subEfforts, "auto"])] : []
      : [...new Set([...efforts.filter(value => value !== 'none'), ...(option?.reasoningConfig?.reasoningRequired === false ? ['none'] : []), ...(efforts.length ? ['auto'] : [])])])
    .map(value => ({ value, label: modelThinkingLabel(value) }))
  const notice = staleByokEffort
    ? uiText('ai-model-select.the-saved-thinking-effort-is-no-longer')
    : staleSubEffort
      ? uiText('ai-model-select.the-saved-thinking-effort-is-no-longer-2')
      : ''
  const label = selection.route === 'byok'
    ? value === 'auto' ? uiText('ai-model-select.provider-default') : modelThinkingLabel(value)
    : selection.route === 'subscription'
      ? !subEfforts.length
        ? uiText('ai-model-select.model-default')
        : value === 'auto'
          ? subModel?.defaultThinkingEffort
            ? uiText('ai-model-select.default', { value: modelThinkingLabel(subModel.defaultThinkingEffort) })
            : uiText('ai-model-select.model-default')
          : modelThinkingLabel(value)
      : selected?.kind === 'auto' ? uiText('ai-model-select.model-default-2') : !efforts.length ? uiText('ai-model-select.provider-default') : modelThinkingLabel(value)
  select.setModelControl({ selectionKey: featureModelSelectionKey(selection), levels, value, label, notice,
    ...((selection.route === "byok" && byokModel || selection.route === "subscription" && subModel || selected?.kind === "model" && option && !option.locked) && levels.length ? { onCommit: (thinkingEffort: string) => {
      const refresh = () => configureModelThinking(select, zotero, catalog, read, save)
      const failed = () => {
        show({ document: select.element.ownerDocument, themeRoot: select.element, type: "error", message: uiText('ai-model-select.could-not-save-thinking-effort-retry') })
        refresh()
      }
      try {
        // 目录刷新/跨窗换模型之后，旧手势不能覆盖新选择。
        const expectedKey = featureModelSelectionKey(selection)
        if (featureModelSelectionKey(read()) !== expectedKey) return
        const effort = thinkingEffort !== "auto" ? { thinkingEffort } : {}
        const next = selection.route === "byok" ? { route: "byok" as const, modelId: selection.modelId, ...effort }
          : selection.route === "subscription" ? { route: "subscription" as const, provider: selection.provider, modelId: selection.modelId, ...effort }
            : selected?.kind === "model" ? { route: "jadense" as const, selection: { ...selected, thinkingEffort } } : undefined
        if (!next) return
        const saved = save(next, expectedKey)
        if (saved instanceof Promise) void saved.then(refresh, failed)
        else refresh()
      } catch { failed() }
    } } : {}),
  })
}

function capacityDescription(option: { contextWindow?: number; maxOutputTokens?: number }, locale: UiLocale) {
  return [option.contextWindow ? `${formatMessage(locale, 'model.context')}: ${option.contextWindow.toLocaleString(locale)} tokens` : "",
    option.maxOutputTokens ? `${formatMessage(locale, 'model.max-output')}: ${option.maxOutputTokens.toLocaleString(locale)} tokens` : ""].filter(Boolean).join(" · ")
}

function sourcePriceLabel(option: JadenseChatModelOption, locale: UiLocale) {
  const rate = option.kind === "model" ? option.sourceMultiplier : undefined
  if (rate === undefined || !Number.isFinite(rate) || rate < 0 || rate === 1) return ''
  if (rate === 0) return formatMessage(locale, 'pricing.free')
  if (rate > 1) return formatMessage(locale, 'pricing.multiplier', { rate: rate.toLocaleString(locale) })
  const percent = locale.startsWith('zh') ? rate * 10 : (1 - rate) * 100
  return formatMessage(locale, 'pricing.discount', { value: percent.toLocaleString(locale) })
}

function modelLockReason(option: JadenseChatModelOption, locale: UiLocale) {
  if (option.lockReason?.trim()) return option.lockReason.trim()
  const plan = option.minimumPlanCode?.trim().toUpperCase()
  return plan && plan !== 'FREE'
    ? formatMessage(locale, 'model.upgrade', { plan })
    : formatMessage(locale, 'model.excluded')
}

/** 禁选反馈绑定在共享选择器，Manager、Reader、偏好和私有功能保持一致。 */
export function bindModelSelectToast(select: JdxSelect) {
  select.onDisabledSelect(option => {
    show({
      document: select.element.ownerDocument,
      themeRoot: select.element,
      type: "warning",
      message: option.disabledReason || uiText('ai-model-select.this-model-cannot-be-selected'),
    })
  })
}

export function buildJadenseChatModelSelectOptions(
  catalog: JadenseChatModelCatalog,
  selection?: JadenseChatSelection,
  locale = getUiLocale(),
): JdxSelectOption[] {
  const visible = catalog.options.filter(option => option.kind === "model")
  const options: JdxSelectOption[] = visible.map(option => {
    const features = option.kind === "model" ? capabilityLabels(option.capabilities, locale) : ""
    const plan = option.minimumPlanCode?.trim().toUpperCase()
    const minimumPlan = plan && plan !== "FREE" ? plan : null
    const subscription = option.locked
      ? modelLockReason(option, locale)
      : minimumPlan ? (formatMessage(locale, 'model.minimum-subscription', { minimumPlan })) : ""
    const meta = [
      option.locked ? (minimumPlan ? (formatMessage(locale, 'model.requires', { minimumPlan })) : (formatMessage(locale, 'model.upgrade-required'))) : "",
      option.kind === "model" && option.consumptionMultiplier !== undefined ? option.consumptionMultiplier === 0 ? formatMessage(locale, 'select.free') : `${option.consumptionMultiplier.toFixed(2)}x` : "",
    ].filter(Boolean).join(" · ")
    return {
      value: jadenseModelOptionKey(option),
      sourcePriceLabel: sourcePriceLabel(option, locale) ? `${option.kind === "model" ? option.sourcePricePrefix ?? "" : ""}${sourcePriceLabel(option, locale)}` : "",
      ...(option.kind === "model" ? { priceDetail: { base: option.baseConsumptionMultiplier, current: option.consumptionMultiplier, discounted: option.sourceMultiplier !== undefined && option.sourceMultiplier >= 0 && option.sourceMultiplier < 1 } } : {}),
      ...modelLogo(option.modelId),
      iconPath: "M6 6h12v12H6zM9 9h6v6H9zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4",
      label: `${option.displayName}${option.locked ? (formatMessage(locale, 'model.upgrade-required-2')) : ""}`,
      description: [subscription, option.description, features ? `${formatMessage(locale, 'model.supports')}${features}` : "", capacityDescription(option, locale)]
        .filter(Boolean)
        .join(" · "),
      group: formatMessage(locale, 'model.jadense-models'),
      ...(meta ? { meta } : {}),
      disabled: option.locked,
      ...(option.locked ? { disabledReason: subscription } : {}),
    }
  })
  if (!selection) return options
  selection = normalizeJadenseChatSelection(selection, catalog)
  const selectedKey = jadenseChatSelectionKey(selection)
  if (!options.some(option => option.value === selectedKey)) {
    options.push({
      value: selectedKey,
      label: selection.kind === "model" ? selection.modelId : "Auto",
      description: formatMessage(locale, 'model.saved-selection-refresh-the-catalog-to'),
      group: formatMessage(locale, 'model.current-selection'),
      disabled: true,
      disabledReason: formatMessage(locale, 'model.this-saved-model-is-unavailable-choose'),
    })
  }
  return options
}

export function jadenseChatModelSelectionIssue(
  catalog: JadenseChatModelCatalog,
  selection: JadenseChatSelection,
) {
  const option = catalog.options.find(item => jadenseModelOptionKey(item) === jadenseChatSelectionKey(selection))
  if (!option) return uiText('ai-model-select.the-saved-jadense-model-is-unavailable-select')
  return option.locked
    ? `${modelLockReason(option, getUiLocale())} ${uiText('ai-model-select.choose-an-available-model-or-upgrade-your')}`
    : ""
}

/** 攻玉内置、已连接订阅与 BYOK 三类来源同时可选；空目录或未登录不隐藏已配置的订阅和 BYOK 模型。 */
export function buildFeatureModelSelectOptions(zotero: ZoteroLike, catalog: JadenseChatModelCatalog, selection: FeatureModelSelection, locale = getUiLocale()): JdxSelectOption[] {
  const options = buildJadenseChatModelSelectOptions(catalog, selection.route === "jadense" ? normalizeJadenseChatSelection(selection.selection, catalog) : undefined, locale)
  const subscriptions = readSubscriptionStateStore(zotero)
  for (const descriptor of SUBSCRIPTION_PROVIDERS) {
    if (!subscriptionCredentialPointer(zotero, descriptor.id)) continue
    const state = subscriptions.providers[descriptor.id]
    if (!state?.models.length) continue
    const planLabel = formatSubscriptionPlanLabel(state.account?.planType)
    const providerLabel = formatMessage(locale, 'openai-subscription.gpt-subscription')
    const groupLabel = formatMessage(locale, 'model.gpt-subscription-models')
    const meta = planLabel || (formatMessage(locale, 'model.subscription'))
    options.push(...state.models.map((model) => {
      const features = capabilityLabels(model.capabilities, locale)
      const reasoningSummary = model.thinkingEfforts?.length
        ? formatMessage(locale, 'model.thinking-levels', { length: model.thinkingEfforts.length })
        : ""
      return {
        value: `sub:${model.provider}:${model.id}`,
        ...modelLogo(model.id),
        iconPath: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.9L12 16.4 6.8 19.2l1-5.9-4.3-4.1 5.9-.9L12 3z",
        label: model.name || model.id,
        description: [
          planLabel ? `${providerLabel} (${planLabel})` : providerLabel,
          model.name && model.name !== model.id ? model.id : "",
          model.description || "",
          features ? `${formatMessage(locale, 'model.supports')}${features}` : "",
          capacityDescription(model, locale),
          reasoningSummary,
        ].filter(Boolean).join(" · "),
        group: groupLabel,
        meta,
      }
    }))
  }
  const settings = readByokMetadata(zotero)
  options.push(...settings.models.map(model => ({
    value: `byok:${model.id}`,
    ...modelLogo(model.model),
    iconPath: "M5.5 8h3A2.5 2.5 0 0 1 11 10.5v3A2.5 2.5 0 0 1 8.5 16h-3A2.5 2.5 0 0 1 3 13.5v-3A2.5 2.5 0 0 1 5.5 8M6.4 12a.6.6 0 1 0 1.2 0a.6.6 0 1 0-1.2 0M11 12h10M17 12v3.5M20.5 12v2.5",
    label: model.name || model.model || (formatMessage(locale, 'model.unnamed-model')),
    description: [settings.providers.find(provider => provider.id === model.providerId)?.name || (formatMessage(locale, 'connection-display.provider')), model.model || (formatMessage(locale, 'model.model-id-is-missing')), capacityDescription(model, locale)].filter(Boolean).join(" · "),
    group: formatMessage(locale, 'model.byok-models'),
  })))
  const key = featureModelSelectionKey(selection)
  if (!key) return options
  if (!options.some(option => option.value === key)) {
    if (selection.route === "subscription") {
      const providerLabel = subscriptionProviderDescriptor(selection.provider).shortName()
      options.push({
        value: key,
        ...modelLogo(selection.modelId),
        label: selection.modelId || (formatMessage(locale, 'model.unavailable-subscription-model')),
        description: formatMessage(locale, 'model.model-is-unavailable-reconnect-or-refresh', { providerLabel }),
        group: formatMessage(locale, 'model.current-selection'),
        disabled: true,
        disabledReason: formatMessage(locale, 'model.this-subscription-model-is-unavailable'),
      })
    } else {
      options.push({ value: key, label: formatMessage(locale, 'model.unavailable-byok-model'), group: formatMessage(locale, 'model.current-selection'), disabled: true, disabledReason: formatMessage(locale, 'model.this-byok-model-is-unavailable') })
    }
  }
  return options
}
