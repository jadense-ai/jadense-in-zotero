/** 两个 Zotero 设置入口共用同一次浏览器授权与连接展示语义，凭据始终留在连接模块。 */
import type { JadenseChatModelCatalog } from "@/jadense/api"
import { authorizeJadenseAccount, cancelJadenseAuthorization, disconnectJadenseAccount, readJadenseAuthorizationState } from "../account-authorization"
import { readConnection, type FavoriteFolderOption, type ZoteroLike } from "../runtime"
import { getUiLocale, uiText } from "../ui-preferences"

export type AccountAuthButtonState = "disconnected" | "pending" | "browser" | "legacy" | "locked" | "invalid"
export type ConnectionViewState = "disconnected" | "pending" | "connected" | "legacy" | "locked" | "invalid"

export type ConnectionViewSummary = {
  state: ConnectionViewState
  authButtonState: AccountAuthButtonState
  mode: "disconnected" | "legacy" | "browser"
  available: boolean
  pending: boolean
  hasStoredConnection: boolean
  hostLabel: string
}

/** 统一推导设置页与偏好页的连接状态，保证按钮主次、横幅提示与管理区显隐一致。 */
export function resolveConnectionViewState(
  host: ZoteroLike | null,
  options: { invalidToken?: string | null } = {},
): ConnectionViewSummary {
  if (!host) {
    return {
      state: "disconnected",
      authButtonState: "disconnected",
      mode: "disconnected",
      available: false,
      pending: false,
      hasStoredConnection: false,
      hostLabel: "jadense.cn",
    }
  }
  const connection = readConnection(host)
  const auth = readJadenseAuthorizationState(host)
  const mode: "disconnected" | "legacy" | "browser" = auth.mode === "browser"
    ? "browser"
    : auth.mode === "legacy"
      ? "legacy"
      : "disconnected"
  let hostLabel = "jadense.cn"
  try {
    hostLabel = new URL(connection.baseUrl).host || hostLabel
  } catch {
    hostLabel = connection.baseUrl || hostLabel
  }
  const hasStoredConnection = mode !== "disconnected" || Boolean(connection.token)
  const isInvalid = Boolean(connection.token && options.invalidToken && options.invalidToken === connection.token)

  if (auth.pending) {
    return {
      state: "pending",
      authButtonState: "pending",
      mode,
      available: auth.available,
      pending: true,
      hasStoredConnection,
      hostLabel,
    }
  }
  if (mode !== "disconnected" && !auth.available) {
    return {
      state: "locked",
      authButtonState: "locked",
      mode,
      available: false,
      pending: false,
      hasStoredConnection: true,
      hostLabel,
    }
  }
  if (isInvalid) {
    return {
      state: "invalid",
      authButtonState: "invalid",
      mode,
      available: auth.available,
      pending: false,
      hasStoredConnection: true,
      hostLabel,
    }
  }
  if (mode === "legacy") {
    return {
      state: "legacy",
      authButtonState: "legacy",
      mode: "legacy",
      available: auth.available,
      pending: false,
      hasStoredConnection: true,
      hostLabel,
    }
  }
  if (mode === "browser") {
    return {
      state: "connected",
      authButtonState: "browser",
      mode: "browser",
      available: auth.available,
      pending: false,
      hasStoredConnection: true,
      hostLabel,
    }
  }
  return {
    state: "disconnected",
    authButtonState: "disconnected",
    mode: "disconnected",
    available: false,
    pending: false,
    hasStoredConnection: false,
    hostLabel,
  }
}

/** 仅允许基于当前服务源或标准 http(s) 协议的头像地址，防止非法协议写入图片节点。 */
export function resolveSafeAvatarUrl(avatarSrc: string | null | undefined, baseUrl: string): string | null {
  if (typeof avatarSrc !== "string") return null
  const trimmed = avatarSrc.trim()
  if (!trimmed) return null
  try {
    const resolved = new URL(trimmed, `${baseUrl.replace(/\/+$/g, "")}/`)
    return resolved.protocol === "https:" || resolved.protocol === "http:" ? resolved.href : null
  } catch {
    return null
  }
}

/** 无自定义头像或图片加载失败时，提取稳定的首字作为头像字母标。 */
export function accountAvatarInitial(displayName: string | null | undefined, userId: string | null | undefined): string {
  const source = (displayName?.trim() || userId?.trim() || "").replace(/^[@#\s]+/, "")
  if (!source) return "玉"
  const first = Array.from(source)[0] ?? ""
  return /[a-z]/i.test(first) ? first.toUpperCase() : first
}

/** 在连接页汇总攻玉内置模型目录状态，不新增网络请求。 */
export function summarizeModelCatalog(
  catalog: JadenseChatModelCatalog,
  status: "idle" | "loading" | "ready" | "error",
): { value: string; note: string; tone: "normal" | "muted" | "error" } {
  if (status === "loading") {
    return {
      value: uiText("正在加载…", "Loading…"),
      note: uiText("正在同步攻玉内置模型目录", "Syncing built-in Jadense models"),
      tone: "muted",
    }
  }
  if (status === "error") {
    return {
      value: uiText("目录暂不可用", "Unavailable"),
      note: uiText("已选模型与 BYOK 仍可继续使用", "Saved selection and BYOK remain usable"),
      tone: "error",
    }
  }
  const models = catalog.options.filter(option => option.kind === "model")
  const available = models.filter(option => !option.locked).length
  const locked = models.length - available
  if (status === "ready" && models.length > 0) {
    const locale = getUiLocale()
    return {
      value: uiText(`${available.toLocaleString(locale)} 个可用`, `${available.toLocaleString(locale)} available`),
      note: locked > 0
        ? uiText(`共 ${models.length.toLocaleString(locale)} 个模型，${locked.toLocaleString(locale)} 个需升级订阅`, `${models.length.toLocaleString(locale)} total · ${locked.toLocaleString(locale)} require upgrade`)
        : uiText("支持对话、选文翻译与文献解析", "Ready for Chat, translation & analysis"),
      tone: "normal",
    }
  }
  if (status === "ready") {
    return {
      value: uiText("已连接默认路由", "Default ready"),
      note: uiText("可在功能配置中随时切换模型", "Switch models anytime in Feature settings"),
      tone: "normal",
    }
  }
  return {
    value: "—",
    note: uiText("连接就绪后自动加载内置模型", "Built-in models load after connecting"),
    tone: "muted",
  }
}

/** 汇总当前默认同步收藏夹与 PDF 附件策略，便于授权后直接核对同步去向。 */
export function summarizeSyncFolder(
  defaultFolderId: string,
  folders: FavoriteFolderOption[],
  includePdf: boolean,
): { value: string; note: string; configured: boolean } {
  const matched = defaultFolderId ? folders.find(folder => folder.id === defaultFolderId) : undefined
  const value = matched
    ? matched.name.trim() || uiText("默认收藏夹", "Default folder")
    : defaultFolderId
      ? uiText("已保存收藏夹", "Saved folder")
      : uiText("尚未选择", "Not selected")
  const note = matched || defaultFolderId
    ? includePdf
      ? uiText("同步时附带可读 PDF 全文", "Includes readable PDF full text")
      : uiText("仅同步文献题录与元数据", "Syncs bibliographic metadata only")
    : uiText("前往「文献同步」选择", "Choose in Literature sync")
  return { value, note, configured: Boolean(matched || defaultFolderId) }
}

function setButtonLabel(button: HTMLButtonElement, label: string) {
  const target = button.querySelector<HTMLElement>(".jdx-conn-btn-label")
  if (target) target.textContent = label
  else button.textContent = label
}

export function renderAccountButton(
  button: HTMLButtonElement,
  host: ZoteroLike,
  options: { invalidToken?: string | null; primaryClass?: string } = {},
) {
  const view = resolveConnectionViewState(host, options)
  button.dataset.restore = String(view.state === "locked")
  button.dataset.authState = view.authButtonState
  const label = view.authButtonState === "pending"
    ? uiText("取消授权", "Cancel authorization")
    : view.authButtonState === "locked"
      ? uiText("读取已保存的账号", "Restore saved account")
      : view.authButtonState === "invalid"
        ? uiText("重新连接账号", "Reconnect account")
        : view.authButtonState === "legacy"
          ? uiText("改用账号授权", "Switch to account authorization")
          : view.authButtonState === "browser"
            ? uiText("重新连接账号", "Reconnect account")
            : uiText("连接攻玉账号", "Connect Jadense account")
  setButtonLabel(button, label)
  if (options.primaryClass) {
    // 仅在需要用户完成授权、升级旧令牌、解锁或修复失效时使用主强调色；健康已连接态退为安静次按钮。
    const shouldBePrimary = view.authButtonState === "disconnected"
      || view.authButtonState === "legacy"
      || view.authButtonState === "locked"
      || view.authButtonState === "invalid"
    button.classList.toggle(options.primaryClass, shouldBePrimary)
  }
}

/** 先持久化新连接再更新界面；从旧令牌迁移失败时仍可使用旧连接。 */
export function wireAccountButton(
  button: HTMLButtonElement,
  host: ZoteroLike,
  status: (message: string, kind?: "success" | "error") => void,
  onConnected: () => void,
  options: { onStateChange?: () => void; getInvalidToken?: () => string | null; primaryClass?: string } = {},
) {
  const syncButton = () => {
    renderAccountButton(button, host, {
      invalidToken: options.getInvalidToken?.(),
      primaryClass: options.primaryClass,
    })
    options.onStateChange?.()
  }
  syncButton()
  button.addEventListener("click", async () => {
    const state = readJadenseAuthorizationState(host)
    if (button.dataset.restore === "true" && state.available) {
      syncButton()
      onConnected()
      status(uiText("已读取本机账号。", "Saved account restored."), "success")
      return
    }
    if (state.mode !== "disconnected" && !state.available) {
      status(uiText("请解锁 Zotero 密码管理器，然后重试。", "Unlock the Zotero password manager and try again."), "error")
      return
    }
    if (state.pending) {
      cancelJadenseAuthorization(host)
      syncButton()
      return
    }
    try {
      const attempt = authorizeJadenseAccount(host)
      syncButton()
      status(uiText("请在浏览器中确认连接。", "Confirm the connection in your browser."))
      await attempt
      onConnected()
      status(uiText("攻玉账号已连接。", "Jadense account connected."), "success")
    } catch (error) {
      status(error instanceof Error ? error.message : uiText("授权未完成。", "Authorization did not finish."), "error")
    } finally {
      syncButton()
    }
  })
}

export async function disconnectWithStatus(host: ZoteroLike): Promise<string> {
  const result = await disconnectJadenseAccount(host)
  return result.revocation === "unconfirmed"
    ? uiText("本机已退出。请在攻玉网站的集成设置中断开这台设备。", "Signed out locally. Disconnect this device in Jadense integration settings.")
    : uiText("本机已断开攻玉账号。", "Jadense account disconnected from this device.")
}
