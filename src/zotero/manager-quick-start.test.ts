import { JSDOM } from "jsdom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ONBOARDING_PROGRESS_PREF_KEY, QUICK_START_SHOWN_PREF_KEY, shouldShowManagerQuickStart, wireManagerQuickStart, type ManagerQuickStartActions, type SetupStatus } from "./manager-quick-start"
import { ONBOARDING_FEATURES, type OnboardingFeatureId } from "./onboarding-features"
import type { ZoteroLike } from "./runtime"
import { initializeUiLocale } from "./ui-preferences"

function fakeHost(progress?: object) {
  const values = new Map<string, unknown>()
  if (progress) values.set(ONBOARDING_PROGRESS_PREF_KEY, JSON.stringify(progress))
  return {
    values,
    Prefs: { get: (key: string) => values.get(key), set: (key: string, value: unknown) => values.set(key, value) },
  } as unknown as ZoteroLike & { values: Map<string, unknown> }
}
const windows: (() => void)[] = []
beforeEach(() => initializeUiLocale({ locale: "zh-CN" }))
afterEach(() => { windows.splice(0).forEach(dispose => dispose()); vi.restoreAllMocks() })

function fixture(host = fakeHost(), overrides: Partial<ManagerQuickStartActions> = {}) {
  const window = new JSDOM('<main class="jdx-manager-content"></main><dialog id="jadense-quick-start-dialog"></dialog>').window
  const document = window.document
  const dialog = document.querySelector("dialog")!
  dialog.showModal = function () { this.open = true }
  dialog.close = function () { this.open = false }
  const translation = { selection: "ai", document: "ai" } as Record<"selection" | "document", "ai" | "machine">
  const actions: ManagerQuickStartActions = {
    openSettings: vi.fn(),
    getModels: vi.fn(ids => ids.map(id => ({ id, status: { ready: false } }))),
    getTranslation: vi.fn(scope => translation[scope]),
    useKeylessTranslation: vi.fn(scope => { translation[scope] = "machine"; return true }),
    getEngine: vi.fn(() => ({ ready: false, pending: true })),
    checkEngine: vi.fn(async () => ({ ready: true })),
    getConnection: vi.fn(() => ({ ready: false })),
    getRadarModel: vi.fn(() => ({ ready: false })),
    openStar: vi.fn(),
    noteCommunitySeen: vi.fn(),
    ...overrides,
  }
  const controller = wireManagerQuickStart(document, host, actions)
  windows.push(() => { controller.dispose(); window.close() })
  const button = (name: string) => document.querySelector<HTMLButtonElement>('[data-onboarding-action="' + name + '"]')!
  const click = (name: string) => { expect(button(name), name).toBeTruthy(); button(name).click() }
  const toggle = (id: OnboardingFeatureId) => dialog.querySelector<HTMLInputElement>('[data-onboarding-feature="' + id + '"]')!
  const enterTour = () => {
    if (dialog.dataset.onboardingStep === "welcome") click("start-tour")
  }
  const openSetup = (...features: OnboardingFeatureId[]) => {
    enterTour()
    click("start-setup")
    for (const id of features) toggle(id).click()
    click("continue-to-setup")
  }
  return {
    window, document, dialog, host, actions, controller, click, button, toggle, enterTour, openSetup,
    step: () => dialog.dataset.onboardingStep,
    tasks: () => Array.from(dialog.querySelectorAll<HTMLElement>("[data-onboarding-task]"), node => node.dataset.onboardingTask),
    preview: () => dialog.querySelector<HTMLElement>("[data-onboarding-preview]")?.dataset.onboardingPreview,
    progress: () => JSON.parse(String(host.values.get(ONBOARDING_PROGRESS_PREF_KEY))),
  }
}

describe("onboarding", () => {
  it("opens with Xiaoyu's independent greeting and pricing clarity notice before the feature tour", () => {
    const f = fixture()
    expect(f.step()).toBe("welcome")
    expect(f.dialog.textContent).toContain("你好，我是小玉")
    expect(f.dialog.textContent).toContain("别急，我们慢慢看")
    expect(f.dialog.querySelector(".jdx-xiaoyu-svg-hero")).toBeTruthy()
    const zhNotice = f.dialog.querySelector(".jdx-onboarding-welcome-notice")
    expect(zhNotice).toBeTruthy()
    expect(zhNotice?.querySelectorAll(".jdx-onboarding-welcome-notice-item")).toHaveLength(3)
    expect(zhNotice?.textContent).toContain("插件功能本身不收费")
    expect(zhNotice?.textContent).toContain("自行接入 AI")
    expect(zhNotice?.textContent).toContain("没有强制收费")
    expect(zhNotice?.textContent).toContain("多模型聚合 API")
    expect(zhNotice?.textContent).toContain("不登录攻玉账号也完全不影响插件功能完整性")
    expect(zhNotice?.textContent).not.toMatch(/[<>›‹»«⌄▾▸]/u)
    expect(f.dialog.querySelectorAll("[data-onboarding-feature]")).toHaveLength(0)

    f.click("start-tour")
    expect(f.step()).toBe("intro")
    expect(f.dialog.querySelectorAll("[data-onboarding-feature]")).toHaveLength(13)

    f.click("back-welcome")
    expect(f.step()).toBe("welcome")

    initializeUiLocale({ locale: "en-US" })
    const en = fixture()
    expect(en.step()).toBe("welcome")
    expect(en.dialog.textContent).toContain("Hi, I’m Xiaoyu")
    expect(en.dialog.textContent).toContain("No rush")
    const enNotice = en.dialog.querySelector(".jdx-onboarding-welcome-notice")
    expect(enNotice).toBeTruthy()
    expect(enNotice?.querySelectorAll(".jdx-onboarding-welcome-notice-item")).toHaveLength(3)
    expect(enNotice?.textContent).toContain("The plugin itself is free")
    expect(enNotice?.textContent).toContain("connect your own AI")
    expect(enNotice?.textContent).toContain("multi-model API")
    expect(enNotice?.textContent).toContain("won’t limit any plugin features")
  })

  it("keeps feature preview separate from selection and strips noisy meta labels across all 13 demos", () => {
    const f = fixture()
    f.enterTour()
    expect(f.dialog.querySelectorAll("[data-onboarding-feature]")).toHaveLength(13)
    const analysis = f.toggle("paper-analysis")
    analysis.focus()
    expect(f.preview()).toBe("paper-analysis")
    expect(f.document.activeElement).toBe(analysis)
    expect(f.progress().features).toEqual([])
    expect(analysis.closest("label")?.hasAttribute("data-preview-current")).toBe(true)
    const pane = f.dialog.querySelector<HTMLElement>("[data-onboarding-preview]")!
    pane.scrollTop = 45
    f.toggle("reading").closest("label")!.dispatchEvent(new f.window.Event("pointermove"))
    expect(f.preview()).toBe("reading")
    expect(analysis.closest("label")?.hasAttribute("data-preview-current")).toBe(false)
    expect(f.toggle("reading").closest("label")?.hasAttribute("data-preview-current")).toBe(true)
    expect(pane.scrollTop).toBe(0)

    for (const feature of ONBOARDING_FEATURES) {
      f.toggle(feature.id).focus()
      const figure = pane.querySelector('figure[data-preview-feature="' + feature.id + '"]')
      expect(figure, feature.id).toBeTruthy()
      expect(figure?.textContent).not.toContain("演示样例")
      expect(figure?.textContent).not.toContain("Worked example")
      expect(figure?.textContent).not.toMatch(/[<>›‹»«⌄▾▸]/u)
      expect(figure?.querySelector('button, input, select, a[href], [tabindex="0"]')).toBeNull()
    }

    analysis.click()
    expect(f.preview()).toBe("paper-analysis")
    expect(f.progress().features).toEqual(["paper-analysis"])
    f.click("start-setup")
    expect(f.toggle("paper-analysis").checked).toBe(true)
    f.toggle("paper-analysis").click()
    f.toggle("reading").click()
    f.click("back-intro")
    expect(f.toggle("reading").checked).toBe(true)
    expect(f.toggle("paper-analysis").checked).toBe(false)
    expect(f.actions.openSettings).not.toHaveBeenCalled()
    expect(f.actions.useKeylessTranslation).not.toHaveBeenCalled()
  })

  it("allows empty and directly usable selections to complete without checks", () => {
    for (const selection of [[], ["reading"]] as const) {
      const f = fixture()
      f.openSetup(...selection)
      expect(f.tasks()).toEqual([])
      expect(f.actions.getModels).not.toHaveBeenCalled()
      expect(f.actions.checkEngine).not.toHaveBeenCalled()
      f.click("finish")
      expect(f.step()).toBe("community")
      expect(f.dialog.querySelector(".jdx-xiaoyu-svg-compact")).toBeTruthy()
      expect(f.actions.noteCommunitySeen).toHaveBeenCalledTimes(1)
      expect(f.actions.openStar).not.toHaveBeenCalled()
      f.click("open-star")
      expect(f.actions.openStar).toHaveBeenCalledTimes(1)
      f.click("close-community")
      expect(shouldShowManagerQuickStart(f.host)).toBe(false)
    }
  })

  it("changes only the explicitly applied translation group and retains the other group", () => {
    const f = fixture()
    f.openSetup("selection-translation", "outline-translation", "reading-translation")
    expect(f.tasks()).toEqual(["selection", "document", "models"])
    expect(f.actions.getModels).toHaveBeenLastCalledWith(["translation"], false)
    expect(f.actions.useKeylessTranslation).not.toHaveBeenCalled()
    f.click("use-keyless-selection")
    expect(f.actions.useKeylessTranslation).toHaveBeenCalledTimes(1)
    expect(f.actions.useKeylessTranslation).toHaveBeenCalledWith("selection")
    expect(f.dialog.querySelector('[data-onboarding-task="selection"]')?.getAttribute("data-ready")).toBe("true")
    expect(f.dialog.querySelector('[data-onboarding-task="document"]')?.getAttribute("data-ready")).toBe("false")
    f.click("use-keyless-document")
    expect(f.tasks()).toEqual(["selection", "document"])
    expect(f.dialog.textContent).toContain("已保存 Bing 免密钥翻译接口")
  })

  it("deduplicates model prerequisites, follows settings, and checks engines only on explicit action", async () => {
    let resolve!: (state: SetupStatus) => void
    const check = vi.fn((_engine: string, _signal: AbortSignal) => new Promise<SetupStatus>(done => { resolve = done }))
    const f = fixture(fakeHost(), { checkEngine: check })
    f.openSetup("paper-chat", "figure-explanation", "paper-analysis", "bilingual-pdf", "scanned-ocr")
    expect(f.tasks()).toEqual(["document", "models", "ocr", "layout"])
    expect(f.actions.getModels).toHaveBeenLastCalledWith(["chat", "translation", "analysis"], true)
    expect(check).not.toHaveBeenCalled()
    f.click("open-layout")
    expect(f.actions.openSettings).toHaveBeenCalledWith("layout")
    expect(f.dialog.open).toBe(false)
    expect(f.document.getElementById("jadense-onboarding-progress")?.hidden).toBe(false)
    f.click("resume")
    expect(f.step()).toBe("configure")
    f.click("check-layout")
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith("layout", expect.any(AbortSignal))
    f.click("back-choose")
    expect(check.mock.calls[0][1].aborted).toBe(true)
    resolve({ ready: true })
    await Promise.resolve()
    f.click("continue-to-setup")
    expect(f.dialog.querySelector('[data-onboarding-task="layout"]')?.getAttribute("data-ready")).toBe("false")
  })

  it("keeps already configured dependencies ready and renders a single changed settings destination", () => {
    const f = fixture(fakeHost(), {
      getModels: vi.fn(() => [{ id: "chat", status: { ready: true, issue: "确认图片输入" } }]),
      getEngine: vi.fn(() => ({ ready: true })),
      getConnection: vi.fn(() => ({ ready: true })),
      getRadarModel: vi.fn(() => ({ ready: true })),
    })
    f.openSetup("paper-analysis", "figure-explanation", "scanned-ocr", "literature-sync", "classification", "frontier-radar")
    expect(f.tasks()).toEqual(["models", "connection", "ocr", "radar"])
    expect(f.dialog.querySelectorAll('[data-onboarding-task][data-ready="false"]')).toHaveLength(0)
    expect(f.dialog.textContent).toContain("确认图片输入")
    expect(f.button("finish").textContent).toBe("准备好了，继续")
  })

  it("uses the Chat default for classification and a separate model for live discovery", () => {
    const f = fixture()
    f.openSetup("classification", "frontier-radar")
    expect(f.tasks()).toEqual(["models", "radar"])
    expect(f.actions.getModels).toHaveBeenLastCalledWith(["chat"], false)
    expect(f.dialog.textContent).toContain("离线演示")
    f.click("open-chat")
    expect(f.actions.openSettings).toHaveBeenLastCalledWith("chat")
    f.click("resume")
    f.click("open-radar")
    expect(f.actions.openSettings).toHaveBeenLastCalledWith("radar")
  })

  it("restores selections after reopen and lets a user cancel or confirm the skip", () => {
    const f = fixture()
    f.openSetup("paper-chat")
    const reopened = fixture(f.host)
    expect(reopened.step()).toBe("configure")
    reopened.click("skip")
    expect(reopened.step()).toBe("skip")
    reopened.click("continue")
    expect(reopened.step()).toBe("configure")
    reopened.click("skip")
    reopened.click("confirm-skip")
    expect(reopened.progress().stage).toBe("community-skipped")
    const resuming = fixture(f.host)
    expect(resuming.step()).toBe("community")
    resuming.click("close-community")
    expect(shouldShowManagerQuickStart(f.host)).toBe(false)
  })

  it.each(["configure", "hello", "engines-choice", "engines"])("migrates legacy %s progress to feature choice", stage => {
    const f = fixture(fakeHost({ stage, route: "byok", helloCompleted: true }))
    expect(f.step()).toBe("choose")
    expect(f.progress()).toEqual({ version: 2, stage: "choose", features: [] })
  })

  it("migrates legacy intro progress to welcome", () => {
    const f = fixture(fakeHost({ stage: "intro", helloCompleted: false }))
    expect(f.step()).toBe("welcome")
    expect(f.progress()).toEqual({ version: 2, stage: "welcome", features: [] })
  })

  it("keeps legacy completions dismissed and lets the Help entry restart the tutorial at welcome", () => {
    for (const host of [fakeHost({ stage: "completed" }), fakeHost({ stage: "skipped" }), fakeHost()]) {
      host.values.set(QUICK_START_SHOWN_PREF_KEY, true)
      const f = fixture(host)
      expect(f.dialog.open).toBe(false)
      expect(shouldShowManagerQuickStart(host)).toBe(false)
      f.controller.restart()
      expect(f.step()).toBe("welcome")
      expect(f.dialog.open).toBe(true)
    }
  })
})
