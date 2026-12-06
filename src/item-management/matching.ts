import { extraDOIs, parseDOI } from "./identifiers"
import { managedFields, type ItemSnapshot, type MatchedCandidate, type MatchEvidence, type MetadataCandidate } from "./model"
import { normalizeLanguage } from "./rules"
import { chineseMatchKey, hasHan } from './chinese'

const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ")
const titleKey = (s: string) => hasHan(s) ? chineseMatchKey(s) : normalize(s).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/[‐‑]/gu, "-")
const authorKey = (s: string) => hasHan(s) ? chineseMatchKey(s) : normalize(s)
export const publicationYear = (value: string) => value.match(/\b\d{4}\b/u)?.[0] ?? ""
const doiKey = (value: string) => {
  const doi = parseDOI(value)
  return doi.kind === "long" || doi.kind === "short" ? doi.canonical : ""
}

function sameField(field: typeof managedFields[number], left: string, right: string) {
  if (field === "DOI") return doiKey(left) === doiKey(right)
  if (field === "date") return left === right || left.startsWith(`${right}-`) || right.startsWith(`${left}-`)
  if (field === "language") return (normalizeLanguage(left) ?? normalize(left)) === (normalizeLanguage(right) ?? normalize(right))
  return field === 'publicationTitle' || field === 'proceedingsTitle' ? titleKey(left) === titleKey(right) : normalize(left) === normalize(right)
}

function canMerge(left: MetadataCandidate, right: MetadataCandidate) {
  if (titleKey(left.title) !== titleKey(right.title)) return false
  if (left.firstAuthor && right.firstAuthor && authorKey(left.firstAuthor) !== authorKey(right.firstAuthor)) return false
  if (left.year && right.year && left.year !== right.year) return false
  if (left.itemType && right.itemType && left.itemType !== right.itemType) return false
  return managedFields.every(field => {
    const a = left.fields[field], b = right.fields[field]
    return !a || !b || sameField(field, a, b)
  })
}

/** Share evidence among compatible records. Keep incompatible variants separately reviewable. */
export function mergeCandidates(candidates: readonly MetadataCandidate[]): MetadataCandidate[] {
  const records: MetadataCandidate[] = []
  for (const candidate of candidates) {
    const key = doiKey(candidate.doi ?? "")
    const existing = key && records.find(record => doiKey(record.doi ?? "") === key && canMerge(record, candidate))
    if (!existing) {
      records.push({ ...candidate, id: `${candidate.id}:${records.length}`, fields: { ...candidate.fields },
        origins: [...candidate.origins], fieldSources: { ...candidate.fieldSources } })
      continue
    }
    for (const origin of candidate.origins) {
      if (!existing.origins.some(record => record.provider === origin.provider && record.recordID === origin.recordID)) existing.origins.push(origin)
    }
    for (const field of managedFields) {
      const value = candidate.fields[field]
      if (value && (!existing.fields[field] || field === "date" && value.length > existing.fields[field]!.length)) {
        existing.fields[field] = value
        existing.fieldSources![field] = candidate.fieldSources?.[field] ?? candidate.provider
        if (field === "date") existing.datePrecision = candidate.datePrecision
      }
    }
    existing.firstAuthor ||= candidate.firstAuthor
    existing.year ||= candidate.year
    existing.itemType ||= candidate.itemType
  }
  return records
}

function titleSimilarity(left: string, right: string) {
  const bigrams = (text: string) => new Set(Array.from(text.slice(0, 512), (_, index) => text.slice(index, index + 2)))
  const a = bigrams(titleKey(left)), b = bigrams(titleKey(right))
  let common = 0
  for (const pair of a) if (b.has(pair)) common++
  return a.size + b.size ? 2 * common / (a.size + b.size) : 0
}

export function matchCandidates(snapshot: ItemSnapshot, candidates: readonly MetadataCandidate[], resolvedDOI?: string): MatchedCandidate[] {
  const raw = snapshot.fields.DOI ?? ""
  const doi = parseDOI(raw)
  const canonical = doi.kind === "short" && resolvedDOI ? doiKey(resolvedDOI) : doiKey(raw)
  const extra = extraDOIs(snapshot.extra).map(doiKey)
  const records = mergeCandidates(candidates)
  const scored = records.map(candidate => {
    const hits: MatchEvidence[] = [], conflicts: MatchEvidence[] = []
    const compare = (key: MatchEvidence, local: string, remote: string) => {
      if (local && remote) (local === remote ? hits : conflicts).push(key)
    }
    const key = doiKey(candidate.doi ?? "")
    compare("doi", canonical, key)
    if (key && raw.trim() && !canonical) conflicts.push("doi")
    if (extra.length > 1 || extra.length === 1 && (!extra[0] || key && key !== extra[0] && !(doi.kind === "short" && extra[0] === doi.canonical && key === canonical))) {
      conflicts.push("extra-doi")
    }
    compare("title", titleKey(snapshot.title), titleKey(candidate.title))
    const name = candidate.provider === 'doaj' && hasHan(candidate.firstAuthor) ? snapshot.firstAuthorName : snapshot.firstAuthor
    compare("author", authorKey(name ?? ''), authorKey(candidate.firstAuthor))
    compare("year", publicationYear(snapshot.year), candidate.year)
    compare("type", snapshot.itemType, candidate.itemType)
    const place = snapshot.itemType === "conferencePaper" ? "proceedingsTitle" : "publicationTitle"
    compare("publication", titleKey(snapshot.fields[place] ?? ""), titleKey(candidate.fields[place] ?? ""))
    if (key && records.some(other => other !== candidate && doiKey(other.doi ?? "") === key)) conflicts.push("source-disagreement")
    const hasFullIdentity = hits.includes("title") && hits.includes("author") && hits.includes("year")
    const high = !conflicts.length && (hits.includes("doi") || !raw.trim() && hasFullIdentity && hits.includes("type"))
    const match: MatchedCandidate = { candidate, confidence: high ? "high" : "review", hits, conflicts }
    const score = (hits.includes("doi") ? 8 : 0) + hits.length + titleSimilarity(snapshot.title, candidate.title)
    return { match, score }
  })
  // Distinct candidates with the same title and author can represent another edition or a preprint.
  for (const { match } of scored) {
    if (match.confidence === "high" && !match.hits.includes("doi") &&
      scored.some(other => other.match !== match && other.match.hits.includes("title") && other.match.hits.includes("author"))) {
      match.confidence = "review"
      match.conflicts.push("multiple-candidates")
    }
  }
  return scored.sort((a, b) => Number(b.match.confidence === "high") - Number(a.match.confidence === "high") || b.score - a.score)
    .map(({ match }) => match)
}
