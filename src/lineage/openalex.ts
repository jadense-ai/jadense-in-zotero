import { retryAfterMs } from "../item-management/providers/scheduler"
import { OpenAlexCache } from "./openalex-cache"

export { OpenAlexCache, type OpenAlexProfileCache } from "./openalex-cache"

const apiBase = "https://api.openalex.org"
const select = "id,doi,display_name,publication_year,authorships,primary_location,type,cited_by_count,referenced_works,best_oa_location,primary_topic,abstract_inverted_index"
const batchSize = 50
const resultCap = 200
const timeoutMs = 20_000
const concurrency = 4

export type OpenAlexWork = {
  id: string; doi?: string; title: string; authors: string[]; year?: number
  citedBy?: number; references: string[]; url?: string; oaURL?: string; topic?: string
  type?: string; venue?: string; abstract?: string
}

export type OpenAlexDependencies = {
  isAllowed: () => boolean
  fetch?: typeof globalThis.fetch
  apiKey?: () => string | undefined
  allowTitleSearch?: () => boolean
  cache?: OpenAlexCache
}

type Kind = "consent" | "title-consent" | "daily-budget" | "key-not-activated" | "key-invalid"
  | "rate-limited" | "timeout" | "unavailable" | "invalid-response"

export class OpenAlexError extends Error {
  constructor(readonly kind: Kind, readonly status?: number, readonly retryAt?: number) {
    super("OpenAlex: " + kind)
    this.name = "OpenAlexError"
  }
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
const string = (value: unknown, max = 500) => typeof value === "string" ? value.trim().slice(0, max) : ""
const nonnegative = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
const values = (value: unknown) => Array.isArray(value) ? value as unknown[] : []
const unique = <T>(array: T[]): T[] => [...new Set(array)]

export function normalizeOpenAlexID(value: unknown) {
  return String(typeof value === "string" ? value : "").trim()
    .match(/^(?:(?:https:\/\/openalex\.org\/)|openalex:)?(W[1-9]\d{0,19})\/?$/iu)?.[1].toUpperCase()
}

const doiInput = (value: unknown) => {
  if (typeof value !== "string" || value.length > 500) return undefined
  const normalized = value.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/iu, "").toLowerCase()
  // Delimiters are reserved within the OpenAlex list filter. Never reinterpret a library value as an extra filter.
  if ([...normalized].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return undefined
  return /^10\.\d{4,9}\/[^\s,|]{1,450}$/u.test(normalized) ? normalized : undefined
}

function secureURL(value: unknown) {
  try {
    const parsed = new URL(string(value, 2048))
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.href
  } catch { /* optional field */ }
  return undefined
}

export function abstractFromInvertedIndex(index: unknown): string {
  const terms = new Map<number, string>()
  for (const [token, positions] of Object.entries(object(index)).slice(0, 1000)) {
    if (!token || token.length > 200) continue
    for (const position of values(positions).slice(0, 400)) {
      if (typeof position === "number" && Number.isInteger(position) && position >= 0 && position < 1500 && !terms.has(position)) {
        terms.set(position, token)
      }
    }
  }
  return [...terms].sort(([a], [b]) => a - b).map(([, token]) => token).join(" ").slice(0, 12_000)
}

export function parseWork(raw: unknown): OpenAlexWork | null {
  const row = object(raw)
  const id = normalizeOpenAlexID(row.id)
  if (!id) return null
  const location = object(row.primary_location)
  const oaLocation = object(row.best_oa_location)
  return {
    id, doi: doiInput(row.doi), title: string(row.display_name ?? row.title, 1000) || id,
    year: nonnegative(row.publication_year),
    authors: values(row.authorships).slice(0, 100).map(a => string(object(object(a).author).display_name, 150)).filter(Boolean),
    citedBy: nonnegative(row.cited_by_count),
    references: unique(values(row.referenced_works).slice(0, 1000).flatMap(ref => normalizeOpenAlexID(ref) ?? [])),
    url: secureURL(location.landing_page_url) ?? "https://openalex.org/" + id,
    oaURL: secureURL(oaLocation.pdf_url) ?? secureURL(oaLocation.landing_page_url),
    topic: string(object(row.primary_topic).display_name, 200) || undefined,
    venue: string(object(location.source).display_name, 200) || undefined,
    type: string(row.type, 100) || undefined,
    abstract: abstractFromInvertedIndex(row.abstract_inverted_index) || undefined,
  }
}

function cachedWork(raw: unknown): OpenAlexWork | null {
  const row = object(raw)
  const parsed = parseWork({
    id: row.id, doi: row.doi, title: row.title, publication_year: row.year, cited_by_count: row.citedBy,
    referenced_works: row.references, authorships: values(row.authors).map(display_name => ({ author: { display_name } })),
    primary_location: { landing_page_url: row.url, source: { display_name: row.venue } },
    best_oa_location: { pdf_url: row.oaURL }, primary_topic: { display_name: row.topic }, type: row.type,
  })
  return parsed ? { ...parsed, abstract: string(row.abstract, 12_000) || undefined } : null
}

const abortError = () => new DOMException("OpenAlex request cancelled", "AbortError")
const throwIfAborted = (signal: AbortSignal) => { if (signal.aborted) throw abortError() }
const delay = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(abortError()); return }
  const cancel = () => { clearTimeout(timer); reject(abortError()) }
  const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve() }, ms)
  signal.addEventListener("abort", cancel, { once: true })
})

class Limiter {
  private next = 0
  private count = 0
  private readonly waiting: Array<() => void> = []

  async run<T>(interval: number, signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    throwIfAborted(signal)
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        const index = this.waiting.indexOf(take)
        if (index >= 0) this.waiting.splice(index, 1)
        reject(abortError())
      }
      const take = () => {
        signal.removeEventListener("abort", cancel)
        this.count++
        resolve()
      }
      if (this.count < concurrency) take()
      else {
        signal.addEventListener("abort", cancel, { once: true })
        this.waiting.push(take)
      }
    })
    try {
      const now = Date.now()
      const scheduled = Math.max(now, this.next)
      this.next = scheduled + interval
      if (scheduled > now) await delay(scheduled - now, signal)
      throwIfAborted(signal)
      return await action()
    } finally {
      this.count--
      this.waiting.shift()?.()
    }
  }
}

// One rate budget per Zotero JS context. Credentials and private search values are not retained here.
const limiter = new Limiter()

async function requestWithinBudget(fetcher: typeof globalThis.fetch, url: URL, parent: AbortSignal) {
  throwIfAborted(parent)
  const child = new AbortController()
  let expired = false
  const cancel = () => child.abort()
  const timer = setTimeout(() => { expired = true; cancel() }, timeoutMs)
  parent.addEventListener("abort", cancel, { once: true })
  try {
    return await new Promise<{ status: number; ok: boolean; headers: Headers; body: unknown }>((resolve, reject) => {
      const cancelled = () => reject(expired ? new OpenAlexError("timeout") : abortError())
      const finish = () => child.signal.removeEventListener("abort", cancelled)
      child.signal.addEventListener("abort", cancelled, { once: true })
      Promise.resolve().then(async () => {
        if (child.signal.aborted) return
        const response = await fetcher(url.href, {
          method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
          headers: { Accept: "application/json" }, signal: child.signal,
        })
        const body: unknown = await response.json().catch(() => undefined)
        finish()
        resolve({ status: response.status, ok: response.ok, headers: response.headers, body })
      }).catch(() => { finish(); reject(new OpenAlexError("unavailable")) })
    })
  } finally {
    clearTimeout(timer)
    parent.removeEventListener("abort", cancel)
  }
}

type CitingResult = { works: OpenAlexWork[]; total: number; capped: boolean }

export function createOpenAlexProvider(deps: OpenAlexDependencies) {
  const cache = deps.cache ?? new OpenAlexCache()
  const fetcher = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
  let dailyUntil = 0
  let rateUntil = 0

  function allowed(signal: AbortSignal, title = false) {
    throwIfAborted(signal)
    if (!deps.isAllowed()) throw new OpenAlexError("consent")
    if (title && !deps.allowTitleSearch?.()) throw new OpenAlexError("title-consent")
  }

  async function list(query: Record<string, string>, signal: AbortSignal, title = false) {
    allowed(signal, title)
    for (let attempt = 0; attempt < 3; attempt++) {
      const key = deps.apiKey?.()?.trim()
      const retry = await limiter.run(key ? 40 : 110, signal, async () => {
        allowed(signal, title)
        const now = Date.now()
        if (dailyUntil > now) throw new OpenAlexError("daily-budget", 429, dailyUntil)
        if (rateUntil > now) {
          if (rateUntil - now > 5000) throw new OpenAlexError("rate-limited", 429, rateUntil)
          return { backoff: rateUntil - now } as const
        }
        const url = new URL("/works", apiBase)
        for (const [name, value] of Object.entries({ ...query, select })) url.searchParams.set(name, value)
        if (key) url.searchParams.set("api_key", key)
        const response = await requestWithinBudget(fetcher, url, signal)
        const raw = object(response.body)
        const reason = string(raw.reason, 100)
        if ((response.status === 429 || response.ok) && reason === "daily_budget") {
          const today = new Date()
          dailyUntil = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1)
          throw new OpenAlexError("daily-budget", 429, dailyUntil)
        }
        if ((response.status === 403 || response.ok) && reason === "key_not_activated") {
          throw new OpenAlexError("key-not-activated", 403)
        }
        if (response.status === 401 || response.status === 403) throw new OpenAlexError("key-invalid", response.status)
        if (response.status === 429) {
          const backoff = Math.max(retryAfterMs(response.headers), 500 * 2 ** attempt)
          const retryAt = Date.now() + backoff
          rateUntil = Math.max(rateUntil, retryAt)
          if (attempt >= 2 || backoff > 5000) throw new OpenAlexError("rate-limited", 429, retryAt)
          return { backoff } as const
        }
        if (!response.ok) throw new OpenAlexError("unavailable", response.status)
        if ("error" in raw || !Array.isArray(raw.results)) throw new OpenAlexError("invalid-response", response.status)
        return {
          works: raw.results.flatMap(value => parseWork(value) ?? []),
          count: nonnegative(object(raw.meta).count),
        } as const
      })
      if (retry.works) return retry
      await delay(retry.backoff, signal)
    }
    throw new OpenAlexError("rate-limited", 429, rateUntil)
  }

  async function fetchRecords(kind: "work" | "doi", targets: string[], signal: AbortSignal) {
    allowed(signal)
    const found = new Map<string, OpenAlexWork>()
    const toFetch: string[] = []
    for (const target of unique(targets)) {
      allowed(signal)
      const cached = cachedWork(await cache.get(kind + ":" + target))
      if (cached && (kind === "work" ? cached.id : cached.doi) === target) found.set(target, cached)
      else toFetch.push(target)
    }
    for (let i = 0; i < toFetch.length; i += batchSize) {
      const group = toFetch.slice(i, i + batchSize)
      const match = new Set(group)
      const values = group.map(x => kind === "doi" ? "https://doi.org/" + x : x)
      const { works } = await list({ filter: (kind === "doi" ? "doi:" : "openalex:") + values.join("|"),
        per_page: String(batchSize), page: "1" }, signal)
      const cacheEntries: Array<[string, unknown]> = []
      const candidatesByTarget = new Map<string, Map<string, OpenAlexWork>>()
      for (const work of works) {
        const exact = kind === "work" ? work.id : work.doi
        if (!exact || !match.has(exact)) continue
        const candidates = candidatesByTarget.get(exact) ?? new Map<string, OpenAlexWork>()
        candidates.set(work.id, work)
        candidatesByTarget.set(exact, candidates)
      }
      for (const [exact, candidates] of candidatesByTarget) {
        // Do not silently pick between distinct works with identical DOIs.
        if (candidates.size !== 1) continue
        const work = [...candidates.values()][0]
        found.set(exact, work)
        cacheEntries.push(["work:" + work.id, work])
        if (kind === "doi") cacheEntries.push(["doi:" + exact, work])
      }
      await cache.set(cacheEntries)
    }
    allowed(signal)
    return unique(targets).flatMap(target => found.get(target) ?? [])
  }

  return {
    byDOIs(dois: string[], signal: AbortSignal) {
      return fetchRecords("doi", dois.flatMap(doi => doiInput(doi) ?? []), signal)
    },
    byIDs(ids: string[], signal: AbortSignal) {
      return fetchRecords("work", ids.flatMap(id => normalizeOpenAlexID(id) ?? []), signal)
    },
    async citing(id: string, limit: number, signal: AbortSignal): Promise<CitingResult> {
      allowed(signal)
      const workID = normalizeOpenAlexID(id)
      if (!workID || !Number.isFinite(limit) || limit <= 0) return { works: [], total: 0, capped: false }
      const want = Math.max(1, Math.min(resultCap, Math.floor(limit)))
      const key = "citing:" + workID + ":" + want
      const saved = object(await cache.get(key))
      if (Array.isArray(saved.works) && typeof saved.total === "number" && typeof saved.capped === "boolean") {
        allowed(signal)
        return { works: saved.works.flatMap(raw => cachedWork(raw) ?? []), total: saved.total, capped: saved.capped }
      }
      const count = Math.min(100, want)
      const works = new Map<string, OpenAlexWork>()
      let total: number | undefined
      let more = false
      for (let page = 1; page <= Math.ceil(want / count); page++) {
        const result = await list({ filter: "cites:" + workID, sort: "cited_by_count:desc",
          per_page: String(count), page: String(page) }, signal)
        total ??= result.count
        for (const work of result.works) if (works.size < want) works.set(work.id, work)
        more = result.works.length === count
        if (!more || (typeof total === "number" && page * count >= total)) break
      }
      const result = { works: [...works.values()], total: total ?? works.size,
        capped: total === undefined ? more : total > works.size }
      await cache.set([[key, result]])
      allowed(signal)
      return result
    },
    async byTitle(title: string, year: number | undefined, signal: AbortSignal): Promise<OpenAlexWork | null> {
      allowed(signal, true)
      const query = string(title, 240)
      const fingerprint = (x: string) => x.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
      if (fingerprint(query).length < 8) return null
      const result = await list({ search: query, per_page: "25", page: "1" }, signal, true)
      allowed(signal, true)
      const candidates = result.works.filter(work => fingerprint(work.title) === fingerprint(query)
        && (year === undefined || work.year === year))
      return candidates.length === 1 ? candidates[0] : null
    },
  }
}
