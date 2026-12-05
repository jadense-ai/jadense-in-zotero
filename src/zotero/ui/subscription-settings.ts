/**
 * 订阅接入设置共享工作区（工作台 Manager 与 Zotero 原生 Preferences 共用）。
 * 复用统一贴边 Rail 架构、主题 token 与中英文文案，负责 OAuth 浏览器授权、手动回调兜底、
 * 自动模型目录展示、刷新与连通性探针测试。
 */
import {
  formatSubscriptionPlanLabel,
  SUBSCRIPTION_PROVIDERS,
  subscriptionProviderDescriptor,
  type SubscriptionModel,
  type SubscriptionProviderId,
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
  testSubscriptionModel,
  type SubscriptionConnectionState,
} from "../subscription-auth"
import { observeSubscriptionState } from "../subscription-credential"
import { getUiLocale, uiText } from "../ui-preferences"

const HTML_NS = "http://www.w3.org/1999/xhtml"
const GPT_LOGO_SRC = "chrome://jadense-in-zotero/content/model-logos/gpt.svg"

export type SubscriptionSettingsOptions = {
  hostKind: "manager" | "preferences"
  fetchImpl?: () => typeof fetch | undefined
  onChanged?: () => void
  onBeforeDisconnect?: () => void
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = doc.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K]
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function createLogoMark(doc: Document, src: string): HTMLElement {
  const mark = el(doc, "span", "jdx-sub-logo")
  mark.setAttribute("aria-hidden", "true")
  mark.style.setProperty("--jdx-sub-logo-url", `url("${src}")`)
  return mark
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
  target.textContent = message
  target.dataset.state = kind
  target.dataset.kind = kind === "idle" ? "" : kind
}

export function mountSubscriptionSettings(
  root: HTMLElement | null,
  host: ZoteroLike | null,
  options: SubscriptionSettingsOptions,
): () => void {
  if (!root) return () => {}
  const doc = root.ownerDocument
  const prefix = options.hostKind === "manager" ? "jadense-manager-sub" : "jadense-in-zotero-sub"
  const primaryClass = options.hostKind === "manager" ? "jdx-manager-primary" : "jdx-pref-primary"
  const dangerClass = options.hostKind === "manager" ? "jdx-manager-danger" : "jdx-pref-danger"
  const actionsClass = options.hostKind === "manager" ? "jdx-manager-actions" : "jdx-pref-actions"
  const statusClass = options.hostKind === "manager" ? "jdx-manager-inline-status" : "jdx-pref-status"

  let activeProvider: SubscriptionProviderId = SUBSCRIPTION_PROVIDERS[0].id
  let refreshingModels = false
  let testingModelId = ""
  let testController: AbortController | null = null
  let disposed = false

  const layout = el(doc, "div", "jdx-sub-layout")

  // Left provider rail
  const sidebar = el(doc, "aside", "jdx-sub-sidebar")
  const sidebarHeader = el(doc, "div", "jdx-sub-panel-header")
  const sidebarTitle = el(doc, "h4", "", uiText("订阅平台", "Subscriptions"))
  sidebarTitle.id = `${prefix}-provider-heading`
  sidebar.setAttribute("aria-labelledby", sidebarTitle.id)
  sidebarHeader.append(sidebarTitle)
  const providerList = el(doc, "div", "jdx-sub-provider-list")
  providerList.id = `${prefix}-provider-list`
  providerList.setAttribute("role", "listbox")
  providerList.setAttribute("aria-labelledby", sidebarTitle.id)
  sidebar.append(sidebarHeader, providerList)

  // Right workspace
  const editor = el(doc, "div", "jdx-sub-editor")

  const headerRow = el(doc, "div", "jdx-sub-panel-header")
  const headerLead = el(doc, "div", "jdx-sub-header-lead")
  const providerTitle = el(doc, "h4", "jdx-sub-provider-title")
  const statusPill = el(doc, "span", "jdx-sub-status-pill")
  const statusDot = el(doc, "span", "jdx-sub-status-dot")
  statusDot.setAttribute("aria-hidden", "true")
  const statusPillText = el(doc, "span")
  statusPill.append(statusDot, statusPillText)
  headerLead.append(providerTitle, statusPill)
  headerRow.append(headerLead)

  const introNote = el(doc, "p", "jdx-byok-intro-note")

  const metrics = el(doc, "dl", "jdx-sub-metrics")
  metrics.hidden = true

  const actionRow = el(doc, "div", actionsClass)
  const authButton = el(doc, "button", "")
  authButton.id = `${prefix}-authorize`
  authButton.type = "button"
  const copyLinkButton = el(doc, "button", "", uiText("复制授权链接", "Copy sign-in link"))
  copyLinkButton.id = `${prefix}-copy-link`
  copyLinkButton.type = "button"
  copyLinkButton.hidden = true
  const refreshModelsButton = el(doc, "button", "", uiText("刷新可用模型", "Refresh models"))
  refreshModelsButton.id = `${prefix}-refresh-models`
  refreshModelsButton.type = "button"
  refreshModelsButton.hidden = true
  actionRow.append(authButton, copyLinkButton, refreshModelsButton)

  const authStatus = el(doc, "div", statusClass)
  authStatus.id = `${prefix}-status`
  authStatus.setAttribute("role", "status")

  // Manual callback URL fallback section (visible only while pending)
  const callbackBox = el(doc, "div", "jdx-sub-callback")
  callbackBox.id = `${prefix}-callback-box`
  callbackBox.hidden = true
  const callbackLabel = el(doc, "label", "jdx-sub-callback-label")
  const callbackLabelText = el(doc, "span", "", uiText("手动提交回调链接（可选兜底）", "Paste callback URL (fallback)"))
  const callbackHelp = el(doc, "p", "jdx-sub-callback-help")
  const callbackInputRow = el(doc, "div", "jdx-sub-callback-row")
  const callbackInput = el(doc, "input")
  callbackInput.id = `${prefix}-callback-input`
  callbackInput.type = "url"
  callbackInput.autocomplete = "off"
  callbackInput.placeholder = "http://localhost:1455/auth/callback?code=...&state=..."
  callbackLabel.setAttribute("for", callbackInput.id)
  const callbackSubmit = el(doc, "button", primaryClass, uiText("提交回调完成登录", "Complete sign-in"))
  callbackSubmit.id = `${prefix}-callback-submit`
  callbackSubmit.type = "button"
  callbackLabel.append(callbackLabelText)
  callbackInputRow.append(callbackInput, callbackSubmit)
  callbackBox.append(callbackLabel, callbackHelp, callbackInputRow)

  // Models section
  const modelsPanel = el(doc, "div", "jdx-sub-models-panel")
  const modelsHeader = el(doc, "div", "jdx-sub-panel-header")
  const modelsTitleWrap = el(doc, "div")
  const modelsTitle = el(doc, "h4", "", uiText("已同步的可用模型", "Synced available models"))
  modelsTitle.id = `${prefix}-models-heading`
  const modelsNote = el(
    doc,
    "p",
    "",
    uiText(
      "订阅接入后会自动读取可用模型，并放入对话、阅读器与功能配置的模型选择栏。",
      "Available models are synced automatically after sign-in and added to model selectors in Chat, Reader, and Feature settings.",
    ),
  )
  modelsTitleWrap.append(modelsTitle, modelsNote)
  modelsHeader.append(modelsTitleWrap)

  const modelsList = el(doc, "div", "jdx-sub-model-list")
  modelsList.id = `${prefix}-model-list`
  modelsList.setAttribute("role", "list")
  modelsList.setAttribute("aria-labelledby", modelsTitle.id)

  const modelsStatus = el(doc, "div", statusClass)
  modelsStatus.id = `${prefix}-models-status`
  modelsStatus.setAttribute("role", "status")

  modelsPanel.append(modelsHeader, modelsList, modelsStatus)

  // Danger zone
  const dangerZone = el(doc, "div", "jdx-byok-danger-zone")
  dangerZone.hidden = true
  const dangerNote = el(
    doc,
    "p",
    "",
    uiText(
      "断开后将从这台电脑移除该订阅的 OAuth 凭据与已同步模型列表；不影响攻玉账号、BYOK 配置与本地历史。",
      "Disconnecting removes this subscription's OAuth credentials and synced models from this computer. Jadense, BYOK, and local history stay unchanged.",
    ),
  )
  const dangerActions = el(doc, "div", actionsClass)
  const disconnectButton = el(doc, "button", dangerClass, uiText("断开订阅", "Disconnect subscription"))
  disconnectButton.id = `${prefix}-disconnect`
  disconnectButton.type = "button"
  dangerActions.append(disconnectButton)
  dangerZone.append(dangerNote, dangerActions)

  editor.append(headerRow, introNote, metrics, actionRow, authStatus, callbackBox, modelsPanel, dangerZone)
  layout.append(sidebar, editor)
  root.replaceChildren(layout)

  const resolveFetch = () => options.fetchImpl?.()

  function renderMetrics(snapshot: ReturnType<typeof readSubscriptionStatus>) {
    const show = snapshot.hasStoredCredential || snapshot.models.length > 0
    metrics.hidden = !show
    if (!show) {
      metrics.replaceChildren()
      return
    }
    const locale = getUiLocale()
    const accountText = snapshot.account?.email
      || snapshot.account?.name
      || (snapshot.account?.accountId ? maskToken(snapshot.account.accountId) : uiText("已授权账号", "Authorized account"))
    const planText = formatSubscriptionPlanLabel(snapshot.account?.planType) || (snapshot.state === "connected" ? uiText("已连接", "Active") : "—")
    const countText = uiText(`${snapshot.models.length} 个`, `${snapshot.models.length}`)
    const syncedText = snapshot.modelsUpdatedAt
      ? formatRelativeTime(snapshot.modelsUpdatedAt, locale) || uiText("已同步", "Synced")
      : uiText("尚未同步", "Not synced")

    const entries: Array<[string, string]> = [
      [uiText("订阅账号", "Account"), accountText],
      [uiText("订阅计划", "Plan"), planText],
      [uiText("可用模型", "Models"), countText],
      [uiText("模型同步", "Synced"), syncedText],
    ]
    metrics.replaceChildren(...entries.map(([term, val]) => {
      const cell = el(doc, "div", "jdx-sub-metric")
      const dt = el(doc, "dt", "", term)
      const dd = el(doc, "dd", "", val)
      dd.title = val
      cell.append(dt, dd)
      return cell
    }))
  }

  function renderProviders() {
    providerList.replaceChildren(...SUBSCRIPTION_PROVIDERS.map((descriptor) => {
      const snapshot = host ? readSubscriptionStatus(host, descriptor.id) : null
      const state: SubscriptionConnectionState = snapshot?.state ?? "disconnected"
      const button = el(doc, "button", "jdx-sub-provider-item")
      button.type = "button"
      button.setAttribute("role", "option")
      button.dataset.subscriptionProvider = descriptor.id
      button.setAttribute("aria-selected", String(descriptor.id === activeProvider))

      const head = el(doc, "span", "jdx-byok-provider-head")
      const titleGroup = el(doc, "span", "jdx-sub-provider-name-wrap")
      titleGroup.append(createLogoMark(doc, GPT_LOGO_SRC))
      const name = el(doc, "strong", "", descriptor.shortName())
      titleGroup.append(name)
      const badge = el(doc, "span", "jdx-byok-provider-badge", stateBadgeText(state))
      badge.dataset.state = state
      head.append(titleGroup, badge)

      const count = snapshot?.models.length ?? 0
      const metaText = count > 0
        ? uiText(`${count} 个可用模型`, `${count} ${count === 1 ? "model" : "models"}`)
        : uiText("OAuth 订阅直连", "OAuth direct subscription")
      const meta = el(doc, "small", "", metaText)
      button.append(head, meta)
      return button
    }))
  }

  function renderModels(snapshot: ReturnType<typeof readSubscriptionStatus>) {
    const english = !getUiLocale().toLowerCase().startsWith("zh")
    if (!snapshot.models.length) {
      const empty = el(doc, "p", "jdx-byok-empty-state")
      empty.textContent = snapshot.state === "connected"
        ? snapshot.modelsError
          ? uiText("暂未读取到可用模型，请点击上方「刷新可用模型」重试。", "No models loaded yet. Click Refresh models above to retry.")
          : uiText("当前订阅暂未返回可用模型；可点击上方「刷新可用模型」重新获取。", "No available models were returned. Click Refresh models above to check again.")
        : snapshot.state === "locked"
          ? uiText("Zotero 密码管理器已锁定，解锁后可恢复已保存的订阅并同步模型。", "The Zotero password manager is locked. Unlock it to restore your subscription.")
          : uiText("尚未连接订阅；完成浏览器登录后将自动读取并列出所有可用模型。", "Not signed in yet. Sign in via your browser to automatically fetch available models.")
      modelsList.replaceChildren(empty)
      return
    }
    modelsList.replaceChildren(...snapshot.models.map((model) => {
      const row = el(doc, "div", "jdx-sub-model-row")
      row.setAttribute("role", "listitem")
      row.dataset.subscriptionModelId = model.id

      const iconWrap = el(doc, "span", "jdx-sub-model-icon")
      iconWrap.append(createLogoMark(doc, GPT_LOGO_SRC))

      const info = el(doc, "div", "jdx-sub-model-info")
      const titleLine = el(doc, "div", "jdx-sub-model-title")
      const title = el(doc, "strong", "", model.name || model.id)
      titleLine.append(title)
      if (model.name && model.name !== model.id) {
        const slug = el(doc, "code", "jdx-sub-model-slug", model.id)
        titleLine.append(slug)
      }
      const meta = el(doc, "small", "jdx-sub-model-meta", formatModelMeta(model, english))
      info.append(titleLine, meta)
      if (model.description) {
        const desc = el(doc, "p", "jdx-sub-model-desc", model.description)
        info.append(desc)
      }

      const testButton = el(doc, "button", "jdx-sub-model-test")
      testButton.type = "button"
      testButton.dataset.testSubscriptionModel = model.id
      const isTestingThis = testingModelId === model.id
      testButton.textContent = isTestingThis ? uiText("测试中…", "Testing…") : uiText("测试", "Test")
      testButton.disabled = !host || snapshot.state !== "connected" || Boolean(testingModelId)
      testButton.setAttribute("aria-label", uiText(`测试订阅模型 ${model.name || model.id}`, `Test subscription model ${model.name || model.id}`))

      row.append(iconWrap, info, testButton)
      return row
    }))
  }

  function render() {
    if (disposed) return
    renderProviders()
    const descriptor = subscriptionProviderDescriptor(activeProvider)
    const snapshot = host
      ? readSubscriptionStatus(host, activeProvider)
      : {
          provider: activeProvider,
          state: "disconnected" as const,
          pending: false,
          listenerActive: false,
          authUrl: "",
          available: false,
          hasStoredCredential: false,
          models: [] as SubscriptionModel[],
        }

    providerTitle.textContent = descriptor.name()
    introNote.textContent = descriptor.description()
    statusPill.dataset.state = snapshot.state
    statusPillText.textContent = stateBadgeText(snapshot.state)

    renderMetrics(snapshot)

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
    authButton.textContent = authLabel
    authButton.disabled = !host
    authButton.dataset.authState = snapshot.state
    const shouldBePrimary = snapshot.state === "disconnected" || snapshot.state === "expired" || snapshot.state === "locked"
    authButton.classList.toggle(primaryClass, shouldBePrimary)

    copyLinkButton.hidden = !snapshot.pending || !snapshot.authUrl
    copyLinkButton.disabled = !snapshot.authUrl

    refreshModelsButton.hidden = snapshot.state !== "connected"
    refreshModelsButton.disabled = !host || refreshingModels
    refreshModelsButton.textContent = refreshingModels
      ? uiText("正在刷新模型…", "Refreshing models…")
      : uiText("刷新可用模型", "Refresh models")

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

    if (snapshot.modelsError && !modelsStatus.textContent) {
      setBanner(modelsStatus, snapshot.modelsError, "error")
    } else if (!snapshot.modelsError && modelsStatus.dataset.state === "error" && !testingModelId) {
      setBanner(modelsStatus, "", "idle")
    }

    renderModels(snapshot)
    dangerZone.hidden = !snapshot.hasStoredCredential
    disconnectButton.disabled = !host || !snapshot.hasStoredCredential
  }

  providerList.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-subscription-provider]")
    const provider = button?.dataset.subscriptionProvider as SubscriptionProviderId | undefined
    if (!provider || provider === activeProvider) return
    activeProvider = provider
    setBanner(authStatus, "", "idle")
    setBanner(modelsStatus, "", "idle")
    render()
  })

  providerList.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
    const items = Array.from(providerList.querySelectorAll<HTMLButtonElement>("[data-subscription-provider]"))
    if (!items.length) return
    const current = items.findIndex((item) => item === doc.activeElement || item.getAttribute("aria-selected") === "true")
    const start = current >= 0 ? current : 0
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (start + 1) % items.length
      : (start - 1 + items.length) % items.length
    const nextProvider = items[nextIndex]?.dataset.subscriptionProvider as SubscriptionProviderId | undefined
    if (!nextProvider) return
    event.preventDefault()
    activeProvider = nextProvider
    render()
    providerList.querySelector<HTMLButtonElement>(`[data-subscription-provider="${nextProvider}"]`)?.focus()
  })

  authButton.addEventListener("click", async () => {
    if (!host) return
    const provider = activeProvider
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
      const result = await attempt
      if (disposed) return
      if (result.modelsError) {
        setBanner(authStatus, uiText("GPT 订阅已连接，但读取模型列表失败；可点击「刷新可用模型」重试。", "GPT subscription connected, but loading models failed. Click Refresh models to retry."), "error")
        setBanner(modelsStatus, result.modelsError, "error")
      } else {
        setBanner(
          authStatus,
          uiText(
            `GPT 订阅已连接，已自动同步 ${result.models.length} 个可用模型到模型选择栏。`,
            `GPT subscription connected. Synced ${result.models.length} available models into the model selector.`,
          ),
          "success",
        )
      }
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
    const authUrl = readSubscriptionStatus(host, activeProvider).authUrl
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
      submitSubscriptionCallbackUrl(host, activeProvider, callbackInput.value)
      setBanner(authStatus, uiText("已提交回调，正在兑换令牌并读取可用模型…", "Callback submitted. Exchanging token and syncing models…"), "loading")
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
    if (!host || refreshingModels) return
    refreshingModels = true
    setBanner(modelsStatus, uiText("正在读取订阅可用模型…", "Syncing available subscription models…"), "loading")
    render()
    try {
      const models = await refreshSubscriptionModels(host, activeProvider, { force: true, fetchImpl: resolveFetch() })
      if (disposed) return
      setBanner(
        modelsStatus,
        uiText(`已同步 ${models.length} 个可用模型并更新模型选择栏。`, `Synced ${models.length} available models into the model selector.`),
        "success",
      )
      options.onChanged?.()
    } catch (error) {
      if (disposed) return
      setBanner(modelsStatus, error instanceof Error ? error.message : uiText("读取可用模型失败。", "Failed to refresh models."), "error")
    } finally {
      refreshingModels = false
      if (!disposed) render()
    }
  })

  modelsList.addEventListener("click", async (event) => {
    if (!host || testingModelId) return
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-test-subscription-model]")
    const modelId = button?.dataset.testSubscriptionModel
    if (!modelId) return
    testingModelId = modelId
    testController?.abort()
    testController = new AbortController()
    setBanner(modelsStatus, uiText(`正在测试模型 ${modelId} 的连通性…`, `Testing connectivity for ${modelId}…`), "loading")
    render()
    try {
      await testSubscriptionModel(host, activeProvider, modelId, {
        fetchImpl: resolveFetch(),
        signal: testController.signal,
      })
      if (disposed) return
      setBanner(modelsStatus, uiText(`模型 ${modelId} 连接测试成功。`, `Connectivity test succeeded for ${modelId}.`), "success")
    } catch (error) {
      if (disposed || testController?.signal.aborted) return
      setBanner(modelsStatus, error instanceof Error ? error.message : uiText("订阅模型测试失败。", "Subscription model test failed."), "error")
    } finally {
      testingModelId = ""
      testController = null
      if (!disposed) render()
    }
  })

  disconnectButton.addEventListener("click", () => {
    if (!host) return
    options.onBeforeDisconnect?.()
    testController?.abort()
    disconnectSubscription(host, activeProvider)
    setBanner(authStatus, uiText("已断开 GPT 订阅，凭据与已同步模型列表已从本机移除。", "GPT subscription disconnected. Credentials and synced models were removed from this computer."), "success")
    setBanner(modelsStatus, "", "idle")
    render()
    options.onChanged?.()
  })

  const stops: Array<() => void> = []
  if (host) {
    stops.push(observeSubscriptionState(host, () => {
      render()
      options.onChanged?.()
    }))
    stops.push(subscribeSubscriptionAuth(host, render))
  }

  render()

  return () => {
    disposed = true
    testController?.abort()
    for (const stop of stops) {
      try { stop() } catch { /* 清理单个监听失败不影响其余资源。 */ }
    }
    root.replaceChildren()
  }
}
