import { afterSettingsWrite } from "./settings-save"
import { settingsPrefs } from "./settings-store"
import { copyTextToClipboard } from "./connection-display"
import { appendOnboardingEngineHelp } from "./onboarding-engine-help"
import { ONBOARDING_FEATURES, renderOnboardingPreview, type OnboardingFeature, type OnboardingFeatureId } from "./onboarding-features"
import { createXiaoyuPortrait } from "./onboarding-xiaoyu"
import type { ZoteroLike } from "./runtime"
import { observeTelemetryEnabled, readTelemetryEnabled, saveTelemetryEnabled } from "./telemetry-state"
import { uiText } from "./ui-preferences"

export const QUICK_START_SHOWN_PREF_KEY = "extensions.jadenseInZotero.quickStartShown"
export const ONBOARDING_PROGRESS_PREF_KEY = "extensions.jadenseInZotero.onboardingProgress"

type Stage = "welcome" | "intro" | "choose" | "configure" | "community-completed" | "community-skipped" | "completed" | "skipped"
type Progress = { version: 2; stage: Stage; features: OnboardingFeatureId[] }
type TranslationScope = "selection" | "document"
type Engine = "ocr" | "layout"
export type SetupStatus = { ready: boolean; issue?: string; pending?: boolean }
export type ModelSetup = { id: "chat" | "translation" | "analysis"; status: SetupStatus }
export type OnboardingSettingsTarget = "connection" | "ai" | "chat" | "translation" | "analysis" | "selection" | "document" | "ocr" | "layout" | "radar"
export type ManagerQuickStartActions = {
  openSettings(target: OnboardingSettingsTarget): void
  getModels(needed: Array<ModelSetup["id"]>, figure: boolean): ModelSetup[]
  getTranslation(scope: TranslationScope): "ai" | "machine" | "local"
  useKeylessTranslation(scope: TranslationScope): boolean | Promise<boolean>
  getEngine(engine: Engine): SetupStatus
  checkEngine(engine: Engine, signal: AbortSignal): Promise<SetupStatus>
  getConnection(): SetupStatus
  getRadarModel(): SetupStatus
  openStar(): void
  noteCommunitySeen(): void
}

const TOTAL_STEPS = 5
const stages: readonly Stage[] = ["welcome", "intro", "choose", "configure", "community-completed", "community-skipped", "completed", "skipped"]
const featureGroups = [
  ["reading", "阅读与翻译", "Reading & translation"],
  ["research", "问答与解析", "Ask & analyze"],
  ["library", "整理与发现", "Organize & discover"],
] as const
const translationFeatures = {
  selection: ["selection-translation", "outline-translation"],
  document: ["reading-translation", "bilingual-pdf"],
} as const satisfies Record<TranslationScope, readonly OnboardingFeatureId[]>
const engineFeatures = {
  ocr: ["scanned-ocr"],
  layout: ["bilingual-pdf"],
} as const satisfies Record<Engine, readonly OnboardingFeatureId[]>
const groupNumber = "455214858"
const text = (pair: readonly [string, string]) => uiText(pair[0], pair[1])
const initialProgress = (): Progress => ({ version: 2, stage: "welcome", features: [] })
const finalized = (stage: Stage) => stage === "completed" || stage === "skipped"
const community = (stage: Stage) => stage === "community-completed" || stage === "community-skipped"

function readProgress(host: ZoteroLike): Progress | null {
  try {
    const raw = settingsPrefs(host)?.get(ONBOARDING_PROGRESS_PREF_KEY, true)
    const value: unknown = typeof raw === "string" ? JSON.parse(raw) : raw
    if (!value || typeof value !== "object") return null
    const row = value as Record<string, unknown>
    if (row.version !== 2) {
      if (row.stage === "completed" || row.stage === "skipped" ||
        row.stage === "community-completed" || row.stage === "community-skipped") return { ...initialProgress(), stage: row.stage }
      if (row.stage === "intro") return { ...initialProgress(), stage: "welcome" }
      if (["choose", "configure", "hello", "engines-choice", "engines"].includes(String(row.stage))) {
        return { ...initialProgress(), stage: "choose" }
      }
      return null
    }
    if (!stages.includes(row.stage as Stage)) return null
    const features: unknown[] = Array.isArray(row.features) ? row.features : []
    return { version: 2, stage: row.stage as Stage, features: ONBOARDING_FEATURES.filter(feature => features.includes(feature.id)).map(feature => feature.id) }
  } catch { return null }
}

export function shouldShowManagerQuickStart(host: ZoteroLike) {
  const progress = readProgress(host)
  if (progress) return !finalized(progress.stage)
  try {
    const value = settingsPrefs(host)?.get(QUICK_START_SHOWN_PREF_KEY)
    return value !== true && value !== "true"
  } catch { return true }
}

export function markManagerQuickStartShown(host: ZoteroLike) {
  try { void Promise.resolve(settingsPrefs(host)?.set(QUICK_START_SHOWN_PREF_KEY, true)).catch(() => {}) } catch { /* 偏好写入失败时保留当前窗口状态。 */ }
}

export function wireManagerQuickStart(document: Document, host: ZoteroLike | null, actions: ManagerQuickStartActions, options?: { deferAutoShow?: boolean }) {
  const dialog = document.getElementById("jadense-quick-start-dialog") as HTMLDialogElement | null
  if (!host || !dialog) return { restart() {}, dispose() {} }
  const zotero = host, panel = dialog
  let progress = readProgress(zotero) ?? initialProgress()
  let active = shouldShowManagerQuickStart(zotero)
  let confirmingSkip = false, disposed = false, offlineHelp = false, communitySeen = false
  let opener: HTMLElement | null = null
  let lastPreview: OnboardingFeature = ONBOARDING_FEATURES[0]
  let message = "", messageKind: "error" | "success" = "error"
  let settingsTarget: OnboardingSettingsTarget | undefined
  let setupScroll = 0
  let help: { dispose(): void } | undefined
  let stopTelemetryObserver: (() => void) | undefined
  const engineStatus = new Map<Engine, SetupStatus>()
  const checks = new Map<Engine, AbortController>()
  const content = document.querySelector<HTMLElement>(".jdx-manager-content")
  const banner = element("section", "jdx-onboarding-progress")
  banner.id = "jadense-onboarding-progress"
  ;(content ?? document.body).prepend(banner)
  panel.classList.add("jdx-onboarding-dialog")

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", textValue = ""): HTMLElementTagNameMap[K] {
    const node = document.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElementTagNameMap[K]
    node.className = className
    if (textValue) node.textContent = textValue
    return node
  }
  function button(action: string, label: string, run: () => void, variant: "primary" | "secondary" | "ghost" = "secondary") {
    const cls = variant === "primary" ? "jdx-manager-primary" : variant === "ghost" ? "jdx-onboarding-ghost" : ""
    const node = element("button", cls, label)
    node.type = "button"
    node.id = "jadense-onboarding-" + action
    node.dataset.onboardingAction = action
    node.addEventListener("click", run)
    return node
  }
  function body() { return panel.querySelector<HTMLElement>(".jdx-onboarding-body")! }
  function save() {
    try { void Promise.resolve(settingsPrefs(zotero)?.set(ONBOARDING_PROGRESS_PREF_KEY, JSON.stringify(progress), true)).catch(() => {}) } catch { /* 当前窗口仍保留进度。 */ }
  }
  function stopChecks() {
    for (const check of checks.values()) check.abort()
    checks.clear()
  }
  function transition(stage: Stage) {
    stopChecks()
    progress.stage = stage
    message = ""
    confirmingSkip = false
    setupScroll = 0
    save()
    render()
    show()
  }
  function stepIndicator(step: number) {
    const wrap = element("div", "jdx-onboarding-step")
    const track = element("span", "jdx-onboarding-step-track")
    track.setAttribute("aria-hidden", "true")
    for (let index = 1; index <= TOTAL_STEPS; index++) {
      const segment = element("span", "jdx-onboarding-step-dot")
      if (index < step) segment.dataset.state = "done"
      else if (index === step) segment.dataset.state = "current"
      track.append(segment)
    }
    const caption = element("span", "jdx-onboarding-step-label", uiText("第 " + step + " / " + TOTAL_STEPS + " 步", "Step " + step + " of " + TOTAL_STEPS))
    wrap.append(track, caption)
    return wrap
  }
  function heading(title: string, description: string, step?: number, lead?: Element) {
    const header = element("header", "jdx-onboarding-header")
    const titleNode = element("h2", "", title)
    titleNode.id = "jadense-quick-start-title"
    titleNode.tabIndex = -1
    if (lead) {
      const titleRow = element("div", "jdx-onboarding-header-title-row")
      titleRow.append(lead, titleNode)
      header.append(titleRow)
    } else {
      header.append(titleNode)
    }
    if (step) header.append(stepIndicator(step))
    if (description) header.append(element("p", "jdx-onboarding-description", description))
    panel.append(header, element("div", "jdx-onboarding-body"))
  }
  function footer(...children: HTMLElement[]) {
    const controls = element("footer", "jdx-onboarding-footer")
    controls.append(...children)
    panel.append(controls)
  }
  function skipButton() {
    return button("skip", uiText("我先自己逛逛", "Explore on my own"), requestSkip, "ghost")
  }
  function focusPanel() {
    panel.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true })
  }
  function show() {
    if (!panel.open) {
      opener = document.activeElement as HTMLElement | null
      panel.showModal()
    }
    renderBanner()
    focusPanel()
  }
  function hide() {
    if (panel.open) panel.close()
    renderBanner()
  }
  function resume() {
    if (settingsTarget === "ocr" || settingsTarget === "layout") engineStatus.delete(settingsTarget)
    settingsTarget = undefined
    message = ""
    confirmingSkip = false
    render()
    show()
    if (progress.stage === "configure") body().scrollTop = setupScroll
  }
  function renderBanner() {
    banner.replaceChildren()
    banner.hidden = !active || panel.open || community(progress.stage)
    if (content) content.dataset.onboardingActive = String(!banner.hidden)
    banner.dataset.onboardingStep = progress.stage
    if (banner.hidden) return
    banner.setAttribute("aria-label", uiText("入门教学进度", "Getting started progress"))
    banner.append(
      element("span", "jdx-onboarding-progress-label", uiText("小玉在等你 · 配好后点右侧继续引导", "Xiaoyu is waiting · Continue once your settings are saved")),
      button("resume", uiText("回到引导", "Back to guide"), resume, "primary"),
      button("banner-skip", uiText("先不配了", "Skip"), requestSkip, "ghost"),
    )
  }
  function requestSkip() {
    confirmingSkip = true
    render()
    show()
  }
  function finish(skipped: boolean) {
    markManagerQuickStartShown(zotero)
    transition(skipped ? "community-skipped" : "community-completed")
  }
  function closeCommunity() {
    progress.stage = progress.stage === "community-skipped" ? "skipped" : "completed"
    save()
    active = false
    hide()
    const target = opener?.isConnected && !banner.contains(opener) ? opener : document.getElementById("jadense-manager-onboarding")
    target?.focus()
  }
  function cancel(event: Event) {
    event.preventDefault()
    if (community(progress.stage)) closeCommunity()
    else if (confirmingSkip) resume()
    else requestSkip()
  }
  panel.addEventListener("cancel", cancel)

  function refresh() {
    const focus = (document.activeElement as HTMLElement | null)?.dataset.onboardingAction
    const scrollTop = body()?.scrollTop ?? 0
    render()
    body().scrollTop = scrollTop
    if (panel.open && focus) {
      const next = panel.querySelector<HTMLButtonElement>('[data-onboarding-action="' + focus + '"]:not(:disabled)')
      if (next) next.focus({ preventScroll: true })
      else focusPanel()
    }
  }
  function setMessage(nextText: string, kind: typeof messageKind = "error") {
    message = nextText
    messageKind = kind
    refresh()
  }
  function status(container: HTMLElement, statusText: string, kind: "error" | "success" | "info" = "info") {
    const node = element("p", "jdx-manager-inline-status", statusText)
    node.dataset.kind = kind
    node.setAttribute("role", "status")
    container.append(node)
  }
  function openSettings(target: OnboardingSettingsTarget) {
    setupScroll = body().scrollTop
    settingsTarget = target
    hide()
    try { actions.openSettings(target) } catch {
      settingsTarget = undefined
      setMessage(uiText("设置页刚刚没打开，你可以先点左侧齿轮进入设置。", "Settings couldn’t open right now. You can open Settings from the sidebar gear icon."))
      show()
    }
  }
  function openButton(target: OnboardingSettingsTarget, label: string, variant: "primary" | "secondary" | "ghost" = "secondary") {
    return button("open-" + target, label, () => openSettings(target), variant)
  }

  function svgIcon(paths: readonly string[], size: number, strokeWidth = "1.8") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 24 24")
    svg.setAttribute("width", String(size))
    svg.setAttribute("height", String(size))
    svg.setAttribute("fill", "none")
    svg.setAttribute("stroke", "currentColor")
    svg.setAttribute("stroke-width", strokeWidth)
    svg.setAttribute("stroke-linecap", "round")
    svg.setAttribute("stroke-linejoin", "round")
    svg.setAttribute("aria-hidden", "true")
    svg.setAttribute("focusable", "false")
    for (const d of paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
      path.setAttribute("d", d)
      svg.append(path)
    }
    return svg
  }

  function renderWelcome() {
    const header = element("header", "jdx-onboarding-welcome-top")
    header.append(stepIndicator(1))
    const stage = element("div", "jdx-onboarding-body jdx-onboarding-welcome")
    const art = element("div", "jdx-onboarding-welcome-art")
    art.append(createXiaoyuPortrait(document, "hero"))
    const title = element("h2", "jdx-onboarding-welcome-title", uiText("你好，我是小玉", "Hi, I’m Xiaoyu"))
    title.id = "jadense-quick-start-title"
    title.tabIndex = -1
    const lead = element("p", "jdx-onboarding-welcome-lead", uiText(
      "我是住在你 Zotero 里的读论文搭子。看外文卡壳、双栏排版太挤、图表公式一时看不懂，或者文库越攒越乱时，都可以随时叫我。",
      "I’m your reading companion inside Zotero. Whenever a dense paper, tricky figure, unfamiliar term, or growing library slows you down, I’m right here.",
    ))
    const notice = element("section", "jdx-onboarding-welcome-notice")
    notice.setAttribute("aria-labelledby", "jadense-onboarding-pricing-title")
    const noticeHead = element("div", "jdx-onboarding-welcome-notice-head")
    const noticeIcon = element("span", "jdx-onboarding-welcome-notice-icon")
    noticeIcon.setAttribute("aria-hidden", "true")
    noticeIcon.append(svgIcon([
      "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      "m9 12 2 2 4-4",
    ], 15, "1.9"))
    const noticeTitle = element("h3", "jdx-onboarding-welcome-notice-title", uiText(
      "先跟你说清楚费用的事，用着更放心",
      "A quick note on pricing before we start",
    ))
    noticeTitle.id = "jadense-onboarding-pricing-title"
    noticeHead.append(noticeIcon, noticeTitle)
    const noticeList = element("ul", "jdx-onboarding-welcome-notice-list")
    const noticeItems: ReadonlyArray<ReadonlyArray<{ text: string; strong?: boolean }>> = [
      [
        { text: uiText("插件功能本身不收费", "The plugin itself is free"), strong: true },
        { text: uiText("，装好就能安心用。", "—install it and use its features at no cost.") },
      ],
      [
        { text: uiText("涉及 AI 的功能，你可以自行接入 AI", "For AI features, you can connect your own AI"), strong: true },
        { text: uiText("，插件并没有强制收费。", "—the plugin never requires you to pay.") },
      ],
      [
        { text: uiText("攻玉也提供多模型聚合 API", "Jadense also offers a multi-model API"), strong: true },
        { text: uiText("，登录攻玉账号就能付费使用；", "—sign in to a Jadense account for paid use; ") },
        { text: uiText("不登录攻玉账号也完全不影响插件功能完整性", "staying signed out won’t limit any plugin features"), strong: true },
        { text: uiText("。", ".") },
      ],
    ]
    for (const segments of noticeItems) {
      const item = element("li", "jdx-onboarding-welcome-notice-item")
      const mark = element("span", "jdx-onboarding-welcome-notice-mark")
      mark.setAttribute("aria-hidden", "true")
      mark.append(svgIcon(["M20 6 9 17l-5-5"], 14, "2.2"))
      const copy = element("span", "jdx-onboarding-welcome-notice-copy")
      for (const segment of segments) {
        copy.append(segment.strong ? element("strong", "", segment.text) : document.createTextNode(segment.text))
      }
      item.append(mark, copy)
      noticeList.append(item)
    }
    notice.append(noticeHead, noticeList)
    const note = element("p", "jdx-onboarding-welcome-note", uiText(
      "别急，我们慢慢看。接下来一两分钟，我先带你逛逛能帮上什么忙，再只准备你用得上的部分，其余的都可以先放着。",
      "No rush—we’ll take it one step at a time. First I’ll show you what I can help with, then we’ll only set up what you plan to use.",
    ))
    stage.append(art, title, lead, notice, note)
    panel.append(header, stage)
    footer(
      button("start-tour", uiText("好呀，带我看看", "Show me around"), () => transition("intro"), "primary"),
      skipButton(),
    )
  }

  function renderCatalog(intro: boolean) {
    heading(
      intro ? uiText("先逛逛我能帮上哪些忙", "See what I can help with") : uiText("先挑几样最想用的吧", "Pick what you’d like to try first"),
      intro
        ? uiText("别急，鼠标移过去就能在左边看到真实效果。遇到顺手的功能，顺便把右侧开关打开就行，待会只配你挑中的这几样。", "Take your time—hover or focus any item to preview it on the left. Toggle on whatever looks handy, and we’ll only set up your picks.")
        : uiText("不用一次全选，挑眼下最用得上的就行；暂时不选也没关系，下一步我会按你的选择列出需要准备什么。", "No need to pick everything now—just check what helps today. Skipping them all is fine too; next I’ll list only what your choices need."),
      intro ? 2 : 3,
    )
    const catalog = element("div", intro ? "jdx-onboarding-catalog jdx-onboarding-catalog-with-preview" : "jdx-onboarding-catalog")
    const list = element(intro ? "section" : "div", "jdx-onboarding-feature-list")
    if (intro) list.setAttribute("aria-label", uiText("功能列表", "Features"))
    const count = element("span", "jdx-onboarding-count")
    count.setAttribute("role", "status")
    const updateCount = () => {
      count.textContent = progress.features.length
        ? uiText("已挑 " + progress.features.length + " 项", progress.features.length + " picked")
        : uiText("还没挑选，随时可开", "None picked yet")
    }
    const preview = element("aside", "jdx-onboarding-preview-pane")
    preview.tabIndex = 0
    preview.setAttribute("aria-label", uiText("功能效果预览", "Feature preview"))
    const showPreview = (feature: OnboardingFeature) => {
      if (!intro || preview.dataset.onboardingPreview === feature.id) return
      lastPreview = feature
      preview.dataset.onboardingPreview = feature.id
      preview.replaceChildren(renderOnboardingPreview(document, feature))
      preview.scrollTop = 0
      list.querySelector("[data-preview-current]")?.removeAttribute("data-preview-current")
      list.querySelector('[data-onboarding-feature="' + feature.id + '"]')?.closest("label")?.setAttribute("data-preview-current", "")
    }
    for (const [group, zh, en] of featureGroups) {
      const section = element("section", "jdx-onboarding-feature-group")
      section.append(element(intro ? "h4" : "h3", "", uiText(zh, en)))
      for (const feature of ONBOARDING_FEATURES.filter(candidate => candidate.group === group)) {
        const card = element("label", "jdx-onboarding-feature")
        const copy = element("span", "jdx-onboarding-feature-copy")
        const title = element("strong", "", text(feature.label))
        title.id = "jadense-onboarding-feature-title-" + feature.id
        const detail = element("span", "jdx-onboarding-feature-detail", text(intro ? feature.tagline : feature.requirement))
        detail.id = "jadense-onboarding-feature-detail-" + feature.id
        copy.append(title, detail)
        const input = element("input", "jdx-onboarding-feature-input")
        input.type = "checkbox"
        if (intro) input.setAttribute("role", "switch")
        input.dataset.onboardingFeature = feature.id
        input.setAttribute("aria-labelledby", title.id)
        input.setAttribute("aria-describedby", detail.id)
        input.checked = progress.features.includes(feature.id)
        input.addEventListener("change", () => {
          progress.features = input.checked ? [...progress.features, feature.id] : progress.features.filter(id => id !== feature.id)
          save()
          showPreview(feature)
          updateCount()
        })
        card.append(copy, input)
        if (intro) {
          input.addEventListener("focus", () => {
            showPreview(feature)
            card.scrollIntoView?.({ block: "nearest" })
          })
          // 键盘聚焦滚动时，停住的指针可能进入别的卡片。只在指针主动移动时切换演示。
          card.addEventListener("pointermove", event => {
            if (event.pointerType !== "touch") showPreview(feature)
          })
          const track = element("span", "jdx-onboarding-feature-switch")
          track.setAttribute("aria-hidden", "true")
          card.append(track)
        } else {
          input.classList.add("jdx-onboarding-feature-check-input")
          const box = element("span", "jdx-onboarding-feature-check")
          box.setAttribute("aria-hidden", "true")
          const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
          svg.setAttribute("viewBox", "0 0 16 16")
          svg.setAttribute("width", "11")
          svg.setAttribute("height", "11")
          svg.setAttribute("aria-hidden", "true")
          svg.setAttribute("focusable", "false")
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
          path.setAttribute("d", "M3.2 8.4 6.4 11.4 12.8 4.8")
          path.setAttribute("fill", "none")
          path.setAttribute("stroke", "currentColor")
          path.setAttribute("stroke-width", "2")
          path.setAttribute("stroke-linecap", "round")
          path.setAttribute("stroke-linejoin", "round")
          svg.append(path)
          box.append(svg)
          card.append(box)
        }
        section.append(card)
      }
      list.append(section)
    }
    updateCount()
    if (intro) {
      catalog.append(preview, list)
      showPreview(lastPreview)
      footer(
        button("back-welcome", uiText("上一步", "Back"), () => transition("welcome")),
        button("start-setup", uiText("下一步，确认功能", "Next: confirm picks"), () => transition("choose"), "primary"),
        count,
        skipButton(),
      )
    } else {
      catalog.append(list)
      footer(
        button("back-intro", uiText("上一步", "Back"), () => transition("intro")),
        button("continue-to-setup", uiText("看看要准备什么", "See what to set up"), () => transition("configure"), "primary"),
        count,
        skipButton(),
      )
    }
    body().append(catalog)
  }

  function readSetup(read: () => SetupStatus): SetupStatus {
    try { return read() } catch { return { ready: false, issue: uiText("刚刚没读到这项配置，可以点开设置看一眼。", "Couldn’t read this setting right now—check it in Settings.") } }
  }
  async function inspectEngine(engine: Engine) {
    if (checks.has(engine)) return
    const controller = new AbortController()
    checks.set(engine, controller)
    refresh()
    try {
      const result = await actions.checkEngine(engine, controller.signal)
      if (!controller.signal.aborted) engineStatus.set(engine, result)
    } catch {
      if (!controller.signal.aborted) engineStatus.set(engine, { ready: false, issue: uiText("这次没确认到安装结果，可以到引擎设置里再看看。", "Couldn’t verify the installation. Check it in engine settings.") })
    } finally {
      if (checks.get(engine) === controller) checks.delete(engine)
      if (!disposed && !controller.signal.aborted && panel.open && !confirmingSkip && progress.stage === "configure") refresh()
    }
  }

  function renderSetup() {
    const selected = ONBOARDING_FEATURES.filter(feature => progress.features.includes(feature.id))
    const includes = (...ids: OnboardingFeatureId[]) => ids.some(id => progress.features.includes(id))
    const names = (ids: readonly OnboardingFeatureId[]) => selected.filter(feature => ids.includes(feature.id)).map(feature => text(feature.label)).join(uiText("、", ", "))
    const pending: string[] = []
    const taskList = element("div", "jdx-onboarding-tasks")
    const task = (key: string, title: string, uses: string, state: SetupStatus) => {
      if (!state.ready) pending.push(title)
      const row = element("section", "jdx-onboarding-task")
      row.dataset.onboardingTask = key
      row.dataset.ready = String(state.ready)
      if (state.pending && !state.ready) row.dataset.pending = "true"
      const titleRow = element("div", "jdx-onboarding-task-heading")
      titleRow.append(element("h3", "", title))
      const marker = element("span", "jdx-onboarding-task-state", state.ready
        ? uiText("已就绪", "Ready")
        : state.pending ? uiText("待检测", "Not checked") : uiText("待准备", "To set up"))
      titleRow.append(marker)
      row.append(titleRow)
      if (uses) row.append(element("p", "jdx-onboarding-task-uses", uiText("用于：", "Used by: ") + uses))
      if (state.issue) row.append(element("p", "jdx-onboarding-task-detail", state.issue))
      taskList.append(row)
      return row
    }
    const rowActions = (row: HTMLElement, ...nodes: HTMLElement[]) => {
      const controls = element("div", "jdx-onboarding-actions")
      controls.append(...nodes)
      row.append(controls)
    }
    const scopes = (["selection", "document"] as const).filter(scope => includes(...translationFeatures[scope]))
    const translation = new Map(scopes.map(scope => [scope, actions.getTranslation(scope)] as const))
    const needed: ModelSetup["id"][] = []
    if (includes("paper-chat", "figure-explanation", "classification")) needed.push("chat")
    if ([...translation.values()].includes("ai")) needed.push("translation")
    if (includes("paper-analysis")) needed.push("analysis")
    const models = needed.length ? actions.getModels(needed, includes("figure-explanation")) : []
    for (const scope of scopes) {
      const method = translation.get(scope)
      const label = scope === "selection" ? uiText("选文翻译方式", "Selection translation") : uiText("整篇对照翻译方式", "Document translation")
      const model = models.find(candidate => candidate.id === "translation")
      const ready = method === "machine" || (method === "ai" && model?.status.ready === true)
      const issue = method === "machine" ? uiText("已切到免密钥翻译接口，打开 PDF 就能直接用。", "Using your saved keyless translation service—ready right away.")
        : method === "local" ? uiText("当前选的是本机 LibreTranslate，记得先启动本地服务哦。", "LibreTranslate is selected—start your local service before translating.")
        : ready ? uiText("已配好 AI 翻译模型，既能翻译也能顺手解释术语。", "Your AI translation model is ready for translations and term notes.")
        : uiText("想省事可以直接切到免密钥 Bing，点一下就能用；想让 AI 讲术语再配模型也不迟。", "Switch to keyless Bing for instant use, or set up an AI model below for term explanations.")
      const row = task(scope, label, names(translationFeatures[scope]), { ready, issue })
      if (method === "ai" && !ready) {
        rowActions(row, button("use-keyless-" + scope, uiText("一键切到免密钥翻译（Bing）", "Use keyless translation (Bing)"), () => afterSettingsWrite(actions.useKeylessTranslation(scope), saved => {
          if (saved) setMessage(uiText("好啦，已保存 Bing 免密钥翻译接口。", "All set—Bing keyless translation saved."), "success")
          else setMessage(uiText("刚才没保存成功，麻烦再点一次试试。", "Couldn’t save that change. Please try again."))
        })), button("configure-ai-" + scope, uiText("我想配 AI 翻译", "Set up AI translation"), () => {
          taskList.querySelector<HTMLButtonElement>('[data-onboarding-action="open-ai"]')?.focus()
        }), openButton(scope, uiText("翻译设置", "Translation settings")))
      } else rowActions(row, openButton(scope, uiText("翻译设置", "Translation settings")))
    }
    const connected = includes("literature-sync") || models.some(model => !model.status.ready) ? readSetup(actions.getConnection) : undefined
    if (models.length) {
      const row = task("models", uiText("AI 接口与模型", "AI provider & models"),
        names(["paper-chat", "figure-explanation", "paper-analysis", "classification", ...scopes.filter(scope => translation.get(scope) === "ai").flatMap(scope => translationFeatures[scope])]),
        { ready: models.every(model => model.status.ready) })
      if (models.some(model => !model.status.ready)) {
        row.append(element("p", "jdx-onboarding-task-detail", uiText("用自己的 API（BYOK）或者连接攻玉账号都可以，选好模型后我就能陪你聊论文、看图表了。", "Bring your own API key (BYOK) or connect your Jadense account, then pick the models below.")))
        const providers = [openButton("ai", uiText("去配 BYOK", "Set up BYOK"))]
        if (!includes("literature-sync") && !connected?.ready) providers.push(openButton("connection", uiText("连接攻玉账号", "Connect Jadense")))
        rowActions(row, ...providers)
      }
      const modelNames = { chat: uiText("对话模型", "Chat model"), translation: uiText("翻译模型", "Translation model"), analysis: uiText("解析模型", "Analysis model") }
      const modelList = element("ul", "jdx-onboarding-models")
      for (const model of models) {
        const item = element("li")
        item.append(element("strong", "", modelNames[model.id]),
          element("span", "", model.status.issue || (model.status.ready ? uiText("已就绪", "Ready") : uiText("还没选模型", "Not chosen yet"))))
        if (!model.status.ready) rowActions(item, openButton(model.id, uiText("去选" + modelNames[model.id], "Choose " + modelNames[model.id].toLowerCase())))
        modelList.append(item)
      }
      row.append(modelList)
      if (includes("figure-explanation")) row.append(element("p", "jdx-onboarding-task-detail", uiText("小提醒：图表解读需要选一个支持看图（图片输入）的对话模型。", "Tip: Figure explanations need a chat model that supports image input.")))
    }
    if (includes("literature-sync") && connected) {
      const row = task("connection", uiText("连接攻玉账号", "Connect Jadense"), names(["literature-sync"]), connected)
      if (!connected.ready) rowActions(row, openButton("connection", uiText("前往浏览器授权", "Authorize account")))
    }
    const engines = (["ocr", "layout"] as const).filter(engine => includes(...engineFeatures[engine]))
    for (const engine of engines) {
      const state = engineStatus.get(engine) ?? readSetup(() => actions.getEngine(engine))
      const label = engine === "ocr" ? uiText("扫描件识别（OCR）", "Scanned document OCR") : uiText("PDF 版面解析引擎", "PDF layout engine")
      const row = task(engine, label, names(engineFeatures[engine]), state)
      const check = button("check-" + engine, checks.has(engine) ? uiText("正在检测…", "Checking…") : uiText("检测是否就绪", "Check setup"), () => { void inspectEngine(engine) })
      check.disabled = checks.has(engine)
      rowActions(row, openButton(engine, uiText("打开引擎设置", "Open engine settings")), check)
      if (engine === "layout") row.append(element("p", "jdx-onboarding-task-detail", uiText("装好一次就能本地复用；PDF 对照翻译遇到扫描页时会自动保留原页。", "Once ready, it runs locally. Scanned pages stay as-is in parallel PDFs.")))
    }
    if (engines.length) {
      const control = button("offline-help", uiText("网络慢？查看离线包导入说明", "Slow network? Offline package guide"), () => {
        offlineHelp = !offlineHelp
        refresh()
      })
      control.setAttribute("aria-expanded", String(offlineHelp))
      control.setAttribute("aria-controls", "jadense-onboarding-offline")
      rowActions(taskList, control)
      const details = element("div", "jdx-onboarding-offline")
      details.id = "jadense-onboarding-offline"
      details.hidden = !offlineHelp
      taskList.append(details)
      if (offlineHelp) help = appendOnboardingEngineHelp(document, zotero, details)
    }
    if (includes("frontier-radar")) {
      const state = readSetup(actions.getRadarModel)
      const row = task("radar", uiText("发现前沿模型", "Frontier Radar model"), names(["frontier-radar"]), state)
      if (!state.ready) {
        row.append(element("p", "jdx-onboarding-task-detail", uiText("实时追踪新论文需要选一个文本模型；还没配也没关系，随时可以先去跑一遍离线演示体验效果。", "Live tracking uses a text model, or you can try the built-in offline demo first without setting up a model.")))
        rowActions(row, openButton("radar", uiText("选择发现前沿模型", "Choose Frontier Radar model")))
      }
    }

    const noTasks = !taskList.childElementCount
    heading(
      noTasks || !pending.length
        ? uiText("都准备妥当啦，随时能开工", "All set—ready whenever you are")
        : uiText("别急，我们一项项慢慢配", "Take your time—here’s what to set up"),
      noTasks
        ? uiText("你挑的功能不需要额外准备什么，现在去 Zotero 打开一篇 PDF 就能直接上手。", "Nothing extra to configure here—open any PDF in Zotero and jump right in.")
        : pending.length
          ? uiText("这里只列了你刚才选中的功能需要的部分。暂时不想折腾也没关系，随时可以先开始用，以后需要再回来补上。", "Only what your chosen features need is listed here. No rush—start using Jadense now and finish any step later.")
          : uiText("你选中的功能都已经准备好了，可以放心往下看啦。", "Everything your chosen features need is already configured."),
      4,
    )

    const page = body()
    if (taskList.childElementCount) page.append(taskList)
    if (message) status(page, message, messageKind)
    if (pending.length) page.append(element("p", "jdx-onboarding-pending", uiText("现在跳过也没关系，之后可随时补上：", "You can always finish these later: ") + pending.join(uiText("、", ", "))))
    const next = element("section", "jdx-onboarding-next")
    next.append(element("h3", "", uiText("一会儿打开 Zotero，可以这样试试", "Easy first steps in Zotero")))
    if (selected.length) {
      const list = element("ul")
      for (const feature of selected) {
        const line = element("li")
        line.append(element("strong", "", text(feature.label)), element("span", "", text(feature.next)))
        list.append(line)
      }
      next.append(list)
    } else next.append(element("p", "", uiText("先在 Zotero 里随便打开一篇 PDF，点一下阅读器工具栏上的「简阅模式」，感受一下清爽的单栏阅读吧。", "Open any PDF in Zotero and click Reading mode in the toolbar to try a cleaner reading view.")))
    page.append(next)
    footer(
      button("back-choose", uiText("上一步", "Back"), () => transition("choose")),
      button("finish", pending.length ? uiText("先放着，下一步", "Set up later, continue") : uiText("准备好了，继续", "Continue"), () => finish(false), "primary"),
      skipButton(),
    )
  }

  function renderCommunity() {
    const skipped = progress.stage === "community-skipped"
    if (!communitySeen) {
      communitySeen = true
      try { actions.noteCommunitySeen() } catch { /* 社区操作仍可使用。 */ }
    }
    heading(
      skipped ? uiText("没关系，随时欢迎再来找我", "No worries—I’m here anytime") : uiText("好啦，我都介绍完啦", "You’re all set, happy reading!"),
      skipped
        ? uiText("以后想重新逛逛引导，随时可以从顶部「帮助 → 入门教学」叫我出来。用着有问题也欢迎来 QQ 群聊聊，或者去 GitHub 点颗 Star 支持开源。", "Reopen this guide anytime from Help → Interactive tutorial. Drop by our QQ group anytime, or leave a Star on GitHub if Jadense helps.")
        : uiText("平时用着顺不顺手、遇到什么小问题，或者有好点子想聊，都欢迎来 QQ 群找大家一起交流。如果小玉真的帮上了忙，也欢迎到 GitHub 点一颗 Star。", "If you run into a snag, want to swap tips, or have ideas to share, join our QQ group anytime. If Xiaoyu helps your research, a GitHub Star helps a lot."),
      skipped ? undefined : 5,
      createXiaoyuPortrait(document, "compact"),
    )
    const page = body()
    const qq = element("div", "jdx-onboarding-community")
    const qqCopy = element("div", "jdx-onboarding-community-info")
    qqCopy.append(
      element("span", "jdx-onboarding-community-label", uiText("用户交流 QQ 群", "Community QQ group")),
      element("strong", "", groupNumber),
    )
    const qqActions = element("div", "jdx-onboarding-community-actions")
    qqActions.append(
      button("copy-qq", uiText("复制群号", "Copy group number"), () => {
        void copyTextToClipboard(zotero, groupNumber).then(copied => {
          if (!disposed && community(progress.stage)) setMessage(copied ? uiText("已复制群号，去 QQ 粘贴搜索就行啦。", "Group number copied.") : uiText("没能自动复制，麻烦手动选中群号复制一下。", "Copy the group number manually."), copied ? "success" : "error")
        })
      }),
      button("open-star", uiText("去 GitHub 点 Star", "Star on GitHub"), () => {
        try { actions.openStar() } catch { setMessage(uiText("暂时没能打开浏览器，稍后再试试吧。", "Could not open the browser. Try again later.")) }
      }),
    )
    qq.append(qqCopy, qqActions)
    page.append(qq)

    const telemetry = element("section", "jdx-onboarding-telemetry")
    telemetry.dataset.onboardingTelemetry = "true"
    const telemetryRow = element("div", "jdx-onboarding-telemetry-row")
    const telemetryCopy = element("div", "jdx-onboarding-telemetry-copy")
    const telemetryTitle = element("h3", "", uiText("加入产品改进计划（可选）", "Join Product Improvement Program (optional)"))
    telemetryTitle.id = "jadense-onboarding-telemetry-title"
    const telemetryDesc = element("p", "", uiText(
      "默认关闭。开启后仅向攻玉发送匿名功能使用次数、版本环境与脱敏错误码，绝不采集论文内容、提问或译文、API 密钥、本机路径及账号信息；之后可随时在「设置 → 常规」关闭。",
      "Off by default. When enabled, sends only anonymous feature counts, environment versions, and sanitized error codes to Jadense—never papers, prompts, translations, API keys, file paths, or account details. Change anytime in Settings → General.",
    ))
    telemetryDesc.id = "jadense-onboarding-telemetry-desc"
    telemetryCopy.append(telemetryTitle, telemetryDesc)

    const telemetrySwitch = element("button", "jdx-onboarding-telemetry-switch")
    telemetrySwitch.type = "button"
    telemetrySwitch.id = "jadense-onboarding-toggle-telemetry"
    telemetrySwitch.dataset.onboardingAction = "toggle-telemetry"
    telemetrySwitch.setAttribute("role", "switch")
    telemetrySwitch.setAttribute("aria-labelledby", telemetryTitle.id)
    telemetrySwitch.setAttribute("aria-describedby", telemetryDesc.id)
    const switchTrack = element("span", "jdx-onboarding-telemetry-track")
    switchTrack.setAttribute("aria-hidden", "true")
    switchTrack.append(element("span", "jdx-onboarding-telemetry-thumb"))
    const switchState = element("span", "jdx-onboarding-telemetry-state")
    telemetrySwitch.append(switchTrack, switchState)

    const telemetryStatus = element("p", "jdx-manager-inline-status jdx-onboarding-telemetry-status")
    telemetryStatus.setAttribute("role", "status")
    telemetryStatus.dataset.onboardingTelemetryStatus = "true"

    const syncTelemetry = (enabled: boolean) => {
      telemetrySwitch.setAttribute("aria-checked", String(enabled))
      telemetry.dataset.telemetryEnabled = String(enabled)
      switchState.textContent = enabled ? uiText("已加入", "Joined") : uiText("未加入", "Off")
    }
    telemetrySwitch.addEventListener("click", () => {
      const next = !readTelemetryEnabled(zotero)
      afterSettingsWrite(saveTelemetryEnabled(zotero, next), saved => {
        if (disposed || !community(progress.stage)) return
        const actual = readTelemetryEnabled(zotero)
        syncTelemetry(actual)
        if (!saved) {
          telemetryStatus.dataset.kind = "error"
          telemetryStatus.textContent = uiText("刚才没保存成功，麻烦再点一次试试。", "Couldn’t save that change. Please try again.")
          return
        }
        telemetryStatus.dataset.kind = "success"
        telemetryStatus.textContent = actual
          ? uiText("已加入产品改进计划，感谢支持。之后随时可在「设置 → 常规」关闭。", "Joined the Product Improvement Program. You can turn it off anytime in Settings → General.")
          : uiText("已关闭产品改进计划，本地匿名 ID 已清除。", "Product Improvement Program turned off and local anonymous ID cleared.")
      })
    })
    stopTelemetryObserver?.()
    stopTelemetryObserver = observeTelemetryEnabled(zotero, syncTelemetry)

    telemetryRow.append(telemetryCopy, telemetrySwitch)
    telemetry.append(telemetryRow, telemetryStatus)
    page.append(telemetry)

    if (message) status(page, message, messageKind)
    footer(button("close-community", uiText("开始用攻玉", "Start using Jadense"), closeCommunity, "primary"))
  }

  function render() {
    help?.dispose()
    help = undefined
    stopTelemetryObserver?.()
    stopTelemetryObserver = undefined
    panel.replaceChildren()
    panel.dataset.onboardingStep = confirmingSkip ? "skip" : community(progress.stage) ? "community" : progress.stage
    renderBanner()
    if (confirmingSkip) {
      heading(
        uiText("先自己摸索吗？", "Explore on your own for now?"),
        uiText("完全没问题。以后随时可以从顶部「帮助 → 入门教学」叫我出来，或在设置里按需调整。", "Totally fine. Reopen this guide anytime from Help → Interactive tutorial, or adjust anything in Settings later."),
      )
      footer(
        button("continue", uiText("继续跟着逛逛", "Keep going"), resume, "primary"),
        button("confirm-skip", uiText("是的，先自己逛", "Yes, explore on my own"), () => finish(true)),
      )
    } else if (community(progress.stage)) renderCommunity()
    else if (progress.stage === "welcome") renderWelcome()
    else if (progress.stage === "intro" || progress.stage === "choose") renderCatalog(progress.stage === "intro")
    else if (progress.stage === "configure") renderSetup()
  }

  if (active && !options?.deferAutoShow) { save(); render(); show() } else renderBanner()
  return {
    restart() {
      if (disposed) return
      if (!active) {
        progress = initialProgress()
        engineStatus.clear()
        communitySeen = false
        offlineHelp = false
        lastPreview = ONBOARDING_FEATURES[0]
        active = true
        save()
      }
      resume()
    },
    dispose() {
      disposed = true
      stopChecks()
      help?.dispose()
      stopTelemetryObserver?.()
      stopTelemetryObserver = undefined
      panel.removeEventListener("cancel", cancel)
      if (panel.open) panel.close()
      panel.replaceChildren()
      banner.remove()
      if (content) delete content.dataset.onboardingActive
    },
  }
}
