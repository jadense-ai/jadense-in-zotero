export const managedFields = ["DOI", "language", "date", "publicationTitle", "proceedingsTitle", "volume", "issue", "pages"] as const
export type ManagedField = typeof managedFields[number]
export type FieldValues = Partial<Record<ManagedField, string>>

export type ItemRef = { libraryID: number; itemKey: string; itemID?: number }
export type ItemSnapshot = ItemRef & {
  itemType: string
  editable: boolean
  supportedFields: readonly ManagedField[]
  fields: FieldValues
  title: string
  firstAuthor: string
  firstAuthorName?: string
  year: string
  extra: string
  citationKey?: string
}

export function refKey({ libraryID, itemKey }: ItemRef) {
  return `${libraryID}:${itemKey}`
}

export type FindingCode =
  | "missing-title" | "missing-author" | "missing-field"
  | "doi-format" | "doi-short" | "doi-suspicious" | "extra-doi" | "extra-doi-conflict"
  | "language-format" | "language-unrecognized" | "proposal-conflict"

export type Finding = {
  id: FindingCode
  field: ManagedField | "title" | "authors" | "extra"
  kind: "missing" | "format" | "conflict" | "diagnostic"
  suggestion?: string
}

export type ProviderID = "doi" | "crossref" | "datacite" | "zotero" | "doaj"
export type CandidateProvider = Exclude<ProviderID, "doi">
export type CandidateOrigin = { provider: CandidateProvider; recordID: string }
export type CandidateAuthor = { literal: string } | { family: string; given?: string }
export type DatePrecision = "year" | "month" | "day"
export type MetadataCandidate = CandidateOrigin & {
  id: string
  doi?: string
  title: string
  firstAuthor: string
  authors?: readonly CandidateAuthor[]
  year: string
  itemType: string
  publication?: string
  fields: FieldValues
  fieldSources?: Partial<Record<ManagedField, CandidateProvider>>
  datePrecision?: DatePrecision
  origins: CandidateOrigin[]
  retrievedAt: number
}

export type MatchEvidence = "doi" | "title" | "author" | "year" | "type" | "publication" | "extra-doi" | "source-disagreement" | "multiple-candidates"
export type MatchedCandidate = {
  candidate: MetadataCandidate
  confidence: "high" | "review"
  hits: MatchEvidence[]
  conflicts: MatchEvidence[]
}

export type LookupStage = "resolution" | "record" | "bibliographic" | "agency"
export type LookupState = "resolved" | "found" | "not-found" | "unverified" | "rate-limited" | "timeout" | "unavailable" | "invalid-response"
export type LookupStatus = {
  provider: ProviderID
  stage: LookupStage
  status: LookupState
  checkedAt: number
  code?: number
  agency?: string
}
export type LookupResult = {
  candidates: MetadataCandidate[]
  statuses: LookupStatus[]
  resolvedDOI?: string
}

export type FieldChange = {
  id: string
  field: ManagedField
  before: string
  after: string
  ruleOrSource: string
  selected: boolean
}
export type ItemPlan = {
  snapshot: ItemSnapshot
  findings: Finding[]
  candidates: MatchedCandidate[]
  selectedCandidateID?: string
  changes: FieldChange[]
  lookup?: LookupResult
}
export type ChangePlan = { version: number; items: ItemPlan[] }
