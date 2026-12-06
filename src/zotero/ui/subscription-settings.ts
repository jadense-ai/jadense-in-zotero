/**
 * 订阅接入设置共享工作区（工作台 Manager 与 Zotero 原生 Preferences 共用）。
 * 订阅信息集中展示账号、授权和额度，可用模型区负责本地目录及其操作。
 */
import {
  formatSubscriptionPlanLabel,
  subscriptionProviderDescriptor,
  type SubscriptionModel,
} from "@/chat/openai-subscription"
import { modelThinkingLabel } from "../ai-model-select"
import { copyTextToClipboard, formatRelativeTime, maskToken } from "../connection-display"
import type { ZoteroLike } from "../runtime"
import {
  authorizeSubscription,
  cancelSubscriptionAuthorization,
  disconnectSubscription,
  readSubscriptionStatus,
  refreshSubscriptionModels,
  submitSubscriptionCallbackUrl,
  subscribeSubscriptionAuth,
  subscriptionConnectionEpoch,
  testSubscriptionModel,
  type SubscriptionConnectionState,
  type SubscriptionStatusSnapshot,
} from "../subscription-auth"
import { observeSubscriptionState } from "../subscription-credential"
import { readSubscriptionUsage, refreshSubscriptionUsage, subscribeSubscriptionUsage } from "../subscription-usage"
import { getUiLocale, uiText } from "../ui-preferences"
import { createActionIcon, element as el } from "./controls"

const GPT_LOGO_SRC = "chrome://jadense-in-zotero/content/model-logos/gpt.svg"

export type SubscriptionSettingsOptions = {
  hostKind: "manager" | "preferences"
  fetchImpl?: () => typeof fetch | undefined
  onChanged?: () => void
  onBeforeDisconnect?: () => void
}

function createLogoMark(doc: Document, src: string): HTMLElement {
  const mark = el(doc, "span", "jdx-sub-logo")
  mark.setAttribute("aria-hidden", "true")
  mark.style.setProperty("--jdx-sub-logo-url", `url("${src}")`)
  return mark
}

function labelAction(button: HTMLButtonElement, title: string, name = title) {
  button.title = title
  button.setAttribute("aria-label", name)
}

function iconButton(doc: Document, icon: Parameters<typeof createActionIcon>[1], label: string) {
  const button = el(doc, "button", "jdx-sub-icon-button")
  button.type = "button"
  button.append(createActionIcon(doc, icon))
  labelAction(button, label)
  return button
}

function isActionUnavailable(button: HTMLButtonElement) {
  return button.disabled || button.getAttribute("aria-disabled") === "true"
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  if (tokens >= 1_000) {
    const thousands = tokens / 1_000
    return `${Number.isInteger(thousands) ? thousands : Math.round(thousands)}K`
  }
  return String(tokens)
}

function stateBadgeText(state: SubscriptionConnectionState): string {
  switch (state) {
    case "connected":
      return uiText("已连接", "Connected")
    case "pending":
      return uiText("等待授权", "Authorizing")
    case "locked":
      return uiText("已锁定", "Locked")
    case "expired":
      return uiText("需重登", "Expired")
    default:
      return uiText("未连接", "Not connected")
  }
}

function formatModelMeta(model: SubscriptionModel, english: boolean): string {
  const parts: string[] = []
  if (model.contextWindow) {
    parts.push(english ? `${formatCompactTokens(model.contextWindow)} ctx` : `${formatCompactTokens(model.contextWindow)} 上下文`)
  }
  if (model.maxOutputTokens) {
    parts.push(english ? `${formatCompactTokens(model.maxOutputTokens)} max out` : `最大输出 ${formatCompactTokens(model.maxOutputTokens)}`)
  }
  const capLabels = model.capabilities.flatMap((cap) => {
    if (cap === "text") return [english ? "Text" : "文本"]
    if (cap === "imageInput") return [english ? "Images" : "图片"]
    if (cap === "videoInput") return [english ? "Video" : "视频"]
    return []
  })
  if (capLabels.length) {
    parts.push(capLabels.join(english ? ", " : "、"))
  }
  if (model.thinkingEfforts?.length) {
    const efforts = model.thinkingEfforts.map((effort) => modelThinkingLabel(effort, english)).join(" / ")
    parts.push(english ? `Thinking: ${efforts}` : `思考档位：${efforts}`)
  }
  return parts.join(" · ")
}

function setBanner(target: HTMLElement, message: string, kind: "idle" | "success" | "error" | "loading" = "idle") {
  if (target.textContent !== message) target.textContent = message
  target.dataset.state = kind
  target.dataset.kind = kind === "idle" ? "" : kind
}

function usageDateTime(value: number | string): string {
  return new Intl.DateTimeFormat(getUiLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}

function usageWindowLabel(kind: "primary" | "secondary", windowSeconds?: number): string {
  if (!windowSeconds) return kind === "primary" ? uiText("主要周期", "Primary window") : uiText("次要周期", "Secondary window")
  const units = [[86_400, "day"], [3_600, "hour"], [60, "minute"]] as const
  const [divisor, unit] = units.find(([seconds]) => windowSeconds % seconds === 0) ?? [1, "second"]
  return new Intl.NumberFormat(getUiLocale(), { style: "unit", unit, unitDisplay: "long" }).format(windowSeconds / divisor)
}

export function mountSubscriptionSettings(
  root: HTMLElement | null,
  host: ZoteroLike | null,
  options: SubscriptionSettingsOptions,
  rollback: (stop: () => void) => void = () => {},
): () => void {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const prefix = options.hostKind === "manager" ? "jadense-manager-sub" : "jadense-in-zotero-sub"
  const primaryClass = options.hostKind === "manager" ? "jdx-manager-primary" : "jdx-pref-primary"
  const dangerClass = options.hostKind === "manager" ? "jdx-manager-danger" : "jdx-pref-danger"
  const statusClass = options.hostKind === "manager" ? "jdx-manager-inline-status" : "jdx-pref-status"

  const descriptor = subscriptionProviderDescriptor("openai")
  const provider = descriptor.id
  let refreshingModels = false
  let testingModelId = ""
  let testController: AbortController | null = null
  let shownCatalogError = false
  let observedCatalogError: string | undefined
  let renderedModels = ""
  let disposed = false

  const layout = el(doc, "div", "jdx-sub-layout")
  const subscriptionPanel = el(doc, "section", "jdx-sub-section")
  const subscriptionHeader = el(doc, "div", "jdx-sub-panel-header")
  const subscriptionTitle = el(doc, "h4", "", uiText("订阅信息", "Subscription details"))
  subscriptionTitle.id = `${prefix}-subscription-heading`
  subscriptionPanel.setAttribute("aria-labelledby", subscriptionTitle.id)

  const account = el(doc, "div", "jdx-sub-account")
  const brand = el(doc, "span", "jdx-sub-brand")
  brand.append(createLogoMark(doc, GPT_LOGO_SRC))
  const identity = el(doc, "div", "jdx-sub-identity")
  const headerLead = el(doc, "div", "jdx-sub-header-lead")
  const providerTitle = el(doc, "strong", "jdx-sub-provider-title", descriptor.name())
  const statusPill = el(doc, "span", "jdx-sub-status-pill")
  const statusDot = el(doc, "span", "jdx-sub-status-dot")
  statusDot.setAttribute("aria-hidden", "true")
  const statusPillText = el(doc, "span")
  statusPill.append(statusDot, statusPillText)
  headerLead.append(providerTitle, statusPill)
  const accountMeta = el(doc, "div", "jdx-sub-account-meta")
  const accountName = el(doc, "span")
  const accountPlan = el(doc, "span", "jdx-sub-plan")
  accountMeta.append(accountName, accountPlan)
  const introNote = el(doc, "p", "jdx-sub-usage-detail", descriptor.description())
  identity.append(headerLead, accountMeta, introNote)

  const actionRow = el(doc, "div", "jdx-sub-actions")
  const authButton = el(doc, "button", "jdx-button jdx-sub-label-button")
  authButton.id = `${prefix}-authorize`
  authButton.type = "button"
  const authText = el(doc, "span")
  authButton.append(createActionIcon(doc, "open"), authText)
  const copyLinkButton = iconButton(doc, "copy", uiText("复制授权链接", "Copy sign-in link"))
  copyLinkButton.id = `${prefix}-copy-link`
  copyLinkButton.hidden = true
  const disconnectLabel = uiText("断开订阅", "Disconnect subscription")
  const disconnectButton = iconButton(doc, "logout", disconnectLabel)
  disconnectButton.id = `${prefix}-disconnect`
  disconnectButton.classList.add(dangerClass)
  labelAction(disconnectButton, uiText("断开订阅并清除本机记录", "Disconnect and clear local subscription data"), disconnectLabel)
  const disconnectNote = el(doc, "span", "", uiText(
    "移除本机的授权凭据、模型列表和额度记录。",
    "Removes local credentials, the model list, and the usage snapshot.",
  ))
  disconnectNote.id = `${prefix}-disconnect-note`
  disconnectNote.hidden = true
  disconnectButton.setAttribute("aria-describedby", disconnectNote.id)
  actionRow.append(authButton, copyLinkButton, disconnectButton)
  subscriptionHeader.append(subscriptionTitle, actionRow)
  account.append(brand, identity)

  const authStatus = el(doc, "div", statusClass)
  authStatus.id = `${prefix}-status`
  authStatus.setAttribute("role", "status")

  const callbackBox = el(doc, "div", "jdx-sub-callback")
  callbackBox.id = `${prefix}-callback-box`
  callbackBox.hidden = true
  const callbackLabel = el(doc, "label", "jdx-sub-callback-label", uiText("手动提交回调链接", "Paste callback URL"))
  const callbackHelp = el(doc, "p", "jdx-sub-callback-help")
  const callbackInputRow = el(doc, "div", "jdx-sub-callback-row")
  const callbackInput = el(doc, "input")
  callbackInput.id = `${prefix}-callback-input`
  callbackInput.type = "url"
  callbackInput.autocomplete = "off"
  callbackInput.placeholder = "http://localhost:1455/auth/callback?code=...&state=..."
  callbackHelp.id = `${prefix}-callback-help`
  callbackInput.setAttribute("aria-describedby", callbackHelp.id)
  callbackLabel.setAttribute("for", callbackInput.id)
  const callbackSubmit = el(doc, "button", `jdx-button jdx-button-primary ${primaryClass} jdx-sub-label-button`)
  callbackSubmit.id = `${prefix}-callback-submit`
  callbackSubmit.type = "button"
  callbackSubmit.append(createActionIcon(doc, "verify"), el(doc, "span", "", uiText("完成登录", "Complete sign-in")))
  callbackInputRow.append(callbackInput, callbackSubmit)
  callbackBox.append(callbackLabel, callbackHelp, callbackInputRow)

  const modelsPanel = el(doc, "section", "jdx-sub-section")
  const modelsHeader = el(doc, "div", "jdx-sub-panel-header")
  const modelsTitleWrap = el(doc, "div", "jdx-sub-header-lead")
  const modelsTitle = el(doc, "h4", "", uiText("可用模型", "Available models"))
  modelsTitle.id = `${prefix}-models-heading`
  modelsPanel.setAttribute("aria-labelledby", modelsTitle.id)
  const modelCount = el(doc, "span", "jdx-sub-model-count")
  const modelUpdate = el(doc, "span", "jdx-sub-model-update")
  const refreshModelsButton = iconButton(doc, "refresh", uiText("刷新可用模型", "Refresh models"))
  refreshModelsButton.id = `${prefix}-refresh-models`
  modelsTitleWrap.append(modelsTitle, modelCount, modelUpdate)
  modelsHeader.append(modelsTitleWrap, refreshModelsButton)

  const modelsList = el(doc, "div", "jdx-sub-model-list")
  modelsList.id = `${prefix}-model-list`
  modelsList.setAttribute("role", "list")
  modelsList.setAttribute("aria-labelledby", modelsTitle.id)

  const modelsStatus = el(doc, "div", statusClass)
  modelsStatus.id = `${prefix}-models-status`
  modelsStatus.setAttribute("role", "status")
  const modelsEmpty = el(doc, "p", "jdx-sub-model-empty jdx-sub-usage-detail")

  modelsPanel.append(modelsHeader, modelsStatus, modelsEmpty, modelsList)

  const usagePanel = el(doc, "div", "jdx-sub-usage")
  usagePanel.id = `${prefix}-usage-panel`
  const usageTitle = el(doc, "h5", "", uiText("订阅额度", "Codex allowance"))
  usageTitle.id = `${prefix}-usage-heading`
  const usageHeader = el(doc, "div", "jdx-sub-panel-header")
  const refreshUsageButton = iconButton(doc, "refresh", uiText("刷新额度", "Refresh usage"))
  refreshUsageButton.id = `${prefix}-refresh-usage`
  usageHeader.append(usageTitle, refreshUsageButton)
  const usageStatus = el(doc, "div", statusClass)
  usageStatus.id = `${prefix}-usage-status`
  usageStatus.setAttribute("role", "status")
  const usageData = el(doc, "div", "jdx-sub-usage-data")
  usagePanel.append(usageHeader, usageStatus, usageData)

  subscriptionPanel.append(subscriptionHeader, account, authStatus, callbackBox, usagePanel, disconnectNote)
  layout.append(subscriptionPanel, modelsPanel)
  root.replaceChildren(layout)

  const resolveFetch = () => options.fetchImpl?.()

  function renderUsage(snapshot: SubscriptionStatusSnapshot) {
    usagePanel.hidden = !host || !snapshot.hasStoredCredential
    if (!host || usagePanel.hidden) {
      usageData.replaceChildren()
      setBanner(usageStatus, "")
      return
    }
    const { usage, updatedAt, error, refreshing } = readSubscriptionUsage(host, snapshot.provider)
    refreshUsageButton.disabled = snapshot.state !== "connected"
    refreshUsageButton.setAttribute("aria-disabled", String(refreshing))
    labelAction(refreshUsageButton, refreshing ? uiText("正在刷新额度…", "Refreshing usage…") : uiText("刷新额度", "Refresh usage"))

    const percentFormat = new Intl.NumberFormat(getUiLocale(), { style: "percent", maximumFractionDigits: 1 })
    const groups = usage?.limits.flatMap((limit) => {
      if (!limit.windows.length && !limit.limitReached && limit.allowed !== false) return []
      const group = el(doc, "div", "jdx-sub-usage-group")
      if (limit.name) group.append(el(doc, "h6", "", limit.name))
      if (limit.limitReached || limit.allowed === false) {
        group.append(el(doc, "p", "jdx-sub-usage-detail", limit.limitReached
          ? uiText("上次查询时已达上限", "Limit reached at last check")
          : uiText("上次查询时用量受限", "Usage restricted at last check")))
      }
      if (limit.windows.length) {
        const list = el(doc, "div", "jdx-sub-usage-windows")
        for (const window of limit.windows) {
          const row = el(doc, "div", "jdx-sub-usage-window")
          row.dataset.subscriptionUsageWindow = window.kind
          const duration = usageWindowLabel(window.kind, window.windowSeconds)
          const percent = percentFormat.format(window.usedPercent / 100)
          const used = uiText(`已用 ${percent}`, `${percent} used`)
          const rowHead = el(doc, "div", "jdx-sub-usage-window-head")
          rowHead.append(el(doc, "span", "", duration), el(doc, "strong", "", used))
          // The visible track and its text use the same upstream value.
          const meter = el(doc, "div", "jdx-sub-meter")
          meter.setAttribute("role", "meter")
          meter.setAttribute("aria-label", limit.name ? `${limit.name} · ${duration}` : duration)
          meter.setAttribute("aria-valuemin", "0")
          meter.setAttribute("aria-valuemax", "100")
          meter.setAttribute("aria-valuenow", String(window.usedPercent))
          meter.setAttribute("aria-valuetext", used)
          meter.dataset.exhausted = String(window.usedPercent >= 100)
          const fill = el(doc, "span")
          fill.style.width = `${window.usedPercent}%`
          meter.append(fill)
          row.append(rowHead, meter)
          if (window.resetsAt) {
            const reset = usageDateTime(window.resetsAt)
            row.append(el(doc, "span", "jdx-sub-usage-detail", uiText(`重置时间 ${reset}`, `Resets ${reset}`)))
          }
          list.append(row)
        }
        group.append(list)
      }
      return group
    }) ?? []
    const credits = usage?.credits
    const footer = el(doc, "div", "jdx-sub-usage-footer")
    if (credits) {
      const creditBalance = credits.unlimited ? uiText("不限量", "Unlimited")
        : credits.balance ?? (credits.hasCredits === undefined ? "" : credits.hasCredits
          ? uiText("有可用积分", "Credits available")
          : uiText("无可用积分", "No credits available"))
      if (creditBalance) {
        const credit = el(doc, "p", "jdx-sub-usage-detail", uiText("Codex 积分 ", "Codex credits "))
        credit.append(el(doc, "strong", "", creditBalance))
        footer.append(credit)
      }
    }
    const hasUsageDetails = groups.length > 0 || footer.childElementCount > 0
    if (updatedAt && Number.isFinite(Date.parse(updatedAt))) {
      const checked = usageDateTime(updatedAt)
      footer.append(el(doc, "p", "jdx-sub-usage-detail", uiText(`上次查询 ${checked}`, `Last checked ${checked}`)))
    }
    if (footer.childElementCount) groups.push(footer)
    usageData.hidden = !groups.length
    usageData.replaceChildren(...groups)

    if (refreshing) setBanner(usageStatus, uiText("正在查询订阅额度…", "Checking subscription usage…"), "loading")
    else if (error) setBanner(usageStatus, usage
      ? uiText(`${error} 当前显示上次查询结果。`, `${error} Showing the last successful check.`)
      : error, "error")
    else if (!usage) setBanner(usageStatus, snapshot.state === "connected"
      ? uiText("点击「刷新额度」查询当前用量。", "Select Refresh usage to check your allowance.")
      : uiText("恢复订阅连接后可查询用量。", "Restore the subscription connection to check usage."))
    else if (!hasUsageDetails) setBanner(usageStatus, uiText("Codex 暂未提供此订阅的额度详情。", "Codex returned no usage details for this subscription."))
    else setBanner(usageStatus, "")
  }

  function renderAccount(snapshot: SubscriptionStatusSnapshot) {
    accountMeta.hidden = !snapshot.hasStoredCredential
    introNote.hidden = snapshot.hasStoredCredential
    accountName.textContent = snapshot.account?.email
      || snapshot.account?.name
      || (snapshot.account?.accountId ? maskToken(snapshot.account.accountId) : uiText("已授权账号", "Authorized account"))
    accountPlan.textContent = formatSubscriptionPlanLabel(snapshot.account?.planType)
    accountPlan.hidden = !accountPlan.textContent
    statusPill.dataset.state = snapshot.state
    statusPillText.textContent = stateBadgeText(snapshot.state)
  }

  function modelRow(model: SubscriptionModel) {
    const english = !getUiLocale().toLowerCase().startsWith("zh")
    const row = el(doc, "div", "jdx-sub-model-row")
    row.setAttribute("role", "listitem")
    row.dataset.subscriptionModelId = model.id
    const info = el(doc, "div", "jdx-sub-model-info")
    const titleLine = el(doc, "div", "jdx-sub-model-title")
    titleLine.append(el(doc, "strong", "", model.name || model.id))
    if (model.name && model.name !== model.id) {
      titleLine.append(el(doc, "code", "jdx-sub-model-slug", model.id))
    }
    info.append(titleLine)
    const meta = formatModelMeta(model, english)
    if (meta) info.append(el(doc, "small", "jdx-sub-model-meta", meta))
    if (model.description) info.append(el(doc, "p", "jdx-sub-model-desc", model.description))
    const testButton = iconButton(doc, "activity", uiText("测试连接", "Test connection"))
    testButton.dataset.testSubscriptionModel = model.id
    row.append(info, testButton)
    return row
  }

  function renderModels(snapshot: SubscriptionStatusSnapshot) {
    const connected = snapshot.state === "connected"
    const hasModels = snapshot.models.length > 0
    modelsPanel.hidden = !snapshot.hasStoredCredential
    modelsList.hidden = !hasModels
    modelCount.hidden = !hasModels
    modelCount.textContent = String(snapshot.models.length)
    const updated = hasModels && snapshot.modelsUpdatedAt ? formatRelativeTime(snapshot.modelsUpdatedAt, getUiLocale()) : ""
    modelUpdate.hidden = !updated
    modelUpdate.textContent = updated ? uiText(`${updated}更新`, `Updated ${updated}`) : ""
    refreshModelsButton.hidden = !connected
    refreshModelsButton.disabled = !connected
    refreshModelsButton.setAttribute("aria-disabled", String(refreshingModels || Boolean(testingModelId)))
    labelAction(refreshModelsButton, refreshingModels ? uiText("正在刷新模型…", "Refreshing models…") : uiText("刷新可用模型", "Refresh models"))
    modelsEmpty.hidden = hasModels || refreshingModels
    modelsEmpty.textContent = connected
      ? uiText("刷新可用模型以读取目录。", "Refresh models to load the catalog.")
      : uiText("恢复订阅连接后可读取模型。", "Restore the subscription connection to load models.")

    // Quota events and request status changes leave model controls in place.
    const signature = JSON.stringify(snapshot.models)
    const focusedModel = (doc.activeElement as HTMLElement | null)?.dataset?.testSubscriptionModel
    if (signature !== renderedModels) {
      modelsList.replaceChildren(...snapshot.models.map(modelRow))
      renderedModels = signature
    }
    modelsList.querySelectorAll<HTMLButtonElement>("[data-test-subscription-model]").forEach((button, index) => {
      const model = snapshot.models[index]
      const testing = testingModelId === model.id
      const label = testing ? uiText("正在测试连接…", "Testing connection…") : uiText("测试连接", "Test connection")
      const name = model.name || model.id
      labelAction(button, label, testing ? uiText(`正在测试 ${name}…`, `Testing ${name}…`) : uiText(`测试订阅模型 ${name}`, `Test subscription model ${name}`))
      button.disabled = !connected
      button.setAttribute("aria-disabled", String(refreshingModels || Boolean(testingModelId)))
      if (connected && focusedModel === model.id && doc.activeElement !== button) button.focus({ preventScroll: true })
    })
  }

  function render() {
    if (disposed) return
    const snapshot: SubscriptionStatusSnapshot = host
      ? readSubscriptionStatus(host, provider)
      : {
          provider,
          state: "disconnected" as const,
          pending: false,
          listenerActive: false,
          authUrl: "",
          available: false,
          hasStoredCredential: false,
          models: [] as SubscriptionModel[],
        }

    renderAccount(snapshot)

    // Primary auth button state
    const authLabel = snapshot.state === "pending"
      ? uiText("取消授权", "Cancel sign-in")
      : snapshot.state === "locked"
        ? uiText("读取已保存凭据", "Restore saved session")
        : snapshot.state === "expired"
          ? uiText("重新登录 GPT 订阅", "Sign in again")
          : snapshot.state === "connected"
            ? uiText("重新登录", "Reconnect")
            : uiText("登录 GPT 订阅", "Sign in to GPT subscription")
    if (authButton.dataset.authState !== snapshot.state) {
      const icon = snapshot.pending ? "close" : snapshot.state === "locked" ? "refresh" : "open"
      authButton.replaceChildren(createActionIcon(doc, icon), authText)
      authButton.dataset.authState = snapshot.state
    }
    authText.textContent = snapshot.state === "disconnected" ? uiText("登录订阅", "Sign in") : authLabel
    labelAction(authButton, authLabel)
    authButton.disabled = !host
    const connected = snapshot.state === "connected"
    authText.hidden = connected
    authButton.classList.toggle("jdx-sub-icon-button", connected)
    authButton.classList.toggle("jdx-sub-label-button", !connected)
    authButton.classList.toggle("jdx-button", !connected)
    const shouldBePrimary = snapshot.state === "disconnected" || snapshot.state === "expired" || snapshot.state === "locked"
    authButton.classList.toggle(primaryClass, shouldBePrimary)
    authButton.classList.toggle("jdx-button-primary", shouldBePrimary)

    copyLinkButton.hidden = !snapshot.pending || !snapshot.authUrl
    copyLinkButton.disabled = !snapshot.authUrl

    callbackBox.hidden = !snapshot.pending
    if (snapshot.pending) {
      callbackHelp.textContent = snapshot.listenerActive
        ? uiText(
            "浏览器登录完成后会自动回传授权。若未自动完成，可复制浏览器地址栏中的回调链接粘贴到下方提交。",
            "Authorization completes automatically after browser sign-in. If it does not return automatically, paste the browser's callback URL below.",
          )
        : uiText(
            `本地回调端口 ${descriptor.callbackPort} 当前被占用或不可用。在浏览器完成登录后，复制地址栏中以 ${descriptor.redirectUri} 开头的完整链接粘贴到下方即可完成登录。`,
            `Local callback port ${descriptor.callbackPort} is busy or unavailable. After signing in in your browser, copy the redirected URL starting with ${descriptor.redirectUri} and paste it below.`,
          )
      callbackSubmit.disabled = !host
    } else if (callbackInput.value) {
      callbackInput.value = ""
    }

    if (!refreshingModels && !testingModelId) {
      const catalogErrorChanged = observedCatalogError !== snapshot.modelsError
      observedCatalogError = snapshot.modelsError
      if (snapshot.modelsError && (catalogErrorChanged || !modelsStatus.textContent || shownCatalogError)) {
        setBanner(modelsStatus, snapshot.models.length
          ? uiText(`${snapshot.modelsError} 当前显示上次保存的模型。`, `${snapshot.modelsError} Showing the last saved models.`)
          : snapshot.modelsError, "error")
        shownCatalogError = true
      } else if (!snapshot.modelsError && shownCatalogError) {
        setBanner(modelsStatus, "")
        shownCatalogError = false
      }
    }

    renderModels(snapshot)
    renderUsage(snapshot)
    disconnectButton.hidden = !snapshot.hasStoredCredential
    disconnectButton.disabled = !host || !snapshot.hasStoredCredential
  }

  authButton.addEventListener("click", async () => {
    if (!host) return
    const snapshot = readSubscriptionStatus(host, provider)
    if (snapshot.pending) {
      cancelSubscriptionAuthorization(host, provider)
      setBanner(authStatus, uiText("已取消订阅授权。", "Subscription sign-in cancelled."), "idle")
      render()
      return
    }
    if (snapshot.state === "locked") {
      render()
      const retried = readSubscriptionStatus(host, provider)
      if (retried.available) {
        setBanner(authStatus, uiText("已读取本机保存的订阅凭据。", "Saved subscription credentials restored."), "success")
        options.onChanged?.()
      } else {
        setBanner(authStatus, uiText("请先解锁 Zotero 密码管理器，再重试读取。", "Unlock the Zotero password manager and try again."), "error")
      }
      return
    }
    setBanner(authStatus, uiText("请在打开的浏览器中登录 ChatGPT 账号并完成授权…", "Sign in to your ChatGPT account in the browser to authorize…"), "loading")
    setBanner(modelsStatus, "", "idle")
    try {
      const attempt = authorizeSubscription(host, provider, { fetchImpl: resolveFetch() })
      render()
      await attempt
      if (readSubscriptionStatus(host, provider).state === "connected" && !readSubscriptionUsage(host, provider).usage) {
        void refreshSubscriptionUsage(host, provider, { fetchImpl: resolveFetch() })
      }
      if (disposed) return
      setBanner(authStatus, "", "idle")
      options.onChanged?.()
    } catch (error) {
      if (disposed) return
      const message = error instanceof Error ? error.message : uiText("订阅授权未完成。", "Subscription sign-in did not finish.")
      setBanner(authStatus, message, /取消|cancel/i.test(message) ? "idle" : "error")
    } finally {
      if (!disposed) render()
    }
  })

  copyLinkButton.addEventListener("click", async () => {
    if (!host) return
    const authUrl = readSubscriptionStatus(host, provider).authUrl
    if (!authUrl) return
    const ok = await copyTextToClipboard(host, authUrl)
    setBanner(
      authStatus,
      ok
        ? uiText("已复制授权链接，可粘贴到任意浏览器中打开登录。", "Sign-in link copied. Open it in your preferred browser.")
        : uiText("无法写入剪贴板，请直接在已打开的浏览器中完成登录。", "Could not copy to clipboard. Finish sign-in in your browser."),
      ok ? "success" : "error",
    )
  })

  const submitManualCallback = () => {
    if (!host) return
    try {
      submitSubscriptionCallbackUrl(host, provider, callbackInput.value)
      setBanner(authStatus, uiText("正在完成订阅授权…", "Completing subscription sign-in…"), "loading")
    } catch (error) {
      setBanner(authStatus, error instanceof Error ? error.message : uiText("回调链接无效。", "Invalid callback URL."), "error")
    }
  }
  callbackSubmit.addEventListener("click", submitManualCallback)
  callbackInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    submitManualCallback()
  })

  refreshModelsButton.addEventListener("click", async () => {
    if (!host || isActionUnavailable(refreshModelsButton)) return
    const epoch = subscriptionConnectionEpoch(host, provider)
    const isCurrent = () => !disposed && epoch === subscriptionConnectionEpoch(host, provider)
    refreshingModels = true
    shownCatalogError = false
    setBanner(modelsStatus, uiText("正在读取订阅可用模型…", "Syncing available subscription models…"), "loading")
    render()
    try {
      await refreshSubscriptionModels(host, provider, { fetchImpl: resolveFetch() })
      if (!isCurrent()) return
      setBanner(modelsStatus, uiText("模型列表已更新。", "Model list updated."), "success")
      options.onChanged?.()
    } catch (error) {
      if (!isCurrent()) return
      if (readSubscriptionStatus(host, provider).modelsError) setBanner(modelsStatus, "")
      else setBanner(modelsStatus, error instanceof Error ? error.message : uiText("读取可用模型失败。", "Failed to refresh models."), "error")
    } finally {
      refreshingModels = false
      if (!isCurrent() && modelsStatus.dataset.state === "loading") setBanner(modelsStatus, "")
      if (!disposed) render()
    }
  })

  refreshUsageButton.addEventListener("click", () => {
    if (host && !isActionUnavailable(refreshUsageButton)) void refreshSubscriptionUsage(host, provider, { fetchImpl: resolveFetch() })
  })

  modelsList.addEventListener("click", async (event) => {
    if (!host || testingModelId) return
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-test-subscription-model]")
    if (!button || isActionUnavailable(button)) return
    const modelId = button.dataset.testSubscriptionModel
    if (!modelId) return
    const epoch = subscriptionConnectionEpoch(host, provider)
    const isCurrent = () => !disposed && epoch === subscriptionConnectionEpoch(host, provider)
    shownCatalogError = false
    testingModelId = modelId
    testController?.abort()
    testController = new AbortController()
    setBanner(modelsStatus, uiText(`正在测试模型 ${modelId} 的连通性…`, `Testing connectivity for ${modelId}…`), "loading")
    render()
    try {
      await testSubscriptionModel(host, provider, modelId, {
        fetchImpl: resolveFetch(),
        signal: testController.signal,
      })
      if (!isCurrent()) return
      setBanner(modelsStatus, uiText(`模型 ${modelId} 连接测试成功。`, `Connectivity test succeeded for ${modelId}.`), "success")
    } catch (error) {
      if (!isCurrent() || testController?.signal.aborted) return
      setBanner(modelsStatus, error instanceof Error ? error.message : uiText("订阅模型测试失败。", "Subscription model test failed."), "error")
    } finally {
      testingModelId = ""
      testController = null
      if (!isCurrent() && modelsStatus.dataset.state === "loading") setBanner(modelsStatus, "")
      if (!disposed) render()
    }
  })

  disconnectButton.addEventListener("click", async () => {
    if (!host) return
    const returnFocus = doc.activeElement === disconnectButton
    options.onBeforeDisconnect?.()
    testController?.abort()
    try { await disconnectSubscription(host, provider) }
    catch {
      if (!disposed) setBanner(authStatus, uiText("无法保存订阅断开状态，请重试。", "Could not save the subscription disconnect. Try again."), "error")
      return
    }
    if (disposed) return
    setBanner(authStatus, uiText("已断开 GPT 订阅。", "GPT subscription disconnected."), "success")
    setBanner(modelsStatus, "", "idle")
    render()
    if (returnFocus) authButton.focus({ preventScroll: true })
    options.onChanged?.()
  })

  const stops: Array<() => void> = []
  const stop = () => {
    disposed = true
    testController?.abort()
    for (const unsubscribe of stops) {
      try { unsubscribe() } catch { /* 清理单个监听失败不影响其余资源。 */ }
    }
    root.replaceChildren()
  }
  rollback(stop)
  if (host) {
    stops.push(observeSubscriptionState(host, () => {
      render()
      options.onChanged?.()
    }))
    stops.push(subscribeSubscriptionAuth(host, render))
    stops.push(subscribeSubscriptionUsage(host, render))
  }
  render()
  return stop
}
