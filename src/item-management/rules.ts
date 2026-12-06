import { extraDOIs, parseDOI } from "./identifiers"
import type { Finding, ItemSnapshot, ManagedField } from "./model"
import { defaultItemRule, type ItemRule } from './rule-settings'

export const fieldValue = (snapshot: ItemSnapshot, field: ManagedField) => snapshot.fields[field] ?? ""

const languageNames = new Intl.DisplayNames("en", { type: "language", fallback: "none" })
const scriptNames = new Intl.DisplayNames("en", { type: "script", fallback: "none" })
const regionNames = new Intl.DisplayNames("en", { type: "region", fallback: "none" })

export function normalizeLanguage(raw: string): string | undefined {
  const value = raw.trim().replaceAll("_", "-")
  // Regions and scripts can be recognized safely. Free-text names, unknown codes and extensions stay as entered.
  if (!/^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?$/iu.test(value)) return
  try {
    const locale = new Intl.Locale(value)
    if (locale.language === "und" || !languageNames.of(locale.language)) return
    if (locale.script && !scriptNames.of(locale.script)) return
    if (locale.region && !regionNames.of(locale.region)) return
    return locale.baseName
  } catch {
    return
  }
}

export function inspectItem(snapshot: ItemSnapshot, rule: ItemRule = defaultItemRule(snapshot.itemType)): Finding[] {
  const findings: Finding[] = []
  const supported = (field: ManagedField) => snapshot.supportedFields.includes(field)
  const missing = (field: ManagedField) => {
    if (supported(field) && !fieldValue(snapshot, field).trim()) findings.push({ id: "missing-field", field, kind: "missing" })
  }
  for (const field of rule.required) {
    if (field === 'title') {
      if (!snapshot.title.trim()) findings.push({ id: "missing-title", field, kind: "missing" })
    } else if (field === 'authors') {
      if (!snapshot.firstAuthor.trim()) findings.push({ id: "missing-author", field, kind: "missing" })
    } else missing(field)
  }

  const raw = fieldValue(snapshot, "DOI")
  const doi = parseDOI(raw)
  if (rule.doi && supported("DOI")) {
    if (doi.kind === "suspicious") findings.push({ id: "doi-suspicious", field: "DOI", kind: "diagnostic" })
    if (doi.kind === "short") findings.push({ id: "doi-short", field: "DOI", kind: "diagnostic" })
    if ((doi.kind === "long" || doi.kind === "short") && doi.value !== raw) {
      findings.push({ id: "doi-format", field: "DOI", kind: "format", suggestion: doi.value })
    }
  }
  const extra = extraDOIs(snapshot.extra)
  if (rule.doi && extra.length) {
    const clue = parseDOI(extra[0])
    const valid = clue.kind === "long" || clue.kind === "short"
    const native = doi.kind === "long" || doi.kind === "short"
    if (extra.length > 1 || !valid || raw.trim() && (!native || clue.canonical !== doi.canonical)) {
      findings.push({ id: "extra-doi-conflict", field: "extra", kind: "conflict" })
    } else {
      findings.push({ id: "extra-doi", field: "extra", kind: "diagnostic" })
    }
  }

  const language = fieldValue(snapshot, "language")
  if (rule.language && supported("language") && language.trim()) {
    const normalized = normalizeLanguage(language)
    if (!normalized) findings.push({ id: "language-unrecognized", field: "language", kind: "diagnostic" })
    else if (normalized !== language) findings.push({ id: "language-format", field: "language", kind: "format", suggestion: normalized })
  }
  return findings
}
