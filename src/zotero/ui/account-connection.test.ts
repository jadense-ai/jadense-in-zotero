/** 连接攻玉状态推导、按钮渲染与 Manager 连接面板视图测试。 */
import { readFileSync } from "node:fs"
import { JSDOM } from "jsdom"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { JadenseChatModelCatalog } from "@/jadense/api"
import { ACCOUNT_TOKEN_PREF } from "../account-credential"
import type { ZoteroLike } from "../runtime"
import { initializeUiLocale } from "../ui-preferences"
import {
  accountAvatarInitial,
  renderAccountButton,
  resolveConnectionViewState,
  resolveSafeAvatarUrl,
  summarizeModelCatalog,
  summarizeSyncFolder,
} from "./account-connection"
import { createConnectionPanelController } from "./connection-panel"

afterEach(() => { initializeUiLocale({ locale: "zh-CN" }) })

function createHost(options: {
  token?: string
  baseUrl?: string
  defaultFolderId?: string
  foldersCache?: unknown
  pending?: boolean
  browserLogin?: { token: string; baseUrl: string; pointer: string }
  lockedPointer?: string
} = {}) {
  const prefs = new Map<string, unknown>()
  if (options.baseUrl) prefs.set("extensions.jadenseInZotero.baseUrl", options.baseUrl)
  if (options.defaultFolderId) prefs.set("extensions.jadenseInZotero.defaultFolderId", options.defaultFolderId)
  if (options.foldersCache) prefs.set("extensions.jadenseInZotero.favoriteFoldersCache", JSON.stringify(options.foldersCache))
  if (options.lockedPointer) prefs.set(ACCOUNT_TOKEN_PREF, options.lockedPointer)
  else if (options.browserLogin) prefs.set(ACCOUNT_TOKEN_PREF, options.browserLogin.pointer)
  else if (options.token) prefs.set(ACCOUNT_TOKEN_PREF, options.token)

  const logins = options.browserLogin
    ? [{
      username: options.browserLogin.pointer,
      password: JSON.stringify({
        mode: "browser",
        baseUrl: options.browserLogin.baseUrl,
        token: options.browserLogin.token,
        scopes: ["profile:read"],
      }),
    }]
    : []

  const host = {
    locale: "zh-CN",
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, value: unknown) => { prefs.set(key, value) },
      clear: (key: string) => { prefs.delete(key) },
    },
    getMainWindow: () => ({ Services: { logins: { findLogins: () => logins } } }) as unknown as Window & typeof globalThis,
    ...(options.pending ? { __jadenseBrowserAuthorization: { controller: new AbortController(), promise: new Promise<void>(() => {}) } } : {}),
  } as ZoteroLike
  return host
}

function loadManagerConnectionDom() {
  const xhtml = readFileSync(new URL("../../../content/manager.xhtml", import.meta.url), "utf8")
  const dom = new JSDOM(xhtml, { contentType: "application/xhtml+xml" })
  const panel = dom.window.document.getElementById("jadense-settings-panel-connection")!
  return { dom, panel }
}

describe("account connection presentation helpers", () => {
  it("sanitizes avatar URLs and extracts clean monogram initials", () => {
    expect(resolveSafeAvatarUrl("/avatars/user-1.png", "https://jadense.cn")).toBe("https://jadense.cn/avatars/user-1.png")
    expect(resolveSafeAvatarUrl("https://cdn.jadense.cn/a.webp", "https://jadense.cn")).toBe("https://cdn.jadense.cn/a.webp")
    expect(resolveSafeAvatarUrl("javascript:alert(1)", "https://jadense.cn")).toBeNull()
    expect(resolveSafeAvatarUrl("data:image/png;base64,abc", "https://jadense.cn")).toBeNull()
    expect(resolveSafeAvatarUrl(null, "https://jadense.cn")).toBeNull()

    expect(accountAvatarInitial("张同学", "u-1")).toBe("张")
    expect(accountAvatarInitial("ada lovelace", "u-1")).toBe("A")
    expect(accountAvatarInitial(null, "reader_01")).toBe("R")
    expect(accountAvatarInitial("", "")).toBe("玉")
  })

  it("derives all six connection view states accurately", () => {
    expect(resolveConnectionViewState(createHost()).state).toBe("disconnected")
    expect(resolveConnectionViewState(createHost({ pending: true })).state).toBe("pending")
    expect(resolveConnectionViewState(createHost({ token: "legacy-token" })).state).toBe("legacy")
    expect(resolveConnectionViewState(createHost({ token: "legacy-token" }))).toMatchObject({ state: "legacy", available: false })
    expect(resolveConnectionViewState(createHost({
      browserLogin: { pointer: "jadense-login:v1:browser:ok", baseUrl: "https://jadense.cn", token: "browser-token" },
    }), { invalidToken: "browser-token" }).state).toBe("invalid")
    expect(resolveConnectionViewState(createHost({ lockedPointer: "jadense-login:v1:browser:abc" })).state).toBe("locked")
    expect(resolveConnectionViewState(createHost({
      browserLogin: { pointer: "jadense-login:v1:browser:ok", baseUrl: "https://jadense.cn", token: "browser-token" },
    })).state).toBe("connected")
  })

  it("preserves button icon children while toggling label and primary prominence", () => {
    const { dom, panel } = loadManagerConnectionDom()
    try {
      const button = panel.querySelector<HTMLButtonElement>("#jadense-manager-authorize")!
      renderAccountButton(button, createHost(), { primaryClass: "jdx-manager-primary" })
      expect(button.textContent?.trim()).toBe("连接攻玉账号")
      expect(button.dataset.authState).toBe("disconnected")
      expect(button.classList.contains("jdx-manager-primary")).toBe(true)
      expect(button.querySelectorAll("svg").length).toBeGreaterThan(0)

      const connectedHost = createHost({
        browserLogin: { pointer: "jadense-login:v1:browser:ok", baseUrl: "https://jadense.cn", token: "browser-token" },
      })
      renderAccountButton(button, connectedHost, { primaryClass: "jdx-manager-primary" })
      expect(button.textContent?.trim()).toBe("重新连接账号")
      expect(button.dataset.authState).toBe("browser")
      expect(button.classList.contains("jdx-manager-primary")).toBe(false)
      expect(button.querySelectorAll("svg").length).toBeGreaterThan(0)
    } finally {
      dom.window.close()
    }
  })

  it("summarizes model catalog and sync folder cleanly", () => {
    const catalog: JadenseChatModelCatalog = {
      defaultSelection: null,
      options: [
        { kind: "model", modelId: "m1", displayName: "M1", description: "", locked: false, capabilities: [] },
        { kind: "model", modelId: "m2", displayName: "M2", description: "", locked: true, capabilities: [] },
      ],
    }
    expect(summarizeModelCatalog(catalog, "ready")).toMatchObject({ value: "1 个可用", tone: "normal" })
    expect(summarizeModelCatalog(catalog, "loading").tone).toBe("muted")
    expect(summarizeModelCatalog(catalog, "error").tone).toBe("error")

    const folder = summarizeSyncFolder("f1", [{ id: "f1", name: "文献综述", isDefault: true, itemCount: 5 }], true)
    expect(folder).toMatchObject({ value: "文献综述", configured: true })
    expect(folder.note).toContain("PDF")

    expect(summarizeSyncFolder("", [], false)).toMatchObject({
      value: "尚未选择",
      note: "前往「文献同步」选择",
      configured: false,
    })
    initializeUiLocale({ locale: "en-US" })
    expect(summarizeSyncFolder("", [], false)).toMatchObject({
      value: "Not selected",
      note: "Choose in Literature sync",
      configured: false,
    })
  })
})

describe("Manager connection panel controller", () => {
  it("renders disconnected onboarding, pending guidance, and rich connected account snapshot", () => {
    const { dom, panel } = loadManagerConnectionDom()
    try {
      const actions = {
        onRefresh: vi.fn(),
        onRetryAccount: vi.fn(),
        onUseByok: vi.fn(),
        onOpenCheckIn: vi.fn(),
        onOpenBilling: vi.fn(),
        onOpenSync: vi.fn(),
      }
      const controller = createConnectionPanelController(panel, actions)
      const emptyCatalog: JadenseChatModelCatalog = { options: [], defaultSelection: null }

      // 1. Disconnected: shows capabilities, hides snapshot & disconnect rows
      controller.render({
        zotero: createHost(),
        invalidToken: null,
        profile: null,
        points: null,
        profileError: "",
        pointsError: "",
        accountBusy: false,
        updatedAt: null,
        modelCatalog: emptyCatalog,
        modelCatalogStatus: "idle",
        includePdfDefault: false,
      })
      expect(panel.querySelector("#jadense-conn-card")?.getAttribute("data-connection-state")).toBe("disconnected")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-brand-slot svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-capabilities")?.hidden).toBe(false)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-snapshot")?.hidden).toBe(true)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-rows")?.hidden).toBe(true)
      expect(panel.querySelector<HTMLButtonElement>("#jadense-manager-disconnect")?.disabled).toBe(true)

      // 2. Connected via browser OAuth: displays identity, plan, points, check-in, models, and sync folder
      const connectedHost = createHost({
        baseUrl: "https://jadense.cn",
        defaultFolderId: "folder-1",
        foldersCache: {
          fetchedAt: new Date().toISOString(),
          defaultFolderId: "folder-1",
          folders: [{ id: "folder-1", name: "深度学习论文", isDefault: true, itemCount: 12 }],
        },
        browserLogin: { pointer: "jadense-login:v1:browser:ok", baseUrl: "https://jadense.cn", token: "browser-token" },
      })
      controller.render({
        zotero: connectedHost,
        invalidToken: null,
        profile: {
          userId: "user-42",
          displayName: "林研究员",
          avatarUrl: null,
          avatarSrc: null,
          subscription: { code: "pro", label: "Pro" },
        },
        points: {
          billing: { sourceKind: "personal", balancePoints: 1280 },
          checkIn: { signedToday: true, currentStreakDays: 7, todayReward: { grantedPoints: 5 } },
        },
        profileError: "",
        pointsError: "",
        accountBusy: false,
        updatedAt: new Date().toISOString(),
        modelCatalog: {
          defaultSelection: null,
          options: [
            { kind: "model", modelId: "m1", displayName: "Model 1", description: "", locked: false, capabilities: [] },
            { kind: "model", modelId: "m2", displayName: "Model 2", description: "", locked: false, capabilities: [] },
          ],
        },
        modelCatalogStatus: "ready",
        includePdfDefault: true,
      })
      expect(panel.querySelector("#jadense-conn-card")?.getAttribute("data-connection-state")).toBe("connected")
      expect(panel.querySelector("#jadense-manager-account-label")?.textContent).toBe("林研究员")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-plan-badge")?.hidden).toBe(false)
      expect(panel.querySelector("#jadense-conn-plan-badge")?.textContent).toBe("Pro")
      expect(panel.querySelector("#jadense-conn-avatar-initial")?.textContent).toBe("林")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-capabilities")?.hidden).toBe(true)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-snapshot")?.hidden).toBe(false)
      expect(panel.querySelector("#jadense-conn-metric-points")?.textContent).toBe("1,280 积分")
      expect(panel.querySelector("#jadense-conn-metric-checkin")?.textContent).toBe("今日已签到")
      expect(panel.querySelector("#jadense-conn-metric-models")?.textContent).toBe("2 个可用")
      expect(panel.querySelector("#jadense-conn-metric-folder")?.textContent).toBe("深度学习论文")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-rows")?.hidden).toBe(false)
      expect(panel.querySelector<HTMLButtonElement>("#jadense-manager-disconnect")?.disabled).toBe(false)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-callout")?.hidden).toBe(true)

      // 旧配置只能发起浏览器授权，不能显示已登录的账号资料或刷新业务 API。
      controller.render({
        zotero: createHost({ token: "old-token" }),
        invalidToken: null,
        profile: null,
        points: null,
        profileError: "",
        pointsError: "",
        accountBusy: false,
        updatedAt: null,
        modelCatalog: emptyCatalog,
        modelCatalogStatus: "idle",
        includePdfDefault: false,
      })
      expect(panel.querySelector("#jadense-conn-card")?.getAttribute("data-connection-state")).toBe("legacy")
      expect(panel.querySelector<HTMLElement>("#jadense-conn-snapshot")?.hidden).toBe(true)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-refresh")?.hidden).toBe(true)
      expect(panel.querySelector<HTMLElement>("#jadense-conn-callout")?.hidden).toBe(false)
      expect(panel.querySelector("#jadense-conn-callout")?.getAttribute("data-tone")).toBe("warning")
      expect(panel.querySelector<HTMLButtonElement>("#jadense-manager-authorize")?.classList.contains("jdx-manager-primary")).toBe(true)
    } finally {
      dom.window.close()
    }
  })
})
