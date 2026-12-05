/**
 * 订阅 AI 提供商协议与 GPT（ChatGPT / Codex OAuth）订阅接入实现。
 * 参考 sub2api 等订阅反代方案：采用 OAuth 2.0 + PKCE 浏览器授权、本地回环回调及刷新令牌轮换，
 * 连接后自动读取上游可用模型目录并提取上下文容量、输入能力与思考档位元数据。
 */
import { uiText } from "@/zotero/ui-preferences"

export const SUBSCRIPTION_PROVIDER_IDS = ["openai"] as const
export type SubscriptionProviderId = typeof SUBSCRIPTION_PROVIDER_IDS[number]

export const OPENAI_OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
export const OPENAI_OAUTH_AUTHORIZE_URL = "https://auth.openai.com/oauth/authorize"
export const OPENAI_OAUTH_TOKEN_URL = "https://auth.openai.com/oauth/token"
export const OPENAI_OAUTH_CALLBACK_PORT = 1455
export const OPENAI_OAUTH_CALLBACK_PATH = "/auth/callback"
export const OPENAI_OAUTH_REDIRECT_URI = `http://localhost:${OPENAI_OAUTH_CALLBACK_PORT}${OPENAI_OAUTH_CALLBACK_PATH}`
export const OPENAI_OAUTH_SCOPES = "openid profile email offline_access"

export const OPENAI_CODEX_BASE_URL = "https://chatgpt.com/backend-api/codex"
export const OPENAI_CODEX_RESPONSES_URL = `${OPENAI_CODEX_BASE_URL}/responses`
export const OPENAI_CODEX_MODELS_URL = `${OPENAI_CODEX_BASE_URL}/models`
export const OPENAI_CODEX_CLIENT_VERSION = "0.174.0"
export const OPENAI_CODEX_ORIGINATOR = "codex_cli_rs"
export const OPENAI_CODEX_USER_AGENT = `${OPENAI_CODEX_ORIGINATOR}/${OPENAI_CODEX_CLIENT_VERSION}`
export const OPENAI_CODEX_DEFAULT_INSTRUCTIONS = "You are a helpful academic research assistant."

export type SubscriptionProviderDescriptor = {
  id: SubscriptionProviderId
  name: () => string
  shortName: () => string
  description: () => string
  endpointUrl: string
  modelsUrl: string
  callbackPort: number
  callbackPath: string
  redirectUri: string
}

export const SUBSCRIPTION_PROVIDERS: readonly SubscriptionProviderDescriptor[] = [
  {
    id: "openai",
    name: () => uiText("ChatGPT / GPT 订阅", "ChatGPT / GPT subscription"),
    shortName: () => uiText("GPT 订阅", "GPT subscription"),
    description: () => uiText(
      "通过 OpenAI OAuth 登录 ChatGPT 订阅。模型请求直连 ChatGPT 后端。",
      "Sign in with your ChatGPT subscription via OpenAI OAuth. Model requests connect directly to ChatGPT.",
    ),
    endpointUrl: OPENAI_CODEX_RESPONSES_URL,
    modelsUrl: OPENAI_CODEX_MODELS_URL,
    callbackPort: OPENAI_OAUTH_CALLBACK_PORT,
    callbackPath: OPENAI_OAUTH_CALLBACK_PATH,
    redirectUri: OPENAI_OAUTH_REDIRECT_URI,
  },
] as const

export function isSubscriptionProviderId(value: unknown): value is SubscriptionProviderId {
  return value === "openai"
}

export function subscriptionProviderDescriptor(provider: SubscriptionProviderId): SubscriptionProviderDescriptor {
  return SUBSCRIPTION_PROVIDERS.find((item) => item.id === provider) ?? SUBSCRIPTION_PROVIDERS[0]
}

export type SubscriptionAccountInfo = {
  accountId?: string
  userId?: string
  email?: string
  planType?: string
  name?: string
}

export type SubscriptionTokenBundle = {
  accessToken: string
  refreshToken?: string
  idToken?: string
  expiresAt: number
  account: SubscriptionAccountInfo
}

export type SubscriptionModel = {
  id: string
  provider: SubscriptionProviderId
  name: string
  description?: string
  contextWindow?: number
  maxOutputTokens?: number
  capabilities: string[]
  thinkingEfforts?: string[]
  defaultThinkingEffort?: string
}

export class SubscriptionAuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly permanent = false,
  ) {
    super(message)
    this.name = "SubscriptionAuthError"
  }
}

export type SubscriptionModelFailure =
  | { kind: "network" | "format" | "empty" | "unknown" }
  | { kind: "http" | "authorization"; status: number }

export function formatSubscriptionModelFailure(failure: SubscriptionModelFailure): string {
  switch (failure.kind) {
    case "network":
      return uiText("无法读取 GPT 订阅模型列表，请检查网络连接或代理后重试。", "Could not fetch GPT subscription models. Check your network or proxy and try again.")
    case "format":
      return uiText("GPT 订阅返回了无法识别的模型列表格式。", "The GPT subscription returned an unrecognized model catalog format.")
    case "empty":
      return uiText("GPT 订阅未返回可选模型。", "The GPT subscription returned no selectable models.")
    case "authorization":
      return uiText(`无法使用 GPT 订阅凭据读取模型（${failure.status}）。`, `Could not authorize GPT subscription model discovery (${failure.status}).`)
    case "http":
      if (failure.status === 401) {
        return uiText("模型目录拒绝了 GPT 订阅凭据（401），请重新登录。", "The model catalog rejected your GPT subscription credentials (401). Sign in again.")
      }
      if (failure.status === 403) {
        return uiText("当前账号无法访问 GPT 订阅模型目录（403），请确认订阅状态。", "This account cannot access the GPT subscription model catalog (403). Verify your subscription.")
      }
      return uiText(`读取 GPT 订阅模型列表失败（${failure.status}）。`, `Failed to load GPT subscription models (${failure.status}).`)
    default:
      return uiText("读取可用模型失败。", "Failed to load available models.")
  }
}

class SubscriptionModelCatalogError extends SubscriptionAuthError {
  constructor(readonly failure: SubscriptionModelFailure, detail?: string) {
    const status = "status" in failure ? failure.status : undefined
    super(detail || formatSubscriptionModelFailure(failure), status, status === 401)
  }
}

export function subscriptionModelFailure(error: unknown): SubscriptionModelFailure {
  if (error instanceof SubscriptionModelCatalogError) return error.failure
  if (error instanceof SubscriptionAuthError && error.status) return { kind: "authorization", status: error.status }
  return { kind: "unknown" }
}

type JsonObject = Record<string, unknown>

function asObject(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function redactSecret(text: string, secret?: string): string {
  const cleaned = secret ? text.replaceAll(secret, "[REDACTED]") : text
  return cleaned.slice(0, 800)
}

export function formatSubscriptionPlanLabel(planType?: string): string {
  const raw = trimmedString(planType)
  if (!raw) return ""
  const known: Record<string, string> = {
    free: "Free",
    plus: "Plus",
    pro: "Pro",
    team: "Team",
    enterprise: "Enterprise",
    edu: "Edu",
    business: "Business",
  }
  return known[raw.toLowerCase()] ?? raw.charAt(0).toUpperCase() + raw.slice(1)
}

/** 构造 OpenAI Codex OAuth 2.0 + PKCE 授权链接。 */
export function buildOpenAiAuthorizeUrl(input: {
  state: string
  codeChallenge: string
  redirectUri?: string
}): string {
  const url = new URL(OPENAI_OAUTH_AUTHORIZE_URL)
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: OPENAI_OAUTH_CLIENT_ID,
    redirect_uri: input.redirectUri ?? OPENAI_OAUTH_REDIRECT_URI,
    scope: OPENAI_OAUTH_SCOPES,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
    state: input.state,
    originator: OPENAI_CODEX_ORIGINATOR,
  }).toString()
  return url.href
}

/** 解析浏览器回跳链接或查询串中的授权码，严格核对一次性 state。 */
export function parseOAuthCallbackInput(rawInput: string, expectedState: string): string {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    throw new SubscriptionAuthError(uiText("请粘贴浏览器跳转后的完整回调链接。", "Paste the callback URL from your browser."))
  }
  let params: URLSearchParams
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      throw new SubscriptionAuthError(uiText("回调链接格式无效，请完整复制浏览器地址栏链接。", "Invalid callback URL. Copy the full URL from your browser address bar."))
    }
    params = parsed.searchParams
  } else {
    const query = trimmed.includes("?") ? trimmed.slice(trimmed.indexOf("?") + 1) : trimmed.replace(/^[?#]/, "")
    params = new URLSearchParams(query)
  }
  const error = trimmedString(params.get("error"))
  if (error) {
    const description = trimmedString(params.get("error_description"))
    throw new SubscriptionAuthError(
      description || uiText(`授权未完成（${error}）。`, `Authorization did not complete (${error}).`),
    )
  }
  const states = params.getAll("state")
  if (states.length !== 1 || states[0] !== expectedState) {
    throw new SubscriptionAuthError(uiText("回调链接与当前授权会话不匹配，请重新发起登录。", "This callback URL does not match the active sign-in session. Start sign-in again."))
  }
  const codes = params.getAll("code")
  const code = trimmedString(codes[0])
  if (codes.length !== 1 || !code) {
    throw new SubscriptionAuthError(uiText("回调链接中缺少授权码，请重新复制完整链接。", "The callback URL is missing an authorization code. Copy the complete URL."))
  }
  return code
}

/** 解码 JWT 载荷段以读取账号标识、计划等级与过期时间（仅本地展示与请求路由，不替代服务端验签）。 */
export function decodeJwtPayload(token: string | undefined): JsonObject | null {
  if (!token) return null
  const parts = token.split(".")
  if (parts.length < 2) return null
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/")
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    const decoded = new TextDecoder().decode(bytes)
    return asObject(JSON.parse(decoded))
  } catch {
    return null
  }
}

function extractJwtAccount(payload: JsonObject | null): SubscriptionAccountInfo {
  if (!payload) return {}
  const authClaim = asObject(payload["https://api.openai.com/auth"])
  const profileClaim = asObject(payload["https://api.openai.com/profile"])
  const organizations = Array.isArray(authClaim?.organizations) ? authClaim.organizations : []
  const defaultOrg = organizations.map(asObject).find((org) => org?.is_default === true) ?? asObject(organizations[0])
  const accountId = trimmedString(authClaim?.chatgpt_account_id) || trimmedString(defaultOrg?.id) || undefined
  const planType = trimmedString(authClaim?.chatgpt_plan_type) || undefined
  const userId = trimmedString(authClaim?.chatgpt_user_id) || trimmedString(authClaim?.user_id) || trimmedString(payload.sub) || undefined
  const email = trimmedString(payload.email) || trimmedString(profileClaim?.email) || undefined
  const name = trimmedString(payload.name) || trimmedString(profileClaim?.name) || undefined
  return {
    ...(accountId ? { accountId } : {}),
    ...(userId ? { userId } : {}),
    ...(email ? { email } : {}),
    ...(planType ? { planType } : {}),
    ...(name ? { name } : {}),
  }
}

export function parseOpenAiJwtAccount(idToken?: string, accessToken?: string): SubscriptionAccountInfo {
  const fromAccess = extractJwtAccount(decodeJwtPayload(accessToken))
  const fromId = extractJwtAccount(decodeJwtPayload(idToken))
  return {
    ...fromAccess,
    ...fromId,
    ...(fromId.accountId || fromAccess.accountId ? { accountId: fromId.accountId ?? fromAccess.accountId } : {}),
    ...(fromId.planType || fromAccess.planType ? { planType: fromId.planType ?? fromAccess.planType } : {}),
    ...(fromId.email || fromAccess.email ? { email: fromId.email ?? fromAccess.email } : {}),
    ...(fromId.userId || fromAccess.userId ? { userId: fromId.userId ?? fromAccess.userId } : {}),
    ...(fromId.name || fromAccess.name ? { name: fromId.name ?? fromAccess.name } : {}),
  }
}

function tokenExpiresAt(expiresIn: unknown, accessToken: string, now = Date.now()): number {
  if (typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0) {
    return now + Math.floor(expiresIn * 1000)
  }
  const exp = decodeJwtPayload(accessToken)?.exp
  if (typeof exp === "number" && Number.isFinite(exp) && exp > 0) {
    return Math.floor(exp * 1000)
  }
  return now + 3600_000
}

function extractOAuthError(payload: unknown): { code: string; message: string } {
  const row = asObject(payload)
  const nested = asObject(row?.error)
  const code = trimmedString(typeof row?.error === "string" ? row.error : nested?.code || nested?.type)
  const message = trimmedString(row?.error_description) || trimmedString(nested?.message) || trimmedString(row?.message)
  return { code, message }
}

const PERMANENT_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_token",
  "refresh_token_reused",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "access_denied",
])

async function requestOpenAiToken(
  body: URLSearchParams,
  options: {
    fetchImpl?: typeof fetch
    signal?: AbortSignal
    fallbackSecret?: string
    isRefresh?: boolean
  },
): Promise<JsonObject> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  let response: Response
  try {
    response = await fetchImpl(OPENAI_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      credentials: "omit",
      cache: "no-store",
      body: body.toString(),
      signal: options.signal,
    })
  } catch (error) {
    if (options.signal?.aborted || asObject(error)?.name === "AbortError") throw error
    throw new SubscriptionAuthError(
      uiText("无法连接 OpenAI 授权服务器，请检查网络或代理设置后重试。", "Could not reach OpenAI authentication servers. Check your network or proxy and try again."),
    )
  }

  let parsed: unknown = null
  try {
    parsed = JSON.parse(await response.text())
  } catch {
    // 忽略非 JSON 正文，避免回显未知原始响应。
  }

  if (!response.ok) {
    const { code, message } = extractOAuthError(parsed)
    const permanent = Boolean(
      options.isRefresh
      && (response.status === 401
        || PERMANENT_REFRESH_ERRORS.has(code.toLowerCase())
        || /refresh_token|invalid_grant|revoked|expired/i.test(message)),
    )
    const fallback = options.isRefresh
      ? permanent
        ? uiText("GPT 订阅登录已过期或已撤销，请在「设置 → 订阅接入」中重新登录。", "Your GPT subscription session expired or was revoked. Sign in again in Settings → Subscriptions.")
        : uiText(`刷新 GPT 订阅令牌失败（${response.status}）。`, `Failed to refresh the GPT subscription token (${response.status}).`)
      : uiText(`兑换 GPT 订阅授权失败（${response.status}），请重新登录。`, `Could not exchange the GPT subscription code (${response.status}). Sign in again.`)
    const detail = permanent && options.isRefresh ? fallback : (message || fallback)
    throw new SubscriptionAuthError(redactSecret(detail, options.fallbackSecret), response.status, permanent)
  }

  const row = asObject(parsed)
  if (!row || !trimmedString(row.access_token)) {
    throw new SubscriptionAuthError(uiText("OpenAI 授权响应缺少访问令牌。", "The OpenAI token response did not include an access token."))
  }
  return row
}

export async function exchangeOpenAiAuthorizationCode(input: {
  code: string
  codeVerifier: string
  redirectUri?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  now?: number
}): Promise<SubscriptionTokenBundle> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: OPENAI_OAUTH_CLIENT_ID,
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri ?? OPENAI_OAUTH_REDIRECT_URI,
  })
  const row = await requestOpenAiToken(params, { fetchImpl: input.fetchImpl, signal: input.signal })
  const accessToken = trimmedString(row.access_token)
  const refreshToken = trimmedString(row.refresh_token) || undefined
  const idToken = trimmedString(row.id_token) || undefined
  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    ...(idToken ? { idToken } : {}),
    expiresAt: tokenExpiresAt(row.expires_in, accessToken, input.now),
    account: parseOpenAiJwtAccount(idToken, accessToken),
  }
}

export async function refreshOpenAiAccessToken(input: {
  refreshToken: string
  previousAccount?: SubscriptionAccountInfo
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  now?: number
}): Promise<SubscriptionTokenBundle> {
  const refresh = input.refreshToken.trim()
  if (!refresh) {
    throw new SubscriptionAuthError(
      uiText("缺少刷新令牌，请在「设置 → 订阅接入」中重新登录 GPT 订阅。", "Refresh token is missing. Sign in again in Settings → Subscriptions."),
      401,
      true,
    )
  }
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: OPENAI_OAUTH_CLIENT_ID,
    refresh_token: refresh,
  })
  const row = await requestOpenAiToken(params, {
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    fallbackSecret: refresh,
    isRefresh: true,
  })
  const accessToken = trimmedString(row.access_token)
  const rotatedRefresh = trimmedString(row.refresh_token) || refresh
  const idToken = trimmedString(row.id_token) || undefined
  const parsedAccount = parseOpenAiJwtAccount(idToken, accessToken)
  return {
    accessToken,
    refreshToken: rotatedRefresh,
    ...(idToken ? { idToken } : {}),
    expiresAt: tokenExpiresAt(row.expires_in, accessToken, input.now),
    account: {
      ...input.previousAccount,
      ...parsedAccount,
    },
  }
}

function normalizeCapabilities(modalities: unknown): string[] {
  if (!Array.isArray(modalities) || modalities.length === 0) return ["text"]
  const capabilities = new Set<string>()
  for (const item of modalities) {
    const value = trimmedString(item).toLowerCase()
    if (value === "text") capabilities.add("text")
    else if (value === "image" || value === "vision" || value === "image_input" || value === "imageinput") {
      capabilities.add("text")
      capabilities.add("imageInput")
    } else if (value === "video" || value === "video_input" || value === "videoinput") {
      capabilities.add("videoInput")
    }
  }
  if (!capabilities.size) capabilities.add("text")
  return [...capabilities]
}

function normalizeReasoningEfforts(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const levels = new Set<string>()
  for (const item of value) {
    const effort = typeof item === "string"
      ? trimmedString(item)
      : trimmedString(asObject(item)?.effort)
    if (effort && effort !== "auto") levels.add(effort)
  }
  return levels.size ? [...levels] : undefined
}

function modelCatalogEntries(payload: unknown): unknown[] | undefined {
  const root = asObject(payload)
  if (Array.isArray(root?.models)) return root.models
  if (Array.isArray(root?.data)) return root.data
  if (Array.isArray(payload)) return payload
  return undefined
}

/** 规范化 ChatGPT Codex 模型目录响应，保留面向订阅显示的模型及优先级。 */
export function normalizeOpenAiSubscriptionModels(payload: unknown): SubscriptionModel[] {
  const rawList = modelCatalogEntries(payload) ?? []
  const indexed: Array<{ index: number; priority: number; model: SubscriptionModel }> = []
  const seen = new Set<string>()

  rawList.forEach((entry, index) => {
    const row = asObject(entry)
    if (!row) return
    const id = trimmedString(row.slug) || trimmedString(row.id)
    if (!id || seen.has(id)) return
    const visibility = trimmedString(row.visibility).toLowerCase()
    if (visibility && visibility !== "list") return
    // supported_in_api belongs to API-key access. The Codex OAuth catalog also lists subscription-only models.

    seen.add(id)
    const name = trimmedString(row.display_name) || trimmedString(row.name) || id
    const description = trimmedString(row.description) || undefined
    const contextWindow = positiveInt(row.context_window) ?? positiveInt(row.contextWindow)
    const maxOutputTokens = positiveInt(row.max_output_tokens) ?? positiveInt(row.maxOutputTokens)
    const thinkingEfforts = normalizeReasoningEfforts(row.supported_reasoning_levels ?? row.reasoning_efforts ?? row.thinkingEfforts)
    const rawDefaultEffort = trimmedString(row.default_reasoning_level ?? row.default_reasoning_effort ?? row.defaultThinkingEffort)
    const defaultThinkingEffort = rawDefaultEffort && (!thinkingEfforts || thinkingEfforts.includes(rawDefaultEffort))
      ? rawDefaultEffort
      : undefined
    const capabilities = normalizeCapabilities(row.input_modalities ?? row.capabilities)
    const priority = typeof row.priority === "number" && Number.isFinite(row.priority) ? row.priority : Number.MAX_SAFE_INTEGER

    indexed.push({
      index,
      priority,
      model: {
        id,
        provider: "openai",
        name,
        ...(description ? { description } : {}),
        ...(contextWindow ? { contextWindow } : {}),
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
        capabilities,
        ...(thinkingEfforts ? { thinkingEfforts } : {}),
        ...(defaultThinkingEffort ? { defaultThinkingEffort } : {}),
      },
    })
  })

  indexed.sort((a, b) => a.priority - b.priority || a.index - b.index)
  return indexed.map((item) => item.model)
}

/** 自动读取当前 GPT 订阅账号可用的模型目录。 */
export async function fetchOpenAiSubscriptionModels(input: {
  accessToken: string
  accountId?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<SubscriptionModel[]> {
  const token = input.accessToken.trim()
  if (!token) {
    throw new SubscriptionAuthError(uiText("尚未登录 GPT 订阅。", "Not signed in to a GPT subscription."), 401, true)
  }
  const fetchImpl = input.fetchImpl ?? ((target, init) => globalThis.fetch(target, init))
  const url = `${OPENAI_CODEX_MODELS_URL}?client_version=${encodeURIComponent(OPENAI_CODEX_CLIENT_VERSION)}`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    originator: OPENAI_CODEX_ORIGINATOR,
    "User-Agent": OPENAI_CODEX_USER_AGENT,
    ...(input.accountId ? { "ChatGPT-Account-ID": input.accountId } : {}),
  }

  let response: Response
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers,
      credentials: "omit",
      cache: "no-store",
      signal: input.signal,
    })
  } catch (error) {
    if (input.signal?.aborted || asObject(error)?.name === "AbortError") throw error
    throw new SubscriptionModelCatalogError({ kind: "network" })
  }

  let parsed: unknown = null
  try {
    parsed = JSON.parse(await response.text())
  } catch {
    // 非 JSON 错误正文按状态码处理。
  }

  if (!response.ok) {
    const { message } = extractOAuthError(parsed)
    throw new SubscriptionModelCatalogError({ kind: "http", status: response.status }, redactSecret(message, token))
  }

  if (!modelCatalogEntries(parsed)) {
    throw new SubscriptionModelCatalogError({ kind: "format" })
  }
  const models = normalizeOpenAiSubscriptionModels(parsed)
  if (!models.length) {
    throw new SubscriptionModelCatalogError({ kind: "empty" })
  }
  return models
}
