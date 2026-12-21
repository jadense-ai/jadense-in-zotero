/** 工作台帮助与手动 Release 检查；仅显示信息，不参与业务请求或自动更新渠道。 */
import { getUiLocale, uiText, type UiLocale } from "./ui-preferences"
import { channelOpenedMessage, createDownloadChannelsPanel, UPDATE_CHANNELS_STYLES } from "./update-channels"

export const REPOSITORY_URL = "https://github.com/jadense-ai/jadense-in-zotero"
export function documentationURL(topic: 'usage-guide' | 'local-ocr' | 'pdf-engine' | 'privacy', locale = getUiLocale()) {
  const base = `${REPOSITORY_URL}/blob/main/docs`
  if (topic === 'usage-guide') {
    const guide = { 'zh-CN': 'usage-guide', 'en-US': 'usage-guide.en', 'zh-TW': 'quick-start.zh-TW', 'ja-JP': 'quick-start.ja', 'ko-KR': 'quick-start.ko' }
    return `${base}/${guide[locale]}.md`
  }
  return `${base}/${topic}${locale.startsWith('zh') ? '' : '.en'}.md`
}

export const RELEASES_URL = `${REPOSITORY_URL}/releases`
export const LATEST_RELEASE_API = "https://api.github.com/repos/jadense-ai/jadense-in-zotero/releases/latest"

type ReleaseNotes = { zhCN: string[]; enUS: string[] }
const EMPTY_NOTES: ReleaseNotes = { zhCN: [], enUS: [] }

/** GitHub Release 正文即按标签归档的更新记录；只摘取面向用户的摘要，不渲染远端 Markdown。 */
export function releaseNotes(body: unknown): ReleaseNotes {
  if (typeof body !== "string") return EMPTY_NOTES
  const source = body.slice(0, 64_000).replace(/\r\n?/g, "\n")
  const lines = source.split("\n")
  const plain = (value: string) => value
    .replace(/^[-*+]\s+|^\d+[.)]\s+/u, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/<[^>]*>/gu, "")
    .replace(/[*_`]/gu, "")
    .trim()
  const compact = (values: string[]) => values.map(plain).filter(Boolean).slice(0, 4)
    .map(value => value.length > 220 ? `${value.slice(0, 219).trimEnd()}…` : value)

  const section = (heading: RegExp) => {
    const start = lines.findIndex(line => heading.test(line.trim()))
    if (start < 0) return []
    const result: string[] = []
    for (const line of lines.slice(start + 1)) {
      if (/^##\s/u.test(line)) break
      // 旧版正文中的三级标题属于详细说明；摘要只取其前面的短文案。
      if (/^###\s/u.test(line)) break
      const value = line.trim()
      if (value) result.push(value)
    }
    const bullets = result.filter(line => /^[-*+]\s+/u.test(line))
    return bullets.length ? bullets : result
  }
  const zhCN = compact(section(/^##\s*本次更新\s*$/u))
  const enSection = compact(section(/^##\s*(?:What's new|What’s new)\s*$/iu))
  const legacyEnglish = lines.find(line => /^English:\s*\S/iu.test(line.trim()))?.replace(/^English:\s*/iu, "")
  return { zhCN, enUS: enSection.length ? enSection : compact(legacyEnglish ? [legacyEnglish] : []) }
}

/** 缺少译文时仍显示发布者写下的原文，并由调用方标明语言。 */
export function visibleReleaseNotes(notes: ReleaseNotes = EMPTY_NOTES, locale: UiLocale = getUiLocale()) {
  return !locale.startsWith("zh") && notes.enUS.length ? { items: notes.enUS, language: "en-US" as const }
    : { items: notes.zhCN.length ? notes.zhCN : notes.enUS, language: notes.zhCN.length ? "zh-CN" as const : "en-US" as const }
}

type GeckoModules = {
  ChromeUtils?: { importESModule(url: string): Record<string, unknown> }
  Services?: { vc: { compare(a: string, b: string): number } }
}

/** 版本来自实际安装的 AddonManager；缺失时不以源码版本冒充安装版本。 */
export async function installedPluginVersion(pluginID: string, platform: GeckoModules = globalThis as GeckoModules) {
  const manager = platform.ChromeUtils?.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager as
    { getAddonByID(id: string): Promise<{ version: string } | null> } | undefined
  const addon = await manager?.getAddonByID(pluginID)
  if (!addon?.version) throw new Error("Installed version unavailable")
  return addon.version
}

/** Gecko 原生比较器支持数字分段与预发布语义，不能降级为字符串比较。 */
export function compareGeckoVersions(current: string, latest: string, platform: GeckoModules = globalThis as GeckoModules) {
  const services = platform.Services ?? platform.ChromeUtils?.importESModule("resource://gre/modules/Services.sys.mjs").Services as GeckoModules["Services"]
  if (!services?.vc) throw new Error("Version comparator unavailable")
  return services.vc.compare(current, latest)
}

/** 只选取正式版本标签；忽略附加字段，并从固定仓库构造浏览器入口。 */
export function releaseSummary(payload: unknown, current: string, compare: (a: string, b: string) => number) {
  const release = payload as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; body?: unknown } | null
  if (!release || release.draft !== false || release.prerelease !== false || typeof release.tag_name !== "string") throw new Error("No stable release")
  const latest = release.tag_name.trim().replace(/^v/i, "")
  if (!/^\d+(?:\.\d+)*(?:[a-zA-Z][\w.+-]*)?$/.test(latest)) throw new Error("Unusable release version")
  const order = compare(current, latest)
  if (!Number.isFinite(order)) throw new Error("Unusable version comparison")
  return { current, latest, state: order < 0 ? "available" : order > 0 ? "ahead" : "latest", url: `${RELEASES_URL}/tag/${encodeURIComponent(release.tag_name)}`, notes: releaseNotes(release.body) } as const
}

/** 无凭证 GET；超时、限流和异常响应仅由帮助弹窗处理。 */
export async function checkLatestRelease(current: string, compare = compareGeckoVersions, request: typeof fetch = fetch, signal?: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener("abort", abort, { once: true })
  if (signal?.aborted) controller.abort()
  const timeout = setTimeout(abort, 10_000)
  try {
    const response = await request(LATEST_RELEASE_API, { signal: controller.signal, credentials: "omit", headers: { Accept: "application/vnd.github+json" } })
    if (!response.ok) throw new Error(`GitHub ${response.status}`)
    return releaseSummary(await response.json(), current, compare)
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", abort)
  }
}

/** 所有帮助入口共用原生浏览器调用；失败只显示本地提示。 */
export function openHelpLink(host: { launchURL?: (url: string) => void } | null, url: string) {
  if (typeof host?.launchURL !== "function") throw new Error("System browser unavailable")
  host.launchURL(url)
}

/** 原生 dialog 管理模态焦点和 Escape，关闭后返回帮助按钮；发现更新或检查失败时呈现三大下载渠道。 */
export function wireManagerHelp(document: Document, host: { launchURL?: (url: string) => void } | null, pluginID: string) {
  const win = document.defaultView!
  const get = <T extends HTMLElement>(id: string) => document.getElementById(`jadense-${id}`) as T
  const trigger = get<HTMLButtonElement>("help-toggle")
  const menu = get<HTMLElement>("help-menu")
  const dialog = get<HTMLDialogElement>("help-dialog")
  const title = get<HTMLElement>("help-title")
  const description = get<HTMLElement>("help-description")
  const version = get<HTMLElement>("help-version")
  const status = get<HTMLElement>("help-status")
  const notes = document.createElementNS("http://www.w3.org/1999/xhtml", "section")
  notes.className = "jdx-help-release-notes"
  notes.hidden = true
  const channels = document.createElementNS("http://www.w3.org/1999/xhtml", "div")
  channels.className = "jdx-help-channels"
  channels.hidden = true
  if (!document.getElementById("jadense-update-channels-style")) {
    const channelStyle = document.createElementNS("http://www.w3.org/1999/xhtml", "style")
    channelStyle.id = "jadense-update-channels-style"
    channelStyle.textContent = UPDATE_CHANNELS_STYLES
    ;(document.head ?? document.documentElement).append(channelStyle)
  }
  status.after(notes, channels)
  const retry = get<HTMLButtonElement>("help-retry")
  const releaseButton = get<HTMLButtonElement>("help-release")
  const website = get<HTMLButtonElement>("help-website")
  let releaseURL = RELEASES_URL
  let pending: AbortController | undefined
  let cleanupChannels: (() => void) | undefined
  const clearChannels = () => {
    cleanupChannels?.()
    cleanupChannels = undefined
    channels.hidden = true
    channels.replaceChildren()
  }
  const closeMenu = (focus = false) => {
    menu.hidden = true
    trigger.setAttribute("aria-expanded", "false")
    if (focus) trigger.focus()
  }
  const visibleMenuItems = () => Array.from(menu.querySelectorAll<HTMLButtonElement>("button")).filter(item => !item.hidden)
  const showMenu = (last = false) => {
    menu.hidden = false
    trigger.setAttribute("aria-expanded", "true")
    const menuItems = visibleMenuItems()
    menuItems[last ? menuItems.length - 1 : 0]?.focus()
  }
  trigger.addEventListener("click", () => menu.hidden ? showMenu() : closeMenu(true))
  trigger.addEventListener("keydown", event => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return
    event.preventDefault(); showMenu(event.key === "ArrowUp")
  })
  menu.addEventListener("keydown", event => {
    const menuItems = visibleMenuItems()
    const index = menuItems.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === "Escape") { event.preventDefault(); closeMenu(true) }
    else if (event.key === "Tab") closeMenu(true)
    else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault()
      const next = event.key === "Home" ? 0 : event.key === "End" ? menuItems.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + menuItems.length) % menuItems.length
      menuItems[next]?.focus()
    }
  })
  document.addEventListener("pointerdown", event => {
    if (!menu.contains(event.target as Node) && !trigger.contains(event.target as Node)) closeMenu()
  })
  menu.addEventListener("click", () => closeMenu())
  get("manager-nav-guide").addEventListener("click", () => {
    get("manager-section-guide").tabIndex = -1
    get("manager-section-guide").focus()
  })
  const open = (url: string) => {
    try { openHelpLink(host, url) }
    catch { status.textContent = uiText('manager-help.unable-to-open-the-default-browser-please'); if (!dialog.open) show(false) }
  }
  const loadVersion = () => installedPluginVersion(pluginID, win as unknown as GeckoModules)
  const show = (update: boolean) => {
    closeMenu()
    title.textContent = update ? uiText('manager-help.check-for-updates') : uiText('manager-help.about-jadense-in-zotero')
    description.hidden = update
    retry.hidden = !update
    releaseButton.hidden = !update
    website.hidden = update
    version.textContent = ""
    notes.hidden = true
    notes.replaceChildren()
    clearChannels()
    if (!dialog.open) dialog.showModal()
    if (!update) void loadVersion().then(value => { version.textContent = uiText('manager-help.installed-version', { value }) }).catch(() => { version.textContent = uiText('manager-help.installed-version-unavailable') })
  }
  const showChannels = (options: { version?: string; githubUrl: string }) => {
    clearChannels()
    const panel = createDownloadChannelsPanel(document, {
      version: options.version,
      githubUrl: options.githubUrl,
      onOpen: channel => {
        try {
          openHelpLink(host, channel.url)
          status.textContent = channelOpenedMessage(channel)
        } catch {
          status.textContent = uiText('manager-help.unable-to-open-the-default-browser-please')
        }
      },
      onCopyPasscode: (channel, copied) => {
        status.textContent = copied
          ? uiText('manager-help.copied-code', { name: channel.name, passcode: channel.passcode })
          : uiText('manager-help.could-not-copy-automatically-code', { passcode: channel.passcode })
      },
    })
    cleanupChannels = panel.cleanup
    channels.replaceChildren(panel.element)
    channels.hidden = false
    releaseButton.hidden = true
  }
  const check = async () => {
    pending?.abort()
    const operation = new AbortController(); pending = operation
    show(true); releaseURL = RELEASES_URL
    releaseButton.hidden = true
    status.textContent = uiText('manager-help.checking')
    retry.disabled = true
    try {
      const current = await loadVersion()
      if (operation.signal.aborted) return
      version.textContent = uiText('manager-help.current-version', { current })
      const result = await checkLatestRelease(current, (a, b) => compareGeckoVersions(a, b, win as unknown as GeckoModules), win.fetch.bind(win), operation.signal)
      if (operation.signal.aborted) return
      releaseURL = result.url
      version.textContent = uiText('manager-help.current-latest-stable', { current, latest: result.latest })
      status.textContent = result.state === "available" ? uiText('manager-help.new-version-available') : result.state === "ahead" ? uiText('manager-help.your-local-version-is-newer-than-the') : uiText('manager-help.you-are-up-to-date')
      const visible = visibleReleaseNotes(result.notes)
      if (visible.items.length) {
        const heading = document.createElementNS("http://www.w3.org/1999/xhtml", "h3")
        heading.textContent = uiText('manager-help.what-s-new-in-the-latest-release') + (!getUiLocale().startsWith("zh") && visible.language === "zh-CN" ? " (中文)" : "")
        const list = document.createElementNS("http://www.w3.org/1999/xhtml", "ul")
        for (const item of visible.items) {
          const li = document.createElementNS("http://www.w3.org/1999/xhtml", "li")
          li.textContent = item
          list.append(li)
        }
        notes.replaceChildren(heading, list)
        notes.hidden = false
      }
      if (result.state === "available") {
        showChannels({ version: result.latest, githubUrl: result.url })
      } else {
        clearChannels()
        releaseButton.hidden = false
      }
    } catch {
      if (!operation.signal.aborted) {
        status.textContent = uiText('manager-help.check-failed-the-network-timed-out-requests')
        showChannels({ githubUrl: RELEASES_URL })
      }
    } finally { if (pending === operation) retry.disabled = false }
  }
  get("help-about").addEventListener("click", () => { status.textContent = ""; show(false) })
  get("help-update").addEventListener("click", () => { void check() })
  retry.addEventListener("click", () => { void check() })
  releaseButton.addEventListener("click", () => open(releaseURL))
  get('help-online-guide').addEventListener('click', () => open(documentationURL('usage-guide')))
  get('help-privacy').addEventListener('click', () => open(documentationURL('privacy')))
  get('help-issues').addEventListener('click', () => open(REPOSITORY_URL + '/issues'))
  website.addEventListener("click", () => open(getUiLocale().startsWith('zh') ? "https://jadense.cn/plugin/zotero" : "https://jadense.cn/plugin/zotero/en"))
  get("help-repository").addEventListener("click", () => open(REPOSITORY_URL))
  get("github").addEventListener("click", () => open(REPOSITORY_URL))
  get("help-close").addEventListener("click", () => dialog.close())
  dialog.addEventListener("close", () => { pending?.abort(); clearChannels(); trigger.focus() })
  win.addEventListener("unload", () => { pending?.abort(); clearChannels() }, { once: true })
}
