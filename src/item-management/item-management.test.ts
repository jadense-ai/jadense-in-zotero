import { describe, expect, it } from "vitest"
import { parseDOI } from "./identifiers"
import { buildChangePlan } from "./plan"
import { inspectItem, normalizeLanguage } from "./rules"
import { managedFields, refKey, type ItemSnapshot, type LookupResult } from "./model"
import { crossrefCandidate, dataciteCandidate, zoteroCandidate } from "./providers/records"

const article: ItemSnapshot = {
  libraryID: 1, itemKey: "ITEM0001", itemType: "journalArticle", editable: true, supportedFields: managedFields,
  fields: {}, title: "温度与材料应力: Part 2", firstAuthor: "Materials Standards Group", year: "2025", extra: "",
}

const crossrefArticle = {
  DOI: "10.1234/Jadense.Sample", title: [article.title], author: [{ name: article.firstAuthor }],
  published: { "date-parts": [[2025]] }, type: "journal-article", "container-title": ["Synthetic Research"],
  language: "EN_us", issue: "2", volume: "3", page: "12–34",
}

const crossref = (overrides: Partial<typeof crossrefArticle> = {}) => crossrefCandidate({ ...crossrefArticle, ...overrides }, 1)!
const plan = (snapshot: ItemSnapshot, candidates: LookupResult["candidates"] = [], selected?: string) =>
  buildChangePlan(1, [snapshot], new Map([[refKey(snapshot), { candidates, statuses: [] }]]), new Map(selected ? [[refKey(snapshot), selected]] : [])).items[0]

describe("item management identifiers and local rules", () => {
  it("cleans only explicit prefixes and decodes resolver paths once", () => {
    expect(parseDOI(" doi: HTTPS://doi.org/10.01234/Äb%2520%23T%3F).?ignored=yes#fragment "))
      .toEqual({ kind: "long", value: "10.01234/Äb%20#T?).", canonical: "10.01234/Äb%20#t?)." })
    expect(parseDOI("10.01234/ÄBC;)./")).toEqual({ kind: "long", value: "10.01234/ÄBC;)./", canonical: "10.01234/Äbc;)./" })
    expect(parseDOI("https://doi.org/ABC12")).toEqual({ kind: "short", value: "10/ABC12", canonical: "10/abc12" })
    expect(parseDOI("10/ABC12")).toMatchObject({ kind: "short", canonical: "10/abc12" })
    expect(parseDOI("https://doi.org/10.1234/bad%")).toEqual({ kind: "suspicious" })
    expect(parseDOI("https://doi.org/10.1234/a/../b")).toEqual({ kind: "suspicious" })
    expect(parseDOI("https://doi.org.example.net/10.1234/fake")).toEqual({ kind: "suspicious" })
  })

  it("treats nonempty invalid codes, unsupported fields and Extra as diagnostics", () => {
    expect(normalizeLanguage(" ZH_hant_tw ")).toBe("zh-Hant-TW")
    expect(normalizeLanguage("English")).toBeUndefined()
    expect(normalizeLanguage("zz-XX")).toBeUndefined()
    const snapshot: ItemSnapshot = {
      ...article, itemType: "book", supportedFields: ["date", "language"],
      extra: "DOI:\nDOI: 10.1234/one\nDOI: 10.1234/two", fields: { language: "Castilian" },
    }
    expect(inspectItem(snapshot)).toEqual(expect.arrayContaining([
      { id: "missing-field", field: "date", kind: "missing" },
      { id: "language-unrecognized", field: "language", kind: "diagnostic" },
      { id: "extra-doi-conflict", field: "extra", kind: "conflict" },
    ]))
    expect(inspectItem(snapshot)).not.toContainEqual(expect.objectContaining({ field: "DOI" }))
  })

  it("keeps a raw original for write checks and normalizes idempotently", () => {
    const fields = { DOI: " https://doi.org/10.1234/Case). ", language: "ZH_cn" }
    const local = plan({ ...article, fields })
    expect(local.changes).toEqual([
      expect.objectContaining({ field: "DOI", before: fields.DOI, after: "10.1234/Case).", selected: true }),
      expect.objectContaining({ field: "language", before: fields.language, after: "zh-CN", selected: false }),
    ])
    expect(plan({ ...article, fields: { DOI: "10.1234/Case).", language: "zh-CN" } }).changes).toEqual([])
  })
})

describe("item management metadata plans", () => {
  it("defaults to supported empty fields and leaves existing values available for manual review", () => {
    const item = plan({ ...article, fields: { volume: "9" }, supportedFields: ["DOI", "date", "language", "volume"] }, [crossref()])
    expect(item.candidates[0].confidence).toBe("high")
    expect(item.changes).toEqual([
      expect.objectContaining({ field: "DOI", after: crossrefArticle.DOI, selected: true }),
      expect.objectContaining({ field: "language", after: "en-US", selected: true }),
      expect.objectContaining({ field: "date", after: "2025", selected: true }),
      expect.objectContaining({ field: "volume", before: "9", after: "3", selected: false }),
    ])
    expect(plan({ ...article, editable: false }, [crossref()]).changes).toEqual([])
  })

  it("requires review for incomplete evidence, variants, and distinct versions", () => {
    const row = crossref()
    expect(plan({ ...article, year: "" }, [row]).candidates[0].confidence).toBe("review")
    expect(plan({ ...article, title: "温度与材料应力: Part 3" }, [row]).candidates[0].conflicts).toContain("title")
    expect(plan({ ...article, title: "温度与材料应力" }, [row]).candidates[0].conflicts).toContain("title")
    const alternative = crossref({ DOI: "10.1234/Preprint", type: "posted-content" })
    const ambiguous = plan(article, [row, alternative])
    expect(ambiguous.changes).toEqual([])
    expect(ambiguous.candidates.every(match => match.confidence === "review")).toBe(true)
    expect(ambiguous.candidates.find(match => match.candidate.doi === alternative.doi)?.conflicts).toContain("type")
    const chosen = plan(article, [row, alternative], ambiguous.candidates[0].candidate.id)
    expect(chosen.changes.length).toBeGreaterThan(0)
    expect(chosen.changes.every(change => !change.selected)).toBe(true)
  })

  it("ignores case for DOI identity and requires an explicit choice for replacements", () => {
    const snapshot = { ...article, fields: { DOI: "10.1234/jadense.sample" } }
    expect(plan(snapshot, [crossref()]).candidates[0]).toMatchObject({ confidence: "high", hits: expect.arrayContaining(["doi"]) })
    expect(plan(snapshot, [crossref()]).changes.some(change => change.field === "DOI")).toBe(false)
    const replacement = crossref({ DOI: "10.1234/replacement" })
    const item = plan(snapshot, [replacement])
    expect(item.candidates[0].conflicts).toContain("doi")
    expect(item.changes).toEqual([])
    expect(plan(snapshot, [replacement], item.candidates[0].candidate.id).changes)
      .toContainEqual(expect.objectContaining({ field: "DOI", before: snapshot.fields.DOI, after: replacement.doi, selected: false }))
  })

  it("merges provenance for matching records and surfaces contradictory source values", () => {
    const candidate = crossref()
    const native = zoteroCandidate({
      DOI: crossrefArticle.DOI.toLowerCase(), title: article.title, creators: [{ lastName: article.firstAuthor, fieldMode: 1 }],
      date: "2025", itemType: "journalArticle", publicationTitle: "Synthetic Research",
    }, 2)!
    const merged = plan(article, [candidate, native])
    expect(merged.candidates).toHaveLength(1)
    expect(merged.candidates[0].candidate.origins.map(origin => origin.provider)).toEqual(["crossref", "zotero"])
    const divergent = plan(article, [candidate, { ...native, fields: { ...native.fields, publicationTitle: "Other journal" } }])
    expect(divergent.candidates).toHaveLength(2)
    expect(divergent.candidates.every(row => row.conflicts.includes("source-disagreement"))).toBe(true)
    expect(divergent.changes).toEqual([])
  })

  it("retains date precision in the comparison and only fills a missing year", () => {
    const day = crossref({ published: { "date-parts": [[2025, 2, 17]] } })
    expect(day).toMatchObject({ datePrecision: "day", fields: { date: "2025-02-17" } })
    expect(plan(article, [day]).changes.some(change => change.field === "date")).toBe(false)
    expect(plan({ ...article, fields: { date: "2025-02-17" } }, [crossref()]).changes.some(change => change.field === "date")).toBe(false)
    const datacite = dataciteCandidate({ id: crossrefArticle.DOI, attributes: {
      titles: [{ title: article.title }], creators: [{ name: article.firstAuthor, nameType: "Organizational" }],
      types: { resourceTypeGeneral: "JournalArticle" }, dates: [{ date: "2025-03", dateType: "Issued" }],
      publisher: { name: "Publisher" }, container: { type: "Journal", title: "Synthetic Research" },
    } }, 1)
    expect(datacite).toMatchObject({ firstAuthor: article.firstAuthor, datePrecision: "month", fields: { date: "2025-03", publicationTitle: "Synthetic Research" } })
  })

  it("does not precheck either of the competing per-field changes", () => {
    const snapshot = { ...article, fields: { language: "zh_cn" } }
    const item = plan(snapshot, [crossref()])
    expect(item.findings).toContainEqual({ id: "proposal-conflict", field: "language", kind: "conflict" })
    expect(item.changes.filter(change => change.field === "language")).toEqual([
      expect.objectContaining({ before: "zh_cn", after: "zh-CN", selected: false }),
      expect.objectContaining({ before: "zh_cn", after: "en-US", selected: false }),
    ])
  })
})
