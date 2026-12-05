import { uiText } from "@/zotero/ui-preferences"
import { OPENAI_CODEX_ORIGINATOR, OPENAI_CODEX_USER_AGENT } from "./openai-subscription"

export const OPENAI_CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"

export type SubscriptionUsageWindow = {
  kind: "primary" | "secondary"
  usedPercent: number
  windowSeconds?: number
  resetsAt?: number
}

export type SubscriptionUsageLimit = {
  id: string
  name?: string
  allowed?: boolean
  limitReached?: boolean
  windows: SubscriptionUsageWindow[]
}

export type SubscriptionUsage = {
  planType?: string
  limits: SubscriptionUsageLimit[]
  credits?: { hasCredits?: boolean; unlimited?: boolean; balance?: string }
}

export type SubscriptionUsageFailure = { kind: "network" | "response" | "general" } | { kind: "http"; status: number }

export class SubscriptionUsageError extends Error {
  constructor(readonly failure: SubscriptionUsageFailure) {
    super(formatSubscriptionUsageFailure(failure))
    this.name = "SubscriptionUsageError"
  }
}

export function formatSubscriptionUsageFailure(failure: SubscriptionUsageFailure): string {
  if (failure.kind === "http") {
    const { status } = failure
    if (status === 401) return uiText("Codex 额度授权已失效，请重新登录。", "Authorization to read Codex usage expired. Sign in again.")
    if (status === 403) return uiText("当前订阅未授予读取 Codex 额度的权限。", "This subscription did not grant access to Codex usage.")
    if (status === 429) return uiText("额度查询暂时受限，请稍后重试。", "The usage service is rate limiting requests. Try again later.")
    return uiText(`读取 Codex 额度失败（${status}）。`, `Could not load Codex usage (${status}).`)
  }
  if (failure.kind === "network") return uiText("无法连接 Codex 额度服务，请检查网络或代理后重试。", "Could not reach Codex usage. Check your network or proxy and try again.")
  if (failure.kind === "response") return uiText("Codex 额度服务返回了无法识别的数据。", "Codex usage returned an unrecognized response.")
  return uiText(
    "无法验证订阅或保存 Codex 额度，请检查登录状态后重试。",
    "Could not verify the subscription or save Codex usage. Check your sign-in status and try again.",
  )
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function normalizeSubscriptionUsageFailure(value: unknown): SubscriptionUsageFailure | undefined {
  if (typeof value === "string" && value.trim()) return { kind: "general" }
  const row = object(value)
  const kind = row?.kind
  if (kind === "network" || kind === "response" || kind === "general") return { kind }
  const status = row?.status
  if (kind === "http" && typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) return { kind, status }
  return undefined
}

function string(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim().slice(0, 120) || undefined : undefined
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

function usageWindow(value: unknown): SubscriptionUsageWindow | undefined {
  const row = object(value)
  if (!row) return undefined
  const kind = row.kind
  const usedPercent = row.usedPercent
  if ((kind !== "primary" && kind !== "secondary") || typeof usedPercent !== "number"
    || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) return undefined
  const windowSeconds = positiveInteger(row.windowSeconds)
  const resetsAt = positiveInteger(row.resetsAt)
  return { kind, usedPercent, windowSeconds, resetsAt: resetsAt && resetsAt <= 8.64e15 ? resetsAt : undefined }
}

function usageLimit(value: unknown): SubscriptionUsageLimit | undefined {
  const row = object(value)
  if (!row) return undefined
  const id = string(row.id)
  const allowed = bool(row.allowed)
  const limitReached = bool(row.limitReached)
  const windows = Array.isArray(row.windows) ? row.windows.flatMap((entry) => usageWindow(entry) ?? []) : []
  if (!id || (!windows.length && allowed === undefined && limitReached === undefined)) return undefined
  return { id, name: string(row.name), allowed, limitReached, windows }
}

export function normalizeStoredSubscriptionUsage(value: unknown): SubscriptionUsage | undefined {
  const row = object(value)
  if (!row) return undefined
  const groups = Array.isArray(row.limits) ? row.limits.flatMap((entry) => usageLimit(entry) ?? []) : []
  const limits = [...new Map(groups.map((limit) => [limit.id, limit])).values()]
  const creditRow = object(row.credits)
  const rawBalance = creditRow?.balance
  const balance = typeof rawBalance === "string" && /^-?\d{1,24}(?:\.\d{1,12})?$/.test(rawBalance) ? rawBalance : undefined
  const hasCredits = bool(creditRow?.hasCredits)
  const unlimited = bool(creditRow?.unlimited)
  const credits = hasCredits !== undefined || unlimited !== undefined || balance !== undefined
    ? { hasCredits, unlimited, balance }
    : undefined
  const planType = string(row.planType)
  return planType || limits.length || credits ? { planType, limits, credits } : undefined
}

function wireWindow(value: unknown, kind: SubscriptionUsageWindow["kind"], now: number) {
  const window = object(value)
  if (!window) return undefined
  const resetAtSeconds = positiveInteger(window.reset_at)
  const resetAfterSeconds = window.reset_after_seconds === 0 ? 0 : positiveInteger(window.reset_after_seconds)
  return {
    kind,
    usedPercent: window.used_percent,
    windowSeconds: window.limit_window_seconds,
    resetsAt: resetAtSeconds ? resetAtSeconds * 1000 : resetAfterSeconds !== undefined ? now + resetAfterSeconds * 1000 : undefined,
  }
}

function wireLimit(value: unknown, id: string | undefined, name: string | undefined, now: number) {
  const rate = object(value)
  return rate && {
    id,
    name,
    allowed: rate.allowed,
    limitReached: rate.limit_reached,
    windows: [wireWindow(rate.primary_window, "primary", now), wireWindow(rate.secondary_window, "secondary", now)],
  }
}

export function normalizeOpenAiSubscriptionUsage(payload: unknown, now = Date.now()): SubscriptionUsage | undefined {
  const row = object(payload)
  if (!row) return undefined
  const additional = Array.isArray(row.additional_rate_limits) ? row.additional_rate_limits.map((entry) => {
    const item = object(entry)
    const name = string(item?.limit_name)
    const id = string(item?.metered_feature) || name
    return id && wireLimit(item?.rate_limit, `additional:${id}`, name || id, now)
  }) : []
  const creditRow = object(row.credits)
  return normalizeStoredSubscriptionUsage({
    limits: [wireLimit(row.rate_limit, "codex", undefined, now), ...additional],
    credits: creditRow && { hasCredits: creditRow.has_credits, unlimited: creditRow.unlimited, balance: creditRow.balance },
    planType: row.plan_type,
  })
}

export async function fetchOpenAiSubscriptionUsage(input: {
  accessToken: string
  accountId?: string
  fetchImpl: typeof fetch
  signal?: AbortSignal
}): Promise<SubscriptionUsage> {
  let response: Response
  try {
    response = await input.fetchImpl(OPENAI_CODEX_USAGE_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        Accept: "application/json",
        originator: OPENAI_CODEX_ORIGINATOR,
        "User-Agent": OPENAI_CODEX_USER_AGENT,
        ...(input.accountId ? { "ChatGPT-Account-ID": input.accountId } : {}),
      },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: input.signal,
    })
  } catch (error) {
    if (input.signal?.aborted) throw error
    throw new SubscriptionUsageError({ kind: "network" })
  }

  if (!response.ok) {
    throw new SubscriptionUsageError({ kind: "http", status: response.status })
  }

  const payload: unknown = await response.json().catch(() => undefined)
  const usage = normalizeOpenAiSubscriptionUsage(payload)
  if (!usage) throw new SubscriptionUsageError({ kind: "response" })
  return usage
}
