import { afterEach, describe, expect, it, vi } from "vitest"
import type { ItemSnapshot } from "../model"
import { describeLookup, ItemMetadataProvider } from "./index"

const snapshot: ItemSnapshot = {
  libraryID: 1, itemKey: "ITEM0001", itemType: "journalArticle", editable: true, supportedFields: ["DOI"],
  fields: {}, title: "Synthetic publication", firstAuthor: "Example", year: "2025",
  extra: "Confidential local note", citationKey: "PrivateKey",
}
const row = { DOI: "10.1234/item", title: [snapshot.title], author: [{ family: "Example" }], type: "journal-article" }
const handle = (doi: string) => Response.json({ handle: doi, responseCode: 1, values: [{ type: "URL", data: { value: "https://invalid.example/no-follow" } }] })

afterEach(() => vi.useRealTimers())

describe("item metadata provider", () => {
  it("only discloses and sends the minimum bibliographic fields, deduplicates, caches and limits results", async () => {
    const fetcher = vi.fn(async () => Response.json({ message: { items: Array.from({ length: 7 }, (_, i) => ({ ...row, DOI: `${row.DOI}${i}` })) } }))
    const translate = vi.fn(async () => [])
    const provider = new ItemMetadataProvider(fetcher, translate)
    const query = describeLookup(snapshot)
    expect(query).toEqual({ kind: "bibliographic", title: snapshot.title, firstAuthor: snapshot.firstAuthor, year: snapshot.year, providers: ["crossref"] })
    const results = await Promise.all([provider.lookup(snapshot), provider.lookup({ ...snapshot, itemKey: "ITEM0002" })])
    expect(results.map(result => result.candidates.length)).toEqual([5, 5])
    expect((await provider.lookup(snapshot)).statuses[0].status).toBe("found")
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(translate).not.toHaveBeenCalled()
    const [target, init] = (fetcher.mock.calls as unknown as [[string, RequestInit]])[0]
    expect(Object.fromEntries(new URL(target).searchParams.entries())).toEqual({ "query.bibliographic": "Synthetic publication Example 2025", rows: "5" })
    expect(init).toMatchObject({ credentials: "omit", redirect: "error" })
  })

  it("expands a short DOI via structured Handle data, checks the long DOI and routes a Crossref miss by agency", async () => {
    const short = { ...snapshot, fields: { DOI: "https://doi.org/JDX1" } }
    const fetcher = vi.fn(async (target: string) => {
      const url = new URL(target)
      if (url.pathname.startsWith("/api/handles/")) {
        const value = decodeURIComponent(url.pathname.split("/").at(-1)!)
        if (value === "10/jdx1") return Response.json({ handle: value, responseCode: 1, values: [{ type: "HS_ALIAS", data: { value: row.DOI } }] })
        return handle(row.DOI)
      }
      if (url.pathname.startsWith("/doiRA/")) return Response.json([{ DOI: row.DOI, RA: "DataCite" }])
      if (url.hostname === "api.crossref.org") return new Response(null, { status: 404 })
      if (url.hostname === "api.datacite.org") return Response.json({ data: { id: row.DOI, attributes: {
        titles: [{ title: snapshot.title }], types: { resourceTypeGeneral: "JournalArticle" }, publicationYear: 2025,
      } } })
      throw new Error("unexpected provider")
    })
    const result = await new ItemMetadataProvider(fetcher as typeof fetch).lookup(short)
    expect(result.resolvedDOI).toBe(row.DOI)
    expect(result.statuses.map(status => [status.provider, status.stage, status.status])).toEqual([
      ["doi", "resolution", "resolved"], ["doi", "resolution", "resolved"], ["crossref", "record", "not-found"],
      ["doi", "agency", "found"], ["datacite", "record", "found"],
    ])
    expect(result.candidates[0]).toMatchObject({ doi: row.DOI, provider: "datacite" })
    expect(fetcher).toHaveBeenCalledTimes(5)
  })

  it("records explicit Handle 404 separately from absence at a metadata source", async () => {
    const fetcher = vi.fn(async (target: string) => {
      if (target.includes("/api/handles/")) return Response.json({ handle: row.DOI, responseCode: 100 }, { status: 404 })
      if (target.includes("/doiRA/")) return Response.json([{ DOI: row.DOI, status: "Unknown" }])
      return new Response(null, { status: 404 })
    })
    const provider = new ItemMetadataProvider(fetcher as typeof fetch)
    const result = await provider.lookup({ ...snapshot, fields: { DOI: row.DOI } })
    expect(result.statuses.map(status => status.status)).toEqual(["not-found", "not-found", "unverified"])
    expect(describeLookup({ ...snapshot, fields: { DOI: "pasted bibliography" } })).toBeUndefined()
    expect(describeLookup({ ...snapshot, fields: { DOI: "pasted bibliography" } }, { alternative: true })).toMatchObject({ kind: "bibliographic" })
  })

  it("keeps the other reader when one cancels an identical in-flight request", async () => {
    let complete!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { complete = resolve }))
    const provider = new ItemMetadataProvider(fetcher)
    const controller = new AbortController()
    const first = provider.lookup(snapshot, controller.signal), second = provider.lookup(snapshot)
    await Promise.resolve()
    controller.abort()
    await expect(first).rejects.toMatchObject({ name: "AbortError" })
    complete(Response.json({ message: { items: [row] } }))
    await expect(second).resolves.toMatchObject({ candidates: [{ doi: row.DOI }] })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("observes Retry-After and retries transient service failures up to twice", async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "2" } }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ message: { items: [] } }))
    const work = new ItemMetadataProvider(fetcher as typeof fetch).lookup(snapshot)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1100)
    await expect(work).resolves.toMatchObject({ statuses: [{ status: "not-found" }] })
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it("expires unresponsive requests and stops queued retries on cancellation", async () => {
    vi.useFakeTimers()
    const stalled = vi.fn(() => new Promise<Response>(() => {}))
    const work = new ItemMetadataProvider(stalled).lookup(snapshot)
    await vi.advanceTimersByTimeAsync(47_000)
    await expect(work).resolves.toMatchObject({ statuses: [{ status: "timeout" }] })
    expect(stalled).toHaveBeenCalledTimes(3)

    const limits = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "5" } }))
    const controller = new AbortController()
    const lookup = new ItemMetadataProvider(limits).lookup(snapshot, controller.signal)
    const rejected = expect(lookup).rejects.toMatchObject({ name: "AbortError" })
    await vi.advanceTimersByTimeAsync(100)
    controller.abort()
    await rejected
    await vi.advanceTimersByTimeAsync(30_000)
    expect(limits).toHaveBeenCalledTimes(1)
  })

  it("keeps malformed responses distinct and discards late translator results", async () => {
    const fetcher = vi.fn(async (target: string) => target.includes("/api/handles/") ? handle(row.DOI) : Response.json({ message: "not a record" }))
    let translatorStarted!: () => void, finishTranslation!: (rows: unknown[]) => void
    const ready = new Promise<void>(resolve => { translatorStarted = resolve })
    const translate = vi.fn(() => {
      translatorStarted()
      return new Promise<unknown[]>(resolve => { finishTranslation = resolve })
    })
    const env = { ...snapshot, fields: { DOI: row.DOI } }
    const provider = new ItemMetadataProvider(fetcher as typeof fetch, translate)
    const invalid = await provider.lookup(env)
    expect(invalid.statuses.at(-1)?.status).toBe("invalid-response")
    expect(translate).not.toHaveBeenCalled()
    const controller = new AbortController()
    const work = provider.lookup(env, controller.signal, { useTranslator: true })
    await ready
    controller.abort()
    await expect(work).rejects.toMatchObject({ name: "AbortError" })
    finishTranslation([row])
    expect(describeLookup(env, { useTranslator: true })?.providers).toContain("zotero")
  })
})
