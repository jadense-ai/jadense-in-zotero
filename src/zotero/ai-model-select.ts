/** 功能模型选择器的共同展示：合并攻玉目录与本地 BYOK，供 Manager 和原生设置使用。 */
import type { JadenseChatModelCatalog, JadenseChatModelOption, JadenseChatSelection } from "@/jadense/api"
import { formatSubscriptionPlanLabel, SUBSCRIPTION_PROVIDERS, subscriptionProviderDescriptor } from "@/chat/openai-subscription"
import { jadenseChatSelectionKey, normalizeJadenseChatSelection, readByokMetadata, byokModelThinkingEfforts, featureModelSelectionKey, effectiveFeatureModelSelection, featureFollowsChat, saveFeatureModelSelection, type AiFeature, type FeatureModelSelection } from "./ai-settings"
import type { ZoteroLike } from "./runtime"
import { readSubscriptionProviderState, readSubscriptionStateStore, subscriptionCredentialPointer } from "./subscription-credential"
import type { JdxSelect, JdxSelectOption } from "./custom-select"
import { show } from "./ui/toast"
import { getUiLocale, uiText } from "./ui-preferences"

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

function capabilityLabels(capabilities: readonly string[], english: boolean) {
  const labels: Record<string, string> = {
    text: english ? "Text" : "文本",
    imageInput: english ? "Images" : "图片",
    videoInput: english ? "Video" : "视频",
  }
  return capabilities.flatMap(capability => labels[capability] ?? []).join(english ? ", " : "、")
}

/** 同 Webapp 档位术语；服务端新增档位保留原值，不缩减目录能力。 */
export function modelThinkingLabel(value: string, english = getUiLocale() === "en-US") {
  const labels: Record<string, [string, string]> = { none: ["关闭", "Off"], minimal: ["最低", "Minimal"], low: ["低", "Low"], medium: ["中", "Medium"], high: ["高", "High"], xhigh: ["极高", "Extra high"], max: ["最高", "Max"], ultra: ["超高", "Ultra"], auto: ["自动", "Auto"] }
  return labels[value]?.[english ? 1 : 0] ?? value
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
    ? uiText('此前选定的思考档位已不在此模型配置中，本次使用提供商默认；请重新选择。', 'The saved thinking effort is no longer configured for this model. Requests use the provider default until you choose another.')
    : staleSubEffort
      ? uiText('此前选定的思考档位已不再受此订阅模型支持，本次使用模型默认；请重新选择。', 'The saved thinking effort is no longer supported by this subscription model. Requests use the model default until you choose another.')
      : selected?.kind === 'model' && catalog.thinkingContractVersion !== 1
        ? uiText('服务端尚未确认支持思考设置', 'The server has not confirmed thinking settings support') : ''
  const label = selection.route === 'byok'
    ? value === 'auto' ? uiText('提供商默认', 'Provider default') : modelThinkingLabel(value)
    : selection.route === 'subscription'
      ? !subEfforts.length
        ? uiText('模型默认', 'Model default')
        : value === 'auto'
          ? subModel?.defaultThinkingEffort
            ? uiText(`默认（${modelThinkingLabel(subModel.defaultThinkingEffort)}）`, `Default (${modelThinkingLabel(subModel.defaultThinkingEffort)})`)
            : uiText('模型默认', 'Model default')
          : modelThinkingLabel(value)
      : selected?.kind === 'auto' ? uiText('使用所选模型的默认值', 'Model default') : !efforts.length ? uiText('提供商默认', 'Provider default') : modelThinkingLabel(value)
  select.setModelControl({ selectionKey: featureModelSelectionKey(selection), levels, value, label, notice,
    ...((selection.route === "byok" && byokModel || selection.route === "subscription" && subModel || selected?.kind === "model" && option && !option.locked) && levels.length ? { onCommit: (thinkingEffort: string) => {
      const refresh = () => configureModelThinking(select, zotero, catalog, read, save)
      const failed = () => {
        show({ document: select.element.ownerDocument, themeRoot: select.element, type: "error", message: uiText("思考档位保存失败，请重试。", "Could not save thinking effort. Retry.") })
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

function capacityDescription(option: { contextWindow?: number; maxOutputTokens?: number }, english: boolean) {
  return [option.contextWindow ? `${english ? "Context" : "上下文"}: ${option.contextWindow.toLocaleString("en-US")} tokens` : "",
    option.maxOutputTokens ? `${english ? "Max output" : "最大输出"}: ${option.maxOutputTokens.toLocaleString("en-US")} tokens` : ""].filter(Boolean).join(" · ")
}

function sourcePriceLabel(option: JadenseChatModelOption, english: boolean) {
  const rate = option.kind === "model" ? option.sourceMultiplier : undefined
  return rate === undefined || !Number.isFinite(rate) || rate < 0 || rate === 1 ? "" : rate === 0 ? (english ? "Free" : "免费") : english ? (rate < 1 ? `${Number(((1 - rate) * 100).toFixed(3))}% off` : `${rate}× source rate`) : rate < 1 ? `${Number((rate * 10).toFixed(3))}折` : `来源倍率 ${rate}×`
}

function modelLockReason(option: JadenseChatModelOption, english: boolean) {
  if (option.lockReason?.trim()) return option.lockReason.trim()
  const plan = option.minimumPlanCode?.trim().toUpperCase()
  if (english) return plan && plan !== "FREE"
    ? `Upgrade to ${plan} or higher to select this model.`
    : "Your subscription does not include this model."
  return plan && plan !== "FREE" ? `当前订阅不支持此模型；升级到 ${plan} 或更高计划后可选择。` : "当前订阅不支持此模型。"
}

/** 禁选反馈绑定在共享选择器，Manager、Reader、偏好和私有功能保持一致。 */
export function bindModelSelectToast(select: JdxSelect) {
  select.onDisabledSelect(option => {
    show({
      document: select.element.ownerDocument,
      themeRoot: select.element,
      type: "warning",
      message: option.disabledReason || uiText("当前模型不可选择。", "This model cannot be selected."),
    })
  })
}

export function buildJadenseChatModelSelectOptions(
  catalog: JadenseChatModelCatalog,
  selection?: JadenseChatSelection,
  english = getUiLocale() === "en-US",
): JdxSelectOption[] {
  const auto = catalog.options.find(option => option.kind === "auto")
  const visible = [...(auto ? [{ ...auto, displayName: "Auto" }] : []), ...catalog.options.filter(option => option.kind === "model")]
  const options: JdxSelectOption[] = visible.map(option => {
    const features = option.kind === "model" ? capabilityLabels(option.capabilities, english) : ""
    const plan = option.minimumPlanCode?.trim().toUpperCase()
    const minimumPlan = plan && plan !== "FREE" ? plan : null
    const subscription = option.locked
      ? modelLockReason(option, english)
      : minimumPlan ? (english ? `Minimum subscription: ${minimumPlan}` : `最低订阅：${minimumPlan}`) : ""
    const meta = [
      option.locked ? (minimumPlan ? (english ? `Requires ${minimumPlan}` : `需 ${minimumPlan}`) : (english ? "Upgrade required" : "需升级订阅")) : "",
      option.kind === "model" && option.consumptionMultiplier !== undefined ? option.consumptionMultiplier === 0 ? english ? "Free" : "免费" : `${option.consumptionMultiplier.toFixed(2)}x` : "",
    ].filter(Boolean).join(" · ")
    return {
      value: jadenseModelOptionKey(option),
      sourcePriceLabel: sourcePriceLabel(option, english) ? `${option.kind === "model" ? option.sourcePricePrefix ?? "" : ""}${sourcePriceLabel(option, english)}` : "",
      ...(option.kind === "model" ? { priceDetail: { base: option.baseConsumptionMultiplier, current: option.consumptionMultiplier, discounted: option.sourceMultiplier !== undefined && option.sourceMultiplier >= 0 && option.sourceMultiplier < 1 } } : {}),
      ...(option.kind === "model" ? modelLogo(option.modelId) : { iconSrc: "chrome://jadense-in-zotero/content/auto.svg", iconThemed: true }),
      iconPath: option.kind === "auto" ? "M3 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 12h2.5c4 0 5-5 7.5-5M7 12h2.5c4 0 5 5 7.5 5M17 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M17 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0"
        : "M6 6h12v12H6zM9 9h6v6H9zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4",
      label: `${option.displayName}${option.locked ? (english ? " (upgrade required)" : "（需升级）") : ""}`,
      description: [subscription, option.description, features ? `${english ? "Supports: " : "支持："}${features}` : "", capacityDescription(option, english)]
        .filter(Boolean)
        .join(" · "),
      group: english ? "Jadense models" : "攻玉内置模型",
      ...(meta ? { meta } : {}),
      disabled: option.locked,
      ...(option.locked ? { disabledReason: subscription } : {}),
    }
  })
  if (!selection) return options
  selection = normalizeJadenseChatSelection(selection)
  const selectedKey = jadenseChatSelectionKey(selection)
  if (!options.some(option => option.value === selectedKey)) {
    options.push({
      value: selectedKey,
      label: selection.kind === "model" ? selection.modelId : "Auto",
      description: english ? "Saved selection; refresh the catalog to check availability." : "当前选择；加载模型目录后可查看可用状态。",
      group: english ? "Current selection" : "当前选择",
      disabled: true,
      disabledReason: english ? "This saved model is unavailable. Choose another one." : "此前选择的攻玉模型已不可用，请重新选择。",
    })
  }
  return options
}

export function jadenseChatModelSelectionIssue(
  catalog: JadenseChatModelCatalog,
  selection: JadenseChatSelection,
) {
  const option = catalog.options.find(item => jadenseModelOptionKey(item) === jadenseChatSelectionKey(selection))
  if (!option) return uiText("此前选择的攻玉模型已不可用，请重新选择。", "The saved Jadense model is unavailable. Select another one.")
  return option.locked
    ? `${modelLockReason(option, getUiLocale() === "en-US")} ${uiText("请更换可用模型，或升级订阅后重试。", "Choose an available model, or upgrade your subscription and retry.")}`
    : ""
}

/** 攻玉内置、已连接订阅与 BYOK 三类来源同时可选；空目录或未登录不隐藏已配置的订阅和 BYOK 模型。 */
export function buildFeatureModelSelectOptions(zotero: ZoteroLike, catalog: JadenseChatModelCatalog, selection: FeatureModelSelection, english = getUiLocale() === "en-US"): JdxSelectOption[] {
  const options = buildJadenseChatModelSelectOptions(catalog, selection.route === "jadense" ? normalizeJadenseChatSelection(selection.selection) : undefined, english)
  const subscriptions = readSubscriptionStateStore(zotero)
  for (const descriptor of SUBSCRIPTION_PROVIDERS) {
    if (!subscriptionCredentialPointer(zotero, descriptor.id)) continue
    const state = subscriptions.providers[descriptor.id]
    if (!state?.models.length) continue
    const planLabel = formatSubscriptionPlanLabel(state.account?.planType)
    const providerLabel = english ? "GPT subscription" : "GPT 订阅"
    const groupLabel = english ? "GPT subscription models" : "GPT 订阅模型"
    const meta = planLabel || (english ? "Subscription" : "订阅")
    options.push(...state.models.map((model) => {
      const features = capabilityLabels(model.capabilities, english)
      const reasoningSummary = model.thinkingEfforts?.length
        ? english ? `${model.thinkingEfforts.length} thinking levels` : `${model.thinkingEfforts.length} 档思考`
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
          features ? `${english ? "Supports: " : "支持："}${features}` : "",
          capacityDescription(model, english),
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
    label: model.name || model.model || (english ? "Unnamed model" : "未命名模型"),
    description: [settings.providers.find(provider => provider.id === model.providerId)?.name || (english ? "Provider" : "提供商"), model.model || (english ? "Model ID is missing" : "尚未填写模型 ID"), capacityDescription(model, english)].filter(Boolean).join(" · "),
    group: english ? "BYOK models" : "BYOK 自配置模型",
  })))
  const key = featureModelSelectionKey(selection)
  if (!key) return options
  if (!options.some(option => option.value === key)) {
    if (selection.route === "subscription") {
      const providerLabel = subscriptionProviderDescriptor(selection.provider).shortName()
      options.push({
        value: key,
        ...modelLogo(selection.modelId),
        label: selection.modelId || (english ? "Unavailable subscription model" : "已失效的订阅模型"),
        description: english
          ? `${providerLabel} model is unavailable. Reconnect or refresh models in Settings → Subscriptions.`
          : `${providerLabel}模型当前不可用；请在「设置 → 订阅接入」重新登录或刷新模型列表。`,
        group: english ? "Current selection" : "当前选择",
        disabled: true,
        disabledReason: english ? "This subscription model is unavailable." : "此订阅模型当前不可用。",
      })
    } else {
      options.push({ value: key, label: english ? "Unavailable BYOK model" : "已失效的 BYOK 模型", group: english ? "Current selection" : "当前选择", disabled: true, disabledReason: english ? "This BYOK model is unavailable." : "此 BYOK 模型已不可用。" })
    }
  }
  return options
}
