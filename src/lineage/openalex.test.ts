import { describe, expect, it, vi } from "vitest"
import { createOpenAlexProvider, OpenAlexCache, parseWork } from "./openalex"

const signal = () => new AbortController().signal
const raw = (id: number, fields = {}) => ({ id: "https://openalex.org/W" + id, display_name: "Synthetic Optics", ...fields })
const response = (results: unknown[], count = results.length) => Response.json({ results, meta: { count } })
const defaultOptions = { isAllowed: () => true }

describe("OpenAlex lineage provider (synthetic, no network)", () => {
  it("won't query or resolve cache without consent; titles require separate opt-in", async () => {
    const mock = vi.fn(async () => response([]))
    let allowed = false
    const client = createOpenAlexProvider({ isAllowed: () => allowed, fetch: mock })
    await expect(client.byIDs(["W1"], signal())).rejects.toMatchObject({ kind: "consent" })
    allowed = true
    await expect(client.byTitle("Synthetic only paper", 2024, signal())).rejects.toMatchObject({ kind: "title-consent" })
    expect(mock).not.toHaveBeenCalled()
  })

  it("sends only identifiers, with fixed origin and no ambient credentials or redirect", async () => {
    const initSpy = vi.fn<typeof fetch>(async () => response([raw(25, { doi: "https://doi.org/10.1234/testing" }), raw(66)]))
    const provider = createOpenAlexProvider({ ...defaultOptions, fetch: initSpy, apiKey: () => "fixture-secret" })
    const list = await provider.byDOIs(["doi:10.1234/TESTING", "10.4567/no,filter:tricks", "https://elsewhere.invalid/library"], signal())
    expect(list.map(item => item.id)).toEqual(["W25"])
    const [uri, init] = initSpy.mock.calls[0]
    const url = new URL(String(uri))
    expect(url.origin).toBe("https://api.openalex.org")
    expect(url.searchParams.get("filter")).toBe("doi:https://doi.org/10.1234/testing")
    expect(url.searchParams.get("mailto")).toBeNull()
    expect(url.searchParams.get("api_key")).toBe("fixture-secret")
    expect(init).toMatchObject({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" })
    expect((await provider.byIDs(["https://openalex.org/W25"], signal()))[0].title).toBe("Synthetic Optics")
    expect(initSpy).toHaveBeenCalledTimes(1)
  })

  it("bounds identifier batches and treats malformed successful envelopes as errors", async () => {
    const sizes: number[] = []
    const client = createOpenAlexProvider({ ...defaultOptions, fetch: async input => {
      sizes.push(new URL(String(input)).searchParams.get("filter")!.split("|").length)
      return sizes.length === 2 ? Response.json({ error: "synthetic provider reply" }) : response([])
    } })
    await expect(client.byIDs(Array.from({ length: 51 }, (_, i) => "W" + (i + 1)), signal()))
      .rejects.toMatchObject({ kind: "invalid-response" })
    expect(sizes).toEqual([50, 1])
  })

  it("caps citing results and exposes exact provider count when present", async () => {
    const pages: string[] = []
    const client = createOpenAlexProvider({ ...defaultOptions, fetch: async input => {
      const url = new URL(String(input))
      const page = Number(url.searchParams.get("page"))
      expect(url.searchParams.get("filter")).toBe("cites:W42")
      expect(url.searchParams.get("sort")).toBe("cited_by_count:desc")
      pages.push(String(page))
      return response(Array.from({ length: 100 }, (_, i) => raw(page * 100 + i)), 300)
    } })
    const result = await client.citing("openalex:W42", 150, signal())
    expect(result.works).toHaveLength(150)
    expect(result).toMatchObject({ total: 300, capped: true })
    expect(pages).toEqual(["1", "2"])
    expect((await client.citing("W42", 150, signal())).works).toHaveLength(150)
    expect(pages).toEqual(["1", "2"])
  })

  it("accepts a unique exact title/year match only and never writes the title to persistent cache", async () => {
    const profile = { read: vi.fn(async () => undefined), writeAtomic: vi.fn(async () => {}) }
    const client = createOpenAlexProvider({ ...defaultOptions, allowTitleSearch: () => true, cache: new OpenAlexCache(profile),
      fetch: async () => response([raw(23, { publication_year: 2024 }), raw(24, { publication_year: 2023 })]) })
    expect(await client.byTitle("Synthetic Optics", undefined, signal())).toBeNull()
    expect((await client.byTitle("Synthetic Optics", 2024, signal()))?.id).toBe("W23")
    expect(profile.writeAtomic).not.toHaveBeenCalled()
  })

  it("blocks repeated daily-budget requests and never displays provider error text or keys", async () => {
    const mock = vi.fn(async () => Response.json({ reason: "daily_budget", message: "fixture-secret" }, { status: 429 }))
    const client = createOpenAlexProvider({ ...defaultOptions, apiKey: () => "fixture-secret", fetch: mock })
    for (const id of ["W1", "W2"]) await expect(client.byIDs([id], signal())).rejects.toMatchObject({
      kind: "daily-budget", message: "OpenAlex: daily-budget",
    })
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it("stops on Retry-After beyond backoff budget and recognizes a key awaiting activation", async () => {
    const header = { "Retry-After": "30" }
    const retry = vi.fn(async () => Response.json({ reason: "burst" }, { status: 429, headers: header }))
    const client = createOpenAlexProvider({ ...defaultOptions, fetch: retry })
    await expect(client.byIDs(["W2"], signal())).rejects.toMatchObject({ kind: "rate-limited", retryAt: expect.any(Number) })
    expect(retry).toHaveBeenCalledTimes(1)
    const inactive = createOpenAlexProvider({ ...defaultOptions,
      fetch: async () => Response.json({ reason: "key_not_activated" }, { status: 403 }) })
    await expect(inactive.byIDs(["W2"], signal())).rejects.toMatchObject({ kind: "key-not-activated" })
  })

  it("can cancel a request even when an injected transport does not settle", async () => {
    const controller = new AbortController()
    let requested!: () => void
    const started = new Promise<void>(resolve => { requested = resolve })
    const pending = createOpenAlexProvider({ ...defaultOptions, fetch: async () => {
      requested()
      return await new Promise<Response>(() => {})
    } }).byIDs(["W3"], controller.signal)
    await started
    controller.abort("testing")
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  })

  it("ignores unexpected items, strips unsafe links, reconstructs abstract, and rejects ambiguous DOI matches", async () => {
    expect(parseWork({ id: "https://example.invalid/W3" })).toBeNull()
    expect(parseWork(raw(3, { best_oa_location: { pdf_url: "javascript:bad" }, referenced_works: ["W3", "garbage", "W4"],
      abstract_inverted_index: { optics: [1], Synthetic: [0], invalid: [-2] } }))).toMatchObject({
      references: ["W3", "W4"], abstract: "Synthetic optics", oaURL: undefined,
    })
    const doi = "10.1234/test"
    const provider = createOpenAlexProvider({ ...defaultOptions,
      fetch: async () => response([raw(3, { doi }), raw(4, { doi })]) })
    expect(await provider.byDOIs([doi], signal())).toEqual([])
  })

  it("enforces record and citing TTL independently and excludes unrelated data from disk adapter keys", async () => {
    const day = 24 * 60 * 60 * 1000
    let time = day
    let serialized: string | undefined
    const profile = { read: async () => serialized, writeAtomic: async (data: string) => { serialized = data } }
    const cache = new OpenAlexCache(profile, () => time)
    await cache.set([["work:W9", { id: "W9" }], ["citing:W9:10", { total: 0 }], ["title:private text", 10]])
    expect(serialized).not.toContain("private text")
    time += 4 * day
    const reloaded = new OpenAlexCache(profile, () => time)
    expect(await reloaded.get("work:W9")).toEqual({ id: "W9" })
    expect(await reloaded.get("citing:W9:10")).toBeUndefined()
    time += 10 * day
    expect(await reloaded.get("work:W9")).toBeUndefined()
  })
})
