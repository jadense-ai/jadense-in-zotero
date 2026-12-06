import { extraDOIs, parseDOI } from "../identifiers"
import { publicationYear } from "../matching"
import type { ItemSnapshot, LookupResult, LookupStage, LookupStatus, MetadataCandidate, ProviderID } from "../model"
import { crossrefCandidate, crossrefRows, dataciteCandidate, list, record, text, zoteroCandidate } from "./records"
import { LookupScheduler, rateIntervalMs, retryAfterMs, type SourceResult } from "./scheduler"
import { hasHan } from '../chinese'
import { doajArticleSearchURL, readDOAJArticles } from './doaj'

export type LookupOptions = { alternative?: boolean; useTranslator?: boolean; chineseSource?: boolean }
export type LookupDisclosure =
  | { kind: "doi"; doi: string; providers: ProviderID[] }
  | { kind: "bibliographic"; title: string; firstAuthor: string; year: string; providers: ProviderID[] }

export function describeLookup(snapshot: ItemSnapshot, options: LookupOptions = {}): LookupDisclosure | undefined {
  const native = parseDOI(snapshot.fields.DOI ?? "")
  const extra = extraDOIs(snapshot.extra)
  const doi = native.kind === "empty" && extra.length === 1 ? parseDOI(extra[0]) : native
  if (!options.alternative && (doi.kind === "long" || doi.kind === "short")) {
    const providers: ProviderID[] = ["doi", "crossref", "datacite"]
    if (options.useTranslator) providers.push("zotero")
    return { kind: "doi", doi: doi.canonical, providers }
  }
  if (!options.alternative && native.kind === "suspicious") return
  const title = snapshot.title.trim()
  if (!title) return
  const providers: ProviderID[] = ['crossref']
  if (options.chineseSource && hasHan(title)) providers.push('doaj')
  return { kind: "bibliographic", title, firstAuthor: snapshot.firstAuthor.trim(), year: publicationYear(snapshot.year), providers }
}

const doiResolution = "https://doi.org/api/handles/"
const doiAgency = "https://doi.org/doiRA/"
const crossrefWorks = "https://api.crossref.org/works"
const dataciteDOIs = "https://api.datacite.org/dois/"
type ResponseParser = (value: unknown, checkedAt: number, httpCode: number) => SourceResult

function handleResponse(doi: string): ResponseParser {
  return (value, checkedAt, code) => {
    const body = record(value), handle = parseDOI(text(body.handle))
    if (handle.kind !== "long" && handle.kind !== "short" || handle.canonical !== doi) {
      return { status: "invalid-response", checkedAt, code }
    }
    if (body.responseCode === 100) return { status: "not-found", checkedAt, code }
    if (body.responseCode === 200) return { status: "unverified", checkedAt, code }
    if (body.responseCode !== 1 || !Array.isArray(body.values)) return { status: "invalid-response", checkedAt, code }
    const values = body.values.map(record)
    if (handle.kind === "short") {
      const aliases = values.filter(row => row.type === "HS_ALIAS").map(row => parseDOI(text(record(row.data).value)))
      const [alias] = aliases
      if (aliases.length !== 1 || alias.kind !== "long") return { status: "unverified", checkedAt, code }
      return { status: "resolved", checkedAt, code, resolvedDOI: alias.value }
    }
    const resolvable = values.some(row => (row.type === "URL" || row.type === "10320/loc" || row.type === "HS_ALIAS") && text(record(row.data).value))
    return { status: resolvable ? "resolved" : "unverified", checkedAt, code }
  }
}

function agencyResponse(doi: string): ResponseParser {
  return (value, checkedAt, code) => {
    if (!Array.isArray(value) || value.length !== 1) return { status: "invalid-response", checkedAt, code }
    const row = record(value[0]), echoed = parseDOI(text(row.DOI))
    if (echoed.kind !== "long" || echoed.canonical !== doi) return { status: "invalid-response", checkedAt, code }
    const agency = text(row.RA)
    if (!agency) return { status: "unverified", checkedAt, code }
    // Only retain supported agency names in diagnostics.
    if (/^(?:datacite|crossref)$/iu.test(agency)) return { status: "found", checkedAt, code, agency }
    return { status: "unverified", checkedAt, code }
  }
}

function parseCandidates(
  rows: unknown[],
  parse: (row: unknown, checkedAt: number) => MetadataCandidate | undefined,
  checkedAt: number,
  code?: number,
): SourceResult {
  const candidates = rows.slice(0, 5).map(row => parse(row, checkedAt)).filter((row): row is MetadataCandidate => !!row)
  return { status: candidates.length ? "found" : rows.length ? "invalid-response" : "not-found", checkedAt, code, candidates }
}

function crossrefBibliographic(value: unknown, checkedAt: number, code: number): SourceResult {
  if (!Array.isArray(record(record(value).message).items)) return { status: "invalid-response", checkedAt, code }
  return parseCandidates(crossrefRows(value), crossrefCandidate, checkedAt, code)
}

function crossrefRecord(value: unknown, checkedAt: number, code: number): SourceResult {
  const parsed = crossrefCandidate(record(value).message, checkedAt)
  return parsed ? { status: "found", candidates: [parsed], checkedAt, code } : { status: "invalid-response", checkedAt, code }
}

function dataciteRecord(value: unknown, checkedAt: number, code: number): SourceResult {
  const parsed = dataciteCandidate(record(value).data, checkedAt)
  return parsed ? { status: "found", candidates: [parsed], checkedAt, code } : { status: "invalid-response", checkedAt, code }
}

export class ItemMetadataProvider {
  private readonly scheduler = new LookupScheduler()

  constructor(private readonly fetchImpl: typeof fetch, private readonly translateDOI?: (doi: string) => Promise<unknown[]>) {}

  private request(provider: ProviderID, url: string, parse: ResponseParser, signal?: AbortSignal, interval = 0): Promise<SourceResult> {
    return this.scheduler.request(provider, url, interval, async innerSignal => {
      const response = await this.fetchImpl(url, { signal: innerSignal, credentials: "omit", redirect: "error", headers: { Accept: "application/json" } })
      const checkedAt = Date.now(), code = response.status, spacing = rateIntervalMs(response.headers)
      if (code === 429 || code === 408 || code >= 500) {
        const status = code === 429 ? "rate-limited" : code === 408 ? "timeout" : "unavailable"
        return { result: { status, checkedAt, code }, spacing, retry: true, retryAfter: retryAfterMs(response.headers) }
      }
      if (!response.ok && code !== 404) return { result: { status: "unavailable", checkedAt, code }, spacing }
      if (code === 404 && provider !== "doi") return { result: { status: "not-found", checkedAt, code }, spacing }
      try {
        const body: unknown = await response.json()
        return { result: parse(body, checkedAt, code), spacing }
      } catch {
        innerSignal.throwIfAborted()
        return { result: { status: "invalid-response", checkedAt, code }, spacing }
      }
    }, signal)
  }

  async lookup(snapshot: ItemSnapshot, signal?: AbortSignal, options: LookupOptions = {}): Promise<LookupResult> {
    signal?.throwIfAborted()
    const query = describeLookup(snapshot, options)
    const statuses: LookupStatus[] = [], candidates: MetadataCandidate[] = []
    const log = (provider: ProviderID, stage: LookupStage, read: SourceResult) => {
      const { status, checkedAt, code, agency } = read
      statuses.push({ provider, stage, status, checkedAt, code, agency })
      if (read.candidates) candidates.push(...read.candidates)
      return read
    }
    if (!query) return { candidates, statuses }
    if (query.kind === "bibliographic") {
      const terms = [query.title, query.firstAuthor, query.year].filter(Boolean).join(" ")
      const params = new URLSearchParams({ "query.bibliographic": terms, rows: "5" })
      const sources = [this.request("crossref", `${crossrefWorks}?${params}`, crossrefBibliographic, signal, 1000)]
      if (query.providers.includes('doaj')) sources.push(this.request('doaj', doajArticleSearchURL(query.title), readDOAJArticles, signal, 1100))
      const results = await Promise.all(sources)
      log('crossref', 'bibliographic', results[0])
      if (results[1]) log('doaj', 'bibliographic', results[1])
      return { candidates, statuses }
    }
    const resolve = async (doi: string) => log("doi", "resolution", await this.request(
      "doi", doiResolution + encodeURIComponent(doi), handleResponse(doi), signal,
    ))
    const handle = await resolve(query.doi)
    const short = parseDOI(query.doi).kind === "short"
    const resolvedDOI = short ? handle.resolvedDOI : undefined
    if (short && !resolvedDOI) return { candidates, statuses }
    const resolved = parseDOI(resolvedDOI ?? "")
    const doi = resolved.kind === "long" ? resolved.canonical : query.doi
    if (resolved.kind === "long") await resolve(doi)
    const part = encodeURIComponent(doi)
    const direct = await this.request("crossref", `${crossrefWorks}/${part}`, crossrefRecord, signal, 200)
    log("crossref", "record", direct)
    if (direct.status === "not-found") {
      const agency = log("doi", "agency", await this.request("doi", doiAgency + part, agencyResponse(doi), signal))
      if (agency.agency?.toLowerCase() === "datacite") {
        log("datacite", "record", await this.request("datacite", dataciteDOIs + part, dataciteRecord, signal))
      }
    }
    if (options.useTranslator) {
      const result = await this.scheduler.request("zotero", doi, 0, async () => {
        const checkedAt = Date.now()
        if (!this.translateDOI) return { result: { status: "unavailable", checkedAt } }
        const translated = await this.translateDOI(doi)
        if (!Array.isArray(translated)) return { result: { status: "invalid-response", checkedAt } }
        return { result: parseCandidates(list(translated), zoteroCandidate, checkedAt) }
      }, signal)
      log("zotero", "record", result)
    }
    signal?.throwIfAborted()
    return { candidates, statuses, resolvedDOI }
  }
}
