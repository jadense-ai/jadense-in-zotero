import type { ZoteroLike } from "./runtime"
import { copyTextToClipboard } from "./connection-display"
import { appendOnboardingEngineHelp } from "./onboarding-engine-help"
import { createChevron } from "./ui/chevron"
import { uiText } from "./ui-preferences"

/**
 * 首次入门教学控制器：依次引导用户了解主要功能、按需配置 AI 对话（BYOK 优先，支持攻玉浏览器授权或暂不配置）、
 * 了解并按需安装本地引擎（直接安装 / GitHub Release / 网盘资源），最后展示 QQ 交流群；全程支持跳过与断点恢复。
 */
export const QUICK_START_SHOWN_PREF_KEY = "extensions.jadenseInZotero.quickStartShown"
export const ONBOARDING_PROGRESS_PREF_KEY = "extensions.jadenseInZotero.onboardingProgress"
type Route = "byok" | "jadense"
type Stage = "intro" | "choose" | "configure" | "hello" | "engines-choice" | "engines" | "community-completed" | "community-skipped" | "completed" | "skipped"
type Progress = { stage: Stage; route?: Route; helloCompleted: boolean; aiSkipped?: boolean; helloAttempt?: string }
export type ManagerQuickStartActions = {
  openSettings(section: "connection" | "ai" | "features" | "ocr" | "layout"): void
  getChatReadiness(): { ready: boolean; route: Route; issue: string }
  /** 只有真实对话已完整结束且有非空回复，才返回 success。 */
  sendHello(): Promise<{ success: boolean; error?: string }>
  checkEngines(): Promise<{ ocr: boolean; pdf: boolean }>
  openChat(): void
}

/** 选择本模块拥有的字段，容忍未来新增字段，可选偏好故障不影响工作台。 */
function readProgress(zotero: ZoteroLike): Progress | null {
  try {
    const stored = zotero.Prefs?.get(ONBOARDING_PROGRESS_PREF_KEY, true)
    const value: unknown = typeof stored === "string" ? JSON.parse(stored) : stored
    if (!value || typeof value !== "object") return null
    const row = value as Record<string, unknown>
    const stages: Stage[] = ["intro", "choose", "configure", "hello", "engines-choice", "engines", "community-completed", "community-skipped", "completed", "skipped"]
    if (!stages.includes(row.stage as Stage)) return null
    const route = row.route === "byok" || row.route === "jadense" ? row.route : undefined
    const helloCompleted = row.helloCompleted === true
    const aiSkipped = !helloCompleted && row.aiSkipped === true ? true : undefined
    let stage = row.stage as Stage
    if ((stage === "engines" || stage === "engines-choice") && !helloCompleted && !aiSkipped) stage = route ? "hello" : "choose"
    if ((stage === "configure" || stage === "hello") && !route) stage = "choose"
    const helloAttempt = stage === "hello" && typeof row.helloAttempt === "string" && row.helloAttempt.length <= 160 ? row.helloAttempt : undefined
    return { stage, route, helloCompleted, ...(aiSkipped ? { aiSkipped } : {}), helloAttempt }
  } catch { return null }
}
function saveProgress(zotero: ZoteroLike, progress: Progress) {
  try { zotero.Prefs?.set(ONBOARDING_PROGRESS_PREF_KEY, JSON.stringify(progress), true) } catch { /* 仅当前窗口保持进度。 */ }
}
function isCommunity(stage: Stage) { return stage === "community-completed" || stage === "community-skipped" }

export function shouldShowManagerQuickStart(zotero: ZoteroLike) {
  const progress = readProgress(zotero)
  if (progress) return progress.stage !== "completed" && progress.stage !== "skipped"
  try {
    // 旧介绍偏好保持原分支，老用户可从帮助菜单主动重开。
    const value = zotero.Prefs?.get(QUICK_START_SHOWN_PREF_KEY)
    return !(value === true || value === "true")
  } catch { return true }
}
export function markManagerQuickStartShown(zotero: ZoteroLike) {
  try { zotero.Prefs?.set(QUICK_START_SHOWN_PREF_KEY, true) } catch { /* 展示偏好故障不阻断业务。 */ }
}

/** 设置期间通过紧凑进度继续；只有明确操作才发起对话、安装检测或打开下载渠道。 */
export function wireManagerQuickStart(document: Document, zotero: ZoteroLike | null, actions: ManagerQuickStartActions) {
  const dialog = document.getElementById("jadense-quick-start-dialog") as HTMLDialogElement | null
  if (!zotero || !dialog) return { dispose() {}, restart() {} }
  const host = zotero, panel = dialog
  const initial: Progress = { stage: "intro", helloCompleted: false }
  let progress = readProgress(host) ?? { ...initial }
  const shouldOpen = shouldShowManagerQuickStart(host)
  let active = shouldOpen && !isCommunity(progress.stage)
  let view: "step" | "skip" | "community" = isCommunity(progress.stage) ? "community" : "step"
  let disposed = false
  let busy: "hello" | "engines" | null = null
  let generation = 0
  let message = ""
  let messageKind: "error" | "success" | "info" = "info"
  let engines: { ocr: boolean; pdf: boolean } | null = null
  let helpExpanded = progress.stage === "engines"
  let help: { dispose(): void } | undefined
  let opener: HTMLElement | null = null
  const banner = element("section", "jdx-onboarding-progress")
  banner.id = "jadense-onboarding-progress"
  banner.setAttribute("aria-label", uiText("入门教学进度", "Getting started progress"))
  const content = document.querySelector<HTMLElement>(".jdx-manager-content")
  ;(content ?? document.body).prepend(banner)
  panel.classList.add("jdx-onboarding-dialog")
  panel.setAttribute("aria-labelledby", "jadense-quick-start-title")

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K]
    if (className) node.className = className
    if (text) node.textContent = text
    return node
  }
  function button(action: string, text: string, run: () => void, primary = false) {
    const node = element("button", primary ? "jdx-manager-primary" : "", text)
    node.type = "button"
    node.id = `jadense-onboarding-${action}`
    node.dataset.onboardingAction = action
    node.addEventListener("click", run)
    return node
  }
  function save() { saveProgress(host, progress) }
  function step(next: Stage) { progress.stage = next; message = ""; helpExpanded = next === "engines"; save(); render(); if (panel.open) show() }
  function note(text: string, kind: typeof messageKind = "error") { message = text; messageKind = kind; render() }
  function hide() { if (panel.open) panel.close(); renderBanner() }
  function show() {
    if (disposed) return
    if (!panel.open) { opener = document.activeElement as HTMLElement | null; panel.showModal() }
    renderBanner()
    panel.querySelector<HTMLButtonElement>(view === "skip" ? '[data-onboarding-action="continue"]' : 'button:not(:disabled)')?.focus()
  }
  function openSettings(section: Parameters<ManagerQuickStartActions["openSettings"]>[0]) {
    hide()
    try { actions.openSettings(section) } catch { note(uiText("暂时无法打开设置，请从工作台设置进入后继续。", "Settings could not open. Open them from the workbench, then continue.")); show() }
  }
  function requestSkip() { view = "skip"; render(); show() }
  function finish(skipped: boolean) {
    generation += 1
    progress.stage = skipped ? "community-skipped" : "community-completed"
    delete progress.helloAttempt
    save()
    markManagerQuickStartShown(host)
    active = false
    view = "community"
    message = ""
    render()
    show()
  }
  function closeCommunity() {
    progress.stage = progress.stage === "community-completed" ? "completed" : "skipped"
    save()
    hide()
    opener?.focus()
  }
  function cancel(event: Event) {
    event.preventDefault()
    if (view === "community") closeCommunity()
    else if (view === "skip") { view = "step"; render(); show() }
    else requestSkip()
  }
  panel.addEventListener("cancel", cancel)

  function renderBanner() {
    banner.replaceChildren()
    banner.hidden = !active || panel.open
    if (content) content.dataset.onboardingActive = String(!banner.hidden)
    banner.dataset.onboardingStep = progress.stage
    if (!active) return
    const labels: Partial<Record<Stage, string>> = {
      intro: uiText("了解主要功能", "Explore main features"),
      choose: uiText("配置 AI 对话", "Set up AI chat"),
      configure: uiText("完成配置后继续教学", "Continue after saving your setup"),
      hello: busy === "hello" ? uiText("正在等待「你好」的回复…", "Waiting for the hello reply…") : uiText("发送第一条「你好」", "Send your first hello"),
      "engines-choice": uiText("了解引擎安装方式", "Review engine installation"),
      engines: uiText("安装完成后检测引擎", "Check engines after installation"),
    }
    banner.append(element("span", "jdx-onboarding-progress-label", uiText("入门教学 · ", "Getting started · ") + (labels[progress.stage] ?? "")))
    banner.append(button("resume", uiText("继续引导", "Continue guide"), () => { view = "step"; render(); show() }))
    banner.append(button("banner-skip", uiText("跳过", "Skip"), requestSkip))
  }
  function heading(title: string, description: string) {
    const titleNode = element("h2", "", title)
    titleNode.id = "jadense-quick-start-title"
    titleNode.tabIndex = -1
    panel.append(titleNode, element("p", "jdx-onboarding-description", description))
  }
  function controls() {
    const row = element("div", "jdx-manager-actions jdx-onboarding-actions")
    panel.append(row)
    return row
  }
  function status() {
    if (!message) return
    const node = element("div", "jdx-manager-inline-status", message)
    node.setAttribute("role", "status")
    node.setAttribute("aria-atomic", "true")
    node.dataset.kind = messageKind
    panel.append(node)
  }
  function readChat() {
    try { return actions.getChatReadiness() } catch { return { ready: false, route: progress.route ?? "byok", issue: uiText("暂时无法读取配置，请保存后重试。", "Setup could not be read. Save it and try again.") } }
  }
  function verifyConfig() {
    const ready = readChat()
    if (!ready.ready) { note(ready.issue || uiText("请先保存 BYOK 配置或完成攻玉账号授权，并选择可用的对话模型。", "Save your BYOK setup or authorize your Jadense account, and select an available Chat model.")); return }
    if (!matchesRoute(ready.route)) return
    step("hello")
  }
  function matchesRoute(route: Route) {
    if (!progress.route || progress.route === route) return true
    note(uiText("当前对话模型与教学所选的配置方式不同。请在「功能配置」选择对应的 BYOK 或攻玉模型后继续。", "Your Chat model uses a different setup method. Select the matching BYOK or Jadense model in Feature settings before continuing."))
    return false
  }
  async function sendHello() {
    if (busy) return
    const ready = readChat()
    if (!ready.ready) { note(ready.issue || uiText("对话配置尚未就绪，请先修复配置。", "Chat setup is not ready. Update it first.")); return }
    if (!matchesRoute(ready.route)) return
    const helloAttempt = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    progress.helloAttempt = helloAttempt
    save()
    busy = "hello"
    message = ""
    const attempt = ++generation
    hide()
    render()
    try {
      actions.openChat()
      const result = await actions.sendHello()
      // 窗口关闭不取消真实请求；完成后只推进仍处于 hello 的持久教学状态。
      if (disposed) {
        const latest = readProgress(host)
        if (result.success === true && attempt === generation && latest?.stage === "hello" && latest.helloAttempt === helloAttempt) {
          delete latest.helloAttempt
          delete latest.aiSkipped
          saveProgress(host, { ...latest, stage: "engines-choice", helloCompleted: true })
        }
        return
      }
      if (attempt !== generation) return
      if (result.success === true) { progress.helloCompleted = true; delete progress.aiSkipped; delete progress.helloAttempt; step("engines-choice") }
      else note(result.error || uiText("尚未收到完整回复。请检查对话与配置，再由你决定是否重试。", "No complete reply was received. Check the conversation and setup before trying again."))
    } catch {
      if (!disposed && attempt === generation) note(uiText("对话没有成功完成。请检查配置和网络，再手动重试。", "The conversation did not complete. Check your setup and connection, then retry manually."))
    } finally {
      busy = null
      if (!disposed && attempt === generation) { render(); show() }
      else if (!disposed && active) render()
    }
  }
  async function checkEngines() {
    if (busy) return
    busy = "engines"
    engines = null
    message = uiText("正在检测本机 OCR 与 PDF 版面解析引擎…", "Checking local OCR and PDF layout engines…")
    messageKind = "info"
    const attempt = ++generation
    render()
    try {
      const result = await actions.checkEngines()
      if (disposed || attempt !== generation) return
      engines = { ocr: result.ocr === true, pdf: result.pdf === true }
      if (engines.ocr && engines.pdf) note(uiText("两项引擎均已就绪，可以继续完成教学。", "Both engines are ready. You can continue to finish the guide."), "success")
      else { helpExpanded = true; note(uiText("还有引擎未就绪。可继续安装，或通过下方 GitHub Releases / 网盘资源下载离线包导入。", "An engine is not ready. Continue setup or download an offline package via GitHub Releases or Netdisk below.")) }
    } catch {
      if (!disposed && attempt === generation) {
        engines = null
        helpExpanded = true
        note(uiText("暂时无法确认安装结果。请检查引擎设置，也可以改用离线安装包。", "Installation could not be verified. Check engine settings or use an offline package."))
      }
    } finally { busy = null; if (!disposed && attempt === generation) render() }
  }

  /** 渲染主要功能开场页：四项核心能力对应翻译、精读、解析整理与前沿追踪。 */
  function renderIntro() {
    heading(
      uiText("欢迎使用 Jadense in Zotero", "Welcome to Jadense in Zotero"),
      uiText(
        "开源的 Zotero 论文阅读、翻译、AI 精读与文献追踪助手。对话、笔记与翻译默认保存在本机，按需配置即可上手。",
        "An open-source Zotero research workbench for reading, translation, AI Q&A, analysis, and literature tracking. Chats, notes, and translations stay local by default.",
      ),
    )
    const features = element("ul", "jdx-onboarding-features")
    const items = [
      [
        uiText("多模式阅读翻译", "Reading & translation"),
        uiText("支持划词浮窗、简阅模式与保留双栏排版的 PDF 对照翻译；内置 6 种免密钥机器翻译，也可接入 AI 模型。", "Selection popup, Reading mode, and layout-preserving PDF parallel translation—with 6 built-in keyless translators plus AI models."),
      ],
      [
        uiText("AI 论文精读与图表解读", "AI paper Q&A & figures"),
        uiText("围绕当前论文或关联文献提问，支持证据溯源回跳原文；框选图表或公式即可结合全文讲解。", "Ask questions across the current paper or linked sources with click-to-jump evidence, and explain captured figures or formulas in context."),
      ],
      [
        uiText("论文解析与文献整理", "Analysis & library organization"),
        uiText("一键生成全文总结笔记并写入 Zotero 原生高亮批注；支持扫描件 OCR、参考文献核验导入与文献智能分类。", "Generate structured summaries with native Zotero highlights, OCR scanned PDFs, verify and import references, and classify collections."),
      ],
      [
        uiText("发现前沿与可选同步", "Frontier Radar & optional sync"),
        uiText("按研究方向追踪 13 个公开学术数据库的新论文；按需授权攻玉账号，支持文献单向同步。", "Track new papers across 13 public scholarly sources; optionally authorize a Jadense account for one-way literature sync."),
      ],
    ]
    for (const [title, detail] of items) {
      const card = element("li", "jdx-onboarding-feature-item")
      card.append(element("strong", "", title), element("span", "", detail))
      features.append(card)
    }
    panel.append(features)
    controls().append(button("start-setup", uiText("开始配置", "Get started"), () => step("choose"), true))
  }

  /** 渲染三种引擎安装方式摘要，便于用户先按网络环境选定安装路径。 */
  function appendEngineMethodsSummary() {
    const label = element("p", "jdx-onboarding-section-title", uiText("本地引擎支持以下三种安装方式：", "Three ways to install local engines:"))
    const methods = element("ol", "jdx-onboarding-methods")
    const entries = [
      [
        uiText("配置界面直接安装（推荐有海外网络环境）", "Install directly in Settings (recommended with overseas network)"),
        uiText("在「设置 → 外置依赖配置」点击在线准备，自动下载并配置运行环境。", "Use one-click online setup in Settings → External dependencies to download and configure automatically."),
      ],
      [
        uiText("从 GitHub Releases 中下载", "Download from GitHub Releases"),
        uiText("前往 GitHub Releases 下载与当前插件版本匹配的离线套装或独立引擎 ZIP，再在配置界面点击「导入离线包」。", "Download the matching offline kit or individual engine ZIPs from GitHub Releases, then choose Import offline package in Settings."),
      ],
      [
        uiText("通过网盘资源下载（国内网络推荐）", "Download via cloud drives (recommended in Mainland China)"),
        uiText("从夸克网盘或百度网盘下载同版本离线包，下载后同样在配置界面导入，国内访问更稳定。", "Download matching offline packages from Quark Drive or Baidu Netdisk for faster domestic access, then import them in Settings."),
      ],
    ]
    for (const [title, detail] of entries) {
      const item = element("li")
      item.append(element("strong", "", title), element("span", "", detail))
      methods.append(item)
    }
    panel.append(label, methods)
  }

  function render() {
    if (disposed) return
    help?.dispose()
    help = undefined
    const hadFocus = panel.contains(document.activeElement)
    const focusedAction = hadFocus ? (document.activeElement as HTMLElement).dataset.onboardingAction : undefined
    const restoreFocus = () => {
      if (!panel.open || !hadFocus) return
      const target = focusedAction ? panel.querySelector<HTMLButtonElement>(`[data-onboarding-action="${focusedAction}"]:not(:disabled)`) : null
      ;(target ?? panel.querySelector<HTMLElement>("h2"))?.focus()
    }
    panel.replaceChildren()
    panel.dataset.onboardingStep = view === "step" ? progress.stage : view
    renderBanner()
    if (view === "skip") {
      heading(
        uiText("确定跳过入门教学？", "Skip the getting started guide?"),
        uiText(
          "跳过后可直接使用内置免密钥翻译等基础功能；未完成 AI 配置时，AI 对话与论文解析暂不可用；未安装本地引擎时，PDF 对照翻译与扫描文档识别暂不可用。你可以随时从「帮助 → 入门教学」重新开始。",
          "Built-in keyless translation works even if you skip. Without AI setup, AI chat and paper analysis will be unavailable; without local engines, PDF parallel translation and scanned document OCR will be unavailable. Reopen this guide from Help → Interactive tutorial at any time.",
        ),
      )
      if (busy === "hello") panel.append(element("p", "jdx-onboarding-description", uiText("已发起的对话会继续运行，可在对话中查看或停止。", "The conversation already started will continue. View or stop it in Chat.")))
      controls().append(button("continue", uiText("继续引导", "Continue guide"), () => { view = "step"; render(); show() }, true), button("confirm-skip", uiText("确认跳过", "Skip guide"), () => finish(true)))
      restoreFocus()
      return
    }
    if (view === "community") {
      const completed = progress.stage === "community-completed"
      panel.append(element("p", "jdx-onboarding-eyebrow", completed ? uiText("入门教学 · 第 4 / 4 步", "Getting started · Step 4 of 4") : uiText("入门教学", "Getting started")))
      heading(
        completed ? uiText("最后一步：加入 QQ 交流群", "Final step: Join our QQ community") : uiText("已跳过入门教学", "Getting started guide skipped"),
        uiText("欢迎加入 Jadense in Zotero QQ 交流群，交流使用经验、获取更新动态，遇到问题也可以在群内寻求帮助。", "Join the Jadense in Zotero QQ community to share tips, follow updates, and ask for help."),
      )
      const group = element("p", "jdx-onboarding-community", "QQ 455214858")
      group.id = "jadense-onboarding-qq"
      panel.append(group)
      controls().append(button("copy-qq", uiText("复制群号", "Copy group number"), () => {
        void copyTextToClipboard(host, "455214858").then(copied => {
          if (!disposed && view === "community") note(copied ? uiText("已复制群号。", "Group number copied.") : uiText("复制失败，请手动复制：455214858", "Copy failed. Copy this number manually: 455214858"), copied ? "success" : "error")
        })
      }), button("close-community", uiText("开始使用", "Start using Jadense"), closeCommunity, true))
      status()
      restoreFocus()
      return
    }
    const index = progress.stage === "intro" ? 1 : progress.stage === "choose" || progress.stage === "configure" || progress.stage === "hello" ? 2 : 3
    panel.append(element("p", "jdx-onboarding-eyebrow", uiText(`入门教学 · 第 ${index} / 4 步`, `Getting started · Step ${index} of 4`)))
    if (progress.stage === "intro") {
      renderIntro()
    } else if (progress.stage === "choose") {
      heading(
        uiText("配置 AI 对话", "Set up AI chat"),
        uiText("如需使用 AI 论文对话、文献解析或图表解读，可选择下方任一方式配置（后续随时可切换）：", "To use AI paper chat, literature analysis, or figure explanation, choose a setup method below (you can switch anytime):"),
      )
      const tip = element("div", "jdx-onboarding-callout")
      tip.append(
        element("strong", "", uiText("单纯使用翻译等功能，可以不用配置 AI 模型", "No AI model needed for translation alone")),
        element("p", "", uiText("插件已内置 6 种免密钥机器翻译，划词翻译、简阅模式与 PDF 对照翻译等均不依赖 AI 模型；只需翻译时可直接进入下一步。", "6 built-in keyless machine translators work out of the box for selection, Reading mode, and PDF parallel translation. Continue without AI if you only need translation.")),
      )
      panel.append(tip)
      const options = element("div", "jdx-onboarding-options")
      for (const route of ["byok", "jadense"] as const) {
        const option = button(`route-${route}`, "", () => {
          progress.route = route
          delete progress.aiSkipped
          step("configure")
          openSettings(route === "byok" ? "ai" : "connection")
        })
        const body = element("span", "jdx-onboarding-option-body")
        body.append(
          element("strong", "", route === "byok" ? uiText("使用自己的 API 密钥（BYOK）", "Bring your own API key (BYOK)") : uiText("通过攻玉账号授权", "Authorize with a Jadense account")),
          element("span", "", route === "byok"
            ? uiText("在「设置 → BYOK」配置服务商、API 地址、密钥与模型；请求直接发往所选服务商，无需额外账号。", "Configure your provider, API endpoint, key, and model in Settings → BYOK. Requests go directly to your provider with no extra account.")
            : uiText("在「设置 → 连接攻玉」点击「连接攻玉账号」，在系统浏览器确认授权即可自动连接（无需手动复制令牌），启用攻玉内置模型与文献单向同步。", "Click Connect Jadense account in Settings → Connect Jadense and confirm authorization in your system browser—no manual token copying needed—for built-in Jadense models and one-way sync.")),
        )
        option.append(body, createChevron(document, "jdx-onboarding-option-chevron", "right", 16))
        options.append(option)
      }
      panel.append(options)
      controls().append(
        button("skip-ai", uiText("暂不配置 AI，继续下一步", "Continue without AI"), () => { delete progress.route; progress.aiSkipped = true; step("engines-choice") }),
        button("back-intro", uiText("上一步", "Back"), () => step("intro")),
      )
    } else if (progress.stage === "configure") {
      heading(
        progress.route === "jadense" ? uiText("完成攻玉账号授权并选择对话模型", "Authorize your Jadense account and choose a Chat model") : uiText("保存 BYOK 配置并选择对话模型", "Save your BYOK setup and choose a Chat model"),
        progress.route === "jadense"
          ? uiText("在「设置 → 连接攻玉」点击「连接攻玉账号」，在打开的系统浏览器中登录并确认「授权此设备」（无需手动复制令牌）。授权自动完成后，再到「设置 → 功能配置」确认可用的对话模型，返回此教学检查配置。", "Click “Connect Jadense account” in Settings → Connect Jadense, then sign in and confirm “Authorize this device” in your system browser—no manual token copying required. Once authorized, confirm an available Chat model in Settings → Feature settings and return here.")
          : uiText("在「设置 → BYOK」保存服务商与模型，再到「设置 → 功能配置」将对话设为该模型。保存后返回此教学检查配置。", "Save a provider and model in Settings → BYOK, then select that model for Chat in Settings → Feature settings. Return here after saving."),
      )
      controls().append(
        button("open-config", progress.route === "jadense" ? uiText("前往授权攻玉账号", "Authorize Jadense account") : uiText("配置 BYOK", "Set up BYOK"), () => openSettings(progress.route === "jadense" ? "connection" : "ai")),
        button("open-models", uiText("选择对话模型", "Choose Chat model"), () => openSettings("features")),
      )
      controls().append(
        button("verify-config", uiText("已完成，检查并继续", "Done — check and continue"), verifyConfig, true),
        button("change-route", uiText("更换配置方式", "Change setup method"), () => step("choose")),
      )
    } else if (progress.stage === "hello") {
      heading(
        uiText("发起第一条「你好」对话", "Send your first hello"),
        uiText("点击后，会使用当前对话模型发送「你好」。这是真实模型请求，可能产生服务商费用或消耗攻玉积分；收到完整回复后将进入下一步。", "Click to send “你好” using your current Chat model. This is a real model request and may incur provider charges or use Jadense credits. A complete reply is required to continue."),
      )
      const send = button("send-hello", busy === "hello" ? uiText("正在等待回复…", "Waiting for a reply…") : uiText("发送「你好」", "Send hello"), () => { void sendHello() }, true)
      send.disabled = busy !== null
      controls().append(send, button("open-chat", uiText("查看对话", "View conversation"), () => { hide(); actions.openChat() }))
      if (!busy) controls().append(
        button("open-config", uiText("修复配置", "Update setup"), () => openSettings(progress.route === "jadense" ? "connection" : "ai")),
        button("open-models", uiText("更换对话模型", "Change Chat model"), () => openSettings("features")),
        button("change-route", uiText("更换配置方式", "Change setup method"), () => step("choose")),
      )
    } else if (progress.stage === "engines-choice") {
      heading(
        uiText("需要 PDF 对照翻译等功能？建议安装引擎", "Need PDF parallel translation? Install local engines"),
        progress.helloCompleted
          ? uiText("第一条对话已成功。如果需要使用 PDF 对照翻译（版面解析引擎）或扫描件识别（本机 OCR 引擎），最好安装对应引擎；只用划词翻译、简阅和普通 PDF 提问时可先暂不安装。", "Your first conversation succeeded. For layout-preserving PDF parallel translation (PDF layout engine) or scanned PDF recognition (local OCR engine), installing the local engines is recommended. You can skip them if you only use selection translation, Reading mode, or standard PDFs.")
          : uiText("如果需要使用 PDF 对照翻译（版面解析引擎）或扫描件识别（本机 OCR 引擎），最好安装对应引擎；只用划词翻译、简阅和普通 PDF 阅读时可先暂不安装。", "For layout-preserving PDF parallel translation (PDF layout engine) or scanned PDF recognition (local OCR engine), installing the local engines is recommended. You can skip them if you only use selection translation, Reading mode, or standard PDFs."),
      )
      appendEngineMethodsSummary()
      const row = controls()
      row.append(
        button("need-engines", uiText("需要，去安装引擎", "Yes, set up engines"), () => step("engines"), true),
        button("no-engines", uiText("暂不需要，下一步", "Not now, next"), () => finish(false)),
      )
      if (!progress.helloCompleted) row.append(button("back-choose", uiText("返回 AI 配置", "Back to AI setup"), () => { delete progress.aiSkipped; step("choose") }))
    } else if (progress.stage === "engines") {
      heading(
        uiText("安装 OCR 与 PDF 版面解析引擎", "Install OCR and PDF layout engines"),
        uiText("可根据网络环境任选以下三种方式安装：有海外网络环境推荐在配置界面直接安装；国内网络或下载受限时，推荐从 GitHub Releases 或网盘资源下载离线包导入。", "Choose one of three methods based on your network: install directly in Settings with an overseas connection, or download offline packages from GitHub Releases or Netdisk and import them."),
      )
      panel.append(element("h3", "jdx-onboarding-section-title", uiText("方式一：配置界面直接安装（推荐有海外网络环境）", "Method 1: Install directly in Settings (recommended with overseas network)")))
      const enginesList = element("div", "jdx-onboarding-engine-list")
      for (const engine of ["ocr", "pdf"] as const) {
        const row = element("div", "jdx-onboarding-engine-row")
        const label = engine === "ocr" ? uiText("OCR 引擎", "OCR engine") : uiText("PDF 版面解析引擎", "PDF layout engine")
        row.append(element("span", "", label), element("span", "jdx-onboarding-engine-state", engines ? (engines[engine] ? uiText("已就绪", "Ready") : uiText("尚未就绪", "Not ready")) : uiText("待检测", "Not checked")))
        row.append(button(engine === "ocr" ? "open-ocr" : "open-layout", uiText("打开安装设置", "Open installation settings"), () => openSettings(engine === "ocr" ? "ocr" : "layout")))
        enginesList.append(row)
      }
      panel.append(enginesList)
      const check = button("check-engines", busy === "engines" ? uiText("正在检测…", "Checking…") : uiText("检测安装结果", "Check installation"), () => { void checkEngines() }, !engines?.ocr || !engines?.pdf)
      check.disabled = busy !== null
      const row = controls()
      row.append(check)
      if (engines?.ocr && engines.pdf) row.append(button("finish", uiText("完成，进入下一步", "Continue to last step"), () => finish(false), true))
      controls().append(
        button("offline-help", helpExpanded ? uiText("收起 GitHub / 网盘离线下载说明", "Hide GitHub / Netdisk offline downloads") : uiText("查看 GitHub / 网盘离线下载说明", "View GitHub / Netdisk offline downloads"), () => { helpExpanded = !helpExpanded; render() }),
        button("back-engines-choice", uiText("上一步", "Back"), () => step("engines-choice")),
      )
    }
    status()
    if (progress.stage === "engines" && helpExpanded) {
      const helpRoot = element("div", "jdx-onboarding-offline")
      panel.append(helpRoot)
      help = appendOnboardingEngineHelp(document, host, helpRoot, {
        title: uiText("方式二与方式三：GitHub Releases / 网盘资源下载离线包", "Methods 2 & 3: Download from GitHub Releases or cloud drives"),
        introduction: uiText(
          "无海外网络环境或在线准备较慢时，可从下方 GitHub Releases 或网盘资源（夸克网盘、百度网盘）下载匹配当前插件版本的完整离线套装或独立 OCR、PDF 版面解析引擎 ZIP，再到配置界面导入。",
          "Without an overseas network or if online setup is slow, download the complete offline kit or matching OCR and PDF layout engine ZIPs from GitHub Releases or cloud drives (Quark Drive / Baidu Netdisk) below, then import them in Settings.",
        ),
      })
    }
    const footer = element("div", "jdx-onboarding-footer")
    footer.append(button("skip", uiText("跳过教学", "Skip guide"), requestSkip))
    panel.append(footer)
    restoreFocus()
  }

  if (shouldOpen) { save(); render(); show() } else banner.hidden = true
  return {
    /** 老用户可主动重开；未完成时继续进度，进行中的请求不重复发送。 */
    restart() {
      if (disposed) return
      if (!active && !isCommunity(progress.stage)) { progress = { ...initial }; engines = null; helpExpanded = false; active = true; save() }
      view = isCommunity(progress.stage) ? "community" : "step"
      message = ""
      render()
      show()
    },
    dispose() {
      if (disposed) return
      disposed = true
      help?.dispose()
      panel.removeEventListener("cancel", cancel)
      if (panel.open) panel.close()
      panel.replaceChildren()
      banner.remove()
      if (content) delete content.dataset.onboardingActive
    },
  }
}
