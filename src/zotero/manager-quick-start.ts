import { afterSettingsWrite } from "./settings-save"
import { settingsPrefs } from "./settings-store"
import { copyTextToClipboard } from "./connection-display"
import { appendOnboardingEngineHelp } from "./onboarding-engine-help"
import { ONBOARDING_FEATURES, renderOnboardingPreview, type OnboardingFeature, type OnboardingFeatureId } from "./onboarding-features"
import { createXiaoyuPortrait } from "./onboarding-xiaoyu"
import type { ZoteroLike } from "./runtime"
import { observeTelemetryEnabled, readTelemetryEnabled, saveTelemetryEnabled } from "./telemetry-state"
import { getUiLocale, uiText } from "./ui-preferences"
import { openHelpLink, REPOSITORY_URL } from './manager-help'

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
  ["reading", "manager-quick-start.reading-translation"],
  ["research", "manager-quick-start.ask-analyze"],
  ["library", "manager-quick-start.organize-discover"],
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
const text = uiText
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
    const caption = element("span", "jdx-onboarding-step-label", uiText('manager-quick-start.progress', { step, total: TOTAL_STEPS }))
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
    return button("skip", uiText('manager-quick-start.explore-on-my-own'), requestSkip, "ghost")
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
    banner.setAttribute("aria-label", uiText('manager-quick-start.getting-started-progress'))
    banner.append(
      element("span", "jdx-onboarding-progress-label", uiText('manager-quick-start.xiaoyu-is-waiting-continue-once-your-settings')),
      button("resume", uiText('manager-quick-start.back-to-guide'), resume, "primary"),
      button("banner-skip", uiText('manager-quick-start.skip'), requestSkip, "ghost"),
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
      setMessage(uiText('manager-quick-start.settings-couldn-t-open-right-now-you'))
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
    const title = element("h2", "jdx-onboarding-welcome-title", uiText('manager-quick-start.hi-i-m-xiaoyu'))
    title.id = "jadense-quick-start-title"
    title.tabIndex = -1
    const lead = element("p", "jdx-onboarding-welcome-lead", uiText('manager-quick-start.i-m-your-reading-companion-inside-zotero'))
    const notice = element("section", "jdx-onboarding-welcome-notice")
    notice.setAttribute("aria-labelledby", "jadense-onboarding-pricing-title")
    const noticeHead = element("div", "jdx-onboarding-welcome-notice-head")
    const noticeIcon = element("span", "jdx-onboarding-welcome-notice-icon")
    noticeIcon.setAttribute("aria-hidden", "true")
    noticeIcon.append(svgIcon([
      "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      "m9 12 2 2 4-4",
    ], 15, "1.9"))
    const noticeTitle = element("h3", "jdx-onboarding-welcome-notice-title", uiText('manager-quick-start.a-quick-note-on-pricing-before-we'))
    noticeTitle.id = "jadense-onboarding-pricing-title"
    noticeHead.append(noticeIcon, noticeTitle)
    const noticeList = element("ul", "jdx-onboarding-welcome-notice-list")
    const noticeItems = [
      [uiText('welcome.free'), uiText('welcome.read')],
      [uiText('welcome.provider'), uiText('welcome.provider-cost')],
      [uiText('welcome.account'), uiText('welcome.account-cost')],
    ]
    for (const [heading, detail] of noticeItems) {
      const item = element("li", "jdx-onboarding-welcome-notice-item")
      const mark = element("span", "jdx-onboarding-welcome-notice-mark")
      mark.setAttribute("aria-hidden", "true")
      mark.append(svgIcon(["M20 6 9 17l-5-5"], 14, "2.2"))
      const copy = element("span", "jdx-onboarding-welcome-notice-copy")
      copy.append(element('strong', '', heading), detail)
      item.append(mark, copy)
      noticeList.append(item)
    }
    notice.append(noticeHead, noticeList)
    const note = element("p", "jdx-onboarding-welcome-note", uiText('manager-quick-start.no-rush-we-ll-take-it-one'))
    stage.append(art, title, lead, notice, note)
    panel.append(header, stage)
    footer(
      button("start-tour", uiText('manager-quick-start.show-me-around'), () => transition("intro"), "primary"),
      skipButton(),
    )
  }

  function renderCatalog(intro: boolean) {
    heading(
      intro ? uiText('manager-quick-start.see-what-i-can-help-with') : uiText('manager-quick-start.pick-what-you-d-like-to-try'),
      intro
        ? uiText('manager-quick-start.take-your-time-hover-or-focus-any')
        : uiText('manager-quick-start.no-need-to-pick-everything-now-just'),
      intro ? 2 : 3,
    )
    const catalog = element("div", intro ? "jdx-onboarding-catalog jdx-onboarding-catalog-with-preview" : "jdx-onboarding-catalog")
    const list = element(intro ? "section" : "div", "jdx-onboarding-feature-list")
    if (intro) list.setAttribute("aria-label", uiText('manager-quick-start.features'))
    const count = element("span", "jdx-onboarding-count")
    count.setAttribute("role", "status")
    const updateCount = () => {
      count.textContent = progress.features.length
        ? uiText('manager-quick-start.picked', { count: progress.features.length })
        : uiText('manager-quick-start.none-picked-yet')
    }
    const preview = element("aside", "jdx-onboarding-preview-pane")
    preview.tabIndex = 0
    preview.setAttribute("aria-label", uiText('manager-quick-start.feature-preview'))
    const showPreview = (feature: OnboardingFeature) => {
      if (!intro || preview.dataset.onboardingPreview === feature.id) return
      lastPreview = feature
      preview.dataset.onboardingPreview = feature.id
      preview.replaceChildren(renderOnboardingPreview(document, feature))
      preview.scrollTop = 0
      list.querySelector("[data-preview-current]")?.removeAttribute("data-preview-current")
      list.querySelector('[data-onboarding-feature="' + feature.id + '"]')?.closest("label")?.setAttribute("data-preview-current", "")
    }
    for (const [group, label] of featureGroups) {
      const section = element("section", "jdx-onboarding-feature-group")
      section.append(element(intro ? "h4" : "h3", "", uiText(label)))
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
        button("back-welcome", uiText('manager-quick-start.back'), () => transition("welcome")),
        button("start-setup", uiText('manager-quick-start.next-confirm-picks'), () => transition("choose"), "primary"),
        count,
        skipButton(),
      )
    } else {
      catalog.append(list)
      footer(
        button("back-intro", uiText('manager-quick-start.back'), () => transition("intro")),
        button("continue-to-setup", uiText('manager-quick-start.see-what-to-set-up'), () => transition("configure"), "primary"),
        count,
        skipButton(),
      )
    }
    body().append(catalog)
  }

  function readSetup(read: () => SetupStatus): SetupStatus {
    try { return read() } catch { return { ready: false, issue: uiText('manager-quick-start.couldn-t-read-this-setting-right-now') } }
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
      if (!controller.signal.aborted) engineStatus.set(engine, { ready: false, issue: uiText('manager-quick-start.couldn-t-verify-the-installation-check-it') })
    } finally {
      if (checks.get(engine) === controller) checks.delete(engine)
      if (!disposed && !controller.signal.aborted && panel.open && !confirmingSkip && progress.stage === "configure") refresh()
    }
  }

  function renderSetup() {
    const selected = ONBOARDING_FEATURES.filter(feature => progress.features.includes(feature.id))
    const includes = (...ids: OnboardingFeatureId[]) => ids.some(id => progress.features.includes(id))
    const names = (ids: readonly OnboardingFeatureId[]) => selected.filter(feature => ids.includes(feature.id)).map(feature => text(feature.label)).join(uiText('manager-quick-start.symbol-2'))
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
        ? uiText('feature-settings.ready')
        : state.pending ? uiText('manager-quick-start.not-checked') : uiText('manager-quick-start.to-set-up'))
      titleRow.append(marker)
      row.append(titleRow)
      if (uses) row.append(element("p", "jdx-onboarding-task-uses", uiText('manager-quick-start.used-by') + uses))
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
      const label = scope === "selection" ? uiText('manager-quick-start.selection-translation') : uiText('manager-quick-start.document-translation')
      const model = models.find(candidate => candidate.id === "translation")
      const ready = method === "machine" || (method === "ai" && model?.status.ready === true)
      const issue = method === "machine" ? uiText('manager-quick-start.using-your-saved-keyless-translation-service-ready')
        : method === "local" ? uiText('manager-quick-start.libretranslate-is-selected-start-your-local-service')
        : ready ? uiText('manager-quick-start.your-ai-translation-model-is-ready-for')
        : uiText('manager-quick-start.switch-to-keyless-bing-for-instant-use')
      const row = task(scope, label, names(translationFeatures[scope]), { ready, issue })
      if (method === "ai" && !ready) {
        rowActions(row, button("use-keyless-" + scope, uiText('manager-quick-start.use-keyless-translation-bing'), () => afterSettingsWrite(actions.useKeylessTranslation(scope), saved => {
          if (saved) setMessage(uiText('manager-quick-start.all-set-bing-keyless-translation-saved'), "success")
          else setMessage(uiText('manager-quick-start.couldn-t-save-that-change-please-try'))
        })), button("configure-ai-" + scope, uiText('manager-quick-start.set-up-ai-translation'), () => {
          taskList.querySelector<HTMLButtonElement>('[data-onboarding-action="open-ai"]')?.focus()
        }), openButton(scope, uiText('manager-quick-start.translation-settings')))
      } else rowActions(row, openButton(scope, uiText('manager-quick-start.translation-settings')))
    }
    const connected = includes("literature-sync") || models.some(model => !model.status.ready) ? readSetup(actions.getConnection) : undefined
    if (models.length) {
      const row = task("models", uiText('manager-quick-start.ai-provider-models'),
        names(["paper-chat", "figure-explanation", "paper-analysis", "classification", ...scopes.filter(scope => translation.get(scope) === "ai").flatMap(scope => translationFeatures[scope])]),
        { ready: models.every(model => model.status.ready) })
      if (models.some(model => !model.status.ready)) {
        row.append(element("p", "jdx-onboarding-task-detail", uiText('manager-quick-start.bring-your-own-api-key-byok-or')))
        const providers = [openButton("ai", uiText('manager-quick-start.set-up-byok'))]
        if (!includes("literature-sync") && !connected?.ready) providers.push(openButton("connection", uiText('manager-quick-start.connect-jadense')))
        rowActions(row, ...providers)
      }
      const modelNames = { chat: uiText('manager-quick-start.chat-model'), translation: uiText('manager-quick-start.translation-model'), analysis: uiText('manager-quick-start.analysis-model') }
      const modelList = element("ul", "jdx-onboarding-models")
      for (const model of models) {
        const item = element("li")
        item.append(element("strong", "", modelNames[model.id]),
          element("span", "", model.status.issue || (model.status.ready ? uiText('feature-settings.ready') : uiText('manager-quick-start.not-chosen-yet'))))
        if (!model.status.ready) rowActions(item, openButton(model.id, uiText('manager-quick-start.choose', { model: modelNames[model.id] })))
        modelList.append(item)
      }
      row.append(modelList)
      if (includes("figure-explanation")) row.append(element("p", "jdx-onboarding-task-detail", uiText('manager-quick-start.tip-figure-explanations-need-a-chat-model')))
    }
    if (includes("literature-sync") && connected) {
      const row = task("connection", uiText('manager-quick-start.connect-jadense'), names(["literature-sync"]), connected)
      if (!connected.ready) rowActions(row, openButton("connection", uiText('manager-quick-start.authorize-account')))
    }
    const engines = (["ocr", "layout"] as const).filter(engine => includes(...engineFeatures[engine]))
    for (const engine of engines) {
      const state = engineStatus.get(engine) ?? readSetup(() => actions.getEngine(engine))
      const label = engine === "ocr" ? uiText('manager-quick-start.scanned-document-ocr') : uiText('manager-quick-start.pdf-layout-engine')
      const row = task(engine, label, names(engineFeatures[engine]), state)
      const check = button("check-" + engine, checks.has(engine) ? uiText('manager-quick-start.checking') : uiText('manager-quick-start.check-setup'), () => { void inspectEngine(engine) })
      check.disabled = checks.has(engine)
      rowActions(row, openButton(engine, uiText('manager-quick-start.open-engine-settings')), check)
      if (engine === "layout") row.append(element("p", "jdx-onboarding-task-detail", uiText('manager-quick-start.once-ready-it-runs-locally-scanned-pages')))
    }
    if (engines.length) {
      const control = button("offline-help", uiText('manager-quick-start.slow-network-offline-package-guide'), () => {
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
      const row = task("radar", uiText('manager-quick-start.frontier-radar-model'), names(["frontier-radar"]), state)
      if (!state.ready) {
        row.append(element("p", "jdx-onboarding-task-detail", uiText('manager-quick-start.live-tracking-uses-a-text-model-or')))
        rowActions(row, openButton("radar", uiText('manager-quick-start.choose-frontier-radar-model')))
      }
    }

    const noTasks = !taskList.childElementCount
    heading(
      noTasks || !pending.length
        ? uiText('manager-quick-start.all-set-ready-whenever-you-are')
        : uiText('manager-quick-start.take-your-time-here-s-what-to'),
      noTasks
        ? uiText('manager-quick-start.nothing-extra-to-configure-here-open-any')
        : pending.length
          ? uiText('manager-quick-start.only-what-your-chosen-features-need-is')
          : uiText('manager-quick-start.everything-your-chosen-features-need-is-already'),
      4,
    )

    const page = body()
    if (taskList.childElementCount) page.append(taskList)
    if (message) status(page, message, messageKind)
    if (pending.length) page.append(element("p", "jdx-onboarding-pending", uiText('manager-quick-start.you-can-always-finish-these-later') + pending.join(uiText('manager-quick-start.symbol-2'))))
    const next = element("section", "jdx-onboarding-next")
    next.append(element("h3", "", uiText('manager-quick-start.easy-first-steps-in-zotero')))
    if (selected.length) {
      const list = element("ul")
      for (const feature of selected) {
        const line = element("li")
        line.append(element("strong", "", text(feature.label)), element("span", "", text(feature.next)))
        list.append(line)
      }
      next.append(list)
    } else next.append(element("p", "", uiText('manager-quick-start.open-any-pdf-in-zotero-and-click')))
    page.append(next)
    footer(
      button("back-choose", uiText('manager-quick-start.back'), () => transition("choose")),
      button("finish", pending.length ? uiText('manager-quick-start.set-up-later-continue') : uiText('manager-quick-start.continue'), () => finish(false), "primary"),
      skipButton(),
    )
  }

  function renderCommunity() {
    const skipped = progress.stage === "community-skipped"
    const useQQ = getUiLocale() === 'zh-CN'
    if (!communitySeen) {
      communitySeen = true
      try { actions.noteCommunitySeen() } catch { /* 社区操作仍可使用。 */ }
    }
    heading(
      skipped ? uiText('manager-quick-start.no-worries-i-m-here-anytime') : uiText('manager-quick-start.you-re-all-set-happy-reading'),
      skipped
        ? uiText('manager-quick-start.reopen-this-guide-anytime-from-help-interactive')
        : uiText(useQQ ? 'manager-quick-start.if-you-run-into-a-snag-want' : 'support.community'),
      skipped ? undefined : 5,
      createXiaoyuPortrait(document, "compact"),
    )
    const page = body()
    const qq = element("div", "jdx-onboarding-community")
    const qqCopy = element("div", "jdx-onboarding-community-info")
    qqCopy.append(
      element("span", "jdx-onboarding-community-label", uiText(useQQ ? 'manager-quick-start.community-qq-group' : 'support.help')),
      element("strong", "", useQQ ? groupNumber : 'GitHub Issues'),
    )
    const qqActions = element("div", "jdx-onboarding-community-actions")
    qqActions.append(
      useQQ ? button("copy-qq", uiText('manager-quick-start.copy-group-number'), () => {
        void copyTextToClipboard(zotero, groupNumber).then(copied => {
          if (!disposed && community(progress.stage)) setMessage(copied ? uiText('manager-quick-start.group-number-copied') : uiText('manager-quick-start.copy-the-group-number-manually'), copied ? "success" : "error")
        })
      }) : button("open-issues", uiText('support.issues'), () => {
        try { openHelpLink(zotero, REPOSITORY_URL + '/issues') }
        catch { setMessage(uiText('manager-quick-start.could-not-open-the-browser-try-again')) }
      }),
      button("open-star", uiText('manager-quick-start.star-on-github'), () => {
        try { actions.openStar() } catch { setMessage(uiText('manager-quick-start.could-not-open-the-browser-try-again')) }
      }),
    )
    qq.append(qqCopy, qqActions)
    page.append(qq)

    const telemetry = element("section", "jdx-onboarding-telemetry")
    telemetry.dataset.onboardingTelemetry = "true"
    const telemetryRow = element("div", "jdx-onboarding-telemetry-row")
    const telemetryCopy = element("div", "jdx-onboarding-telemetry-copy")
    const telemetryTitle = element("h3", "", uiText('manager-quick-start.join-product-improvement-program-optional'))
    telemetryTitle.id = "jadense-onboarding-telemetry-title"
    const telemetryDesc = element("p", "", uiText('manager-quick-start.off-by-default-when-enabled-sends-only'))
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
      switchState.textContent = enabled ? uiText('manager-quick-start.joined') : uiText('manager-quick-start.off')
    }
    telemetrySwitch.addEventListener("click", () => {
      const next = !readTelemetryEnabled(zotero)
      afterSettingsWrite(saveTelemetryEnabled(zotero, next), saved => {
        if (disposed || !community(progress.stage)) return
        const actual = readTelemetryEnabled(zotero)
        syncTelemetry(actual)
        if (!saved) {
          telemetryStatus.dataset.kind = "error"
          telemetryStatus.textContent = uiText('manager-quick-start.couldn-t-save-that-change-please-try')
          return
        }
        telemetryStatus.dataset.kind = "success"
        telemetryStatus.textContent = actual
          ? uiText('manager-quick-start.joined-the-product-improvement-program-you-can')
          : uiText('manager-quick-start.product-improvement-program-turned-off-and-local')
      })
    })
    stopTelemetryObserver?.()
    stopTelemetryObserver = observeTelemetryEnabled(zotero, syncTelemetry)

    telemetryRow.append(telemetryCopy, telemetrySwitch)
    telemetry.append(telemetryRow, telemetryStatus)
    page.append(telemetry)

    if (message) status(page, message, messageKind)
    footer(button("close-community", uiText('manager-quick-start.start-using-jadense'), closeCommunity, "primary"))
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
        uiText('manager-quick-start.explore-on-your-own-for-now'),
        uiText('manager-quick-start.totally-fine-reopen-this-guide-anytime-from'),
      )
      footer(
        button("continue", uiText('manager-quick-start.keep-going'), resume, "primary"),
        button("confirm-skip", uiText('manager-quick-start.yes-explore-on-my-own'), () => finish(true)),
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
