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
  if (mode === "browser" && !auth.available) {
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
      value: uiText('account-connection.loading'),
      note: uiText('account-connection.syncing-built-in-jadense-models'),
      tone: "muted",
    }
  }
  if (status === "error") {
    return {
      value: uiText('account-connection.unavailable'),
      note: uiText('account-connection.saved-selection-and-byok-remain-usable'),
      tone: "error",
    }
  }
  const models = catalog.options.filter(option => option.kind === "model")
  const available = models.filter(option => !option.locked).length
  const locked = models.length - available
  if (status === "ready" && models.length > 0) {
    const locale = getUiLocale()
    return {
      value: uiText('account-connection.available', { value: available.toLocaleString(locale) }),
      note: locked > 0
        ? uiText('account-connection.total-require-upgrade', { value: models.length.toLocaleString(locale), value2: locked.toLocaleString(locale) })
        : uiText('account-connection.ready-for-chat-translation-analysis'),
      tone: "normal",
    }
  }
  if (status === "ready") {
    return {
      value: uiText('account-connection.default-ready'),
      note: uiText('account-connection.switch-models-anytime-in-feature-settings'),
      tone: "normal",
    }
  }
  return {
    value: "—",
    note: uiText('account-connection.built-in-models-load-after-connecting'),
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
    ? matched.name.trim() || uiText('account-connection.default-folder')
    : defaultFolderId
      ? uiText('account-connection.saved-folder')
      : uiText('sync-panel.not-selected')
  const note = matched || defaultFolderId
    ? includePdf
      ? uiText('account-connection.includes-readable-pdf-full-text')
      : uiText('account-connection.syncs-bibliographic-metadata-only')
    : uiText('account-connection.choose-in-literature-sync')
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
    ? uiText('account-connection.cancel-authorization')
    : view.authButtonState === "locked"
      ? uiText('account-connection.restore-saved-account')
      : view.authButtonState === "invalid"
        ? uiText('account-connection.reconnect-account')
        : view.authButtonState === "legacy"
          ? uiText('account-connection.switch-to-account-authorization')
          : view.authButtonState === "browser"
            ? uiText('account-connection.reconnect-account')
            : uiText('account-connection.connect-jadense-account')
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

/** 确认新凭据已持久化后才显示已连接，迁移失败时可再次发起 OAuth。 */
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
      status(uiText('account-connection.saved-account-restored'), "success")
      return
    }
    if (state.mode === "browser" && !state.available) {
      status(uiText('account-connection.unlock-the-zotero-password-manager-and-try'), "error")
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
      status(uiText('account-connection.confirm-the-connection-in-your-browser'))
      await attempt
      onConnected()
      status(uiText('account-connection.jadense-account-connected'), "success")
    } catch (error) {
      status(error instanceof Error ? error.message : uiText('bootstrap.authorization-did-not-finish'), "error")
    } finally {
      syncButton()
    }
  })
}

export async function disconnectWithStatus(host: ZoteroLike): Promise<string> {
  const result = await disconnectJadenseAccount(host)
  return result.revocation === "unconfirmed"
    ? uiText('account-connection.signed-out-locally-disconnect-this-device-in')
    : uiText('account-connection.jadense-account-disconnected-from-this-device')
}
