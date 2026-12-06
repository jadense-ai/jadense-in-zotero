import { parseDOI } from "./identifiers"
import { matchCandidates } from "./matching"
import { managedFields, refKey, type ChangePlan, type FieldChange, type ItemPlan, type ItemSnapshot, type LookupResult } from "./model"
import { fieldValue, inspectItem, normalizeLanguage } from "./rules"
import type { ItemRule, RuleSettings } from './rule-settings'

export function buildChangePlan(
  version: number,
  snapshots: readonly ItemSnapshot[],
  lookups: ReadonlyMap<string, LookupResult> = new Map(),
  selectedCandidates: ReadonlyMap<string, string> = new Map(),
  rules: RuleSettings = {},
): ChangePlan {
  return { version, items: snapshots.map(snapshot => itemPlan(snapshot, lookups.get(refKey(snapshot)), selectedCandidates.get(refKey(snapshot)), rules[snapshot.itemType])) }
}

function itemPlan(snapshot: ItemSnapshot, lookup?: LookupResult, selection?: string, rule?: ItemRule): ItemPlan {
  const findings = inspectItem(snapshot, rule)
  const candidates = matchCandidates(snapshot, lookup?.candidates ?? [], lookup?.resolvedDOI)
  const high = candidates.filter(match => match.confidence === "high")
  const match = candidates.find(row => row.candidate.id === selection) ?? (high.length === 1 ? high[0] : undefined)
  const candidate = match?.candidate
  const changes: FieldChange[] = []

  if (snapshot.editable) for (const field of managedFields) {
    if (!snapshot.supportedFields.includes(field)) continue
    const before = fieldValue(snapshot, field)
    const add = (after: string, ruleOrSource: string, selected: boolean) => {
      if (!after || before === after) return
      const equivalent = changes.find(change => change.field === field && (change.after === after || field === "DOI" && sameDOI(change.after, after)))
      if (equivalent) {
        equivalent.ruleOrSource += `+${ruleOrSource}`
        equivalent.selected ||= selected
      } else changes.push({ id: JSON.stringify([refKey(snapshot), field, after]), field, before, after, ruleOrSource, selected })
    }
    const local = findings.find(finding => finding.field === field && finding.suggestion)
    if (local?.suggestion) add(local.suggestion, local.id, local.id === "doi-format")

    if (field === "DOI" && lookup?.resolvedDOI && parseDOI(before).kind === "short") {
      add(lookup.resolvedDOI, "doi", false)
    }
    let after = candidate?.fields[field]
    if (after && candidate) {
      if (field === "language") after = normalizeLanguage(after)
      if (field === "date" && (candidate.datePrecision !== "year" || before.trim())) after = undefined
      if (field === "DOI") {
        const previous = parseDOI(before), proposed = parseDOI(after ?? "")
        after = proposed.kind === "long" && !(previous.kind === "long" && previous.canonical === proposed.canonical) ? proposed.value : undefined
      }
      if (after) add(after, candidate.fieldSources?.[field] ?? candidate.provider, match?.confidence === "high" && !before.trim())
    }

    const alternatives = changes.filter(change => change.field === field)
    if (alternatives.length > 1) {
      findings.push({ id: "proposal-conflict", field, kind: "conflict" })
      for (const change of alternatives) change.selected = false
    }
  }
  return { snapshot, findings, candidates, selectedCandidateID: candidate?.id, changes, lookup }
}

function sameDOI(left: string, right: string) {
  const a = parseDOI(left), b = parseDOI(right)
  return (a.kind === "long" || a.kind === "short") && (b.kind === "long" || b.kind === "short") && a.canonical === b.canonical
}
