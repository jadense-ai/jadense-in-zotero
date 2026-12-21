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
    ? uiText('connection-panel.pts', { value: new Intl.NumberFormat(getUiLocale()).format(value) })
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
    const isActiveConnected = view.state === "connected"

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
          ?? (accountBusy ? uiText('connection-panel.syncing-account-details') : uiText('connection-panel.connected-jadense-account'))
        titleEl.textContent = displayTitle
        if (profile?.userId) titleEl.title = profile.userId
        else titleEl.removeAttribute("title")
      } else if (view.state === "pending") {
        titleEl.textContent = uiText('connection-panel.waiting-for-browser-authorization')
        titleEl.removeAttribute("title")
      } else if (view.state === "locked") {
        titleEl.textContent = uiText('connection-panel.saved-jadense-account-is-locked')
        titleEl.removeAttribute("title")
      } else if (view.state === "invalid") {
        titleEl.textContent = uiText('connection-panel.jadense-authorization-expired')
        titleEl.removeAttribute("title")
      } else {
        titleEl.textContent = uiText('connection-panel.connect-jadense-account')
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
        disconnected: { tone: "idle", label: uiText('connection-panel.not-connected') },
        pending: { tone: "pending", label: uiText('connection-panel.waiting') },
        connected: { tone: "connected", label: uiText('connection-display.connected') },
        legacy: { tone: "warning", label: uiText('connection-panel.authorization-required') },
        locked: { tone: "warning", label: uiText('connection-panel.vault-locked') },
        invalid: { tone: "error", label: uiText('connection-panel.expired') },
      }
      const badge = statusMeta[view.state]
      statusBadge.dataset.tone = badge.tone
      statusText.textContent = badge.label
    }

    if (metaEl) {
      if (isActiveConnected) {
        const authMethod = uiText('connection-panel.browser-sign-in')
        const relative = updatedAt ? formatRelativeTime(updatedAt, getUiLocale()) : ""
        const freshness = accountBusy
          ? uiText('connection-panel.refreshing')
          : relative
            ? relative === "刚刚"
              ? "刚刚更新"
              : uiText('connection-panel.updated', { relative })
            : ""
        metaEl.textContent = [authMethod, view.hostLabel, freshness].filter(Boolean).join(" · ")
      } else if (view.state === "pending") {
        metaEl.textContent = uiText('connection-panel.target-returns-here-automatically-once-confirmed', { hostLabel: view.hostLabel })
      } else if (view.state === "locked") {
        metaEl.textContent = uiText('connection-panel.a-saved-connection-was-found-on-this')
      } else if (view.state === "invalid") {
        metaEl.textContent = uiText('connection-panel.credentials-for-are-no-longer-valid-jadense', { hostLabel: view.hostLabel })
      } else {
        metaEl.textContent = uiText('connection-panel.authorize-in-your-system-browser-to-enable')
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
        calloutText.textContent = uiText('connection-panel.your-browser-is-open-sign-in-and')
        calloutRetry.hidden = true
      } else if (view.state === "locked") {
        callout.hidden = false
        callout.dataset.tone = "warning"
        calloutText.textContent = uiText('connection-panel.unlock-the-zotero-password-manager-first-then')
        calloutRetry.hidden = true
      } else if (view.state === "invalid") {
        callout.hidden = false
        callout.dataset.tone = "error"
        calloutText.textContent = uiText('connection-panel.this-device-authorization-was-revoked-or-expired')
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
        calloutText.textContent = uiText('connection-panel.this-connection-needs-authorization-select-switch-to')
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
            metricPointsNote.textContent = uiText('connection-panel.personal-balance')
          } else if (accountBusy) {
            metricPoints.textContent = uiText('connection-panel.loading')
            metricPointsNote.textContent = uiText('connection-panel.fetching-balance')
          } else {
            metricPoints.textContent = "—"
            metricPointsNote.textContent = pointsError
              ? uiText('connection-panel.balance-unavailable')
              : uiText('connection-panel.personal-balance')
          }
        }
        if (metricCheckIn && metricCheckInNote) {
          if (points) {
            const { signedToday, currentStreakDays, todayReward } = points.checkIn
            const locale = getUiLocale()
            metricCheckIn.textContent = signedToday
              ? uiText('connection-panel.checked-in')
              : uiText('connection-panel.not-checked-in')
            metricCheckIn.dataset.emphasis = signedToday ? "positive" : "neutral"
            metricCheckInNote.textContent = uiText('connection-panel.day-streak-today', { value: currentStreakDays.toLocaleString(locale), value2: todayReward.grantedPoints.toLocaleString(locale) })
          } else if (accountBusy) {
            metricCheckIn.textContent = uiText('connection-panel.loading')
            delete metricCheckIn.dataset.emphasis
            metricCheckInNote.textContent = uiText('connection-panel.fetching-check-in')
          } else {
            metricCheckIn.textContent = "—"
            delete metricCheckIn.dataset.emphasis
            metricCheckInNote.textContent = uiText('connection-panel.check-in-daily-for-bonus-points')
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
