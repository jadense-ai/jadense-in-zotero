/**
 * Manager「设置 → 连接攻玉」视图控制器。
 * 上游接收 manager-page.ts 的连接态、账号资料、积分、模型目录与收藏夹快照；
 * 下游只更新连接页 DOM 与按钮回调，不持有凭据也不发起独立网络请求。
 */
import type { JadenseChatModelCatalog, JadensePointsStatus, JadenseProfile } from "@/jadense/api"
import { formatRelativeTime } from "../connection-display"
import { createJadenseBrandIcon } from "../jadense-brand"
import { readConnection, readFavoriteFoldersCache, type ZoteroLike } from "../runtime"
import { getUiLocale, uiText } from "../ui-preferences"
import {
  accountAvatarInitial,
  renderAccountButton,
  resolveConnectionViewState,
  resolveSafeAvatarUrl,
  summarizeModelCatalog,
  summarizeSyncFolder,
} from "./account-connection"

export type ConnectionPanelSnapshot = {
  zotero: ZoteroLike | null
  invalidToken: string | null
  profile: JadenseProfile | null
  points: JadensePointsStatus | null
  profileError: string
  pointsError: string
  accountBusy: boolean
  updatedAt: string | null
  modelCatalog: JadenseChatModelCatalog
  modelCatalogStatus: "idle" | "loading" | "ready" | "error"
  includePdfDefault: boolean
}

export type ConnectionPanelActions = {
  onRefresh: () => void
  onRetryAccount: () => void
  onUseByok: () => void
  onOpenCheckIn: () => void
  onOpenBilling: () => void
  onOpenSync: () => void
}

export type ConnectionPanelController = {
  render: (snapshot: ConnectionPanelSnapshot) => void
  setHostUnavailable: () => void
}

function formatPointsNumber(value: number) {
  return Number.isFinite(value)
    ? uiText(`${new Intl.NumberFormat(getUiLocale()).format(value)} 积分`, `${new Intl.NumberFormat(getUiLocale()).format(value)} pts`)
    : "—"
}

/** 绑定 Manager 连接页 DOM；当局部测试夹具缺少该区域时安全退化为空操作。 */
export function createConnectionPanelController(
  panel: HTMLElement | null | undefined,
  actions: ConnectionPanelActions,
): ConnectionPanelController {
  const card = panel?.querySelector<HTMLElement>("#jadense-conn-card") ?? null
  if (!panel || !card) {
    return { render: () => {}, setHostUnavailable: () => {} }
  }
  const q = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)
  const avatarFrame = q<HTMLElement>("#jadense-conn-avatar")
  const brandSlot = q<HTMLElement>("#jadense-conn-brand-slot")
  const avatarImg = q<HTMLImageElement>("#jadense-conn-avatar-img")
  const avatarInitial = q<HTMLElement>("#jadense-conn-avatar-initial")
  const titleEl = q<HTMLElement>("#jadense-manager-account-label")
  const planBadge = q<HTMLElement>("#jadense-conn-plan-badge")
  const statusBadge = q<HTMLElement>("#jadense-conn-status-badge")
  const statusText = q<HTMLElement>("#jadense-conn-status-text")
  const metaEl = q<HTMLElement>("#jadense-conn-meta")
  const refreshBtn = q<HTMLButtonElement>("#jadense-conn-refresh")
  const authorizeBtn = q<HTMLButtonElement>("#jadense-manager-authorize")
  const useByokBtn = q<HTMLButtonElement>("#jadense-conn-use-byok")
  const callout = q<HTMLElement>("#jadense-conn-callout")
  const calloutText = q<HTMLElement>("#jadense-conn-callout-text")
  const calloutRetry = q<HTMLButtonElement>("#jadense-conn-callout-retry")
  const capabilities = q<HTMLElement>("#jadense-conn-capabilities")
  const snapshotGrid = q<HTMLElement>("#jadense-conn-snapshot")
  const metricPoints = q<HTMLElement>("#jadense-conn-metric-points")
  const metricPointsNote = q<HTMLElement>("#jadense-conn-metric-points-note")
  const metricCheckIn = q<HTMLElement>("#jadense-conn-metric-checkin")
  const metricCheckInNote = q<HTMLElement>("#jadense-conn-metric-checkin-note")
  const metricModels = q<HTMLElement>("#jadense-conn-metric-models")
  const metricModelsNote = q<HTMLElement>("#jadense-conn-metric-models-note")
  const metricFolder = q<HTMLElement>("#jadense-conn-metric-folder")
  const metricFolderNote = q<HTMLElement>("#jadense-conn-metric-folder-note")
  const rows = q<HTMLElement>("#jadense-conn-rows")
  const rowWeb = q<HTMLElement>("#jadense-conn-row-web")
  const openCheckInBtn = q<HTMLButtonElement>("#jadense-conn-open-checkin")
  const openBillingBtn = q<HTMLButtonElement>("#jadense-conn-open-billing")
  const openSyncBtn = q<HTMLButtonElement>("#jadense-conn-open-sync")
  const disconnectBtn = q<HTMLButtonElement>("#jadense-manager-disconnect")

  // 从统一品牌母版渲染矢量 Logo，避免重复绘制或硬编码路径。
  if (brandSlot && brandSlot.childElementCount === 0) {
    brandSlot.append(createJadenseBrandIcon(panel.ownerDocument, { size: 24 }))
  }

  let loadedAvatarHref = ""
  let failedAvatarHref = ""
  if (avatarImg) {
    avatarImg.addEventListener("error", () => {
      failedAvatarHref = avatarImg.getAttribute("src") ?? loadedAvatarHref
      avatarImg.hidden = true
      if (avatarInitial) avatarInitial.hidden = false
      if (avatarFrame) avatarFrame.dataset.avatarKind = "monogram"
    })
  }

  refreshBtn?.addEventListener("click", () => actions.onRefresh())
  calloutRetry?.addEventListener("click", () => actions.onRetryAccount())
  useByokBtn?.addEventListener("click", () => actions.onUseByok())
  openCheckInBtn?.addEventListener("click", () => actions.onOpenCheckIn())
  openBillingBtn?.addEventListener("click", () => actions.onOpenBilling())
  openSyncBtn?.addEventListener("click", () => actions.onOpenSync())

  const renderAvatar = (showIdentity: boolean, profile: JadenseProfile | null, baseUrl: string) => {
    if (!avatarFrame || !brandSlot || !avatarImg || !avatarInitial) return
    if (!showIdentity || !profile) {
      avatarFrame.dataset.avatarKind = "brand"
      brandSlot.hidden = false
      avatarImg.hidden = true
      avatarInitial.hidden = true
      return
    }
    const safeUrl = resolveSafeAvatarUrl(profile.avatarSrc, baseUrl)
    avatarInitial.textContent = accountAvatarInitial(profile.displayName, profile.userId)
    if (safeUrl && safeUrl !== failedAvatarHref) {
      if (loadedAvatarHref !== safeUrl) {
        loadedAvatarHref = safeUrl
        avatarImg.setAttribute("src", safeUrl)
      }
      avatarFrame.dataset.avatarKind = "image"
      brandSlot.hidden = true
      avatarImg.hidden = false
      avatarInitial.hidden = true
      return
    }
    avatarFrame.dataset.avatarKind = "monogram"
    brandSlot.hidden = true
    avatarImg.hidden = true
    avatarInitial.hidden = false
  }

  const render = (snapshot: ConnectionPanelSnapshot) => {
    const { zotero, profile, points, profileError, pointsError, accountBusy, updatedAt } = snapshot
    const view = resolveConnectionViewState(zotero, { invalidToken: snapshot.invalidToken })
    const connection = zotero ? readConnection(zotero) : { baseUrl: "https://jadense.cn", token: "", defaultFolderId: "" }
    const isActiveConnected = view.state === "connected" || view.state === "legacy"

    card.dataset.connectionState = view.state
    if (authorizeBtn && zotero) {
      renderAccountButton(authorizeBtn, zotero, {
        invalidToken: snapshot.invalidToken,
        primaryClass: "jdx-manager-primary",
      })
    }

    renderAvatar(isActiveConnected, profile, connection.baseUrl)

    // 标题与订阅标识：已连接态优先展示真实账号名与套餐，未连接态聚焦连接目的。
    if (titleEl) {
      if (isActiveConnected) {
        const displayTitle = profile?.displayName ?? profile?.userId
          ?? (accountBusy ? uiText("正在同步账号信息…", "Syncing account details…") : uiText("已连接攻玉账号", "Connected Jadense account"))
        titleEl.textContent = displayTitle
        if (profile?.userId) titleEl.title = profile.userId
        else titleEl.removeAttribute("title")
      } else if (view.state === "pending") {
        titleEl.textContent = uiText("正在等待浏览器授权", "Waiting for browser authorization")
        titleEl.removeAttribute("title")
      } else if (view.state === "locked") {
        titleEl.textContent = uiText("已保存的攻玉账号待解锁", "Saved Jadense account is locked")
        titleEl.removeAttribute("title")
      } else if (view.state === "invalid") {
        titleEl.textContent = uiText("攻玉账号授权已失效", "Jadense authorization expired")
        titleEl.removeAttribute("title")
      } else {
        titleEl.textContent = uiText("连接攻玉学术账号", "Connect Jadense account")
        titleEl.removeAttribute("title")
      }
    }

    if (planBadge) {
      const planLabel = isActiveConnected ? (profile?.subscription.label || profile?.subscription.code || "") : ""
      planBadge.textContent = planLabel
      planBadge.hidden = !planLabel
      if (profile?.subscription.code) planBadge.dataset.planCode = profile.subscription.code.toLowerCase()
      else delete planBadge.dataset.planCode
    }

    if (statusBadge && statusText) {
      const statusMeta: Record<typeof view.state, { tone: string; label: string }> = {
        disconnected: { tone: "idle", label: uiText("未连接", "Not connected") },
        pending: { tone: "pending", label: uiText("等待确认", "Waiting") },
        connected: { tone: "connected", label: uiText("已连接", "Connected") },
        legacy: { tone: "warning", label: uiText("旧版令牌", "Legacy token") },
        locked: { tone: "warning", label: uiText("密码库已锁定", "Vault locked") },
        invalid: { tone: "error", label: uiText("授权已失效", "Expired") },
      }
      const badge = statusMeta[view.state]
      statusBadge.dataset.tone = badge.tone
      statusText.textContent = badge.label
    }

    if (metaEl) {
      if (isActiveConnected) {
        const authMethod = view.state === "legacy"
          ? uiText("旧版手动令牌", "Legacy manual token")
          : uiText("浏览器安全授权", "Browser sign-in")
        const relative = updatedAt ? formatRelativeTime(updatedAt, getUiLocale()) : ""
        const freshness = accountBusy
          ? uiText("正在刷新…", "Refreshing…")
          : relative
            ? relative === "刚刚"
              ? "刚刚更新"
              : uiText(`更新于 ${relative}`, `Updated ${relative}`)
            : ""
        metaEl.textContent = [authMethod, view.hostLabel, freshness].filter(Boolean).join(" · ")
      } else if (view.state === "pending") {
        metaEl.textContent = uiText(
          `目标站点：${view.hostLabel} · 浏览器确认后将自动返回本界面`,
          `Target: ${view.hostLabel} · Returns here automatically once confirmed`,
        )
      } else if (view.state === "locked") {
        metaEl.textContent = uiText(
          "已在本机检测到账号连接记录，解锁 Zotero 主密码后即可恢复使用。",
          "A saved connection was found on this computer. Unlock Zotero's primary password to restore it.",
        )
      } else if (view.state === "invalid") {
        metaEl.textContent = uiText(
          `站点 ${view.hostLabel} 已拒绝当前设备凭据，攻玉 AI 与文献同步已暂停。`,
          `Credentials for ${view.hostLabel} are no longer valid. Jadense AI and sync are paused.`,
        )
      } else {
        metaEl.textContent = uiText(
          "通过系统浏览器安全授权，在这台电脑启用攻玉内置 AI 与文献单向同步。",
          "Authorize in your system browser to enable built-in Jadense AI and one-way literature sync on this computer.",
        )
      }
    }

    if (refreshBtn) {
      refreshBtn.hidden = !isActiveConnected
      refreshBtn.disabled = !zotero || accountBusy
      refreshBtn.dataset.busy = String(accountBusy)
    }
    if (useByokBtn) {
      useByokBtn.hidden = view.state !== "disconnected"
    }

    // 情境提示条：仅在等待授权、旧令牌建议升级、密码库锁定、失效或资料加载失败时出现。
    if (callout && calloutText && calloutRetry) {
      const fetchError = isActiveConnected ? (profileError || pointsError) : ""
      if (view.state === "pending") {
        callout.hidden = false
        callout.dataset.tone = "pending"
        calloutText.textContent = uiText(
          "已打开系统浏览器，请在攻玉页面登录并确认「授权此设备」。完成后这里会自动刷新，无需手动复制令牌。",
          "Your browser is open. Sign in and confirm device authorization on Jadense—this page updates automatically without copying tokens.",
        )
        calloutRetry.hidden = true
      } else if (view.state === "locked") {
        callout.hidden = false
        callout.dataset.tone = "warning"
        calloutText.textContent = uiText(
          "请先在 Zotero 中解锁密码管理器，再点击上方「读取已保存的账号」恢复连接。",
          "Unlock the Zotero password manager first, then choose Restore saved account above.",
        )
        calloutRetry.hidden = true
      } else if (view.state === "invalid") {
        callout.hidden = false
        callout.dataset.tone = "error"
        calloutText.textContent = uiText(
          "当前设备授权可能已被撤销或过期。点击上方「重新连接账号」即可无缝恢复，本地对话与文献均会保留。",
          "This device authorization was revoked or expired. Choose Reconnect account above to restore access without losing local data.",
        )
        calloutRetry.hidden = true
      } else if (fetchError) {
        callout.hidden = false
        callout.dataset.tone = "error"
        calloutText.textContent = fetchError
        calloutRetry.hidden = false
        calloutRetry.disabled = !zotero || accountBusy
      } else if (view.state === "legacy") {
        callout.hidden = false
        callout.dataset.tone = "warning"
        calloutText.textContent = uiText(
          "当前正在使用旧版手动令牌。建议点击上方「改用账号授权」升级为浏览器安全授权，由本机密码管理器安全保存并支持远程管理设备。",
          "Connected with a legacy manual token. Switch to account authorization above to store credentials in Zotero's password manager and manage devices remotely.",
        )
        calloutRetry.hidden = true
      } else {
        callout.hidden = true
        calloutRetry.hidden = true
      }
    }

    if (capabilities) {
      capabilities.hidden = !(view.state === "disconnected" || view.state === "pending")
    }

    if (snapshotGrid) {
      snapshotGrid.hidden = !isActiveConnected
      snapshotGrid.dataset.loading = String(accountBusy && !profile && !points)
      if (isActiveConnected) {
        if (metricPoints && metricPointsNote) {
          if (points) {
            metricPoints.textContent = formatPointsNumber(points.billing.balancePoints)
            metricPointsNote.textContent = uiText("个人积分账户", "Personal balance")
          } else if (accountBusy) {
            metricPoints.textContent = uiText("加载中…", "Loading…")
            metricPointsNote.textContent = uiText("正在查询可用余额", "Fetching balance")
          } else {
            metricPoints.textContent = "—"
            metricPointsNote.textContent = pointsError
              ? uiText("暂时无法获取余额", "Balance unavailable")
              : uiText("个人积分账户", "Personal balance")
          }
        }
        if (metricCheckIn && metricCheckInNote) {
          if (points) {
            const { signedToday, currentStreakDays, todayReward } = points.checkIn
            const locale = getUiLocale()
            metricCheckIn.textContent = signedToday
              ? uiText("今日已签到", "Checked in")
              : uiText("今日未签到", "Not checked in")
            metricCheckIn.dataset.emphasis = signedToday ? "positive" : "neutral"
            metricCheckInNote.textContent = uiText(
              `连续 ${currentStreakDays.toLocaleString(locale)} 天 · 今日 +${todayReward.grantedPoints.toLocaleString(locale)}`,
              `${currentStreakDays.toLocaleString(locale)}-day streak · +${todayReward.grantedPoints.toLocaleString(locale)} today`,
            )
          } else if (accountBusy) {
            metricCheckIn.textContent = uiText("加载中…", "Loading…")
            delete metricCheckIn.dataset.emphasis
            metricCheckInNote.textContent = uiText("正在查询签到状态", "Fetching check-in")
          } else {
            metricCheckIn.textContent = "—"
            delete metricCheckIn.dataset.emphasis
            metricCheckInNote.textContent = uiText("每日签到可获额外积分", "Check in daily for bonus points")
          }
        }
        if (metricModels && metricModelsNote) {
          const summary = summarizeModelCatalog(snapshot.modelCatalog, snapshot.modelCatalogStatus)
          metricModels.textContent = summary.value
          metricModels.dataset.tone = summary.tone
          metricModelsNote.textContent = summary.note
        }
        if (metricFolder && metricFolderNote) {
          const cached = zotero ? readFavoriteFoldersCache(zotero) : null
          const folders = cached?.folders ?? []
          const folderId = connection.defaultFolderId || cached?.defaultFolderId || ""
          const folderSummary = summarizeSyncFolder(folderId, folders, snapshot.includePdfDefault)
          metricFolder.textContent = folderSummary.value
          metricFolder.title = folderSummary.value
          metricFolder.dataset.tone = folderSummary.configured ? "normal" : "muted"
          metricFolderNote.textContent = folderSummary.note
        }
      }
    }

    if (rows) {
      rows.hidden = !view.hasStoredConnection
    }
    if (rowWeb) {
      rowWeb.hidden = !isActiveConnected
    }
    if (disconnectBtn) {
      disconnectBtn.disabled = !zotero || !view.hasStoredConnection
    }
  }

  const setHostUnavailable = () => {
    for (const button of [refreshBtn, calloutRetry, openCheckInBtn, openBillingBtn, openSyncBtn, disconnectBtn]) {
      if (button) button.disabled = true
    }
  }

  return { render, setHostUnavailable }
}
